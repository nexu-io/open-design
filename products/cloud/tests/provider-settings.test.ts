import test from 'node:test';
import { mediaBytes } from './media-fixtures.ts';
import assert from 'node:assert/strict';
import { access, chmod, mkdir, readdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { execFile, spawn, type SpawnOptions } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { fixture } from './fixtures.ts';
import { gatewayFor, ModelGateway } from '../gateway/service.ts';
import { ProviderConnections, connectionBaseUrl } from '../gateway/connections.ts';
import { AccountRequestError, OpenDesignAccount, startIpv4ConnectProxy, systemBrowserCommand, type SignInRecord } from '../gateway/account.ts';
import { productionApi } from '../gateway/opendesign.ts';
import { accountDirectory, sharedAccountDirectory } from '../gateway/account-directory.ts';
import { connectorAdvice, connectorPackage, ConnectorUnavailable, connectorVersion, findNpmCli, installConnector, manualInstallCommand, npmCliCandidates } from '../gateway/account-connector.ts';
import { createTracker, validProperties } from '../tracking/core.ts';
import { createPosthogSender } from '../tracking/node.ts';
import { omEvents } from '../tracking/events.ts';
import { providerDirectory, setDefaultModel } from '../gateway/settings.ts';
import { mediaUse } from '../gateway/media-use.ts';
import { preflightAssetCapabilityGenerate } from '../gateway/capability-center.ts';
import { AssetLibrary } from '../gateway/asset-library.ts';
import { Phase1Service } from '../phase1.ts';
import { handler as serverHandler } from '../server.ts';
import { pluginRoot } from '../hyperframes.ts';
import type { Fetcher } from '../gateway/network.ts';
import { providerRegistry, mediaProviders, registeredProvider } from '../shared/provider-registry.ts';
import { attributedEntryId, currentProductId, PRODUCT_ID } from '../shared/product-identity.ts';
import { providerAdapters } from '../gateway/providers.ts';
import { transport } from './http.ts';
import { callTool } from '../mcp.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=', 'base64');
const binary = fileURLToPath(new URL('./fixtures/account-cli.mjs', import.meta.url));
type AccountMediaSubmission = {
  endpoint: string;
  body: Record<string, any>;
  headers: { sourceProduct: string | null; jobId: string | null; idempotencyKey: string | null };
  taskId: string;
};
function mediaTransport(directory: string) {
  const home = path.join(directory, 'account', 'credentials');
  const submissions: AccountMediaSubmission[] = [];
  const uploads: Array<{ assetId: string; mimeType: string; sizeBytes: number; bytes?: Buffer }> = [];
  const tasks = new Map<string, { kind: 'image' | 'video' | 'audio'; model: string }>();
  const readMode = () => readFile(path.join(home, 'fixture-mode'), 'utf8').catch(() => '');
  const billingResponse = (scenario: string) => {
    if (scenario === 'billing-failure') return new Response('private upstream data', { status: 500 });
    if (scenario === 'billing-403') return Response.json({ error: 'workspace_billing_scope_locked' }, { status: 403 });
    if (scenario === 'billing-401') return Response.json({ error: 'invalid_api_key' }, { status: 401 });
    if (scenario === 'billing-502') return new Response('', { status: 502 });
    if (scenario === 'billing-403-text') return Response.json({ error: 'rate-limited by edge' }, { status: 403 });
    const summaries: Record<string, Record<string, unknown>> = {
      'billing-free': { membershipTier: null, balanceUsd: '0.00' },
      'billing-go': { membershipTier: ' Go ', balanceUsd: '0.00' },
      'billing-plus': { membershipTier: 'PLUS', balanceUsd: '0.00' },
      'billing-topup': { membershipTier: 'free', balanceUsd: '1.2345' },
      'billing-malformed': { membershipTier: 'free', balanceUsd: 'invalid' },
      'billing-missing': { membershipTier: 'go', balanceUsd: '' },
    };
    return Response.json(summaries[scenario] ?? { membershipTier: 'pro', balanceUsd: '12.50' });
  };
  return {
    submissions,
    uploads,
    fetcher: (async (input: any, init: any = {}) => {
      const url = String(input);
      const method = (init.method ?? 'GET').toUpperCase();
      const headers = new Headers(init.headers);
      if (url.startsWith('https://storage.example/')) {
        assert.equal(method, 'PUT');
        assert.equal(headers.get('Authorization'), null, 'presigned storage PUT must not receive credentials');
        const index = Number(url.split('/').at(-1)) - 1;
        uploads[index].bytes = Buffer.from(init.body);
        return new Response(null, { status: 200 });
      }
      assert.equal(headers.get('Authorization'), 'Bearer synthetic-private-control-key');
      if (method === 'GET' && url === `${productionApi}/api/v1/billing/summary`) {
        return billingResponse(await readMode());
      }
      if (method === 'GET' && url === `${productionApi}/api/v1/workspaces`) {
        return Response.json({ items: [] });
      }
      assert.ok(url.startsWith(`${productionApi}/api/v1/media/`), `unexpected URL: ${url}`);
      const apiPath = url.slice(`${productionApi}/api/v1/media`.length);
      if (method === 'GET' && apiPath === '/models?include_audio=true') {
        const scenario = await readMode();
        if (['billing-free', 'billing-topup', 'billing-malformed', 'billing-go', 'billing-missing'].includes(scenario)) {
          return Response.json({ models: [] });
        }
        return Response.json({
          models: [
            ...['image', 'video', 'audio'].map(kind => ({ model: `fixture-${kind}`, kind: kind === 'audio' ? 'audio_speech' : kind, enabled: true, capabilities: kind === 'image' ? { edits: true, max_input_images: 4 } : {} })),
            { model: 'fixture-i2v', kind: 'video', enabled: true, capabilities: { max_input_images: 1, ratios: { values: ['16:9', 'adaptive'], default: '16:9' } } },
            { model: 'fixture-image-basic', kind: 'image', capabilities: { edits: false, max_input_images: 0 } },
            { model: 'fixture-music', kind: 'audio_music', capabilities: {} },
            { model: 'elevenlabs-v3', kind: 'audio_speech', capabilities: {} },
          ],
        });
      }
      if (method === 'POST' && apiPath === '/uploads') {
        const body = JSON.parse(String(init.body));
        const assetId = `upload-${uploads.length + 1}`;
        uploads.push({ assetId, mimeType: body.mime_type, sizeBytes: body.size_bytes });
        return Response.json({ asset_id: assetId, upload_url: `https://storage.example/${uploads.length}` });
      }
      if (method === 'POST' && /^\/uploads\/upload-\d+\/commit$/.test(apiPath)) {
        return Response.json({ status: 'ready' });
      }
      if (method === 'POST' && ['/images/generations', '/images/edits', '/videos/tasks', '/audio/speech', '/audio/music', '/audio/sound-effects'].includes(apiPath)) {
        const scenario = await readMode();
        if (scenario === 'media-invalid') return Response.json({ error: { code: 'invalid_request', message: 'private detail for fixture-user-id' } }, { status: 400 });
        if (scenario === 'media-plan') return Response.json({ error: { code: 'model_access_denied', message: 'private detail for fixture-user-id' } }, { status: 403 });
        if (scenario === 'media-401') return Response.json({ error: 'unauthorized' }, { status: 401 });
        if (scenario === 'media-unknown-code') return Response.json({ error: { code: 'new_service_code', message: 'private detail' } }, { status: 409 });
        if (scenario === 'media-empty-code') return new Response('private upstream HTML for fixture-user-id', { status: 502 });
        const body = JSON.parse(String(init.body));
        const taskId = `fixture-task-${submissions.length + 1}`;
        const kind = apiPath.startsWith('/images/') ? 'image' : apiPath.startsWith('/videos/') ? 'video' : 'audio';
        submissions.push({
          endpoint: apiPath,
          body,
          headers: {
            sourceProduct: headers.get('X-Source-Product'),
            jobId: headers.get('X-OpenMotion-Job-Id'),
            idempotencyKey: headers.get('Idempotency-Key'),
          },
          taskId,
        });
        tasks.set(taskId, { kind, model: body.model });
        return Response.json({ task_id: taskId, status: 'queued' }, { status: 202 });
      }
      const taskMatch = /^\/(images|videos|audio)\/tasks\/(fixture-task-\d+)(\/content)?$/.exec(apiPath);
      if (method === 'GET' && taskMatch) {
        const [, plural, taskId, content] = taskMatch;
        const scenario = await readMode();
        if (scenario === 'media-get-502') return Response.json({ error: { code: 'provider_error', message: 'private detail for fixture-user-id' } }, { status: 502 });
        if (scenario === 'media-get-401') return Response.json({ error: 'unauthorized' }, { status: 401 });
        const task = tasks.get(taskId);
        assert.ok(task, `unknown task ${taskId}`);
        if (plural === 'videos' && content === '/content') {
          return new Response(null, { status: 302, headers: { location: `https://media.example/video/${taskId}` } });
        }
        if (plural === 'images') {
          return Response.json({
            task_id: taskId, status: 'succeeded', model: task.model,
            assets: [{ asset_id: 'fixture-asset', status: 'ready', mime_type: 'image/png', size_bytes: png.length, url: 'https://media.example/image' }],
          });
        }
        if (plural === 'audio') {
          const audioBytes = await mediaBytes('audio');
          return Response.json({
            task_id: taskId, status: 'succeeded', model: task.model,
            assets: [{ asset_id: 'fixture-audio-asset', status: 'ready', mime_type: 'audio/mpeg', size_bytes: audioBytes.length, url: 'https://media.example/audio' }],
          });
        }
        return Response.json({ task_id: taskId, status: 'succeeded', model: task.model });
      }
      throw new Error(`unexpected media request: ${method} ${url}`);
    }) as Fetcher,
    download: async (url: string) => {
      if (url.includes('/video/')) {
        const bytes = await mediaBytes('video');
        return new Response(bytes, { headers: { etag: '"fixture-video"', 'content-type': 'video/mp4', 'content-length': String(bytes.length) } });
      }
      if (url.includes('/audio')) {
        const bytes = await mediaBytes('audio');
        return new Response(bytes, { headers: { etag: '"fixture-audio"', 'content-type': 'audio/mpeg', 'content-length': String(bytes.length) } });
      }
      return new Response(png, { headers: { etag: '"fixture"', 'content-length': String(png.length) } });
    },
  };
}

async function until(check: () => Promise<boolean>) { for (let n = 0; n < 500; n++) { if (await check()) return; await delay(20); } throw new Error('Fixture timed out'); }
async function finish(store: any, id: string) { const g = gatewayFor(store); await g.tick(); await Promise.all([...g.active.values()].map(task => task.done)); return g.getJob(id); }
async function signIn(account: OpenDesignAccount, apiUrl?: string) {
  if (apiUrl !== undefined) {
    await mkdir(account.home, { recursive: true });
    await writeFile(path.join(account.home, 'fixture-api-url'), apiUrl);
  }
  await account.login(); await until(async () => Boolean((await account.summary()).authorizationUrl));
  await writeFile(path.join(account.home, 'authorize'), 'yes');
  await until(async () => (await account.summary()).state === 'signed-in');
}

test('one registry supplies the settings directory and every dedicated media adapter', () => fixture(async store => {
  const gateway = gatewayFor(store); gateway.options.detect = async () => [];
  assert.equal(new Set(providerRegistry.map(provider => provider.id)).size, providerRegistry.length);
  assert.deepEqual(Object.keys(providerAdapters).sort(), [...mediaProviders].sort());
  const directory = await providerDirectory(gateway);
  assert.deepEqual(directory.providers.map(provider => provider.id).sort(), providerRegistry.map(provider => provider.id).sort());
  for (const provider of directory.providers) {
    const definition = registeredProvider(provider.id)!;
    assert.equal(provider.label, definition.label);
    assert.equal(provider.baseUrlEditable, definition.baseUrlEditable);
    assert.equal(provider.website, definition.website);
    if (definition.integration === 'media') assert.equal(provider.docs, `/motion-api/models/providers/${provider.id}/reference`);
  }
  await gateway.close();
}));

test('legacy files retain credentials, models and defaults across shared HTTP, MCP and configuration writes', () => fixture(async store => {
  const gateway = gatewayFor(store); gateway.options.detect = async () => [];
  const root = gateway.root, custom = 'custom-existing-1';
  const model = { id: 'openai:picture', provider: 'openai', modelId: 'picture', label: 'Saved picture', kind: 'image', enabled: true, source: 'custom' };
  const files = {
    'config.json': { version: 1, providers: { codex: { enabled: false }, fal: { enabled: true, verification: 'verified', keyHash: createHash('sha256').update('legacy-fal-key').digest('hex'), checkedAt: 123 }, opendesign: { baseUrl: 'https://cloud.example', enabled: true } },
      routes: { image: 'openai:picture' }, customModels: [{ id: 'fal:saved-model', provider: 'fal', modelId: 'saved-model', label: 'Saved media', modality: 'video', mode: 'text-to-video', source: 'custom' }] },
    'secrets.json': { fal: 'legacy-fal-key', opendesign: 'legacy-cloud-key' },
    'connections.json': { providers: { openai: { enabled: true }, [custom]: { custom: true, label: 'Saved endpoint', protocol: 'openai', baseUrl: 'https://saved.example/v1', enabled: true, revision: 'saved-revision' } },
      models: [model, { id: custom + ':language', provider: custom, modelId: 'language', label: 'Saved language', kind: 'text', enabled: true, source: 'custom' }],
      defaults: { text: custom + ':language' }, modelOverrides: { 'fal:saved-model': { group: 'Saved group', defaults: { duration: 5 } } } },
    'connection-secrets.json': { openai: 'legacy-openai-key', [custom]: 'legacy-custom-key' },
  };
  await mkdir(root, { recursive: true });
  for (const [file, content] of Object.entries(files)) await writeFile(path.join(root, file), JSON.stringify(content), { mode: 0o600 });
  const before = await Promise.all(Object.keys(files).map(file => readFile(path.join(root, file), 'utf8')));
  const previous = process.env.FAL_KEY; process.env.FAL_KEY = 'environment-fal-key';
  try {
    const request = transport(store), directory = await (await request('/motion-api/settings/providers')).json();
    assert.equal(directory.defaults.image, model.id); assert.equal(directory.defaults.text, custom + ':language');
    assert.equal(directory.models.find((row: any) => row.id === 'fal:saved-model').group, 'Saved group');
    assert.equal(directory.providers.find((row: any) => row.id === 'opendesign').baseUrl, 'https://cloud.example');
    assert.equal((await gateway.status()).providers.find(provider => provider.id === 'fal')!.verification, 'verified');
    assert.equal(await gateway.connections.credential('fal'), 'legacy-fal-key');
    assert.equal(await gateway.connections.credential(custom), 'legacy-custom-key');
    assert.equal(await gateway.connections.identity(custom), 'saved-revision');
    assert.deepEqual(await Promise.all(Object.keys(files).map(file => readFile(path.join(root, file), 'utf8'))), before, 'Reading old configuration must not rewrite it');
    assert.doesNotMatch(JSON.stringify(directory), /legacy-.*-key|environment-fal-key/);
    const publicFields = new Set(['id', 'label', 'protocol', 'baseUrl', 'kinds', 'category', 'website', 'docs', 'setupRequired', 'baseUrlEditable', 'configured', 'enabled', 'available', 'custom', 'credentialSource', 'reason', 'verification']);
    for (const provider of [...directory.providers, ...await gateway.connections.list()]) {
      assert.deepEqual(Object.keys(provider).filter(key => !publicFields.has(key)), [], `${provider.id} must contain only public connection fields`);
    }

    const update = await request('/motion-api/settings/providers/fal', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey: 'replacement-fal-key' }) });
    assert.equal(update.status, 200); assert.doesNotMatch(await update.text(), /replacement-fal-key/);
    assert.equal(await gateway.connections.credential('fal'), 'replacement-fal-key');
    assert.equal((await gateway.status()).providers.find(provider => provider.id === 'fal')!.verification, 'unverified');
    await callTool('openmotion_configure_provider', { provider: 'openai', apiKey: 'replacement-openai-key' }, store);
    assert.equal(await gateway.connections.credential('openai'), 'replacement-openai-key');
    const cleared = await request('/motion-api/models/providers/fal', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey: null }) });
    assert.equal(cleared.status, 200);
    assert.equal((await gateway.status()).providers.find(provider => provider.id === 'fal')!.credentialSource, 'environment');
    assert.equal(await gateway.connections.credential('fal'), 'environment-fal-key');
    const customUpdate = await request(`/motion-api/models/providers/${custom}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label: 'Renamed endpoint' }) });
    assert.equal(customUpdate.status, 200);
    assert.equal((await gateway.connections.list()).find(provider => provider.id === custom)?.label, 'Renamed endpoint');
    await gateway.connections.setDefault('image', model.id);
    await gateway.connections.setDefault('text', custom + ':language');
    const restarted = new ModelGateway(store, { detect: async () => [] });
    assert.equal((await restarted.status()).routes.image, model.id);
    assert.deepEqual(await restarted.connections.defaults(), { image: model.id, text: custom + ':language' });
    assert.equal((await restarted.config()).customModels[0].id, 'fal:saved-model');
    assert.equal(await restarted.connections.credential('opendesign'), 'legacy-cloud-key');
    assert.equal(await restarted.connections.credential(custom), 'legacy-custom-key');
    assert.equal((await stat(path.join(root, 'secrets.json'))).mode & 0o777, 0o600);
    assert.equal((await stat(path.join(root, 'connection-secrets.json'))).mode & 0o777, 0o600);
    await assert.rejects(restarted.connections.configure('codex', { apiKey: 'must-not-save' }), /own local login/);
    await assert.rejects(restarted.connections.configure('account', { apiKey: 'must-not-save' }), /account sign-in/);
    await assert.rejects(restarted.connections.configure('fal', { baseUrl: 'https://other.example' }), /built-in API origin/);
    await restarted.close();
  } finally {
    if (previous === undefined) delete process.env.FAL_KEY; else process.env.FAL_KEY = previous;
    await gateway.close();
  }
}));

test('a queued legacy media job uses its existing credential and adapter after restart', () => fixture(async store => {
  const root = path.join(store.directory, 'model-gateway'), id = randomUUID();
  await mkdir(path.join(root, 'jobs'), { recursive: true });
  await writeFile(path.join(root, 'config.json'), JSON.stringify({ version: 1, providers: { fal: { enabled: true } }, routes: {}, customModels: [] }));
  await writeFile(path.join(root, 'secrets.json'), JSON.stringify({ fal: 'queued-legacy-key' }));
  await writeFile(path.join(root, 'jobs', id + '.json'), JSON.stringify({ id, projectId: store.projectId, state: 'queued', modality: 'image', prompt: 'saved request',
    model: { id: 'fal:fal-ai/flux/schnell', provider: 'fal', modelId: 'fal-ai/flux/schnell', label: 'FLUX Schnell', modality: 'image', mode: 'text-to-image', source: 'builtin' },
    parameters: {}, requestHash: 'existing-hash', createdAt: 1, updatedAt: 1, phase: 'queued', assets: [] }));
  let submissions = 0;
  const gateway = new ModelGateway(store, { detect: async () => [], pollMs: 1, download: async () => png, fetcher: async (url, init = {}) => {
    assert.equal(new Headers(init.headers).get('Authorization'), 'Key queued-legacy-key');
    if (init.method === 'POST') { submissions++; return Response.json({ request_id: 'existing-task', status_url: 'https://queue.fal.run/task/status', response_url: 'https://queue.fal.run/task/result' }); }
    return Response.json(String(url).endsWith('status') ? { status: 'COMPLETED' } : { images: [{ url: 'https://cdn.example/image.png' }] });
  } });
  try {
    await gateway.tick(); await Promise.all([...gateway.active.values()].map(task => task.done));
    const job = await gateway.getJob(id);
    assert.equal(job.state, 'completed', job.error); assert.equal(submissions, 1);
    assert.deepEqual(await readFile(path.join(store.projectDirectory, job.assets[0].path)), png);
    await gateway.tick(); assert.equal(submissions, 1);
  } finally { await gateway.close(); }
}));

test('provider registry is searchable configuration; custom keys stay private and media routes execute once', () => fixture(async store => {
  const gateway = gatewayFor(store); gateway.options.detect = async () => [];
  let submissions = 0;
  const fetcher: Fetcher = async (url, init = {}) => {
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer synthetic-custom-key');
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'language' }, { id: 'picture', architecture: { output_modalities: ['image'] } }] });
    assert.equal(String(url), 'https://provider.example/prefix/v1/images/generations');
    assert.equal(init.method, 'POST'); assert.deepEqual(JSON.parse(String(init.body)), { model: 'picture', prompt: 'cup' });
    submissions++; return Response.json({ data: [{ b64_json: png.toString('base64') }] });
  };
  gateway.options.fetcher = fetcher; gateway.connections = new ProviderConnections(store, fetcher);
  const id = await gateway.connections.configure(null, { label: 'My provider', protocol: 'openai', baseUrl: 'https://provider.example/prefix/v1/', apiKey: 'synthetic-custom-key' });
  await gateway.connections.sync(id);
  const directory = await providerDirectory(gateway);
  assert(directory.providers.length >= 70); assert.equal(directory.models.find(m => m.id === id + ':picture')?.kind, 'image');
  assert.doesNotMatch(JSON.stringify(directory), /synthetic-custom-key/);
  assert.equal((await stat(path.join(gateway.root, 'connection-secrets.json'))).mode & 0o777, 0o600);
  await setDefaultModel(gateway, 'image', id + ':picture');
  assert.equal((await providerDirectory(gateway)).defaults.image, id + ':picture');
  const guide = await mediaUse(store, { action: 'reference', provider: id }); assert.match(guide.content, /images\/generations/);
  const args = { action: 'generate', provider: id, model: 'picture', projectId: store.projectId, modality: 'image', prompt: 'cup', requestId: 'only-once' };
  const first = await mediaUse(store, args); const completed = await finish(store, first.job.id);
  assert.equal(completed.state, 'completed', completed.error); assert.equal(submissions, 1);
  assert.deepEqual(await readFile(path.join(store.projectDirectory, completed.assets[0].path)), png);
  assert.equal((await mediaUse(store, args)).job.id, first.job.id);
  await assert.rejects(gateway.connections.configure(id, { baseUrl: 'https://different.example/v1' }), /API key again/);
  const queued = await gateway.submit({ model: id + ':picture', modality: 'image', prompt: 'pending' });
  await gateway.connections.configure(id, { apiKey: 'replacement-key' });
  assert.match((await finish(store, queued.id)).error!, /configuration changed/); assert.equal(submissions, 1);
  await gateway.connections.updateModel(id + ':picture', false);
  await assert.rejects(setDefaultModel(gateway, 'image', id + ':picture'), /enabled model/);
  await gateway.connections.remove(id);
  assert(!(await gateway.connections.list()).some(provider => provider.id === id));
  assert(!JSON.parse(await readFile(path.join(gateway.root, 'connection-secrets.json'), 'utf8'))[id]);
  await gateway.close();
}));

for (const protocol of ['anthropic', 'google']) test(`${protocol} catalogue uses correct auth/pagination and keeps manual models`, () => fixture(async store => {
  let page = 0;
  const connections = new ProviderConnections(store, async (url, init) => {
    page++; const headers = new Headers(init?.headers);
    assert.equal(headers.get(protocol === 'google' ? 'x-goog-api-key' : 'x-api-key'), 'synthetic-key'); assert.equal(headers.get('Authorization'), null);
    if (page === 2) assert.match(String(url), protocol === 'google' ? /pageToken=next/ : /after_id=next/);
    return Response.json(protocol === 'google' ? { models: [{ name: 'models/model-' + page, displayName: 'Model ' + page }], ...(page === 1 ? { nextPageToken: 'next' } : {}) }
      : { data: [{ id: 'model-' + page }], has_more: page === 1, last_id: 'next' });
  });
  const id = await connections.configure(null, { label: 'API', protocol, baseUrl: 'https://models.example/v1', apiKey: 'synthetic-key' });
  await connections.saveModel(id, { modelId: 'manual', label: 'Manual', kind: 'text' });
  await connections.sync(id); assert.equal(page, 2); assert.equal((await connections.models()).length, 3);
}));

test('unsafe custom endpoints and failed catalogue sync cannot leak keys or erase configured models', () => fixture(async store => {
  for (const url of ['http://public.example/v1', 'https://127.0.0.1/v1', 'https://10.0.0.1/v1', 'https://user:secret@public.example/v1', 'https://public.example/v1?key=secret']) assert.throws(() => connectionBaseUrl(url));
  const connections = new ProviderConnections(store, async () => Response.json({ error: 'synthetic-secret' }, { status: 401 }));
  const id = await connections.configure(null, { label: 'API', protocol: 'openai', baseUrl: 'https://models.example/v1', apiKey: 'synthetic-secret' });
  await connections.saveModel(id, { modelId: 'manual', label: 'Manual', kind: 'image' });
  await assert.rejects(connections.sync(id), error => { assert.doesNotMatch(String(error), /synthetic-secret/); return true; });
  assert.equal((await connections.models()).length, 1);
}));

test('account device authorization, billing, remote models and all media outputs use the same isolated session', t => fixture(async store => {
  await chmod(binary, 0o755);
  const gateway = gatewayFor(store); gateway.options.detect = async () => [];
  const media = mediaTransport(store.directory);
  const account = gateway.account = new OpenDesignAccount(store.directory, { binary, pollMs: 1, fetcher: media.fetcher, download: media.download });
  t.after(() => gateway.close());
  assert.equal((await account.summary()).state, 'signed-out');
  await signIn(account, productionApi);
  const summary = await account.summary(true);
  assert.equal(summary.plan, 'pro'); assert.equal(summary.balance, '12.50'); assert.doesNotMatch(JSON.stringify(summary), /synthetic-private/);
  assert.equal(summary.errorCode, undefined); assert.equal(summary.attempt?.receipt, 'accepted'); assert.equal(summary.attempt?.exitCode, 0);
  assert.deepEqual(summary.attempt?.stages, ['attempt_started:started', 'device_auth_create_result:success', 'activation_ready:success', 'browser_open_result:success',
    'device_authorization_result:success', 'token_exchange_result:success', 'credential_persist_result:success']);
  assert.equal((await stat(path.join(account.home, 'config.json'))).mode & 0o777, 0o600);
  const directory = await providerDirectory(gateway);
  assert(directory.providers.find(p => p.id === 'account')?.available); assert.equal(directory.models.find(m => m.modelId === 'disabled-one')?.enabled, false);
  assert.equal(directory.models.find(m => m.modelId === 'fixture-audio')?.kind, 'audio'); assert.equal(directory.models.find(m => m.modelId === 'fixture-music')?.mode, 'text-to-audio');
  for (const kind of ['image', 'video', 'audio'] as const) {
    const args = { action: 'generate', provider: 'account', model: `fixture-${kind}`, projectId: store.projectId, modality: kind, prompt: 'hello', parameters: kind === 'audio' ? { voice: 'test-voice' } : {}, requestId: 'account-' + kind };
    const queued = await mediaUse(store, args); const completed = await finish(store, queued.job.id);
    assert.equal(completed.state, 'completed', completed.error); assert.match(completed.remoteId!, /fixture-task-/);
    assert.equal((await mediaUse(store, args)).job.id, queued.job.id);
    const recorded = media.submissions.at(-1)!;
    assert.deepEqual(recorded.headers, { sourceProduct: 'openmotion', jobId: queued.job.id, idempotencyKey: queued.job.id });
  }
  assert.equal(media.submissions.length, 3);
  await assert.rejects(access(path.join(account.home, 'submissions.json')), 'account media must bypass the CLI connector');
  await writeFile(path.join(account.home, 'fixture-mode'), 'billing-failure');
  assert.equal((await account.summary(true)).billingUnavailable, true);
  const queued = await gateway.submit({ model: 'account:fixture-image', modality: 'image', prompt: 'pending' });
  await account.logout(); assert.equal((await account.summary()).state, 'signed-out');
  assert.equal((await account.models()).length, 0);
  assert.equal((await finish(store, queued.id)).state, 'failed');
  assert.equal(media.submissions.length, 3);
  await gateway.close();
}));

test('account music, default-voice speech and one-image editing submit directly via the OpenDesign media HTTP API', t => fixture(async store => {
  await chmod(binary, 0o755);
  const gateway = gatewayFor(store); gateway.options.detect = async () => [];
  const media = mediaTransport(store.directory);
  const account = gateway.account = new OpenDesignAccount(store.directory, { binary, pollMs: 1, fetcher: media.fetcher, download: media.download });
  t.after(() => gateway.close());
  await signIn(account, productionApi); await account.models(true);
  const models = (await providerDirectory(gateway)).models;
  const api = new Phase1Service(store, pluginRoot, { origin: () => 'http://localhost:4173', nativeUrl: () => undefined,
    openProject: async () => {}, mutation: async task => task(), cancel: async () => {} });
  assert.equal(models.find(m => m.modelId === 'fixture-image')?.supportsImageReference, true);
  assert.equal(models.find(m => m.modelId === 'fixture-image-basic')?.supportsImageReference, undefined);

  const music = { action: 'generate', provider: 'account', model: 'fixture-music', projectId: store.projectId, modality: 'audio', mode: 'text-to-audio', prompt: 'calm piano', parameters: { duration: 12 }, requestId: 'account-music' };
  const queuedMusic = await mediaUse(store, music);
  assert.equal((await finish(store, queuedMusic.job.id)).state, 'completed');
  assert.equal(media.submissions.at(-1)?.endpoint, '/audio/music');
  assert.deepEqual(media.submissions.at(-1)?.body, { model: 'fixture-music', parameters: { music_length_ms: 12000, prompt: 'calm piano' } });
  await assert.rejects(mediaUse(store, { ...music, parameters: { duration: 1.5 }, requestId: 'account-music-fraction' }), /Invalid Duration/);
  // A speech-only parameter is rejected pre-queue with OPTIONS_INVALID, before creating a job or any HTTP submission.
  await assert.rejects(mediaUse(store, { ...music, parameters: { voice: 'narrator' }, requestId: 'account-music-voice' }), /Unsupported account model parameter/);
  // A caller mode cannot switch an account model to another operation.
  await assert.rejects(mediaUse(store, { ...music, mode: 'text-to-speech', parameters: { voice: 'narrator' }, requestId: 'account-music-as-speech' }), /does not match the selected account model/);
  assert.equal(media.submissions.length, 1);

  await writeFile(path.join(store.projectDirectoryFor(store.projectId), 'cup.png'), png);
  const editInputProject = { action: 'generate', provider: 'account', model: 'fixture-image', projectId: store.projectId, modality: 'image', prompt: 'make it blue', referenceAsset: 'cup.png', requestId: 'account-project-edit' };
  await assert.rejects(api.call('openmotion_media_use', { ...editInputProject, model: 'fixture-image-basic' }), /does not support reference image editing/);
  await assert.rejects(api.call('openmotion_media_use', { ...editInputProject, referenceAsset: '../cup.png' }));
  const { job: edit } = await api.call('openmotion_media_use', editInputProject);
  await writeFile(path.join(store.projectDirectoryFor(store.projectId), 'cup.png'), 'changed after queueing');
  assert.deepEqual(await readFile(path.join(gateway.root, 'work', edit.id, 'reference.png')), png);
  assert.equal((await api.call('openmotion_media_use', editInputProject)).job.id, edit.id);
  const edited = await finish(store, edit.id);
  assert.equal(edited.state, 'completed', edited.error); assert.equal(edited.reference?.path, 'cup.png');
  const call = media.submissions.at(-1)!;
  assert.equal(call.endpoint, '/images/edits');
  assert.deepEqual(call.body, { model: 'fixture-image', prompt: 'make it blue', images: ['upload-1'] });
  assert.deepEqual(media.uploads[0].bytes, png);
  assert.equal(media.submissions.length, 2);

  // The public asset tool edits a pinned library version through the same HTTP endpoint.
  const source = path.join(store.directory, 'cup-source.png'); await writeFile(source, png);
  const cup = await new AssetLibrary(store).importFile(source, { requestId: 'account-cup', name: 'Cup' });
  const reference = { assetId: cup.id, versionId: cup.currentVersionId };
  const editInput = { action: 'generate', requestId: 'account-library-edit', model: 'account:fixture-image', modality: 'image', mode: 'text-to-image', prompt: 'make it blue', assetId: cup.id, parentVersionId: cup.currentVersionId, references: [reference] };
  const queued = await api.call('openmotion_assets_use', editInput);
  assert.equal((await api.call('openmotion_assets', editInput)).job.id, queued.job.id, 'Compatibility replay must not submit another account edit');
  await finish(store, queued.job.id);
  const status = await api.call('openmotion_assets_use', { action: 'status', jobId: queued.job.id });
  assert.equal(status.job.state, 'completed', status.job.error);
  const versions = (await new AssetLibrary(store).get(cup.id)).versions;
  assert.equal(versions.length, 2); assert.deepEqual(versions[1].references, [reference]);
  const libraryCall = media.submissions.at(-1)!;
  assert.equal(libraryCall.endpoint, '/images/edits');
  assert.deepEqual(libraryCall.body, { model: 'fixture-image', prompt: 'make it blue', images: ['upload-2'] });
  assert.equal(media.submissions.length, 3, 'The replay submits no additional paid operation');

  // A checked account speech model falls back to its first voice when the caller names none.
  const speech = await mediaUse(store, { ...music, model: 'elevenlabs-v3', mode: 'text-to-speech', prompt: 'Welcome', parameters: {}, requestId: 'account-default-voice' });
  assert.equal((await finish(store, speech.job.id)).state, 'completed');
  assert.equal(media.submissions.at(-1)?.endpoint, '/audio/speech');
  assert.deepEqual(media.submissions.at(-1)?.body, { model: 'elevenlabs-v3', voice: '21m00Tcm4TlvDq8ikWAM', parameters: { text: 'Welcome' } });
  await assert.rejects(access(path.join(account.home, 'submissions.json')), 'account media must never invoke CLI media commands');
}));

test('signed-in accounts expose built-in audio fallbacks when omitted by the remote catalogue without overriding live entries', t => fixture(async store => {
  await chmod(binary, 0o755);
  const gateway = gatewayFor(store); gateway.options.detect = async () => [];
  const media = mediaTransport(store.directory);
  const account = gateway.account = new OpenDesignAccount(store.directory, { binary, pollMs: 1, fetcher: media.fetcher, download: media.download });
  t.after(() => gateway.close());
  assert.deepEqual(await account.models(), []);
  assert.deepEqual((await gateway.listModels({ provider: 'account', modality: 'audio' })).models, []);

  await signIn(account, productionApi); await account.models(true);
  const directory = await providerDirectory(gateway);
  // Fixture returns elevenlabs-v3 live, while omitting byteplus-tts-2 and elevenlabs-music-v2.
  assert.equal(directory.models.find(m => m.id === 'account:elevenlabs-v3')?.source, 'live');
  assert.equal(directory.models.find(m => m.id === 'account:byteplus-tts-2')?.source, 'builtin');
  assert.equal(directory.models.find(m => m.id === 'account:byteplus-tts-2')?.mode, 'text-to-speech');
  assert.equal(directory.models.find(m => m.id === 'account:elevenlabs-music-v2')?.source, 'builtin');
  assert.equal(directory.models.find(m => m.id === 'account:elevenlabs-music-v2')?.mode, 'text-to-audio');

  const listed = (await gateway.listModels({ provider: 'account', modality: 'audio' })).models;
  const musicModel = listed.find(m => m.id === 'account:elevenlabs-music-v2');
  const byteplusModel = listed.find(m => m.id === 'account:byteplus-tts-2');
  assert.equal(musicModel?.generationOptions?.fields[0]?.key, 'duration');
  assert.equal(byteplusModel?.generationOptions?.fields[0]?.default, 'zh_female_vv_uranus_bigtts');

  const queuedMusic = await mediaUse(store, { action: 'generate', provider: 'account', model: 'elevenlabs-music-v2', projectId: store.projectId, modality: 'audio', mode: 'text-to-audio', prompt: 'soft piano', parameters: { duration: 15 }, requestId: 'account-builtin-music' });
  assert.equal((await finish(store, queuedMusic.job.id)).state, 'completed');
  assert.equal(media.submissions.at(-1)?.endpoint, '/audio/music');
  assert.deepEqual(media.submissions.at(-1)?.body, { model: 'elevenlabs-music-v2', parameters: { music_length_ms: 15000, prompt: 'soft piano' } });

  // A live catalogue entry with enabled=false must suppress the built-in fallback.
  const disabled = new OpenDesignAccount(store.directory, {
    fetcher: (async (input: any) => {
      assert.equal(String(input), `${productionApi}/api/v1/media/models?include_audio=true`);
      return Response.json({ models: [{ model: 'elevenlabs-music-v2', kind: 'audio_music', enabled: false }] });
    }) as Fetcher,
    run: async args => {
      assert.deepEqual(args, ['model', 'list', '--all', '--format', 'json']);
      return JSON.stringify({ source: 'remote', data: [] });
    },
  });
  t.after(() => disabled.close());
  const refreshed = await disabled.models(true);
  assert.equal(refreshed.find(m => m.id === 'account:elevenlabs-music-v2')?.enabled, false);
  assert.equal(refreshed.find(m => m.id === 'account:elevenlabs-music-v2')?.source, 'live');
  assert.equal((await disabled.mediaModels()).some(m => m.id === 'account:elevenlabs-music-v2'), false);
  assert.equal((await disabled.mediaModels()).some(m => m.id === 'account:byteplus-tts-2'), true);

  await account.logout();
  assert.deepEqual(await account.models(), []);
}));

test('account media failures report the service reason without leaking private upstream details', t => fixture(async store => {
  await chmod(binary, 0o755);
  const gateway = gatewayFor(store); gateway.options.detect = async () => [];
  const media = mediaTransport(store.directory);
  const account = gateway.account = new OpenDesignAccount(store.directory, { binary, pollMs: 1, fetcher: media.fetcher, download: media.download });
  t.after(() => gateway.close());
  await signIn(account, productionApi); await account.models(true);
  const cases: [string, RegExp][] = [
    ['media-invalid', /^OpenDesign rejected this request for the selected model\./],
    ['media-plan', /^Your OpenDesign plan does not include this model\./],
    ['media-401', /^Your OpenDesign sign-in is no longer accepted\. Sign out/],
    ['media-unknown-code', /^OpenDesign could not complete this request\. Try again later/],
    ['media-empty-code', /^OpenDesign could not complete this request\. Try again later/],
    // The task was accepted; a failed download must not suggest choosing another model and paying again.
    ['media-get-502', /^OpenDesign accepted this task, but its result could not be read\./],
    // A rejected sign-in while reading the task keeps the sign-out hint; the account still reports signed-in.
    ['media-get-401', /^OpenDesign accepted this task, but your sign-in was rejected while reading its result\. Sign out, then sign in again/],
  ];
  for (const [scenario, expected] of cases) {
    await writeFile(path.join(account.home, 'fixture-mode'), scenario);
    const failed = await finish(store, (await gateway.submit({ model: 'account:fixture-video', modality: 'video', prompt: scenario })).id);
    assert.equal(failed.state, 'failed', scenario); assert.match(failed.error!, expected, scenario);
    assert.doesNotMatch(failed.error!, /private|fixture-user-id|HTTP/, scenario);
  }
  // Generic API errors keep their status and code; a bodiless media response keeps only its status.
  const generic = new AccountRequestError('Error: fetch billing summary: API request failed with status 401: invalid_api_key');
  assert.deepEqual([generic.status, generic.code], [401, 'invalid_api_key']); assert.match(generic.message, /Sign out, then sign in again/);
  const bodiless = new AccountRequestError('Error: media API request failed (, HTTP 504)');
  assert.deepEqual([bodiless.status, bodiless.code], [504, undefined]);
  assert.equal(new AccountRequestError('spawn failed').status, undefined);
}));

test('source installations use the connector locked with their dependencies instead of installing one at runtime', async t => {
  const packaged = createRequire(import.meta.url)('@powerformer/vela-cli').resolveVelaCliBin() as string | null;
  if (!packaged) return t.skip('The connector has no binary for this platform');
  await fixture(async store => {
    const explicit = process.env.APP_ACCOUNT_CLI; delete process.env.APP_ACCOUNT_CLI;
    t.after(() => { if (explicit !== undefined) process.env.APP_ACCOUNT_CLI = explicit; });
    const account = new OpenDesignAccount(store.directory); t.after(() => account.close());
    // Preparation may install; it must pick the checkout's binary before `vela` on PATH or the private installation.
    assert.equal(await account['prepare'](), packaged);
    account['runtime'] = path.join(store.directory, 'removed-vela');
    assert.equal(await account['prepare'](), packaged);
    await assert.rejects(stat(path.join(store.directory, 'account', 'runtime')), { code: 'ENOENT' });
  });
});

test('the connector installer finds npm beside Homebrew and other Node layouts, then on PATH', { skip: process.platform === 'win32' }, async t => {
  // A Homebrew Node reports its resolved Cellar binary; npm lives under libexec there, not under lib.
  assert.deepEqual(npmCliCandidates('/opt/homebrew/Cellar/node/24.1.0/bin/node', 'darwin', {}), [
    '/opt/homebrew/Cellar/node/24.1.0/lib/node_modules/npm/bin/npm-cli.js', '/opt/homebrew/Cellar/node/24.1.0/libexec/lib/node_modules/npm/bin/npm-cli.js']);
  // npm's own entry is preferred when npm launched this process; another package manager's entry is ignored.
  assert.equal(npmCliCandidates('/usr/local/bin/node', 'darwin', { npm_execpath: '/x/npm/bin/npm-cli.js' })[0], '/x/npm/bin/npm-cli.js');
  assert.equal(npmCliCandidates('/usr/local/bin/node', 'darwin', { npm_execpath: '/x/pnpm/bin/pnpm.cjs' })[0], '/usr/local/lib/node_modules/npm/bin/npm-cli.js');
  assert.deepEqual(npmCliCandidates('C:\\Program Files\\nodejs\\node.exe', 'win32', {}), ['C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js']);
  await fixture(async store => {
    const cellar = path.join(store.directory, 'Cellar/node/24.1.0'), cli = path.join(cellar, 'libexec/lib/node_modules/npm/bin/npm-cli.js');
    await mkdir(path.dirname(cli), { recursive: true }); await writeFile(cli, '');
    assert.equal(await findNpmCli(path.join(cellar, 'bin/node'), 'darwin', { PATH: '' }), cli);
    // Without npm beside Node, the `npm` link on PATH is followed to its entry.
    const bin = path.join(store.directory, 'path-bin'); await mkdir(bin); await symlink(cli, path.join(bin, 'npm'));
    assert.equal(await findNpmCli(path.join(store.directory, 'standalone/bin/node'), 'darwin', { PATH: '/missing:' + bin }), await realpath(cli));
    assert.equal(await findNpmCli(path.join(store.directory, 'standalone/bin/node'), 'darwin', { PATH: '/missing' }), undefined);
  });
});

test('the manual connector command quotes the private directory for the shell, and its failure telemetry is valid', t => fixture(async store => {
  assert.equal(manualInstallCommand("/Users/o'neil/$HOME/runtime", 'darwin'), `npm install --prefix '/Users/o'\\''neil/$HOME/runtime' --ignore-scripts @powerformer/vela-cli@0.1.13`);
  assert.equal(manualInstallCommand('C:\\Users\\me\\runtime', 'win32'), 'npm install --prefix "C:\\Users\\me\\runtime" --ignore-scripts @powerformer/vela-cli@0.1.13');
  const records: SignInRecord[] = [];
  const account = new OpenDesignAccount(store.directory, { binary: path.join(store.directory, 'missing-connector'), log: () => {}, track: record => records.push(record) });
  t.after(() => account.close());
  await account.login(); await until(async () => (await account.summary()).state !== 'authorizing');
  assert.equal(records.length, 1); assert.equal(records[0].error_code, 'connector_unavailable'); assert.equal(records[0].connector_problem, 'start_failed');
  assert.equal(records[0].connector_cause, 'ENOENT');
  assert(validProperties(omEvents, 'account_sign_in_result', records[0]), JSON.stringify(records[0]));
  assert.doesNotMatch(JSON.stringify(records[0]), /missing-connector/);
}));

test('the connector installation reports why it failed and reuses a working installation', { skip: process.platform === 'win32' }, async t => {
  await fixture(async store => {
    // A stand-in npm: installs a connector whose binary prints the requested version, or fails like an unreachable registry.
    const npm = path.join(store.directory, 'fake-npm.mjs');
    await writeFile(npm, `import { mkdirSync, writeFileSync, chmodSync, appendFileSync } from 'node:fs'; import path from 'node:path';
const prefix = process.argv[process.argv.indexOf('--prefix') + 1], mode = process.env.FAKE_NPM;
appendFileSync(path.join(path.dirname(prefix), 'npm-calls'), 'x');
if (mode === 'offline') { console.error('npm error code ECONNREFUSED'); process.exit(1); }
const pkg = path.join(prefix, 'node_modules/@powerformer/vela-cli'); mkdirSync(pkg, { recursive: true });
writeFileSync(path.join(prefix, 'package.json'), '{}');
writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: '@powerformer/vela-cli', main: 'index.js' }));
writeFileSync(path.join(pkg, 'vela'), '#!/bin/sh\\necho ' + (mode === 'wrong' ? '0.0.9' : '0.1.13') + '\\n'); chmodSync(path.join(pkg, 'vela'), 0o755);
writeFileSync(path.join(pkg, 'index.js'), 'exports.resolveVelaCliBin = () => __dirname + "/vela";');`);
    const install = async (name: string, mode: string, findNpm: () => Promise<string | undefined> = async () => npm) => {
      process.env.FAKE_NPM = mode;
      try { return await installConnector(path.join(store.directory, name, 'runtime'), { findNpm }); } finally { delete process.env.FAKE_NPM; }
    };
    const problem = (name: string, mode: string, findNpm?: () => Promise<string | undefined>) => install(name, mode, findNpm).then(() => assert.fail('installed'), (error: ConnectorUnavailable) => {
      assert.ok(error instanceof ConnectorUnavailable); return [error.problem, error.detail];
    });
    assert.deepEqual(await problem('none', 'ok', async () => undefined), ['npm_missing', `npm was not found next to ${process.execPath} or on PATH`]);
    const [offline, detail] = await problem('offline', 'offline'); assert.equal(offline, 'install_failed'); assert.match(detail, /ECONNREFUSED/);
    assert.equal((await problem('wrong', 'wrong'))[0], 'start_failed');
    const binary = await install('ok', 'ok'); assert.match(binary, /vela$/);
    // A data directory that cannot be written is an installation failure, not a connector that fails to start.
    await writeFile(path.join(store.directory, 'blocked'), '');
    assert.equal((await installConnector(path.join(store.directory, 'blocked', 'runtime'), { findNpm: async () => npm }).catch((error: ConnectorUnavailable) => error.problem)), 'install_failed');
    // An existing working installation is reused without running npm again.
    assert.equal(await install('ok', 'offline'), binary);
    assert.equal(await readFile(path.join(store.directory, 'ok', 'npm-calls'), 'utf8'), 'x');
  });
});

test('the connector installer falls back to npmmirror on primary registry failure and respects custom registries', { skip: process.platform === 'win32' }, async () => {
  await fixture(async store => {
    const npm = path.join(store.directory, 'fake-npm-registry.mjs');
    await writeFile(npm, `import { mkdirSync, writeFileSync, chmodSync, appendFileSync } from 'node:fs'; import path from 'node:path';
const prefix = process.argv[process.argv.indexOf('--prefix') + 1];
const registryIdx = process.argv.indexOf('--registry');
const cliRegistry = registryIdx >= 0 ? process.argv[registryIdx + 1] : '';
const envRegistry = process.env.npm_config_registry || '';
appendFileSync(path.join(path.dirname(prefix), 'registries.log'), JSON.stringify({ cliRegistry, envRegistry, fetchRetries: process.env.npm_config_fetch_retries || '' }) + '\\n');
if (envRegistry !== 'https://registry.npmmirror.com') {
  console.error('npm error code ETIMEDOUT');
  process.exit(1);
}
const pkg = path.join(prefix, 'node_modules/@powerformer/vela-cli'); mkdirSync(pkg, { recursive: true });
writeFileSync(path.join(prefix, 'package.json'), '{}');
writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: '@powerformer/vela-cli', main: 'index.js' }));
writeFileSync(path.join(pkg, 'vela'), '#!/bin/sh\\necho 0.1.13\\n'); chmodSync(path.join(pkg, 'vela'), 0o755);
writeFileSync(path.join(pkg, 'index.js'), 'exports.resolveVelaCliBin = () => __dirname + "/vela";');`);

    // Primary attempt fails with ETIMEDOUT; fallback automatically switches to registry.npmmirror.com and succeeds.
    const cleanEnv = { ...process.env };
    delete cleanEnv.npm_config_registry;
    delete cleanEnv.NPM_CONFIG_REGISTRY;
    delete cleanEnv.npm_config_fetch_retries;
    const fallbackBinary = await installConnector(path.join(store.directory, 'fallback', 'runtime'), {
      findNpm: async () => npm,
      env: cleanEnv,
    });
    assert.match(fallbackBinary, /vela$/);
    const fallbackLog = (await readFile(path.join(store.directory, 'fallback', 'registries.log'), 'utf8'))
      .trim().split('\n').map(line => JSON.parse(line));
    assert.equal(fallbackLog.length, 2);
    assert.equal(fallbackLog[0].envRegistry, '');
    assert.equal(fallbackLog[0].cliRegistry, '');
    assert.equal(fallbackLog[0].fetchRetries, '0');
    assert.equal(fallbackLog[1].envRegistry, 'https://registry.npmmirror.com');
    assert.equal(fallbackLog[1].cliRegistry, 'https://registry.npmmirror.com');

    // Explicit non-default custom registry is respected without redirecting to public npmmirror.
    const customErr = await installConnector(path.join(store.directory, 'custom', 'runtime'), {
      findNpm: async () => npm,
      env: { ...cleanEnv, npm_config_registry: 'https://npm.corp.example' },
    }).then(() => assert.fail('expected custom registry failure'), error => error as ConnectorUnavailable);
    assert.ok(customErr instanceof ConnectorUnavailable);
    assert.equal(customErr.problem, 'install_failed');
    const customLog = (await readFile(path.join(store.directory, 'custom', 'registries.log'), 'utf8'))
      .trim().split('\n').map(line => JSON.parse(line));
    assert.equal(customLog.length, 1);
    assert.equal(customLog[0].envRegistry, 'https://npm.corp.example');

    // Aborted signal stops immediately without running npm at all.
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      installConnector(path.join(store.directory, 'aborted', 'runtime'), {
        findNpm: async () => npm,
        env: cleanEnv,
        signal: controller.signal,
      }),
      error => error instanceof ConnectorUnavailable && error.problem === 'install_failed',
    );
    await assert.rejects(readFile(path.join(store.directory, 'aborted', 'registries.log'), 'utf8'), { code: 'ENOENT' });
  });
});

test('the connector installer keeps npm ci lockfile integrity on mirror fallback, preserves primary failure classification, and skips mirror on local errors', { skip: process.platform === 'win32' }, async () => {
  await fixture(async store => {
    const npm = path.join(store.directory, 'fake-npm-modes.mjs');
    await writeFile(npm, `import { mkdirSync, writeFileSync, chmodSync, appendFileSync } from 'node:fs'; import path from 'node:path';
const args = process.argv.slice(2);
const prefix = args[args.indexOf('--prefix') + 1];
const subcommand = args[0];
const registryIdx = args.indexOf('--registry');
const cliRegistry = registryIdx >= 0 ? args[registryIdx + 1] : '';
const mode = process.env.FAKE_NPM_MODE || '';
appendFileSync(path.join(path.dirname(prefix), 'attempts.log'), JSON.stringify({ subcommand, args, cliRegistry, envRegistry: process.env.npm_config_registry || '' }) + '\\n');
if (mode === 'locked-fallback') {
  if (cliRegistry !== 'https://registry.npmmirror.com') {
    console.error('npm error code ETIMEDOUT');
    process.exit(1);
  }
  const pkg = path.join(prefix, 'node_modules/@powerformer/vela-cli'); mkdirSync(pkg, { recursive: true });
  writeFileSync(path.join(prefix, 'package.json'), '{}');
  writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: '@powerformer/vela-cli', main: 'index.js' }));
  writeFileSync(path.join(pkg, 'vela'), '#!/bin/sh\\necho 0.1.13\\n'); chmodSync(path.join(pkg, 'vela'), 0o755);
  writeFileSync(path.join(pkg, 'index.js'), 'exports.resolveVelaCliBin = () => __dirname + "/vela";');
  process.exit(0);
}
if (mode === 'timeout-then-refused') {
  if (!cliRegistry) {
    setInterval(() => {}, 1000);
  } else {
    console.error('npm error code ECONNREFUSED');
    process.exit(1);
  }
} else if (mode === 'etimedout-then-refused') {
  console.error(cliRegistry ? 'npm error code ECONNREFUSED' : 'npm error code ETIMEDOUT');
  process.exit(1);
} else if (mode === 'eacces' || mode === 'eusage' || mode === 'eintegrity') {
  console.error('npm error code ' + mode.toUpperCase());
  process.exit(1);
} else {
  process.exit(1);
}`);

    const cleanEnv = { ...process.env };
    delete cleanEnv.npm_config_registry;
    delete cleanEnv.NPM_CONFIG_REGISTRY;
    delete cleanEnv.npm_config_fetch_retries;

    const writeManagedLockfile = async (runtimeDir: string) => {
      await mkdir(runtimeDir, { recursive: true });
      await writeFile(path.join(runtimeDir, 'package.json'), JSON.stringify({ dependencies: { [connectorPackage]: connectorVersion } }));
      await writeFile(path.join(runtimeDir, 'package-lock.json'), JSON.stringify({
        lockfileVersion: 3,
        packages: { '': { dependencies: { [connectorPackage]: connectorVersion } } },
      }));
    };

    // 1. Locked runtime keeps `npm ci` (never `--no-package-lock`) when falling back to npmmirror.
    const lockedRuntime = path.join(store.directory, 'locked-fallback', 'runtime');
    await writeManagedLockfile(lockedRuntime);
    const lockedBinary = await installConnector(lockedRuntime, {
      findNpm: async () => npm,
      env: { ...cleanEnv, FAKE_NPM_MODE: 'locked-fallback' },
    });
    assert.match(lockedBinary, /vela$/);
    const lockedAttempts = (await readFile(path.join(store.directory, 'locked-fallback', 'attempts.log'), 'utf8'))
      .trim().split('\n').map(line => JSON.parse(line));
    assert.equal(lockedAttempts.length, 2);
    assert.equal(lockedAttempts[0].subcommand, 'ci');
    assert.equal(lockedAttempts[0].cliRegistry, '');
    assert.ok(!lockedAttempts[0].args.includes('--no-package-lock'));
    assert.equal(lockedAttempts[1].subcommand, 'ci');
    assert.equal(lockedAttempts[1].cliRegistry, 'https://registry.npmmirror.com');
    assert.ok(!lockedAttempts[1].args.includes('--no-package-lock'));

    // 2. Primary attempt timeout classification and advice are preserved even if fallback fails with ECONNREFUSED.
    const timeoutErr = await installConnector(path.join(store.directory, 'timeout-then-refused', 'runtime'), {
      findNpm: async () => npm,
      env: { ...cleanEnv, FAKE_NPM_MODE: 'timeout-then-refused' },
      timeoutMs: 2200,
    }).then(() => assert.fail('expected timeout failure'), error => error as ConnectorUnavailable);
    assert.ok(timeoutErr instanceof ConnectorUnavailable);
    assert.equal(timeoutErr.problem, 'install_timeout');
    assert.equal(timeoutErr.causeCode, 'PROCESS_KILLED');
    assert.equal(timeoutErr.advice, connectorAdvice.installTimeout);
    const timeoutAttempts = (await readFile(path.join(store.directory, 'timeout-then-refused', 'attempts.log'), 'utf8'))
      .trim().split('\n').map(line => JSON.parse(line));
    assert.equal(timeoutAttempts.length, 2);

    // 3. Primary network error cause is preserved instead of overwritten by fallback failure cause.
    const etimedoutErr = await installConnector(path.join(store.directory, 'etimedout-then-refused', 'runtime'), {
      findNpm: async () => npm,
      env: { ...cleanEnv, FAKE_NPM_MODE: 'etimedout-then-refused' },
    }).then(() => assert.fail('expected install failure'), error => error as ConnectorUnavailable);
    assert.ok(etimedoutErr instanceof ConnectorUnavailable);
    assert.equal(etimedoutErr.problem, 'install_failed');
    assert.equal(etimedoutErr.causeCode, 'ETIMEDOUT');
    const etimedoutAttempts = (await readFile(path.join(store.directory, 'etimedout-then-refused', 'attempts.log'), 'utf8'))
      .trim().split('\n').map(line => JSON.parse(line));
    assert.equal(etimedoutAttempts.length, 2);

    // 4. Local permission, lockfile usage, and integrity errors do not retry against the public mirror.
    for (const [mode, expectedCause] of [['eacces', 'EACCES'], ['eusage', 'NONZERO_EXIT'], ['eintegrity', 'EINTEGRITY']] as const) {
      const runtimeDir = path.join(store.directory, `local-${mode}`, 'runtime');
      if (mode !== 'eacces') await writeManagedLockfile(runtimeDir);
      const err = await installConnector(runtimeDir, {
        findNpm: async () => npm,
        env: { ...cleanEnv, FAKE_NPM_MODE: mode },
      }).then(() => assert.fail(`expected ${mode} failure`), error => error as ConnectorUnavailable);
      assert.ok(err instanceof ConnectorUnavailable);
      assert.equal(err.problem, 'install_failed');
      assert.equal(err.causeCode, expectedCause);
      const attempts = (await readFile(path.join(store.directory, `local-${mode}`, 'attempts.log'), 'utf8'))
        .trim().split('\n').map(line => JSON.parse(line));
      assert.equal(attempts.length, 1, `${mode} should not retry against fallback mirror`);
    }
  });
});

test('cancelling account authorization cannot register a provider from a late completion', t => fixture(async store => {
  await chmod(binary, 0o755); const account = new OpenDesignAccount(store.directory, { binary }); t.after(() => account.close());
  await account.login(); await until(async () => Boolean((await account.summary()).authorizationUrl));
  assert.equal((await account.summary()).userCode, 'TEST-123');
  await account.cancel(); await writeFile(path.join(account.home, 'authorize'), 'late'); await delay(50);
  const cancelled = await account.summary();
  assert.equal(cancelled.state, 'signed-out'); assert.equal(cancelled.errorCode, undefined); assert.equal(await account.identity(), undefined); account.close();
}));

test('sign-in failures are classified by the stage reached and logged without account data', t => fixture(async store => {
  await chmod(binary, 0o755);
  const logs: string[] = [];
  const attempt = async (scenario: string, options: { authorize?: boolean; binary?: string; authorizationMs?: number } = {}) => {
    const account = new OpenDesignAccount(store.directory, { binary: options.binary ?? binary, authorizationMs: options.authorizationMs, log: line => logs.push(line) });
    t.after(() => account.close());
    await mkdir(account.home, { recursive: true });
    await writeFile(path.join(account.home, 'fixture-mode'), scenario); await rm(path.join(account.home, 'authorize'), { force: true });
    await account.login();
    if (options.authorize !== false) { await until(async () => Boolean((await account.summary()).authorizationUrl)); await writeFile(path.join(account.home, 'authorize'), 'yes'); }
    await until(async () => (await account.summary()).state !== 'authorizing');
    const summary = await account.summary();
    assert.equal(summary.state, 'signed-out', scenario); assert.equal(await account.identity(), undefined, scenario);
    assert.equal(summary.authorizationUrl, undefined); assert.equal(summary.userCode, undefined);
    return summary;
  };
  const created = await attempt('login-create-failure', { authorize: false });
  assert.equal(created.errorCode, 'setup_failed'); assert.equal(created.error, "Can't connect to OpenDesign right now. Check your network and try again.");
  assert.deepEqual(created.attempt?.stages, ['attempt_started:started', 'device_auth_create_result:failed:network_error']); assert.equal(created.attempt?.exitCode, 1);
  assert.equal(created.attempt?.httpStatus, 503);
  assert.equal((await attempt('login-interrupted', { authorize: false })).errorCode, 'interrupted');
  const missing = await attempt('', { binary: path.join(store.directory, 'missing-connector'), authorize: false });
  assert.equal(missing.errorCode, 'connector_unavailable');
  assert.equal(missing.error, "The OpenDesign sign-in component set by APP_ACCOUNT_CLI couldn't start. Check or clear that path, then select Retry.");
  // An explicit connector path is used as is, so the private-directory command would not help it.
  assert.equal(missing.connectorInstall, undefined);
  const denied = await attempt('login-denied');
  assert.equal(denied.errorCode, undefined); assert.equal(denied.attempt?.stages.at(-1), 'device_authorization_result:failed:oauth_denied');
  assert.equal((await attempt('', { authorize: false, authorizationMs: 300 })).errorCode, 'authorization_expired');
  const incomplete = await attempt('login-incomplete');
  assert.equal(incomplete.errorCode, 'credentials_rejected'); assert.equal(incomplete.attempt?.receipt, 'rejected'); assert.equal(incomplete.attempt?.persisted, true);
  const unconfirmed = await attempt('login-complete-failure');
  assert.equal(unconfirmed.errorCode, 'credentials_rejected'); assert.equal(unconfirmed.attempt?.receipt, 'accepted'); assert.equal(unconfirmed.attempt?.exitCode, 1);
  assert.equal(unconfirmed.attempt?.stages.at(-1), 'credential_persist_result:success');
  const approved = await attempt('login-missing-key-id');
  assert.equal(approved.errorCode, 'credentials_rejected'); assert.equal(approved.attempt?.stages.at(-1), 'device_authorization_result:success');
  // Nothing was accepted or stored, so a transient exchange or local write failure stays retryable.
  const exchange = await attempt('login-exchange-failure');
  assert.equal(exchange.errorCode, 'setup_failed'); assert.equal(exchange.attempt?.stages.at(-1), 'token_exchange_result:failed:network_error');
  assert.equal(exchange.attempt?.persisted, false);
  const persisted = await attempt('login-persist-failure');
  assert.equal(persisted.errorCode, 'setup_failed'); assert.equal(persisted.attempt?.stages.at(-1), 'credential_persist_result:failed:credential_persist_error');
  assert.equal(persisted.attempt?.persisted, false);
  assert.equal(logs.length, 9);
  // The local log keeps why the connector was unavailable for support.
  assert.match(logs.join('\n'), /"connectorProblem":"start_failed","connectorDetail":"spawn [^"]*missing-connector ENOENT"/);
  assert.doesNotMatch(logs.join('\n'), /synthetic-private|TEST-123|open-design\.ai|fixture@example|Fixture user|fixture-user-id|private upstream/);
}));

test('a transient authorization creation failure recovers with one login result', t => fixture(async store => {
  await chmod(binary, 0o755);
  const records: SignInRecord[] = [];
  const account = new OpenDesignAccount(store.directory, { binary, track: record => records.push(record) });
  t.after(() => account.close());
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(account.home, 'fixture-mode'), 'login-create-fails-once');
  await account.login();
  await until(async () => Boolean((await account.summary()).authorizationUrl));
  await writeFile(path.join(account.home, 'authorize'), 'yes');
  await until(async () => (await account.summary()).state === 'signed-in');
  assert.deepEqual(records.map(record => record.outcome), ['success']);
  assert.equal(records[0].http_status, undefined);
}));

test('a rejected authorization start runs the connector once', t => fixture(async store => {
  await chmod(binary, 0o755);
  const records: SignInRecord[] = [];
  const account = new OpenDesignAccount(store.directory, { binary, log: () => {}, track: record => records.push(record) });
  t.after(() => account.close());
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(account.home, 'fixture-mode'), 'login-create-401');
  await account.login();
  await until(async () => (await account.summary()).state !== 'authorizing');
  assert.equal(await readFile(path.join(account.home, 'create-count'), 'utf8'), 'x');
  assert.deepEqual(records.map(record => [record.error_code, record.http_status]), [['setup_failed', 401]]);
}));

test('sign-in hides the Windows console window and recovers after two TLS handshake timeouts', t => fixture(async store => {
  await chmod(binary, 0o755);
  const { spawn } = await import('node:child_process');
  const spawnOptions: Array<Parameters<typeof spawn>[2]> = [];
  const records: SignInRecord[] = [];
  const account = new OpenDesignAccount(store.directory, {
    binary,
    createRetryDelayMs: 10,
    track: record => records.push(record),
    spawn: ((command, args, options) => {
      spawnOptions.push(options);
      return spawn(command, args, options);
    }) as typeof spawn,
  });
  t.after(() => account.close());
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(account.home, 'fixture-mode'), 'login-create-fails-twice-timeout');
  await account.login();
  await until(async () => Boolean((await account.summary()).authorizationUrl));
  await writeFile(path.join(account.home, 'authorize'), 'yes');
  await until(async () => (await account.summary()).state === 'signed-in');
  assert.equal(spawnOptions.length, 3);
  for (const options of spawnOptions) assert.equal(options?.windowsHide, true);
  assert.equal(await readFile(path.join(account.home, 'create-count'), 'utf8'), 'xx');
  assert.equal(records[0]?.create_retry_count, 2);
  assert.deepEqual(records.map(record => record.outcome), ['success']);
}));

test('persistent TLS timeout surfaces clear network guidance and rapid failures trip backoff cooldown', t => fixture(async store => {
  await chmod(binary, 0o755);
  const records: SignInRecord[] = [];
  const account = new OpenDesignAccount(store.directory, {
    binary,
    createRetryLimit: 0,
    rapidFailureThresholdMs: 5_000,
    rapidFailureCooldownMs: 200,
    log: () => {},
    track: record => records.push(record),
  });
  t.after(() => account.close());
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(account.home, 'fixture-mode'), 'login-create-timeout');

  await account.login();
  await until(async () => (await account.summary()).state !== 'authorizing');
  const first = await account.summary();
  assert.equal(first.errorCode, 'setup_failed');
  assert.equal(first.error, 'Connection to OpenDesign timed out. Check your network or proxy, then try again.');
  assert.equal(first.attempt?.networkReason, 'timeout');
  assert.equal(records.length, 1);

  // Second immediate rapid failure triggers the cooldown circuit breaker.
  await account.login();
  await until(async () => (await account.summary()).state !== 'authorizing');
  assert.equal(records.length, 2);

  // During cooldown, login does not launch the connector or emit duplicate failure telemetry.
  const blocked = await account.login();
  assert.equal(blocked.state, 'signed-out');
  assert.equal(blocked.error, 'Sign-in failed repeatedly right away. Wait a moment, check your network or security settings, then try again.');
  assert.equal(await readFile(path.join(account.home, 'create-count'), 'utf8'), 'xx');
  assert.equal(records.length, 2);

  // Once the cooldown expires, a fresh sign-in succeeds and clears the backoff state.
  await delay(230);
  await writeFile(path.join(account.home, 'fixture-mode'), '');
  await account.login();
  await until(async () => Boolean((await account.summary()).authorizationUrl));
  await writeFile(path.join(account.home, 'authorize'), 'yes');
  await until(async () => (await account.summary()).state === 'signed-in');
  assert.equal(records.at(-1)?.outcome, 'success');
}));

test('closing the account service during an active sign-in records shutdown cancellation instead of failure', t => fixture(async store => {
  await chmod(binary, 0o755);
  const records: SignInRecord[] = [];
  const account = new OpenDesignAccount(store.directory, { binary, log: () => {}, track: record => records.push(record) });
  t.after(() => account.close());
  await account.login();
  await until(async () => Boolean((await account.summary()).authorizationUrl));
  account.close();
  // Calling close() twice must remain idempotent and never emit a second record.
  account.close();
  await delay(60);
  assert.equal(records.length, 1);
  assert.equal(records[0].outcome, 'cancelled');
  assert.equal(records[0].cancel_source, 'shutdown');
  assert.equal(records[0].error_code, undefined);
  assert.equal(records[0].interruption, undefined);
  assert(validProperties(omEvents, 'account_sign_in_result', records[0]), JSON.stringify(records[0]));
  const summary = await account.summary();
  assert.equal(summary.state, 'signed-out');
  assert.equal(summary.authorizationUrl, undefined);
}));

test('rapid 0s pre-link interrupted (exit 130) failures also trigger backoff cooldown', t => fixture(async store => {
  await chmod(binary, 0o755);
  const records: SignInRecord[] = [];
  const account = new OpenDesignAccount(store.directory, {
    binary,
    createRetryLimit: 0,
    rapidFailureThresholdMs: 5_000,
    rapidFailureCooldownMs: 200,
    log: () => {},
    track: record => records.push(record),
  });
  t.after(() => account.close());
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(account.home, 'fixture-mode'), 'login-interrupted');

  await account.login();
  await until(async () => (await account.summary()).state !== 'authorizing');
  assert.equal((await account.summary()).errorCode, 'interrupted');
  assert.equal(records.length, 1);

  await account.login();
  await until(async () => (await account.summary()).state !== 'authorizing');
  assert.equal(records.length, 2);

  // Third immediate call during cooldown is blocked without spawning another connector or emitting duplicate failure telemetry.
  const blocked = await account.login();
  assert.equal(blocked.state, 'signed-out');
  assert.equal(blocked.error, 'Sign-in failed repeatedly right away. Wait a moment, check your network or security settings, then try again.');
  assert.equal(records.length, 2);
}));

test('an interrupted sign-in is confirmed by the next attempt, or replaced by a new authorization once the service refuses it', t => fixture(async store => {
  await chmod(binary, 0o755);
  const logs: string[] = [], records: SignInRecord[] = [];
  const account = new OpenDesignAccount(store.directory, { binary, log: line => logs.push(line), track: record => records.push(record) }); t.after(() => account.close());
  const config = path.join(account.home, 'config.json');
  const mode = async (scenario: string) => {
    await mkdir(account.home, { recursive: true });
    await writeFile(path.join(account.home, 'fixture-mode'), scenario); await rm(path.join(account.home, 'authorize'), { force: true });
  };
  const interrupt = async () => {
    await mode('login-complete-unavailable');
    await account.login(); await until(async () => Boolean((await account.summary()).authorizationUrl));
    await writeFile(path.join(account.home, 'authorize'), 'yes');
    await until(async () => (await account.summary()).state !== 'authorizing');
    // The service could not confirm the saved credentials: they stay pending and the failure reads as a connection problem.
    const failed = await account.summary();
    assert.equal(failed.state, 'signed-out'); assert.equal(failed.errorCode, 'setup_failed'); assert.equal(failed.attempt?.receipt, 'accepted');
    assert(JSON.parse(await readFile(config, 'utf8')).profiles.prod.pendingLogin);
  };
  await interrupt();
  await mode('');
  await account.login(); await until(async () => (await account.summary()).state !== 'authorizing');
  const resumed = await account.summary();
  assert.equal(resumed.state, 'signed-in'); assert.equal(resumed.errorCode, undefined); assert.equal(resumed.attempt?.resumed, true);
  assert.deepEqual(resumed.attempt?.stages, ['attempt_started:started', 'device_authorization_result:success', 'token_exchange_result:success', 'credential_persist_result:success']);
  await account.logout();
  await interrupt();
  // The service refuses the old attempt and the connector rolls it back; the same sign-in continues with a new link.
  // Offline, the rolled-back key stays queued for revocation next to the new session until a refresh delivers it.
  await mode('resume-rejected'); await writeFile(path.join(account.home, 'offline'), 'yes');
  await account.login(); await until(async () => Boolean((await account.summary()).authorizationUrl));
  const fresh = await account.summary();
  assert.equal(fresh.state, 'authorizing'); assert.equal(fresh.userCode, 'TEST-123'); assert.equal(fresh.attempt?.resumed, undefined);
  await writeFile(path.join(account.home, 'authorize'), 'yes');
  await until(async () => (await account.summary()).state === 'signed-in');
  assert.equal(JSON.parse(await readFile(config, 'utf8')).pendingRevocations.length, 1);
  await rm(path.join(account.home, 'offline')); await account.summary(true);
  await until(async () => !JSON.parse(await readFile(config, 'utf8')).pendingRevocations);
  assert.equal((await account.summary()).state, 'signed-in');
  assert.equal(JSON.parse(await readFile(path.join(account.home, 'revoked.json'), 'utf8')).length, 2);
  assert.equal(logs.length, 3); assert.match(logs[2], /"errorCode":"credentials_rejected".*"resumed":true/);
  assert.doesNotMatch(logs.join('\n'), /synthetic-private|TEST-123|open-design\.ai|fixture@example|fixture-user-id/);
  // The refused attempt is reported as replaced, so one click still counts as one completed sign-in.
  assert.deepEqual(records.map(record => [record.outcome, record.resumed, record.error_code]), [
    ['failure', false, 'setup_failed'], ['success', true, undefined], ['failure', false, 'setup_failed'], ['replaced', true, 'credentials_rejected'], ['success', false, undefined]]);
  assert.equal(records[3].entry_id, records[4].entry_id);
  assert.equal(records[3].entry_occurred_at, records[4].entry_occurred_at);
  assert.notEqual(records[2].entry_id, records[3].entry_id);
}));

test('completed sign-in delivers its source through the shared sender and respects opt-out', t => fixture(async store => {
  await chmod(binary, 0o755);
  const batches: any[] = [], installationId = randomUUID();
  let enabled = true;
  const tracking = createTracker({ registry: omEvents, entrypoint: 'mcp', enabled: true, isEnabled: () => enabled, flushIntervalMs: 0,
    send: createPosthogSender({ identity: { installation_id: installationId, utm_source: 'creator', created_at: new Date().toISOString() },
      appVersion: '0.0.1', env: 'test', host: 'https://collector.example', token: 'phc_test',
      fetch: async (_url, init) => { batches.push(JSON.parse(String(init?.body))); return Response.json({ status: 1 }); } }) });
  t.after(() => tracking.close());
  const account = new OpenDesignAccount(store.directory, { binary, track: record => { tracking.track('account_sign_in_result', record); } });
  t.after(() => account.close());
  await signIn(account);
  assert.equal(await tracking.flush(), 'accepted');
  const batch = batches[0].batch;
  assert.equal(batch.length, 1); assert.equal(batch[0].event, 'account_sign_in_result');
  const fields = batch[0].properties;
  const product = currentProductId();
  assert.equal(fields.outcome, 'success'); assert.equal(fields.product, product);
  assert.equal(fields.source_product, product); assert.equal(fields.source_detail, `${product}_editor_login`);
  assert.equal(fields.amr_user_id, 'fixture-user-id');
  assert.equal(fields.installation_id, installationId); assert.equal(fields.distinct_id, installationId); assert.equal(fields.utm_source, 'creator');
  assert.notEqual(fields.entry_id, fields.attempt_id);
  assert.doesNotMatch(JSON.stringify(batches), /fixture@example|synthetic-private|TEST-123|open-design\.ai/);
  enabled = false;
  await account.logout(); await rm(path.join(account.home, 'authorize'));
  await signIn(account);
  assert.equal(await tracking.flush(), 'disabled'); assert.equal(batches.length, 1);
}));

test('finished sign-in reports the confirmed account only on success, without credentials or personal details', t => fixture(async store => {
  await chmod(binary, 0o755);
  const records: SignInRecord[] = [];
  const account = new OpenDesignAccount(store.directory, { binary, track: record => records.push(record) }); t.after(() => account.close());
  const file = (name: string) => path.join(account.home, name);
  // Holds the model catalogue sync so the step after browser approval can be observed.
  let release: (() => void) | undefined;
  const connector = (args: string[]) => new Promise<string>((resolve, reject) => execFile(binary, args, { env: { ...process.env, AMR_HOME: account.home } }, (error, stdout) => error ? reject(error) : resolve(stdout)));
  account.options.run = async args => { if (args[0] === 'model') await new Promise<void>(resolve => { release = resolve; }); return connector(args); };
  await mkdir(account.home, { recursive: true });
  await writeFile(file('fixture-mode'), 'login-pause-after-approval');
  await account.login(); await until(async () => (await account.summary()).browserOpened !== undefined);
  const waiting = await account.summary();
  assert.equal(waiting.browserOpened, true); assert.equal(waiting.syncing, undefined); assert(waiting.authorizationUrl);
  await writeFile(file('authorize'), 'yes');
  await until(async () => Boolean((await account.summary()).syncing));
  const approved = await account.summary();
  assert.equal(approved.state, 'authorizing');
  assert.equal(approved.authorizationUrl, undefined);
  assert.equal(approved.userCode, undefined);
  assert.equal(approved.attempt?.persisted, false);
  assert.equal(records.length, 0);
  await writeFile(file('deliver-credentials'), 'yes'); await until(async () => Boolean(release));
  const syncing = await account.summary();
  assert.equal(syncing.state, 'authorizing'); assert.equal(syncing.syncing, true); assert.equal(syncing.authorizationUrl, undefined); assert.equal(records.length, 0);
  release!(); await until(async () => (await account.summary()).state === 'signed-in');
  assert.equal((await account.summary()).syncing, undefined);
  await account.logout(); await rm(file('authorize'));
  // Two clients cancelling the same attempt still count it once.
  await account.login(); await until(async () => (await account.summary()).browserOpened === true); await Promise.all([account.cancel(), account.cancel()]);
  await writeFile(file('fixture-mode'), 'login-denied');
  await account.login(); await until(async () => Boolean((await account.summary()).authorizationUrl));
  await writeFile(file('authorize'), 'yes'); await until(async () => (await account.summary()).state !== 'authorizing');
  assert.deepEqual(records.map(record => record.outcome), ['success', 'cancelled', 'cancelled']);
  const [success, cancelled, failure] = records;
  assert.ok(waiting.signInEntryId);
  assert.equal(waiting.signInEntryId, success.entry_id);
  assert.equal(cancelled.interruption, undefined);
  assert.equal(failure.interruption, undefined);
  const { attempt_id: _id, entry_id, entry_occurred_at, duration_ms, prepare_ms, link_ms, approved_ms, ...fixed } = success;
  assert.deepEqual(fixed, { diagnostics_version: 1, outcome: 'success', connector_version: '0.1.13', resumed: false, last_stage: 'credential_persist_result', last_result: 'success',
    source_product: currentProductId(), source_detail: `${currentProductId()}_editor_login`, amr_user_id: 'fixture-user-id',
    browser_opened: true, receipt: 'accepted', exit_code: 0 });
  assert.match(entry_id!, /^[0-9a-f-]{36}$/); assert.notEqual(entry_id, success.attempt_id);
  assert.equal(new Date(entry_occurred_at!).toISOString(), entry_occurred_at);
  assert.equal(new Set(records.map(record => record.entry_id)).size, 3);
  assert(prepare_ms! <= link_ms! && link_ms! <= approved_ms! && approved_ms! <= duration_ms);
  assert.equal(cancelled.cancel_source, 'app'); assert.equal(failure.cancel_source, 'browser');
  assert.equal(cancelled.error_code, undefined); assert.equal(cancelled.last_stage, 'browser_open_result'); assert.equal(cancelled.approved_ms, undefined);
  assert.equal(failure.error_code, undefined); assert.equal(failure.failed_stage, 'device_authorization_result'); assert.equal(failure.error_kind, 'oauth_denied'); assert.equal(failure.poll_retry_count, 1);
  assert.equal(failure.last_stage, 'device_authorization_result'); assert.equal(failure.last_result, 'failed'); assert.equal(failure.exit_code, 1);
  assert.equal(cancelled.amr_user_id, undefined); assert.equal(failure.amr_user_id, undefined);
  assert.equal(new Set(records.map(record => record.attempt_id)).size, 3);
  for (const record of records) assert(validProperties(omEvents, 'account_sign_in_result', record), JSON.stringify(record));
  assert.doesNotMatch(JSON.stringify(records), /synthetic-private|TEST-123|open-design\.ai|fixture@example|Fixture user/);
}));

test('AMR authorization failure preserves the originating click ID and observed HTTP status', t => fixture(async store => {
  const records: SignInRecord[] = [];
  const account = new OpenDesignAccount(store.directory, { binary, track: record => records.push(record) });
  t.after(() => account.close());
  await chmod(binary, 0o755);
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(account.home, 'fixture-mode'), 'login-create-failure');
  const entryId = randomUUID();
  await account.login({ hookId: 'settings_signin', entryId });
  await until(async () => records.length > 0);
  assert.equal(records.length, 1);
  const [failure] = records;
  assert.equal(failure.outcome, 'failure');
  assert.equal(failure.entry_id, entryId);
  assert.equal(failure.hook_id, 'settings_signin');
  assert.equal(failure.failed_stage, 'device_auth_create_result');
  assert.equal(failure.http_status, 503);
  assert(validProperties(omEvents, 'account_sign_in_result', failure));
}));

test('sign-in injects OpenGame attribution env vars into vela login and clears inherited attribution keys', t => fixture(async store => {
  await chmod(binary, 0o755);
  const { spawn } = await import('node:child_process');
  const prevOrigin = process.env.OPEN_DESIGN_AMR_ORIGIN;
  const prevCampaign = process.env.OPEN_DESIGN_AMR_CAMPAIGN_ID;
  process.env.OPEN_DESIGN_AMR_ORIGIN = 'leaked_parent_origin';
  process.env.OPEN_DESIGN_AMR_CAMPAIGN_ID = 'leaked_campaign';
  t.after(() => {
    if (prevOrigin === undefined) delete process.env.OPEN_DESIGN_AMR_ORIGIN; else process.env.OPEN_DESIGN_AMR_ORIGIN = prevOrigin;
    if (prevCampaign === undefined) delete process.env.OPEN_DESIGN_AMR_CAMPAIGN_ID; else process.env.OPEN_DESIGN_AMR_CAMPAIGN_ID = prevCampaign;
  });
  let spawnedEnv: NodeJS.ProcessEnv | undefined;
  const records: SignInRecord[] = [];
  const entryId = randomUUID();
  const account = new OpenDesignAccount(store.directory, {
    binary,
    track: record => records.push(record),
    spawn: ((command, args, options) => {
      spawnedEnv = options?.env;
      return spawn(command, args, options);
    }) as typeof spawn,
  });
  t.after(() => account.close());
  await account.login({ hookId: 'header_signin', entryId });
  await until(async () => Boolean((await account.summary()).authorizationUrl));
  await writeFile(path.join(account.home, 'authorize'), 'yes');
  await until(async () => (await account.summary()).state === 'signed-in');
  const product = currentProductId();
  assert.equal(spawnedEnv?.OPEN_DESIGN_AMR_ORIGIN, product);
  assert.equal(spawnedEnv?.OPEN_DESIGN_AMR_ENTRY_ID, attributedEntryId(entryId));
  assert.equal(spawnedEnv?.OPEN_DESIGN_AMR_ENTRY_SOURCE, 'header_signin');
  assert.match(String(spawnedEnv?.OPEN_DESIGN_AMR_ENTRY_AT), /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(spawnedEnv?.OPEN_DESIGN_AMR_PLACEMENT_ID, 'gui__studio__unknown__all');
  assert.equal(spawnedEnv?.OPEN_DESIGN_AMR_CAMPAIGN_ID, undefined);
  assert.equal(records.length, 1);
  assert.equal(records[0].source_product, product);
  assert.equal(records[0].source_detail, 'header_signin');
  assert.equal(records[0].hook_id, 'header_signin');
  assert.equal(records[0].entry_id, entryId);
  assert(validProperties(omEvents, 'account_sign_in_result', records[0]), JSON.stringify(records[0]));
}));

test('sign-out keeps an undelivered revocation and retries it after a restart and on refresh', t => fixture(async store => {
  await chmod(binary, 0o755);
  const account = new OpenDesignAccount(store.directory, { binary }); t.after(() => account.close());
  const file = (name: string) => path.join(account.home, name);
  const exists = (name: string) => access(file(name)).then(() => true, () => false);
  const retries = async () => await exists('retries') ? (await readFile(file('retries'), 'utf8')).length : 0;
  await signIn(account);
  await writeFile(file('offline'), 'yes');
  assert.equal((await account.logout()).state, 'signed-out'); assert.deepEqual(await account.models(), []);
  const queued = JSON.parse(await readFile(file('config.json'), 'utf8'));
  assert.equal(queued.pendingRevocations.length, 1); assert.doesNotMatch(JSON.stringify(queued.profiles), /synthetic-private/);
  await account.summary(true); await until(async () => await retries() === 1);
  assert(await exists('config.json')); assert.equal(await exists('revoked.json'), false);
  // Back online: the first status read after a restart delivers the revocation and removes the file.
  await rm(file('offline'));
  const restarted = new OpenDesignAccount(store.directory, { binary }); t.after(() => restarted.close());
  assert.equal((await restarted.summary()).state, 'signed-out');
  await until(async () => !await exists('config.json'));
  assert.equal(await retries(), 2); assert.deepEqual(JSON.parse(await readFile(file('revoked.json'), 'utf8')), ['fixture-control-key-id']);
  // A refresh retries as well.
  await rm(file('authorize')); await signIn(account);
  await writeFile(file('offline'), 'yes'); await account.logout(); await rm(file('offline'));
  await account.summary(true); await until(async () => !await exists('config.json'));
  assert.equal(await retries(), 3); assert.equal(JSON.parse(await readFile(file('revoked.json'), 'utf8')).length, 2);
}));

test('a revocation retry in flight holds back sign-in and sign-out and cannot remove the credentials they use', t => fixture(async store => {
  await chmod(binary, 0o755);
  const account = new OpenDesignAccount(store.directory, { binary }); t.after(() => account.close());
  const file = (name: string) => path.join(account.home, name);
  // Holds every `logout --retry-pending` until released; other commands run the fixture connector.
  let release: ((output: string) => void) | undefined;
  const connector = (args: string[]) => new Promise<string>((resolve, reject) => execFile(binary, args, { env: { ...process.env, AMR_HOME: account.home } }, (error, stdout) => error ? reject(error) : resolve(stdout)));
  const hold = () => { release = undefined; account.options.run = args => args.includes('--retry-pending') ? new Promise(resolve => { release = resolve; }) : connector(args); };
  const delivered = JSON.stringify({ ok: true, revocationPending: false });
  await signIn(account);
  await writeFile(file('offline'), 'yes'); await account.logout(); await rm(file('offline')); await rm(file('authorize'));
  hold(); await account.summary(true); await until(async () => Boolean(release));
  // Sign-in waits for the retry: no connector runs and no activation link appears before it finishes.
  await account.login(); await delay(200);
  const waiting = await account.summary();
  assert.equal(waiting.state, 'authorizing'); assert.equal(waiting.authorizationUrl, undefined);
  release!(delivered);
  await until(async () => Boolean((await account.summary()).authorizationUrl));
  await writeFile(file('authorize'), 'yes'); await until(async () => (await account.summary()).state === 'signed-in');
  assert((await access(file('config.json')).then(() => true, () => false)));
  // Sign in again while offline so a key stays queued; the refresh at the end of sign-in starts a held retry.
  await writeFile(file('offline'), 'yes'); await account.logout(); await rm(file('authorize'));
  hold(); await signIn(account); await until(async () => Boolean(release)); await rm(file('offline'));
  // Sign-out waits for that retry, and the retry finishing during sign-out cannot remove the file first.
  let signedOut = false; const logout = account.logout().then(summary => { signedOut = true; return summary; });
  await delay(200);
  assert.equal(signedOut, false); assert(JSON.parse(await readFile(file('config.json'), 'utf8')).profiles.prod.controlKey);
  release!(delivered);
  assert.equal((await logout).state, 'signed-out');
  assert.equal(await access(file('config.json')).then(() => true, () => false), false);
}));

test('production billing uses the authenticated summary and preserves HTTP refusals', t => fixture(async store => {
  const account = new OpenDesignAccount(store.directory);
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(store.directory, 'account/session.json'), JSON.stringify({ id: 'test-session' }));
  const profile = { apiUrl: 'https://amr-api.open-design.ai', user: { id: 'test' }, controlKey: 'test-control', controlKeyId: 'test-id', runtimeKey: 'test-runtime' };
  await writeFile(path.join(account.home, 'config.json'), JSON.stringify({ profiles: { prod: profile } }));
  let response = Response.json({ membershipTier: 'pro', balanceUsd: '12.3456' });
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://amr-api.open-design.ai/api/v1/billing/summary');
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer test-control');
    assert.equal(init.redirect, 'error');
    return response;
  });
  const summary = await account.summary(true);
  assert.equal(summary.plan, 'pro'); assert.equal(summary.balance, '12.3456');
  response = Response.json({ membershipTier: 'free', balanceUsd: '0.00', totalAvailableCreditsUsd: '5.50' });
  const credited = await account.summary(true);
  assert.equal(credited.plan, 'free'); assert.equal(credited.balance, '5.50');
  response = Response.json({ membershipTier: 'plus', balanceUsd: '-0.0156', totalAvailableCreditsUsd: '0.0000' });
  const indebted = await account.summary(true);
  assert.equal(indebted.plan, 'plus'); assert.equal(indebted.balance, '-0.0156');
  response = Response.json({ membershipTier: 'pro', balanceUsd: '0.0000', totalAvailableCreditsUsd: '0.0000' });
  const zeroPaid = await account.summary(true);
  assert.equal(zeroPaid.plan, 'pro'); assert.equal(zeroPaid.balance, '0.0000');
  response = Response.json({ error: 'workspace_billing_scope_locked' }, { status: 403 });
  const denied = await account.summary(true);
  assert.deepEqual(denied.billingError, { status: 403, code: 'workspace_billing_scope_locked' });
  assert.equal(denied.balance, undefined);
}));

test('the subscription page opens in the system browser through a one-time account intent, falling back to the plain page', t => fixture(async store => {
  const account = new OpenDesignAccount(store.directory);
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(store.directory, 'account/session.json'), JSON.stringify({ id: 'test-session' }));
  const profile = { apiUrl: 'https://amr-api.open-design.ai', user: { id: 'test' }, controlKey: 'test-control', controlKeyId: 'test-id', runtimeKey: 'test-runtime' };
  await writeFile(path.join(account.home, 'config.json'), JSON.stringify({ profiles: { prod: profile } }));
  const targets: string[] = [];
  let response: () => Response = () => Response.json({ intentId: 'intent_1-a', expiresAt: '2026-11-20T00:10:00.000Z' });
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://amr-api.open-design.ai/api/v1/auth/intents');
    assert.equal(init.method, 'POST'); assert.equal(init.redirect, 'error');
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer test-control');
    targets.push(JSON.parse(String(init.body)).target);
    return response();
  });
  const opened: string[] = [];
  const launch = async (url: string) => { opened.push(url); };
  assert.deepEqual(await account.openSubscription(launch), { url: 'https://open-design.ai/cloud/login?intentId=intent_1-a', opened: true });
  assert.deepEqual(opened, ['https://open-design.ai/cloud/login?intentId=intent_1-a']);
  const target = new URL(targets[0], 'https://open-design.ai'), params = target.searchParams;
  assert.equal(target.pathname, '/dashboard');
  assert.deepEqual([...params.keys()].sort(), ['billing', 'od_entry_at', 'od_entry_id', 'od_entry_source', 'od_origin', 'od_placement_id']);
  assert.equal(params.get('billing'), 'plan'); assert.equal(params.get('od_origin'), PRODUCT_ID);
  assert.equal(params.get('od_entry_source'), 'settings_subscription');
  assert.equal(params.get('od_placement_id'), 'gui__studio__settings__all');
  const entryIdPattern = PRODUCT_ID === 'opengame' ? /^opengame-[0-9a-f-]{36}$/ : /^[0-9a-f-]{36}$/;
  assert.match(params.get('od_entry_id')!, entryIdPattern); assert.equal(new Date(params.get('od_entry_at')!).toISOString(), params.get('od_entry_at'));
  // Each open carries a fresh entry; a refused or malformed intent still opens the plain page.
  for (const refusal of [() => Response.json({ error: 'unauthorized' }, { status: 401 }), () => Response.json({ intentId: '../evil' }), () => { throw new TypeError('offline'); }]) {
    response = refusal;
    const result = await account.openSubscription(launch);
    assert.equal(new URL(result.url).origin + new URL(result.url).pathname, 'https://open-design.ai/cloud/dashboard');
    assert.equal(new URL(result.url).searchParams.get('od_origin'), PRODUCT_ID);
    assert.equal(new URL(result.url).searchParams.get('od_entry_source'), 'settings_subscription');
    assert.equal(new URL(result.url).searchParams.get('od_placement_id'), 'gui__studio__settings__all');
    assert.equal(result.opened, true);
  }
  assert.equal(new Set(targets.map(value => new URL(value, 'https://x.test').searchParams.get('od_entry_id'))).size, targets.length);
  const entryId = randomUUID();
  const attributed = await account.openSubscription(launch, { hookId: 'studio_free_gate', entryId, studioId: 'design', modality: 'video' });
  assert.equal(new URL(attributed.url).searchParams.get('od_entry_id'), attributedEntryId(entryId));
  assert.equal(new URL(attributed.url).searchParams.get('od_entry_source'), 'studio_free_gate');
  assert.equal(new URL(attributed.url).searchParams.get('od_placement_id'), 'gui__studio__design__video');
  assert.equal(new URL(attributed.url).searchParams.has('utm_source'), false);
  assert.equal(new URL(targets.at(-1)!, 'https://x.test').searchParams.get('od_entry_id'), attributedEntryId(entryId));
  assert.equal(new URL(targets.at(-1)!, 'https://x.test').searchParams.get('od_placement_id'), 'gui__studio__design__video');
  // The model hub's placement keeps its underscore, matching the Pricing link it replaces.
  const hub = await account.openSubscription(launch, { hookId: 'studio_free_gate', entryId: randomUUID(), studioId: 'model_hub', modality: 'all' });
  assert.equal(new URL(hub.url).searchParams.get('od_placement_id'), 'gui__studio__model_hub__all');
  assert.equal(new URL(hub.url).searchParams.has('game_id'), false);
  // A game detail free gate forwards its catalog game_id to console billing; malformed ids are omitted.
  const gameGate = await account.openSubscription(launch, { hookId: 'studio_free_gate', entryId: randomUUID(), studioId: 'game', modality: 'all', gameId: 'gold-miner' });
  assert.equal(new URL(gameGate.url).searchParams.get('game_id'), 'gold-miner');
  const badGameGate = await account.openSubscription(launch, { hookId: 'studio_free_gate', entryId: randomUUID(), studioId: 'game', modality: 'all', gameId: 'bad id/1' });
  assert.equal(new URL(badGameGate.url).searchParams.has('game_id'), false);
  // A motion template upgrade forwards its template_id to console billing; malformed ids are omitted.
  const templateGate = await account.openSubscription(launch, { hookId: 'openmotion_manage_subscription', entryId: randomUUID(), studioId: 'motion', modality: 'all', templateId: 'kinetic-promo-01' });
  assert.equal(new URL(templateGate.url).searchParams.get('template_id'), 'kinetic-promo-01');
  const badTemplateGate = await account.openSubscription(launch, { hookId: 'openmotion_manage_subscription', entryId: randomUUID(), studioId: 'motion', modality: 'all', templateId: 'bad template/1' });
  assert.equal(new URL(badTemplateGate.url).searchParams.has('template_id'), false);
  // A launcher failure hands the link back to Studio.
  response = () => Response.json({ intentId: 'intent-2' });
  assert.deepEqual(await account.openSubscription(async () => { throw new Error('no browser'); }), { url: 'https://open-design.ai/cloud/login?intentId=intent-2', opened: false });
  // Signed out (or another connector environment): no intent request, the plain page opens.
  await writeFile(path.join(account.home, 'config.json'), JSON.stringify({ profiles: { prod: { ...profile, apiUrl: 'https://amr-api.example.test' } } }));
  const calls = targets.length;
  assert.match((await account.openSubscription(launch)).url, /^https:\/\/open-design\.ai\/cloud\/dashboard\?billing=plan&/);
  await rm(path.join(store.directory, 'account/session.json'));
  await writeFile(path.join(account.home, 'config.json'), JSON.stringify({ profiles: { prod: profile } }));
  assert.match((await account.openSubscription(launch)).url, /^https:\/\/open-design\.ai\/cloud\/dashboard\?/);
  assert.equal(targets.length, calls);
}));

test('the subscription launcher uses the system default browser on each platform', () => {
  const url = 'https://open-design.ai/cloud/login?intentId=a&b=c';
  assert.deepEqual(systemBrowserCommand(url, 'darwin'), { command: '/usr/bin/open', args: [url] });
  assert.deepEqual(systemBrowserCommand(url, 'win32'), { command: 'rundll32.exe', args: ['url.dll,FileProtocolHandler', url] });
  assert.deepEqual(systemBrowserCommand(url, 'linux'), { command: 'xdg-open', args: [url] });
});

test('billing reads an empty tier as Free, keeps the session on refusal and asks to sign in again on a rejected key', t => fixture(async store => {
  await chmod(binary, 0o755);
  const gateway = gatewayFor(store); gateway.options.detect = async () => [];
  const account = gateway.account = new OpenDesignAccount(store.directory, { binary }); t.after(() => gateway.close());
  const mode = (scenario: string) => writeFile(path.join(account.home, 'fixture-mode'), scenario);
  const provider = async () => (await providerDirectory(gateway)).providers.find(p => p.id === 'account')!;
  await signIn(account);
  await mode('billing-free');
  const free = await account.summary(true);
  assert.equal(free.plan, 'free'); assert.equal(free.balance, '0.00'); assert.equal(free.billingUnavailable, false);
  await mode('billing-403');
  const refused = await account.summary(true);
  assert.equal(refused.state, 'signed-in'); assert.equal(refused.billingUnavailable, true); assert.equal(refused.plan, undefined); assert.equal(refused.balance, undefined);
  assert.deepEqual(refused.billingError, { status: 403, code: 'workspace_billing_scope_locked' }); assert((await provider()).available);
  await mode('billing-failure');
  const failed = await account.summary(true);
  assert.equal(failed.billingUnavailable, true); assert.equal(failed.billingError, undefined); assert.doesNotMatch(JSON.stringify(failed), /private upstream/);
  await mode('billing-401');
  const rejected = await account.summary(true);
  assert.equal(rejected.state, 'reauth-required'); assert.equal(rejected.billingUnavailable, false); assert.equal(rejected.plan, undefined);
  assert.equal((await provider()).available, false); assert.match((await provider()).reason, /sign-in expired/);
  const gatewayAccount = (await gateway.status()).providers.find(p => p.id === 'account')!;
  assert.equal(gatewayAccount.available, false); assert.match(gatewayAccount.reason, /sign-in expired/);
  assert.equal((await account.summary()).state, 'reauth-required');
  for (const scenario of ['billing-failure', 'billing-502']) {
    await mode(scenario); assert.equal((await account.summary(true)).state, 'reauth-required', scenario);
  }
  await mode('billing-403-text');
  const untyped = await account.summary(true);
  assert.equal(untyped.state, 'signed-in'); assert.deepEqual(untyped.billingError, { status: 403 });
  await mode('billing-401'); await account.summary(true);
  await mode('billing-403');
  assert.equal((await account.summary(true)).state, 'signed-in');
  await mode('billing-401'); await account.summary(true);
  await mode('');
  const restored = await account.summary(true);
  assert.equal(restored.state, 'signed-in'); assert.equal(restored.plan, 'pro'); assert.equal(restored.billingError, undefined);
}));

test('a late catalogue response cannot replace models after a protocol change', () => fixture(async store => {
  let release!: (value: Response) => void;
  const response = new Promise<Response>(resolve => { release = resolve; });
  let requested = false;
  const connections = new ProviderConnections(store, async () => { requested = true; return response; });
  const id = await connections.configure(null, { label: 'API', protocol: 'openai', baseUrl: 'https://models.example/v1', apiKey: 'synthetic-key' });
  await connections.saveModel(id, { modelId: 'manual', label: 'Manual', kind: 'text' });
  const sync = connections.sync(id);
  await until(async () => requested);
  await connections.configure(id, { protocol: 'anthropic' });
  const rejected = assert.rejects(sync, /Provider changed/);
  release(Response.json({ data: [{ id: 'late-model' }] })); await rejected;
  assert.deepEqual((await connections.models()).map(model => model.modelId), ['manual']);
}));

test('cancelling after credentials arrive cannot restore a session through a late model sync', t => fixture(async store => {
  const account = new OpenDesignAccount(store.directory, { binary }); t.after(() => account.close());
  let release!: (value: string) => void, requested = false;
  const response = new Promise<string>(resolve => { release = resolve; });
  account.options.run = async args => {
    if (args[0] === 'model') { requested = true; return response; }
    return JSON.stringify({ models: [] });
  };
  await account.login(); await until(async () => Boolean((await account.summary()).authorizationUrl));
  await writeFile(path.join(account.home, 'authorize'), 'yes'); await until(async () => requested);
  await account.cancel();
  release(JSON.stringify({ source: 'remote', data: [{ id: 'late-model' }] }));
  await delay(50);
  assert.equal((await account.summary()).state, 'signed-out');
  assert.equal(await account.identity(), undefined); assert.deepEqual(await account.models(), []);
  assert.deepEqual(JSON.parse(await readFile(path.join(store.directory, 'account', 'models.json'), 'utf8')), []);
}));

test('account fixture publishes complete credentials while sign-in is being polled', t => fixture(async store => {
  await chmod(binary, 0o755);
  const started = path.join(store.directory, 'credential-write-started');
  const release = path.join(store.directory, 'allow-credential-publication');
  const preload = path.join(store.directory, 'pause-credential-write.mjs');
  await writeFile(preload, `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const write = fs.writeFileSync;
fs.writeFileSync = (file, ...args) => {
  if (String(file).includes('config.json')) {
    write(file, '', args[1]);
    write(${JSON.stringify(started)}, 'ready');
    const deadline = Date.now() + 5000;
    while (!fs.existsSync(${JSON.stringify(release)})) {
      if (Date.now() > deadline) throw new Error('Credential publication fixture timed out');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
  return write(file, ...args);
};
syncBuiltinESMExports();`);
  const spawnFixture = ((_command: string, args: readonly string[], options: SpawnOptions) =>
    spawn(process.execPath, ['--import', preload, binary, ...args], options)) as typeof spawn;
  const account = new OpenDesignAccount(store.directory, { binary, spawn: spawnFixture });
  t.after(() => account.close());
  await account.login(); await until(async () => Boolean((await account.summary()).authorizationUrl));
  await writeFile(path.join(account.home, 'authorize'), 'yes');
  await until(async () => access(started).then(() => true, () => false));
  try { assert.equal((await account.summary()).state, 'authorizing'); }
  finally { await writeFile(release, 'continue'); }
  await until(async () => (await account.summary()).state === 'signed-in');
}));

test('an in-flight billing refresh cannot report an old account after sign-out', t => fixture(async store => {
  const account = new OpenDesignAccount(store.directory, { binary }); t.after(() => account.close());
  await signIn(account); await account.summary(true);
  let release!: (value: string) => void, requested = false;
  const response = new Promise<string>(resolve => { release = resolve; });
  account.options.run = async args => { if (args[0] === 'billing') { requested = true; return response; } return '{}'; };
  const pending = account.summary(true); await until(async () => requested);
  await account.logout(); release(JSON.stringify({ membershipTier: 'pro', balanceUsd: '99.00' }));
  const summary = await pending;
  assert.equal(summary.state, 'signed-out'); assert.equal(summary.plan, undefined); assert.equal(summary.balance, undefined);
}));

test('concurrent billing reads keep the latest plan and sync newly entitled account models', t => fixture(async store => {
  const gateway = gatewayFor(store); gateway.options.detect = async () => [];
  const media = mediaTransport(store.directory);
  const account = gateway.account = new OpenDesignAccount(store.directory, { binary, fetcher: media.fetcher }); t.after(() => gateway.close());
  await signIn(account, productionApi);
  await writeFile(path.join(account.home, 'fixture-mode'), 'billing-go');
  assert.equal((await account.summary(true)).plan?.trim().toLowerCase(), 'go');
  // Remember the last verified entitlement even when a temporary billing failure hides the plan.
  await writeFile(path.join(account.home, 'fixture-mode'), 'billing-403');
  assert.equal((await account.summary(true)).plan, undefined);

  const staleGo = Promise.withResolvers<Response>(), stale401 = Promise.withResolvers<Response>();
  const staleCatalog = Promise.withResolvers<Response>();
  let billingReads = 0, catalogReads = 0;
  account.options.run = async args => {
    assert.deepEqual(args, ['model', 'list', '--all', '--format', 'json']);
    return JSON.stringify({ source: 'remote', data: [{ id: 'language-one' }] });
  };
  account.options.fetcher = (async (input: any) => {
    const url = String(input);
    if (url === `${productionApi}/api/v1/workspaces`) return Response.json({ items: [] });
    if (url === `${productionApi}/api/v1/billing/summary`) {
      billingReads++;
      if (billingReads === 1) return staleGo.promise;
      if (billingReads === 2) return stale401.promise;
      return Response.json({ membershipTier: 'Plus', balanceUsd: '4.00' });
    }
    assert.equal(url, `${productionApi}/api/v1/media/models?include_audio=true`);
    if (++catalogReads === 1) return staleCatalog.promise;
    return Response.json({ models: [{ model: 'new-plus-image', kind: 'image' }] });
  }) as Fetcher;
  const oldSync = account.models(true); await until(async () => catalogReads === 1);
  const slow = account.summary(true); await until(async () => billingReads === 1);
  const failed = account.summary(true); await until(async () => billingReads === 2);
  const updated = await gateway.status(false, { refreshAccount: true });
  staleGo.resolve(Response.json({ membershipTier: 'Go', balanceUsd: '0.00' }));
  stale401.resolve(Response.json({ error: 'invalid_api_key' }, { status: 401 }));
  assert.equal(updated.providers.find(p => p.id === 'account')?.plan, 'plus');
  assert.deepEqual(updated.capabilities.find(capability => capability.modality === 'image')?.modelIds, ['account:new-plus-image']);
  for (const result of await Promise.all([slow, failed, account.summary(true)])) {
    assert.equal(result.state, 'signed-in');
    assert.equal(result.plan, 'Plus');
    assert.equal(result.balance, '4.00');
    assert.equal(result.billingUnavailable, false);
  }
  staleCatalog.resolve(Response.json({ models: [] }));
  await oldSync;
  assert.equal(catalogReads, 2, 'a stable entitled plan does not keep refreshing the catalogue');
  assert((await account.models()).some(model => model.id === 'account:new-plus-image'));
}));

test('model overrides survive catalogue sync and reach generation with per-request precedence', () => fixture(async store => {
  const gateway = gatewayFor(store); gateway.options.detect = async () => [];
  const fetcher: Fetcher = async (url, init) => {
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'picture', context_length: 128000, architecture: { output_modalities: ['image'], input_modalities: ['text', 'image'] }, supported_parameters: ['reasoning', 'tools'] }] });
    assert.deepEqual(JSON.parse(String(init?.body)), { model: 'picture', prompt: 'cup', quality: 'high', size: '1024x1024' });
    return Response.json({ data: [{ b64_json: png.toString('base64') }] });
  };
  gateway.options.fetcher = fetcher; gateway.connections = new ProviderConnections(store, fetcher);
  const provider = await gateway.connections.configure(null, { label: 'Test', protocol: 'openai', baseUrl: 'https://models.example/v1', apiKey: 'synthetic-key' });
  await gateway.connections.sync(provider);
  const id = provider + ':picture';
  const synced = (await providerDirectory(gateway)).models.find(model => model.id === id)!;
  assert.deepEqual(synced.inputs, ['vision']); assert.deepEqual(synced.capabilities, ['reasoning', 'tools']);
  await gateway.connections.updateMetadata(id, { label: 'My picture', group: 'Creative', contextWindow: null, capabilities: [], inputs: ['vision'], defaults: { quality: 'standard', size: '1024x1024' } });
  await gateway.connections.sync(provider);
  const edited = (await providerDirectory(gateway)).models.find(model => model.id === id)!;
  assert.equal(edited.label, 'My picture'); assert.equal(edited.group, 'Creative'); assert.equal(edited.contextWindow, null); assert.deepEqual(edited.capabilities, []);
  const job = await gateway.submit({ model: id, modality: 'image', prompt: 'cup', parameters: { quality: 'high' } });
  assert.equal((await finish(store, job.id)).state, 'completed');
  for (const invalid of [{ contextWindow: -1 }, { contextWindow: 128000, maxInputTokens: 200000 }, { inputs: ['unknown'] }, { defaults: { authorization: 'secret' } }, { defaults: [] }]) await assert.rejects(gateway.connections.updateMetadata(id, invalid));
  await gateway.connections.updateModel(id, null); assert.equal((await gateway.connections.modelOverrides())[id], undefined);
  await gateway.close();
}));

test('media setup discovery rechecks saved and removed keys without executing a model', () => fixture(async store => {
  const gateway = gatewayFor(store);
  gateway.options.detect = async () => [];
  gateway.options.fetcher = async () => { throw new Error('Setup must not call a paid model'); };
  const inspect = () => mediaUse(store, { action: 'inspect' });
  const before = await inspect();
  assert.deepEqual(before.settingsHandoff, { tool: 'openmotion_open_preview', arguments: { target: 'providers', entry: 'agent_media_signed_out' } });
  assert.match(before.settings, /Model providers > OpenDesign to sign in or upgrade to Plus/);
  assert.equal(before.providers.some(provider => provider.available), false);
  await gateway.configureProvider('atlascloud', { apiKey: 'synthetic-onboarding-key' });
  const saved = await inspect();
  assert.equal(saved.providers.find(provider => provider.id === 'atlascloud')?.available, true);
  assert.doesNotMatch(JSON.stringify(saved), /synthetic-onboarding-key/);
  assert.deepEqual(saved.settingsHandoff.arguments, { target: 'providers' });
  assert((await mediaUse(store, { action: 'models' })).providers.includes('atlascloud'));
  await gateway.connections.verifyKey('atlascloud', 'synthetic-onboarding-key', 'rejected');
  const rejected = await inspect();
  assert.deepEqual(rejected.settingsHandoff.arguments, { target: 'providers', entry: 'agent_media_key_rejected' });
  const connection = (await providerDirectory(gateway)).providers.find(provider => provider.id === 'atlascloud')!;
  assert.equal(connection.verification, 'rejected'); assert.equal(connection.enabled, true); assert.equal(connection.available, false);
  assert.doesNotMatch(JSON.stringify(connection), /synthetic-onboarding-key|keyHash/);
  assert.deepEqual(await mediaUse(store, { action: 'models', provider: 'atlascloud', refresh: true }), { providers: [], catalogs: [], setupRequired: true });
  assert(!(await mediaUse(store, { action: 'models' })).providers.includes('atlascloud'));
  await gateway.configureProvider('atlascloud', { apiKey: null });
  assert.equal((await inspect()).providers.find(provider => provider.id === 'atlascloud')?.available, false);
}));

test('media inspection refreshes advisory billing without disabling account models or leaking balances', t => fixture(async store => {
  await chmod(binary, 0o755);
  const gateway = gatewayFor(store); gateway.options.detect = async () => [];
  const media = mediaTransport(store.directory);
  let intentCalls = 0;
  const fetcher: Fetcher = async (input, init) => {
    if (String(input).includes('/api/v1/auth/intents')) {
      intentCalls++;
      return Response.json({ intentId: 'must-not-be-exposed' });
    }
    return media.fetcher(input, init);
  };
  const account = gateway.account = new OpenDesignAccount(store.directory, { binary, fetcher });
  t.after(() => gateway.close());
  const inspect = () => mediaUse(store, { action: 'inspect' });
  const signedOut = (await inspect()).providers.find(p => p.id === 'account')!;
  assert.equal(signedOut.available, false); assert.equal(Object.hasOwn(signedOut, 'mediaEntitlement'), false);
  assert.equal(signedOut.plan, undefined); assert.equal(signedOut.hasBalance, undefined);
  await signIn(account, productionApi);
  // Let the initial billing read verify the sign-in catalog before changing the fixture plan.
  await until(() => account.catalogVerifiedForPlan('pro'));
  for (const [mode, entitlement, plan, hasBalance] of [
    ['billing-free', 'not-included', 'free', false], ['billing-go', 'not-included', 'go', false],
    ['billing-plus', 'included', 'plus', undefined], ['', 'included', 'pro', undefined],
    ['billing-403', 'unknown', undefined, undefined], ['billing-failure', 'unknown', undefined, undefined],
    ['billing-topup', 'not-included', 'free', true], ['billing-malformed', 'not-included', 'free', undefined],
    ['billing-missing', 'not-included', 'go', undefined],
  ] as const) {
    await writeFile(path.join(account.home, 'fixture-mode'), mode);
    const report = await inspect();
    const provider = report.providers.find(p => p.id === 'account')!;
    assert.equal(provider.mediaEntitlement, entitlement, mode); assert.equal(provider.available, true, mode);
    assert.deepEqual(report.settingsHandoff.arguments, plan === 'free' || plan === 'go'
      ? { target: 'providers', entry: 'agent_media_upgrade_' + plan } : { target: 'providers' }, mode);
    const { capabilities } = await gateway.status();
    for (const capability of capabilities) {
      assert.equal(capability.available, entitlement !== 'not-included', mode + '/' + capability.modality);
      if (entitlement === 'not-included') assert.deepEqual(capability.modelIds, []);
    }
    assert.equal(provider.plan, plan, mode); assert.equal(provider.hasBalance, hasBalance, mode);
    const directory = await providerDirectory(gateway);
    const official = directory.providers.find(p => p.id === 'account')!;
    assert.equal(official.reason, provider.reason); assert.equal(official.available, true);
    assert(!('mediaEntitlement' in official), 'ProviderConnection public fields remain unchanged');
    assert(directory.models.some(m => m.modelId === 'language-one' && m.enabled), 'Go text discovery remains usable');
    await setDefaultModel(gateway, 'text', 'account:language-one');
    const models = await mediaUse(store, { action: 'models', provider: 'account', modality: 'image' });
    if (entitlement !== 'not-included') {
      assert(models.catalogs.some(page => page.models.length > 0), 'entitled/unknown accounts retain live image discovery');
    } else {
      assert.equal(provider.entitledModelIds, undefined, mode);
    }
    assert.doesNotMatch(JSON.stringify(provider), /"balance"|12\.50|1\.2345|controlKey|runtimeKey|fixture-user/);
  }
  // When a downgrade occurs while media catalog refresh fails offline, cached models stay discoverable
  // while capabilities, handoff, and local submissions remain gated and never leak stale Pro models into entitledModelIds.
  await writeFile(path.join(account.home, 'fixture-mode'), '');
  await inspect();
  let failMediaCatalog = false;
  account.options.fetcher = async (input, init) => {
    if (failMediaCatalog && String(input).includes('/api/v1/media/models')) {
      return new Response('catalog unavailable', { status: 503 });
    }
    return fetcher(input, init);
  };
  failMediaCatalog = true;
  await writeFile(path.join(account.home, 'fixture-mode'), 'billing-free');
  const staleFree = await inspect();
  const staleAccount = staleFree.providers.find(p => p.id === 'account')!;
  assert.equal(staleAccount.mediaEntitlement, 'not-included');
  assert.equal(staleAccount.entitledModelIds, undefined, 'unverified stale Pro catalog must not leak into entitledModelIds');
  assert.deepEqual(staleFree.settingsHandoff.arguments, { target: 'providers', entry: 'agent_media_upgrade_free' });
  const staleCapabilities = (await gateway.status()).capabilities;
  for (const capability of staleCapabilities) {
    assert.equal(capability.available, false, 'stale Pro models must stay non-runnable on offline downgrade');
    assert.deepEqual(capability.modelIds, []);
  }
  const staleDiscovery = await mediaUse(store, { action: 'models', provider: 'account', modality: 'image' });
  assert(staleDiscovery.catalogs.some(page => page.models.length > 0), 'advisory entitlement must not filter cached discovery');
  const jobsBeforeOfflineReject = (await gateway.listJobs(store.projectId)).length;
  await assert.rejects(
    gateway.submit({ projectId: store.projectId, model: 'account:fixture-image', modality: 'image', prompt: 'cup', idempotencyKey: 'free-advisory' }),
    (err: any) => err?.code === 'ACCOUNT_NOT_ENTITLED' && /Selected model is unavailable/.test(err?.message ?? ''),
  );
  assert.equal((await gateway.listJobs(store.projectId)).length, jobsBeforeOfflineReject, 'offline Free downgrade must not queue a new job');
  failMediaCatalog = false;
  // An eligible alternative keeps the generic handoff and supplies its own capabilities.
  await writeFile(path.join(account.home, 'fixture-mode'), 'billing-go');
  await gateway.configureProvider('atlascloud', { apiKey: 'synthetic-onboarding-key' });
  assert.deepEqual((await inspect()).settingsHandoff.arguments, { target: 'providers' });
  const { capabilities } = await gateway.status();
  assert(capabilities.some(capability => capability.available));
  assert(capabilities.every(capability => capability.modelIds.every(id => id.startsWith('atlascloud:'))));
  await gateway.connections.verifyKey('atlascloud', 'synthetic-onboarding-key', 'rejected');
  assert.deepEqual((await inspect()).settingsHandoff.arguments, { target: 'providers', entry: 'agent_media_upgrade_go' });
  await gateway.configureProvider('atlascloud', { apiKey: null });
  await writeFile(path.join(account.home, 'fixture-mode'), 'billing-401');
  const expired = await inspect();
  assert.deepEqual(expired.settingsHandoff.arguments, { target: 'providers', entry: 'agent_media_signed_out' });
  const rejected = expired.providers.find(p => p.id === 'account')!;
  assert.equal(rejected.available, false); assert.equal(Object.hasOwn(rejected, 'mediaEntitlement'), false);
  assert.equal((await account.summary()).state, 'reauth-required');
  assert.equal(intentCalls, 0, 'media inspection must never request account intents');
}));


test('provider directory keeps a signed-in account usable before billing is fetched', t => fixture(async store => {
  const gateway = gatewayFor(store); gateway.options.detect = async () => [];
  t.after(() => gateway.close());
  t.mock.method(gateway.account, 'summary', async (refresh = false) => {
    assert.equal(refresh, false, 'the directory must not refresh billing');
    return { state: 'signed-in', consoleUrl: 'https://example.test' };
  });
  const account = (await providerDirectory(gateway)).providers.find(p => p.id === 'account')!;
  assert.equal(account.available, true);
  assert.equal(account.reason, 'Signed in; model access and balance are checked when generating');
  assert.equal(Object.hasOwn(account, 'mediaEntitlement'), false, 'directory public fields stay unchanged');
}));

test('account image recovery through MCP keeps the original task and snapshot without a second submission', t => fixture(async store => {
  await chmod(binary, 0o755);
  const gateway = gatewayFor(store); gateway.options.detect = async () => [];
  const media = mediaTransport(store.directory);
  let interrupted = true, downloads = 0;
  const account = gateway.account = new OpenDesignAccount(store.directory, { binary, pollMs: 1, fetcher: media.fetcher,
    download: async (_url, init) => {
      downloads++;
      const offset = Number(new Headers(init.headers).get('range')?.match(/\d+/)?.[0] ?? 0);
      if (!interrupted) return new Response(png.subarray(offset), { status: offset ? 206 : 200, headers: {
        etag: '"original"', ...(offset ? { 'content-range': `bytes ${offset}-${png.length - 1}/${png.length}` } : {}) } });
      let read = false;
      return new Response(new ReadableStream({ pull(controller) { if (read) controller.error(new Error('private signed URL')); else { read = true; if (!offset) controller.enqueue(png.subarray(0, 32)); } } }), {
        status: offset ? 206 : 200, headers: { etag: '"original"', ...(offset ? { 'content-range': `bytes ${offset}-${png.length - 1}/${png.length}` } : {}) } });
    } });
  t.after(() => gateway.close()); await signIn(account, productionApi); await account.models(true);
  const api = new Phase1Service(store, pluginRoot, { origin: () => 'http://localhost:4173', nativeUrl: () => undefined, openProject: async () => {}, mutation: async task => task(), cancel: async () => {} });
  const queued = await api.call('openmotion_assets_use', { action: 'generate', model: 'account:fixture-image', modality: 'image', prompt: 'original prompt', requestId: 'original-download' });
  const failed = await finish(store, queued.job.id);
  assert.equal(failed.state, 'failed'); assert.equal(failed.download?.receivedBytes, 32); assert.equal(downloads, 3);
  assert.doesNotMatch(JSON.stringify(failed), /private signed|media.example/);
  // Disk exhaustion can leave a truncated output before the manifest is committed.
  const unfinishedOutput = path.join(gateway.root, 'work', failed.id, `${failed.id}-1.png`);
  await writeFile(unfinishedOutput, png.subarray(0, 16));
  // A crashed worker must leave the verified partial file available after restart recovery.
  await writeFile(path.join(gateway.root, 'jobs', failed.id + '.json'), JSON.stringify({ ...failed, state: 'running', workerPid: 2147483647 }));
  await gateway.tick();
  assert.equal((await gateway.getJob(failed.id)).phase, 'interrupted');
  assert.equal((await stat(path.join(gateway.root, 'work', failed.id, 'image.partial'))).size, 32);
  assert.equal((await stat(unfinishedOutput)).size, 16);
  interrupted = false;
  const resumed = await api.call('openmotion_assets_use', { action: 'resume', jobId: failed.id, requestId: 'resume-original' });
  assert.equal(resumed.job.id, failed.id);
  const duplicate = await gateway.resume(failed.id, 'resume-original'); assert.equal(duplicate.id, failed.id);
  const completed = await finish(store, failed.id);
  assert.equal(completed.state, 'completed', completed.error); assert.equal(completed.remoteId, failed.remoteId);
  assert.equal(completed.prompt, 'original prompt'); assert.deepEqual(completed.parameters, failed.parameters); assert.deepEqual(completed.model, failed.model);
  assert.equal(media.submissions.length, 1);
  await assert.rejects(access(path.join(gateway.root, 'work', failed.id, 'image.partial')));
  assert.equal((await gateway.resume(failed.id, 'again-completed')).state, 'completed');
  assert.equal(downloads, 4);
}));

async function interruptedAccountImage(t: any, store: any) {
  await chmod(binary, 0o755);
  const gateway = gatewayFor(store); gateway.options.detect = async () => [];
  const media = mediaTransport(store.directory);
  let downloads = 0;
  const account = gateway.account = new OpenDesignAccount(store.directory, { binary, pollMs: 1, fetcher: media.fetcher,
    download: async (_url, init) => {
      downloads++;
      const offset = Number(new Headers(init.headers).get('range')?.match(/\d+/)?.[0] ?? 0);
      let pulled = false;
      return new Response(new ReadableStream({ pull(controller) {
        if (pulled) controller.error(new Error('fixture disconnect'));
        else { pulled = true; if (!offset) controller.enqueue(png.subarray(0, 32)); }
      } }), { status: offset ? 206 : 200, headers: { etag: '"original"', ...(offset ? { 'content-range': `bytes ${offset}-${png.length - 1}/${png.length}` } : {}) } });
    } });
  t.after(() => gateway.close()); await signIn(account, productionApi); await account.models(true);
  const api = new Phase1Service(store, pluginRoot, { origin: () => 'http://localhost:4173', nativeUrl: () => undefined,
    openProject: async () => {}, mutation: async task => task(), cancel: async () => {} });
  const queued = await api.call('openmotion_assets_use', { action: 'generate', model: 'account:fixture-image', modality: 'image', prompt: 'original prompt', requestId: 'interrupted-image' });
  const failed = await finish(store, queued.job.id);
  assert.equal(failed.state, 'failed'); assert.equal(failed.download?.receivedBytes, 32);
  return { gateway, account, api, failed, media, downloads: () => downloads, directory: path.join(gateway.root, 'work', failed.id) };
}

test('account image recovery replaces an output left before manifest commit using the complete verified download', t => fixture(async store => {
  const { gateway, media, api, failed, downloads, directory } = await interruptedAccountImage(t, store);
  // Reproduce a crash after the image and final-name output reached disk, before outputs.json.
  const checkpoint = { assetId: 'fixture-asset', size: png.length, mime: 'image/png', bytes: png.length,
    sha256: createHash('sha256').update(png).digest('hex'), etag: '"original"' };
  await writeFile(path.join(directory, 'image.partial'), png);
  await writeFile(path.join(directory, 'image-download.json'), JSON.stringify(checkpoint));
  await writeFile(path.join(directory, `${failed.id}-1.png`), png);
  await writeFile(path.join(gateway.root, 'jobs', failed.id + '.json'), JSON.stringify({ ...failed, state: 'running', workerPid: 2147483647 }));
  await gateway.tick();
  assert.equal((await gateway.getJob(failed.id)).phase, 'interrupted');
  assert.deepEqual(JSON.parse(await readFile(path.join(directory, 'image-download.json'), 'utf8')), checkpoint);
  await assert.rejects(access(path.join(directory, 'outputs.json')));
  const before = downloads();
  await api.call('openmotion_assets_use', { action: 'resume', jobId: failed.id, requestId: 'resume-complete-download' });
  const completed = await finish(store, failed.id);
  assert.equal(completed.state, 'completed', completed.error); assert.equal(completed.remoteId, failed.remoteId);
  assert.equal(downloads(), before, 'the verified complete download needs no new transfer');
  assert.equal(media.submissions.length, 1);
  const result = await new AssetLibrary(store).resolve(completed.libraryAssets![0]);
  assert.deepEqual(await readFile(result.filename), png);
  await assert.rejects(access(directory));
}));

test('cancelling a queued account image recovery removes partial files despite a prior started attempt', t => fixture(async store => {
  const { gateway, media, api, failed, downloads, directory } = await interruptedAccountImage(t, store);
  assert(failed.startedAt); assert.equal(failed.workerPid, process.pid);
  await access(path.join(directory, 'image.partial')); await access(path.join(directory, 'image-download.json'));
  await api.call('openmotion_assets_use', { action: 'resume', jobId: failed.id, requestId: 'resume-then-cancel' });
  assert.equal((await gateway.getJob(failed.id)).state, 'queued');
  const before = downloads();
  await api.call('openmotion_assets_use', { action: 'cancel', jobId: failed.id });
  await assert.rejects(access(directory));
  await api.call('openmotion_assets_use', { action: 'cancel', jobId: failed.id });
  await gateway.tick();
  const restarted = new ModelGateway(store); t.after(() => restarted.close());
  assert.equal((await restarted.cancel(failed.id)).state, 'cancelled'); await restarted.tick();
  assert.equal(restarted.active.size, 0); assert.equal(gateway.active.size, 0);
  assert.equal(downloads(), before);
  assert.equal(media.submissions.length, 1);
  await assert.rejects(access(directory));
}));

test('account video and speech recovery resumes polling the original HTTP task without resubmitting', t => fixture(async store => {
  await chmod(binary, 0o755);
  const gateway = gatewayFor(store); gateway.options.detect = async () => [];
  const media = mediaTransport(store.directory);
  const account = gateway.account = new OpenDesignAccount(store.directory, { binary, pollMs: 1, fetcher: media.fetcher, download: media.download });
  t.after(() => gateway.close());
  await signIn(account, productionApi); await account.models(true);
  const api = new Phase1Service(store, pluginRoot, { origin: () => 'http://localhost:4173', nativeUrl: () => undefined,
    openProject: async () => {}, mutation: async task => task(), cancel: async () => {} });

  // Video fails during task polling with 502, then resumes without submitting a second task.
  await writeFile(path.join(account.home, 'fixture-mode'), 'media-get-502');
  const queuedVideo = await api.call('openmotion_assets_use', { action: 'generate', model: 'account:fixture-video', modality: 'video', prompt: 'ocean waves', requestId: 'resume-account-video' });
  const failedVideo = await finish(store, queuedVideo.job.id);
  assert.equal(failedVideo.state, 'failed');
  assert.equal(failedVideo.remoteId, 'fixture-task-1');
  assert.equal(media.submissions.length, 1);
  await writeFile(path.join(account.home, 'fixture-mode'), '');
  await api.call('openmotion_assets_use', { action: 'resume', jobId: failedVideo.id, requestId: 'resume-account-video-retry' });
  const resumedVideo = await finish(store, failedVideo.id);
  assert.equal(resumedVideo.state, 'completed', resumedVideo.error);
  assert.equal(resumedVideo.remoteId, 'fixture-task-1');
  assert.equal(media.submissions.length, 1, 'video resume must not resubmit');

  // Speech fails during task polling with 502, then resumes without submitting a second task.
  await writeFile(path.join(account.home, 'fixture-mode'), 'media-get-502');
  const queuedSpeech = await api.call('openmotion_assets_use', { action: 'generate', model: 'account:fixture-audio', modality: 'audio', prompt: 'hello world', parameters: { voice: 'test-voice' }, requestId: 'resume-account-speech' });
  const failedSpeech = await finish(store, queuedSpeech.job.id);
  assert.equal(failedSpeech.state, 'failed');
  assert.equal(failedSpeech.remoteId, 'fixture-task-2');
  assert.equal(media.submissions.length, 2);
  await writeFile(path.join(account.home, 'fixture-mode'), '');
  await api.call('openmotion_assets_use', { action: 'resume', jobId: failedSpeech.id, requestId: 'resume-account-speech-retry' });
  const resumedSpeech = await finish(store, failedSpeech.id);
  assert.equal(resumedSpeech.state, 'completed', resumedSpeech.error);
  assert.equal(resumedSpeech.remoteId, 'fixture-task-2');
  assert.equal(media.submissions.length, 2, 'speech resume must not resubmit');
}));

test('account video 302 redirect works with real Node fetch without leaking Authorization, and expired/CDN-401 errors classify accurately', t => fixture(async store => {
  const { createServer } = await import('node:http');
  const { resumableJob } = await import('../shared/gateway.ts');
  const mp4 = await mediaBytes('video');
  const cdnAuthHeaders: Array<string | undefined> = [];
  let mode: 'redirect' | 'expired-status' | 'expired-content' | 'cdn-401' = 'redirect';
  const server = createServer((req, res) => {
    if (req.url === '/cdn/video.mp4') {
      cdnAuthHeaders.push(req.headers.authorization);
      if (mode === 'cdn-401') {
        res.writeHead(401, { 'content-type': 'text/plain' });
        res.end('expired signed cdn url');
        return;
      }
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': String(mp4.length) });
      res.end(mp4);
      return;
    }
    if (req.url === '/api/v1/media/videos/tasks' && req.method === 'POST') {
      res.writeHead(202, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ task_id: 'vt_real_1', status: 'queued' }));
      return;
    }
    if (req.url === '/api/v1/media/videos/tasks/vt_real_1' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ task_id: 'vt_real_1', model: 'wan-2.7', status: mode === 'expired-status' ? 'expired' : 'succeeded' }));
      return;
    }
    if (req.url === '/api/v1/media/videos/tasks/vt_real_1/content' && req.method === 'GET') {
      assert.equal(req.headers.authorization, 'Bearer test-control');
      if (mode === 'expired-content') {
        res.writeHead(410, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 'video_content_expired' } }));
        return;
      }
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      res.writeHead(302, { location: `http://127.0.0.1:${port}/cdn/video.mp4` });
      res.end();
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  t.after(() => server.close());
  const port = (server.address() as { port: number }).port;
  const localOrigin = `http://127.0.0.1:${port}`;

  // Route productionApi requests to the local HTTP server through REAL Node global fetch (preserving redirect: 'manual' semantics).
  const realFetch: Fetcher = (input, init) => fetch(String(input).replace('https://amr-api.open-design.ai', localOrigin), init);
  const account = new OpenDesignAccount(store.directory, {
    pollMs: 1,
    fetcher: realFetch,
    download: (url, init) => fetch(url, init),
    run: async () => { throw new Error('unexpected connector call'); },
  });
  t.after(() => account.close());
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(account.root, 'session.json'), JSON.stringify({ id: 'sess-redirect' }));
  await writeFile(path.join(account.home, 'config.json'), JSON.stringify({
    profiles: { prod: { apiUrl: productionApi, user: { id: 'u1' }, controlKey: 'test-control', controlKeyId: 'key-1', runtimeKey: 'test-rt' } },
  }));
  const model = { id: 'account:wan-2.7', provider: 'account', modelId: 'wan-2.7', label: 'Wan 2.7', modality: 'video' as const, mode: 'text-to-video', source: 'live' as const };
  const baseJob = { id: randomUUID(), model, modality: 'video' as const, prompt: 'waves', providerOrigin: 'sess-redirect', parameters: {} } as any;

  // 1. Real fetch handles 302 with redirect: 'manual' and never sends Authorization to the CDN target.
  const [bytes] = await account.generate(baseJob, store.directory, new AbortController().signal, async () => {});
  assert.deepEqual(bytes, mp4);
  assert.deepEqual(cdnAuthHeaders, [undefined]);

  // 2. CDN 401 maps to resultUnreadable with errorSource='download', NOT resultUnauthorized.
  mode = 'cdn-401';
  await assert.rejects(
    account.generate({ ...baseJob, remoteId: 'vt_real_1' }, store.directory, new AbortController().signal, async () => {}),
    (err: any) => err.message.includes('result could not be read') && err.status === 401 && err.errorSource === 'download',
  );

  // 3. AMR 410 video_content_expired marks remoteTerminal so the job is no longer resumable.
  mode = 'expired-content';
  let terminalFlag = false;
  let capturedCode: string | undefined;
  await assert.rejects(
    account.generate(
      { ...baseJob, remoteId: 'vt_real_1' },
      store.directory,
      new AbortController().signal,
      async () => {},
      undefined,
      [],
      async (data, terminal) => { terminalFlag = Boolean(terminal); capturedCode = (data as any)?.error?.code; },
    ),
    (err: any) => err.message.includes('Account media task failed') && err.upstreamCode === 'video_content_expired',
  );
  assert.equal(terminalFlag, true);
  assert.equal(capturedCode, 'video_content_expired');
  assert.equal(resumableJob({ ...baseJob, state: 'failed', remoteId: 'vt_real_1', remoteTerminal: terminalFlag }), false);

  // 4. Task status 'expired' also marks remoteTerminal.
  mode = 'expired-status';
  terminalFlag = false;
  await assert.rejects(
    account.generate(
      { ...baseJob, remoteId: 'vt_real_1' },
      store.directory,
      new AbortController().signal,
      async () => {},
      undefined,
      [],
      async (_data, terminal) => { terminalFlag = Boolean(terminal); },
    ),
    (err: any) => err.message.includes('Account media task failed') && err.upstreamCode === 'video_content_expired',
  );
  assert.equal(terminalFlag, true);
}));

test('switching OpenDesign account during reference upload aborts before submitting a paid POST', t => fixture(async store => {
  const refPath = path.join(store.directory, 'ref.png');
  await writeFile(refPath, png);
  let submitPosts = 0;
  let switched = false;
  const account = new OpenDesignAccount(store.directory, {
    pollMs: 1,
    fetcher: (async (input: any, init: any = {}) => {
      const url = String(input), method = (init.method ?? 'GET').toUpperCase();
      if (url.startsWith('https://storage.example/')) {
        // Simulate another workspace signing in as a different user while the reference upload is in flight.
        if (!switched) {
          switched = true;
          await writeFile(path.join(account.root, 'session.json'), JSON.stringify({ id: 'sess-account-B' }));
          await writeFile(path.join(account.home, 'config.json'), JSON.stringify({
            profiles: { prod: { apiUrl: productionApi, user: { id: 'user-B' }, controlKey: 'key-B', controlKeyId: 'key-id-B', runtimeKey: 'rt-B' } },
          }));
        }
        return new Response(null, { status: 200 });
      }
      if (url.endsWith('/uploads')) return Response.json({ asset_id: 'upload-1', upload_url: 'https://storage.example/1' });
      if (url.endsWith('/uploads/upload-1/commit')) return Response.json({ status: 'ready' });
      if (method === 'POST' && url.endsWith('/videos/tasks')) {
        submitPosts++;
        return Response.json({ task_id: 'should-not-happen' });
      }
      throw new Error(`unexpected request: ${method} ${url}`);
    }) as Fetcher,
    run: async () => { throw new Error('unexpected connector call'); },
  });
  t.after(() => account.close());
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(account.root, 'session.json'), JSON.stringify({ id: 'sess-account-A' }));
  await writeFile(path.join(account.home, 'config.json'), JSON.stringify({
    profiles: { prod: { apiUrl: productionApi, user: { id: 'user-A' }, controlKey: 'key-A', controlKeyId: 'key-id-A', runtimeKey: 'rt-A' } },
  }));
  const model = { id: 'account:wan-2.7', provider: 'account', modelId: 'wan-2.7', label: 'Wan 2.7', modality: 'video' as const, mode: 'text-to-video', source: 'live' as const, maxInputImages: 1 };
  const job = { id: randomUUID(), model, modality: 'video' as const, prompt: 'walk forward', providerOrigin: 'sess-account-A', parameters: {} } as any;
  await assert.rejects(
    account.generate(job, store.directory, new AbortController().signal, async () => {}, refPath, [{ file: refPath, mimeType: 'image/png', bytes: png.length }]),
    /Account changed; the queued task was not submitted/,
  );
  assert.equal(submitPosts, 0, 'paid POST must never fire after an account switch during upload');

  // Switching account inside the `submitting` progress callback must also abort before dispatching POST.
  await writeFile(path.join(account.root, 'session.json'), JSON.stringify({ id: 'sess-account-A' }));
  await writeFile(path.join(account.home, 'config.json'), JSON.stringify({
    profiles: { prod: { apiUrl: productionApi, user: { id: 'user-A' }, controlKey: 'key-A', controlKeyId: 'key-id-A', runtimeKey: 'rt-A' } },
  }));
  await assert.rejects(
    account.generate(
      job,
      store.directory,
      new AbortController().signal,
      async phase => {
        if (phase === 'submitting') {
          await writeFile(path.join(account.root, 'session.json'), JSON.stringify({ id: 'sess-account-C' }));
          await writeFile(path.join(account.home, 'config.json'), JSON.stringify({
            profiles: { prod: { apiUrl: productionApi, user: { id: 'user-C' }, controlKey: 'key-C', controlKeyId: 'key-id-C', runtimeKey: 'rt-C' } },
          }));
        }
      },
    ),
    /Account changed; the queued task was not submitted/,
  );
  assert.equal(submitPosts, 0, 'paid POST must never fire after an account switch during submitting');
  await assert.rejects(
    account.generate({ ...job, providerOrigin: 'sess-account-C', parameters: { images: ['raw-asset-id'] } }, store.directory, new AbortController().signal, async () => {}),
    /pinned references/,
  );
  assert.equal(submitPosts, 0, 'raw parameters.images must be rejected on account route');
}));

test('production account media discovery fetches /api/v1/media/models directly via HTTP and forwards native model parameters without CLI allowlist blocking', t => fixture(async store => {
  const submits: Array<{ endpoint: string; body: Record<string, unknown> }> = [];
  const cliCalls: string[][] = [];
  const account = new OpenDesignAccount(store.directory, {
    pollMs: 1,
    fetcher: (async (input: any, init: any = {}) => {
      const url = String(input), method = (init.method ?? 'GET').toUpperCase();
      assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer prod-control-key');
      if (method === 'GET' && url === 'https://amr-api.open-design.ai/api/v1/media/models?include_audio=true') {
        return Response.json({
          models: [
            { model: 'future-video-v2', kind: 'video', enabled: true, capabilities: { durations: [4, 6], ratios: ['16:9'] } },
            { model: 'elevenlabs-sound-v3', kind: 'audio_sound_effects', enabled: true, capabilities: {} },
          ],
        });
      }
      if (method === 'POST' && url === 'https://amr-api.open-design.ai/api/v1/media/videos/tasks') {
        submits.push({ endpoint: '/videos/tasks', body: JSON.parse(String(init.body)) });
        return Response.json({ task_id: 'vt_future_1', status: 'queued' }, { status: 202 });
      }
      if (method === 'GET' && url === 'https://amr-api.open-design.ai/api/v1/media/videos/tasks/vt_future_1') {
        return Response.json({ task_id: 'vt_future_1', model: 'future-video-v2', status: 'succeeded' });
      }
      if (method === 'GET' && url === 'https://amr-api.open-design.ai/api/v1/media/videos/tasks/vt_future_1/content') {
        return new Response(await mediaBytes('video'), { status: 200 });
      }
      throw new Error(`unexpected HTTP call: ${method} ${url}`);
    }) as Fetcher,
    run: async args => {
      cliCalls.push(args);
      if (args[0] === 'model') return JSON.stringify({ source: 'remote', data: [{ id: 'gpt-text', enabled: true }] });
      throw new Error(`media discovery/generation must not call vela CLI: ${args.join(' ')}`);
    },
  });
  t.after(() => account.close());
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(account.root, 'session.json'), JSON.stringify({ id: 'sess-prod-http' }));
  await writeFile(path.join(account.home, 'config.json'), JSON.stringify({
    profiles: {
      prod: {
        apiUrl: 'https://amr-api.open-design.ai',
        user: { id: 'u-prod' },
        controlKey: 'prod-control-key',
        controlKeyId: 'prod-key-id',
        runtimeKey: 'prod-rt-key',
      },
    },
  }));
  const all = await account.models(true);
  assert.deepEqual(cliCalls, [['model', 'list', '--all', '--format', 'json']], 'media catalog must bypass vela media models');
  assert.ok(all.some(m => m.id === 'account:future-video-v2' && m.kind === 'video'));
  assert.ok(all.some(m => m.id === 'account:elevenlabs-sound-v3' && m.kind === 'audio' && m.mode === 'text-to-audio'));
  const futureModel = (await account.mediaModels()).find(m => m.id === 'account:future-video-v2')!;
  await account.generate(
    { id: randomUUID(), model: futureModel, modality: 'video', prompt: 'sunset drone', providerOrigin: 'sess-prod-http', parameters: { duration: 4, seed: 42, camera_fixed: true } } as any,
    store.directory,
    new AbortController().signal,
    async () => {},
  );
  assert.deepEqual(submits, [{ endpoint: '/videos/tasks', body: { duration: 4, seed: 42, camera_fixed: true, model: 'future-video-v2', prompt: 'sunset drone' } }]);
}));

test('non-production or omitted apiUrl aligns controlAccess, media discovery, and generation without advertising un-generatable media models', t => fixture(async store => {
  const httpCalls: string[] = [];
  const cliCalls: string[][] = [];
  const account = new OpenDesignAccount(store.directory, {
    pollMs: 1,
    fetcher: (async (input: any) => {
      httpCalls.push(String(input));
      throw new Error(`non-production profile must not call direct media HTTP: ${String(input)}`);
    }) as Fetcher,
    run: async args => {
      cliCalls.push(args);
      if (args[0] === 'model') return JSON.stringify({ source: 'remote', data: [{ id: 'gpt-text', enabled: true }] });
      throw new Error(`non-production profile must not call CLI media commands: ${args.join(' ')}`);
    },
  });
  t.after(() => account.close());
  await mkdir(account.home, { recursive: true });
  await writeFile(path.join(account.root, 'session.json'), JSON.stringify({ id: 'sess-custom' }));
  // Seed a stale cached models.json containing a media model to verify cached reads also suppress media models.
  await writeFile(path.join(account.root, 'models.json'), JSON.stringify([
    { id: 'account:gpt-text', provider: 'account', modelId: 'gpt-text', label: 'gpt-text', kind: 'text', enabled: true, source: 'live' },
    { id: 'account:stale-image', provider: 'account', modelId: 'stale-image', label: 'Stale Image', kind: 'image', enabled: true, source: 'live', mode: 'text-to-image' },
  ]));

  for (const apiUrl of ['https://amr-api.example.test', '', undefined]) {
    const profile = {
      ...(apiUrl !== undefined ? { apiUrl } : {}),
      user: { id: 'u-custom' },
      controlKey: 'custom-control-key',
      controlKeyId: 'custom-key-id',
      runtimeKey: 'custom-rt-key',
    };
    await writeFile(path.join(account.home, 'config.json'), JSON.stringify({ profiles: { prod: profile } }));
    assert.equal(await account.controlAccess(), undefined, `controlAccess must be undefined for apiUrl=${String(apiUrl)}`);
    const cached = await account.models(false);
    assert.deepEqual(cached.map(m => m.id), ['account:gpt-text'], `cached models must exclude media and builtin audio for apiUrl=${String(apiUrl)}`);
    const refreshed = await account.models(true);
    assert.deepEqual(refreshed.map(m => m.id), ['account:gpt-text'], `refreshed models must exclude media and builtin audio for apiUrl=${String(apiUrl)}`);
    assert.deepEqual(await account.mediaModels(), [], `mediaModels must be empty for apiUrl=${String(apiUrl)}`);
    await assert.rejects(
      account.generate(
        {
          id: randomUUID(),
          model: { id: 'account:wan-2.7', provider: 'account', modelId: 'wan-2.7', label: 'Wan 2.7', modality: 'video', mode: 'text-to-video', source: 'live' },
          modality: 'video',
          prompt: 'ocean waves',
          providerOrigin: 'sess-custom',
          parameters: {},
        } as any,
        store.directory,
        new AbortController().signal,
        async () => {},
      ),
      /Your OpenDesign sign-in is no longer accepted/,
    );
  }
  assert.deepEqual(httpCalls, []);
  assert.deepEqual(cliCalls, [
    ['model', 'list', '--all', '--format', 'json'],
    ['model', 'list', '--all', '--format', 'json'],
    ['model', 'list', '--all', '--format', 'json'],
  ]);
}));

test('AccountRequestError classifies local CLI flag errors as invalid requests rather than connection failures', () => {
  const cases = [
    'Error: if any flags in the group [aspect-ratio resolution] are set they must all be set; missing [aspect-ratio]\n',
    'Error: if any flags in the group [size aspect-ratio] are set none of the others can be; [aspect-ratio size] were all set\n',
    'Error: unknown flag: --bad-flag\n',
    'Error: invalid argument "abc" for "--duration" flag: strconv.ParseInt: parsing "abc": invalid syntax\n',
    'Error: required flag(s) "model" not set\n',
  ];
  for (const stderr of cases) {
    const error = new AccountRequestError(stderr);
    assert.equal(error.status, undefined, stderr);
    assert.equal(error.code, undefined, stderr);
    assert.equal(error.message, 'OpenDesign rejected this request for the selected model. Choose another model or change the options, then try again.', stderr);
  }
  const connection = new AccountRequestError('spawn failed');
  assert.equal(connection.message, 'OpenDesign account request failed. Check your connection and sign in again if needed.');
});

test('account video first-frame uploads via HTTP as role=first_frame, accepts >2 MiB PNGs, and rejects >30 MiB references before queueing', t => fixture(async store => {
  await chmod(binary, 0o755);
  const gateway = gatewayFor(store); gateway.options.detect = async () => [];
  const media = mediaTransport(store.directory);
  const account = gateway.account = new OpenDesignAccount(store.directory, { binary, pollMs: 1, fetcher: media.fetcher, download: media.download });
  t.after(() => gateway.close());
  await signIn(account, productionApi); await account.models(true);
  const api = new Phase1Service(store, pluginRoot, { origin: () => 'http://localhost:4173', nativeUrl: () => undefined,
    openProject: async () => {}, mutation: async task => task(), cancel: async () => {} });
  const models = (await gateway.listModels({ provider: 'account', modality: 'video' })).models;
  assert.equal(models.find(m => m.modelId === 'fixture-i2v')?.maxInputImages, 1);
  assert.equal(models.find(m => m.modelId === 'fixture-video')?.maxInputImages, undefined);

  const source = path.join(store.directory, 'first-frame.png'); await writeFile(source, png);
  const frame = await new AssetLibrary(store).importFile(source, { requestId: 'account-first-frame', name: 'First Frame' });
  const reference = { assetId: frame.id, versionId: frame.currentVersionId };
  const queued = await api.call('openmotion_assets_use', {
    action: 'generate', requestId: 'account-video-i2v', model: 'account:fixture-i2v', modality: 'video', prompt: 'slow camera push', references: [reference],
  });
  const completed = await finish(store, queued.job.id);
  assert.equal(completed.state, 'completed', completed.error);
  const call = media.submissions.at(-1)!;
  assert.equal(call.endpoint, '/videos/tasks');
  assert.deepEqual(call.body, { model: 'fixture-i2v', prompt: 'slow camera push', images: [{ asset_id: 'upload-1', role: 'first_frame' }] });
  assert.deepEqual(media.uploads[0].bytes, png);

  // Reference > 2 MiB (e.g., 2K PNG) is accepted and uploaded smoothly via OpenDesign account.
  const { crc32 } = await import('node:zlib');
  const buildSizedPng = (extraBytes: number) => {
    const textType = Buffer.from('tEXt'), textPayload = Buffer.alloc(extraBytes, 0x61);
    const length = Buffer.alloc(4); length.writeUInt32BE(textPayload.length, 0);
    const checksum = Buffer.alloc(4); checksum.writeUInt32BE(crc32(Buffer.concat([textType, textPayload])), 0);
    return Buffer.concat([png.subarray(0, png.length - 12), length, textType, textPayload, checksum, png.subarray(png.length - 12)]);
  };
  const mediumPng = buildSizedPng(2 * 1024 * 1024 + 16);
  const mediumPath = path.join(store.directory, 'medium-2k.png');
  await writeFile(mediumPath, mediumPng);
  const medium = await new AssetLibrary(store).importFile(mediumPath, { requestId: 'medium-ref', name: 'Medium 2K' });
  const mediumRef = { assetId: medium.id, versionId: medium.currentVersionId };
  const queuedMedium = await api.call('openmotion_assets_use', {
    action: 'generate', requestId: 'account-medium-edit', model: 'account:fixture-image', modality: 'image', prompt: 'edit 2k', references: [mediumRef],
  });
  const completedMedium = await finish(store, queuedMedium.job.id);
  assert.equal(completedMedium.state, 'completed', completedMedium.error);
  assert.equal(media.submissions.length, 2);

  // Source reference > 30 MiB is rejected before queueing for OpenDesign account providers.
  const oversizedPng = buildSizedPng(30 * 1024 * 1024 + 64);
  const oversizedPath = path.join(store.directory, 'oversized-30mib.png');
  await writeFile(oversizedPath, oversizedPng);
  const oversized = await new AssetLibrary(store).importFile(oversizedPath, { requestId: 'oversized-ref', name: 'Oversized' });
  const oversizedRef = { assetId: oversized.id, versionId: oversized.currentVersionId };
  await assert.rejects(
    api.call('openmotion_assets_use', { action: 'generate', requestId: 'account-too-large', model: 'account:fixture-image', modality: 'image', prompt: 'edit', references: [oversizedRef] }),
    /30 MiB OpenDesign limit/,
  );
  await assert.rejects(
    api.call('openmotion_assets_use', { action: 'generate', requestId: 'account-i2v-too-large', model: 'account:fixture-i2v', modality: 'video', prompt: 'animate', references: [oversizedRef] }),
    /30 MiB OpenDesign limit/,
  );
  assert.equal(media.submissions.length, 2);
}));

test('the account directory is per user, except for temporary workspaces and an explicit APP_ACCOUNT_DIR', () => {
  assert.equal(sharedAccountDirectory('darwin', {}, '/synthetic/account-holder'), '/synthetic/account-holder/Library/Application Support/OpenDesign/account');
  assert.equal(sharedAccountDirectory('win32', { LOCALAPPDATA: 'C:\\Profile\\AppData\\Local' }, 'C:\\Profile'), 'C:\\Profile\\AppData\\Local\\OpenDesign\\account');
  assert.equal(sharedAccountDirectory('win32', {}, 'C:\\Profile'), 'C:\\Profile\\AppData\\Local\\OpenDesign\\account');
  assert.equal(sharedAccountDirectory('linux', {}, '/synthetic/account-holder'), '/synthetic/account-holder/.local/share/OpenDesign/account');
  assert.equal(sharedAccountDirectory('linux', { XDG_DATA_HOME: '/data/xdg' }, '/synthetic/account-holder'), '/data/xdg/OpenDesign/account');
  const env = { ...process.env }; delete env.APP_ACCOUNT_DIR;
  // Workspaces selected by different installations, channels or APP_DATA_DIR values share one sign-in.
  const workspace = path.join(path.dirname(fileURLToPath(import.meta.url)), 'never-created-workspace');
  assert.equal(accountDirectory(workspace, env), sharedAccountDirectory(process.platform, env));
  assert.equal(accountDirectory(path.join(workspace, '-dev'), env), sharedAccountDirectory(process.platform, env));
  assert.equal(accountDirectory(path.join(tmpdir(), 'motion-scratch'), env), path.join(path.resolve(tmpdir()), 'motion-scratch', 'account'));
  assert.equal(accountDirectory(workspace, { ...env, APP_ACCOUNT_DIR: '/srv/motion/account' }), path.resolve('/srv/motion/account'));
});

const restoredSharedAccount = new WeakSet<object>();
/** Points every workspace created in this test at one account directory, as the per-user default does outside tests. */
function sharedAccount(t: { after: (fn: () => void) => void }, directory: string) {
  if (!restoredSharedAccount.has(t)) {
    restoredSharedAccount.add(t);
    const previous = process.env.APP_ACCOUNT_DIR;
    t.after(() => { if (previous === undefined) delete process.env.APP_ACCOUNT_DIR; else process.env.APP_ACCOUNT_DIR = previous; });
  }
  process.env.APP_ACCOUNT_DIR = directory;
}

test('workspaces with different data directories share one sign-in, catalogue and sign-out', t => fixture(async store => {
  await chmod(binary, 0o755);
  sharedAccount(t, path.join(store.directory, 'shared-account'));
  const studio = new OpenDesignAccount(path.join(store.directory, 'studio-data'), { binary }); t.after(() => studio.close());
  const agent = new OpenDesignAccount(path.join(store.directory, 'agent-data'), { binary }); t.after(() => agent.close());
  assert.equal(studio.home, agent.home);
  assert.equal((await agent.summary()).state, 'signed-out');
  await signIn(studio);
  // The Agent host's workspace was never signed in, yet it sees the account and its catalogue without another sign-in.
  assert.equal((await agent.summary()).state, 'signed-in');
  assert.equal(await agent.identity(), await studio.identity());
  assert.deepEqual(await agent.models(), await studio.models());
  await assert.rejects(stat(path.join(store.directory, 'agent-data', 'account')), { code: 'ENOENT' });
  assert.equal((await agent.logout()).state, 'signed-out');
  assert.equal((await studio.summary()).state, 'signed-out');
  assert.deepEqual(await studio.models(), []);
}));

test('a workspace sign-in from before the shared directory moves there once and is not restored after sign-out', t => fixture(async store => {
  await chmod(binary, 0o755);
  const first = path.join(store.directory, 'first-data'), second = path.join(store.directory, 'second-data'), shared = path.join(store.directory, 'shared-account');
  // Earlier releases kept the credentials, session and catalogue in each workspace.
  const legacy = async (directory: string) => {
    sharedAccount(t, path.join(directory, 'account'));
    const account = new OpenDesignAccount(directory, { binary }); await signIn(account); const identity = await account.identity(); await account.close();
    return identity;
  };
  const third = path.join(store.directory, 'third-data');
  const firstIdentity = await legacy(first);
  await legacy(second); await legacy(third);
  sharedAccount(t, shared);
  const moved = new OpenDesignAccount(first, { binary }); t.after(() => moved.close());
  assert.equal((await moved.summary()).state, 'signed-in');
  assert.equal(await moved.identity(), firstIdentity);
  assert((await moved.models()).length > 0);
  assert.equal((await stat(path.join(shared, 'credentials', 'config.json'))).mode & 0o777, 0o600);
  for (const file of ['credentials/config.json', 'session.json', 'models.json']) await assert.rejects(stat(path.join(first, 'account', file)), { code: 'ENOENT' });
  // A second workspace finds the shared account signed in: it keeps that account and drops its own copy.
  const other = new OpenDesignAccount(second, { binary }); t.after(() => other.close());
  assert.equal((await other.summary()).state, 'signed-in');
  assert.equal(await other.identity(), firstIdentity);
  await assert.rejects(stat(path.join(second, 'account', 'credentials', 'config.json')), { code: 'ENOENT' });
  await moved.logout();
  const restarted = new OpenDesignAccount(second, { binary }); t.after(() => restarted.close());
  assert.equal((await restarted.summary()).state, 'signed-out');
  // A workspace opened for the first time after the sign-out does not sign the computer in again with its old copy.
  const late = new OpenDesignAccount(third, { binary }); t.after(() => late.close());
  assert.equal((await late.summary()).state, 'signed-out');
  await assert.rejects(stat(path.join(third, 'account', 'credentials', 'config.json')), { code: 'ENOENT' });
  // A workspace that signed in after that sign-out (with an earlier release) still brings its sign-in along.
  const fourth = path.join(store.directory, 'fourth-data');
  const fourthIdentity = await legacy(fourth); sharedAccount(t, shared);
  const newer = new OpenDesignAccount(fourth, { binary }); t.after(() => newer.close());
  assert.equal((await newer.summary()).state, 'signed-in');
  assert.equal(await newer.identity(), fourthIdentity);
}));

test('a workspace whose account directory is the shared one under another spelling keeps its sign-in', t => fixture(async store => {
  await chmod(binary, 0o755);
  const workspace = path.join(store.directory, 'data');
  sharedAccount(t, path.join(workspace, 'account'));
  const original = new OpenDesignAccount(workspace, { binary }); await signIn(original); await original.close();
  await symlink(path.join(workspace, 'account'), path.join(store.directory, 'linked-account'));
  sharedAccount(t, path.join(store.directory, 'linked-account'));
  const linked = new OpenDesignAccount(workspace, { binary }); t.after(() => linked.close());
  assert.equal((await linked.summary()).state, 'signed-in');
  assert((await stat(path.join(workspace, 'account', 'credentials', 'config.json'))).isFile());
}));

test('a failed legacy migration keeps the workspace sign-in and leaves no shared marker behind', t => fixture(async store => {
  await chmod(binary, 0o755);
  const shared = path.join(store.directory, 'shared-account');
  const createLegacy = async (name: string) => {
    const directory = path.join(store.directory, name);
    sharedAccount(t, path.join(directory, 'account'));
    const account = new OpenDesignAccount(directory, { binary }); await signIn(account); const identity = await account.identity(); await account.close();
    return { directory, identity };
  };
  const first = await createLegacy('failed-first');
  // Replace models.json with a directory so copying fails after session.json has already been staged.
  const firstModels = path.join(first.directory, 'account', 'models.json');
  await rm(firstModels, { force: true });
  await mkdir(firstModels);

  sharedAccount(t, shared);
  const logs: string[] = [];
  const failed = new OpenDesignAccount(first.directory, { binary, log: line => logs.push(line) }); t.after(() => failed.close());
  assert.equal((await failed.summary()).state, 'signed-out');
  assert(logs.some(line => line.includes('could not be moved to the shared directory')));
  // No shared marker or temporary file is left behind, and the workspace still owns its only sign-in.
  await assert.rejects(stat(path.join(shared, 'session.json')), { code: 'ENOENT' });
  await assert.rejects(stat(path.join(shared, 'models.json')), { code: 'ENOENT' });
  await assert.rejects(stat(path.join(shared, 'credentials', 'config.json')), { code: 'ENOENT' });
  assert.deepEqual((await readdir(shared)).filter(name => name.endsWith('.tmp')), []);
  assert.deepEqual((await readdir(path.join(shared, 'credentials'))).filter(name => name.endsWith('.tmp')), []);
  assert((await stat(path.join(first.directory, 'account', 'credentials', 'config.json'))).isFile());
  assert((await stat(path.join(first.directory, 'account', 'session.json'))).isFile());

  // Once the transient copy failure is gone, the next start adopts the preserved workspace sign-in cleanly.
  await rm(firstModels, { recursive: true, force: true });
  const recovered = new OpenDesignAccount(first.directory, { binary }); t.after(() => recovered.close());
  assert.equal((await recovered.summary()).state, 'signed-in');
  assert.equal(await recovered.identity(), first.identity);
  assert.equal((await stat(path.join(shared, 'credentials', 'config.json'))).mode & 0o777, 0o600);
  await assert.rejects(stat(path.join(first.directory, 'account', 'credentials', 'config.json')), { code: 'ENOENT' });

  // A failed migration when the shared directory already has a sign-out marker preserves that marker and still recovers.
  await recovered.logout();
  const markerBefore = (await stat(path.join(shared, 'session.json'))).mtimeMs;
  await delay(25);
  const second = await createLegacy('failed-second');
  const secondModels = path.join(second.directory, 'account', 'models.json');
  await rm(secondModels, { force: true });
  await mkdir(secondModels);

  sharedAccount(t, shared);
  const failedAgain = new OpenDesignAccount(second.directory, { binary, log: () => {} }); t.after(() => failedAgain.close());
  assert.equal((await failedAgain.summary()).state, 'signed-out');
  assert.equal((await stat(path.join(shared, 'session.json'))).mtimeMs, markerBefore);
  await assert.rejects(stat(path.join(shared, 'credentials', 'config.json')), { code: 'ENOENT' });
  assert((await stat(path.join(second.directory, 'account', 'credentials', 'config.json'))).isFile());

  await rm(secondModels, { recursive: true, force: true });
  const recoveredAgain = new OpenDesignAccount(second.directory, { binary }); t.after(() => recoveredAgain.close());
  assert.equal((await recoveredAgain.summary()).state, 'signed-in');
  assert.equal(await recoveredAgain.identity(), second.identity);
  await assert.rejects(stat(path.join(second.directory, 'account', 'credentials', 'config.json')), { code: 'ENOENT' });
}));

test('Go account unlocks live AMR-entitled models like magi-2 while keeping un-entitled modalities gated and handling plan transitions', t => fixture(async store => {
  await chmod(binary, 0o755);
  const gateway = gatewayFor(store);
  gateway.options.detect = async () => [];
  gateway.options.pollMs = 10;

  let tier: 'free' | 'go' | 'plus' | 'pro' = 'go';
  let catalogFails = false;
  let catalogFetches = 0;
  const videoPosts: Array<Record<string, unknown>> = [];
  const mp4 = await mediaBytes('video');

  const fetcher: Fetcher = async (input, init = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    if (url === `${productionApi}/api/v1/workspaces`) return Response.json({ items: [] });
    if (url === `${productionApi}/api/v1/billing/summary`) {
      return Response.json({
        membershipTier: tier === 'free' ? null : tier,
        balanceUsd: tier === 'plus' || tier === 'pro' ? '12.50' : '0.00',
      });
    }
    if (url === `${productionApi}/api/v1/media/models?include_audio=true`) {
      catalogFetches++;
      if (catalogFails) return new Response('upstream error', { status: 500 });
      if (tier === 'free') return Response.json({ models: [] });
      if (tier === 'go') {
        return Response.json({
          models: [{
            model: 'magi-2',
            kind: 'video',
            enabled: true,
            capabilities: { max_input_images: 1, ratios: { values: ['16:9', '9:16', '1:1', 'adaptive'], default: '16:9' } },
          }],
        });
      }
      return Response.json({
        models: [
          { model: 'magi-2', kind: 'video', enabled: true, capabilities: { max_input_images: 1 } },
          { model: 'gpt-image-2.6-flare', kind: 'image', enabled: true, capabilities: { edits: true, max_input_images: 4 } },
        ],
      });
    }
    if (method === 'POST' && url === `${productionApi}/api/v1/media/videos/tasks`) {
      videoPosts.push(JSON.parse(String(init.body ?? '{}')));
      return Response.json({ task_id: 'vt_go_magi_1', status: 'queued', model: 'magi-2' }, { status: 202 });
    }
    if (method === 'GET' && url === `${productionApi}/api/v1/media/videos/tasks/vt_go_magi_1`) {
      return Response.json({ task_id: 'vt_go_magi_1', status: 'succeeded', model: 'magi-2' });
    }
    if (method === 'GET' && url === `${productionApi}/api/v1/media/videos/tasks/vt_go_magi_1/content`) {
      return new Response(null, { status: 302, headers: { location: 'https://cdn.example.invalid/go-magi2.mp4' } });
    }
    return new Response(`unexpected ${method} ${url}`, { status: 404 });
  };

  const download: Fetcher = async () => new Response(mp4, {
    status: 200,
    headers: { 'content-type': 'video/mp4', 'content-length': String(mp4.length), etag: '"go-magi-1"' },
  });

  const account = gateway.account = new OpenDesignAccount(store.directory, { binary, fetcher, download, pollMs: 10 });
  t.after(() => gateway.close());

  // 1. Initial sign-in as Go: magi-2 is live-entitled; builtin audio fallbacks are suppressed; image/audio remain gated.
  await signIn(account, productionApi);
  const status = await gateway.status();
  const accountProvider = status.providers.find(p => p.id === 'account')!;
  assert.equal(accountProvider.available, true);
  assert.equal(accountProvider.plan, 'go');
  assert.equal(accountProvider.mediaEntitlement, 'not-included');
  assert.deepEqual(accountProvider.entitledModelIds, ['account:magi-2']);

  const videoCap = status.capabilities.find(c => c.modality === 'video')!;
  const imageCap = status.capabilities.find(c => c.modality === 'image')!;
  const audioCap = status.capabilities.find(c => c.modality === 'audio')!;
  assert.equal(videoCap.available, true);
  assert.deepEqual(videoCap.modelIds, ['account:magi-2']);
  assert.equal(videoCap.selectedModelId, 'account:magi-2');
  assert.equal(imageCap.available, false);
  assert.deepEqual(imageCap.modelIds, []);
  assert.equal(audioCap.available, false);
  assert.deepEqual(audioCap.modelIds, []);

  // Builtin audio models remain discoverable for Sound Studio's upgrade card, but are never marked live/entitled on Go.
  const allAccountModels = await account.models();
  assert.equal(allAccountModels.filter(m => m.kind === 'audio').every(m => m.source === 'builtin'), true);

  // Stale saved video route (e.g. from a prior Pro plan) falls back to live-entitled account:magi-2.
  await gateway.connections.setDefault('video', 'account:seedance-2.5');
  const staleRouteStatus = await gateway.status();
  assert.equal(staleRouteStatus.capabilities.find(c => c.modality === 'video')?.selectedModelId, 'account:magi-2');

  // Modality-scoped inspect: video is ready (no upgrade prompt), while image & audio still return upgrade handoff + URL.
  const inspectVideo = await mediaUse(store, { action: 'inspect', modality: 'video' });
  assert.deepEqual(inspectVideo.settingsHandoff.arguments, { target: 'providers' });
  assert.equal(inspectVideo.upgrade, undefined);

  const inspectImage = await mediaUse(store, { action: 'inspect', modality: 'image' });
  assert.deepEqual(inspectImage.settingsHandoff.arguments, { target: 'providers', entry: 'agent_media_upgrade_go' });
  assert.ok(inspectImage.upgrade?.url);

  const inspectAudio = await mediaUse(store, { action: 'inspect', modality: 'audio' });
  assert.deepEqual(inspectAudio.settingsHandoff.arguments, { target: 'providers', entry: 'agent_media_upgrade_go' });
  assert.ok(inspectAudio.upgrade?.url);

  // Direct default video generation submits account:magi-2 over HTTP and completes.
  const job = await gateway.submit({ projectId: store.projectId, modality: 'video', prompt: 'Ocean cliff at dusk', idempotencyKey: 'go-magi2-run' });
  const done = await finish(store, job.id);
  assert.equal(done.state, 'completed');
  assert.equal(done.model.id, 'account:magi-2');
  assert.equal(videoPosts.length, 1);
  assert.equal(videoPosts[0].model, 'magi-2');

  // Omitted-model image generation stays rejected on Go.
  await assert.rejects(
    gateway.submit({ projectId: store.projectId, modality: 'image', prompt: 'Cup' }),
    /Selected model is unavailable/,
  );

  // 2. Restart persistence: a fresh OpenDesignAccount reuses verified catalogPlan='go' without redundant catalog fetches.
  const fetchesBeforeRestart = catalogFetches;
  const restarted = new OpenDesignAccount(store.directory, { binary, fetcher, download, pollMs: 10 });
  t.after(() => restarted.close());
  gateway.account = restarted;
  const restartedStatus = await gateway.status(false, { refreshAccount: true });
  assert.equal(catalogFetches, fetchesBeforeRestart, 'verified Go catalog does not refetch redundantly on restart');
  assert.deepEqual(restartedStatus.providers.find(p => p.id === 'account')?.entitledModelIds, ['account:magi-2']);

  // 3. Upgrade Go -> Plus across restart: persisted catalogPlan='go' triggers automatic catalog refresh.
  tier = 'plus';
  const afterUpgrade = new OpenDesignAccount(store.directory, { binary, fetcher, download, pollMs: 10 });
  t.after(() => afterUpgrade.close());
  gateway.account = afterUpgrade;
  const plusStatus = await gateway.status(false, { refreshAccount: true });
  assert.equal(catalogFetches, fetchesBeforeRestart + 1, 'Go -> Plus across restart refreshes catalog');
  assert.equal(plusStatus.providers.find(p => p.id === 'account')?.mediaEntitlement, 'included');
  assert.equal(plusStatus.capabilities.find(c => c.modality === 'image')?.available, true);

  // 4. Downgrade Plus -> Free -> Go: Free clears models, then Free -> Go re-syncs magi-2.
  tier = 'free';
  const freeStatus = await gateway.status(false, { refreshAccount: true });
  assert.equal(freeStatus.providers.find(p => p.id === 'account')?.entitledModelIds, undefined);
  assert.equal(freeStatus.capabilities.find(c => c.modality === 'video')?.available, false);

  tier = 'go';
  const backToGo = await gateway.status(false, { refreshAccount: true });
  assert.deepEqual(backToGo.providers.find(p => p.id === 'account')?.entitledModelIds, ['account:magi-2']);
  assert.equal(backToGo.capabilities.find(c => c.modality === 'video')?.available, true);

  // 5. Downgrade Pro -> Go while catalog fails: stale Pro models must never leak into entitledModelIds,
  // even if billing subsequently hits a transient 503 outage; recovery restores magi-2.
  tier = 'pro';
  await gateway.status(false, { refreshAccount: true });
  tier = 'go';
  catalogFails = true;
  const offlineDowngrade = await gateway.status(false, { refreshAccount: true });
  assert.equal(offlineDowngrade.providers.find(p => p.id === 'account')?.entitledModelIds, undefined);
  assert.equal(offlineDowngrade.capabilities.find(c => c.modality === 'video')?.available, false);
  assert.equal(offlineDowngrade.capabilities.find(c => c.modality === 'image')?.available, false);

  // Transient billing outage after confirmed downgrade must not unlock stale Pro rows.
  let billingFails = true;
  const baseFetcher = fetcher;
  account.options.fetcher = async (input, init) => {
    if (billingFails && String(input) === `${productionApi}/api/v1/billing/summary`) {
      return new Response('billing outage', { status: 503 });
    }
    return baseFetcher(input, init);
  };
  const duringOutage = await gateway.status(false, { refreshAccount: true });
  assert.equal(duringOutage.providers.find(p => p.id === 'account')?.mediaEntitlement, 'not-included');
  assert.equal(duringOutage.providers.find(p => p.id === 'account')?.entitledModelIds, undefined);
  assert.equal(duringOutage.capabilities.find(c => c.modality === 'image')?.available, false);
  billingFails = false;
  account.options.fetcher = baseFetcher;

  catalogFails = false;
  const recoveredGo = await gateway.status(false, { refreshAccount: true });
  assert.deepEqual(recoveredGo.providers.find(p => p.id === 'account')?.entitledModelIds, ['account:magi-2']);
  assert.equal(recoveredGo.capabilities.find(c => c.modality === 'video')?.available, true);
  assert.equal(recoveredGo.capabilities.find(c => c.modality === 'image')?.available, false);

  // Transient billing outage after a verified Go sync keeps built-in audio gated while preserving magi-2.
  billingFails = true;
  account.options.fetcher = async (input, init) => {
    if (billingFails && String(input) === `${productionApi}/api/v1/billing/summary`) {
      return new Response('billing outage', { status: 503 });
    }
    return baseFetcher(input, init);
  };
  const verifiedGoOutage = await gateway.status(false, { refreshAccount: true });
  assert.equal(verifiedGoOutage.providers.find(p => p.id === 'account')?.mediaEntitlement, 'not-included');
  assert.deepEqual(verifiedGoOutage.providers.find(p => p.id === 'account')?.entitledModelIds, ['account:magi-2']);
  assert.equal(verifiedGoOutage.capabilities.find(c => c.modality === 'video')?.available, true);
  assert.equal(verifiedGoOutage.capabilities.find(c => c.modality === 'audio')?.available, false);
  billingFails = false;
  account.options.fetcher = baseFetcher;

  // 6. Failed Go -> Plus catalog fetch retries automatically on the next Plus -> Plus refresh.
  tier = 'plus';
  catalogFails = true;
  await gateway.status(false, { refreshAccount: true });
  catalogFails = false;
  const retriedPlus = await gateway.status(false, { refreshAccount: true });
  assert.equal(retriedPlus.capabilities.find(c => c.modality === 'image')?.available, true);

  // 7. Cross-workspace coherence: another process downgrading Pro -> Go invalidates stale in-memory Pro cache here.
  const peer = new OpenDesignAccount(store.directory, { binary, fetcher: baseFetcher, download, pollMs: 10 });
  t.after(() => peer.close());
  tier = 'go';
  await peer.summary(true);
  // Existing gateway instance still had Plus models in memory; reading status must reload Go snapshot and never leak Plus image.
  const coherentStatus = await gateway.status(false, { refreshAccount: true });
  assert.deepEqual(coherentStatus.providers.find(p => p.id === 'account')?.entitledModelIds, ['account:magi-2']);
  assert.equal(coherentStatus.capabilities.find(c => c.modality === 'image')?.available, false);
}));

test('failed post-login billing read never binds a later downgraded plan to the sign-in Pro catalog', t => fixture(async store => {
  await chmod(binary, 0o755);
  const gateway = gatewayFor(store);
  gateway.options.detect = async () => [];
  let failBilling = true;
  let tier: 'pro' | 'go' = 'pro';
  const fetcher: Fetcher = async input => {
    const url = String(input);
    if (url === `${productionApi}/api/v1/workspaces`) return Response.json({ items: [] });
    if (url === `${productionApi}/api/v1/billing/summary`) {
      if (failBilling) return new Response('unavailable', { status: 500 });
      return Response.json({ membershipTier: tier, balanceUsd: tier === 'pro' ? '10.00' : '0.00' });
    }
    if (url === `${productionApi}/api/v1/media/models?include_audio=true`) {
      return Response.json({
        models: tier === 'pro'
          ? [{ model: 'magi-2', kind: 'video', enabled: true }, { model: 'gpt-image-2.6-flare', kind: 'image', enabled: true }]
          : [{ model: 'magi-2', kind: 'video', enabled: true }],
      });
    }
    return new Response(`unexpected ${url}`, { status: 404 });
  };
  const account = gateway.account = new OpenDesignAccount(store.directory, { binary, fetcher });
  t.after(() => gateway.close());

  await signIn(account, productionApi);
  // Billing failed during sign-in; user then downgrades to Go before the next successful billing read.
  failBilling = false;
  tier = 'go';
  const status = await gateway.status(false, { refreshAccount: true });
  assert.deepEqual(status.providers.find(p => p.id === 'account')?.entitledModelIds, ['account:magi-2']);
  assert.equal(status.capabilities.find(c => c.modality === 'image')?.available, false);
  assert.equal(status.capabilities.find(c => c.modality === 'video')?.available, true);
}));

test('Free and Go entitlement gate blocks all five submission routes, refreshes once before rejecting, preserves offline limits and exact replay', t => fixture(async store => {
  await chmod(binary, 0o755);
  const gateway = gatewayFor(store);
  gateway.options.detect = async () => [];
  let tier: 'free' | 'go' | 'plus' = 'free';
  let billingStatus: 200 | 503 | 401 = 200;
  let billingCalls = 0;
  const mediaPosts: Array<{ url: string; model?: string }> = [];

  const fetcher: Fetcher = async (input, init) => {
    const url = String(input);
    if (url === `${productionApi}/api/v1/workspaces`) return Response.json({ items: [] });
    if (url === `${productionApi}/api/v1/billing/summary`) {
      billingCalls += 1;
      if (billingStatus === 503) return new Response('billing unavailable', { status: 503 });
      if (billingStatus === 401) return Response.json({ error: 'invalid_api_key' }, { status: 401 });
      return Response.json({ membershipTier: tier === 'free' ? null : tier, balanceUsd: tier === 'plus' ? '10.00' : '0.00' });
    }
    if (url === `${productionApi}/api/v1/media/models?include_audio=true`) {
      if (tier === 'free') return Response.json({ models: [] });
      if (tier === 'go') {
        return Response.json({
          models: [{ model: 'magi-2', kind: 'video', enabled: true, capabilities: { max_input_images: 1, ratios: { values: ['16:9'], default: '16:9' } } }],
        });
      }
      return Response.json({
        models: [
          { model: 'fixture-image', kind: 'image', enabled: true, capabilities: { edits: true, max_input_images: 1 } },
          { model: 'magi-2', kind: 'video', enabled: true, capabilities: { max_input_images: 1, ratios: { values: ['16:9'], default: '16:9' } } },
          { model: 'elevenlabs-v3', kind: 'audio_tts', enabled: true },
        ],
      });
    }
    if (url.startsWith(`${productionApi}/api/v1/media/`) && init?.method === 'POST') {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      mediaPosts.push({ url, model: body.model });
      return Response.json({ task_id: `task-${mediaPosts.length}`, status: 'queued' }, { status: 202 });
    }
    return new Response(`unexpected ${url}`, { status: 404 });
  };

  const account = gateway.account = new OpenDesignAccount(store.directory, { binary, fetcher, pollMs: 10 });
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: task => task(),
    cancel: async (_pid, jobId) => ({ id: jobId, state: 'cancelled' }),
  });
  const server = createServer((req, res) => {
    void serverHandler(req, res, store, { studio: { alive: () => true } as any, runtimeRoot: pluginRoot });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await gateway.close();
  });

  await signIn(account, productionApi);
  assert.equal((await gateway.status()).providers.find(p => p.id === 'account')?.mediaEntitlement, 'not-included');

  // 1. Free user: all 5 submission entry points reject account:elevenlabs-v3 locally with 0 jobs and 0 upstream POSTs
  const httpGenRes = await fetch(`${baseUrl}/motion-api/generations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: baseUrl },
    body: JSON.stringify({
      projectId: store.projectId,
      model: 'account:elevenlabs-v3',
      modality: 'audio',
      mode: 'text-to-speech',
      prompt: 'Free speech blocked',
      idempotencyKey: 'entitle-http-gen-1',
    }),
  });
  assert.equal(httpGenRes.status, 400);
  assert.equal((await httpGenRes.json()).code, 'ACCOUNT_NOT_ENTITLED');

  const httpCapRes = await fetch(`${baseUrl}/motion-api/capabilities/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: baseUrl },
    body: JSON.stringify({
      model: 'account:elevenlabs-v3',
      modality: 'audio',
      mode: 'text-to-speech',
      prompt: 'Free raw cap blocked',
      requestId: 'entitle-http-cap-1',
    }),
  });
  assert.equal(httpCapRes.status, 400);
  assert.equal((await httpCapRes.json()).code, 'ACCOUNT_NOT_ENTITLED');

  await assert.rejects(
    phase1.call('openmotion_capability_run', {
      model: 'account:elevenlabs-v3',
      modality: 'audio',
      mode: 'text-to-speech',
      prompt: 'Free mcp cap blocked',
      requestId: 'entitle-mcp-cap-1',
    }),
    (err: any) => err?.code === 'ACCOUNT_NOT_ENTITLED' && /Selected model is unavailable/.test(err?.message ?? ''),
  );

  await assert.rejects(
    phase1.call('openmotion_assets_use', {
      action: 'generate',
      model: 'account:elevenlabs-v3',
      modality: 'audio',
      mode: 'text-to-speech',
      prompt: 'Free assets_use blocked',
      requestId: 'entitle-assets-use-1',
    }),
    (err: any) => err?.code === 'ACCOUNT_NOT_ENTITLED',
  );

  // Free preflight rejection path via openmotion_assets_use with capabilityId: single refresh, ACCOUNT_NOT_ENTITLED, 0 jobs/POSTs.
  const callsBeforePreflightReject = billingCalls;
  await assert.rejects(
    phase1.call('openmotion_assets_use', {
      action: 'generate',
      capabilityId: 'text-to-image',
      model: 'account:fixture-image',
      modality: 'image',
      prompt: 'Free assets_use preflight blocked',
      requestId: 'entitle-assets-use-preflight-1',
    }),
    (err: any) => err?.code === 'ACCOUNT_NOT_ENTITLED' && /^CAPABILITY_UNAVAILABLE:/.test(err?.message ?? ''),
  );
  assert.equal(billingCalls, callsBeforePreflightReject + 1, 'preflight rejection must refresh account billing at most once');
  assert.equal((await gateway.listJobs()).length, 0);
  assert.equal(mediaPosts.length, 0);

  await assert.rejects(
    phase1.call('openmotion_media_use', {
      action: 'generate',
      provider: 'account',
      model: 'elevenlabs-v3',
      projectId: store.projectId,
      modality: 'audio',
      mode: 'text-to-speech',
      prompt: 'Free media_use blocked',
      requestId: 'entitle-media-use-1',
    }),
    (err: any) => err?.code === 'ACCOUNT_NOT_ENTITLED',
  );

  // P1-1: /motion-api/phase1/call RPC bridge preserves ACCOUNT_NOT_ENTITLED and applied=false (not collapsed to TOOL_FAILED).
  const phase1BridgeRes = await fetch(`${baseUrl}/motion-api/phase1/call`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: baseUrl },
    body: JSON.stringify({
      name: 'openmotion_capability_run',
      arguments: {
        model: 'account:elevenlabs-v3',
        modality: 'audio',
        mode: 'text-to-speech',
        prompt: 'Free phase1 bridge blocked',
        requestId: 'entitle-phase1-bridge-1',
      },
    }),
  });
  const phase1BridgeBody = await phase1BridgeRes.json();
  assert.equal(phase1BridgeRes.status, 400);
  assert.equal(phase1BridgeBody.code, 'ACCOUNT_NOT_ENTITLED');
  assert.equal(phase1BridgeBody.applied, false);

  // P1-2: Named capabilityRun and preflight classify un-entitled live account:* models (absent from Free catalog) and bare modelIds
  // as CAPABILITY_UNAVAILABLE + ACCOUNT_NOT_ENTITLED, while mismatched-modality models stay CAPABILITY_MODEL_INCOMPATIBLE.
  await assert.rejects(
    phase1.call('openmotion_capability_run', {
      capabilityId: 'text-to-image',
      model: 'account:fixture-image',
      prompt: 'Free explicit un-entitled image',
      requestId: 'entitle-named-unentitled-1',
    }),
    (err: any) => err?.code === 'ACCOUNT_NOT_ENTITLED' && /^CAPABILITY_UNAVAILABLE:/.test(err?.message ?? ''),
  );
  await assert.rejects(
    phase1.call('openmotion_capability_run', {
      capabilityId: 'speech',
      model: 'byteplus-tts-2',
      prompt: 'Free bare audio model',
      requestId: 'entitle-named-bare-1',
    }),
    (err: any) => err?.code === 'ACCOUNT_NOT_ENTITLED' && /^CAPABILITY_UNAVAILABLE:/.test(err?.message ?? ''),
  );
  await assert.rejects(
    phase1.call('openmotion_capability_run', {
      capabilityId: 'text-to-image',
      model: 'account:byteplus-tts-2',
      prompt: 'Audio model on image capability',
      requestId: 'entitle-named-mismatch-1',
    }),
    (err: any) => err?.code === undefined && /^CAPABILITY_MODEL_INCOMPATIBLE:/.test(err?.message ?? ''),
  );

  // P1-4: Raw dryRun on non-account missing models or bare strings must not claim ACCOUNT_NOT_ENTITLED or hit billing.
  const callsBeforeNonAccountDryRun = billingCalls;
  for (const nonAccountModel of ['opendesign:nonexistent', 'nonexistent']) {
    await assert.rejects(
      phase1.call('openmotion_capability_run', {
        model: nonAccountModel,
        modality: 'image',
        prompt: 'Non-account dry run',
        dryRun: true,
      }),
      (err: any) => err?.code === undefined && /^CAPABILITY_UNAVAILABLE:/.test(err?.message ?? ''),
    );
  }
  assert.equal(billingCalls, callsBeforeNonAccountDryRun, 'raw dryRun on non-account models must not refresh account billing');

  // Saved default account route without explicit model is also blocked on Free.
  await gateway.connections.setDefault('audio', 'account:elevenlabs-v3');
  await assert.rejects(
    gateway.submit({ projectId: store.projectId, modality: 'audio', mode: 'text-to-speech', prompt: 'Default route blocked', idempotencyKey: 'entitle-route-1' }),
    (err: any) => err?.code === 'ACCOUNT_NOT_ENTITLED',
  );
  assert.equal((await gateway.listJobs()).length, 0);
  assert.equal(mediaPosts.length, 0);

  // 2. Transient 503 billing outage while confirmed Free MUST retain local ACCOUNT_NOT_ENTITLED rejection (never bypass).
  billingStatus = 503;
  const callsBeforeOutage = billingCalls;
  await assert.rejects(
    gateway.submit({ projectId: store.projectId, model: 'account:elevenlabs-v3', modality: 'audio', mode: 'text-to-speech', prompt: 'Offline outage blocked', idempotencyKey: 'entitle-outage-1' }),
    (err: any) => err?.code === 'ACCOUNT_NOT_ENTITLED',
  );
  assert.equal(billingCalls, callsBeforeOutage + 1, 'submit refreshes billing at most once before rejecting');
  assert.equal((await gateway.listJobs()).length, 0);
  assert.equal(mediaPosts.length, 0);
  billingStatus = 200;

  // 3. Upgrade Free -> Plus server-side WITHOUT manual inspect: submit(), named capabilityRun(), and preflightAssetCapabilityGenerate()
  //    each refresh once on demand and succeed immediately.
  tier = 'plus';
  const upgradedPreflight = await preflightAssetCapabilityGenerate(store, {
    capabilityId: 'text-to-image',
    model: 'account:fixture-image',
    modality: 'image',
    prompt: 'Upgraded preflight',
  });
  assert.equal(upgradedPreflight.model.id, 'account:fixture-image');

  // Flip back to cached Free, then upgrade server-side to Plus and test direct submit() auto-refresh.
  tier = 'free';
  await gateway.status(false, { refreshAccount: true });
  assert.equal((await gateway.status()).providers.find(p => p.id === 'account')?.mediaEntitlement, 'not-included');
  tier = 'plus';
  const upgradedJob = await gateway.submit({
    projectId: store.projectId,
    model: 'account:fixture-image',
    modality: 'image',
    prompt: 'Upgraded direct submit',
    idempotencyKey: 'entitle-upgrade-replay-1',
  });
  assert.equal(upgradedJob.state, 'queued');
  assert.equal(upgradedJob.model.id, 'account:fixture-image');

  // Also verify named capabilityRun and assets_use(capabilityId) auto-refresh when cached Free upgraded to Plus.
  tier = 'free';
  await gateway.status(false, { refreshAccount: true });
  tier = 'plus';
  const upgradedCapRun = await phase1.call('openmotion_capability_run', {
    capabilityId: 'text-to-image',
    prompt: 'Upgraded capability run',
    requestId: 'entitle-upgrade-cap-1',
  });
  assert.equal(upgradedCapRun.selectedModel, 'account:fixture-image');
  assert.equal(upgradedCapRun.job.state, 'queued');

  const upgradedAssetsCap = await phase1.call('openmotion_assets_use', {
    action: 'generate',
    capabilityId: 'text-to-image',
    model: 'account:fixture-image',
    modality: 'image',
    prompt: 'Upgraded assets_use capability run',
    requestId: 'entitle-upgrade-assets-cap-1',
  });
  assert.equal(upgradedAssetsCap.job.state, 'queued');

  // 4. Exact idempotent replay of earlier Plus jobs returns the original job after downgrading to Free (0 extra billing refresh)
  //    across direct submit(), named capabilityRun(), and assets_use(capabilityId).
  tier = 'free';
  await gateway.status(false, { refreshAccount: true });
  const callsBeforeReplay = billingCalls;
  const replayed = await gateway.submit({
    projectId: store.projectId,
    model: 'account:fixture-image',
    modality: 'image',
    prompt: 'Upgraded direct submit',
    idempotencyKey: 'entitle-upgrade-replay-1',
  });
  assert.equal(replayed.id, upgradedJob.id, 'exact idempotent replay must return the original job even after downgrade');
  const replayedNamedCap = await phase1.call('openmotion_capability_run', {
    capabilityId: 'text-to-image',
    prompt: 'Upgraded capability run',
    requestId: 'entitle-upgrade-cap-1',
  });
  assert.equal(replayedNamedCap.job.id, upgradedCapRun.job.id, 'named capabilityRun replay must survive downgrade');
  const replayedAssetsCap = await phase1.call('openmotion_assets_use', {
    action: 'generate',
    capabilityId: 'text-to-image',
    model: 'account:fixture-image',
    modality: 'image',
    prompt: 'Upgraded assets_use capability run',
    requestId: 'entitle-upgrade-assets-cap-1',
  });
  assert.equal(replayedAssetsCap.job.id, upgradedAssetsCap.job.id, 'assets_use(capabilityId) replay must survive downgrade');
  assert.equal(billingCalls, callsBeforeReplay, 'exact idempotent replays must not trigger unnecessary billing refreshes');

  // 5. Go tier: entitled account:magi-2 succeeds, while un-entitled account:elevenlabs-v3 is locally rejected.
  tier = 'go';
  await gateway.status(false, { refreshAccount: true });
  const goAllowed = await gateway.submit({
    projectId: store.projectId,
    model: 'account:magi-2',
    modality: 'video',
    prompt: 'Go entitled video',
    idempotencyKey: 'entitle-go-magi2-1',
  });
  assert.equal(goAllowed.state, 'queued');
  assert.equal(goAllowed.model.id, 'account:magi-2');
  await assert.rejects(
    gateway.submit({
      projectId: store.projectId,
      model: 'account:elevenlabs-v3',
      modality: 'audio',
      mode: 'text-to-speech',
      prompt: 'Go blocked audio',
      idempotencyKey: 'entitle-go-audio-1',
    }),
    (err: any) => err?.code === 'ACCOUNT_NOT_ENTITLED',
  );

  // 6. 401 during on-demand refresh transitions account to reauth-required and rejects with ACCOUNT_SIGNED_OUT
  //    across raw dryRun, named capabilityRun, and direct submit.
  billingStatus = 401;
  await assert.rejects(
    phase1.call('openmotion_capability_run', {
      model: 'account:elevenlabs-v3',
      modality: 'audio',
      mode: 'text-to-speech',
      prompt: 'Expired token raw dryRun',
      dryRun: true,
    }),
    (err: any) => err?.code === 'ACCOUNT_SIGNED_OUT',
  );
  assert.equal((await account.summary()).state, 'reauth-required');
  await assert.rejects(
    gateway.submit({
      projectId: store.projectId,
      model: 'account:elevenlabs-v3',
      modality: 'audio',
      mode: 'text-to-speech',
      prompt: 'Expired token blocked',
      idempotencyKey: 'entitle-401-1',
    }),
    (err: any) => err?.code === 'ACCOUNT_SIGNED_OUT',
  );

  // 7. Never-confirmed unknown billing (signed in without any prior billing confirmation) still defers to server-side enforcement.
  const unknownGateway = new ModelGateway(store, { detect: async () => [] });
  t.after(() => unknownGateway.close());
  t.mock.method(unknownGateway.account, 'summary', async () => ({ state: 'signed-in' as const, consoleUrl: 'https://example.test' }));
  t.mock.method(unknownGateway.account, 'confirmedNotIncludedPlan', async () => undefined);
  t.mock.method(unknownGateway.account, 'mediaModels', async () => [{
    id: 'account:elevenlabs-v3',
    provider: 'account',
    modelId: 'elevenlabs-v3',
    label: 'ElevenLabs v3',
    modality: 'audio' as const,
    mode: 'text-to-speech',
    source: 'builtin' as const,
  }]);
  t.mock.method(unknownGateway.account, 'identity', async () => 'acct-unknown-session');
  const unknownQueued = await unknownGateway.submit({
    projectId: store.projectId,
    model: 'account:elevenlabs-v3',
    modality: 'audio',
    mode: 'text-to-speech',
    prompt: 'Never confirmed billing defers to server',
    idempotencyKey: 'entitle-unknown-1',
  });
  assert.equal(unknownQueued.state, 'queued');
  await unknownGateway.cancel(unknownQueued.id);
}));

test('startIpv4ConnectProxy tunnels allowlisted IPv4 CONNECT targets and rejects disallowed hosts', async t => {
  const { createServer, connect } = await import('node:net');
  const echo = createServer(socket => {
    socket.on('data', chunk => socket.write(chunk));
  });
  await new Promise<void>(resolve => echo.listen(0, '127.0.0.1', () => resolve()));
  t.after(() => echo.close());
  const echoPort = (echo.address() as { port: number }).port;

  const proxy = await startIpv4ConnectProxy({ allowedHosts: ['127.0.0.1'], allowedPorts: [echoPort] });
  t.after(() => proxy.close());
  const proxyPort = Number(new URL(proxy.url).port);

  // Disallowed host must receive 403 Forbidden.
  const denied = await new Promise<string>((resolve, reject) => {
    const client = connect({ host: '127.0.0.1', port: proxyPort }, () => {
      client.write('CONNECT evil.example:443 HTTP/1.1\r\nHost: evil.example:443\r\n\r\n');
    });
    let buf = '';
    client.on('data', chunk => { buf += chunk.toString(); });
    client.once('end', () => resolve(buf));
    client.once('error', reject);
  });
  assert.match(denied, /^HTTP\/1\.1 403 Forbidden/);

  // Allowed host/port must establish tunnel and relay bytes.
  const relayed = await new Promise<string>((resolve, reject) => {
    const client = connect({ host: '127.0.0.1', port: proxyPort }, () => {
      client.write(`CONNECT 127.0.0.1:${echoPort} HTTP/1.1\r\nHost: 127.0.0.1:${echoPort}\r\n\r\n`);
    });
    let headerDone = false;
    let payload = '';
    client.on('data', chunk => {
      const text = chunk.toString();
      if (!headerDone) {
        const idx = text.indexOf('\r\n\r\n');
        if (idx >= 0) {
          assert.match(text.slice(0, idx), /^HTTP\/1\.1 200 Connection Established/);
          headerDone = true;
          client.write('hello-ipv4');
        }
        return;
      }
      payload += text;
      if (payload.includes('hello-ipv4')) {
        client.destroy();
        resolve(payload);
      }
    });
    client.once('error', reject);
  });
  assert.equal(relayed, 'hello-ipv4');
});

test('account login retries via loopback IPv4 proxy after pre-link network failure and retries delayed config.json receipt reads', t => fixture(async store => {
  const fakeCli = path.join(store.directory, 'fake-vela-retry-proxy.mjs');
  const statePath = path.join(store.directory, 'cli-attempts.json');
  await writeFile(fakeCli, `#!/usr/bin/env node
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

if (process.argv[2] !== 'login') {
  console.log(JSON.stringify({ revocationPending: false }));
  process.exit(0);
}

const statePath = ${JSON.stringify(statePath)};
const state = (() => { try { return JSON.parse(readFileSync(statePath, 'utf8')); } catch { return { count: 0, proxies: [] }; } })();
state.count += 1;
state.proxies.push(process.env.HTTPS_PROXY || '');
writeFileSync(statePath, JSON.stringify(state));
const attemptId = process.env.OPEN_DESIGN_AMR_AUTH_ATTEMPT_ID;
const stage = (s, result, error_kind) => console.log('OPEN_DESIGN_AMR_AUTH_STAGE\\t' + JSON.stringify({ auth_attempt_id: attemptId, stage: s, result, ...(error_kind ? { error_kind } : {}) }));

if (state.count === 1) {
  stage('attempt_started', 'started');
  stage('device_auth_create_result', 'failed', 'network_error');
  process.stderr.write('dial tcp: i/o timeout\\n');
  process.exit(1);
}

console.log('OPEN_DESIGN_AMR_AUTH_COMPLETION\\tstdin-v1');
stage('attempt_started', 'started');
stage('activation_ready', 'success');
stage('device_authorization_result', 'success');
// Simulate Windows rename/AV lag: emit credentials_persisted slightly before config.json is readable.
console.log('OPEN_DESIGN_AMR_AUTH_COMPLETION\\tcredentials_persisted');
setTimeout(() => {
  mkdirSync(process.env.AMR_HOME, { recursive: true });
  writeFileSync(path.join(process.env.AMR_HOME, 'config.json'), JSON.stringify({
    profiles: { prod: { apiUrl: 'https://amr-api.open-design.ai', user: { id: 'u_proxy' }, controlKey: 'ck_proxy', controlKeyId: 'ckid_proxy', runtimeKey: 'rk_proxy' } },
  }));
}, 35);

const rl = readline.createInterface({ input: process.stdin });
rl.once('line', line => {
  rl.close();
  process.exit(line.trim() === 'credentials_accepted' ? 0 : 1);
});
`);
  await chmod(fakeCli, 0o755);

  const prevProxy = process.env.HTTPS_PROXY;
  const prevLowerProxy = process.env.https_proxy;
  delete process.env.HTTPS_PROXY;
  delete process.env.https_proxy;
  t.after(() => {
    if (prevProxy !== undefined) process.env.HTTPS_PROXY = prevProxy; else delete process.env.HTTPS_PROXY;
    if (prevLowerProxy !== undefined) process.env.https_proxy = prevLowerProxy; else delete process.env.https_proxy;
  });

  const fetcher: Fetcher = async input => {
    const url = String(input);
    if (url.endsWith('/api/v1/workspaces')) return Response.json({ items: [] });
    if (url.endsWith('/api/v1/billing/summary')) return Response.json({ membershipTier: 'pro', balanceUsd: '10.00' });
    if (url.includes('/api/v1/media/models')) return Response.json({ models: [] });
    return Response.json({});
  };
  const account = new OpenDesignAccount(store.directory, {
    binary: fakeCli,
    fetcher,
    createRetryDelayMs: 5,
    profileReadRetryDelaysMs: [20, 40, 80],
  });
  t.after(() => account.close());

  await account.login();
  for (let i = 0; i < 60; i++) {
    const s = await account.summary();
    if (s.state === 'signed-in' || s.errorCode) break;
    await delay(25);
  }
  const summary = await account.summary();
  assert.equal(summary.state, 'signed-in', `expected signed-in, got ${JSON.stringify(summary)}`);
  const recorded = JSON.parse(await readFile(statePath, 'utf8')) as { count: number; proxies: string[] };
  assert.equal(recorded.count, 2);
  assert.equal(recorded.proxies[0], '', 'first attempt must remain direct');
  assert.match(recorded.proxies[1], /^http:\/\/127\.0\.0\.1:\d+$/, 'retry must use loopback IPv4 proxy');
}));
