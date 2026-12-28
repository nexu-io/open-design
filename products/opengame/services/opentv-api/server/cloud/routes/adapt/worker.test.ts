import assert from 'node:assert/strict';
import { it } from 'node:test';
import { shootingShots } from './workflow.ts';
import { selection } from './analysis-clock.ts';
import { creativeRoute, normalizeAnalyzeResult, parseCreativeResult, requestTimeoutMs, services } from './worker.ts';

it('extends the deadline for video reads without changing text or media calls', () => {
  assert.equal(requestTimeoutMs(true, true), 285_000);
  assert.equal(requestTimeoutMs(true, false), 210_000);
  assert.equal(requestTimeoutMs(false, false), 15_000);
});

it('sends video frames to the reader only and uses the configured text writer for story and script work', () => {
  const env = { OPENTV_ADAPT_MODEL: 'reader', OPENTV_ADAPT_TEXT_MODEL: 'writer' };
  const text = { model: 'writer', attachSheet: false };
  assert.deepEqual(creativeRoute(env, 'adapt_analyze', true), { model: 'reader', attachSheet: true });
  assert.deepEqual(creativeRoute(env, 'adapt_analyze', false), text);
  for (const kind of ['adapt_draft_script', 'adapt_regenerate_suggestions', 'adapt_replan', 'adapt_revise_shot'] as const) {
    assert.deepEqual(creativeRoute(env, kind, true), text);
    assert.deepEqual(creativeRoute(env, kind, false), text);
  }
});

it('keeps legacy deployments on their single configured multimodal route unless opted in', () => {
  assert.deepEqual(creativeRoute({ OPENTV_ADAPT_MODEL: 'configured' }, 'adapt_draft_script', true),
    { model: 'configured', attachSheet: true });
  assert.deepEqual(creativeRoute({}, 'adapt_analyze', true),
    { model: 'gemini-4-neon', attachSheet: true });
  assert.deepEqual(creativeRoute({ OPENTV_ADAPT_MODEL: 'google/gemini-4-neon' }, 'adapt_analyze', true),
    { model: 'google/gemini-4-neon', attachSheet: true });
  assert.deepEqual(creativeRoute({}, 'adapt_analyze', false),
    { model: 'deepseek-v4.1-flash-1214', attachSheet: false });
});

it('keeps fractional timing in the draft and rounds up only for the priced video workflow', () => {
  const draft = [{ index: 1, durationSec: 3.5 }, { index: 2, durationSec: 4 }];
  const takes = shootingShots(draft);
  assert.equal(takes[0].durationSec, 4);
  assert.equal(takes[0].requestedDurationSec, 3.5);
  assert.equal(draft[0].durationSec, 3.5);
  assert.deepEqual(takes[1], draft[1]);
});

it('accepts a single JSON string wrapper from the reader but still requires an object', () => {
  const value = { suggestions: [{ title: '早餐' }] };
  const json = JSON.stringify(value);
  assert.deepEqual(parseCreativeResult(json), value);
  assert.deepEqual(parseCreativeResult(JSON.stringify(json)), value);
  assert.deepEqual(parseCreativeResult('```json\n' + json + '\n```'), value);
  assert.deepEqual(parseCreativeResult('Here is the breakdown:\n```json\n' + json + '\n```\nDone.'), value);
  assert.deepEqual(parseCreativeResult([{ type: 'text', text: json }]), value);
  assert.deepEqual(
    normalizeAnalyzeResult({ analysis: { logline: 'wrapped', adaptationSuggestions: [{ id: 's1', title: 'A' }] } }),
    { logline: 'wrapped', adaptationSuggestions: [{ id: 's1', title: 'A' }], suggestions: [{ id: 's1', title: 'A' }] },
  );
  for (const text of ['[1]', 'null', '"hello"', JSON.stringify(JSON.stringify(json)), '']) {
    assert.throws(() => parseCreativeResult(text), { message: 'Invalid adaptation JSON output' });
  }
});

it('OPEND-8515: falls back from video clip input to contact sheet frames and fallback vision model when upstream rejects MP4 or reader model', async () => {
  const { createHash } = await import('node:crypto');
  const actor = { appUserId: 'u', memberId: 'm', workspaceId: 'w', writable: true, role: 'owner' as const };
  const sheetBytes = Buffer.from('fake-jpg');
  const clipBytes = Buffer.from('fake-mp4');
  const sheetSha = createHash('sha256').update(sheetBytes).digest('hex');
  const clipSha = createHash('sha256').update(clipBytes).digest('hex');
  const db = { query: async () => ({ rowCount: 1 }) } as unknown as import('pg').Pool;
  const { stores } = await import('../assets/media.ts');
  stores.set(db, {
    client: {
      send: async (cmd: { input?: { Key?: string } }) => {
        const key = String(cmd?.input?.Key ?? '');
        const bytes = key.endsWith(clipSha) ? clipBytes : sheetBytes;
        return { Body: { transformToWebStream: () => new Response(bytes).body! }, ContentLength: bytes.length };
      },
    },
    signGet: async (k: string) => `https://signed.invalid/${k}`,
  } as unknown as import('../../storage/index.ts').Storage);

  const baseEnv = {
    AMR_API_INTERNAL_URL: 'https://mock.invalid',
    AMR_LINK_INTERNAL_URL: 'https://mock.invalid',
    AMR_INTERNAL_TOKEN: 'test',
    S3_BUCKET: 'test-bucket',
  };

  for (const id of ['gemini-4-neon', 'google/gemini-4-neon']) {
    const requests: { model: string; input: string; durationSec: number }[] = [];
    const configured = services(db, { ...baseEnv, OPENTV_ADAPT_MODEL: id }, async () => ({}), async (_url, req) => {
      const body = JSON.parse(String(req?.body));
      const [facts, media] = body.messages[1].content;
      requests.push({ model: body.model, input: media.image_url.url, durationSec: JSON.parse(facts.text).durationSec });
      return Response.json({ choices: [{ message: { content: '{"suggestions":[{"id":"a"}]}' } }] });
    });
    const result = await configured.generate(
      { jobId: 'vid-primary', workspaceId: 'w', sessionHash: 's', kind: 'adapt_analyze', input: {} },
      actor, {}, sheetSha, [clipSha], selection({ duration: 230, hasAudio: true }, { startSec: 30 }, 24),
    );
    assert.equal(result.coverageMode, 'video');
    assert.equal(result.audioFallback, undefined);
    assert.deepEqual(requests, [{ model: id, input: 'data:video/mp4;base64,' + clipBytes.toString('base64'), durationSec: 200 }]);
  }

  // Case 1: Video clip rejected with 400 -> retries same reader with inline contact.jpg (non-streaming).
  const case1Calls: Array<{ key: string; model: string; stream?: boolean; urlPrefix: string }> = [];
  const api1 = services(db, baseEnv, async () => ({}), async (_url, req) => {
    const headers = new Headers(req?.headers);
    const body = JSON.parse(String(req?.body));
    const parts = body.messages[1].content as Array<{ type: string; image_url?: { url: string } }>;
    const mediaUrl = parts.find(p => p.type === 'image_url')?.image_url?.url ?? '';
    case1Calls.push({ key: headers.get('idempotency-key')!, model: body.model, stream: body.stream, urlPrefix: mediaUrl.slice(0, 24) });
    if (mediaUrl.startsWith('data:video/mp4;base64,')) {
      return new Response('video not supported', { status: 400 });
    }
    return Response.json({
      choices: [{
        finish_reason: 'stop',
        message: { content: '```json\n{"logline":"ok-frames","suggestions":[{"id":"s1","title":"t"}]}\n```' },
      }],
    });
  });
  const res1 = await api1.generate(
    { jobId: 'vid-fb-1', workspaceId: 'w', sessionHash: 's', kind: 'adapt_analyze', input: { locale: 'zh-CN' } },
    actor,
    { sourceTitle: 'Test' },
    sheetSha,
    [clipSha],
  );
  assert.equal(res1.coverageMode, 'frames');
  assert.equal(res1.modelUsed, 'gemini-4-neon');
  assert.equal(res1.audioFallback, 'failed');
  assert.equal(res1.logline, 'ok-frames');
  assert.equal(case1Calls.length, 2);
  assert.equal(case1Calls[0].urlPrefix, 'data:video/mp4;base64,Zm');
  assert.equal(case1Calls[0].stream, true);
  assert.equal(case1Calls[1].key, 'vid-fb-1-frames');
  assert.equal(case1Calls[1].stream, undefined);
  assert.match(case1Calls[1].urlPrefix, /^data:image\/jpeg;base64,/);

  // Case 2: Primary reader model returns 404 (unprovisioned) -> jumps directly to fallback vision model with contact.jpg.
  const case2Calls: Array<{ key: string; model: string; urlPrefix: string }> = [];
  const api2 = services(db, baseEnv, async () => ({}), async (_url, req) => {
    const headers = new Headers(req?.headers);
    const body = JSON.parse(String(req?.body));
    const parts = body.messages[1].content as Array<{ type: string; image_url?: { url: string } }>;
    const mediaUrl = parts.find(p => p.type === 'image_url')?.image_url?.url ?? '';
    case2Calls.push({ key: headers.get('idempotency-key')!, model: body.model, urlPrefix: mediaUrl.slice(0, 24) });
    if (body.model === 'gemini-4-neon') {
      return new Response('model not found', { status: 404 });
    }
    const evidence = JSON.parse(body.messages[1].content[0].text);
    assert.equal(evidence.durationSec, 196.933333);
    assert.equal(evidence.frameTimes.length, 24);
    assert.equal(evidence.frameTimes.at(-1), 196.533);
    assert.match(body.messages[0].content, /There is no audio/);
    assert.match(body.messages[0].content, /startSec and endSec/);
    return Response.json({
      choices: [{
        finish_reason: 'STOP',
        message: { content: '{"logline":"ok-gemini-3.8","suggestions":[{"id":"s1","title":"t"}]}' },
      }],
    });
  });
  const res2 = await api2.generate(
    { jobId: 'vid-fb-2', workspaceId: 'w', sessionHash: 's', kind: 'adapt_analyze', input: { locale: 'zh-CN' } },
    actor,
    { sourceTitle: 'Test' },
    sheetSha,
    [clipSha],
    selection({ duration: 196.933333, hasAudio: true }, {}, 24),
  );
  assert.equal(res2.coverageMode, 'frames');
  assert.equal(res2.modelUsed, 'gemini-3.8-flash');
  assert.equal(res2.logline, 'ok-gemini-3.8');
  assert.equal(case2Calls.length, 2);
  assert.equal(case2Calls[1].key, 'vid-fb-2-frames-fallback');
  assert.equal(case2Calls[1].model, 'gemini-3.8-flash');
  assert.match(case2Calls[1].urlPrefix, /^data:image\/jpeg;base64,/);

  // Case 3: Primary reader returns wrapped { analysis: { ... } } OR missing suggestions -> normalizes or falls back cleanly.
  const apiWrapped = services(db, baseEnv, async () => ({}), async (_url, req) => {
    const body = JSON.parse(String(req?.body));
    if (body.model === 'gemini-4-neon') {
      return Response.json({
        choices: [{ finish_reason: 'stop', message: { content: '{"logline":"missing suggestions"}' } }],
      });
    }
    return Response.json({
      choices: [{
        finish_reason: 'stop',
        message: {
          content: [{ type: 'text', text: 'Analysis:\n```json\n{"analysis":{"logline":"unwrapped","suggestions":[{"id":"s1","title":"ok"}]}}\n```' }],
        },
      }],
    });
  });
  const resWrapped = await apiWrapped.generate(
    { jobId: 'vid-fb-wrap', workspaceId: 'w', sessionHash: 's', kind: 'adapt_analyze', input: { locale: 'zh-CN' } },
    actor,
    { analysis: { sourceTitle: 'Test', sourceKind: 'sample', aspectRatio: '9:16', suggestions: [] }, request: { locale: 'zh-CN' } },
    sheetSha,
    [clipSha],
  );
  assert.equal(resWrapped.coverageMode, 'frames');
  assert.equal(resWrapped.modelUsed, 'gemini-3.8-flash');
  assert.equal(resWrapped.logline, 'unwrapped');
  assert.equal(Array.isArray(resWrapped.suggestions), true);

  // Case 4: 402 billing refusal must NOT trigger fallback retries.
  let billingCalls = 0;
  const api3 = services(db, baseEnv, async () => ({}), async () => {
    billingCalls += 1;
    return new Response('insufficient balance', { status: 402 });
  });
  await assert.rejects(
    api3.generate(
      { jobId: 'vid-fb-3', workspaceId: 'w', sessionHash: 's', kind: 'adapt_analyze', input: {} },
      actor,
      { sourceTitle: 'Test' },
      sheetSha,
      [clipSha],
    ),
    { message: 'INSUFFICIENT_BALANCE' },
  );
  assert.equal(billingCalls, 1);
});

function directorFixture(respond: (key: string) => Response, targetDurationSec?: number) {
  const env = { AMR_API_INTERNAL_URL: 'https://mock.invalid', AMR_INTERNAL_TOKEN: 'test', OPENTV_ADAPT_DIRECTOR: '0' };
  const actor = { appUserId: 'u', memberId: 'm', workspaceId: 'w', writable: true, role: 'owner' };
  const job = { jobId: 'j', workspaceId: 'w', sessionHash: 'session', kind: 'adapt_draft_script' as const, input: {} };
  const draft = { adaptedTitle: '雨过', logline: '雨停了。',
    characters: [{ id: 'a', name: '阿晴', visualPrompt: '卫衣' }],
    scenes: [{ id: 's', name: '天台', visualPrompt: '雨后' }],
    shots: [{ title: '放晴', characterIds: ['a'], durationSec: 5, sceneId: 's', camera: '近景',
      visualPrompt: '阿晴撑伞', motionPrompt: '阿晴收伞。', lines: [] }] };
  let active = true;
  const db = { query: async () => ({ rowCount: Number(active) }) } as unknown as import('pg').Pool;
  const calls: string[] = [];
  const api = services(db, env, async () => ({}), async (url, req) => {
    const reqHeaders = new Headers(req?.headers);
    if (String(url).endsWith('/models')) {
      assert.equal(reqHeaders.get('x-workspace-role'), 'owner');
      return Response.json({ models: [{ model: 'wan3.0-video-prime', kind: 'video',
        capabilities: { durations: { values: [5] }, ratios: { values: ['9:16'] }, resolutions: { values: ['720p'] } } }] });
    }
    assert.equal(reqHeaders.has('x-workspace-role'), false);
    const key = reqHeaders.get('idempotency-key')!;
    calls.push(key);
    const body = JSON.parse(String(req?.body));
    assert.equal(body.model, 'deepseek-v4.1-flash-1214');
    if (key.startsWith('j-director-')) {
      assert.equal(body.stream, undefined);
      assert.deepEqual(body.tools.map((t: { function: { name: string } }) => t.function.name), ['revise', 'approve']);
      return respond(key);
    }
    assert.equal(body.stream, true);
    const longWrite = key === 'j' && targetDurationSec === 60;
    assert.equal(body.max_tokens, longWrite ? 32768 : 24576);
    const repaired = targetDurationSec ? { ...draft, shots: Array.from({ length: targetDurationSec / 5 }, (_, i) =>
      ({ ...draft.shots[0], takeId: 't' + i, handoff: 'reset' })) } : draft;
    const content = JSON.stringify(key === 'j' ? {} : key === 'j-repair' ? repaired : { edits: [] });
    if (key === 'j-repair') {
      const frame = JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] });
      return new Response('data: ' + frame + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    }
    return Response.json({ choices: [{ message: { content } }] });
  });
  return { api, actor, job, env, calls, cancel() { active = false; } };
}

it('adds reasoning headroom only to the initial long script, never to a short script, repair or review', async () => {
  for (const targetDurationSec of [30, 60]) {
    const { api, actor, job, calls } = directorFixture(() => { throw new Error('Unexpected director request'); }, targetDurationSec);
    const result = await api.generate({ ...job, input: { targetDurationSec } }, actor, { analysis: {} });
    assert.equal(result.targetDurationSec, targetDurationSec);
    assert.deepEqual(calls, ['j', 'j-repair', 'j-review']);
  }
});

it('sends different request keys for writer, repair and director and stops when the job is cancelled', async () => {
  const { api, actor, job, env, calls, cancel } = directorFixture(() =>
    Response.json({ error: { code: 'unsupported_parameter', param: 'tools' } }, { status: 400 }));
  const result = await api.generate(job, actor, { analysis: {} });
  assert.deepEqual(calls, ['j', 'j-repair', 'j-review']);
  assert.equal(result.initialReview, 'passed');
  const selected = { ...job, input: { directorPass: true } };
  calls.length = 0;
  await api.generate(selected, actor, { analysis: {} });
  assert.deepEqual(calls, ['j', 'j-repair', 'j-review']);
  Reflect.deleteProperty(env, 'OPENTV_ADAPT_DIRECTOR');
  calls.length = 0;
  await api.generate(job, actor, { analysis: {} });
  assert.deepEqual(calls, ['j', 'j-repair', 'j-review']);
  calls.length = 0;
  await api.generate(selected, actor, { analysis: {} });
  assert.deepEqual(calls, ['j', 'j-repair', 'j-director-1', 'j-review']);
  env.OPENTV_ADAPT_DIRECTOR = '1';
  calls.length = 0;
  for (const input of [{}, { directorPass: false }]) {
    await api.generate({ ...job, input }, actor, { analysis: {} });
    assert.deepEqual(calls, ['j', 'j-repair', 'j-review']);
    calls.length = 0;
  }
  const fallback = await api.generate(selected, actor, { analysis: {} });
  assert.deepEqual(calls, ['j', 'j-repair', 'j-director-1', 'j-review']);
  assert.equal(fallback.directorStatus, 'unavailable');
  assert.equal(fallback.initialReview, 'passed');
  assert.deepEqual(fallback.shots, result.shots);
  cancel();
  calls.length = 0;
  await assert.rejects(api.generate(job, actor, { analysis: {} }), /cancelled/);
  assert.deepEqual(calls, ['j']);
});

it('stops before paid review on a failed director request in either turn', async () => {
  const revision = { id: '1', type: 'function', function: { name: 'revise',
    arguments: JSON.stringify({ changes: [{ index: 1, camera: '中景' }] }) } };
  for (const [status, message] of [
    [402, 'INSUFFICIENT_BALANCE'], [408, 'MODEL_TIMEOUT'], [504, 'MODEL_TIMEOUT'], [524, 'MODEL_TIMEOUT'],
    ['timeout', 'MODEL_TIMEOUT'], [400, 'Adapt generation rejected'], [500, 'Adapt generation rejected'],
    [200, 'Adapt generation rejected'],
  ] as const) {
    for (const turn of [1, 2]) {
      const { api, actor, job, env, calls } = directorFixture(key => {
        if (key !== 'j-director-' + turn) return Response.json({ choices: [{ message: { tool_calls: [revision] } }] });
        if (status === 'timeout') throw new DOMException('Deadline expired', 'TimeoutError');
        return Response.json({ error: { code: 'unsupported_parameter', param: 'model' } }, { status });
      });
      env.OPENTV_ADAPT_DIRECTOR = '1';
      const selected = { ...job, input: { directorPass: true } };
      await assert.rejects(api.generate(selected, actor, { analysis: {} }), { message });
      assert.deepEqual(calls, ['j', 'j-repair', 'j-director-1', 'j-director-2'].slice(0, 2 + turn));
    }
  }
});
