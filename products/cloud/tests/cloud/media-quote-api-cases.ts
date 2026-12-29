import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import { OPEN_DESIGN_MEDIA_PATH } from '../../gateway/opendesign.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import { parseMediaGenerationInput } from '../../src/workers/media-claim-lifecycle.ts';
import { processMediaGenerateJob } from '../../src/workers/media-generate.ts';
import { createPat } from '../../src/auth/index.ts';
import { DEFAULT_PAT_SCOPES, type PatScope } from '../../src/contracts/auth.ts';
import { GatewayError, type GatewayCallContext } from '../../src/services/model-gateway.ts';
import { clearMediaBalanceCircuit, isMediaBalanceCircuitOpen, tripMediaBalanceCircuit } from '../../src/services/media-balance-circuit.ts';
import type { createApiFixture } from './api-integration.test.ts';
import { externalMediaTools } from '../../shared/external-media-mcp.ts';
import type { connectMcp } from './signup-grant-api-cases.ts';

const image = { modality: 'image', model: 'opendesign:mock-image-1', prompt: 'Flower', parameters: { size: '1024x1024' } };
const video = { modality: 'video', model: 'opendesign:mock-video-1', prompt: 'Pan', parameters: { duration: 5, resolution: '720p' } };
const audio = { modality: 'audio', model: 'opendesign:mock-music-1', prompt: 'Beat', parameters: { duration: 10 } };

async function connectActor(connect: typeof connectMcp, f: ReturnType<typeof createApiFixture>, team: string, scopes: PatScope[] = ['mcp:tools', 'media:generate', 'assets:read']) {
  const { user, workspace } = f.authStore.seedWorkspace({ oidcSub: team, role: 'owner' });
  f.authStore.workspaces.set(workspace.id, { ...workspace, externalWorkspaceId: team });
  const pat = await createPat(f.authStore, {
    authMode: 'oidc', authMethod: 'session_cookie', role: 'owner', userId: user.id, workspaceId: workspace.id, scopes: DEFAULT_PAT_SCOPES,
  }, { name: 'Media pricing', scopes });
  const call = await connect(f.app, { Authorization: 'Bearer ' + pat.token });
  return {
    workspaceId: workspace.id,
    userId: user.id,
    status: (jobId: string) => call(externalMediaTools[1].name, { action: 'status', jobId }),
    quote: (args: object) => call(externalMediaTools[0].name, { action: 'estimate', ...args }),
    generate: (args: object) => call(externalMediaTools[1].name, { action: 'generate', requestId: randomUUID(), ...args }),
  };
}

export async function verifyMediaDiscovery(
  listed: { name: string; annotations: { readOnlyHint: boolean }; inputSchema: { properties: { action: { enum: string[] } } } }[],
  invoke: (name: string, action: string, args?: Record<string, unknown>) => Promise<{ isError?: boolean; structuredContent: { error: { code: string }; jobs: unknown[] } }>,
) {
  const media = listed.find(tool => tool.name === externalMediaTools[0].name)!;
  assert.equal(media.annotations.readOnlyHint, true);
  assert.ok(media.inputSchema.properties.action.enum.includes('estimate'));
  const unlinked = await invoke(externalMediaTools[0].name, 'estimate', {
    model: 'opendesign:mock-image-1', modality: 'image', prompt: 'Flower',
  });
  assert.equal(unlinked.structuredContent.error.code, 'quote_unavailable');
  assert.deepEqual((await invoke(externalMediaTools[1].name, 'jobs')).structuredContent.jobs, []);
  assert.equal((await invoke(externalMediaTools[1].name, 'web_publish')).isError, true);
}

export function registerMediaQuoteCases(createFixture: typeof createApiFixture, product: string, connectClient: typeof connectMcp) {
  const connect = connectActor.bind(null, connectClient);
  const fixture = () => createFixture({ config: { APP_PRODUCT: product, AUTH_MODE: 'oidc' } });

  for (const [name, parameters, supported, toggle, rejectedPath, legacySurface] of [
    ['HDR', { duration: 5, resolution: '4k', dynamic_range: 'hdr' }, false],
    ['mixed-case HDR', { duration: 5, resolution: '4k', dynamic_range: ' HdR ' }, false],
    ['SDR', { duration: 5, resolution: '4k', dynamic_range: ' SdR ' }, true],
    ['disabled audio toggle off', { duration: 4, resolution: '720p', generate_audio: false }, false, false, 'generate_audio'],
    ['disabled audio toggle on', { duration: 4, resolution: '720p', generate_audio: true }, false, false, ['generate_audio']],
    ['unknown audio toggle off', { duration: 3, resolution: '480p', generate_audio: false }, false, undefined, 'generate_audio'],
    ['unknown audio toggle on', { duration: 3, resolution: '480p', generate_audio: true }, false, undefined, ['generate_audio']],
    ['supported audio toggle on', { duration: 3, resolution: '480p', generate_audio: true }, true, true],
    ['supported audio toggle off', { duration: 3, resolution: '480p', generate_audio: false }, true, true],
    ['rejected after quote', { duration: 3, resolution: '480p', generate_audio: false }, true, true, 'generate_audio'],
    ['fixed ratio rejected', { duration: 3, resolution: '480p', ratio: '16:9' }, true, undefined, 'ratio'],
    ['legacy media', { duration: 3, resolution: '480p', generate_audio: false }, true, true, 'generate_audio', 'mcp_media_use'],
    ['legacy assets', { duration: 3, resolution: '480p', ratio: '16:9' }, true, undefined, 'ratio', 'mcp_assets_use'],
    ['omitted audio toggle', { duration: 4, resolution: '720p' }, true],
    ['draft', { duration: 5, draft: true }, false],
    ['unknown option', { duration: 5, future_tier: 'premium' }, false],
  ] as const) {
    it('MCP quote matches upstream video requests for ' + name, async t => {
      const prices: unknown[] = [];
      const submissions: unknown[] = [];
      const origin = 'https://media.example.test';
      const model = 'happywan-prime';
      const gateway = new OpenDesignModelGateway({ apiUrl: origin, linkUrl: origin, fetcher: async (url, init) => {
        if (new URL(String(url)).pathname.endsWith('/media/models')) return Response.json({ models: [{ model, kind: 'video', capabilities: {
          durations: { values: [3, 4, 5, 10], default: 10 }, resolutions: { values: ['480p', '720p', '1080p', '4k'], default: '1080p' },
          ...(toggle !== undefined ? { supports_audio_toggle: toggle } : {}),
        } }] });
        const body = JSON.parse(String(init?.body));
        if (String(url).endsWith('/media/pricing/estimate')) {
          prices.push(body);
          return Response.json({ credits: 50, exact: true });
        }
        assert.equal(url, origin + OPEN_DESIGN_MEDIA_PATH + '/videos/tasks');
        submissions.push(body);
        if (rejectedPath && submissions.length === 1) return Response.json({
          error: 'invalid_request', issues: [{ path: rejectedPath, message: 'private provider detail' }],
        }, { status: 400 });
        return Response.json({ task_id: 'video-1' });
      } });
      const f = fixture();
      const actor = await connect(f, 'team-a');
      t.mock.method(f.gateway, 'listMediaModels', gateway.listMediaModels.bind(gateway));
      Object.assign(f.gateway, { estimateMedia: gateway.estimateMedia.bind(gateway) });
      const args = { ...video, model: 'opendesign:' + model, parameters };
      const result = await actor.quote(args);
      // Exercise generation independently even if the client ignored a failed quote.
      const generated = await actor.generate(args);
      assert.ok(!generated.isError, JSON.stringify(generated));
      const { jobId, job } = generated.structuredContent;
      t.mock.method(gateway, 'pollTask', async () => ({ remoteTaskId: 'video-1', status: 'cancelled' }));
      const id = jobId ?? job.id;
      const stored = f.pgClient.rows('jobs')[0].input_payload as Record<string, unknown>;
      assert.equal(stored.caller, 'external_client');
      assert.equal(stored.preserveVideoParameters, true);
      if (legacySurface) {
        delete stored.caller;
        delete stored.preserveVideoParameters;
        stored.entrySurface = legacySurface;
        assert.equal(parseMediaGenerationInput(stored).caller, 'user');
        for (const caller of ['user', 'own_agent']) {
          assert.equal(parseMediaGenerationInput({ ...stored, caller }).preserveVideoParameters, undefined);
        }
      }
      const run = () => processMediaGenerateJob({
        db: f.db, storage: f.storage, library: f.library, eventBus: f.eventBus, gateway,
        logger: createLogger({ level: 'error' }), workerId: 'quote-test', generateThumbnailBuffer: async () => null,
      }, 'generate_media', { jobId: id, workspaceId: actor.workspaceId });
      if (rejectedPath) {
        await assert.rejects(run(), { code: 'invalid_request', status: 400 });
        const failed = (await actor.status(id)).structuredContent.job;
        assert.equal(failed.state, 'failed');
        assert.equal(failed.remoteId, null);
        assert.match(failed.error, new RegExp(String(rejectedPath)));
        if (rejectedPath === 'ratio') assert.match(failed.error, /first.frame.*adaptive.*omit.*new quote.*confirm/i);
        assert.doesNotMatch(failed.error, /private provider detail/);
        await run(); // Duplicate queue delivery must not submit again.
      } else {
        await run();
      }
      const base = { model, prompt: args.prompt };
      assert.deepEqual(submissions, [{ ...base, ...parameters }]);
      assert.deepEqual(prices, supported ? [{
        mode: 'exact', model, input_images: 0, has_video_input: false, duration: parameters.duration, resolution: parameters.resolution,
        ...('generate_audio' in parameters ? { audio: parameters.generate_audio ? 'on' : 'off' } : {}),
        ...('ratio' in parameters ? { ratio: parameters.ratio } : {}),
      }] : []);
      if (supported) assert.equal(result.structuredContent.totalUsd, 0.005);
      else assert.equal(result.structuredContent.error.code, 'quote_unavailable');
    });
  }

  it('MCP quote reports unavailable audio control before a locked-on model rejects false', async t => {
    const f = fixture();
    const actor = await connect(f, 'team-a');
    const models = await f.gateway.listMediaModels({ workspaceId: actor.workspaceId });
    const modelId = 'wan-2.7';
    const model = { ...models.find(m => m.modality === 'video')!, modelId, id: 'opendesign:' + modelId };
    t.mock.method(f.gateway, 'listMediaModels', async () => [model]);
    const estimateMedia = t.mock.fn();
    Object.assign(f.gateway, { estimateMedia });
    const result = await actor.quote({ ...video, model: model.id, parameters: { ...video.parameters, generate_audio: false } });
    assert.equal(result.structuredContent.error.code, 'quote_unavailable');
    assert.match(result.structuredContent.error.message, /generate_audio.*model.*support.*user.*confirm.*omit/i);
    assert.equal(estimateMedia.mock.callCount(), 0);
    assert.equal(f.pgClient.rows('jobs').length, 0);
  });

  for (const [name, parameters, ratio, resolution] of [
    ['partial output', { output: { resolution: '2K' } }, '16:9', '2K'],
    ['pixel alias', image.parameters, '1:1', '1K'],
  ] as const) {
    it(`MCP SDK quote resolves ${name} for pricing without changing generation input`, async t => {
      const f = fixture();
      const actor = await connect(f, 'team-a');
      const models = await f.gateway.listMediaModels({ workspaceId: actor.workspaceId });
      const model = models.find(m => m.id === image.model)!;
      const square = { aspect_ratio: '1:1', resolution: '1K' };
      const wide = { aspect_ratio: '16:9', resolution: '2K' };
      t.mock.method(f.gateway, 'listMediaModels', async () => [
        { ...model, nativeOptions: { profiles: { generations: {
          profiles: [square, wide], default: square, legacyAliases: { '1024x1024': square },
        } } } },
      ]);
      const estimateMedia = t.mock.fn(async (_ctx: GatewayCallContext, _spec: Record<string, unknown>) => ({ exact: true, credits: 125 }));
      Object.assign(f.gateway, { resolveMediaSdk: async () => true, estimateMedia });
      const args = { ...image, parameters };
      const result = await actor.quote(args);
      assert.equal(result.structuredContent.exact, true, JSON.stringify(result));
      assert.equal(f.pgClient.rows('jobs').length, 0);
      assert.equal(estimateMedia.mock.callCount(), 1);
      const spec = estimateMedia.mock.calls[0].arguments[1];
      assert.equal(spec.resolution, resolution);
      assert.equal(spec.size, resolution);
      assert.equal(spec.ratio, ratio);
      const generated = await actor.generate(args);
      assert.ok(!generated.isError, JSON.stringify(generated));
      const payload = f.pgClient.rows('jobs').at(-1)!.input_payload as Record<string, unknown>;
      assert.equal(payload.__velaRoute, 'sdk');
      assert.deepEqual(payload.parameters, parameters);
    });
  }

  it('MCP SDK quote rejects unpublished pixel aliases just like generation', async t => {
    const f = fixture();
    const actor = await connect(f, 'team-a');
    const estimateMedia = t.mock.fn();
    Object.assign(f.gateway, { resolveMediaSdk: async () => true, estimateMedia });
    for (const call of [actor.quote, actor.generate]) {
      assert.equal((await call(image)).structuredContent.error.code, 'INVALID_ARGUMENT');
    }
    assert.equal(estimateMedia.mock.callCount(), 0);
    assert.equal(f.pgClient.rows('jobs').length, 0);
  });

  it('MCP quote and generation agree on image counts when the catalog omits n', async t => {
    const f = fixture();
    const actor = await connect(f, 'team-a');
    const models = await f.gateway.listMediaModels({ workspaceId: actor.workspaceId });
    const model = models.find(m => m.id === image.model)!;
    t.mock.method(f.gateway, 'listMediaModels', async () => [
      { ...model, nativeOptions: { ...model.nativeOptions, parameters: { quality: { values: ['low'] } } } },
    ]);
    const estimateMedia = t.mock.fn(async () => ({ exact: true, is_estimate: true, credits: 125 }));
    Object.assign(f.gateway, { estimateMedia });
    const parameters = { aspect_ratio: '1:1', resolution: '1K', quality: 'low' };
    for (const count of [{}, { n: 1 }]) {
      const args = { ...image, parameters: { ...parameters, ...count } };
      const result = await actor.quote(args);
      assert.equal(result.structuredContent.exact, true, JSON.stringify(result));
      assert.deepEqual(result.structuredContent.parameters, parameters);
      const generated = await actor.generate(args);
      assert.ok(!generated.isError, JSON.stringify(generated));
      const payload = f.pgClient.rows('jobs').at(-1)!.input_payload as Record<string, unknown>;
      assert.deepEqual(payload.parameters, parameters);
    }
    const batch = { ...image, parameters: { ...parameters, n: 2 } };
    for (const call of [actor.quote, actor.generate]) {
      const { error } = (await call(batch)).structuredContent;
      assert.equal(error.code, 'INVALID_ARGUMENT');
      assert.match(error.message, /one image.*omit.*n.*new quote/i);
    }
    assert.equal(estimateMedia.mock.callCount(), 2);
    assert.equal(f.pgClient.rows('jobs').length, 2);
  });

  it('MCP quote normalizes the same image, video and audio as generation without jobs, reservations or provider submissions', async t => {
    const f = fixture();
    const actor = await connect(f, 'team-a');
    const reserve = t.mock.method(f.services.assets.libraryQuota, 'reserveGeneration');
    const enqueue = t.mock.method(f.queues, 'enqueueMediaGenerate');
    const submit = t.mock.method(f.gateway, 'submitTask');
    const upload = t.mock.method(f.gateway, 'uploadReference');
    const specs: Record<string, unknown>[] = [];
    Object.assign(f.gateway, { async estimateMedia(ctx: GatewayCallContext, spec: Record<string, unknown>) {
      assert.equal(ctx.workspaceId, actor.workspaceId);
      assert.equal(ctx.externalWorkspaceId, 'team-a');
      specs.push(spec);
      return { model: spec.model, credits: 125, exact: true, workspace_id: 'team-a', quote_expires_at: '2099-01-01T00:00:00Z' };
    } });
    await tripMediaBalanceCircuit(actor.workspaceId, {});
    t.after(() => clearMediaBalanceCircuit(actor.workspaceId, {}));
    const inputs = [image, video, audio];
    const quotes = [];
    for (const input of inputs) {
      const result = await actor.quote(input);
      assert.ok(!result.isError, JSON.stringify(result));
      const data = result.structuredContent;
      assert.equal(data.model, input.model);
      assert.equal(data.quantity, 1);
      assert.equal(data.totalUsd, 0.0125);
      assert.equal(data.expiresAt, '2099-01-01T00:00:00Z');
      quotes.push(data);
    }
    assert.equal(specs[0].ratio, '1:1');
    assert.equal(specs[0].resolution, '1K');
    assert.equal(specs[1].duration, 5);
    assert.equal(specs[2].audio_duration_millis, 10000);
    assert.equal(await isMediaBalanceCircuitOpen(actor.workspaceId, {}), true);
    assert.equal(f.pgClient.rows('jobs').length, 0);
    for (const mock of [reserve, enqueue, submit, upload]) assert.equal(mock.mock.callCount(), 0);
    await clearMediaBalanceCircuit(actor.workspaceId, {});
    for (const [i, input] of inputs.entries()) {
      const generated = await actor.generate(input);
      assert.ok(!generated.isError, JSON.stringify(generated));
      const payload = f.pgClient.rows('jobs')[i].input_payload as Record<string, unknown>;
      assert.deepEqual(payload.parameters, quotes[i].parameters);
      assert.equal(payload.mode, quotes[i].mode);
    }
    assert.equal(enqueue.mock.callCount(), 3);
    assert.equal(specs.length, 3);
  });

  it('MCP quote rejects the same invalid generation inputs and inaccessible references before pricing', async t => {
    const f = fixture();
    const actor = await connect(f, 'team-a');
    const catalog = await f.gateway.listMediaModels({ workspaceId: actor.workspaceId });
    t.mock.method(f.gateway, 'listMediaModels', async () => [...catalog, { ...catalog[0], id: 'opendesign:live-image', modelId: 'live-image' }]);
    const estimateMedia = t.mock.fn();
    Object.assign(f.gateway, { estimateMedia });
    for (const input of [
      { ...image, prompt: '  ' }, { ...image, model: 'missing' }, { ...image, parameters: { aspect_ratio: '5:2' } },
      { ...video, mode: 'text-to-speech' }, { ...image, mode: 'text-to-video' }, { ...audio, mode: 'text-to-image' },
      { ...video, parameters: { duration: 9 } }, { ...audio, parameters: { duration: -1 } },
      { ...image, references: [{ assetId: randomUUID(), versionId: randomUUID() }] },
      { ...image, references: [{ assetId: randomUUID(), versionId: randomUUID(), role: 'first_frame' }] },
      { ...image, requireSignupGrant: true }, { ...image, workspaceId: randomUUID() },
    ]) {
      const result = await actor.quote(input);
      const generate = await actor.generate(input);
      assert.equal(generate.isError, true, JSON.stringify(input));
      assert.equal(result.isError, true, JSON.stringify(input));
      assert.equal(result.structuredContent.error.code, generate.structuredContent.error.code);
    }
    assert.equal(estimateMedia.mock.callCount(), 0);
    assert.equal(f.pgClient.rows('jobs').length, 0);
  });

  it('MCP quote rejects direct estimates on the default product like any unsupported action', async t => {
    const f = createFixture({ config: { AUTH_MODE: 'oidc' } });
    assert.notEqual(f.config.APP_PRODUCT, product);
    const actor = await connect(f, 'team-a');
    const estimateMedia = t.mock.fn(async () => ({ exact: true, credits: 50 }));
    Object.assign(f.gateway, { estimateMedia });
    const unsupported = await actor.quote({ ...image, action: 'unknown' });
    const result = await actor.quote(image);
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error.code, unsupported.structuredContent.error.code);
    assert.match(result.structuredContent.error.message, /action/i);
    assert.equal(estimateMedia.mock.callCount(), 0);
  });

  it('MCP quote enforces generation scopes, current membership, workspace binding and safe failure responses', async t => {
    const f = fixture();
    const calls: string[] = [];
    const reserve = t.mock.method(f.services.assets.libraryQuota, 'reserveGeneration');
    let failure: Error | undefined;
    Object.assign(f.gateway, { async estimateMedia(ctx: GatewayCallContext) {
      calls.push(String(ctx.externalWorkspaceId));
      if (failure) throw failure;
      return { workspace_id: 'team-a', credits: 50, exact: true };
    } });
    const limited = await connect(f, 'limited', ['mcp:tools', 'assets:read']);
    const viewer = await connect(f, 'viewer');
    f.authStore.setRole(viewer.workspaceId, viewer.userId, 'viewer');
    for (const actor of [limited, viewer]) {
      const result = await actor.quote(image);
      assert.equal(result.isError, true);
      assert.equal(result.structuredContent.error.code, (await actor.generate(image)).structuredContent.error.code);
    }
    assert.deepEqual(calls, []);
    const a = await connect(f, 'team-a');
    const b = await connect(f, 'team-b');
    const assetId = randomUUID();
    const versionId = randomUUID();
    f.pgClient.seed('assets', {
      id: assetId, workspace_id: a.workspaceId, owner_user_id: a.userId, modality: 'image', current_version_id: versionId, trashed: false,
    });
    f.pgClient.seed('asset_versions', { id: versionId, workspace_id: a.workspaceId, asset_id: assetId, mime_type: 'image/png', size_bytes: 10 });
    const foreign = { ...image, references: [{ assetId, versionId }] };
    const denied = await b.quote(foreign);
    assert.equal(denied.isError, true);
    assert.equal(denied.structuredContent.error.code, (await b.generate(foreign)).structuredContent.error.code);
    assert.deepEqual(calls, []);
    assert.equal((await a.quote(image)).structuredContent.totalUsd, 0.005);
    assert.equal((await b.quote(image)).structuredContent.error.code, 'quote_unavailable');
    assert.deepEqual(calls, ['team-a', 'team-b']);
    for (const [error, reason] of [
      [new GatewayError('provider_error', 'private', { status: 401 }), 'upstream_unauthorized'],
      [new GatewayError('provider_error', 'private', { status: 503 }), 'upstream_failure'],
      [new DOMException('private', 'TimeoutError'), 'upstream_timeout'],
    ] as const) {
      failure = error;
      const result = await a.quote(image);
      assert.equal(result.isError, true);
      assert.equal(result.structuredContent.error.code, 'quote_unavailable');
      assert.equal(result.structuredContent.error.details.reason, reason);
      assert.doesNotMatch(JSON.stringify(result), /private|totalUsd/);
    }
    assert.equal(reserve.mock.callCount(), 0);
    assert.equal(f.pgClient.rows('jobs').length, 0);
  });
}
