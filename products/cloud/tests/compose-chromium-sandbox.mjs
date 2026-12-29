import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

const mode = process.argv[2];
assert.ok(['enabled', 'unavailable', 'disabled', 'legacy'].includes(mode));
const origin = 'http://127.0.0.1:4173';
const request = (path, body) => fetch(origin + path, {
  method: body === undefined ? 'GET' : 'POST',
  headers: { 'Content-Type': 'application/json', Origin: origin },
  body: JSON.stringify(body),
  signal: AbortSignal.timeout(90_000),
});
const health = async () => assert.equal((await request('/api/health')).status, 200);

const created = await request('/motion-api/design/projects', {
  title: 'Chromium sandbox smoke test', scenario: 'deck', requestId: randomUUID(),
});
assert.equal(created.status, 200, await created.clone().text());
const { project } = await created.json();
const requestExport = format => request(`/motion-api/design/projects/${project.id}/export`, { format });
const png = await requestExport('png');
if (mode === 'enabled' || mode === 'legacy') {
  assert.equal(png.status, 200, await png.clone().text());
  assert.deepEqual(new Uint8Array(await png.arrayBuffer(), 0, 8), Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10));
} else {
  assert.equal(png.status, 503, await png.clone().text());
  const { error } = await png.json();
  assert.equal(error.code, 'UNSUPPORTED');
  assert.match(error.message, /unprivileged user namespaces/i);
  if (mode === 'disabled') assert.match(error.message, /Could not verify active Chromium/);
}
await health();
const zip = await requestExport('zip');
assert.equal(zip.status, 200, await zip.clone().text());
assert.equal(Buffer.from(await zip.arrayBuffer()).subarray(0, 2).toString(), 'PK');

const gameCreated = await request('/api/games', { prompt: 'Chromium sandbox smoke test', multiplayer: false });
assert.equal(gameCreated.status, 201, await gameCreated.clone().text());
const { game } = await gameCreated.json();
await writeFile(
  path.join(process.env.APP_DATA_DIR, 'games', game.id, 'index.html'),
  `<!doctype html>
<canvas id="game" width="320" height="180" style="width:90vw;height:90vh"></canvas>
<script>
  const ctx = document.querySelector('canvas').getContext('2d');
  function draw(time) {
    ctx.fillStyle = '#123';
    ctx.fillRect(0, 0, 320, 180);
    ctx.fillStyle = '#fc6';
    ctx.fillRect(Math.floor(time / 8) % 240, 50, 80, 80);
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
</script>`,
);
const playtest = await request(`/api/games/${game.id}/playtest`, { clients: 1, durationMs: 500, scripts: [] });
const result = await playtest.json();
if (mode === 'enabled') {
  assert.equal(playtest.status, 200, JSON.stringify(result));
  assert.ok(result.clients[0].metrics.frames > 0, JSON.stringify(result));
  assert.deepEqual(result.clients[0].consoleErrors, []);
} else {
  assert.equal(playtest.status, 500, JSON.stringify(result));
  assert.equal(result.code, 'GAME_BROWSER_LAUNCH_FAILED');
  assert.match(result.error, /Chromium requires a working Linux sandbox/);
  if (mode === 'disabled') assert.match(result.error, /Could not verify active Chromium/);
}
await health();
console.log(`${mode}: PNG ${png.status}, ZIP ${zip.status}, playtest ${playtest.status}, health 200`);
