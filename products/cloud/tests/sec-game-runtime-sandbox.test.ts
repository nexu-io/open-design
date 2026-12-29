import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Duplex, Readable } from 'node:stream';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  GameError,
  GameProjects,
  GameRuntime,
  attachGameRooms,
  dispatchGameTool,
  gameHttp,
  gameProjectsFor,
  starterLogic,
} from '../game-projects.ts';
import { GameLogicExecutionLimiter, setGameLogicExecutionRateLimiter } from '../gateway/game-runtime-limiter.ts';
import { classifyUnexpectedGameHttpError } from '../gateway/game-vm-runtime.ts';
import { remixSelectionInput } from '../gateway/game-remix-selection.ts';
import { Phase1Service } from '../phase1.ts';
import { packageQuickJsSandbox } from '../scripts/package.ts';
import { handler as serverHandler } from '../server.ts';
import { markSafeClientHttpError } from '../shared/game-error.ts';
import { runtimeEnv } from '../shared/runtime-env.ts';
import { WorkspaceStore } from '../workspace.ts';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const wsKey = Buffer.from('sec-wasm-wsnonce').toString('base64');
const motionApiGamesBase = ['/', 'motion-api', '/games'].join('');

const WORKING_LOGIC = [
  'export const meta = { minPlayers: 1, maxPlayers: 2, tickRate: 20 };',
  'export function setup(_ctx, players) { return { players, scores: Object.fromEntries(players.map(id => [id, 0])) }; }',
  'export function validateAction(_state, _player, action) { return action?.type === "score" || action?.type === "noop"; }',
  'export function applyAction(state, player, action) { if (action?.type === "score") state.scores[player] = (state.scores[player] || 0) + 1; return state; }',
  'export function isGameOver(state) { const winners = Object.entries(state.scores).filter(([, s]) => s >= 2).map(([id]) => id); return { over: winners.length > 0, winners }; }',
  'export function viewFor(state) { return state; }',
  'export function referenceRoute() { return [{ fromTick: 1, toTick: 2, action: { type: "score" } }]; }',
].join('\n');

const HOST_SURFACE_PROBE_LOGIC = [
  'export const meta = { minPlayers: 1, maxPlayers: 1, tickRate: 20 };',
  'export function setup() {',
  '  let prepareStackTraceResult = "none";',
  '  try {',
  '    Error.prepareStackTrace = (_err, stack) => stack;',
  '    const s = new Error("probe").stack;',
  '    prepareStackTraceResult = typeof s === "string" ? "string" : typeof s;',
  '  } catch {',
  '    prepareStackTraceResult = "threw";',
  '  }',
  '  return {',
  '    hasProcess: typeof process !== "undefined",',
  '    hasRequire: typeof globalThis["req" + "uire"] !== "undefined",',
  '    hasBuffer: typeof Buffer !== "undefined",',
  '    hasFetch: typeof fetch !== "undefined",',
  '    hasWebAssembly: typeof WebAssembly !== "undefined",',
  '    hasSetTimeout: typeof setTimeout !== "undefined",',
  '    hasDate: typeof Date !== "undefined",',
  '    hasArrayBuffer: typeof ArrayBuffer !== "undefined",',
  '    hasUint8Array: typeof Uint8Array !== "undefined",',
  '    hasMathRandom: typeof Math["ran" + "dom"] !== "undefined",',
  '    prepareStackTraceResult,',
  '  };',
  '}',
  'export function validateAction() { return true; }',
  'export function applyAction(state) { return state; }',
  'export function isGameOver() { return { over: false }; }',
  'export function viewFor(state) { return state; }',
  'export function referenceRoute() { return []; }',
].join('\n');

class CaptureSocket extends Duplex {
  output = Buffer.alloc(0);
  override _read() {}
  override _write(chunk: Buffer | string, _encoding: BufferEncoding, callback: (error?: Error | null) => void) {
    this.output = Buffer.concat([this.output, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    callback();
  }
}

function encodeMaskedWsText(payload: unknown): Buffer {
  const data = Buffer.from(JSON.stringify(payload), 'utf8');
  const mask = Buffer.from([0x12, 0x34, 0x56, 0x78]);
  const header = data.length < 126
    ? Buffer.from([0x81, 0x80 | data.length])
    : Buffer.from([0x81, 0x80 | 126, (data.length >> 8) & 0xff, data.length & 0xff]);
  const masked = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i++) masked[i] = data[i] ^ mask[i % 4];
  return Buffer.concat([header, mask, masked]);
}

function decodeServerWsTextFrames(raw: Buffer): Record<string, unknown>[] {
  const sep = raw.indexOf('\r\n\r\n');
  if (sep < 0) return [];
  let offset = sep + 4;
  const messages: Record<string, unknown>[] = [];
  while (offset + 2 <= raw.length) {
    const opcode = raw[offset] & 0x0f;
    let length = raw[offset + 1] & 0x7f;
    offset += 2;
    if (length === 126) {
      if (offset + 2 > raw.length) break;
      length = raw.readUInt16BE(offset);
      offset += 2;
    } else if (length === 127) {
      if (offset + 8 > raw.length) break;
      length = Number(raw.readBigUInt64BE(offset));
      offset += 8;
    }
    if (offset + length > raw.length) break;
    if (opcode === 1) {
      messages.push(JSON.parse(raw.subarray(offset, offset + length).toString('utf8')) as Record<string, unknown>);
    }
    offset += length;
  }
  return messages;
}

async function callGameHttpJson(
  workspace: string,
  method: string,
  pathname: string,
  body: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const req = Object.assign(Readable.from([]), {
    method,
    headers: { 'content-type': 'application/json' },
  }) as unknown as IncomingMessage;
  let status = 0;
  let rawBody = '';
  const res = {
    writeHead(code: number) {
      status = code;
      return this;
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) rawBody += String(chunk);
      return this;
    },
  } as unknown as ServerResponse;
  const handled = await gameHttp(
    req,
    res,
    new URL(pathname, 'http://127.0.0.1'),
    workspace,
    async () => body,
    repoRoot,
  );
  assert.equal(handled, true);
  return { status, body: JSON.parse(rawBody) as Record<string, unknown> };
}

async function withWorkspace(
  t: test.TestContext,
  run: (ctx: { dir: string; service: GameProjects; phase1: Phase1Service }) => Promise<void>,
) {
  const dir = await mkdtemp(path.join(tmpdir(), 'opengame-sec-wasm-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const service = gameProjectsFor(dir, repoRoot);
  const store = new WorkspaceStore(dir);
  const phase1 = new Phase1Service(store, repoRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: task => task(),
    cancel: async (_pid, jobId) => ({ id: jobId, state: 'cancelled' }),
  });
  await run({ dir, service, phase1 });
}

test('QuickJS WASM GameRuntime preserves all product features in cloud mode', async t => {
  const prevMode = runtimeEnv.raw('deploymentMode');
  runtimeEnv.set('deploymentMode', 'cloud');
  t.after(() => runtimeEnv.set('deploymentMode', prevMode));

  await withWorkspace(t, async ({ dir, service, phase1 }) => {
    const solo = await service.create({ prompt: 'Cloud solo logic game', multiplayer: false });
    await service.write(solo.game.id, [
      { path: 'index.html', content: '<!doctype html><script type="module">import { meta } from "./logic.js"; console.log(meta);</script>' },
      { path: 'logic.js', content: WORKING_LOGIC },
    ]);

    // 1. validate works in cloud mode
    const validation = await service.validate(solo.game.id);
    assert.equal(validation.passed, true, JSON.stringify(validation.diagnostics));

    // 2. simulate works directly, via HTTP gameHttp, via MCP dispatchGameTool, and via kernel opendesign_verify
    const directSim = await service.simulate(solo.game.id, { players: 1, scripts: 'reference', maxTicks: 10 });
    assert.deepEqual(directSim.result, { over: true, winners: ['player-1'], tick: 2 });

    const httpSim = await callGameHttpJson(
      dir,
      'POST',
      `${motionApiGamesBase}/${solo.game.id}/simulate`,
      { players: 1, scripts: 'reference', maxTicks: 10 },
    );
    assert.equal(httpSim.status, 200);
    assert.deepEqual(httpSim.body.result, { over: true, winners: ['player-1'], tick: 2 });

    const mcpSim = await dispatchGameTool(
      'openmotion_game_simulate',
      { id: solo.game.id, players: 1, scripts: 'reference', maxTicks: 10 },
      dir,
      repoRoot,
    ) as { result: { over: boolean; winners?: string[]; tick: number } };
    assert.deepEqual(mcpSim.result, { over: true, winners: ['player-1'], tick: 2 });

    const kernelSim = await phase1.callKernel('opendesign_verify', {
      studio: 'game',
      projectId: solo.game.id,
      verifier: 'simulate',
      scripts: 'reference',
      maxTicks: 10,
    }) as { result: { over: boolean; winners?: string[]; tick: number } };
    assert.deepEqual(kernelSim.result, { over: true, winners: ['player-1'], tick: 2 });

    const kernelVal = await phase1.callKernel('opendesign_verify', {
      studio: 'game',
      projectId: solo.game.id,
      verifier: 'validate',
    }) as { passed: boolean };
    assert.equal(kernelVal.passed, true);

    // 3. multiplayer publish + WebSocket room upgrade work in cloud mode
    const multi = await service.create({ prompt: 'Cloud multiplayer game', multiplayer: true });
    await service.write(multi.game.id, [
      { path: 'logic.js', content: WORKING_LOGIC },
    ]);
    const published = await service.publish(multi.game.id);
    assert.equal(published.game.status, 'published');
    assert.equal(published.game.maxPlayers, 2);

    const wsHost = new EventEmitter() as unknown as Server;
    const closeRooms = attachGameRooms(wsHost, dir);
    t.after(() => closeRooms());
    const socket = new CaptureSocket();
    wsHost.emit(
      'upgrade',
      {
        method: 'GET',
        url: `${motionApiGamesBase}/${multi.game.id}/rooms/room-1`,
        headers: {
          host: 'localhost',
          origin: 'null',
          upgrade: 'websocket',
          'sec-websocket-key': wsKey,
          'sec-websocket-version': '13',
        },
      },
      socket,
      Buffer.alloc(0),
    );
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.match(socket.output.toString('utf8'), /^HTTP\/1\.1 101 Switching Protocols\r\n/);
  });
});

test('QuickJS WASM sandbox blocks sandbox escapes, host access, prototype pollution, timeouts, OOM, and stack overflow', () => {
  // 1. Host surface probe: zero Node/host globals exposed, no V8 CallSite/Error.prepareStackTrace escape.
  const probe = new GameRuntime(HOST_SURFACE_PROBE_LOGIC, 'surface-probe');
  try {
    probe.setup(['p1']);
    const view = probe.view('p1');
    assert.deepEqual(view, {
      hasProcess: false,
      hasRequire: false,
      hasBuffer: false,
      hasFetch: false,
      hasWebAssembly: false,
      hasSetTimeout: false,
      hasDate: false,
      hasArrayBuffer: false,
      hasUint8Array: false,
      hasMathRandom: false,
      prepareStackTraceResult: 'string',
    });
  } finally {
    probe.dispose();
  }

  // 2. Dynamic code generation / constructor chain escape vectors all fail cleanly.
  const escapePayloads = [
    "this.constructor.constructor('return process')();",
    'Function("return process")();',
    'eval("process");',
    '({}).constructor.constructor("return process")();',
    '(() => {}).constructor("return globalThis.process")();',
    '(async () => {}).constructor("return process")();',
    '(function*(){}).constructor("return process")();',
    '(async function*(){}).constructor("return process")();',
  ];
  for (const payload of escapePayloads) {
    assert.throws(
      () => new GameRuntime(`${starterLogic}\n${payload}`, 'escape-check'),
      (error: unknown) => {
        assert.ok(error instanceof GameError);
        assert.equal(error.code, 'GAME_LOGIC_RUNTIME_ERROR');
        assert.match(error.message, /Code generation from strings disallowed/);
        return true;
      },
      `Payload should be blocked: ${payload}`,
    );
  }

  // 3. Static import / require / fetch attempts cannot access Node modules.
  for (const blocked of ['import("node:fs");', 'require("node:fs");']) {
    assert.throws(
      () => new GameRuntime(`${starterLogic}\n${blocked}`, 'import-check'),
      /cannot import\/require/,
    );
  }
  assert.throws(
    () => new GameRuntime(`${starterLogic}\narguments.callee;`, 'host-object-check'),
    (error: unknown) => error instanceof GameError && error.code === 'GAME_LOGIC_RUNTIME_ERROR',
  );
  const stackProbes = [
    [
      'Error.name Proxy',
      [
        'const error = new Error("probe");',
        'let leaked = false;',
        'error.name = new Proxy({}, {',
        '  get() {',
        '    leaked = typeof process !== "undefined";',
        '    return "name";',
        '  },',
        '});',
        'String(error.stack);',
      ].join('\n'),
    ],
    [
      'Error.prepareStackTrace',
      [
        'let leaked = false;',
        'Error.prepareStackTrace = () => {',
        '  leaked = typeof process !== "undefined";',
        '  return "stack";',
        '};',
        'String(new Error("probe").stack);',
      ].join('\n'),
    ],
  ] as const;
  for (const [label, probe] of stackProbes) {
    const runtime = new GameRuntime([
      'export const meta = { minPlayers: 1, maxPlayers: 1, tickRate: 20 };',
      probe,
      'export function setup() { return { leaked }; }',
      'export function validateAction() { return true; }',
      'export function applyAction(state) { return state; }',
      'export function isGameOver() { return { over: false }; }',
      'export function viewFor(state) { return state; }',
    ].join('\n'), `host-object-${label}`);
    try {
      runtime.setup(['p1']);
      assert.deepEqual(runtime.view('p1'), { leaked: false }, `${label} must not expose a host object`);
    } finally {
      runtime.dispose();
    }
  }
  assert.throws(
    () => new GameRuntime(`${starterLogic}\nfetch("http://127.0.0.1/");`, 'fetch-check'),
    (error: unknown) => error instanceof GameError && error.code === 'GAME_LOGIC_RUNTIME_ERROR',
  );

  // 4. Prototype pollution inside guest never affects host V8 or other GameRuntime instances.
  const polluter = new GameRuntime(
    `${starterLogic}\nObject.prototype.__OPENGAME_POLLUTED__ = "guest";`,
    'proto-1',
  );
  try {
    polluter.setup(['a']);
  } finally {
    polluter.dispose();
  }
  assert.equal(('__OPENGAME_POLLUTED__' in ({} as Record<string, unknown>)), false);
  const clean = new GameRuntime(
    [
      'export const meta = { minPlayers: 1, maxPlayers: 1, tickRate: 20 };',
      'export function setup() { return {}; }',
      'export function validateAction() { return true; }',
      'export function applyAction(state) { return state; }',
      'export function isGameOver() { return { over: false }; }',
      'export function viewFor() { return { polluted: "__OPENGAME_POLLUTED__" in {} }; }',
    ].join('\n'),
    'proto-2',
  );
  try {
    clean.setup(['a']);
    assert.deepEqual(clean.view('a'), { polluted: false });
  } finally {
    clean.dispose();
  }

  // 5. Infinite loop is terminated by the interrupt handler.
  assert.throws(
    () => new GameRuntime(`${starterLogic}\nwhile (true) {}`, 'infinite-loop'),
    (error: unknown) => {
      assert.ok(error instanceof GameError);
      assert.equal(error.code, 'GAME_LOGIC_RUNTIME_ERROR');
      assert.match(error.message, /timed out/i);
      return true;
    },
  );

  // 6. Memory exhaustion (JS object/string heap and disabled TypedArray/ArrayBuffer intrinsics)
  // is contained without crashing or poisoning host Node.
  for (let round = 0; round < 3; round++) {
    assert.throws(
      () => new GameRuntime(
        `${starterLogic}\nconst hog = []; for (let i = 0; i < 1000000; i++) hog.push({ i, s: "abcdefghij" + i });`,
        `oom-objects-${round}`,
      ),
      (error: unknown) => {
        assert.ok(error instanceof GameError);
        assert.equal(error.code, 'GAME_LOGIC_RUNTIME_ERROR');
        assert.match(error.message, /logic\.js runtime error|resource limit|memory limit|timed out/i);
        return true;
      },
    );
  }
  for (const memoryPayload of [
    'const hog = []; for (let i = 0; i < 64; i++) hog.push(new Uint8Array(1024 * 1024));',
    'const hog = []; for (let i = 0; i < 64; i++) hog.push(new ArrayBuffer(1024 * 1024));',
    'globalThis.__hog = []; for (let i = 0; i < 16; i++) globalThis.__hog.push(String.fromCharCode(65 + i).repeat(1024 * 1024));',
  ]) {
    assert.throws(
      () => new GameRuntime(`${starterLogic}\n${memoryPayload}`, 'oom-memory'),
      (error: unknown) => {
        assert.ok(error instanceof GameError);
        assert.equal(error.code, 'GAME_LOGIC_RUNTIME_ERROR');
        assert.match(error.message, /memory limit|logic\.js runtime error|timed out/i);
        return true;
      },
      `Memory bomb should be rejected: ${memoryPayload}`,
    );
  }

  // 7. Deep recursion is contained by the 128 KiB QuickJS stack limit without overflowing host WASM stack.
  for (let round = 0; round < 3; round++) {
    assert.throws(
      () => new GameRuntime(`${starterLogic}\nfunction boom(n) { return boom(n + 1) + 1; } boom(0);`, `stack-check-${round}`),
      (error: unknown) => {
        assert.ok(error instanceof GameError);
        assert.equal(error.code, 'GAME_LOGIC_RUNTIME_ERROR');
        assert.match(error.message, /logic\.js runtime error|resource limit|stack limit/i);
        return true;
      },
    );
  }

  // 8. Adversarial thrown values (30-level DAG bomb, hostile getter, hostile Proxy, Promise throw)
  // never trigger host V8 OOM, QuickJSUseAfterFree double-dispose, or guest code execution during error classification.
  for (const [label, throwPayload] of [
    ['30-level DAG', 'let x = { a: 1 }; for (let i = 0; i < 30; i++) x = { a: x, b: x }; throw x;'],
    ['hostile getter', 'const leak = []; throw { get code() { for (let i = 0; i < 40; i++) leak.push("A".repeat(1024 * 1024)); return "MEMORY_LIMIT"; } };'],
    ['hostile Proxy', 'throw new Proxy({}, { get() { while (true) {} } });'],
    ['thrown Promise', 'throw Promise.resolve(1);'],
  ] as const) {
    const start = Date.now();
    assert.throws(
      () => new GameRuntime(`${starterLogic}\n${throwPayload}`, `throw-${label}`),
      (error: unknown) => {
        assert.ok(error instanceof GameError, `${label} must throw GameError`);
        assert.equal(error.code, 'GAME_LOGIC_RUNTIME_ERROR');
        assert.equal(error.message, 'logic.js runtime error');
        return true;
      },
    );
    assert.ok(Date.now() - start < 500, `${label} throw must complete in O(1) without host expansion or getter execution`);
  }

  // 9. Deeply nested AST is handled iteratively without host V8 stack overflow.
  assert.throws(
    () => new GameRuntime(`${starterLogic}\nconst nested = ${'('.repeat(3000)}1${')'.repeat(3000)};`, 'deep-ast'),
    (error: unknown) => {
      assert.ok(error instanceof GameError);
      assert.equal(error.code, 'GAME_LOGIC_RUNTIME_ERROR');
      return true;
    },
  );

  // 10. Caught internal EvalError followed by a custom throw must not misclassify or leak the custom error.
  assert.throws(
    () => new GameRuntime(
      `${starterLogic}\ntry { eval("1"); } catch {} throw new Error("CUSTOM_PRIVATE_ERROR_TEXT");`,
      'caught-eval-then-throw',
    ),
    (error: unknown) => {
      assert.ok(error instanceof GameError);
      assert.equal(error.message, 'logic.js runtime error');
      assert.doesNotMatch(error.message, /CUSTOM_PRIVATE_ERROR_TEXT/);
      return true;
    },
  );

  // 11. Guest code has zero lexical access to bootstrap closure internals (__errorChannel, __ctx, __state, __seed).
  const lexicalProbe = new GameRuntime(
    [
      'export const meta = { minPlayers: 1, maxPlayers: 1, tickRate: 20 };',
      'export function setup() {',
      '  return {',
      '    hasErrorChannel: typeof __errorChannel !== "undefined",',
      '    hasSeed: typeof __seed !== "undefined",',
      '    hasCtx: typeof __ctx !== "undefined",',
      '    hasState: typeof __state !== "undefined",',
      '  };',
      '}',
      'export function validateAction() { return true; }',
      'export function applyAction(state) { return state; }',
      'export function isGameOver() { return { over: false }; }',
      'export function viewFor(state) { return state; }',
    ].join('\n'),
    'lexical-isolation',
  );
  try {
    lexicalProbe.setup(['p1']);
    assert.deepEqual(lexicalProbe.view('p1'), {
      hasErrorChannel: false,
      hasSeed: false,
      hasCtx: false,
      hasState: false,
    });
  } finally {
    lexicalProbe.dispose();
  }

  // 12. Aggregate operation budget stops multi-tick spin DoS across simulate/validate calls.
  const spinningLogic = [
    'export const meta = { minPlayers: 1, maxPlayers: 1, tickRate: 20, serverTick: true };',
    'export function setup() { return { ticks: 0 }; }',
    'export function validateAction() { return true; }',
    'export function applyAction(state) { let acc = 0; for (let i = 0; i < 120000; i++) acc += i; return { ticks: state.ticks + 1, acc }; }',
    'export function isGameOver() { return { over: false }; }',
    'export function viewFor(state) { return state; }',
  ].join('\n');
  const budgeted = new GameRuntime(spinningLogic, 'aggregate-budget', { totalBudgetMs: 150 });
  const budgetStart = Date.now();
  try {
    budgeted.setup(['p1']);
    assert.throws(
      () => {
        for (let tick = 1; tick <= 500; tick++) budgeted.tick(tick);
      },
      (error: unknown) => {
        assert.ok(error instanceof GameError);
        assert.equal(error.code, 'GAME_LOGIC_RUNTIME_ERROR');
        assert.match(error.message, /timed out/i);
        return true;
      },
    );
  } finally {
    budgeted.dispose();
  }
  assert.ok(Date.now() - budgetStart < 1000, 'Aggregate runtime budget must abort multi-tick spin promptly');

  // 12b. Legitimate large-state game near the 2 MiB state JSON bound fits cleanly inside the 8 MiB runtime budget.
  const largeStateLogic = [
    'export const meta = { minPlayers: 1, maxPlayers: 1, tickRate: 20 };',
    'export function setup() { return { chunks: Array.from({ length: 1500 }, (_, i) => "x".repeat(1000) + i), count: 0 }; }',
    'export function validateAction() { return true; }',
    'export function applyAction(state) { state.count += 1; return state; }',
    'export function isGameOver(state) { return { over: state.count >= 1, winners: state.count >= 1 ? ["p1"] : [] }; }',
    'export function viewFor(state) { return { count: state.count, chunks: state.chunks.length }; }',
  ].join('\n');
  const largeRt = new GameRuntime(largeStateLogic, 'large-state-boundary', { totalBudgetMs: 1000 });
  try {
    largeRt.setup(['p1']);
    largeRt.apply('p1', { type: 'step' });
    assert.deepEqual(largeRt.view('p1'), { count: 1, chunks: 1500 });
    assert.deepEqual(largeRt.over(), { over: true, winners: ['p1'] });
  } finally {
    largeRt.dispose();
  }

  // 13. Repeated instantiation and disposal stays healthy without leaking WASM memory.
  for (let i = 0; i < 50; i++) {
    const rt = new GameRuntime(starterLogic, `stress-${i}`);
    try {
      rt.setup(['p1', 'p2']);
      rt.tick(1);
      rt.apply('p1', { type: 'score' });
      assert.deepEqual(rt.view('p1'), { scores: { p1: 1, p2: 0 } });
    } finally {
      rt.dispose();
    }
  }
});

test('classifyUnexpectedGameHttpError redacts untagged downstream 4xx errors while preserving explicitly marked client validation errors', async t => {
  // Untagged downstream errors carrying numeric .status (e.g. SDK/S3/upstream 4xx) MUST NOT echo error.message.
  for (const [status, secretMessage] of [
    [400, 'Downstream SQL syntax error at internal table'],
    [403, 'S3 AccessDenied: arn:aws:s3:::private-bucket/internal-key'],
    [404, 'Upstream internal object /srv/data/tenant-1 missing'],
    [409, 'Upstream lock conflict on internal shard 7'],
    [429, 'Upstream provider quota exceeded for key sk_internal_secret'],
  ] as const) {
    const classified = classifyUnexpectedGameHttpError(Object.assign(new Error(secretMessage), { status }));
    assert.deepEqual(classified, { status: 500, message: 'Internal game service error' });
    assert.doesNotMatch(classified.message, new RegExp(secretMessage.slice(0, 12)));
  }

  // Non-Error plain objects with numeric .status are also redacted.
  assert.deepEqual(
    classifyUnexpectedGameHttpError({ status: 400, message: 'spoofed object' }),
    { status: 500, message: 'Internal game service error' },
  );

  // Explicitly tagged safe client HTTP errors preserve their status and message; mutating .status later cannot alter it.
  const tagged400 = markSafeClientHttpError(new Error('Invalid remix skin'), 400);
  assert.deepEqual(classifyUnexpectedGameHttpError(tagged400), { status: 400, message: 'Invalid remix skin' });
  tagged400.status = 418;
  assert.deepEqual(classifyUnexpectedGameHttpError(tagged400), { status: 400, message: 'Invalid remix skin' });

  assert.deepEqual(
    classifyUnexpectedGameHttpError(markSafeClientHttpError(new Error('Payload too large'), 413)),
    { status: 413, message: 'Payload too large' },
  );
  assert.deepEqual(
    classifyUnexpectedGameHttpError(markSafeClientHttpError(new Error('Unsupported media type'), 415)),
    { status: 415, message: 'Unsupported media type' },
  );

  // Intentional remixSelectionInput validation error is marked safe and classified as 400.
  let remixError: unknown;
  try {
    remixSelectionInput({ skinId: '../bad/skin' });
  } catch (error) {
    remixError = error;
  }
  assert.deepEqual(classifyUnexpectedGameHttpError(remixError), { status: 400, message: 'Invalid remix skin' });

  assert.deepEqual(
    classifyUnexpectedGameHttpError(new URIError('URI malformed')),
    { status: 400, message: 'Invalid URL encoding' },
  );
  assert.deepEqual(
    classifyUnexpectedGameHttpError(Object.assign(new Error('/etc/passwd missing'), { code: 'ENOENT' })),
    { status: 404, message: 'Game resource not found' },
  );
  assert.deepEqual(
    classifyUnexpectedGameHttpError(new SyntaxError('Unexpected token x in JSON')),
    { status: 400, message: 'Invalid JSON request body' },
  );
  const internal = classifyUnexpectedGameHttpError(new Error('ECONNREFUSED postgres://internal-host:5432'));
  assert.deepEqual(internal, { status: 500, message: 'Internal game service error' });

  // End-to-end check through server.ts handler -> gameHttp: 415 (wrong Content-Type), 413 (oversized JSON),
  // and remix validation 400 are preserved while untagged downstream 403/404 are redacted to 500.
  await withWorkspace(t, async ({ dir }) => {
    const store = new WorkspaceStore(dir);
    const callServer = async (
      method: string,
      urlPath: string,
      headers: Record<string, string>,
      rawBody: string,
    ): Promise<{ status: number; body: Record<string, unknown> }> => {
      const req = Object.assign(Readable.from([Buffer.from(rawBody, 'utf8')]), {
        method,
        url: urlPath,
        headers: { host: '127.0.0.1:4173', origin: 'http://127.0.0.1:4173', ...headers },
        socket: { remoteAddress: '127.0.0.1' },
      }) as unknown as IncomingMessage;
      let status = 0;
      let payload = '';
      const res = Object.assign(new EventEmitter(), {
        writeHead(code: number) {
          status = code;
          return this;
        },
        setHeader() {
          return this;
        },
        end(chunk?: string | Buffer) {
          if (chunk !== undefined) payload += String(chunk);
          this.emit('finish');
          return this;
        },
      }) as unknown as ServerResponse;
      await serverHandler(req, res, store, { runtimeRoot: repoRoot } as Parameters<typeof serverHandler>[3]);
      return { status, body: JSON.parse(payload) as Record<string, unknown> };
    };

    const wrongCt = await callServer(
      'POST',
      `${motionApiGamesBase}/random-trial`,
      { 'content-type': 'text/plain' },
      '{}',
    );
    assert.equal(wrongCt.status, 415);

    const tooLarge = await callServer(
      'POST',
      `${motionApiGamesBase}/random-trial`,
      { 'content-type': 'application/json' },
      JSON.stringify({ pad: 'a'.repeat(300 * 1024) }),
    );
    assert.equal(tooLarge.status, 413);

    // Untagged downstream 403 thrown inside gameHttp input/handler is redacted to 500.
    let redactedStatus = 0;
    let redactedPayload = '';
    const req = Object.assign(Readable.from([]), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
    }) as unknown as IncomingMessage;
    const res = {
      writeHead(code: number) {
        redactedStatus = code;
        return this;
      },
      end(chunk?: string | Buffer) {
        if (chunk !== undefined) redactedPayload += String(chunk);
        return this;
      },
    } as unknown as ServerResponse;
    await gameHttp(
      req,
      res,
      new URL(`${motionApiGamesBase}/random-trial`, 'http://127.0.0.1'),
      dir,
      async () => {
        throw Object.assign(new Error('S3 AccessDenied: secret-bucket-name'), { status: 403 });
      },
      repoRoot,
    );
    assert.equal(redactedStatus, 500);
    assert.deepEqual(JSON.parse(redactedPayload), { error: 'Internal game service error' });
    assert.doesNotMatch(redactedPayload, /secret-bucket-name/);
  });
});

test('attachGameRooms marks room failed and disposes runtime when setup() throws', async t => {
  const setupFailureCases = [
    {
      label: 'setup OOM',
      logic: [
        'export const meta = { minPlayers: 1, maxPlayers: 2, tickRate: 20 };',
        'export function setup() { const hog = []; for (let i = 0; i < 16; i++) hog.push(String.fromCharCode(65 + i).repeat(1024 * 1024)); return { hog }; }',
        'export function validateAction() { return true; }',
        'export function applyAction(state) { return state; }',
        'export function isGameOver() { return { over: false }; }',
        'export function viewFor(state) { return state; }',
      ].join('\n'),
      expectedFirstError: /memory limit|logic\.js runtime error|timed out/i,
    },
    {
      label: 'setup runtime throw',
      logic: [
        'export const meta = { minPlayers: 1, maxPlayers: 2, tickRate: 20 };',
        'export function setup() { throw new Error("PRIVATE_SETUP_BOOM"); }',
        'export function validateAction() { return true; }',
        'export function applyAction(state) { return state; }',
        'export function isGameOver() { return { over: false }; }',
        'export function viewFor(state) { return state; }',
      ].join('\n'),
      expectedFirstError: /logic\.js runtime error/,
    },
  ];

  await withWorkspace(t, async ({ dir, service }) => {
    const wsHost = new EventEmitter() as unknown as Server;
    const closeRooms = attachGameRooms(wsHost, dir);
    t.after(() => closeRooms());

    for (const scenario of setupFailureCases) {
      const created = await service.create({ prompt: `Room ${scenario.label}`, multiplayer: true });
      await service.write(created.game.id, [{ path: 'logic.js', content: scenario.logic }]);

      const socket = new CaptureSocket();
      wsHost.emit(
        'upgrade',
        {
          method: 'GET',
          url: `${motionApiGamesBase}/${created.game.id}/rooms/room-${scenario.label.replace(/\s+/g, '-')}`,
          headers: {
            host: 'localhost',
            origin: 'null',
            upgrade: 'websocket',
            'sec-websocket-key': wsKey,
            'sec-websocket-version': '13',
          },
        },
        socket,
        Buffer.alloc(0),
      );
      await t.waitFor(() => assert.ok(socket.output.includes('\r\n\r\n'), 'Missing room upgrade headers'), { timeout: 5_000, interval: 10 });
      assert.match(socket.output.toString('utf8'), /^HTTP\/1\.1 101 Switching Protocols\r\n/);

      socket.emit('data', encodeMaskedWsText({ type: 'join', name: 'Player 1' }));
      socket.emit('data', encodeMaskedWsText({ type: 'start' }));
      socket.emit('data', encodeMaskedWsText({ type: 'start' }));
      socket.emit('data', encodeMaskedWsText({ type: 'input', action: { type: 'noop' } }));
      await new Promise(resolve => setTimeout(resolve, 20));

      const frames = decodeServerWsTextFrames(socket.output);
      const errors = frames.filter(frame => frame.type === 'error');
      assert.equal(errors.length, 3, `${scenario.label}: expected 3 error frames, got ${JSON.stringify(frames)}`);
      assert.match(String(errors[0].message), scenario.expectedFirstError, scenario.label);
      assert.equal(errors[1].message, 'Room simulation failed', `${scenario.label}: second start must report Room simulation failed`);
      assert.equal(errors[2].message, 'Room simulation failed', `${scenario.label}: subsequent input must report Room simulation failed`);
      for (const errFrame of errors) {
        assert.doesNotMatch(String(errFrame.message), /has been disposed/i);
        assert.doesNotMatch(String(errFrame.message), /PRIVATE_SETUP_BOOM/);
      }
      socket.destroy();
    }
  });
});

test('GameLogicExecutionLimiter enforces per-tenant and global concurrency, rolling-window, and shared cross-replica rate limits', async t => {
  // 1. Deterministic unit tests for concurrency, rolling-window, tenant isolation, and bounded map eviction.
  let clock = 10_000;
  const limiter = new GameLogicExecutionLimiter({
    windowMs: 1_000,
    maxPerTenantPerWindow: 3,
    maxGlobalPerWindow: 5,
    maxConcurrentPerTenant: 2,
    maxConcurrentGlobal: 3,
    maxTrackedTenants: 4,
    now: () => clock,
  });

  // Helper to hold a concurrency slot inside `limiter.run` until released.
  const holdSlot = (targetLimiter: GameLogicExecutionLimiter, tenant: string) => {
    let entered!: () => void;
    let release!: () => void;
    const enteredPromise = new Promise<void>(resolve => { entered = resolve; });
    const donePromise = targetLimiter.run(tenant, async () => {
      entered();
      await new Promise<void>(resolve => { release = resolve; });
    });
    return { enteredPromise, release: () => release(), donePromise };
  };

  // Per-tenant concurrency limit (2 allowed, 3rd returns 429).
  const holdA1 = holdSlot(limiter, 'tenant-a');
  const holdA2 = holdSlot(limiter, 'tenant-a');
  await Promise.all([holdA1.enteredPromise, holdA2.enteredPromise]);
  await assert.rejects(
    () => limiter.run('tenant-a', async () => 'blocked'),
    (error: unknown) => error instanceof GameError && error.status === 429 && error.code === 'GAME_LOGIC_RATE_LIMITED',
  );
  // Global concurrency limit (3 total across tenants; 4th returns 429).
  const holdB1 = holdSlot(limiter, 'tenant-b');
  await holdB1.enteredPromise;
  await assert.rejects(
    () => limiter.run('tenant-c', async () => 'blocked'),
    (error: unknown) => error instanceof GameError && error.status === 429 && error.code === 'GAME_LOGIC_RATE_LIMITED',
  );
  holdA1.release();
  holdA2.release();
  holdB1.release();
  await Promise.all([holdA1.donePromise, holdA2.donePromise, holdB1.donePromise]);

  // Per-tenant rolling window: tenant-a has 2 timestamps; 3rd succeeds, 4th returns 429 without spending global quota, tenant-b still succeeds.
  await limiter.run('tenant-a', async () => 'ok-3');
  await assert.rejects(
    () => limiter.run('tenant-a', async () => 'rate-limited'),
    (error: unknown) => error instanceof GameError && error.status === 429 && error.code === 'GAME_LOGIC_RATE_LIMITED',
  );
  await limiter.run('tenant-b', async () => 'ok-b2');

  // Global rolling window is now at 5 calls (3 from A + 2 from B); tenant-c hits global rate cap.
  await assert.rejects(
    () => limiter.run('tenant-c', async () => 'global-limited'),
    (error: unknown) => error instanceof GameError && error.status === 429 && error.code === 'GAME_LOGIC_RATE_LIMITED',
  );

  // Advancing past the rolling window resets both per-tenant and global buckets.
  clock += 1_001;
  await limiter.run('tenant-a', async () => 'after-reset');

  // Bounded tenant map handles many distinct tenants cleanly after window rollover.
  for (let i = 0; i < 10; i++) {
    clock += 1_001;
    await limiter.run(`ephemeral-${i}`, async () => 'ok');
  }

  // 1b. Shared distributed store (cloud multi-replica): two separate limiter instances share one quota.
  const sharedBuckets = new Map<string, number[]>();
  let sharedFail = false;
  const sharedStore = {
    async consume(key: string, limit: number, windowMs: number) {
      if (sharedFail) throw new Error('Redis briefly unavailable');
      const cutoff = clock - windowMs;
      const entries = (sharedBuckets.get(key) ?? []).filter(ts => ts > cutoff);
      if (entries.length >= limit) {
        sharedBuckets.set(key, entries);
        return { allowed: false };
      }
      entries.push(clock);
      sharedBuckets.set(key, entries);
      return { allowed: true };
    },
  };
  const replica1 = new GameLogicExecutionLimiter({
    windowMs: 1_000,
    maxPerTenantPerWindow: 3,
    maxGlobalPerWindow: 5,
    rateLimiter: sharedStore,
    now: () => clock,
  });
  const replica2 = new GameLogicExecutionLimiter({
    windowMs: 1_000,
    maxPerTenantPerWindow: 3,
    maxGlobalPerWindow: 5,
    rateLimiter: sharedStore,
    now: () => clock,
  });
  await replica1.run('ws-1:user-1', async () => 'r1-1');
  await replica2.run('ws-1:user-1', async () => 'r2-2');
  await replica1.run('ws-1:user-1', async () => 'r1-3');
  // 4th call on replica2 sees the shared quota exhausted by replica1 + replica2.
  await assert.rejects(
    () => replica2.run('ws-1:user-1', async () => 'r2-4'),
    (error: unknown) => error instanceof GameError && error.status === 429 && error.code === 'GAME_LOGIC_RATE_LIMITED',
  );
  // Repeated blocked calls from ws-1:user-1 do NOT spend the shared global budget for ws-2:user-2.
  await assert.rejects(
    () => replica1.run('ws-1:user-1', async () => 'r1-5'),
    (error: unknown) => error instanceof GameError && error.status === 429 && error.code === 'GAME_LOGIC_RATE_LIMITED',
  );
  await replica2.run('ws-2:user-2', async () => 'r2-other-1');
  await replica1.run('ws-2:user-2', async () => 'r1-other-2');
  // Shared global quota is now at 5 (3 + 2); a third tenant on replica2 hits the shared global cap.
  await assert.rejects(
    () => replica2.run('ws-3:user-3', async () => 'r2-global-cap'),
    (error: unknown) => error instanceof GameError && error.status === 429 && error.code === 'GAME_LOGIC_RATE_LIMITED',
  );
  // Transient shared-store outage falls back cleanly to local windowing without crashing.
  clock += 1_001;
  sharedFail = true;
  await replica1.run('ws-1:user-1', async () => 'fallback-ok');
  sharedFail = false;

  // 2. End-to-end HTTP + MCP simulate/validate burst guard on isolated tenant workspaces.
  await withWorkspace(t, async ({ dir: dirA, service: serviceA }) => {
    await withWorkspace(t, async ({ dir: dirB, service: serviceB }) => {
      const gameA = await serviceA.create({ prompt: 'Burst tenant A', multiplayer: false });
      await serviceA.write(gameA.game.id, [
        { path: 'index.html', content: '<!doctype html><script type="module">import { meta } from "./logic.js"; console.log(meta);</script>' },
        { path: 'logic.js', content: WORKING_LOGIC },
      ]);
      const gameB = await serviceB.create({ prompt: 'Healthy tenant B', multiplayer: false });
      await serviceB.write(gameB.game.id, [
        { path: 'index.html', content: '<!doctype html><script type="module">import { meta } from "./logic.js"; console.log(meta);</script>' },
        { path: 'logic.js', content: WORKING_LOGIC },
      ]);

      // Normal calls succeed.
      const normalRes = await callGameHttpJson(
        dirA,
        'POST',
        `${motionApiGamesBase}/${gameA.game.id}/simulate`,
        { players: 1, scripts: 'reference', maxTicks: 2 },
      );
      assert.equal(normalRes.status, 200);

      // Exhaust remaining 29 calls of tenant A's per-tenant rolling window (30/min default).
      for (let i = 0; i < 29; i++) {
        const sim = await serviceA.simulate(gameA.game.id, { players: 1, scripts: 'reference', maxTicks: 2 });
        assert.equal(sim.result.over, true);
      }

      // 31st call on tenant A returns 429 over HTTP, MCP simulate, and MCP validate.
      const throttledHttp = await callGameHttpJson(
        dirA,
        'POST',
        `${motionApiGamesBase}/${gameA.game.id}/simulate`,
        { players: 1, scripts: 'reference', maxTicks: 2 },
      );
      assert.equal(throttledHttp.status, 429);
      assert.equal(throttledHttp.body.code, 'GAME_LOGIC_RATE_LIMITED');

      await assert.rejects(
        () => dispatchGameTool('openmotion_game_simulate', { id: gameA.game.id, players: 1, scripts: 'reference', maxTicks: 2 }, dirA, repoRoot),
        (error: unknown) => error instanceof GameError && error.status === 429 && error.code === 'GAME_LOGIC_RATE_LIMITED',
      );
      await assert.rejects(
        () => dispatchGameTool('openmotion_game_validate', { id: gameA.game.id }, dirA, repoRoot),
        (error: unknown) => error instanceof GameError && error.status === 429 && error.code === 'GAME_LOGIC_RATE_LIMITED',
      );

      // Tenant B (separate workspace) is completely unaffected by tenant A's burst.
      const healthyHttp = await callGameHttpJson(
        dirB,
        'POST',
        `${motionApiGamesBase}/${gameB.game.id}/simulate`,
        { players: 1, scripts: 'reference', maxTicks: 2 },
      );
      assert.equal(healthyHttp.status, 200);
      const healthyVal = await serviceB.validate(gameB.game.id);
      assert.equal(healthyVal.passed, true);

      // Concurrent burst on tenant B exceeding per-tenant concurrency (4) rejects excess calls with 429
      // and releases slots cleanly once settled.
      const burstResults = await Promise.allSettled(
        Array.from({ length: 6 }, () => serviceB.simulate(gameB.game.id, { players: 1, scripts: 'reference', maxTicks: 2 })),
      );
      const fulfilled = burstResults.filter(r => r.status === 'fulfilled');
      const rejected429 = burstResults.filter(
        r => r.status === 'rejected' && r.reason instanceof GameError && r.reason.status === 429 && r.reason.code === 'GAME_LOGIC_RATE_LIMITED',
      );
      assert.equal(fulfilled.length, 4, 'at most 4 concurrent simulate calls should enter for one tenant');
      assert.equal(rejected429.length, 2, 'excess concurrent calls must return 429 GAME_LOGIC_RATE_LIMITED');

      // After concurrent burst completes, normal calls on tenant B succeed again.
      const recovered = await serviceB.simulate(gameB.game.id, { players: 1, scripts: 'reference', maxTicks: 2 });
      assert.equal(recovered.result.over, true);

      // promoteIfValid must rethrow transient 429 limiter rejections instead of swallowing them as invalid files.
      const draftGame = await serviceB.create({ prompt: 'Promote 429 rethrow check', multiplayer: false });
      await serviceB.write(draftGame.game.id, [
        {
          path: 'index.html',
          content: '<!doctype html><html><body><canvas id="c"></canvas><script type="module">import { meta } from "./logic.js"; document.body.dataset.game = String(meta.tickRate);</script></body></html>',
        },
        { path: 'logic.js', content: WORKING_LOGIC },
      ]);
      setGameLogicExecutionRateLimiter({ async consume() { return { allowed: false }; } });
      try {
        await assert.rejects(
          () => serviceB.promoteIfValid(draftGame.game.id),
          (error: unknown) => error instanceof GameError && error.status === 429 && error.code === 'GAME_LOGIC_RATE_LIMITED',
        );
        assert.equal((await serviceB.get(draftGame.game.id)).status, 'draft');
      } finally {
        setGameLogicExecutionRateLimiter(undefined);
      }
      // Once the rate limit clears, retrying promoteIfValid promotes the valid draft cleanly.
      assert.equal((await serviceB.promoteIfValid(draftGame.game.id)).status, 'ready');
    });
  });
});

test('guest runtime errors never leak raw thrown strings in HTTP 400 simulate or validate responses', async t => {
  const throwingLogic = [
    'export const meta = { minPlayers: 1, maxPlayers: 1, tickRate: 20 };',
    'export function setup() { return { score: 0 }; }',
    'export function validateAction() { return true; }',
    'export function applyAction() { throw new Error("ARBITRARY_SECRET_MARKER_MUST_NOT_LEAK"); }',
    'export function isGameOver() { return { over: false }; }',
    'export function viewFor(state) { return state; }',
    'export function referenceRoute() { return [{ fromTick: 1, toTick: 1, action: { type: "tap" } }]; }',
  ].join('\n');

  await withWorkspace(t, async ({ dir, service }) => {
    const created = await service.create({ prompt: 'Error leak check', multiplayer: false });
    await service.write(created.game.id, [
      { path: 'index.html', content: '<!doctype html><script type="module">import { meta } from "./logic.js"; console.log(meta);</script>' },
      { path: 'logic.js', content: throwingLogic },
    ]);

    const validation = await service.validate(created.game.id);
    assert.equal(validation.passed, false);
    assert.doesNotMatch(JSON.stringify(validation.diagnostics), /ARBITRARY_SECRET_MARKER_MUST_NOT_LEAK/);

    const simRes = await callGameHttpJson(
      dir,
      'POST',
      `${motionApiGamesBase}/${created.game.id}/simulate`,
      { players: 1, scripts: 'reference', maxTicks: 5 },
    );
    assert.equal(simRes.status, 400);
    assert.equal(simRes.body.code, 'GAME_LOGIC_RUNTIME_ERROR');
    assert.doesNotMatch(JSON.stringify(simRes.body), /ARBITRARY_SECRET_MARKER_MUST_NOT_LEAK/);
  });
});

test('packaged QuickJS sandbox runs GameRuntime without node_modules', async t => {
  const extracted = await mkdtemp(path.join(tmpdir(), 'opengame-qjs-package-'));
  t.after(() => rm(extracted, { recursive: true, force: true }));
  await mkdir(path.join(extracted, 'gateway'), { recursive: true });
  await mkdir(path.join(extracted, 'shared', 'vendor'), { recursive: true });

  for (const { name, data } of await packageQuickJsSandbox()) {
    await writeFile(path.join(extracted, name), data);
  }
  await copyFile(path.join(repoRoot, 'gateway/game-vm-runtime.ts'), path.join(extracted, 'gateway/game-vm-runtime.ts'));
  await copyFile(path.join(repoRoot, 'shared/game-error.ts'), path.join(extracted, 'shared/game-error.ts'));
  await copyFile(path.join(repoRoot, 'shared/vendor/acorn.mjs'), path.join(extracted, 'shared/vendor/acorn.mjs'));

  const script = `
    const { GameRuntime } = await import('./gateway/game-vm-runtime.ts');
    const rt = new GameRuntime(${JSON.stringify(WORKING_LOGIC)}, 'packaged');
    try {
      rt.setup(['p1']);
      rt.tick(1);
      rt.apply('p1', { type: 'score' });
      rt.tick(2);
      rt.apply('p1', { type: 'score' });
      const over = rt.over();
      if (!over.over || over.winners?.[0] !== 'p1') throw new Error('Unexpected over: ' + JSON.stringify(over));
    } finally {
      rt.dispose();
    }
  `;
  const result = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', script], {
    cwd: extracted,
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
});
