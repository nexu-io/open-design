import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import sharp from 'sharp';
import { processMediaGenerateJob } from '../../src/workers/media-generate.ts';
import { AID, createStatefulJobDb, JID, makeJobRow, SILENT_LOGGER, VID, WID } from './media-queue-test-helpers.ts';
import { InMemoryStorage } from './worker-media-fixtures.ts';
import { OPEN_DESIGN_MEDIA_PATH } from '../../gateway/opendesign.ts';
import { GatewayError, type GatewaySubmitInput } from '../../src/services/model-gateway.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';

const hasSdk = (() => {
  try {
    createRequire(import.meta.url).resolve('@powerformer-internal/vela-sdk');
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'MODULE_NOT_FOUND') return false;
    throw error;
  }
})();
const sdkOnly = { skip: hasSdk ? false : 'Requires the optional cloud Vela SDK' };
const ctx = {
  workspaceId: 'local', externalWorkspaceId: 'team', amrWorkspaceMemberId: 'member',
  amrWorkspaceRole: 'owner', mediaSdkEnabled: true, idempotencyKey: 'stable-key',
} as const;
const pending = ['asset_placeholder_0', 'asset_placeholder_1'];
const uploaded = ['med_start', 'med_end'];

function inputFor(modality: 'image' | 'video', ids: string[]): GatewaySubmitInput {
  return {
    jobId: 'job', modality, modelId: modality, prompt: 'Two frames',
    mode: modality === 'image' ? 'text-to-image' : 'text-to-video',
    parameters: modality === 'image' ? { aspect_ratio: '16:9', resolution: '1K' } : { duration: 8 },
    inputs: ids.map((remoteAssetId, i) => ({
      remoteAssetId, role: modality === 'image' ? 'reference' : i === 0 ? 'first_frame' : 'last_frame',
    })),
  };
}

function fixture(outcome: 'pass' | 'deny' | 'final' = 'pass') {
  const calls: Array<{ path: string; headers: Headers; body: unknown }> = [];
  const gateway = new OpenDesignModelGateway({
    apiUrl: 'https://api.example.test', linkUrl: 'https://link.example.test', internalToken: 'fixture',
    fetcher: async (url, init) => {
      const path = new URL(String(url)).pathname;
      const body = JSON.parse(String(init?.body));
      calls.push({ path, headers: new Headers(init?.headers), body });
      if (path !== `${OPEN_DESIGN_MEDIA_PATH}/prepare`) return Response.json({ task_id: 'accepted', status: 'pending' });
      if (outcome === 'deny') return Response.json({ error: 'insufficient_balance' }, { status: 402 });
      return Response.json({
        operation: body.operation, request: body.request, rule_version: 'v1',
        provisional: outcome !== 'final' && Boolean(body.pending_assets?.length),
      });
    },
  });
  return { gateway, calls };
}

for (const modality of ['image', 'video'] as const) {
  test(`Vela preflights pending ${modality} references and submits only the final prepared assets`, sdkOnly, async () => {
    const { gateway, calls } = fixture();
    const operation = modality === 'image' ? 'images.edits' : 'videos.tasks';
    const request = (ids: string[]) => ({
      model: modality, prompt: 'Two frames',
      ...(modality === 'image'
        ? { output: { aspect_ratio: '16:9', resolution: '1K' }, images: ids }
        : { duration: 8, images: [{ asset_id: ids[0], role: 'first_frame' }, { asset_id: ids[1], role: 'last_frame' }] }),
    });
    await gateway.preflightReferences(ctx, inputFor(modality, pending));
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0]!.body, {
      operation, request: request(pending), pending_assets: pending.map(asset_id => ({ asset_id, kind: 'image' })),
    });
    assert.deepEqual(await gateway.submitTask(ctx, inputFor(modality, uploaded)), { remoteTaskId: 'accepted' });
    assert.deepEqual(calls.map(call => call.path), [
      `${OPEN_DESIGN_MEDIA_PATH}/prepare`, `${OPEN_DESIGN_MEDIA_PATH}/prepare`,
      modality === 'image' ? `${OPEN_DESIGN_MEDIA_PATH}/images/edits` : `${OPEN_DESIGN_MEDIA_PATH}/videos/tasks`,
    ]);
    assert.deepEqual(calls[1]!.body, { operation, request: request(uploaded) });
    assert.deepEqual(calls[2]!.body, request(uploaded));
    assert.deepEqual(calls.map(call => call.headers.get('idempotency-key')), [null, null, ctx.idempotencyKey]);
    for (const { headers } of calls) {
      assert.equal(headers.get('x-vela-workspace-id'), ctx.externalWorkspaceId);
      assert.equal(headers.get('x-workspace-member-id'), ctx.amrWorkspaceMemberId);
    }
  });
}

test('Vela blocks pending references on a balance denial without uploading or submitting', sdkOnly, async () => {
  const { gateway, calls } = fixture('deny');
  await assert.rejects(gateway.preflightReferences(ctx, inputFor('image', pending)), (error: unknown) => {
    assert.ok(error instanceof GatewayError);
    assert.equal(error.status, 402);
    assert.equal(error.upstreamCode, 'insufficient_balance');
    assert.equal(error.preflight?.action, 'topup');
    assert.equal(error.outcomeUnknown, false);
    return true;
  });
  assert.deepEqual(calls.map(call => call.path), [`${OPEN_DESIGN_MEDIA_PATH}/prepare`]);
});

test('Vela rejects a non-provisional response for pending references', sdkOnly, async () => {
  const { gateway, calls } = fixture('final');
  await assert.rejects(gateway.preflightReferences(ctx, inputFor('video', pending)), { status: 502 });
  assert.deepEqual(calls.map(call => call.path), [`${OPEN_DESIGN_MEDIA_PATH}/prepare`]);
});

test('legacy references bypass preflight and submit directly with uploaded assets', async () => {
  const { gateway, calls } = fixture();
  const legacy = { ...ctx, mediaSdkEnabled: false };
  await gateway.preflightReferences(legacy, inputFor('video', pending));
  assert.equal(calls.length, 0);
  assert.deepEqual(await gateway.submitTask(legacy, inputFor('video', uploaded)), { remoteTaskId: 'accepted' });
  assert.deepEqual(calls.map(call => call.path), [`${OPEN_DESIGN_MEDIA_PATH}/videos/tasks`]);
  assert.deepEqual(calls[0]!.body, {
    model: 'video', prompt: 'Two frames', duration: 8,
    images: [{ asset_id: 'med_start', role: 'first_frame' }, { asset_id: 'med_end', role: 'last_frame' }],
  });
});

test('Vela validates the cached reference and marks only the missing asset pending', sdkOnly, async () => {
  const { gateway, calls } = fixture();
  await gateway.preflightReferences(ctx, inputFor('video', ['med_start', 'asset_placeholder_1']), 1);
  assert.equal(calls.length, 1);
  const body = calls[0]!.body as { pending_assets: unknown; request: { images: unknown } };
  assert.deepEqual(body.pending_assets, [{ asset_id: 'asset_placeholder_1', kind: 'image' }]);
  assert.deepEqual(body.request.images, [
    { asset_id: 'med_start', role: 'first_frame' },
    { asset_id: 'asset_placeholder_1', role: 'last_frame' },
  ]);
});

test('SDK worker budgets cached and pending images together and converts non-native references before signing', sdkOnly, async () => {
  const png = await sharp({ create: { width: 1280, height: 1280, channels: 4, background: 'transparent' } })
    .png({ compressionLevel: 0 }).toBuffer();
  const gif = await sharp({ create: { width: 32, height: 16, channels: 4, background: 'transparent' } }).gif().toBuffer();
  const cached = Array.from({ length: 4 }, (_, i) => ({ remoteAssetId: `cached_${i}`, role: 'reference' }));
  const references = [...cached.map(() => 'image/png'), 'image/png', 'image/gif'].map((mimeType, i) => ({
    assetId: AID, versionId: VID, sha256: String(i).repeat(64), role: 'reference', mimeType,
  }));
  const budget = Math.floor(32 * 1024 * 1024 / references.length);
  assert.ok(png.length > budget && png.length < 8 * 1024 * 1024);
  const row = makeJobRow({ inputPayload: {
    __velaRoute: 'sdk', __cachedUploadedInputs: cached, references,
    modality: 'image', mode: 'text-to-image', modelId: 'image', prompt: 'Sunrise', parameters: {}, assetName: 'Lake',
    externalWorkspaceId: 'team', appUserId: 'actor', amrWorkspaceMemberId: 'member', amrWorkspaceRole: 'owner',
  } });
  const storage = new InMemoryStorage();
  storage.getObjectBuffer = async key => key.endsWith('4') ? png : gif;
  const signed: unknown[] = [];
  const uploads: Uint8Array[] = [];
  const submissions: unknown[] = [];
  const gateway = new OpenDesignModelGateway({
    apiUrl: 'https://api.example.test', linkUrl: 'https://link.example.test', internalToken: 'fixture',
    fetcher: async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith('/prepare')) {
        const body = JSON.parse(String(init?.body));
        return Response.json({ ...body, rule_version: 'v1', provisional: Boolean(body.pending_assets?.length) });
      }
      if (path.endsWith('/uploads')) {
        signed.push(JSON.parse(String(init?.body)));
        return Response.json({ asset_id: `asset_${signed.length}`, upload_url: 'https://storage.example.test/put' });
      }
      if (path === '/put') {
        assert.ok(init?.body instanceof Uint8Array);
        uploads.push(init.body);
        return new Response(null);
      }
      if (path.endsWith('/commit')) return Response.json({ status: 'ready' });
      if (path.endsWith('/images/edits')) {
        submissions.push(JSON.parse(String(init?.body)).images);
        return Response.json({ task_id: 'accepted', status: 'queued' }, { status: 202 });
      }
      assert.ok(path.endsWith('/accepted'));
      return Response.json({ status: 'running' });
    },
  });
  await processMediaGenerateJob({
    db: createStatefulJobDb({ row }), storage, gateway, workerId: 'test', logger: SILENT_LOGGER,
    eventBus: { publish: async () => 1, subscribe: async () => async () => {} }, delayJob: async () => {},
  }, 'generate_media', { jobId: JID, workspaceId: WID });
  assert.deepEqual(submissions, [[...cached.map(ref => ref.remoteAssetId), 'asset_1', 'asset_2']]);
  assert.equal(uploads.length, 2);
  assert.ok(uploads[0]!.length <= budget);
  assert.deepEqual(signed, [
    { mime_type: 'image/png', size_bytes: uploads[0]!.length },
    { mime_type: 'image/webp', size_bytes: uploads[1]!.length },
  ]);
  const meta = await sharp(uploads[1]!).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.hasAlpha, true);
});
