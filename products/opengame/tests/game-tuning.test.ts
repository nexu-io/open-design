import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { dispatchGameTool, gameHttp, gameProjectsFor } from '../game-projects.ts';
import {
  GAME_TUNING_MAX_BYTES,
  computeTuningDiffs,
  formatTuningValue,
  normalizeTuningPatch,
  parseTuningDocument,
} from '../shared/game-tuning.ts';
import { buildPreviewBridgeScript } from '../shared/preview-bridge.ts';

const SAMPLE_TUNING_JSON = JSON.stringify({
  schemaVersion: 1,
  values: [
    { id: 'gravity', group: 'Physics', label: 'Gravity', type: 'number', value: 1280, min: 550, max: 2200, step: 10 },
    { id: 'hitStopMs', group: 'Combat', label: 'Hit-Stop', type: 'number', value: 65, min: 0, max: 140, step: 5, unit: 'ms' },
    { id: 'assistCoyote', group: 'Physics', label: 'Coyote Time', type: 'boolean', value: true },
  ],
  presets: {
    chill: { label: 'Chill', values: { gravity: 880, hitStopMs: 35, assistCoyote: true } },
    hardcore: { label: 'Hardcore', values: { gravity: 1850, hitStopMs: 115, assistCoyote: false } },
  },
}, null, 2);

test('shared tuning schema validates, clamps, and computes diffs', () => {
  const parsed = parseTuningDocument(SAMPLE_TUNING_JSON);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.doc.values.length, 3);
  assert.equal(parsed.presets.length, 2);

  const { applied, rejected } = normalizeTuningPatch(parsed.doc.values, {
    gravity: 9999,
    hitStopMs: -20,
    assistCoyote: false,
    unknownKey: 42,
  });
  assert.deepEqual(applied, { gravity: 2200, hitStopMs: 0, assistCoyote: false });
  assert.deepEqual(rejected, ['unknownKey']);

  const diffs = computeTuningDiffs(
    parsed.doc.values,
    { gravity: 1280, hitStopMs: 65, assistCoyote: true },
    { gravity: 1580, hitStopMs: 65, assistCoyote: false },
  );
  assert.equal(diffs.length, 2);
  assert.equal(diffs[0]?.id, 'gravity');
  assert.equal(diffs[1]?.id, 'assistCoyote');

  const oversize = parseTuningDocument('x'.repeat(GAME_TUNING_MAX_BYTES + 1));
  assert.equal(oversize.ok, false);

  // Reject prototype property keys and non-number coercions (null/boolean).
  assert.equal(parseTuningDocument({ schemaVersion: 1, values: [{ id: 'constructor', label: 'Bad', type: 'number', value: 1, min: 0, max: 2 }] }).ok, false);
  assert.equal(parseTuningDocument({ schemaVersion: 1, values: [{ id: 'speed', label: 'Bad', type: 'number', value: null, min: 0, max: 2 }] }).ok, false);
  assert.equal(parseTuningDocument({ schemaVersion: 1, values: [{ id: 'speed', label: 'Bad', type: 'number', value: true, min: 0, max: 2 }] }).ok, false);

  // formatTuningValue trims trailing decimal zeros cleanly.
  assert.equal(formatTuningValue({ id: 's', label: 'S', type: 'number', value: 1.5, min: 0, max: 2, step: 0.05 }, 1.5), '1.5');
  assert.equal(formatTuningValue({ id: 's', label: 'S', type: 'number', value: 1, min: 0, max: 2, step: 0.05 }, 1), '1');
  assert.equal(formatTuningValue({ id: 's', label: 'S', type: 'number', value: 10, min: 0, max: 20, step: 0.5 }, 10), '10');
});

test('preview bridge script includes live tuning message protocol', () => {
  const script = buildPreviewBridgeScript('omb_testtoken123');
  assert.match(script, /om:tuning-set/);
  assert.match(script, /om:tuning-batch/);
  assert.match(script, /om:tuning-probe/);
  assert.match(script, /om:tuning-ready/);
});

test('openmotion_game_tune and HTTP tuning routes isolate drafts, preserve ready status on commit, and guard read-only templates', async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'om-game-tuning-'));
  let server: ReturnType<typeof createServer> | undefined;
  try {
    const service = gameProjectsFor(workspace);
    const created = await service.create({ prompt: 'Arcade platformer for live tuning test', multiplayer: false });
    const gameId = created.game.id;
    await service.write(gameId, [{ path: 'tuning.json', content: SAMPLE_TUNING_JSON }]);
    await service.status(gameId, 'ready');

    // Draft tuning via MCP tool updates in-memory state without touching disk or flipping status.
    const draftRes = await dispatchGameTool('openmotion_game_tune', {
      id: gameId,
      action: 'apply_draft',
      patch: { gravity: 1620, hitStopMs: 95 },
      focusIds: ['gravity', 'hitStopMs'],
      note: 'Tightened gravity and punchier hit-stop',
    }, workspace);
    assert.equal(draftRes.action, 'apply_draft');
    assert.deepEqual(draftRes.applied, { gravity: 1620, hitStopMs: 95 });
    assert.deepEqual(draftRes.previousValues, { gravity: 1280, hitStopMs: 65 });
    assert.equal(draftRes.state.dirtyCount, 2);
    assert.equal(draftRes.state.liveValues.gravity, 1620);
    assert.equal(draftRes.state.savedValues.gravity, 1280);

    const diskBeforeCommit = JSON.parse((await service.read(gameId, 'tuning.json')).content);
    assert.equal(diskBeforeCommit.values.find((v: any) => v.id === 'gravity').value, 1280);

    // Start local HTTP server and exercise GET / PUT draft / POST presets / POST reset / POST commit.
    server = createServer(async (req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const handled = await gameHttp(req, res, url, workspace, async r => {
        const chunks: Buffer[] = [];
        for await (const c of r) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
        const txt = Buffer.concat(chunks).toString('utf8').trim();
        return txt ? JSON.parse(txt) : {};
      });
      if (!handled) res.writeHead(404).end();
    });
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}/motion-api/games/${encodeURIComponent(gameId)}/tuning`;

    const fetched = await fetch(base).then(r => r.json()) as any;
    assert.equal(fetched.available, true);
    assert.equal(fetched.liveValues.gravity, 1620);
    assert.equal(fetched.dirtyCount, 2);

    const presetResp = await fetch(`${base}/presets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        presets: { turbo: { label: 'Turbo', values: { gravity: 1950, hitStopMs: 110 } } },
        applyPresetId: 'turbo',
      }),
    }).then(r => r.json()) as any;
    assert.equal(presetResp.activePreset, 'turbo');
    assert.equal(presetResp.liveValues.gravity, 1950);

    const updatedAtBeforeCommit = (await service.get(gameId)).updatedAt;
    await new Promise(resolve => setTimeout(resolve, 5));
    const committed = await fetch(`${base}/commit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }).then(r => r.json()) as any;
    assert.equal(committed.dirtyCount, 0);
    assert.equal(committed.savedValues.gravity, 1950);

    const gameAfterCommit = await service.get(gameId);
    assert.equal(gameAfterCommit.status, 'ready', 'committing tuning.json must not reset a ready game back to building');
    assert.notEqual(gameAfterCommit.updatedAt, updatedAtBeforeCommit, 'a commit that changes saved values marks the game as changed');
    const updatedAtAfterCommit = gameAfterCommit.updatedAt;
    await new Promise(resolve => setTimeout(resolve, 5));
    await fetch(`${base}/commit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal((await service.get(gameId)).updatedAt, updatedAtAfterCommit, 'a commit with nothing new keeps updatedAt');

    const diskAfterCommit = JSON.parse(await readFile(path.join(workspace, 'games', gameId, 'tuning.json'), 'utf8'));
    assert.equal(diskAfterCommit.values.find((v: any) => v.id === 'gravity').value, 1950);

    // Writing tuning.json via write_files must also preserve ready status AND propagate to live state without stale overlay revert.
    await service.write(gameId, [{ path: 'tuning.json', content: SAMPLE_TUNING_JSON }]);
    assert.equal((await service.get(gameId)).status, 'ready');
    const afterDiskEdit = await fetch(base).then(r => r.json()) as any;
    assert.equal(afterDiskEdit.dirtyCount, 0);
    assert.equal(afterDiskEdit.savedValues.gravity, 1280);
    assert.equal(afterDiskEdit.liveValues.gravity, 1280);
    assert.equal(afterDiskEdit.presets.some((p: any) => p.id === 'chill'), true);

    // Propose transient preset + reset must clear both draft overrides and transient presets.
    await fetch(`${base}/presets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        presets: { tempPreset: { label: 'Temp', values: { gravity: 900 } } },
        applyPresetId: 'tempPreset',
      }),
    });
    const resetResp = await fetch(`${base}/reset`, { method: 'POST' }).then(r => r.json()) as any;
    assert.equal(resetResp.dirtyCount, 0);
    assert.equal(resetResp.liveValues.gravity, 1280);
    assert.equal(resetResp.presets.some((p: any) => p.id === 'tempPreset'), false);

    // Corrupted tuning.json on disk falls back to last valid schema for read, but blocks commit (409) instead of overwriting disk.
    await writeFile(path.join(workspace, 'games', gameId, 'tuning.json'), '{ broken json', 'utf8');
    const brokenRead = await fetch(base).then(r => r.json()) as any;
    assert.equal(brokenRead.available, true);
    assert.ok(brokenRead.error);
    const brokenCommit = await fetch(`${base}/commit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(brokenCommit.status, 409);
    await writeFile(path.join(workspace, 'games', gameId, 'tuning.json'), SAMPLE_TUNING_JSON, 'utf8');

    // Built-in sky-runner template supports live draft tuning but blocks commit with 403.
    const tplBase = `http://127.0.0.1:${port}/motion-api/games/sky-runner/tuning`;
    const tplGet = await fetch(tplBase).then(r => r.json()) as any;
    assert.equal(tplGet.available, true);
    assert.equal(tplGet.readOnly, true);
    assert.ok(tplGet.values.some((v: any) => v.id === 'baseSpeed'));

    const tplDraft = await fetch(`${tplBase}/draft`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ patch: { baseSpeed: 0.48 } }),
    }).then(r => r.json()) as any;
    assert.equal(tplDraft.liveValues.baseSpeed, 0.48);

    const tplCommit = await fetch(`${tplBase}/commit`, { method: 'POST' });
    assert.equal(tplCommit.status, 403);

    // Symlink protection: symlinked tuning.json must be rejected.
    const symGame = await service.create({ prompt: 'Symlink guard test', multiplayer: false });
    const outsideFile = path.join(workspace, 'outside.json');
    await writeFile(outsideFile, SAMPLE_TUNING_JSON, 'utf8');
    await symlink(outsideFile, path.join(workspace, 'games', symGame.game.id, 'tuning.json'));
    const symResp = await fetch(`http://127.0.0.1:${port}/motion-api/games/${encodeURIComponent(symGame.game.id)}/tuning`);
    assert.equal(symResp.status, 400);
  } finally {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    await rm(workspace, { recursive: true, force: true });
  }
});
