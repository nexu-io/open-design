import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createRuntimeConfig } from './config.ts';
import { applyPilotModels, mediaModels, shellCatalog } from './models.ts';
import { activeGameProject } from '../chrome/projects.ts';

function lifetime(t) {
  const controller = new AbortController();
  const listeners = new Set();
  t.after(() => controller.abort());
  return {
    signal: controller.signal, account: {
      subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    },
    change() { listeners.forEach(fn => fn()); },
    stop() { controller.abort(); assert.equal(listeners.size, 0); },
  };
}

test('runtime configuration ignores late bodies after switching users or unmounting', async t => {
  const host = lifetime(t);
  const bodies = [];
  const config = createRuntimeConfig({
    url(kind, path) { assert.equal(kind, 'game'); return path; },
    async request(path, init) {
      assert.equal(path, '/games/runtime-config');
      assert.equal(init.redirect, 'error');
      const body = Promise.withResolvers();
      bodies.push(body);
      return { ok: true, json: () => body.promise };
    },
  }, host.account, host.signal);
  await setImmediate();
  const previous = config.ready();
  host.change();
  const current = config.ready();
  assert.equal(config.previewOrigin, undefined);
  bodies[1].resolve({ publishMarket: 'cn', previewOrigin: 'https://preview.example' });
  await current;
  bodies[0].resolve({ publishMarket: 'global', previewOrigin: 'https://old.example' });
  await assert.rejects(previous, { name: 'AbortError' });
  assert.equal(config.market(), 'cn');
  assert.equal(config.previewOrigin, 'https://preview.example');
  host.change();
  assert.equal(config.market(), undefined);
  const detached = config.ready();
  host.stop();
  bodies[2].resolve({ publishMarket: 'cn', previewOrigin: 'https://late.example' });
  await assert.rejects(detached, { name: 'AbortError' });
  assert.equal(config.previewOrigin, undefined);
  assert.equal(config.market(), undefined);
});

test('preview waiters share runtime configuration retries and cancel backoff on account change and disposal', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const host = lifetime(t);
  let attempts = 0;
  const config = createRuntimeConfig({
    url: () => '/games/runtime-config',
    async request() {
      attempts++;
      if (attempts === 1) throw new Error('offline');
      if (attempts === 3) return Response.json({ previewOrigin: 'https://preview.example', publishMarket: 'cn' });
      return new Response(null, { status: 503 });
    },
  }, host.account, host.signal);
  const waiters = [config.ready(), config.ready()];
  for (const [attempt, delay] of [[1, 250], [2, 500]]) {
    await setImmediate();
    t.mock.timers.tick(delay - 1);
    await setImmediate();
    assert.equal(attempts, attempt);
    t.mock.timers.tick(1);
  }
  await Promise.all(waiters);
  assert.equal(config.previewOrigin, 'https://preview.example');
  assert.equal(config.market(), 'cn');
  host.change();
  const previous = config.ready();
  await setImmediate();
  host.change();
  await assert.rejects(previous, { name: 'AbortError' });
  const current = config.ready();
  host.stop();
  await assert.rejects(current, { name: 'AbortError' });
  t.mock.timers.tick(2000);
  await setImmediate();
  assert.equal(attempts, 5);
  assert.equal(config.previewOrigin, undefined);
});

test('exhausted retries authorize no isolated origin and a later preview can recover', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const host = lifetime(t);
  let online = false;
  const config = createRuntimeConfig({
    url: () => '/games/runtime-config',
    async request() {
      if (!online) throw new Error('offline');
      return Response.json({ previewOrigin: 'https://recovered.example' });
    },
  }, host.account, host.signal);
  const initial = config.ready();
  for (const delay of [250, 500, 1000]) {
    await setImmediate();
    t.mock.timers.tick(delay);
  }
  await initial;
  assert.equal(config.previewOrigin, undefined);
  online = true;
  await config.ready();
  assert.equal(config.previewOrigin, 'https://recovered.example');
});

test('a project activation in flight clears on account change, close and disposal', async t => {
  const host = lifetime(t);
  const first = Promise.withResolvers();
  const calls = [];
  const project = activeGameProject({ ...host, projects: {
    async setActive({ project }) {
      calls.push(project);
      if (calls.length === 1) await first.promise;
      return { ok: true };
    },
  } });
  project.select('one');
  await setImmediate();
  host.change();
  first.resolve();
  await setImmediate();
  assert.deepEqual(calls, [{ id: 'one' }, null]);
  project.select('two');
  await setImmediate();
  project.select(null);
  await setImmediate();
  project.select('three');
  await setImmediate();
  await project.dispose();
  assert.deepEqual(calls.slice(2), [{ id: 'two' }, null, { id: 'three' }, null]);
  host.stop();
});

test('failed project updates discard stale labels and allow another attempt', async t => {
  const host = lifetime(t);
  const calls = [];
  const project = activeGameProject({ ...host, projects: {
    async setActive({ project }) {
      calls.push(project);
      return { ok: calls.length !== 2 };
    },
  } });
  for (const id of ['one', 'two', 'two']) {
    project.select(id);
    await setImmediate();
  }
  await project.dispose();
  assert.deepEqual(calls, [{ id: 'one' }, { id: 'two' }, null, { id: 'two' }, null]);
});

test('optional model summaries enrich exact identities and retain Game capabilities', async () => {
  const entries = [
    { provider: 'p', modelId: 'm', kind: 'text', enabled: true, id: 'p:m', label: 'Shared' },
    { provider: 'p', modelId: 'i', kind: 'image', enabled: true, id: 'p:i', label: 'Image' },
    { provider: 'p', modelId: 'd', kind: 'image', enabled: false, id: 'p:d', label: 'Disabled' },
  ];
  const catalog = await shellCatalog({ async listModels(params) {
    assert.deepEqual(params, { refresh: true });
    return { ok: true, data: { status: 'ready', models: entries } };
  } }, true);
  const agent = { id: 'pilot', models: [{ id: 'p/m', reasoning: ['auto'] }, { id: 'own' }] };
  applyPilotModels({ runtimes: [{ id: 'service:pilot', agents: [agent] }] }, catalog);
  assert.deepEqual(agent.models, [{ id: 'p/m', reasoning: ['auto'], label: 'Shared' }, { id: 'own' }]);
  const image = { modality: 'image', provider: 'p', modelId: 'i', maxInputImages: 3 };
  const details = [image, { ...image, modelId: 'd' }];
  assert.deepEqual(mediaModels(details, catalog), [{ ...image, label: 'Image' }]);
  assert.deepEqual(mediaModels(details, { status: 'auth-required' }), []);
  assert.equal(mediaModels(details, await shellCatalog(undefined, false)), details);
  assert.equal(mediaModels(details, await shellCatalog({ listModels: async () => ({ ok: false }) }, false)), details);
});

test('an empty shared catalog retains Game media models and their capabilities', async () => {
  const catalog = await shellCatalog({ listModels: async () => ({ ok: true, data: { status: 'empty', models: [] } }) }, false);
  assert.equal(catalog.status, 'empty');
  const details = [{ modality: 'image', provider: 'game', modelId: 'own', maxInputImages: 3 }];
  assert.deepEqual(mediaModels(details, catalog), details);
});
