import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createContext, runInContext } from 'node:vm';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getGameMechanic, verifyGameMechanic } from '../gateway/game-mechanics.ts';
import { dispatchGameTool, gameHttp } from '../game-projects.ts';
import { Phase1Service } from '../phase1.ts';
import { WorkspaceStore } from '../workspace.ts';
import { kernelToolAnnotations } from '../shared/opendesign-kernel-tools.ts';

const { test } = process.env.VITEST ? await import('vitest') : await import('node:test');
const runFile = promisify(execFile);

const extremeSettings = {
  'comet-guard': { ship: .5, fire: .5, comet: 2, spawn: 3 },
  'gate-legion': { army: 4, foe: 1.5 },
  'glyph-garden': { moves: 10, target: 4000, points: .5 },
  'lane-turret': { lives: 1, fire: .6, enemy: 1.6, spawn: 1 },
  'lantern-hop': { speed: .5, jump: .7, gravity: 1.5, gap: 1.8 },
  'merge-bakery': { time: 45, goal: 450, cooldown: .6 },
  'neon-drift': { speed: 2, traffic: 3, steer: .5, recharge: .5 },
  'pin-rescue': { time: 8, fall: .5, lava: 2 },
  'sky-runner': { time: 120, speed: 2, lives: 1, spawn: 2 },
  'skyline-courier': { time: 30, run: .6, jump: .7, gravity: 1.4 },
  'slime-swell': { time: 30, speed: .5, rival: 3 },
  'stack-the-moon': { speed: 2, width: .6, perfect: .5, goal: 60 },
  'starlight-bastion': { move: .5, fire: .5, enemy: 2, spawn: 2 },
  tidebreaker: { time: 30, speed: .6, steer: .5 },
};

for (const [id, params] of Object.entries(extremeSettings)) {
  test(`${id} publishes complete presets and passes defaults and every preset`, async () => {
    const mechanic = await getGameMechanic(id);
    assert.ok(mechanic.available);
    assert.equal(mechanic.mechanicId, id);
    assert.ok(mechanic.coreLoopZh);
    const game = JSON.parse(await readFile(new URL(`../templates/games/${id}/game.json`, import.meta.url), 'utf8'));
    const settings = JSON.parse(await readFile(new URL(`../templates/mechanics/${id}/references/settings.json`, import.meta.url), 'utf8'));
    const specs = game.remix.params as Array<{ id: string; min: number; max: number; step: number; default: number }>;
    const defaults = Object.fromEntries(specs.map(param => [param.id, param.default]));
    assert.deepEqual(settings.parameters, Object.fromEntries(specs.map(({ id: key, ...spec }) => [key, spec])));
    assert.deepEqual(mechanic.safeDefaults, defaults);
    assert.deepEqual(Object.keys(mechanic.presets), ['chill', 'standard', 'hardcore']);
    assert.deepEqual(mechanic.presets.standard.parameters, defaults);
    assert.deepEqual(Object.values(mechanic.presets).map(preset => preset.labelZh), ['轻松爽玩', '原版平衡', '爆款虐心']);
    for (const preset of Object.values(mechanic.presets)) {
      assert.ok(preset.label && preset.description && preset.descriptionZh);
      assert.deepEqual(Object.keys(preset.parameters).sort(), Object.keys(defaults).sort());
      for (const { id: key, min, max, step } of specs) {
        const value = preset.parameters[key];
        assert.ok(value >= min && value <= max, `${preset.label}: ${key} is within range`);
        const steps = (value - min) / step;
        assert.ok(Math.abs(steps - Math.round(steps)) < 1e-8, `${preset.label}: ${key} is aligned to its step`);
      }
    }
    for (const selection of [undefined, ...Object.values(mechanic.presets).map(preset => preset.parameters)]) {
      const report = await verifyGameMechanic(id, { params: selection });
      assert.ok(report.available && report.ok);
      assert.equal(report.passed, report.total);
      assert.equal(report.failed, 0);
    }
  });

  test(`${id} verifies its cases in standalone Node`, async () => {
    const entry = new URL(`../templates/mechanics/${id}/scripts/resolve.mjs`, import.meta.url);
    await runFile(process.execPath, [fileURLToPath(entry)]);
  });

  test(`${id} reports extreme settings and simulated rule regressions`, async () => {
    const extreme = await verifyGameMechanic(id, { params });
    assert.ok(extreme.available && !extreme.ok);
    assert.equal(extreme.failed, 1);
    const [balance] = extreme.checks.filter(check => !check.pass);
    assert.equal(balance.kind, 'balance');
    if (id === 'gate-legion') {
      assert.equal(balance.expected, '> 665');
      assert.equal(balance.actual, '488');
    }

    const simulated = await verifyGameMechanic(id, { simulateBroken: true });
    assert.ok(simulated.available && !simulated.ok);
    assert.equal(simulated.failed, 1);
    assert.equal(simulated.checks.find(check => !check.pass)?.id, 'simulated-regression');
    const restored = await verifyGameMechanic(id, { params: simulated.safeDefaults });
    assert.ok(restored.available && restored.ok);
  });
}

test('legacy templates and invalid package IDs are unavailable', async () => {
  for (const id of ['gold-miner', '../gate-legion', 'gate-legion\n', 'a'.repeat(33)]) {
    assert.deepEqual(await getGameMechanic(id), { available: false });
    assert.deepEqual(await verifyGameMechanic(id), { available: false });
  }
});

test('HTTP and MCP resolve the same built-in and workspace copy mechanics', async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'game-mechanics-test-'));
  try {
    const copyId = 'mechanic-copy';
    const copy = path.join(workspace, 'games', copyId);
    await mkdir(copy, { recursive: true });
    await writeFile(path.join(copy, 'game.json'), JSON.stringify({ id: copyId, remixOf: 'gate-legion' }));

    async function http(id: string, action: string, body?: object) {
      const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json' },
      }) as unknown as IncomingMessage;
      let status = 0;
      let result: unknown;
      const res = { writeHead: (code: number) => { status = code; }, end: (json: string) => { result = JSON.parse(json); } } as unknown as ServerResponse;
      const url = new URL(`http://localhost/motion-api/games/${id}/${action}`);
      assert.equal(await gameHttp(req, res, url, workspace, async () => body), true);
      return { status, result };
    }

    const original = await http('gate-legion', 'mechanic');
    const remixed = await http(copyId, 'mechanic');
    assert.equal(original.status, 200);
    assert.deepEqual(remixed, original);
    assert.deepEqual(original.result, await getGameMechanic('gate-legion'));
    assert.deepEqual(await http('gold-miner', 'mechanic'), { status: 200, result: { available: false } });
    assert.deepEqual(await http('gold-miner', 'mechanic-verify', {}), { status: 200, result: { available: false } });
    const body = { params: extremeSettings['gate-legion'] };
    const verified = await http(copyId, 'mechanic-verify', body);
    assert.equal(verified.status, 200);
    assert.deepEqual(verified.result, await verifyGameMechanic('gate-legion', body));
    assert.deepEqual(verified.result, await dispatchGameTool('openmotion_game_tune', { id: copyId, action: 'mechanic_verify', ...body }, workspace));
    const kernel = new Phase1Service(new WorkspaceStore(workspace), process.cwd(), {
      origin: () => 'http://localhost',
      nativeUrl: () => undefined,
      openProject: async () => {},
      mutation: task => task(),
      cancel: async (_projectId, jobId) => ({ id: jobId, state: 'cancelled' }),
    });
    const args = { studio: 'game', projectId: copyId, action: 'tune', params: { subAction: 'mechanic_verify', ...body } };
    assert.equal(kernelToolAnnotations('opendesign_studio_action', args)?.readOnlyHint, true);
    assert.deepEqual(verified.result, await kernel.callKernel('opendesign_studio_action', args));
    assert.equal((await http(copyId, 'mechanic-verify', { params: { army: 'four' } })).status, 400);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});


test('gate replay uses all eight authored pairs and both alternating branches', async () => {
  const entry = await readFile(new URL('../templates/games/gate-legion/index.html', import.meta.url), 'utf8');
  const authored = entry.match(/^const pairs = (.+);$/m)?.[1];
  assert.ok(authored);
  const { pairs } = await import('../templates/mechanics/gate-legion/scripts/resolve.mjs');
  assert.deepEqual(pairs, JSON.parse(authored.replaceAll("'", '"')));
  const report = await verifyGameMechanic('gate-legion');
  assert.ok(report.available);
  for (const [id, result] of [['left-branch', '44'], ['right-branch', '14']]) {
    const check = report.checks.find(item => item.id === id);
    assert.equal(check?.actual, result);
    assert.ok(check?.pass);
  }
});

test('lane replay rejects excessive arrivals even at normal enemy speed', async () => {
  const report = await verifyGameMechanic('lane-turret', { params: { spawn: 2, fire: .5 } });
  assert.ok(report.available && !report.ok);
  assert.equal(report.checks.find(check => check.id === 'survival-balance')?.actual, '4.00');
});

test('bakery applies URL tuning and parent messages to the same running round', async () => {
  const entry = await readFile(new URL('../templates/games/merge-bakery/index.html', import.meta.url), 'utf8');
  const logic = await import('../templates/games/merge-bakery/logic.js');
  const script = entry.match(/<script type="module">\nimport [^\n]+\n([\s\S]+?)<\/script>/)?.[1];
  assert.ok(script);
  const parent = { postMessage() {} };
  type MessageListener = (event: { source: unknown; data: unknown }) => void;
  const listeners = new Map<string, MessageListener>();
  const context = createContext({
    ...logic, parent, navigator: { language: 'en' }, URLSearchParams,
    location: { search: '?time=120&goal=300&cooldown=.5' },
    window: { addEventListener: (name: string, fn: MessageListener) => listeners.set(name, fn) },
    document: { documentElement: {}, addEventListener() {}, querySelector: () => ({ getContext: () => ({}), addEventListener() {} }) },
    requestAnimationFrame() {},
  });
  runInContext(script, context);
  assert.equal(runInContext('window.__omGame.getState().timeLeft', context), 120);
  assert.equal(runInContext('window.__omGame.getState().target', context), 300);
  runInContext('start(); down({ x: 225, y: 680 }); elapsed = 8;', context);
  assert.equal(runInContext('ovenCooldown', context), .5);
  listeners.get('message')?.({ source: {}, data: { type: 'og-tune', params: { time: 45 } } });
  assert.equal(runInContext('window.__omGame.getState().timeLeft', context), 112);
  listeners.get('message')?.({ source: parent, data: { type: 'og-tune', params: { time: 60, goal: 175, cooldown: .2 } } });
  assert.equal(runInContext('window.__omGame.getState().timeLeft', context), 52);
  assert.equal(runInContext('window.__omGame.getState().target', context), 175);
  assert.equal(runInContext('ovenCooldown', context), .2);
  assert.equal(runInContext('window.__omGame.getState().board.filter(item => item >= 0).length', context), 4);
  assert.equal(runInContext('window.__omGame.getState().running', context), true);
  assert.ok(Object.values(logic.runSelfTests()).every(check => check.pass));
});
