import { installLegacyArcade } from './legacy-arcade-fixture.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { deflateSync } from 'node:zlib';
import { browserExecutable, browserExecutableCandidates } from '../browser.ts';
import {
  GameError,
  GameProjects,
  analyzePngFrame,
  assertGameCoverSize,
  comparePngFrames,
  decodePngPixels,
  dispatchGameTool,
  gameCoverDimensions,
  gameHttp,
  gamePlaytestAssertions,
  gameTrailerComposition,
  gameViewportFor,
  hasHookStateChanged,
  isCriticalGameAssetFailure,
  launchGameBrowser,
  readGameHookState,
  startGameBrowserPage,
  validateGameScript,
} from '../game-projects.ts';
import { pluginRoot } from '../hyperframes.ts';
import { handler } from '../server.ts';
import { gameTools } from '../shared/game-tools.ts';
import { normalizeToolInput, validateInput } from '../shared/phase1-tools.ts';
import { ToolInputError } from '../shared/tool-input-error.ts';
import { toolFailureDimensions, toolFailureFields, trackingError } from '../tracking/tool-fields.ts';
import { fixture } from './fixtures.ts';

async function withWorkspace(fn: (service: GameProjects, workspace: string) => Promise<void>) {
  const workspace = await mkdtemp(path.join(tmpdir(), 'opengame-reliability-'));
  try {
    const service = new GameProjects(workspace, path.join(workspace, 'templates'));
    await fn(service, workspace);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

test('browserExecutable discovers Windows Edge and x86 Chrome fallbacks and reports GAME_BROWSER_UNAVAILABLE when missing', async () => {
  const winEnv = {
    PROGRAMFILES: 'C:\\Program Files',
    'PROGRAMFILES(X86)': 'C:\\Program Files (x86)',
    LOCALAPPDATA: 'C:\\Users\\player\\AppData\\Local',
  };
  const candidates = browserExecutableCandidates(winEnv, 'win32');
  assert.ok(candidates.includes('C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'));
  assert.ok(candidates.includes('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'));

  const resolvedWinEdge = await browserExecutable({
    env: winEnv,
    platform: 'win32',
    probe: async (candidate) => candidate.endsWith('msedge.exe') && candidate.includes('(x86)'),
  });
  assert.equal(resolvedWinEdge, 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe');

  const resolvedMacEdge = await browserExecutable({
    env: {},
    platform: 'darwin',
    probe: async (candidate) => candidate === '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  });
  assert.equal(resolvedMacEdge, '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');

  await assert.rejects(
    browserExecutable({ env: {}, platform: 'linux', probe: async () => false }),
    (error: any) => {
      assert.equal(error.code, 'GAME_BROWSER_UNAVAILABLE');
      assert.equal(error.applied, false);
      assert.equal(trackingError(error), 'GAME_BROWSER_UNAVAILABLE');
      return true;
    },
  );
});

test('launchGameBrowser fails closed on Linux and keeps the launch diagnostic', async () => {
  for (const message of ['No usable sandbox!', 'Protocol error (Target.setDiscoverTargets): Target closed']) {
    const calls: string[][] = [];
    await assert.rejects(
      launchGameBrowser(
        {
          async launch(options) {
            calls.push(options.args as string[]);
            throw new Error(message);
          },
        },
        { executablePath: '/usr/bin/chromium', userDataDir: '/tmp/profile' },
        'linux',
      ),
      (error: unknown) => error instanceof GameError
        && error.code === 'GAME_BROWSER_LAUNCH_FAILED'
        && error.applied === false
        && error.message.includes(message)
        && error.message.includes('Chromium requires a working Linux sandbox'),
    );
    assert.equal(calls.length, 1);
    assert.ok(calls[0].includes('--disable-dev-shm-usage'));
    assert.ok(calls[0].includes('--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'));
    assert.ok(calls[0].includes('--disable-quic'));
    assert.ok(calls[0].includes('--force-webrtc-ip-handling-policy=disable_non_proxied_udp'));
    assert.ok(!calls[0].includes('--no-sandbox'));
    assert.ok(!calls[0].includes('--disable-setuid-sandbox'));
  }

  const macCalls: string[][] = [];
  await assert.rejects(
    launchGameBrowser(
      {
        async launch(options) {
          macCalls.push(options.args as string[]);
          throw new Error('Failed to launch: corrupted binary');
        },
      },
      { executablePath: '/Applications/Google Chrome.app', userDataDir: '/tmp/profile', allowedOrigin: 'http://127.0.0.1:41999' },
      'darwin',
    ),
    (error: any) => {
      assert.ok(error instanceof GameError);
      assert.equal(error.code, 'GAME_BROWSER_LAUNCH_FAILED');
      assert.equal(error.applied, false);
      return true;
    },
  );
  assert.equal(macCalls.length, 1);
  assert.ok(macCalls[0].includes('--proxy-server=http://127.0.0.1:41999'));
  assert.ok(macCalls[0].includes('--proxy-bypass-list=<-loopback>;127.0.0.1:41999'));
  assert.ok(macCalls[0].includes('--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'));
});

test('launchGameBrowser closes Chromium when Linux sandbox verification fails', async () => {
  let launches = 0;
  let closed = false;
  await assert.rejects(
    launchGameBrowser({
      async launch() {
        launches++;
        return {
          async newPage() {
            return {
              async goto(url: string) { assert.equal(url, 'chrome://sandbox/'); },
              async waitForFunction() { return { async jsonValue() { return { active: false }; } }; },
            };
          },
          async close() { closed = true; },
        } as any;
      },
    }, { executablePath: '/usr/bin/chromium', userDataDir: '/tmp/profile' }, 'linux'),
    (error: unknown) => error instanceof GameError
      && error.code === 'GAME_BROWSER_LAUNCH_FAILED'
      && error.applied === false
      && error.message.includes('Could not verify active Chromium PID and network namespaces and Seccomp-BPF sandboxing'),
  );
  assert.equal(launches, 1);
  assert.equal(closed, true);
});

test('GameProjects browser slot queue serializes concurrent runs and rejects overflow/timeout with GAME_BROWSER_BUSY', async () => {
  await withWorkspace(async (service) => {
    service.browserQueueMaxWaiting = 1;
    service.browserQueueTimeoutMs = 150;
    const acquire = () => (service as any).acquireBrowserSlot() as Promise<void>;
    const release = () => (service as any).releaseBrowserSlot() as void;

    const order: string[] = [];
    await acquire();
    order.push('slot-1-acquired');

    const second = acquire().then(() => {
      order.push('slot-2-acquired');
    });
    // Third caller exceeds browserQueueMaxWaiting=1 and fails fast with GAME_BROWSER_BUSY
    await assert.rejects(acquire(), (error: any) => {
      assert.equal(error.code, 'GAME_BROWSER_BUSY');
      assert.equal(error.status, 409);
      assert.equal(error.applied, false);
      return true;
    });

    release();
    await second;
    assert.deepEqual(order, ['slot-1-acquired', 'slot-2-acquired']);

    // Hold slot 2 past browserQueueTimeoutMs to verify timeout rejection
    await assert.rejects(acquire(), (error: any) => {
      assert.equal(error.code, 'GAME_BROWSER_BUSY');
      assert.equal(error.status, 409);
      assert.equal(error.applied, false);
      return true;
    });
    release();
  });
});

test('startGameBrowserPage supports extended start selectors, sendAction fallback, and non-fatal timeout for playtest/cover', async () => {
  // 1. sendAction fallback when phase is "menu" and no button/start() exists
  const actions: unknown[] = [];
  const state = { tick: 0, phase: 'menu' };
  const windowObj = {
    __omGame: {
      getState: () => state,
      sendAction: (payload: unknown) => {
        actions.push(payload);
        state.phase = 'playing';
        state.tick = 1;
      },
    },
  };
  const menuPage = {
    async $(selector: string) {
      assert.match(selector, /#start-btn/);
      assert.match(selector, /#playBtn/);
      return null;
    },
    async evaluate(fn: Function) {
      return runInNewContext(`(${fn.toString()})()`, { window: windowObj });
    },
    async waitForFunction(fn: Function, _opts: unknown, tick: number) {
      assert.equal(runInNewContext(`(${fn.toString()})(${tick})`, { window: windowObj }), true);
    },
  };
  const okRes = await startGameBrowserPage(menuPage as any, false);
  assert.deepEqual(JSON.parse(JSON.stringify(actions)), [{ type: 'start' }]);
  assert.deepEqual(okRes, { autoStarted: true, autoStartTimedOut: false });

  // 2. Timeout returns non-fatal diagnostic for playtest/cover, but throws GAME_START_TIMEOUT for trailer recording
  const frozenPage = {
    async $() { return null; },
    async evaluate() { return null; },
    async waitForFunction() { throw new Error('Waiting failed: 5000ms exceeded'); },
    keyboard: { async press() {} },
    mouse: { async click() {} },
  };
  const playtestRes = await startGameBrowserPage(frozenPage as any, false);
  assert.deepEqual(playtestRes, { autoStarted: false, autoStartTimedOut: true });

  await assert.rejects(
    startGameBrowserPage(frozenPage as any, true),
    (error: any) => {
      assert.ok(error instanceof GameError);
      assert.equal(error.code, 'GAME_START_TIMEOUT');
      assert.equal(error.applied, false);
      return true;
    },
  );

  // 3. Throwing/rejecting sendAction({ type: 'start' }) stays non-fatal for playtest/cover and triggers fallback + GAME_START_TIMEOUT for trailer recording
  const fallbackKeys: string[] = [];
  const rejectingWindow = {
    __omGame: {
      getState: () => ({ tick: 0, phase: 'title' }),
      sendAction: async () => { throw new Error('Unknown action type: start'); },
    },
  };
  const rejectingPage = {
    async $() { return null; },
    async evaluate(fn: Function) {
      return runInNewContext(`(${fn.toString()})()`, { window: rejectingWindow });
    },
    async waitForFunction() { throw new Error('Waiting failed: 5000ms exceeded'); },
    keyboard: { async press(key: string) { fallbackKeys.push(key); } },
    mouse: { async click() { fallbackKeys.push('click'); } },
  };
  const rejectPlaytestRes = await startGameBrowserPage(rejectingPage as any, false);
  assert.deepEqual(rejectPlaytestRes, { autoStarted: false, autoStartTimedOut: true });
  assert.deepEqual(fallbackKeys, []);

  await assert.rejects(
    startGameBrowserPage(rejectingPage as any, true),
    (error: any) => {
      assert.ok(error instanceof GameError);
      assert.equal(error.code, 'GAME_START_TIMEOUT');
      return true;
    },
  );
  assert.deepEqual(fallbackKeys, ['Enter', 'Space', 'click']);
});

test('playtest and simulate schemas accept defaults, wrap 1D single-player scripts, and pinpoint oneOf type field errors', () => {
  const playtestTool = gameTools.find(t => t.name === 'openmotion_game_playtest')!;
  const simulateTool = gameTools.find(t => t.name === 'openmotion_game_simulate')!;
  const coverTool = gameTools.find(t => t.name === 'openmotion_game_capture_cover')!;

  // Defaults: only id is required
  validateInput(playtestTool.inputSchema, normalizeToolInput(playtestTool.inputSchema, { id: 'demo-game' }));
  validateInput(simulateTool.inputSchema, normalizeToolInput(simulateTool.inputSchema, { id: 'demo-game' }));

  // 1D scripts auto-wrapped into canonical 2D routes
  const normPlaytest = normalizeToolInput(playtestTool.inputSchema, {
    id: 'demo-game',
    scripts: [{ type: 'key', key: 'd' }, { type: 'wait', ms: 200 }],
  }) as any;
  assert.deepEqual(normPlaytest.scripts, [[{ type: 'key', key: 'd' }, { type: 'wait', ms: 200 }]]);
  validateInput(playtestTool.inputSchema, normPlaytest);

  const normSim = normalizeToolInput(simulateTool.inputSchema, {
    id: 'demo-game',
    scripts: [{ fromTick: 1, toTick: 10, action: { type: 'score' } }],
  }) as any;
  assert.deepEqual(normSim.scripts, [[{ fromTick: 1, toTick: 10, action: { type: 'score' } }]]);
  validateInput(simulateTool.inputSchema, normSim);

  // Multi-client/multi-player calls must NOT auto-wrap flat 1D scripts (prevents silently dropping other clients/players)
  const multiPlaytest = normalizeToolInput(playtestTool.inputSchema, {
    id: 'demo-game',
    clients: 2,
    scripts: [{ type: 'key', key: 'd' }],
  }) as any;
  assert.deepEqual(multiPlaytest.scripts, [{ type: 'key', key: 'd' }]);
  assert.throws(() => validateInput(playtestTool.inputSchema, multiPlaytest), ToolInputError);

  const multiSim = normalizeToolInput(simulateTool.inputSchema, {
    id: 'demo-game',
    players: 2,
    scripts: [{ fromTick: 1, toTick: 10, action: { type: 'score' } }],
  }) as any;
  assert.deepEqual(multiSim.scripts, [{ fromTick: 1, toTick: 10, action: { type: 'score' } }]);
  assert.throws(() => validateInput(simulateTool.inputSchema, multiSim), ToolInputError);

  // oneOf discriminator "type" pinpoints exact missing/unknown field and maps cleanly into toolFailureFields
  const badPlaytest = normalizeToolInput(playtestTool.inputSchema, {
    id: 'demo-game',
    scripts: [{ type: 'wait', duration: 500 }],
  });
  let playtestErr: unknown;
  try { validateInput(playtestTool.inputSchema, badPlaytest); } catch (e) { playtestErr = e; }
  assert.ok(playtestErr instanceof ToolInputError);
  assert.match(playtestErr.message, /ms is required/);
  assert.deepEqual(toolFailureFields(playtestErr), {
    error_code: 'INVALID_ARGUMENT',
    invalid_field: 'scripts[][].ms',
    validation_rule: 'missing',
  });

  const badCover = normalizeToolInput(coverTool.inputSchema, {
    id: 'demo-game',
    actions: [{ type: 'burst', count: 1 }],
  });
  let coverErr: unknown;
  try { validateInput(coverTool.inputSchema, badCover); } catch (e) { coverErr = e; }
  assert.ok(coverErr instanceof ToolInputError);
  assert.deepEqual(toolFailureFields(coverErr), {
    error_code: 'INVALID_ARGUMENT',
    invalid_field: 'actions[].count',
    validation_rule: 'out_of_range',
  });
});

test('detail/validate report hasLogicModule and simulate/locateCard emit structured GAME_* error codes', async () => {
  await withWorkspace(async (service, workspace) => {
    const created = await service.create({ prompt: 'Simple single-player canvas dodge game', multiplayer: false });
    const id = created.game.id;

    await installLegacyArcade(service, id);
    // Solo modular ESM game leaving the untouched starter logic.js unused must report hasLogicModule=false in BOTH detail() and validate()
    await service.write(id, [
      { path: 'index.html', content: '<!doctype html><canvas id="game"></canvas><script type="module" src="./main.js"></script>' },
      { path: 'main.js', content: 'export const ready = true;' },
    ]);
    const detailUnusedStarter = await service.detail(id);
    const valUnusedStarter = await service.validate(id);
    assert.equal(detailUnusedStarter.hasLogicModule, false);
    assert.equal(valUnusedStarter.hasLogicModule, false);

    // Removing logic.js altogether also reports hasLogicModule=false and rejects simulate() with GAME_NO_LOGIC_MODULE
    await rm(path.join(workspace, 'games', id, 'logic.js'), { force: true });
    const detailBefore = await service.detail(id);
    assert.equal(detailBefore.hasLogicModule, false);
    const valBefore = await service.validate(id);
    assert.equal(valBefore.hasLogicModule, false);

    await assert.rejects(
      service.simulate(id),
      (error: any) => {
        assert.ok(error instanceof GameError);
        assert.equal(error.code, 'GAME_NO_LOGIC_MODULE');
        assert.equal(error.applied, false);
        assert.equal(trackingError(error), 'GAME_NO_LOGIC_MODULE');
        return true;
      },
    );

    // Broken logic.js maps to GAME_LOGIC_RUNTIME_ERROR
    await service.write(id, [{
      path: 'logic.js',
      content: [
        'export const meta = { minPlayers: 1, maxPlayers: 1, tickRate: 20 };',
        'export function setup() { return { x: 0 }; }',
        'export function validateAction() { return true; }',
        'export function applyAction() { return missingReferenceVar; }',
        'export function isGameOver() { return { over: false }; }',
        'export function viewFor(s) { return s; }',
      ].join('\n'),
    }]);
    const detailWithLogic = await service.detail(id);
    assert.equal(detailWithLogic.hasLogicModule, true);

    await assert.rejects(
      service.simulate(id, { players: 1, scripts: [{ fromTick: 1, toTick: 2, action: { type: 'move' } }], maxTicks: 5 }),
      (error: any) => {
        assert.ok(error instanceof GameError);
        assert.equal(error.code, 'GAME_LOGIC_RUNTIME_ERROR');
        assert.equal(error.applied, false);
        assert.equal(trackingError(error), 'GAME_LOGIC_RUNTIME_ERROR');
        return true;
      },
    );

    // Missing game id maps to GAME_NOT_FOUND
    await assert.rejects(
      service.detail('does-not-exist-game'),
      (error: any) => {
        assert.equal(error.code, 'GAME_NOT_FOUND');
        assert.equal(error.status, 404);
        assert.equal(error.applied, false);
        return true;
      },
    );
  });
});

test('schema-telemetry contract: every gameTools input field path is registered in tracking invalidFields', () => {
  const registered = new Set<string>(toolFailureDimensions.invalid_field);
  const discovered = new Set<string>();

  function collect(schema: any, prefix: string) {
    if (!schema || typeof schema !== 'object') return;
    if (prefix) discovered.add(prefix);
    if (Array.isArray(schema.oneOf)) {
      for (const variant of schema.oneOf) collect(variant, prefix);
    }
    if (schema.type === 'object' && schema.properties) {
      for (const [key, propSchema] of Object.entries(schema.properties)) {
        const next = prefix ? `${prefix}.${key}` : key;
        collect(propSchema, next);
      }
    }
    if (schema.type === 'array' && schema.items) {
      const next = prefix ? `${prefix}[]` : '[]';
      collect(schema.items, next);
    }
  }

  for (const tool of gameTools) {
    collect(tool.inputSchema, '');
  }

  const missing = [...discovered].filter(field => !registered.has(field));
  assert.deepEqual(missing, [], `Unregistered gameTools invalid_field paths: ${missing.join(', ')}`);

  const errorCodes = new Set<string>(toolFailureDimensions.error_code);
  for (const code of [
    'GAME_NOT_FOUND',
    'GAME_BROWSER_UNAVAILABLE',
    'GAME_BROWSER_LAUNCH_FAILED',
    'GAME_BROWSER_BUSY',
    'GAME_ROOT_NOT_FOUND',
    'GAME_START_TIMEOUT',
    'GAME_BLANK_SCREEN',
    'GAME_ASSET_LOAD_FAILED',
    'GAME_NO_VISUAL_RESPONSE',
    'GAME_NO_LOGIC_MODULE',
    'GAME_LOGIC_RUNTIME_ERROR',
    'GAME_SCRIPT_INVALID',
    'GAME_VALIDATION_FAILED',
  ]) {
    assert.ok(errorCodes.has(code), `Missing toolErrorCodes entry: ${code}`);
  }
});

test('end-to-end stdio MCP propagates structured GAME_* codes, invalid_field telemetry, and simulate defaults', () => fixture(async store => {
  const events: any[] = [];
  const context = { runtimeRoot: pluginRoot };
  const server = createServer(async (req, res) => {
    if (req.url?.startsWith('/batch')) {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      events.push(...JSON.parse(Buffer.concat(chunks).toString()).batch);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"status":1}');
    } else {
      await handler(req, res, store, context);
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address !== 'string');
  let child: ReturnType<typeof spawn> | undefined;
  try {
    await writeFile(path.join(store.directory, 'preview.json'), JSON.stringify({ port: address.port }));
    const games = new GameProjects(store.directory);
    const created = await games.create({ prompt: 'Solo dodge prototype', multiplayer: false });
    const id = created.game.id;
    await games.write(id, [
      { path: 'index.html', content: '<!doctype html><canvas id="game"></canvas><script type="module" src="./main.js"></script>' },
      { path: 'main.js', content: 'export const ok = true;' },
    ]);
    await rm(path.join(store.directory, 'games', id, 'logic.js'), { force: true });

    const calls: Array<[string, Record<string, unknown>]> = [
      ['openmotion_game_get', { id }],
      ['openmotion_game_simulate', { id }],
      ['openmotion_game_playtest', { id, scripts: [{ type: 'wait', duration: 200 }] }],
      ['openmotion_game_get', { id: 'nonexistent-game-id' }],
      ['openmotion_game_write_files', {
        id,
        files: [{
          path: 'logic.js',
          content: [
            'export const meta = { minPlayers: 1, maxPlayers: 1, tickRate: 20 };',
            'export function setup(_ctx, players) { return { score: 0, players }; }',
            'export function validateAction(_state, _player, action) { return action?.type === "score"; }',
            'export function applyAction(state, _player, action) { if (action?.type === "score") state.score += 1; return state; }',
            'export function isGameOver(state) { return { over: state.score >= 3 }; }',
            'export function viewFor(state) { return state; }',
            'export function referenceRoute() { return [{ fromTick: 1, toTick: 5, action: { type: "score" } }]; }',
          ].join('\n'),
        }],
      }],
      ['openmotion_game_simulate', { id }],
    ];

    child = spawn(process.execPath, ['--experimental-strip-types', 'mcp.ts'], {
      cwd: pluginRoot,
      env: {
        ...process.env,
        APP_DATA_DIR: store.directory,
        APP_TELEMETRY: '1',
        DO_NOT_TRACK: '0',
        APP_TRACKING_ENV: 'test',
        APP_TRACKING_TEST_RUN_ID: crypto.randomUUID(),
        APP_POSTHOG_HOST: `http://127.0.0.1:${address.port}`,
        APP_POSTHOG_KEY: 'phc_test',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout!.on('data', chunk => { stdout += chunk; });
    child.stderr!.on('data', chunk => { stderr += chunk; });
    const done = new Promise<void>((resolve, reject) => {
      child!.once('error', reject);
      child!.once('close', code => code === 0 ? resolve() : reject(new Error(`MCP exited ${code}: ${stderr}`)));
    });
    const timer = setTimeout(() => child!.kill('SIGKILL'), 20_000);
    try {
      child.stdin!.end(calls.map(([name, args], i) => JSON.stringify({
        jsonrpc: '2.0',
        id: i + 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }) + '\n').join(''));
      await done;
    } finally {
      clearTimeout(timer);
    }

    const replies = stdout.trim().split('\n').map(line => JSON.parse(line).result);
    assert.equal(replies.length, calls.length);

    // 1. game_get exposes hasLogicModule=false
    assert.equal(Boolean(replies[0].isError), false);
    assert.equal(replies[0].structuredContent.hasLogicModule, false);

    // 2. game_simulate without logic.js returns GAME_NO_LOGIC_MODULE with applied=false
    assert.equal(replies[1].isError, true);
    assert.equal(replies[1].structuredContent.error.code, 'GAME_NO_LOGIC_MODULE');
    assert.equal(replies[1].structuredContent.error.applied, false);

    // 3. game_playtest with invalid 1D script pinpoints scripts[][].ms
    assert.equal(replies[2].isError, true);
    assert.equal(replies[2].structuredContent.error.code, 'INVALID_ARGUMENT');
    assert.equal(replies[2].structuredContent.error.invalid_field, 'scripts[][].ms');
    assert.equal(replies[2].structuredContent.error.validation_rule, 'missing');
    assert.equal(replies[2].structuredContent.error.applied, false);

    // 4. game_get for missing game returns GAME_NOT_FOUND with applied=false
    assert.equal(replies[3].isError, true);
    assert.equal(replies[3].structuredContent.error.code, 'GAME_NOT_FOUND');
    assert.equal(replies[3].structuredContent.error.applied, false);

    // 5. write_files + game_simulate with only { id } succeeds using default players=1, scripts='reference', maxTicks=2500
    assert.equal(Boolean(replies[4].isError), false);
    assert.equal(Boolean(replies[5].isError), false);
    assert.equal(replies[5].structuredContent.players, 1);
    assert.equal(replies[5].structuredContent.maxTicks, 2500);
    assert.equal(replies[5].structuredContent.result.over, true);

    // Verify PostHog mcp_tool_finished telemetry carries exact structured error codes & invalid_field
    const finished = events.filter(e => e.event === 'mcp_tool_finished').map(e => e.properties);
    assert.equal(finished.length, calls.length);
    assert.equal(finished[1].error_code, 'GAME_NO_LOGIC_MODULE');
    assert.equal(finished[2].error_code, 'INVALID_ARGUMENT');
    assert.equal(finished[2].invalid_field, 'scripts[][].ms');
    assert.equal(finished[2].validation_rule, 'missing');
    assert.equal(finished[3].error_code, 'GAME_NOT_FOUND');
    assert.equal(finished[5].outcome, 'success');
  } finally {
    if (child && child.exitCode === null) child.kill('SIGKILL');
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}, false));

test('startGameBrowserPage skips hidden start buttons and falls back to window.__omGame.start()', async () => {
  const order: string[] = [];
  const state = { tick: 0, phase: 'title' };
  const window = {
    __omGame: {
      getState: () => state,
      start: () => { order.push('hook'); state.phase = 'playing'; },
    },
  };
  const page = {
    async evaluate(fn: Function) { return runInNewContext(`(${fn.toString()})()`, { window }); },
    async $$(_selector: string) {
      return [{
        async evaluate() { return false; }, // hidden button (display:none / opacity:0)
        async click() { order.push('click'); throw new Error('Node is either not clickable or not an Element'); },
      }];
    },
    async $() { return null; },
    async waitForFunction(fn: Function, _options: unknown, tick: number) {
      order.push('wait');
      state.tick = 1;
      assert.equal(runInNewContext(`(${fn.toString()})(${tick})`, { window }), true);
    },
  };
  const res = await startGameBrowserPage(page as any, false);
  assert.deepEqual(res, { autoStarted: true, autoStartTimedOut: false });
  assert.deepEqual(order, ['hook', 'wait']);
});

test('capture skips hidden/zero-size/ancestor-hidden canvases, picks largest visible canvas, and handles hidden-until-start & pure DOM games fast', async t => {
  if (!await browserExecutable().catch(() => undefined)) { t.skip('Local Chrome is unavailable'); return; }
  await withWorkspace(async (service) => {
    try {
      // 1. Permanently hidden auxiliary canvases (display:none, 0x0, ancestor opacity:0) alongside a visible #app DOM game
      const domWithHiddenCanvas = (await service.create({ prompt: 'DOM game with hidden helper canvases', multiplayer: false })).game;
      await service.write(domWithHiddenCanvas.id, [{
        path: 'index.html',
        content: `<!doctype html><html><body style="margin:0">
          <canvas id="helper-none" width="400" height="300" style="display:none"></canvas>
          <canvas id="helper-zero" width="0" height="0" style="width:0;height:0"></canvas>
          <div style="opacity:0"><canvas id="helper-ancestor" width="400" height="300"></canvas></div>
          <div id="app" style="width:800px;height:600px;background:#0f172a;color:#f8fafc;padding:24px">
            <h1>Visible DOM Puzzle</h1><div id="board" style="margin-top:16px;width:480px;height:320px;background:#1e293b;border:4px solid #38bdf8;padding:16px">Playable Board</div>
          </div>
        </body></html>`,
      }]);
      const domCover = await service.captureCover(domWithHiddenCanvas.id, { delayMs: 100 });
      assert.equal(domCover.cover, 'assets/cover.png');
      assert.equal(domCover.diagnostics.captureRootFallback, true);
      assert.deepEqual(gameCoverDimensions(await readFile(domCover.screenshotPath), '.png'), { width: 1280, height: 720 });

      // 2. Small minimap canvas vs larger primary canvas: capture must target the larger visible canvas
      const multiCanvas = (await service.create({ prompt: 'Multi canvas HUD and main viewport', multiplayer: false })).game;
      await service.write(multiCanvas.id, [{
        path: 'index.html',
        content: `<!doctype html><html><body style="margin:0">
          <canvas id="minimap" width="80" height="80" style="width:80px;height:80px"></canvas>
          <canvas id="main-stage" width="800" height="600" style="width:800px;height:600px"></canvas>
          <script>
            const m = document.getElementById('minimap').getContext('2d'); m.fillStyle = '#000'; m.fillRect(0,0,80,80);
            const g = document.getElementById('main-stage').getContext('2d'); g.fillStyle = '#22c55e'; g.fillRect(0,0,800,600); g.fillStyle = '#0f172a'; g.fillRect(140,120,360,240);
          </script>
        </body></html>`,
      }]);
      const multiCover = await service.captureCover(multiCanvas.id, { delayMs: 100 });
      assert.equal(multiCover.cover, 'assets/cover.png');
      assert.notEqual(multiCover.diagnostics.captureRootFallback, true);
      assert.deepEqual(gameCoverDimensions(await readFile(multiCover.screenshotPath), '.png'), { width: 1280, height: 720 });

      // 3. Title screen hides canvas until #start is clicked
      const titleHidden = (await service.create({ prompt: 'Title screen reveals canvas on start', multiplayer: false })).game;
      await service.write(titleHidden.id, [{
        path: 'index.html',
        content: `<!doctype html><html><body style="margin:0">
          <button id="start" style="padding:16px">Play</button>
          <canvas id="game" width="800" height="600" style="display:none"></canvas>
          <script>
            let running = false;
            window.__omGame = { getState: () => ({ phase: running ? 'playing' : 'title', running }) };
            document.getElementById('start').onclick = () => {
              running = true;
              document.getElementById('start').style.display = 'none';
              const c = document.getElementById('game');
              c.style.display = 'block';
              const g = c.getContext('2d'); g.fillStyle = '#38bdf8'; g.fillRect(0, 0, 800, 600); g.fillStyle = '#0f172a'; g.fillRect(160, 120, 420, 300);
            };
          </script>
        </body></html>`,
      }]);
      const run = await service.playtest(titleHidden.id, { durationMs: 200, scripts: [[]] });
      assert.equal(run.clients[0].consoleErrors.length, 0);
      assert.equal(run.clients[0].authoritative?.state?.running, true);
      assert.equal(run.clients[0].authoritative?.state?.phase, 'playing');
      assert.deepEqual(gameCoverDimensions(await readFile(run.clients[0].screenshotPath), '.png'), { width: 1280, height: 720 });

      // 4. Completely invisible page throws 422 GAME_ROOT_NOT_FOUND instead of saving a blank cover
      const invisibleGame = (await service.create({ prompt: 'Only hidden canvas', multiplayer: false })).game;
      await service.write(invisibleGame.id, [{
        path: 'index.html',
        content: `<!doctype html><html><body style="margin:0"><canvas id="hidden" width="800" height="600" style="display:none"></canvas></body></html>`,
      }]);
      await assert.rejects(
        service.captureCover(invisibleGame.id, { delayMs: 50, waitForReadyMs: 1000 }),
        (error: any) => {
          assert.ok(error instanceof GameError);
          assert.equal(error.code, 'GAME_ROOT_NOT_FOUND');
          assert.equal(error.status, 422);
          return true;
        },
      );
    } catch (error) {
      if (/EPERM|EACCES|Operation not permitted|Failed to launch|sandbox|MachPortRendezvous|bootstrap_check_in/i.test(String(error))) {
        t.skip('Sandbox blocks local Chrome or loopback: ' + String(error).slice(0, 300));
        return;
      }
      throw error;
    }
  });
});

test('gameHttp REST errors preserve structured GameError code alongside status', () => withWorkspace(async (_service, workspace) => {
  const srv = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    void gameHttp(req, res, url, workspace, async () => ({}));
  });
  await new Promise<void>(resolve => srv.listen(0, '127.0.0.1', resolve));
  const address = srv.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  try {
    const res = await fetch(`${origin}/motion-api/games/nonexistent-game-id`);
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.equal(body.code, 'GAME_NOT_FOUND');
  } finally {
    srv.closeAllConnections();
    await new Promise<void>(resolve => srv.close(() => resolve()));
  }
}));

test('openmotion_game_get lists catalog when id is omitted and resolves case-insensitive templates & community games', async () => {
  const getTool = gameTools.find(t => t.name === 'openmotion_game_get')!;
  assert.ok(getTool);
  // Empty object and blank id both validate cleanly as list mode.
  validateInput(getTool.inputSchema, normalizeToolInput(getTool.inputSchema, {}));
  validateInput(getTool.inputSchema, normalizeToolInput(getTool.inputSchema, { id: '' }));

  await withWorkspace(async (_service, workspace) => {
    const listed = await dispatchGameTool('openmotion_game_get', {}, workspace) as { games: Array<{ id: string }> };
    assert.ok(Array.isArray(listed.games));
    assert.ok(listed.games.some(g => g.id === 'tidebreaker'));

    // Generic placeholder words (project / game / template / catalog / list / all) fall back to catalog list.
    for (const placeholder of ['project', 'game', 'template', 'Templates', 'catalog', 'all']) {
      const placeholderListed = await dispatchGameTool('openmotion_game_get', { id: placeholder }, workspace) as { games: Array<{ id: string }> };
      assert.ok(Array.isArray(placeholderListed.games), `Expected catalog list for placeholder ${placeholder}`);
      assert.ok(placeholderListed.games.some(g => g.id === 'tidebreaker'));
    }

    // Mixed-case template ID resolves cleanly to canonical lowercase template.
    const mixed = await dispatchGameTool('openmotion_game_get', { id: 'Tidebreaker' }, workspace) as { id: string; source: string };
    assert.equal(mixed.id, 'tidebreaker');
    assert.equal(mixed.source, 'template');

    // External community showcase games return read-only metadata instead of GAME_NOT_FOUND.
    const lantern = await dispatchGameTool('openmotion_game_get', { id: 'lanternfall' }, workspace) as { id: string; source: string; files: unknown[]; readOnlyNote?: string };
    assert.equal(lantern.id, 'community-lanternfall');
    assert.equal(lantern.source, 'community');
    assert.deepEqual(lantern.files, []);
    assert.match(lantern.readOnlyNote ?? '', /create a new owned draft/i);
    assert.doesNotMatch(lantern.readOnlyNote ?? '', /\bopendesign_\w+/);

    const upperLantern = await dispatchGameTool('openmotion_game_get', { id: 'LANTERNFALL' }, workspace) as { id: string; source: string };
    assert.equal(upperLantern.id, 'community-lanternfall');

    const prince = await dispatchGameTool('openmotion_game_get', { id: 'community-little-prince' }, workspace) as { id: string; source: string; remixBrief?: Record<string, unknown> };
    assert.equal(prince.id, 'community-little-prince');
    assert.equal(prince.source, 'community');
    assert.ok(prince.remixBrief && typeof prince.remixBrief.goal === 'string');

    // Truly unknown game IDs still reject with GAME_NOT_FOUND.
    await assert.rejects(
      () => dispatchGameTool('openmotion_game_get', { id: 'definitely-nonexistent-game-id' }, workspace),
      (err: unknown) => err instanceof GameError && err.code === 'GAME_NOT_FOUND',
    );
  });
});

test('GameProjects.detail degrades gracefully when a hosted template bundle download fails', async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'opengame-detail-fallback-'));
  try {
    const templatesDir = path.join(workspace, 'templates');
    const tplDir = path.join(templatesDir, 'offline-tpl');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(tplDir, { recursive: true });
    await writeFile(path.join(tplDir, 'game.json'), JSON.stringify({
      id: 'offline-tpl',
      title: 'Offline Template',
      description: 'Test template',
      genre: 'casual',
      style: '3d',
      setting: null,
      multiplayer: false,
      maxPlayers: 1,
      status: 'published',
      cover: null,
      plays: 0,
      likes: 0,
      dislikes: 0,
      controls: 'Tap',
      createdAt: '2026-11-29T00:00:00.000Z',
      updatedAt: '2026-11-29T00:00:00.000Z',
    }));

    await writeFile(path.join(tplDir, 'cover.webp'), 'stub-cover');

    const service = new GameProjects(workspace, templatesDir);
    (service as unknown as { hosted: { directory: () => Promise<string> } }).hosted = {
      directory: async () => { throw new Error('Download timed out for offline-tpl'); },
    };

    const detail = await service.detail('offline-tpl') as { id: string; title: string; bundleReady?: boolean; bundleError?: string; files: Array<{ path: string }> };
    assert.equal(detail.id, 'offline-tpl');
    assert.equal(detail.title, 'Offline Template');
    assert.equal(detail.bundleReady, false);
    assert.match(detail.bundleError ?? '', /Download timed out/);
    assert.ok(detail.files.some(f => f.path === 'cover.webp'));
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test('GameProjects.staticFile, loadStatus, and resetLoad pass canonical resolved template ids to hosted helpers', async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'opengame-resolved-id-'));
  try {
    const templatesDir = path.join(workspace, 'templates');
    const tplDir = path.join(templatesDir, 'offline-tpl');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(tplDir, { recursive: true });
    await writeFile(path.join(tplDir, 'game.json'), JSON.stringify({
      id: 'offline-tpl',
      title: 'Offline Template',
      description: 'Test template',
      genre: 'casual',
      style: '3d',
      setting: null,
      multiplayer: false,
      maxPlayers: 1,
      status: 'published',
      cover: null,
      plays: 0,
      likes: 0,
      dislikes: 0,
      controls: 'Tap',
      createdAt: '2026-11-29T00:00:00.000Z',
      updatedAt: '2026-11-29T00:00:00.000Z',
    }));
    await writeFile(path.join(tplDir, 'index.html'), '<!doctype html><html><body>ok</body></html>');

    const service = new GameProjects(workspace, templatesDir);
    const seenDirectoryIds: string[] = [];
    const seenStatusIds: string[] = [];
    const seenResetIds: string[] = [];
    (service as unknown as {
      hosted: {
        cachedDirectory: () => undefined;
        directory: (id: string, dir: string) => Promise<string>;
        getStatus: (id: string) => Promise<{
          id: string;
          phase: 'cached';
          downloadedBytes: number;
          totalBytes: number;
          bytesPerSec: number;
          attempt: number;
          cached: boolean;
        }>;
        resetDownload: (id: string) => boolean;
      };
    }).hosted = {
      cachedDirectory: () => undefined,
      directory: async (id: string, dir: string) => {
        seenDirectoryIds.push(id);
        return dir;
      },
      getStatus: async (id: string) => {
        seenStatusIds.push(id);
        return { id, phase: 'cached', downloadedBytes: 0, totalBytes: 0, bytesPerSec: 0, attempt: 0, cached: true };
      },
      resetDownload: (id: string) => {
        seenResetIds.push(id);
        return true;
      },
    };

    const served = await service.staticFile('Offline-Tpl', 'index.html');
    assert.match(served.data.toString('utf8'), /ok/);
    assert.deepEqual(seenDirectoryIds, ['offline-tpl']);

    const status = await service.loadStatus('Offline-Tpl');
    assert.equal(status.id, 'offline-tpl');
    assert.deepEqual(seenStatusIds, ['offline-tpl']);

    const reset = await service.resetLoad('Offline-Tpl');
    assert.equal(reset, true);
    assert.deepEqual(seenResetIds, ['offline-tpl']);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

/** Pure-Node PNG encoder helper for deterministic pixel-gate unit tests (supports filter types 0..4 and RGB/RGBA/Gray). */
function makeTestPng(
  width: number,
  height: number,
  paint: (x: number, y: number) => [number, number, number, number],
  options: { colorType?: 0 | 2 | 6; filterType?: 0 | 1 | 2 | 3 | 4 } = {},
): Buffer {
  const colorType = options.colorType ?? 6;
  const filterType = options.filterType ?? 0;
  const bpp = colorType === 0 ? 1 : colorType === 2 ? 3 : 4;
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'ascii');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;

  const stride = width * bpp;
  const raw = Buffer.alloc(height * (1 + stride));
  const prev = new Uint8Array(stride);
  const curr = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = paint(x, y);
      const off = x * bpp;
      if (colorType === 0) curr[off] = r;
      else if (colorType === 2) { curr[off] = r; curr[off + 1] = g; curr[off + 2] = b; }
      else { curr[off] = r; curr[off + 1] = g; curr[off + 2] = b; curr[off + 3] = a; }
    }
    const rowStart = y * (1 + stride);
    raw[rowStart] = filterType;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? curr[i - bpp] : 0;
      const b = y > 0 ? prev[i] : 0;
      const c = y > 0 && i >= bpp ? prev[i - bpp] : 0;
      let pred = 0;
      if (filterType === 1) pred = a;
      else if (filterType === 2) pred = b;
      else if (filterType === 3) pred = (a + b) >>> 1;
      else if (filterType === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      raw[rowStart + 1 + i] = (curr[i] - pred) & 0xff;
    }
    prev.set(curr);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('gameViewportFor adapts portrait (720x1280) vs landscape (1280x720) and validates overrides', () => {
  assert.deepEqual(gameViewportFor({ orientation: 'portrait' }), { width: 720, height: 1280, deviceScaleFactor: 1 });
  assert.deepEqual(gameViewportFor({ orientation: 'landscape' }), { width: 1280, height: 720, deviceScaleFactor: 1 });
  assert.deepEqual(gameViewportFor({}), { width: 1280, height: 720, deviceScaleFactor: 1 });
  assert.deepEqual(gameViewportFor(null), { width: 1280, height: 720, deviceScaleFactor: 1 });
  assert.deepEqual(
    gameViewportFor({ orientation: 'portrait' }, { width: 540, height: 960, deviceScaleFactor: 2 }),
    { width: 540, height: 960, deviceScaleFactor: 2 },
  );
  assert.throws(() => gameViewportFor({ orientation: 'portrait' }, { width: 100 }), /between 240 and 2560/);
  assert.throws(() => gameViewportFor({ orientation: 'landscape' }, { deviceScaleFactor: 4 }), /between 1 and 3/);
});

test('validateGameScript, assertGameCoverSize, gameTools schema, and gameTrailerComposition adapt to portrait 9:16', () => {
  const portraitViewport = gameViewportFor({ orientation: 'portrait' });
  // Portrait mouse coordinates (360, 1100) are valid in 720x1280, rejected in 1280x720.
  assert.deepEqual(
    validateGameScript([{ type: 'mouse', event: 'click', x: 360, y: 1100 }], portraitViewport),
    [{ type: 'mouse', event: 'click', x: 360, y: 1100 }],
  );
  assert.throws(() => validateGameScript([{ type: 'mouse', event: 'click', x: 360, y: 1100 }]), /inside 1280x720/);
  // Landscape x=900 is invalid in 720x1280 portrait viewport.
  assert.throws(() => validateGameScript([{ type: 'mouse', event: 'click', x: 900, y: 300 }], portraitViewport), /inside 720x1280/);

  // MCP playtest schema accepts portrait y up to 1280.
  const playtestTool = gameTools.find(t => t.name === 'openmotion_game_playtest')!;
  const normPortrait = normalizeToolInput(playtestTool.inputSchema, {
    id: 'castle-crush',
    scripts: [{ type: 'mouse', event: 'click', x: 360, y: 1100 }],
  });
  validateInput(playtestTool.inputSchema, normPortrait);

  // Portrait covers accept 720x1280, 540x960, 1080x1920 and 16:9 fallback while rejecting undersized/square covers.
  assertGameCoverSize({ width: 720, height: 1280 }, 'portrait');
  assertGameCoverSize({ width: 540, height: 960 }, 'portrait');
  assertGameCoverSize({ width: 1080, height: 1920 }, 'portrait');
  assertGameCoverSize({ width: 1280, height: 720 }, 'portrait');
  assert.throws(() => assertGameCoverSize({ width: 400, height: 700 }, 'portrait'), /540x960/);
  assert.throws(() => assertGameCoverSize({ width: 800, height: 800 }, 'portrait'), /540x960/);

  // Portrait trailer composition emits 720x1280 dimensions, CSS, mounts, and cards.
  const built = gameTrailerComposition(
    {
      title: 'Sky Runner',
      description: 'Change lanes and collect coins.',
      controls: 'Drag to steer',
      genre: 'racing',
      multiplayer: false,
      orientation: 'portrait',
    },
    ['assets/gameplay-1.mp4', 'assets/gameplay-2.mp4'],
    'assets/cover.png',
  );
  assert.equal(built.composition.width, 720);
  assert.equal(built.composition.height, 1280);
  assert.match(built.html, /width:720px;height:1280px/);
  assert.match(built.html, /data-width="720" data-height="1280"/);
  const titleCard = built.files.find(f => f.path === 'compositions/title-card.html')!.content;
  assert.match(titleCard, /data-width="720" data-height="1280"/);
});

test('pure-Node PNG decoder, blank-screen gate (>99.5% uniform), and pixel diff handle all PNG filters accurately', () => {
  // All 5 PNG filter types decode identically to exact RGBA pixels.
  for (const filterType of [0, 1, 2, 3, 4] as const) {
    const png = makeTestPng(20, 20, (x, y) => [x * 10, y * 10, (x + y) * 5, 255], { colorType: 6, filterType });
    const decoded = decodePngPixels(png);
    assert.ok(decoded, `filterType=${filterType} must decode`);
    assert.equal(decoded.width, 20);
    assert.equal(decoded.height, 20);
    const idx = (7 * 20 + 11) * 4;
    assert.deepEqual([...decoded.rgba.subarray(idx, idx + 4)], [110, 70, 90, 255]);
  }

  // RGB & Grayscale PNGs also decode cleanly.
  const whiteRgb = makeTestPng(40, 40, () => [255, 255, 255, 255], { colorType: 2 });
  const whiteAnalysis = analyzePngFrame(whiteRgb);
  assert.ok(whiteAnalysis);
  assert.equal(whiteAnalysis.isBlank, true);
  assert.equal(whiteAnalysis.dominantRatio, 1);
  assert.equal(whiteAnalysis.dominantColor, '#ffffff');

  const blackGray = makeTestPng(40, 40, () => [0, 0, 0, 255], { colorType: 0 });
  const blackAnalysis = analyzePngFrame(blackGray);
  assert.ok(blackAnalysis);
  assert.equal(blackAnalysis.isBlank, true);
  assert.equal(blackAnalysis.dominantColor, '#000000');

  // 99.7% single color (3 stray pixels out of 1000) is still flagged as blank (>99.5%).
  const almostBlank = makeTestPng(100, 10, (x, y) => (x < 3 && y === 0 ? [255, 0, 0, 255] : [16, 16, 16, 255]));
  assert.equal(analyzePngFrame(almostBlank)?.isBlank, true);

  // 98% background + 2% visible sprite/HUD (20 pixels out of 1000) passes as non-blank.
  const colorfulBoard = makeTestPng(100, 10, (x, y) => (x < 20 && y === 0 ? [250, 204, 21, 255] : [16, 24, 48, 255]));
  const boardAnalysis = analyzePngFrame(colorfulBoard);
  assert.ok(boardAnalysis);
  assert.equal(boardAnalysis.isBlank, false);
  assert.ok(boardAnalysis.dominantRatio <= 0.985);

  // Pixel diff detects static vs changed frames cleanly.
  const sameDiff = comparePngFrames(colorfulBoard, colorfulBoard);
  assert.ok(sameDiff);
  assert.equal(sameDiff.hasVisualChange, false);
  assert.equal(sameDiff.changedPixels, 0);

  const clickedBoard = makeTestPng(100, 10, (x, y) => (
    x < 20 && y === 0
      ? [250, 204, 21, 255]
      : x >= 40 && x < 60 && y === 5
        ? [56, 189, 248, 255]
        : [16, 24, 48, 255]
  ));
  const changedDiff = comparePngFrames(colorfulBoard, clickedBoard);
  assert.ok(changedDiff);
  assert.equal(changedDiff.hasVisualChange, true);
  assert.equal(changedDiff.changedPixels, 20);
  assert.deepEqual(Object.keys(boardAnalysis).sort(), ['dominantColor', 'dominantRatio', 'isBlank']);
  assert.deepEqual(Object.keys(changedDiff).sort(), ['changedPixels', 'changedRatio', 'hasVisualChange']);
});

test('isCriticalGameAssetFailure flags same-origin core assets while ignoring favicon.ico and third-party URLs', () => {
  const origin = 'http://127.0.0.1:44401';
  for (const rel of [
    '/api/games/g1/play/app.js',
    '/api/games/g1/play/mod.mjs',
    '/api/games/g1/play/style.css',
    '/api/games/g1/play/assets/hero.png',
    '/api/games/g1/play/assets/sky.webp',
    '/api/games/g1/play/assets/bgm.mp3',
    '/api/games/g1/play/assets/ui.woff2',
    '/api/games/g1/play/assets/boss.glb',
    '/api/games/g1/play/assets/scene.gltf',
    '/api/games/g1/play/assets/level.json',
    '/api/games/g1/play/assets/physics.wasm',
  ]) {
    assert.equal(isCriticalGameAssetFailure(origin + rel, origin, 'fetch'), true, rel);
  }
  // Same-origin extensionless asset library URL fails when loaded as image/media, not raw fetch probe.
  assert.equal(isCriticalGameAssetFailure(`${origin}/motion-api/assets/bad/versions/bad/media`, origin, 'image'), true);
  assert.equal(isCriticalGameAssetFailure(`${origin}/motion-api/assets/bad/versions/bad/media`, origin, 'fetch'), false);

  // Explicitly ignore client-aborted requests across all resource types, favicon.ico, and cross-origin third-party URLs.
  assert.equal(isCriticalGameAssetFailure(`${origin}/api/games/g1/play/app.js`, origin, 'script', 'net::ERR_ABORTED'), false);
  assert.equal(isCriticalGameAssetFailure(`${origin}/api/games/g1/play/assets/hero.png`, origin, 'image', 'net::ERR_ABORTED'), false);
  assert.equal(isCriticalGameAssetFailure(`${origin}/api/games/g1/play/assets/level.json`, origin, 'fetch', 'net::ERR_ABORTED'), false);
  assert.equal(isCriticalGameAssetFailure(`${origin}/api/games/g1/play/assets/bgm.mp3`, origin, 'media', 'net::ERR_ABORTED'), false);
  assert.equal(isCriticalGameAssetFailure(`${origin}/api/games/g1/play/app.js`, origin, 'script', 'net::ERR_FAILED'), true);
  assert.equal(isCriticalGameAssetFailure(`${origin}/api/games/g1/play/assets/hero.png`, origin, 'image', 'HTTP 404'), true);
  assert.equal(isCriticalGameAssetFailure(`${origin}/favicon.ico`, origin, 'image'), false);
  assert.equal(isCriticalGameAssetFailure(`${origin}/api/games/g1/play/favicon.ico`, origin, 'image'), false);
  assert.equal(isCriticalGameAssetFailure('https://cdn.example.com/analytics.js', origin, 'script'), false);
  assert.equal(isCriticalGameAssetFailure('https://fonts.googleapis.com/css2', origin, 'stylesheet'), false);
});

test('__omGame legacy .state() fallback works in readGameHookState, startGameBrowserPage, and join probe without TypeError', async () => {
  assert.deepEqual(readGameHookState({ getState: () => ({ phase: 'playing', score: 5 }) }), { phase: 'playing', score: 5 });
  assert.deepEqual(readGameHookState({ state: () => ({ phase: 'ready', shots: 3 }) }), { phase: 'ready', shots: 3 });
  assert.equal(readGameHookState({}), undefined);
  assert.equal(readGameHookState(null), undefined);

  assert.equal(hasHookStateChanged({ state: { score: 0 } }, { state: { score: 10 } }), true);
  assert.equal(hasHookStateChanged({ state: { score: 0 } }, { state: { score: 0 } }), false);
  assert.equal(hasHookStateChanged(null, null), false);

  // Built-in portrait templates (castle-crush, sky-runner) expose window.__omGame = { state: () => ..., start, restart }.
  let phase = 'ready';
  let startedCalls = 0;
  const legacyWindow = {
    __omGame: {
      state: () => ({ phase, score: 0, elapsed: 0.1 }),
      start: () => { startedCalls++; phase = 'playing'; },
    },
  };
  const legacyPage = {
    async $$() { return []; },
    async $() { return null; },
    async evaluate(fn: Function) {
      return runInNewContext(`(${fn.toString()})()`, { window: legacyWindow });
    },
    async waitForFunction(fn: Function, _opts: unknown, ...args: unknown[]) {
      const serialized = args.map(arg => JSON.stringify(arg)).join(', ');
      assert.equal(runInNewContext(`(${fn.toString()})(${serialized})`, { window: legacyWindow }), true);
    },
    keyboard: { async press() {} },
    mouse: { async click() {} },
  };
  const startRes = await startGameBrowserPage(legacyPage as any, false, { width: 720, height: 1280 });
  assert.equal(startedCalls, 1);
  assert.deepEqual(startRes, { autoStarted: true, autoStartTimedOut: false });
});

test('gamePlaytestAssertions calibrates static idle turn-based puzzles vs frozen scripted games and trackingError maps new GAME_* codes', () => {
  const base = {
    before: { state: { selfId: 'p1', players: { p1: { x: 0, z: 0, connected: true } }, phase: 'playing' } },
    after: { state: { selfId: 'p1', players: { p1: { x: 0, z: 0, connected: true } }, phase: 'playing' } },
    clients: 1,
    script: [],
    mobile: { width: 390, height: 844, scrollWidth: 390, overflowElements: [] },
    movementThreshold: 0,
    criticalAssetFailures: [],
  };

  // Non-blank static puzzle without scripted inputs: visualActivity passes as skipped observation (zero false positives).
  const idlePuzzle = gamePlaytestAssertions({
    ...base,
    visualCheck: {
      blankScreen: false,
      dominantRatio: 0.62,
      dominantColor: '#101725',
      hasVisualChange: false,
      changedPixels: 0,
      changedRatio: 0,
      stateChanged: false,
      explicitInputsRun: false,
    },
  });
  const idleActivity = idlePuzzle.find(a => a.name === 'visualActivity') as any;
  assert.equal(idleActivity?.passed, true);
  assert.equal(idleActivity?.skipped, true);
  assert.equal(idlePuzzle.find(a => a.name === 'nonBlankScreen')?.passed, true);
  assert.equal(idlePuzzle.find(a => a.name === 'criticalAssetsLoaded')?.passed, true);

  // Frozen game with explicit scripted inputs and zero pixel/state change: visualActivity fails.
  const frozen = gamePlaytestAssertions({
    ...base,
    script: [{ type: 'mouse', event: 'click', x: 360, y: 640 }],
    visualCheck: {
      blankScreen: false,
      dominantRatio: 0.62,
      dominantColor: '#101725',
      hasVisualChange: false,
      changedPixels: 0,
      changedRatio: 0,
      stateChanged: false,
      explicitInputsRun: true,
    },
  });
  assert.equal(frozen.find(a => a.name === 'visualActivity')?.passed, false);

  // Blank screen & critical asset failures each fail their structured assertion.
  const blankAnd404 = gamePlaytestAssertions({
    ...base,
    criticalAssetFailures: [{ url: 'http://127.0.0.1/api/games/g1/play/hero.png', error: 'HTTP 404', resourceType: 'image' }],
    visualCheck: {
      blankScreen: true,
      dominantRatio: 1,
      dominantColor: '#ffffff',
      hasVisualChange: false,
      changedPixels: 0,
      changedRatio: 0,
      stateChanged: false,
      explicitInputsRun: false,
    },
  });
  assert.equal(blankAnd404.find(a => a.name === 'nonBlankScreen')?.passed, false);
  assert.equal(blankAnd404.find(a => a.name === 'criticalAssetsLoaded')?.passed, false);

  // Daily Dashboard friction telemetry resolves exact GAME_* codes instead of TOOL_FAILED.
  for (const code of ['GAME_BLANK_SCREEN', 'GAME_ASSET_LOAD_FAILED', 'GAME_NO_VISUAL_RESPONSE'] as const) {
    assert.equal(trackingError(new GameError('failed', 422, code, false)), code);
  }
});

test('captureCover preserves an existing valid assets/cover.png and metadata when a re-capture fails blank or size checks', async t => {
  if (!await browserExecutable().catch(() => undefined)) { t.skip('Local Chrome is unavailable'); return; }
  await withWorkspace(async (service, workspace) => {
    try {
      const created = (await service.create({ prompt: 'Cover preservation regression game', multiplayer: false })).game;
      const validHtml = `<!doctype html><html><body style="margin:0"><canvas id="game" width="800" height="600" style="width:800px;height:600px"></canvas><script>
        const g = document.getElementById('game').getContext('2d');
        g.fillStyle = '#0f172a'; g.fillRect(0, 0, 800, 600);
        g.fillStyle = '#38bdf8'; g.fillRect(140, 120, 520, 360);
        g.fillStyle = '#facc15'; g.fillRect(280, 220, 240, 160);
      </script></body></html>`;
      await service.write(created.id, [{ path: 'index.html', content: validHtml }]);

      const initial = await service.captureCover(created.id, { delayMs: 100 });
      assert.equal(initial.cover, 'assets/cover.png');
      const gameDir = path.join(workspace, 'games', created.id);
      const coverFile = path.join(gameDir, 'assets', 'cover.png');
      const metaFile = path.join(gameDir, 'game.json');
      const expectedCoverUrl = `/api/games/${created.id}/play/assets/cover.png`;
      const originalBytes = await readFile(coverFile);
      assert.deepEqual(gameCoverDimensions(originalBytes, '.png'), { width: 1280, height: 720 });
      { const card = await service.get(created.id); assert.equal(card.cover, `${expectedCoverUrl}?updatedAt=${encodeURIComponent(card.updatedAt)}`); }
      assert.equal(JSON.parse(await readFile(metaFile, 'utf8')).cover, 'assets/cover.png');

      // 1. Blank re-capture throws GAME_BLANK_SCREEN while leaving the original valid cover and game.json untouched.
      await service.write(created.id, [{
        path: 'index.html',
        content: `<!doctype html><html><body style="margin:0"><canvas id="game" width="800" height="600" style="width:800px;height:600px"></canvas><script>
          const g = document.getElementById('game').getContext('2d');
          g.fillStyle = '#000000'; g.fillRect(0, 0, 800, 600);
        </script></body></html>`,
      }]);
      await assert.rejects(
        service.captureCover(created.id, { delayMs: 100 }),
        (error: any) => {
          assert.ok(error instanceof GameError);
          assert.equal(error.code, 'GAME_BLANK_SCREEN');
          assert.equal(error.status, 422);
          return true;
        },
      );
      assert.equal(Buffer.compare(await readFile(coverFile), originalBytes), 0);
      { const card = await service.get(created.id); assert.equal(card.cover, `${expectedCoverUrl}?updatedAt=${encodeURIComponent(card.updatedAt)}`); }
      assert.equal(JSON.parse(await readFile(metaFile, 'utf8')).cover, 'assets/cover.png');
      const assetsAfterBlank = await readdir(path.dirname(coverFile));
      assert.deepEqual(assetsAfterBlank.filter(name => name.startsWith('.cover-capture-')), []);

      // 2. Non-blank re-capture with an invalid cover size/aspect override also rejects without overwriting assets/cover.png.
      await service.write(created.id, [{ path: 'index.html', content: validHtml }]);
      await assert.rejects(
        service.captureCover(created.id, { delayMs: 100, viewport: { width: 400, height: 400 } }),
        (error: any) => {
          assert.ok(error instanceof GameError);
          assert.match(error.message, /960x540/);
          return true;
        },
      );
      assert.equal(Buffer.compare(await readFile(coverFile), originalBytes), 0);
      { const card = await service.get(created.id); assert.equal(card.cover, `${expectedCoverUrl}?updatedAt=${encodeURIComponent(card.updatedAt)}`); }
      assert.equal(JSON.parse(await readFile(metaFile, 'utf8')).cover, 'assets/cover.png');
      const assetsAfterSize = await readdir(path.dirname(coverFile));
      assert.deepEqual(assetsAfterSize.filter(name => name.startsWith('.cover-capture-')), []);
    } catch (error) {
      if (/EPERM|EACCES|Operation not permitted|Failed to launch|sandbox|MachPortRendezvous|bootstrap_check_in/i.test(String(error))) {
        t.skip('Sandbox blocks local Chrome or loopback: ' + String(error).slice(0, 300));
        return;
      }
      throw error;
    }
  });
});

test('orientation changes in updateMeta and remix clear incompatible stored covers while keeping matching ones', async () => {
  await withWorkspace(async service => {
    const { game: portrait } = await service.create({
      prompt: 'Vertical dodge casual game',
      genre: 'casual',
      multiplayer: false,
      orientation: 'portrait',
    });
    const portraitSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280"><rect width="720" height="1280" fill="#1e293b"/></svg>';
    const landscapeSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#1e293b"/></svg>';
    await service.write(portrait.id, [
      { path: 'assets/cover-portrait.svg', content: portraitSvg },
      { path: 'assets/cover-landscape.svg', content: landscapeSvg },
    ]);
    await service.updateMeta(portrait.id, { cover: 'assets/cover-portrait.svg' });
    { const card = await service.get(portrait.id); assert.equal(card.cover, `/api/games/${portrait.id}/play/assets/cover-portrait.svg?updatedAt=${encodeURIComponent(card.updatedAt)}`); }

    // 1. Remixing with the same orientation preserves the valid portrait cover.
    const sameOrientationRemix = await service.remix(portrait.id, { orientation: 'portrait' });
    assert.equal(
      sameOrientationRemix.game.cover,
      `/api/games/${sameOrientationRemix.game.id}/play/assets/cover-portrait.svg?updatedAt=${encodeURIComponent(sameOrientationRemix.game.updatedAt)}`,
    );

    // 2. Remixing a portrait game into landscape clears the incompatible 720x1280 cover.
    const flippedRemix = await service.remix(portrait.id, { orientation: 'landscape' });
    assert.equal(flippedRemix.game.orientation, 'landscape');
    assert.equal(flippedRemix.game.cover, null);

    // 3. Updating orientation without a replacement cover clears the incompatible stored cover.
    const updatedLandscape = await service.updateMeta(portrait.id, { orientation: 'landscape' });
    assert.equal(updatedLandscape.orientation, 'landscape');
    assert.equal(updatedLandscape.cover, null);

    // 4. Updating orientation together with a matching replacement cover preserves the new cover.
    const updatedWithCover = await service.updateMeta(portrait.id, {
      orientation: 'portrait',
      cover: 'assets/cover-portrait.svg',
    });
    assert.equal(updatedWithCover.orientation, 'portrait');
    assert.equal(updatedWithCover.cover, `/api/games/${portrait.id}/play/assets/cover-portrait.svg?updatedAt=${encodeURIComponent(updatedWithCover.updatedAt)}`);
  });
});
