import assert from 'node:assert/strict';
import test from 'node:test';
import { runMediaGenerationPreflight } from '../../src/services/media-preflight-guidance.ts';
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
  await quoteMediaGeneration(gateway, ctx, {
    ...video, mode: 'image-to-video', references: [{ role: 'first_frame', modality: 'image' }],
    model: { ...video.model, nativeOptions: { ...video.model.nativeOptions, supports_audio_toggle: true } },
  });
  assert.deepEqual(requests[1], { model: 'mock-video-1', mode: 'exact', duration: 10, audio: 'on', resolution: '720p', input_images: 1, has_video_input: false });
  await quoteMediaGeneration(gateway, ctx, input('mock-music-1', { music_length_ms: 12500 }));
  assert.deepEqual(requests[2], { model: 'mock-music-1', mode: 'exact', audio_duration_millis: 12500 });
  await quoteMediaGeneration(gateway, ctx, input('mock-speech-1', { voice: 'v' }, 'A🌊'));
  assert.deepEqual(requests[3], { model: 'mock-speech-1', mode: 'exact', input_characters: 2 });
});

// Captured from AMR d45a60c465's Link estimator and API route with the
// bundled catalog, a test workspace and a normalized expiry. Deployment
// prices can differ. The last two rows use observed hosted MCP amounts.
const square = { aspect_ratio: '1:1', resolution: '1K' };
const low = { ...square, quality: 'low' };
for (const [modelId, parameters, credits, exact] of [
  ['gpt-image-2', low, 60, true],
  ['nano-banana-2', square, 670, true],
  ['nano-banana-2-lite', square, 340, true],
  ['seedream-5.0', { ...square, resolution: '2K' }, 350, true],
  ['seedream-5.0-flash', square, 180, true],
  ['seedream-5.0-pro', square, 450, true],
  ['seedream-5.5', square, 200, true],
  ['wan-2.7', { duration: 2, resolution: '720p', ratio: '16:9' }, 5000, false],
  ['magi-2', { duration: 4, resolution: '1080p', ratio: '16:9' }, 3200, false],
  ['byteplus-tts-2', { voice: 'v' }, 3, false],
  ['gpt-image-2', { ...low, n: 1 }, 91, true],
  ['gpt-image-2.6-sunburst', low, 88, false],
] as const) {
  test(`AMR pricing preserves the reported precision for ${modelId} at ${credits} credits`, async () => {
    const id = 'voice' in parameters ? 'mock-speech-1' : 'duration' in parameters ? 'mock-video-1' : 'mock-image-1';
    const data = input(id, parameters, '0123456789');
    const model = { ...data.model, id: 'opendesign:' + modelId, modelId };
    if ('aspect_ratio' in parameters) {
      const profile = { aspect_ratio: parameters.aspect_ratio, resolution: parameters.resolution };
      model.nativeOptions = { profiles: { generations: { profiles: [profile, { ...profile, aspect_ratio: '16:9' }], default: profile } } };
    }
    const price = {
      model: modelId, credits, exact, is_estimate: true, waiver_applied: false,
      workspace_id: ctx.externalWorkspaceId, quote_expires_at: '2099-01-01T00:00:00Z',
    };
    const result = await quoteMediaGeneration({ estimateMedia: async () => price }, ctx, { ...data, model });
    assert.equal(result.exact, exact);
    assert.equal(result.expiresAt, price.quote_expires_at);
    if (result.exact) {
      assert.equal(result.totalUsd, credits / 10_000);
      assert.equal('estimatedUsd' in result, false);
      assert.equal('warning' in result, false);
    } else {
      assert.equal(result.estimatedUsd, credits / 10_000);
      assert.equal('totalUsd' in result, false);
      assert.match(result.warning, /actual provider usage/);
    }
  });
}

// No usable price in these catalog responses. A rejected estimate must
// never be converted to an exact total or a zero-cost estimate.
for (const [modelId, parameters, status, error] of [
  ['gpt-image-2.6-flare', low, 422, 'price_estimate_unavailable'],
  ['gpt-image-2.6-sunburst', low, 422, 'price_estimate_unavailable'],
  ['nano-banana-3', square, 500, 'model_unpriced'],
] as const) {
  test('AMR pricing propagates unavailable pricing for ' + modelId, async () => {
    const model = { ...image.model, id: 'opendesign:' + modelId, modelId };
    const gateway = new OpenDesignModelGateway({
      apiUrl: origin, linkUrl: origin, fetcher: async () => Response.json({ error }, { status }),
    });
    await assert.rejects(quoteMediaGeneration(gateway, ctx, { ...image, model, parameters }),
      (e: unknown) => e instanceof CloudError && e.details?.legacyCode === 'quote_unavailable' && e.details.upstreamStatus === status);
  });
}

test('rejects incomplete, stale, mismatched, ambiguous, zero, unsafe and unscoped prices without guessing', async () => {
  const unavailable = (error: unknown) => error instanceof CloudError && error.details?.legacyCode === 'quote_unavailable';
  for (const raw of [
    { ...quote, is_estimate: true, range: true },
    { ...quote, is_estimate: true, min_credits: 122, max_credits: 123 },
    { ...quote, exact: false, is_estimate: true, min_credits: 123, max_credits: 124 },
    { ...quote, is_estimate: 'true' },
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

for (const [name, extra] of Object.entries({
  'different bounds': { min_credits: 1, max_credits: 99 }, 'inverted bounds': { min_credits: 124, max_credits: 122 },
  'wrong lower bound': { min_credits: 1 }, 'wrong upper bound': { max_credits: 125 }, 'waived price': { waiver_applied: true },
})) {
  test('rejects a positive price with ' + name, async () => {
    const gateway = new OpenDesignModelGateway({ apiUrl: origin, linkUrl: origin, fetcher: async () => Response.json({ ...quote, ...extra }) });
    await assert.rejects(quoteMediaGeneration(gateway, ctx, image),
      (error: unknown) => error instanceof CloudError && error.details?.legacyCode === 'quote_unavailable');
  });
}

for (const [id, mode, endpoint, parameters] of [
  ['mock-image-1', 'text-to-image', 'images/edits', { images: ['raw-1', 'raw-2'] }],
  ['mock-image-1', 'text-to-image', 'images/generations', { mask_asset_id: 'raw' }],
  ['mock-image-1', 'text-to-image', 'images/generations', { frame_count: 8 }],
  ['mock-image-1', 'text-to-image', 'images/generations', { enable_web_search: true }],
  ['mock-image-1', 'text-to-image', 'images/generations', { high_thinking: true }],
  ['mock-image-1', 'text-to-image', 'images/generations', { future_tier: 'premium' }],
  ['mock-video-1', 'image-to-video', 'videos/tasks', { images: [{ asset_id: 'raw' }] }],
  ['mock-video-1', 'text-to-video', 'videos/tasks', { audios: [{ asset_id: 'raw' }] }],
  ['mock-video-1', 'text-to-video', 'videos/tasks', { dynamic_range: 'future' }],
  ['mock-music-1', 'text-to-audio', 'audio/music', { future_tier: 'premium' }],
  ['mock-speech-1', 'text-to-speech', 'audio/speech', { voice: 'v', speed: 0.5 }],
] as const) {
  test('refuses unpriced generation fields on ' + endpoint + ' ' + Object.keys(parameters).join(', '), async () => {
    const data = input(id, parameters);
    const prices: unknown[] = [];
    const submissions: unknown[] = [];
    const gateway = new OpenDesignModelGateway({ apiUrl: origin, linkUrl: origin, fetcher: async (url, init) => {
      const body = JSON.parse(String(init?.body));
      if (String(url).endsWith('/pricing/estimate')) {
        prices.push(body);
        return Response.json({ exact: true, credits: 50 });
      }
      assert.equal(url, origin + '/api/v1/media/' + endpoint);
      submissions.push(body);
      return Response.json({ task_id: 'task-1' });
    } });
    await gateway.submitTask(ctx, { ...data, jobId: 'job', inputs: [], modelId: id, modality: data.model.modality, mode });
    const base = { model: id, prompt: data.prompt };
    assert.deepEqual(submissions, [mode === 'text-to-speech'
      ? { model: id, voice: 'v', parameters: { speed: 0.5, text: data.prompt } }
      : mode === 'text-to-audio' ? { model: id, parameters: { ...parameters, prompt: data.prompt } }
      : { ...base, ...parameters }]);
    await assert.rejects(quoteMediaGeneration(gateway, ctx, data),
      (error: unknown) => error instanceof CloudError && error.details?.legacyCode === 'quote_unavailable');
    assert.deepEqual(prices, []);
  });
}

test('image edits preserve native and unknown counts and omit an undeclared single output', () => {
  const preflight = (parameters: Record<string, unknown>, n: number) => {
    const model = { ...image.model, nativeOptions: { ...image.model.nativeOptions, ...parameters } };
    return runMediaGenerationPreflight({
      modelForValidation: model, matchedCatalogModel: model, catalogModels: [model],
      parameters: { n }, resolvedRefs: [{ modality: 'image' }], prompt: image.prompt,
    });
  };
  assert.ok(!Object.hasOwn(preflight({ parameters: {} }, 1), 'n'));
  assert.throws(() => preflight({ parameters: {} }, 2), { code: 'INVALID_ARGUMENT' });
  for (const n of [1, 2]) {
    assert.equal(preflight({ parameters: { n: { type: 'integer' } } }, n).n, n);
    assert.equal(preflight({}, n).n, n);
  }
});

test('prices only pinned image edits and the flags sent by image generation', async () => {
  const requests: unknown[] = [];
  const gateway = new OpenDesignModelGateway({ apiUrl: origin, linkUrl: origin, fetcher: async (url, init) => {
    requests.push([String(url).split('/media/')[1], JSON.parse(String(init?.body))]);
    return Response.json({ ...quote, waiver_applied: false, min_credits: 123, max_credits: 123, task_id: 'task-1' });
  } });
  const data = input('mock-image-1', { output: { aspect_ratio: '1:1', resolution: '1K' }, thinking_level: 'high', web_search: true });
  await quoteMediaGeneration(gateway, ctx, { ...data, references: [{ modality: 'image' }] });
  await gateway.submitTask(ctx, { ...data, modelId: data.model.modelId, jobId: 'job', inputs: [{ remoteAssetId: 'uploaded' }],
    modality: 'image', mode: 'text-to-image' });
  assert.deepEqual(requests, [
    ['pricing/estimate', { mode: 'exact', model: 'mock-image-1', input_images: 1, operation: 'edits', size: '1K', resolution: '1K',
      ratio: '1:1', high_thinking: true, web_search: true }],
    ['images/edits', { model: 'mock-image-1', prompt: data.prompt, images: ['uploaded'], ...data.parameters }],
  ]);
});

test('rejects unpriced defaults, nested options and ambiguous usage before pricing', async () => {
  const video = input('mock-video-1');
  const sound = input('mock-music-1');
  const sfx = { ...sound, model: { ...sound.model, audioKind: 'sfx' as const } };
  const gateway = { estimateMedia: async () => quote };
  for (const request of [
    { ...image, model: { ...image.model, defaults: { frame_count: 8 } } },
    input('mock-image-1', { output: { aspect_ratio: '1:1', resolution: '1K', future_tier: true } }),
    input('mock-image-1', { thinking_level: ' HIGH ' }),
    input('mock-image-1', { web_search: 'true' }),
    { ...video, model: { ...video.model, defaults: { generate_audio: false }, nativeOptions: { supports_audio_toggle: false } } },
    { ...video, references: [{ modality: 'image' }, { modality: 'image' }] },
    { ...video, mode: 'text-to-speech' },
    { ...sound, mode: 'text-to-speech' },
    { ...sfx, parameters: { duration_seconds: 1.5 } },
    { ...sfx, parameters: { duration_seconds: 3, loop: true } },
  ]) {
    let calls = 0;
    await assert.rejects(quoteMediaGeneration({ estimateMedia: async () => { calls++; return gateway.estimateMedia(); } }, ctx, request),
      (error: unknown) => error instanceof CloudError && error.details?.legacyCode === 'quote_unavailable');
    assert.equal(calls, 0);
  }
});

test('pricing cases alone do not prove that a model accepts audio controls', async () => {
  const video = input('mock-video-1', { duration: 5, generate_audio: true });
  const model = { ...video.model, nativeOptions: { audio: { enum: ['on', 'off'] } } };
  let calls = 0;
  await assert.rejects(quoteMediaGeneration({ estimateMedia: async () => { calls++; return { credits: 50, exact: true }; } },
    ctx, { ...video, model }), (error: unknown) => error instanceof CloudError && error.details?.legacyCode === 'quote_unavailable');
  assert.equal(calls, 0);
});

test('prices the route-filtered default for the requested image operation without overriding explicit settings', async () => {
  const generation = { aspect_ratio: '16:9', resolution: '2K' };
  const edit = { aspect_ratio: '1:1', resolution: '1K' };
  const profiles = {
    generations: { profiles: [generation, edit], default: generation },
    edits: { profiles: [edit], default: edit },
  };
  const data = input('mock-image-1');
  const model = { ...data.model, nativeOptions: { profiles } };
  const specs: Record<string, unknown>[] = [];
  const gateway = { estimateMedia: async (_ctx: unknown, spec: Record<string, unknown>) => {
    specs.push(spec);
    return quote;
  } };
  await quoteMediaGeneration(gateway, ctx, { ...data, model });
  await quoteMediaGeneration(gateway, ctx, { ...data, model, references: [{ modality: 'image' }] });
  await quoteMediaGeneration(gateway, ctx, { ...data, model, parameters: { output: edit } });
  assert.deepEqual(specs.map(({ operation, ratio, resolution, size }) => [operation, ratio, resolution, size]), [
    ['generations', '16:9', '2K', '2K'], ['edits', '1:1', '1K', '1K'], ['generations', '1:1', '1K', '1K'],
  ]);
});

test('never prices an edit using a generation-only profile or an invalid operation default', async () => {
  const profile = { aspect_ratio: '16:9', resolution: '2K' };
  const generations = { profiles: [profile], default: profile };
  const data = input('mock-image-1');
  const gateway = { estimateMedia: async () => quote };
  for (const profiles of [{ generations }, { generations, edits: { profiles: [profile], default: { ...profile, resolution: '4K' } } }]) {
    await assert.rejects(quoteMediaGeneration(gateway, ctx, {
      ...data, model: { ...data.model, nativeOptions: { profiles } }, references: [{ modality: 'image' }],
    }), (error: unknown) => error instanceof CloudError && error.details?.legacyCode === 'quote_unavailable');
  }
});

test('accepts a single metered price without is_estimate only with an explicit false range', async () => {
  const price = { ...quote, exact: false, range: false };
  const result = await quoteMediaGeneration({ estimateMedia: async () => price }, ctx, image);
  assert.equal(result.exact, false);
  assert.equal(result.estimatedUsd, 0.0123);
  assert.equal('totalUsd' in result, false);
  assert.match(result.warning ?? '', /actual provider usage/);
  for (const raw of [{ ...price, is_estimate: false }, { ...price, range: true, is_estimate: true }, { ...price, max_credits: 124 }]) {
    await assert.rejects(quoteMediaGeneration({ estimateMedia: async () => raw }, ctx, image),
      (error: unknown) => error instanceof CloudError && error.details?.legacyCode === 'quote_unavailable');
  }
});

test('flat image models price the AMR 1K fallback and preserve saved generation quality', async () => {
  const specs: unknown[] = [];
  const gateway = new OpenDesignModelGateway({ apiUrl: origin, linkUrl: origin, fetcher: async (url, init) => {
    specs.push([String(url).split('/media/')[1], JSON.parse(String(init?.body))]);
    return Response.json(String(url).endsWith('/pricing/estimate') ? { exact: true, credits: 50 } : { task_id: 'task-1' });
  } });
  for (const [modelId, defaults] of [['seedream-5.5', {}], ['gpt-image-2.6-flare', { quality: 'medium' }]] as const) {
    const model = { ...image.model, id: 'opendesign:' + modelId, modelId, nativeOptions: {}, defaults };
    const data = { ...image, model, parameters: {} };
    await quoteMediaGeneration(gateway, ctx, data);
    await gateway.submitTask(ctx, { ...data, jobId: 'job', inputs: [], modelId, modality: 'image', mode: 'text-to-image' });
    assert.deepEqual(specs.splice(0), [
      ['pricing/estimate', { mode: 'exact', model: modelId, operation: 'generations', input_images: 0, resolution: '1K', size: '1K', ...defaults }],
      ['images/generations', { model: modelId, prompt: data.prompt, ...defaults }],
    ]);
  }
});
