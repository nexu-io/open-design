import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { fixture } from './fixtures.ts';
import { gatewayFor } from '../gateway/service.ts';
import { AssetLibrary } from '../gateway/asset-library.ts';
import type { Fetcher } from '../gateway/network.ts';
import { capabilityRun } from '../gateway/capability-center.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=', 'base64');
const mp4 = await readFile(new URL('../studio/src/motion/model-hubs/seedance-2-6/explore-featured-seedance-2-6.mp4', import.meta.url));
const seedance26Catalog = [
  { model: 'doubao-seedance-2-6-261215', kind: 'video', capabilities: { max_input_images: 30, ratios: ['16:9', '9:16', 'adaptive'] } },
];

async function finish(store: Parameters<typeof gatewayFor>[0], id: string) {
  const gateway = gatewayFor(store);
  await gateway.tick();
  await Promise.all([...gateway.active.values()].map(task => task.done));
  return gateway.getJob(id);
}

async function libraryRef(store: Parameters<typeof gatewayFor>[0] & { directory: string }, name: string) {
  const file = path.join(store.directory, name);
  await writeFile(file, png);
  const asset = await new AssetLibrary(store).importFile(file, { requestId: name.replace(/\W/g, '-'), name });
  return { assetId: asset.id, versionId: asset.currentVersionId };
}

test('Seedance 2.6 keeps a fixed ratio through capability validation, library upload and the Cloud video request', () => fixture(async store => {
  const gateway = gatewayFor(store);
  gateway.options.detect = async () => [];
  gateway.options.pollMs = 1;
  const submits: unknown[] = [];
  let uploads = 0;
  gateway.options.fetcher = (async (url, init = {}) => {
    const target = new URL(String(url));
    const method = init.method ?? 'GET';
    if (target.host === 'bucket.example') {
      assert.equal(method, 'PUT');
      assert.equal(new Headers(init.headers).get('Authorization'), null);
      return new Response(null, { status: 200 });
    }
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer cloud-key');
    if (target.pathname.endsWith('/models')) return Response.json({ models: seedance26Catalog });
    if (target.pathname.endsWith('/uploads')) {
      return Response.json({ asset_id: `ma_${uploads}`, upload_url: `https://bucket.example/put/${uploads++}` }, { status: 201 });
    }
    if (target.pathname.endsWith('/commit')) return Response.json({ status: 'ready' });
    if (method === 'POST') {
      submits.push(JSON.parse(String(init.body)));
      return Response.json({ task_id: 'cloud-task' }, { status: 202 });
    }
    if (target.pathname.endsWith('/content')) return new Response(mp4);
    return Response.json({ status: 'succeeded', assets: [{ url: 'https://cdn.example/output' }] });
  }) as Fetcher;
  gateway.options.download = async () => mp4;
  await gateway.configureProvider('opendesign', { apiKey: 'cloud-key', baseUrl: 'https://cloud.example' });
  await gateway.listModels({ provider: 'opendesign', refresh: true });
  const pin = await libraryRef(store, 'reference.png');
  const request = {
    action: 'run',
    capabilityId: 'image-to-video',
    model: 'opendesign:doubao-seedance-2-6-261215',
    modality: 'video',
    prompt: 'style match',
    parameters: { ratio: '9:16' },
  };
  await assert.rejects(
    capabilityRun(store, { ...request, requestId: 'bad-frame-ratio', references: [{ ...pin, role: 'first_frame' }] }),
    /First-frame video/,
  );
  const { job } = await capabilityRun(store, { ...request, requestId: 'fixed-reference-ratio', references: [{ ...pin, role: 'reference' }] });
  const completed = await finish(store, job.id);
  assert.equal(completed.state, 'completed', completed.error);
  assert.deepEqual(submits, [{
    model: 'doubao-seedance-2-6-261215',
    prompt: request.prompt,
    ratio: '9:16',
    images: [{ asset_id: 'ma_0', role: 'reference' }],
  }]);
  await gateway.close();
}));
