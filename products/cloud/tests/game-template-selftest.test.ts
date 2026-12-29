import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { GameError, GameProjects, normalizeSelfTestAssertions, runGameSelfTests } from '../game-projects.ts';

const templates = fileURLToPath(new URL('../templates/games/', import.meta.url));
const checkpoints = {
  'castle-crush': [[25, 'siege'], [150, 'settling'], [150, 'advance'], [150, 'cleared']],
  'drift-dash': [[259, 'lap-0'], [260, 'lap-1'], [520, 'lap-2'], [780, 'lap-3']],
  'gate-legion': [[24, 'gates'], [60, 'gates'], [60, 'battle'], [20, 'battle']],
  'lane-turret': [[40, 'defending'], [60, 'cleared'], [900, 'cleared'], [1050, 'cleared']],
  'merge-bakery': [[15, 'baking'], [50, 'oven-ready'], [250, 'baking']],
  'pin-rescue': [[7, 'pulling'], [10, 'delivered'], [49, 'pulling'], [50, 'delivered']],
  'sky-runner': [[112, 'intro'], [120, 'warmup'], [530, 'traffic'], [4980, 'traffic']],
  'slime-swell': [[180, 'resting'], [311, 'feeding'], [1099, 'resting'], [1200, 'resting']],
  'sort-stack': [[20, 'sorting'], [110, 'transition'], [110, 'advance'], [110, 'transition']],
  'tilt-temple': [[0, 'maze'], [100, 'maze'], [550, 'portal'], [1650, 'portal']],
} as const;

test('Strict self-test reports reject absent, malformed and false results with repair details', () => {
  assert.deepEqual(normalizeSelfTestAssertions(null), []);
  for (const raw of [null, false, {}, [true], { checks: [{ pass: true }] }, { checks: [] }, { checks: ['boot'] }, { score: { ok: 'true' } }, {
    passed: false, checks: [{ name: 'score', pass: true }],
  }, Object.fromEntries(Array.from({ length: 51 }, (_, i) => [i, i !== 50]))]) {
    const checks = normalizeSelfTestAssertions(raw, true);
    assert.ok(checks.some(check => !check.passed && check.reason), JSON.stringify(raw));
  }
  const legacy = normalizeSelfTestAssertions(Object.fromEntries(Array.from({ length: 51 }, (_, i) => [i, true])));
  assert.equal(legacy.length, 50);
  assert.ok(legacy.every(check => check.passed));
  const [failure] = normalizeSelfTestAssertions({ score: { pass: false, detail: 'Award ten points per coin.' } }, true);
  assert.equal(failure.name, 'selfTest:score');
  assert.equal(failure.reason, 'Award ten points per coin.');
  for (const name of ['pass', 'passed']) {
    const checks = normalizeSelfTestAssertions({ score: { pass: true }, [name]: { pass: false } }, true);
    assert.equal(checks.find(check => check.name === `selfTest:${name}`)?.passed, false);
  }
});

test('Self-test hook errors are diagnostics, but a broken browser cannot report a strict check result', async t => {
  const hook = { runSelfTests() { throw new Error('score check failed'); } };
  Object.assign(globalThis, { window: { __omGame: hook } });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  const page = { evaluate: async (fn: (strict: boolean) => unknown, strict: boolean) => fn(strict) };
  const report = await runGameSelfTests(page as any, true);
  const [check] = normalizeSelfTestAssertions(report, true);
  assert.equal(check.passed, false);
  assert.match(check.reason!, /score check failed/);

  const disconnected = { evaluate: async () => { throw new Error('Protocol error: target closed'); } };
  await assert.rejects(runGameSelfTests(disconnected, true), {
    code: 'GAME_BROWSER_EXECUTION_FAILED', status: 500, applied: false,
  });
  assert.deepEqual(await runGameSelfTests(disconnected, false), { __error: 'Error: Protocol error: target closed' });
});

test('The game hook deadline is a failed check, distinct from a browser command timeout', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = runGameSelfTests({ evaluate: () => new Promise<never>(() => {}) }, true);
  t.mock.timers.tick(10_000);
  const [check] = normalizeSelfTestAssertions(await pending, true);
  assert.equal(check.passed, false);
  assert.match(check.reason!, /runSelfTests.*timed out/);
  const browser = { evaluate: async () => { throw new Error('Protocol timeout'); } };
  await assert.rejects(runGameSelfTests(browser, true), { code: 'GAME_BROWSER_EXECUTION_FAILED' });
});

test('Authoring requires a passing playtest for the current source revision', async t => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'opengame-self-test-gate-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const service = new GameProjects(workspace, templates);
  const { game } = await service.create({ prompt: 'Authored arcade game', multiplayer: false });
  const writeGame = (content: string, requireSelfTests = false) =>
    service.write(game.id, [{ path: 'index.html', content }], { requireSelfTests });
  await writeGame('<canvas></canvas>', true);
  const reopened = new GameProjects(workspace, templates);
  await assert.rejects(reopened.status(game.id, 'ready'), { code: 'GAME_SELF_TEST_FAILED' });

  const report = { clients: [{ assertions: [{ name: 'selfTest:score', passed: true }] }] };
  const browser = t.mock.method(service as any, 'runBrowser', async () => report);
  const requireSelfTests = { requireSelfTests: true };
  await service.playtest(game.id, requireSelfTests);

  browser.mock.mockImplementationOnce(async () => {
    throw new GameError('selfTest:score failed: GAME_BROWSER_LAUNCH_FAILED', 422, 'GAME_SELF_TEST_FAILED', false);
  });
  await assert.rejects(service.playtest(game.id, requireSelfTests), { code: 'GAME_SELF_TEST_FAILED', status: 422, applied: false });
  await assert.rejects(reopened.status(game.id, 'ready'), { code: 'GAME_SELF_TEST_FAILED' });

  await service.playtest(game.id, requireSelfTests);
  assert.equal((await reopened.status(game.id, 'ready')).status, 'ready');

  await writeGame('<canvas width="900"></canvas>');
  await assert.rejects(reopened.status(game.id, 'ready'), { code: 'GAME_SELF_TEST_FAILED' });
  browser.mock.mockImplementation(async () => {
    await writeGame('<canvas width="800"></canvas>');
    return report;
  });
  const conflict = { code: 'VERSION_CONFLICT', status: 409, applied: false };
  await assert.rejects(service.playtest(game.id, requireSelfTests), conflict);
  await assert.rejects(reopened.status(game.id, 'ready'), { code: 'GAME_SELF_TEST_FAILED', status: 409 });

  // A newer passing check supersedes this one even without a source edit.
  browser.mock.mockImplementationOnce(async () => {
    await reopened.playtest(game.id, requireSelfTests);
    return report;
  });
  t.mock.method(reopened as any, 'runBrowser', async () => report);
  await assert.rejects(service.playtest(game.id, requireSelfTests), conflict);
  assert.equal((await reopened.status(game.id, 'ready')).status, 'ready');
});

test('Self-reported validate(selfTestReport) cannot bypass the local authoring self-test gate', async t => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'opengame-self-test-bypass-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const service = new GameProjects(workspace, templates);
  const { game } = await service.create({ prompt: 'Local strict game', multiplayer: false });
  await service.write(
    game.id,
    [
      { path: 'index.html', content: '<!doctype html><html><body><canvas id="game"></canvas><script src="./client.js"></script></body></html>' },
      { path: 'client.js', content: 'console.log("ready");' },
    ],
    { requireSelfTests: true },
  );

  // Submitting a self-reported "verified" report records selfTestVerification metadata
  // but must NOT unlock the local headless-Chromium authoring gate.
  const validated = await service.validate(game.id, {
    selfTestReport: { outcome: 'verified', checks: [{ name: 'boot', pass: true }] },
  });
  assert.equal(validated.selfTestVerification?.outcome, 'verified');
  await assert.rejects(service.status(game.id, 'ready'), { code: 'GAME_SELF_TEST_FAILED' });
  await assert.rejects(service.publish(game.id), { code: 'GAME_SELF_TEST_FAILED' });

  // Only a real strict playtest unlocks ready and publish.
  t.mock.method(service as any, 'runBrowser', async () => ({
    clients: [{ assertions: [{ name: 'selfTest:boot', passed: true }] }],
  }));
  await service.playtest(game.id, { requireSelfTests: true });
  assert.equal((await service.status(game.id, 'ready')).status, 'ready');
  assert.equal((await service.publish(game.id)).game.status, 'published');
});

test('Strict reports fail independently of the Studio authoring gate', async t => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'opengame-external-self-test-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const service = new GameProjects(workspace, templates);
  const { game } = await service.create({ prompt: 'Existing workspace game', multiplayer: false });
  t.mock.method(service as any, 'runBrowser', async () => {
    throw new GameError('selfTest:score failed', 422, 'GAME_SELF_TEST_FAILED', false);
  });

  await assert.rejects(service.playtest(game.id, { requireSelfTests: true }), { code: 'GAME_SELF_TEST_FAILED' });
  assert.equal((await service.status(game.id, 'ready')).status, 'ready');
});

test('Source templates ship working browser self-tests and deterministic rule checkpoints', async t => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'opengame-template-rules-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const service = new GameProjects(workspace, templates);

  const duringTransition = await service.simulate('castle-crush', {
    maxTicks: 1,
    scripts: [{ fromTick: 1, toTick: 1, action: { type: 'resolve', facts: [true, 0, true, .39, 0, 90.01] } }],
  });
  assert.equal(duringTransition.result.over, false);
  assert.equal(duringTransition.timeline.at(-1)?.state.phase, 'settling');

  for (const [id, expected] of Object.entries(checkpoints)) {
    await t.test(id, async () => {
      const [entry, logic, validation] = await Promise.all([
        readFile(path.join(templates, id, 'index.html'), 'utf8'),
        import(new URL(`../templates/games/${id}/logic.js`, import.meta.url).href),
        service.validate(id),
      ]);
      assert.match(entry, /<script type="module">\s*import\s*\{[^}]*runSelfTests[^}]*\}\s*from "\.\/logic\.js"/);
      assert.match(entry, /window\.__omGame\s*=\s*\{.*?\brunSelfTests\b/s);
      assert.ok(validation.passed, JSON.stringify(validation.diagnostics));
      assert.equal(validation.hasLogicModule, true);
      const assertions = normalizeSelfTestAssertions(logic.runSelfTests(), true);
      assert.equal(assertions.length, 3);
      assert.ok(assertions.every(check => check.passed), JSON.stringify(assertions));

      const simulation = await service.simulate(id, { maxTicks: 8 });
      assert.deepEqual(simulation.result, { over: true, winners: ['player-1'], tick: expected.length });
      assert.deepEqual(simulation.timeline.slice(1).map(({ state }) => [state.score, state.phase]), expected);
    });
  }
});
