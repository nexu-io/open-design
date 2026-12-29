import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import type { Amr, AmrMediaModality, Attribution } from '../../auth/amr.ts';
import type { CloudEnv } from '../../auth/session.ts';
import { handleCloudRouteError } from '../error-handler.ts';
import { promptRoutes } from './index.ts';

function createTestApp(
  submit: Amr['submit'],
  opts?: {
    memberId?: string;
    rateLimit?: { maxRequests?: number; windowMs?: number; now?: () => number };
    env?: NodeJS.ProcessEnv;
  },
) {
  const app = new Hono<CloudEnv>();
  app.onError((err, c) => handleCloudRouteError(err, c));
  app.use('*', async (c, next) => {
    c.set('actor', {
      workspaceId: 'ws_prompt_test',
      memberId: c.req.header('x-test-member') || opts?.memberId || 'mem_1',
      role: 'editor',
      appUserId: 'usr_1',
      writable: true,
    });
    await next();
  });
  app.route('/prompt', promptRoutes({ submit }, opts?.env ?? {}, { rateLimit: opts?.rateLimit }));
  return app;
}

test('OPEND-8397: POST /prompt/optimize uses cloud AMR Link LLM, preserves @mentions, and falls back to local on upstream failure', async () => {
  const calls: Array<{ actor: Attribution; modality: AmrMediaModality; payload: Record<string, unknown> }> = [];
  let failUpstream = false;

  const app = createTestApp(async (actor, _key, body, modality = 'video') => {
    calls.push({ actor, modality, payload: JSON.parse(body) as Record<string, unknown> });
    if (failUpstream) {
      return new Response('upstream unavailable', { status: 503 });
    }
    return new Response(
      JSON.stringify({
        model: 'deepseek-v4.1-flash',
        choices: [
          {
            message: {
              content: '"A neon-lit cyberpunk alley in heavy rain, low-angle dolly push, anamorphic bokeh"',
            },
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  });

  // 1. Happy path via cloud LLM with @mention preservation
  const okRes = await app.request('/prompt/optimize', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      prompt: '赛博朋克雨夜小巷里的 @[陆离]',
      nodeType: 'image',
      aspectRatio: '9:16',
      locale: 'zh',
      styleHints: ['电影质感'],
    }),
  });
  assert.equal(okRes.status, 200);
  const okBody = (await okRes.json()) as { optimizedPrompt: string; source: string; model?: string };
  assert.equal(okBody.source, 'llm');
  assert.equal(okBody.model, 'deepseek-v4.1-flash');
  assert.match(okBody.optimizedPrompt, /cyberpunk alley/i);
  assert.ok(okBody.optimizedPrompt.includes('@[陆离]'), 'must preserve @mention token verbatim');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].modality, 'text');
  assert.equal(calls[0].actor.workspaceId, 'ws_prompt_test');
  assert.equal(calls[0].payload.stream, false);

  // 2. Upstream failure falls back gracefully to deterministic local optimization (never 500)
  failUpstream = true;
  const fbRes = await app.request('/prompt/optimize', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      prompt: '雨夜霓虹街道',
      nodeType: 'video',
      locale: 'zh',
    }),
  });
  assert.equal(fbRes.status, 200);
  const fbBody = (await fbRes.json()) as { optimizedPrompt: string; source: string };
  assert.equal(fbBody.source, 'local');
  assert.ok(fbBody.optimizedPrompt.includes('雨夜霓虹街道'));

  // 3. Empty prompt rejected with 400
  const emptyRes = await app.request('/prompt/optimize', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: '   ', nodeType: 'image' }),
  });
  assert.equal(emptyRes.status, 400);
});

test('OPEND-8397: POST /prompt/translate handles zh->en, en->zh, multi-part content, fallback model, and unavailable fallback', async () => {
  let mode: 'zh-to-en' | 'en-to-zh-parts' | 'fallback-second' | 'all-fail' = 'zh-to-en';
  const attemptedModels: string[] = [];

  const app = createTestApp(async (_actor, _key, body, modality = 'video') => {
    assert.equal(modality, 'text');
    const parsed = JSON.parse(body) as { model: string };
    attemptedModels.push(parsed.model);

    if (mode === 'zh-to-en') {
      return new Response(
        JSON.stringify({
          model: parsed.model,
          choices: [{ message: { content: 'Close-up of @[Hero] standing on a rain-slick rooftop at dawn' } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (mode === 'en-to-zh-parts') {
      return new Response(
        JSON.stringify({
          model: parsed.model,
          choices: [{ message: { content: [{ type: 'text', text: '黎明雨后天台上的特写镜头' }] } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (mode === 'fallback-second') {
      if (attemptedModels.length === 1) {
        return new Response('model not found', { status: 404 });
      }
      return new Response(
        JSON.stringify({
          model: parsed.model,
          choices: [{ message: { content: 'Recovered translation via secondary model' } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response('quota error', { status: 402 });
  });

  // 1. Auto-detect Chinese -> English
  const zhRes = await app.request('/prompt/translate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: '黎明雨后天台上 @[Hero] 的特写镜头', nodeType: 'image' }),
  });
  assert.equal(zhRes.status, 200);
  const zhBody = (await zhRes.json()) as { translatedPrompt: string; source: string; targetLang: string };
  assert.equal(zhBody.source, 'llm');
  assert.equal(zhBody.targetLang, 'en');
  assert.ok(zhBody.translatedPrompt.includes('@[Hero]'));

  // 2. Auto-detect English -> Chinese with multi-part OpenAI content array
  mode = 'en-to-zh-parts';
  const enRes = await app.request('/prompt/translate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: 'Close-up on a rain-slick rooftop at dawn', nodeType: 'video' }),
  });
  assert.equal(enRes.status, 200);
  const enBody = (await enRes.json()) as { translatedPrompt: string; source: string; targetLang: string };
  assert.equal(enBody.source, 'llm');
  assert.equal(enBody.targetLang, 'zh');
  assert.equal(enBody.translatedPrompt, '黎明雨后天台上的特写镜头');

  // 3. First candidate 404 automatically retries second configured cloud text model
  mode = 'fallback-second';
  attemptedModels.length = 0;
  const fbRes = await app.request('/prompt/translate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: '古风长廊镜头', targetLang: 'en' }),
  });
  assert.equal(fbRes.status, 200);
  const fbBody = (await fbRes.json()) as { translatedPrompt: string; source: string };
  assert.equal(fbBody.source, 'llm');
  assert.equal(fbBody.translatedPrompt, 'Recovered translation via secondary model');
  assert.equal(attemptedModels.length, 2);

  // 4. 402 billing failure does NOT retry secondary model and returns source:'unavailable'
  mode = 'all-fail';
  attemptedModels.length = 0;
  const unavailRes = await app.request('/prompt/translate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: '测试翻译', targetLang: 'en' }),
  });
  assert.equal(unavailRes.status, 200);
  const unavailBody = (await unavailRes.json()) as { translatedPrompt: string; source: string; targetLang: string };
  assert.equal(unavailBody.source, 'unavailable');
  assert.equal(unavailBody.targetLang, 'en');
  assert.equal(attemptedModels.length, 1);
});

test('OPEND-8397: prompt routes enforce per-member sliding-window rate limits with Retry-After', async () => {
  let clock = 1_000_000;
  const app = createTestApp(
    async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: 'Optimized prompt' } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    { rateLimit: { maxRequests: 2, windowMs: 60_000, now: () => clock } },
  );

  const post = (member: string) =>
    app.request('/prompt/optimize', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-member': member },
      body: JSON.stringify({ prompt: 'hello world', nodeType: 'image' }),
    });

  assert.equal((await post('mem_a')).status, 200);
  assert.equal((await post('mem_a')).status, 200);
  const limited = await post('mem_a');
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) >= 1);
  const limitedBody = (await limited.json()) as { error: string };
  assert.equal(limitedBody.error, 'RATE_LIMITED');

  // Another member in the same workspace is not blocked by mem_a's quota
  assert.equal((await post('mem_b')).status, 200);

  // After window elapses, mem_a recovers
  clock += 61_000;
  assert.equal((await post('mem_a')).status, 200);
});

test('OPEND-8397: reserves reasoning-model max_tokens headroom and retries fallback if primary truncates with finish_reason=length', async () => {
  const sentBodies: Array<{ model: string; max_tokens?: number }> = [];
  const app = createTestApp(async (_actor, _key, body) => {
    const parsed = JSON.parse(body) as { model: string; max_tokens?: number };
    sentBodies.push(parsed);
    if (sentBodies.length === 1) {
      return new Response(
        JSON.stringify({
          model: parsed.model,
          choices: [
            {
              message: { content: '@[陆离] 9:16竖屏电影级构图，赛博朋' },
              finish_reason: 'length',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        model: parsed.model,
        choices: [
          {
            message: { content: '@[陆离] 9:16竖屏电影级构图，赛博朋克霓虹雨夜小巷，低角度仰拍。' },
            finish_reason: 'stop',
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  });

  const res = await app.request('/prompt/optimize', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      prompt: '赛博朋克雨夜小巷里的 @[陆离]',
      nodeType: 'image',
      aspectRatio: '9:16',
      locale: 'zh',
    }),
  });
  assert.equal(res.status, 200);
  const data = (await res.json()) as { optimizedPrompt: string; source: string };
  assert.equal(data.source, 'llm');
  assert.equal(sentBodies.length, 2, 'must reject finish_reason=length and try secondary candidate');
  assert.ok((sentBodies[0].max_tokens ?? 0) >= 2048, `expected reasoning headroom >= 2048, got ${sentBodies[0].max_tokens}`);
  assert.ok(data.optimizedPrompt.includes('低角度仰拍'));
});
