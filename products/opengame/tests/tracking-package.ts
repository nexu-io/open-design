import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { transport } from './http.ts';

// Run only in a child process against an extracted package; never contact a collector.
const [root, mode] = process.argv.slice(2);
assert(root && ['test', 'stable', 'local'].includes(mode));
for (const key of ['APP_TELEMETRY', 'DO_NOT_TRACK', 'APP_POSTHOG_HOST', 'APP_POSTHOG_KEY', 'APP_POSTHOG_TOKEN']) delete process.env[key];
Object.assign(process.env, {
  APP_POSTHOG_HOST: 'https://us.i.posthog.com',
  APP_POSTHOG_KEY: 'phc_test_fixture',
  APP_TRACERT_SPM_A: '3',
  APP_TRACKING_ENV: 'test',
  APP_TRACKING_TEST_RUN_ID: crypto.randomUUID(),
});
const directory = await mkdtemp(path.join(tmpdir(), 'motion-tracking-package-'));
process.env.APP_DATA_DIR = directory;
const load = (file: string) => import(pathToFileURL(path.join(root, file)).href);
const { createAppTracking, trackingLocked } = await load('shared/tracking.ts');
const { handler } = await load('server.ts'), { WorkspaceStore } = await load('workspace.ts');
const { deviceContext } = await load('tracking/core.ts');
const packet = () => ({ event: 'ui_click', event_id: crypto.randomUUID(), occurred_at: new Date().toISOString(), entrypoint: 'studio',
  ...deviceContext(), properties: { page_name: 'home', area: 'workspace', element: 'new_creation' } });
const bodies: any[] = [];
const tracertBodies: any[] = [];
globalThis.fetch = async (url, init) => {
  const parsed = JSON.parse(String(init?.body));
  if (String(url).includes('/t/events')) {
    tracertBodies.push(parsed);
    return Response.json({
      schema_version: 1,
      request_id: 'req-pkg',
      results: parsed.batch.map((item: any, index: number) => ({ index, id: item.id, status: 'accepted' })),
    });
  }
  bodies.push(parsed);
  return Response.json({ status: 'Ok' });
};
const runtimes: any[] = [];
try {
  for (const entry of ['mcp', 'worker']) runtimes.push(await createAppTracking(directory, entry));
  const request = transport(new WorkspaceStore(directory), { tracking: runtimes[1] }, handler);
  const set = (enabled: boolean) => request('/motion-api/tracking/preferences', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled }) });
  const send = () => request('/motion-api/tracking', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ events: [packet()] }) });
  assert.equal(trackingLocked(), false);
  const status = await (await request('/motion-api/tracking/preferences')).json();
  assert.deepEqual(status, { enabled: true, preference: true, locked: false, reason: null });
  assert.equal((await send()).status, 200); await runtimes[1].flush();
  for (let cycle = 0; cycle < 2; cycle++) {
    for (const runtime of runtimes) runtime.ingest(packet());
    assert.equal((await set(false)).status, 200);
    for (const runtime of runtimes) {
      assert.equal(runtime.enabled(), false);
      assert.equal(runtime.pending(), 0); assert.equal(runtime.ingest(packet()), 'disabled');
      assert.equal(await runtime.flush(), 'disabled');
    }
    const before = bodies.length;
    const beforeTracert = tracertBodies.length;
    await send(); assert.equal(bodies.length, before); assert.equal(tracertBodies.length, beforeTracert);
    const restarted = await createAppTracking(directory, 'mcp'); runtimes.push(restarted);
    assert.equal(restarted.enabled(), false);
    assert.equal((await set(true)).status, 200);
    for (const runtime of runtimes) {
      assert.equal(runtime.ingest(packet()), 'queued'); assert.equal(await runtime.flush(), 'accepted');
    }
    assert.equal(bodies.length, before + runtimes.length);
    assert.equal(tracertBodies.length, beforeTracert + runtimes.length);
  }
  assert.equal(new Set(bodies.flatMap(body => body.batch.map((event: any) => event.properties.installation_id))).size, 1);
  assert.equal(new Set(tracertBodies.flatMap(body => body.batch.map((event: any) => event.identity.anonymous_id))).size, 1);
  assert(tracertBodies.every(body => body.spmA === 3 && body.schema_version === 1));
  const properties = bodies.flatMap(body => body.batch.map((event: any) => event.properties));
  assert(properties.every((value: any) => value.distinct_id === value.installation_id));
  assert(properties.every((value: any) => value.device_id_source === 'platform'
    ? /^omd_[0-9a-f]{64}$/.test(value.device_id)
    : value.device_id_source === 'unavailable' && value.device_id === 'unknown'));

  if (process.getuid) {
    const { editorDirectory, ensureEditor } = await load('editor-runtime.ts');
    const { data, runtime } = await editorDirectory(directory);
    const registry = { service: 'opendesign-editor', protocol: 1, version: mode === 'test' ? '0.6.4' : '0.6.4-test.8',
      build: 'fixture', instanceId: crypto.randomUUID(), pid: process.pid, dataDirectory: data,
      endpoint: 'http://127.0.0.1:4173/', token: 'a'.repeat(64) };
    const registryFile = path.join(runtime, 'runtime.json');
    await writeFile(registryFile, JSON.stringify(registry));
    const before = await readFile(registryFile, 'utf8');
    globalThis.fetch = async url => {
      assert.equal(new URL(String(url)).pathname, '/editor-api/health');
      return Response.json({ ...registry, mcp: { protocol: 1, tools: ['motion_get_project'] } });
    };
    const editor = await ensureEditor(directory, 'motion_get_project');
    assert.equal(editor.version, registry.version);
    assert.equal(await readFile(registryFile, 'utf8'), before);
  }
  console.log(JSON.stringify({ version: JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version,
    policy: mode, captured_requests: bodies.length, external_requests: 0, passed: true }));
} finally {
  for (const runtime of runtimes) runtime.close();
  await rm(directory, { recursive: true, force: true });
}
