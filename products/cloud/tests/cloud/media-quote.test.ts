import assert from 'node:assert/strict';
import test from 'node:test';
import { quoteMediaGeneration } from '../../src/services/media-quote.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import { MockModelGateway } from '../../src/services/mock-model-adapter.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { withQuoteAction } from '../../src/mcp/media-quote-schema.ts';
import { validateInput } from '../../shared/phase1-tools.ts';

const ctx = {
  workspaceId: 'internal', externalWorkspaceId: 'external', externalUserId: 'subject',
  amrWorkspaceMemberId: 'member', amrWorkspaceRole: 'owner', appUserId: 'actor',
} as const;
const models = await new MockModelGateway().listMediaModels(ctx);
const input = (id: string, parameters = {}, prompt = 'A flower') => {
  const model = models.find(item => item.modelId === id)!;
  return { model, mode: model.mode, parameters, prompt, references: [] };
};
const image = input('mock-image-1', { aspect_ratio: '1:1', resolution: '1K', n: 1 });
const quote = { exact: true, credits: 123, model: image.model.modelId, workspace_id: 'external' };
const origin = 'https://media.example.test';

test('exact pricing uses the authenticated workspace gateway, strips user input and computes totals from integer credits', async () => {
  const requests: Record<string, unknown>[] = [];
  const gateway = new OpenDesignModelGateway({ apiUrl: origin, linkUrl: origin, fetcher: async (url, init) => {
    assert.equal(url, 'https://media.example.test/api/v1/media/pricing/estimate');
    assert.equal(init?.method, 'POST');
    assert.equal(init?.redirect, 'error');
    assert.ok(init?.signal);
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('x-workspace-team-id'), 'external');
    assert.equal(headers.get('x-workspace-member-id'), 'member');
    assert.equal(headers.get('x-vela-product-app-user-id'), 'actor');
    assert.equal(headers.get('x-opendesign-user-id'), 'subject');
    assert.equal(headers.has('authorization'), false);
    const body = JSON.parse(String(init?.body));
    requests.push(body);
    return Response.json({ ...quote, model: body.model, quote_id: 'price-1' });
  } });
  const result = await quoteMediaGeneration(gateway, ctx, image);
  assert.equal(result.exact, true);
  assert.equal(result.totalUsd, 0.0123);
  assert.equal(result.quantity, 1);
  assert.equal(result.quoteId, 'price-1');
  assert.equal(result.expiresAt, undefined);
  assert.deepEqual(requests[0], {
    mode: 'exact', model: 'mock-image-1', ratio: '1:1', input_images: 0, operation: 'generations', resolution: '1K', size: '1K',
  });
  const video = input('mock-video-1', { duration: 10, generate_audio: true, resolution: '720p' });
  await quoteMediaGeneration(gateway, ctx, { ...video, mode: 'image-to-video', references: [{ role: 'first_frame', modality: 'image' }] });
  assert.deepEqual(requests[1], { model: 'mock-video-1', mode: 'exact', duration: 10, audio: 'on', resolution: '720p', input_images: 1, has_video_input: false });
  await quoteMediaGeneration(gateway, ctx, input('mock-music-1', { music_length_ms: 12500 }));
  assert.deepEqual(requests[2], { model: 'mock-music-1', mode: 'exact', audio_duration_millis: 12500 });
  await quoteMediaGeneration(gateway, ctx, input('mock-speech-1', { voice: 'v' }, 'A🌊'));
  assert.deepEqual(requests[3], { model: 'mock-speech-1', mode: 'exact', input_characters: 2 });
});

test('rejects incomplete, stale, mismatched, approximate, zero, unsafe and unscoped prices without guessing', async () => {
  const unavailable = (error: unknown) => error instanceof CloudError && error.details?.legacyCode === 'quote_unavailable';
  for (const raw of [
    {}, { credits: 55 }, { ...quote, exact: false }, { ...quote, range: true }, { ...quote, workspace_id: 'other' },
    { ...quote, model: 'other' }, { ...quote, quote_expires_at: '2020-01-01T00:00:00Z' }, { ...quote, quote_expires_at: 'bad' },
    ...[0, -1, 1.5, '12', null, Number.MAX_SAFE_INTEGER + 1].map(credits => ({ ...quote, credits })),
  ]) {
    await assert.rejects(quoteMediaGeneration({ estimateMedia: async () => raw }, ctx, image), unavailable);
  }
  let calls = 0;
  const gateway = { estimateMedia: async () => { calls++; return quote; } };
  await assert.rejects(quoteMediaGeneration(gateway, { workspaceId: 'unlinked' }, image), unavailable);
  await assert.rejects(quoteMediaGeneration({}, ctx, image), unavailable);
  await assert.rejects(quoteMediaGeneration(gateway, ctx, input('mock-video-1', { videos: ['unknown'] })), unavailable);
  await assert.rejects(quoteMediaGeneration(gateway, ctx, input('mock-image-1', { n: 2, num_images: 3 })), /output count/);
  await assert.rejects(quoteMediaGeneration(gateway, ctx, input('mock-image-1', { n: 3 })), unavailable);
  assert.equal(calls, 0);
});

test('pricing gateway bounds timeout and masks upstream HTTP and parser failures', async () => {
  for (const [status, reason] of [[401, 'upstream_unauthorized'], [502, 'upstream_failure'], [200, 'exact_price_unavailable'], [0, 'upstream_timeout']] as const) {
    const gateway = new OpenDesignModelGateway({
      apiUrl: origin, linkUrl: origin, requestTimeoutMs: 10,
      fetcher: async (_, init) => {
        if (status) return new Response('private', { status });
        await new Promise(resolve => setTimeout(resolve, 25));
        init?.signal?.throwIfAborted();
        return Response.json(quote);
      },
    });
    await assert.rejects(quoteMediaGeneration(gateway, ctx, image), (error: unknown) => {
      assert.ok(error instanceof CloudError);
      assert.equal(error.details?.reason, reason);
      assert.equal(error.applied, false);
      assert.doesNotMatch(error.message, /private/);
      return true;
    });
  }
});

test('quote discovery requires generation fields, keeps discovery actions separate and excludes workspace overrides', () => {
  const schema = withQuoteAction({ properties: { action: { enum: ['models', 'estimate'] } } });
  const args = { action: 'estimate', model: image.model.id, modality: 'image', prompt: image.prompt };
  validateInput(schema, args);
  validateInput(schema, { action: 'models' });
  assert.throws(() => validateInput(schema, { action: 'estimate' }));
  assert.throws(() => validateInput(schema, { ...args, workspaceId: 'foreign' }));
});

test('metered pricing distinguishes the upstream estimate from an exact total and never invents a missing price', async () => {
  const gateway = { estimateMedia: async () => ({ exact: false, is_estimate: true, credits: 83 }) };
  const result = await quoteMediaGeneration(gateway, ctx, input('mock-video-1', { duration: 5 }));
  assert.equal(result.exact, false);
  assert.equal(result.estimatedUsd, 0.0083);
  assert.equal('totalUsd' in result, false);
  assert.match(result.warning ?? '', /actual provider usage/);
  await assert.rejects(quoteMediaGeneration({ estimateMedia: async () => ({ exact: false, is_estimate: true }) }, ctx, image),
    (error: unknown) => error instanceof CloudError && error.details?.legacyCode === 'quote_unavailable');
});
