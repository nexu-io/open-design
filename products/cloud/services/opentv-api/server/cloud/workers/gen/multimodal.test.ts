import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import type { Pool } from 'pg';
import { media as createPilotMedia, normalizeCloudMediaModel } from '../../pilot/media.ts';
import { normalizeGeneratedAssetId } from '../../routes/assets/media.ts';
import { assets as createAssetsRoutes } from '../../routes/assets/index.ts';
import { Hono } from 'hono';
import type { CloudEnv } from '../../auth/session.ts';
import type { Storage } from '../../storage/index.ts';
import type { StructuredLogEntry } from '@powerformer/lens/node';
import { amr as createAmr, digest, type Amr } from '../../auth/amr.ts';
import { metrics } from '../../metrics.ts';
import { computeConcurrencyRetryDelayMs, dispatch, submitVideo, inspectDue, recoverStaleEditorHandoffs, type Services } from './orders.ts';
import { guardApiRequests } from '../../../request-guard.ts';
import { buildCloudVideoBody, orderKey, planSteps, type Plan } from './plan.ts';
import { advance, CONCURRENCY_PACE_TTL_MS, transport, type ReleaseSlotOptions, type SlotAcquisitionResult, type Transport } from './queue.ts';
import { media as createMedia, writeNodeFailure } from './media.ts';

describe('Cloud Multimodal Generation Pipeline (Image / Video / Audio / Text)', () => {
  it('plans image, video, audio (speech & music), and text steps with opendesign: prefix stripped and DAG dependencies preserved', () => {
    const graph = {
      nodes: [
        { id: 'txt-1', type: 'text' as const, position: { x: 0, y: 0 }, data: { nodeType: 'text' as const, status: 'idle' as const, label: 'Brief', prompt: 'Cyberpunk rain alley' } },
        { id: 'img-1', type: 'image' as const, position: { x: 320, y: 0 }, data: { nodeType: 'image' as const, status: 'idle' as const, label: 'KF1', model: 'opendesign:nano-banana-2', prompt: 'Hero detective', aspectRatio: '9:16' as const, resolution: '1K' } },
        { id: 'vid-1', type: 'video' as const, position: { x: 640, y: 0 }, data: { nodeType: 'video' as const, status: 'idle' as const, label: 'Shot1', model: 'opendesign:happywan', prompt: 'Slow push-in', durationSec: 5, aspectRatio: '9:16' as const, resolution: '720p', generateAudio: false } },
        { id: 'aud-tts', type: 'audio' as const, position: { x: 640, y: 320 }, data: { nodeType: 'audio' as const, status: 'idle' as const, label: 'VO', model: 'opendesign:byteplus-tts-2', mode: 'text-to-speech' as const, prompt: '雨夜降临了', voiceId: 'zh_female_vv_uranus_bigtts' } },
        { id: 'aud-bgm', type: 'audio' as const, position: { x: 640, y: 640 }, data: { nodeType: 'audio' as const, status: 'idle' as const, label: 'BGM', model: 'opendesign:elevenlabs-music-v2', mode: 'text-to-music' as const, prompt: 'dark synthwave pulse' } },
      ],
      edges: [
        { id: 'e1', source: 'txt-1', target: 'img-1' },
        { id: 'e2', source: 'img-1', target: 'vid-1' },
      ],
    };

    const steps = planSteps(graph);
    assert.deepEqual(
      steps.map(s => [s.nodeId, s.modality, s.parents]),
      [
        ['img-1', 'image', []],
        ['vid-1', 'video', ['img-1']],
        ['aud-tts', 'audio', []],
        ['aud-bgm', 'audio', []],
      ],
    );
    const imgBody = JSON.parse(steps[0].body);
    assert.equal(imgBody.model, 'nano-banana-2');
    assert.equal(imgBody.prompt, 'Cyberpunk rain alley\nHero detective');
    assert.deepEqual(imgBody.output, { aspect_ratio: '9:16', resolution: '1K' });

    const vidBody = JSON.parse(steps[1].body);
    assert.equal(vidBody.model, 'happywan');
    assert.equal(vidBody.duration, 5);
    assert.equal(vidBody.resolution, '720p');
    assert.equal(vidBody.generate_audio, false);

    const ttsBody = JSON.parse(steps[2].body);
    assert.equal(ttsBody.model, 'byteplus-tts-2');
    assert.equal(ttsBody.voice, 'zh_female_vv_uranus_bigtts');
    assert.deepEqual(ttsBody.parameters, { text: '雨夜降临了' });

    const bgmBody = JSON.parse(steps[3].body);
    assert.equal(bgmBody.model, 'elevenlabs-music-v2');
    assert.deepEqual(bgmBody.parameters, { prompt: 'dark synthwave pulse' });

    // Single targeted text node planning succeeds with chat/completions payload
    const textOnly = planSteps(graph, 'txt-1');
    assert.equal(textOnly.length, 1);
    assert.equal(textOnly[0].modality, 'text');
    assert.equal(JSON.parse(textOnly[0].body).model, 'gemini-3.8-flash');
    assert.equal(JSON.parse(textOnly[0].body).messages[0].content, 'Cyberpunk rain alley');
  });

  it('calls AMR pricing/estimate without hardcoded operation="generations" and maps /v1/media/models catalog', async () => {
    const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
      calls.push({ url, method: init?.method ?? 'GET', body });
      if (url.includes('/models')) {
        return new Response(
          JSON.stringify({
            models: [
              { model: 'nano-banana-2', kind: 'image', display_name: 'Nano Banana 2', capabilities: { resolutions: ['1K', '2K'] } },
              { model: 'happywan', kind: 'video', display_name: 'HappyWan', capabilities: { resolutions: ['480p', '720p'], durations: [5, 10] } },
              { model: 'byteplus-tts-2', kind: 'audio_speech', display_name: 'BytePlus TTS 2' },
              { model: 'hy-3d-3.6', kind: '3d', display_name: 'Hunyuan 3D 3.6' },
              { model: 'future-mesh-gen', kind: 'mesh', display_name: 'Future Mesh Gen' },
              { model: 'future-3d-ops', display_name: 'Future 3D Ops', operations: ['text_to_model', 'image_to_model'] },
              { model: 'text-embedding-v4', kind: 'embedding', display_name: 'Embedding Model' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ exact: true, credits: 250 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const pm = createPilotMedia(
      { AMR_API_INTERNAL_URL: 'https://amr.internal/', AMR_INTERNAL_TOKEN: 'test-token-1234' },
      mockFetch,
    );
    const actor = { workspaceId: 'ws-1', memberId: 'm-1', role: 'editor', appUserId: 'u-1', writable: true };

    const catalog = await pm.catalog(actor);
    assert.ok(catalog.some(m => m.id === 'opendesign:nano-banana-2' && m.modality === 'image'));
    assert.ok(catalog.some(m => m.id === 'opendesign:happywan' && m.modality === 'video'));
    assert.ok(catalog.some(m => m.id === 'opendesign:byteplus-tts-2' && m.modality === 'audio'));
    assert.ok(catalog.some(m => m.modality === 'text'));
    assert.equal(catalog.some(m => /hy-3d|future-mesh|future-3d|embedding/i.test(m.id)), false, 'non-2D/3D/mesh/embedding AMR models must NOT leak into the image catalog');

    const vidCredits = await pm.estimate(actor, {
      model: 'opendesign:happywan',
      nodeType: 'video',
      resolution: '720p',
      durationSec: 5,
      aspectRatio: '9:16',
      generateAudio: false,
    });
    assert.equal(vidCredits, 250n);
    const vidEstimateBody = calls[1].body!;
    assert.equal(vidEstimateBody.model, 'happywan');
    assert.equal('operation' in vidEstimateBody, false, 'must NOT hardcode operation="generations" on video pricing');
    assert.equal(vidEstimateBody.duration, 5);
    assert.equal(vidEstimateBody.resolution, '720p');
    assert.equal(vidEstimateBody.audio, 'off');

    const imgCredits = await pm.estimate(actor, {
      model: 'opendesign:nano-banana-2',
      nodeType: 'image',
      aspectRatio: '9:16',
    });
    assert.equal(imgCredits, 250n);
    const imgEstimateBody = calls[2].body!;
    assert.equal(imgEstimateBody.size, '1K');
    assert.equal(imgEstimateBody.resolution, '1K');
    assert.equal('operation' in imgEstimateBody, false);
  });

  it('dispatches sync image, sync audio bytes, and text chat completions to AMR and writes takes + canvas:updated SSE', async () => {
    const amrCalls: Array<{ url: string; body?: string }> = [];
    const savedUrls: string[] = [];
    const savedBytes: string[] = [];
    const publishedEvents: Array<{ topic: string; payload: Record<string, unknown> }> = [];
    const writtenTakes: Array<{ kind: string; text?: string }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      amrCalls.push({ url, body: typeof init?.body === 'string' ? init.body : undefined });
      if (url.includes('/internal/identity/')) {
        return new Response(
          JSON.stringify({
            active: true,
            status: 'active',
            accessRevokedAt: null,
            authUserId: 'auth-1',
            appUserId: 'app-1',
            workspace: {
              workspaceId: 'ws-1',
              workspaceMemberId: 'm-1',
              role: 'editor',
              lifecycleState: 'active',
              effectiveWriteAccess: 'writable',
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/v1/media/images/generations')) {
        return new Response(
          JSON.stringify({ task_id: 'img-task-1', status: 'succeeded', assets: [{ url: 'https://cdn.example.test/out.png', content_type: 'image/png' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/v1/media/audio/speech')) {
        return new Response(new Uint8Array([0x49, 0x44, 0x33, 0x03]), {
          status: 200,
          headers: { 'content-type': 'audio/mpeg' },
        });
      }
      if (url.includes('/v1/chat/completions')) {
        return new Response(
          JSON.stringify({ id: 'chat-1', choices: [{ message: { content: '第一镜：雨夜霓虹闪耀' } }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    };

    const api = createAmr({ AMR_API_INTERNAL_URL: 'https://amr.internal/', AMR_INTERNAL_TOKEN: 'amr-tok-1234' }, mockFetch);
    const runPlan: Plan = {
      sessionHash: 'sess-hash-1',
      steps: [
        { nodeId: 'img-1', parents: [], body: JSON.stringify({ model: 'nano-banana-2', prompt: 'lotus', output: { aspect_ratio: '9:16', resolution: '1K' } }), modality: 'image' },
        { nodeId: 'aud-1', parents: [], body: JSON.stringify({ model: 'byteplus-tts-2', voice: 'zh_female_vv_uranus_bigtts', parameters: { text: '你好' } }), modality: 'audio' },
        { nodeId: 'txt-1', parents: [], body: JSON.stringify({ model: 'gemini-3.8-flash', messages: [{ role: 'user', content: '写一镜' }] }), modality: 'text' },
      ],
    };

    const jobStates = new Map<string, { nodeId: string; status: string; seq: string; bodySha: string }>([
      ['job-img', { nodeId: 'img-1', status: 'queued', seq: '1', bodySha: digest(runPlan.steps[0].body) }],
      ['job-aud', { nodeId: 'aud-1', status: 'queued', seq: '2', bodySha: digest(runPlan.steps[1].body) }],
      ['job-txt', { nodeId: 'txt-1', status: 'queued', seq: '3', bodySha: digest(runPlan.steps[2].body) }],
    ]);

    const mockClient = {
      async query(sql: string, params: unknown[] = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        if (sql.includes('FROM tv_video_orders o JOIN tv_jobs j')) {
          const jid = String(params[1]);
          const j = jobStates.get(jid);
          if (!j || j.status !== 'queued') return { rows: [], rowCount: 0 };
          return {
            rows: [{
              workspaceId: 'ws-1',
              job_id: jid,
              run_id: 'run-1',
              node_id: j.nodeId,
              order_seq: j.seq,
              idempotency_key: orderKey('ws-1', jid, j.seq),
              request_body_sha256: j.bodySha,
              task_id: null,
              status: 'queued',
              memberId: 'm-1',
              role: 'editor',
              wait: -1,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM tv_jobs WHERE workspace_id=$1 AND run_id=$2') && sql.includes('AND node_id=ANY')) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('FROM tv_auth_sessions')) {
          return { rows: [{ auth_user_id: 'auth-1', app_user_id: 'app-1' }], rowCount: 1 };
        }
        if (sql.includes("UPDATE tv_jobs SET status='submitting'")) {
          const j = jobStates.get(String(params[1]));
          if (j) j.status = 'submitting';
          return { rows: [{ job_id: params[1] }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_video_orders SET status=\'submitting\'')) return { rows: [], rowCount: 1 };
        if (sql.includes('UPDATE tv_video_orders SET task_id=$2')) return { rows: [], rowCount: 1 };
        if (sql.includes('SELECT status FROM tv_jobs WHERE workspace_id=$1 AND job_id=$2 FOR UPDATE')) {
          const j = jobStates.get(String(params[1]));
          return { rows: [{ status: j?.status ?? 'submitting' }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_video_orders SET status=$2, task_id=$3')) return { rows: [{ status: params[1] }], rowCount: 1 };
        if (sql.includes('UPDATE tv_jobs SET status=$3')) {
          const j = jobStates.get(String(params[1]));
          if (j) j.status = String(params[2]);
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('SELECT r.project_id, r.canvas_id, j.node_id')) {
          const j = jobStates.get(String(params[1]));
          return { rows: [{ project_id: 'p1', canvas_id: 'c1', node_id: j?.nodeId ?? 'img-1' }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_canvases c SET graph=jsonb_set')) {
          if (sql.includes("'outputText'")) {
            writtenTakes.push({ kind: 'text', text: String(params[4]) });
          } else {
            const take = params[4] as { outputAssets: Array<{ kind: string }> };
            writtenTakes.push({ kind: take.outputAssets[0].kind });
          }
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('SELECT j.job_id AS id')) {
          return {
            rows: [...jobStates.entries()].map(([id, j]) => ({
              id, runId: 'run-1', projectId: 'p1', canvasId: 'c1', nodeId: j.nodeId, status: j.status,
            })),
            rowCount: jobStates.size,
          };
        }
        return { rows: [], rowCount: 1 };
      },
      release() {},
    };
    const mockDb = { connect: async () => mockClient, query: mockClient.query.bind(mockClient) } as unknown as Pool;
    const bus: Transport = {
      client: {
        async publish(topic: string, msg: string) {
          publishedEvents.push({ topic, payload: JSON.parse(msg) });
          return 1;
        },
      } as unknown as Transport['client'],
      queue: { async remove() {} } as unknown as Transport['queue'],
      async save() {},
      async load() { return runPlan; },
      async reserve() { return true; },
      async release() { return 1; },
      async enqueue() {},
      async close() {},
    };
    const services: Services = {
      bus,
      media: {
        async cancel() { return 'cancelled'; },
        async save() { return { sha: 'a'.repeat(64), size: 100 }; },
        async saveUrl(_actor, url) { savedUrls.push(url); return { sha: 'b'.repeat(64), size: 2048 }; },
        async saveBytes(_actor, bytes, ct) { savedBytes.push(`${ct}:${bytes.byteLength}`); return { sha: 'c'.repeat(64), size: bytes.byteLength }; },
      },
    };

    await dispatch(mockDb, api, services, { workspaceId: 'ws-1', jobId: 'job-img' });
    await dispatch(mockDb, api, services, { workspaceId: 'ws-1', jobId: 'job-aud' });
    await dispatch(mockDb, api, services, { workspaceId: 'ws-1', jobId: 'job-txt' });

    assert.equal(jobStates.get('job-img')?.status, 'succeeded');
    assert.equal(jobStates.get('job-aud')?.status, 'succeeded');
    assert.equal(jobStates.get('job-txt')?.status, 'succeeded');
    assert.deepEqual(savedUrls, ['https://cdn.example.test/out.png']);
    assert.deepEqual(savedBytes, ['audio/mpeg:4']);
    assert.deepEqual(writtenTakes, [
      { kind: 'image' },
      { kind: 'audio' },
      { kind: 'text', text: '第一镜：雨夜霓虹闪耀' },
    ]);
    assert.ok(amrCalls.some(c => c.url.includes('/v1/media/images/generations')));
    assert.ok(amrCalls.some(c => c.url.includes('/v1/media/audio/speech')));
    assert.ok(amrCalls.some(c => c.url.includes('/v1/chat/completions')));
    assert.ok(publishedEvents.some(e => e.payload.type === 'canvas:updated'));
  });

  it('accepts exact 0-credit waiver quotes, normalizes legacy model aliases, handles text LLM nodes, and emits opendesign-account providerKind', async () => {
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
      calls.push({ url, body });
      if (url.includes('/models')) {
        return new Response(
          JSON.stringify({
            models: [
              { model: 'nano-banana-3', kind: 'image', display_name: 'Nano Banana 3' },
              { model: 'happywan', kind: 'video', display_name: 'HappyWan' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (body?.model === 'bad-ranged') {
        return new Response(JSON.stringify({ exact: true, range: true, credits: 0 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (body?.model === 'bad-inexact-zero') {
        return new Response(JSON.stringify({ exact: false, range: false, credits: 0 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (body?.model === 'minimax-h3') {
        if (body.resolution !== '768p') {
          return new Response(JSON.stringify({ error: { message: 'unsupported resolution for minimax-h3' } }), {
            status: 422,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ exact: false, range: false, credits: 4000 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (body?.model === 'byteplus-tts-2') {
        if (!body.input_characters) {
          return new Response(JSON.stringify({ message: 'input_characters is required for TTS pricing' }), {
            status: 422,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ exact: false, range: false, credits: 9 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (body?.model === 'google/gemini-2.5-flash-tts') {
        return new Response(JSON.stringify({ error: 'model_not_found' }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ exact: true, credits: 0 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    assert.equal(normalizeCloudMediaModel('opendesign:happywan-i2v'), 'happywan');
    assert.equal(normalizeCloudMediaModel('alibaba/happywan/image-to-video'), 'happywan');
    assert.equal(normalizeCloudMediaModel('minimax/h3-developer/image-to-video'), 'minimax-h3');
    assert.equal(normalizeCloudMediaModel('sand-ai/magi-2/image-to-video'), 'magi-2');
    assert.equal(normalizeCloudMediaModel('openai/gpt-image-2.5-flare/text-to-image'), 'gpt-image-2.6-flare');
    assert.equal(
      normalizeCloudMediaModel('google/gemini-2.5-flash-tts'),
      'google/gemini-2.5-flash-tts',
      'must NOT silently swap cross-vendor TTS models',
    );
    assert.equal(normalizeCloudMediaModel('seedream-5.0-lite'), 'seedream-5.0-flash');
    assert.equal(normalizeCloudMediaModel('doubao-seedance-2-5-flash'), 'doubao-seedance-2-5-flash-261115');

    // Text completions route to AMR_LINK_INTERNAL_URL when configured and omit the optional role header
    const linkUrls: string[] = [];
    const linkAmr = createAmr(
      {
        AMR_API_INTERNAL_URL: 'https://amr-api.internal/',
        AMR_LINK_INTERNAL_URL: 'https://amr-link.internal/',
        AMR_INTERNAL_TOKEN: 'tok-1234',
      },
      async (input, init) => {
        assert.equal(init?.method, 'POST');
        const headers = new Headers(init?.headers);
        assert.equal(headers.get('x-internal-token'), 'tok-1234');
        assert.equal(headers.get('x-workspace-team-id'), 'ws-1');
        assert.equal(headers.get('x-workspace-member-id'), 'm-1');
        assert.equal(headers.has('x-workspace-role'), false);
        assert.equal(headers.get('Idempotency-Key'), 'k1');
        assert.equal(headers.get('Content-Type'), 'application/json');
        assert.equal(headers.has('Authorization'), false);
        linkUrls.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
        return new Response(JSON.stringify({ id: 'c1', choices: [{ message: { content: 'ok' } }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    );
    for (const role of ['owner', 'admin', 'member']) {
      await linkAmr.submit({ workspaceId: 'ws-1', memberId: 'm-1', role }, 'k1', '{}', 'text');
    }
    const attribution = { workspaceId: 'ws-1', memberId: 'm-1', role: 'member' };
    assert.throws(() => linkAmr.receipt(attribution, 'k1', digest('{}'), 'text'), /no media task/);
    assert.throws(() => linkAmr.inspect(attribution, 'c1', 'text'), /no media task/);
    assert.deepEqual(linkUrls, [
      'https://amr-link.internal/v1/chat/completions',
      'https://amr-link.internal/v1/chat/completions',
      'https://amr-link.internal/v1/chat/completions',
    ]);

    const pm = createPilotMedia(
      { AMR_API_INTERNAL_URL: 'https://amr.internal/', AMR_INTERNAL_TOKEN: 'test-token-1234' },
      mockFetch,
    );
    const actor = { workspaceId: 'ws-1', memberId: 'm-1', role: 'editor', appUserId: 'u-1', writable: true };

    const catalog = await pm.catalog(actor);
    assert.ok(catalog.every(m => m.providerKind === 'opendesign-account'));

    // 0-credit membership waiver for happywan via legacy happywan-i2v alias
    const waiverCredits = await pm.estimate(actor, {
      model: 'happywan-i2v',
      nodeType: 'video',
      durationSec: 5,
    });
    assert.equal(waiverCredits, 0n);
    assert.equal(calls.at(-1)?.body?.model, 'happywan');

    // Text LLM node resolves to 0n without calling AMR /pricing/estimate
    const callsBeforeText = calls.length;
    assert.deepEqual(catalog.filter(m => m.modality === 'text').map(m => m.id), ['gemini-3.8-flash', 'deepseek-v4.1-flash']);
    for (const [legacy, canonical] of [
      ['google/gemini-3.8-flash', 'gemini-3.8-flash'],
      ['deepseek-ai/deepseek-v4.1-flash', 'deepseek-v4.1-flash'],
    ]) {
      assert.equal(await pm.estimate(actor, { model: canonical }), 0n);
      for (const model of [legacy, 'opendesign:' + legacy, canonical]) {
        const [step] = planSteps({ nodes: [{ id: 't', type: 'script', data: { model, prompt: 'prompt' } } as never] });
        assert.equal(step.modality, 'text');
        assert.equal(JSON.parse(step.body).model, canonical);
      }
    }
    const textCredits = await pm.estimate(actor, {
      model: 'google/gemini-3.8-flash',
      nodeType: 'text',
    });
    assert.equal(textCredits, 0n);
    assert.equal(calls.length, callsBeforeText);

    // Ranged price and inexact 0-credit responses still fail closed with EXACT_PRICE_REQUIRED
    await assert.rejects(
      () => pm.estimate(actor, { model: 'bad-ranged', nodeType: 'image' }),
      /EXACT_PRICE_REQUIRED/,
    );
    await assert.rejects(
      () => pm.estimate(actor, { model: 'bad-inexact-zero', nodeType: 'image' }),
      /EXACT_PRICE_REQUIRED/,
    );

    // MiniMax H3 normalizes 720p -> 768p and accepts single-point positive paid estimate (exact: false, credits: 4000)
    const h3Credits = await pm.estimate(actor, {
      model: 'minimax/h3-developer/image-to-video',
      nodeType: 'video',
      resolution: '720p',
      durationSec: 5,
    });
    assert.equal(h3Credits, 4000n);
    assert.equal(calls.at(-1)?.body?.resolution, '768p');

    // TTS forwards input_characters count (AMR pricing/estimate schema), defaults cleanly when empty
    // (for blank audio nodes or upstream LLM -> TTS wiring), and preserves 422 MEDIA_REQUEST_INVALID mapping.
    const ttsCredits = await pm.estimate(actor, {
      model: 'opendesign:byteplus-tts-2',
      nodeType: 'audio',
      dialogueText: '雨夜霓虹，独白测试。',
    });
    assert.equal(ttsCredits, 9n);
    assert.equal(calls.at(-1)?.body?.input_characters, 10);
    const emptyTtsCredits = await pm.estimate(actor, { model: 'opendesign:byteplus-tts-2', nodeType: 'audio' });
    assert.equal(emptyTtsCredits, 9n);
    assert.equal(calls.at(-1)?.body?.input_characters, 100);
    await assert.rejects(
      () => pm.estimate(actor, { model: 'opendesign:minimax-h3', nodeType: 'video', resolution: '4K', durationSec: 5 }),
      (err: unknown) =>
        err instanceof Error
        && err.message === 'MEDIA_REQUEST_INVALID'
        && (err as { status?: number; detail?: string }).status === 422
        && /unsupported resolution/i.test((err as { detail?: string }).detail ?? ''),
    );

    // Unsupported upstream model returns accurate 404 MEDIA_MODEL_NOT_FOUND instead of opaque 503 MEDIA_UNAVAILABLE
    await assert.rejects(
      () => pm.estimate(actor, { model: 'google/gemini-2.5-flash-tts', nodeType: 'audio' }),
      (err: unknown) => err instanceof Error && err.message === 'MEDIA_MODEL_NOT_FOUND' && (err as { status?: number }).status === 404,
    );
  });

  it('signs generated image/audio/video asset paths (<uuid>.png/.mp3/.mp4) against bare UUID tv_project_assets rows', async () => {
    const uuidImg = 'de6df3aa-42d7-4ea6-9f51-044d04032b7a';
    const uuidAud = '11111111-2222-3333-4444-555555555555';
    assert.equal(normalizeGeneratedAssetId(`${uuidImg}.png`), uuidImg);
    assert.equal(normalizeGeneratedAssetId(`${uuidAud}.mp3`), uuidAud);
    assert.equal(normalizeGeneratedAssetId('custom/hero.png'), 'custom/hero.png');

    const db = {
      async query(_sql: string, params: unknown[]) {
        const lookup = params[2] as string[];
        const rows = [];
        if (lookup.includes(uuidImg)) {
          rows.push({ asset_id: uuidImg, blob_sha256: 'a'.repeat(64), remote_cdn_url: null });
        }
        if (lookup.includes(uuidAud)) {
          rows.push({ asset_id: uuidAud, blob_sha256: 'b'.repeat(64), remote_cdn_url: null });
        }
        return { rows, rowCount: rows.length };
      },
    } as unknown as Pool;

    const storage = {
      async signGet(key: string) {
        return `https://s3.example.test/${key}?X-Amz-Expires=900`;
      },
      async exists() {
        return true;
      },
    } as unknown as Storage;

    const app = new Hono<CloudEnv>();
    app.use('*', async (c, next) => {
      c.set('actor', { workspaceId: 'ws-1', memberId: 'm-1', role: 'editor', appUserId: 'u-1', writable: true });
      await next();
    });
    app.route('/assets', createAssetsRoutes(db, storage));

    const res = await app.request('/assets/sign', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ projectId: 'p1', assetIds: [`${uuidImg}.png`, `${uuidAud}.mp3`, uuidImg] }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { urls: Record<string, { url: string }> };
    assert.ok(body.urls[`${uuidImg}.png`]?.url.includes('a'.repeat(64)));
    assert.ok(body.urls[`${uuidAud}.mp3`]?.url.includes('b'.repeat(64)));
    assert.ok(body.urls[uuidImg]?.url.includes('a'.repeat(64)));
  });

  it('OPEND-8353: queues >4 concurrent starting nodes cleanly, backs off on transient 429/503, and persists sanitized job errors', async () => {
    const startNodes = Array.from({ length: 8 }, (_, idx) => ({
      id: `n-start-${idx}`,
      type: idx < 4 ? 'image' : 'audio',
      data: idx < 4
        ? { model: 'opendesign:nano-banana-3', prompt: `Scene ${idx}`, aspectRatio: '9:16', resolution: '1K' }
        : { model: 'opendesign:byteplus-tts-2', prompt: `Line ${idx}` },
    }));
    const steps = planSteps({ nodes: startNodes as never, edges: [] });
    assert.equal(steps.length, 8);

    const jobState = new Map<string, { status: string; errorCode: string | null; errorMessage: string | null }>();
    const orderState = new Map<string, { status: string; taskId: string | null; seq: string; bodySha: string; nodeId: string }>();
    for (const [i, step] of steps.entries()) {
      const jobId = `job-${i}`;
      jobState.set(jobId, { status: 'queued', errorCode: null, errorMessage: null });
      orderState.set(jobId, {
        status: 'queued',
        taskId: null,
        seq: String(i + 1),
        bodySha: digest(step.body),
        nodeId: step.nodeId,
      });
    }

    const activeSlots = new Set<string>();
    const SLOT_LIMIT = 4;
    let membershipCalls = 0;
    let transientIdentityLeft = 1;
    let image429Left = 1;

    const mockClient = {
      async query(sql: string, params: unknown[] = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        if (sql.includes("UPDATE tv_jobs SET status='submitting'")) {
          const jid = String(params[1]);
          const j = jobState.get(jid);
          if (!j || j.status !== 'queued') return { rows: [], rowCount: 0 };
          j.status = 'submitting';
          return { rows: [{ job_id: jid }], rowCount: 1 };
        }
        if (sql.includes("UPDATE tv_video_orders SET status='submitting'")) {
          const ik = String(params[0]);
          const entry = [...orderState.entries()].find(([id]) => `ik-${id}` === ik)?.[1];
          if (!entry || entry.status !== 'queued') return { rows: [], rowCount: 0 };
          entry.status = 'submitting';
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes("UPDATE tv_jobs SET status=CASE WHEN status='cancelling'")) {
          const jid = String(params[1]);
          const j = jobState.get(jid)!;
          j.status = 'queued';
          return { rows: [{ status: 'queued' }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_video_orders SET status=$2,inspect_at=')) {
          const ik = String(params[0]);
          const entry = [...orderState.entries()].find(([id]) => `ik-${id}` === ik)?.[1];
          if (entry) entry.status = String(params[1]);
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('SELECT status FROM tv_jobs WHERE workspace_id=$1 AND job_id=$2 FOR UPDATE')) {
          const j = jobState.get(String(params[1]))!;
          return { rows: [{ status: j.status }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_video_orders SET task_id=$2,inspect_at=')) {
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_video_orders SET status=$2, task_id=$3')) {
          const ik = String(params[0]);
          const entry = [...orderState.entries()].find(([id]) => `ik-${id}` === ik)?.[1];
          if (!entry) return { rows: [], rowCount: 0 };
          entry.status = String(params[1]);
          entry.taskId = (params[2] as string | null) ?? null;
          return { rows: [{ status: entry.status }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_jobs SET status=$3, error_code=$4, error_message=$5')) {
          const j = jobState.get(String(params[1]))!;
          j.status = String(params[2]);
          j.errorCode = (params[3] as string | null) ?? null;
          j.errorMessage = (params[4] as string | null) ?? null;
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_project_assets') || sql.includes('UPDATE tv_canvases')) return { rows: [], rowCount: 1 };
        if (sql.includes('SELECT r.project_id, r.canvas_id, j.node_id')) {
          const o = orderState.get(String(params[1]))!;
          return { rows: [{ project_id: 'p1', canvas_id: 'c1', node_id: o.nodeId }], rowCount: 1 };
        }
        if (sql.includes('FROM tv_jobs j JOIN tv_dag_runs r')) {
          return {
            rows: [...jobState.entries()].map(([id, j]) => ({
              id,
              runId: 'run-8',
              projectId: 'p1',
              canvasId: 'c1',
              nodeId: orderState.get(id)!.nodeId,
              status: j.status,
              errorCode: j.errorCode,
              errorMessage: j.errorMessage,
            })),
            rowCount: jobState.size,
          };
        }
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };

    const mockDb = {
      async connect() { return mockClient; },
      async query(sql: string, params: unknown[] = []) {
        if (sql.includes('FROM tv_video_orders o JOIN tv_jobs j')) {
          const jid = String(params[1]);
          const j = jobState.get(jid);
          const o = orderState.get(jid);
          if (!j || !o || j.status !== 'queued' || o.status !== 'queued' || o.taskId !== null) {
            return { rows: [], rowCount: 0 };
          }
          return {
            rows: [{
              workspaceId: 'ws-1',
              job_id: jid,
              run_id: 'run-8',
              project_id: 'p1',
              canvas_id: 'c1',
              node_id: o.nodeId,
              order_seq: o.seq,
              idempotency_key: `ik-${jid}`,
              request_body_sha256: o.bodySha,
              task_id: null,
              status: 'queued',
              memberId: 'm-1',
              role: 'owner',
              wait: -1,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('SELECT 1 FROM tv_jobs WHERE workspace_id=$1 AND run_id=$2')) return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT auth_user_id,app_user_id FROM tv_auth_sessions')) {
          return { rows: [{ auth_user_id: 'auth-u1', app_user_id: 'u-1' }], rowCount: 1 };
        }
        return mockClient.query(sql, params);
      },
    } as unknown as Pool;

    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('/internal/identity/')) {
        membershipCalls += 1;
        if (transientIdentityLeft > 0) {
          transientIdentityLeft -= 1;
          return new Response('busy', { status: 503 });
        }
        return new Response(JSON.stringify({
          active: true,
          status: 'active',
          authUserId: 'auth-u1',
          appUserId: 'u-1',
          workspace: {
            workspaceId: 'ws-1',
            workspaceMemberId: 'm-1',
            role: 'owner',
            lifecycleState: 'active',
            effectiveWriteAccess: 'writable',
          },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (url.includes('/v1/media/images/generations')) {
        if (image429Left > 0) {
          image429Left -= 1;
          return new Response(JSON.stringify({ error: { code: 'rate_limit_exceeded', message: 'slow down' } }), {
            status: 429,
            headers: { 'content-type': 'application/json', 'retry-after': '2' },
          });
        }
        return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from('img').toString('base64') }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'audio/mpeg' } });
    };

    const api = createAmr({ AMR_API_INTERNAL_URL: 'https://amr.internal.test', AMR_INTERNAL_TOKEN: 'tok' }, fakeFetch);
    const bus: Transport = {
      client: { publish: async () => 1 } as never,
      queue: { remove: async () => 0 } as never,
      close: async () => {},
      save: async () => {},
      load: async () => ({ sessionHash: 's'.repeat(64), steps }),
      reserve: async (_ws, jobId) => {
        if (!activeSlots.has(jobId) && activeSlots.size >= SLOT_LIMIT) return false;
        activeSlots.add(jobId);
        return true;
      },
      release: async (_ws, jobId) => {
        activeSlots.delete(jobId);
        return 1;
      },
      enqueue: async () => {},
    };
    const services = {
      bus,
      media: {
        cancel: async () => 'cancelled' as const,
        save: async () => ({ sha: 'a'.repeat(64), size: 3 }),
        saveBytes: async () => ({ sha: 'b'.repeat(64), size: 3 }),
      },
    };

    // Wave 1: 4 slots held -> jobs 4..7 yield 2500ms without calling membership or failing
    for (let i = 0; i < 4; i++) activeSlots.add(`blocker-${i}`);
    const delayed = await dispatch(mockDb, api, services, { workspaceId: 'ws-1', jobId: 'job-4' });
    assert.equal(delayed, 2500);
    assert.equal(membershipCalls, 0, 'slot-blocked job must not call AMR identity before reserving a slot');
    assert.equal(jobState.get('job-4')!.status, 'queued');
    activeSlots.clear();

    // Run all 8 jobs to completion (transient 503 identity + 429 image rate-limit must cleanly retry, never fail)
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 8; i++) {
        const jid = `job-${i}`;
        if (jobState.get(jid)!.status === 'queued') {
          await dispatch(mockDb, api, services, { workspaceId: 'ws-1', jobId: jid });
        }
      }
    }
    for (let i = 0; i < 8; i++) {
      assert.equal(jobState.get(`job-${i}`)!.status, 'succeeded', `job-${i} must succeed after backoff`);
    }

    // Permanent 422 must persist sanitized error_code & error_message on tv_jobs
    jobState.set('job-bad', { status: 'queued', errorCode: null, errorMessage: null });
    orderState.set('job-bad', {
      status: 'queued',
      taskId: null,
      seq: '99',
      bodySha: digest(steps[0].body),
      nodeId: steps[0].nodeId,
    });
    const api422 = createAmr({ AMR_API_INTERNAL_URL: 'https://amr.internal.test', AMR_INTERNAL_TOKEN: 'tok' }, async (input) => {
      if (String(input).includes('/internal/identity/')) return fakeFetch(input);
      return new Response(
        JSON.stringify({ error: { code: 'INVALID_RESOLUTION', message: '4K unsupported at https://internal.local/x' } }),
        { status: 422, headers: { 'content-type': 'application/json' } },
      );
    });
    await dispatch(mockDb, api422, services, { workspaceId: 'ws-1', jobId: 'job-bad' });
    assert.equal(jobState.get('job-bad')!.status, 'failed');
    assert.equal(jobState.get('job-bad')!.errorCode, 'INVALID_RESOLUTION');
    assert.doesNotMatch(jobState.get('job-bad')!.errorMessage ?? '', /internal\.local/);
  });

  it('OPEND-8354 & OPEND-8355: injects upstream ref_image/first_frame/last_frame via AMR upload, isolates script->audio prompts, and plans/dispatches editor final stitch', async () => {
    const graph = {
      nodes: [
        { id: 'n-script', type: 'script', data: { outputText: 'FULL EPISODE SCRIPT DO NOT SPEAK ALL OF THIS' } },
        { id: 'n-char', type: 'image', position: { x: 0, y: 0 }, data: { model: 'opendesign:nano-banana-3', prompt: 'Hero turnaround' } },
        { id: 'n-kf1', type: 'image', position: { x: 200, y: 0 }, data: { model: 'opendesign:nano-banana-3', prompt: 'Shot 1 keyframe' } },
        { id: 'n-kf2', type: 'image', position: { x: 200, y: 200 }, data: { model: 'opendesign:nano-banana-3', prompt: 'Shot 1 end frame' } },
        { id: 'n-vid1', type: 'video', position: { x: 400, y: 0 }, data: { model: 'opendesign:happywan', prompt: 'Shot 1 video', durationSec: 5, aspectRatio: '9:16', resolution: '720p' } },
        { id: 'n-vo1', type: 'audio', position: { x: 400, y: 200 }, data: { model: 'opendesign:byteplus-tts-2', prompt: '只有这一句台词' } },
        { id: 'n-editor', type: 'editor', position: { x: 700, y: 100 }, data: { subtitles: [{ start: 0, end: 2000, text: '只有这一句台词' }] } },
      ],
      edges: [
        { id: 'e0', source: 'n-script', target: 'n-vo1' },
        { id: 'e1', source: 'n-char', target: 'n-kf1', targetHandle: 'ref_image' },
        { id: 'e2', source: 'n-kf1', target: 'n-vid1', targetHandle: 'first_frame' },
        { id: 'e3', source: 'n-kf2', target: 'n-vid1', targetHandle: 'last_frame' },
        { id: 'e4', source: 'n-vid1', target: 'n-editor' },
        { id: 'e5', source: 'n-vo1', target: 'n-editor' },
      ],
    };

    const steps = planSteps(graph as never);
    const voStep = steps.find(s => s.nodeId === 'n-vo1')!;
    assert.equal(JSON.parse(voStep.body).parameters.text, '只有这一句台词', 'full script must not pollute audio node with own prompt');

    const kfStep = steps.find(s => s.nodeId === 'n-kf1')!;
    assert.deepEqual(kfStep.mediaInputs, [{ sourceNodeId: 'n-char', role: 'reference', targetHandle: 'ref_image' }]);

    const vidStep = steps.find(s => s.nodeId === 'n-vid1')!;
    assert.deepEqual(vidStep.mediaInputs, [
      { sourceNodeId: 'n-kf1', role: 'first_frame', targetHandle: 'first_frame' },
      { sourceNodeId: 'n-kf2', role: 'last_frame', targetHandle: 'last_frame' },
    ]);

    const editorStep = steps.find(s => s.nodeId === 'n-editor')!;
    assert.equal(editorStep.modality, 'editor');
    assert.deepEqual(editorStep.parents.sort(), ['n-vid1', 'n-vo1']);
    assert.deepEqual(editorStep.editorInputs, {
      videoNodeIds: ['n-vid1'],
      audioNodeIds: ['n-vo1'],
      subtitles: [{ start: 0, end: 2000, text: '只有这一句台词' }],
    });

    // Simulate live canvas with generated upstream assets for runtime dispatch
    const liveGraph = {
      nodes: [
        { id: 'n-char', data: { outputAssets: [{ id: 'asset-char', kind: 'image', relativePath: 'asset-char.png' }] } },
        { id: 'n-kf1', data: { outputAssets: [{ id: 'asset-kf1', kind: 'image', relativePath: 'asset-kf1.png' }] } },
        { id: 'n-kf2', data: { outputAssets: [{ id: 'asset-kf2', kind: 'image', relativePath: 'asset-kf2.png' }] } },
        { id: 'n-vid1', data: { outputAssets: [{ id: 'asset-vid1', kind: 'video', relativePath: 'asset-vid1.mp4' }] } },
        { id: 'n-vo1', data: { outputAssets: [{ id: 'asset-vo1', kind: 'audio', relativePath: 'asset-vo1.mp3' }] } },
        { id: 'n-editor', data: {} },
      ],
    };

    const submitCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mediaJobs: unknown[] = [];
    let uploadSeq = 0;

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/internal/identity/')) {
        return new Response(JSON.stringify({
          active: true, status: 'active', authUserId: 'auth-u1', appUserId: 'u-1',
          workspace: { workspaceId: 'ws-1', workspaceMemberId: 'm-1', role: 'owner', lifecycleState: 'active', effectiveWriteAccess: 'writable' },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (url.endsWith('/v1/media/uploads')) {
        const assetId = `amr-asset-${++uploadSeq}`;
        return new Response(JSON.stringify({ asset_id: assetId, upload_url: `https://upload.amr.test/${assetId}` }), {
          status: 200, headers: { 'content-type': 'application/json' },
        });
      }
      if (url.startsWith('https://upload.amr.test/')) {
        return new Response(null, { status: 200 });
      }
      if (url.endsWith('/commit')) {
        return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
      }
      const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      submitCalls.push({ url, body: parsed });
      if (url.includes('/v1/media/images/edits')) {
        return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from('kf-out').toString('base64') }] }), {
          status: 200, headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ task_id: 'vid-task-1', status: 'queued' }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    };

    const orderMap = new Map<string, { nodeId: string; step: typeof steps[number]; seq: string }>([
      ['job-kf1', { nodeId: 'n-kf1', step: kfStep, seq: '2' }],
      ['job-vid1', { nodeId: 'n-vid1', step: vidStep, seq: '3' }],
      ['job-editor', { nodeId: 'n-editor', step: editorStep, seq: '4' }],
    ]);

    const mockClient = {
      async query(sql: string, params: unknown[] = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        if (sql.includes("UPDATE tv_jobs SET status='submitting'")) return { rows: [{ job_id: params[1] }], rowCount: 1 };
        if (sql.includes("UPDATE tv_video_orders SET status='submitting'")) return { rows: [], rowCount: 1 };
        if (sql.includes('SELECT status FROM tv_jobs WHERE workspace_id=$1 AND job_id=$2 FOR UPDATE')) {
          return { rows: [{ status: 'submitting' }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_video_orders SET task_id=$2,inspect_at=')) return { rows: [], rowCount: 1 };
        if (sql.includes('UPDATE tv_video_orders SET status=$2, task_id=$3')) return { rows: [{ status: params[1] }], rowCount: 1 };
        if (sql.includes('UPDATE tv_jobs SET status=$3') || sql.includes('INSERT INTO tv_project_assets') || sql.includes('UPDATE tv_canvases')) return { rows: [], rowCount: 1 };
        if (sql.includes('SELECT r.project_id, r.canvas_id, j.node_id')) {
          const item = orderMap.get(String(params[1]))!;
          return { rows: [{ project_id: 'p1', canvas_id: 'c1', node_id: item.nodeId }], rowCount: 1 };
        }
        if (sql.includes('FROM tv_jobs j JOIN tv_dag_runs r')) {
          return {
            rows: steps.map((s, idx) => ({
              id: `job-${s.nodeId}-${idx}`,
              runId: 'run-e2e',
              projectId: 'p1',
              canvasId: 'c1',
              nodeId: s.nodeId,
              status: 'succeeded',
            })),
            rowCount: steps.length,
          };
        }
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };
    const mockDb = {
      async connect() { return mockClient; },
      async query(sql: string, params: unknown[] = []) {
        if (sql.includes('FROM tv_video_orders o JOIN tv_jobs j')) {
          const jid = String(params[1]);
          const item = orderMap.get(jid)!;
          return {
            rows: [{
              workspaceId: 'ws-1', job_id: jid, run_id: 'run-e2e', project_id: 'p1', canvas_id: 'c1',
              node_id: item.nodeId, order_seq: item.seq, idempotency_key: `ik-${jid}`,
              request_body_sha256: digest(item.step.body), task_id: null, status: 'queued',
              memberId: 'm-1', role: 'owner', wait: -1,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('SELECT 1 FROM tv_jobs WHERE workspace_id=$1 AND run_id=$2')) {
          const parentIds = (params[2] as string[]) ?? [];
          return { rows: parentIds.map(() => ({ '?column?': 1 })), rowCount: parentIds.length };
        }
        if (sql.includes('SELECT auth_user_id,app_user_id FROM tv_auth_sessions')) {
          return { rows: [{ auth_user_id: 'auth-u1', app_user_id: 'u-1' }], rowCount: 1 };
        }
        if (sql.includes('SELECT graph') && sql.includes('FROM tv_canvases')) {
          return { rows: [{ graph: liveGraph }], rowCount: 1 };
        }
        return mockClient.query(sql, params);
      },
    } as unknown as Pool;

    const api = createAmr({ AMR_API_INTERNAL_URL: 'https://amr.internal.test', AMR_INTERNAL_TOKEN: 'tok' }, fakeFetch);
    const services = {
      bus: {
        client: { publish: async () => 1 } as never,
        queue: { remove: async () => 0 } as never,
        close: async () => {},
        save: async () => {},
        load: async () => ({ sessionHash: 's'.repeat(64), steps }),
        reserve: async () => true,
        release: async () => 1,
        enqueue: async () => {},
        enqueueMedia: async (job: unknown) => { mediaJobs.push(job); },
      } as Transport,
      media: {
        cancel: async () => 'cancelled' as const,
        save: async () => ({ sha: 'a'.repeat(64), size: 3 }),
        saveBytes: async () => ({ sha: 'b'.repeat(64), size: 3 }),
        readAsset: async () => ({ bytes: new Uint8Array([137, 80, 78, 71]), contentType: 'image/png' }),
      },
    };

    await dispatch(mockDb, api, services, { workspaceId: 'ws-1', jobId: 'job-kf1' });
    await dispatch(mockDb, api, services, { workspaceId: 'ws-1', jobId: 'job-vid1' });
    await dispatch(mockDb, api, services, { workspaceId: 'ws-1', jobId: 'job-editor' });

    // Keyframe routed to /v1/media/images/edits with uploaded character ref asset_id
    assert.ok(submitCalls[0].url.includes('/v1/media/images/edits'));
    assert.deepEqual(submitCalls[0].body.images, ['amr-asset-1']);

    // Video routed to /v1/media/videos/tasks with first_frame and last_frame asset_ids
    assert.ok(submitCalls[1].url.includes('/v1/media/videos/tasks'));
    assert.deepEqual(submitCalls[1].body.images, [
      { asset_id: 'amr-asset-2', role: 'first_frame' },
      { asset_id: 'amr-asset-3', role: 'last_frame' },
    ]);

    // Editor enqueued stitch job onto tv-worker-media with ordered clips, audio, and subtitles
    assert.equal(mediaJobs.length, 1);
    assert.deepEqual(mediaJobs[0], {
      kind: 'stitch',
      workspaceId: 'ws-1',
      projectId: 'p1',
      jobId: 'job-editor',
      canvasId: 'c1',
      actorAppUserId: 'u-1',
      actorWorkspaceType: 'personal',
      nodeId: 'n-editor',
      runId: 'run-e2e',
      orderSeq: '4',
      writeToCanvas: true,
      clips: ['asset-vid1'],
      audio: ['asset-vo1'],
      subtitles: [{ start: 0, end: 2000, text: '只有这一句台词' }],
    });

    // Looper review hardening: editorTimeline.subtitles (startSec/endSec), burnSubtitles=false, and relative static asset paths
    const timelineGraph = {
      nodes: [
        {
          id: 'n-img-rel',
          type: 'image',
          data: {
            model: 'opendesign:nano-banana-3',
            prompt: 'Use bundle ref',
            inputAssets: [{ id: 'a1', kind: 'image', relativePath: 'assets/hero.png', role: 'reference' }],
          },
        },
        { id: 'n-vid', type: 'video', data: { model: 'opendesign:happywan', prompt: 'Shot' } },
        {
          id: 'n-ed-burn',
          type: 'editor',
          data: {
            editorTimeline: {
              burnSubtitles: true,
              subtitles: [{ id: 's1', startSec: 0.5, endSec: 2.25, text: '字幕一' }],
            },
          },
        },
        {
          id: 'n-ed-noburn',
          type: 'editor',
          data: {
            editorTimeline: {
              burnSubtitles: false,
              subtitles: [{ id: 's2', startSec: 0, endSec: 2, text: '不应烧录' }],
            },
          },
        },
      ],
      edges: [
        { id: 'e-v1', source: 'n-vid', target: 'n-ed-burn' },
        { id: 'e-v2', source: 'n-vid', target: 'n-ed-noburn' },
      ],
    };
    const tlSteps = planSteps(timelineGraph as never);
    assert.deepEqual(tlSteps.find(s => s.nodeId === 'n-img-rel')!.staticAssets, [
      { assetId: 'assets/hero.png', role: 'reference' },
    ]);
    assert.deepEqual(tlSteps.find(s => s.nodeId === 'n-ed-burn')!.editorInputs?.subtitles, [
      { start: 500, end: 2250, text: '字幕一' },
    ]);
    assert.equal(tlSteps.find(s => s.nodeId === 'n-ed-noburn')!.editorInputs?.subtitles, undefined);
  });
});

describe('OPEND-8361 generation recovery', () => {
  function fixture(modality: 'text' | 'audio' | 'image' | 'video' = 'text') {
    const ticket = { workspaceId: 'ws', jobId: 'job' };
    const job = { id: 'job', nodeId: 'node', status: 'queued', errorCode: null, errorMessage: null };
    const order = {
      workspaceId: 'ws', memberId: 'member', role: 'member', job_id: 'job', run_id: 'run', node_id: 'node',
      order_seq: '1', idempotency_key: 'key', request_body_sha256: digest('{}'), task_id: null as string | null,
      status: 'queued', modality, uncertain_ms: 0, quote_id: null, execution_id: null,
    };
    const plan: Plan = { sessionHash: 'hash', steps: [{ nodeId: 'node', body: '{}', parents: [], modality }] };
    const dependents: Array<{ id: string; nodeId: string; status: string }> = [];
    const assets: unknown[][] = [];
    const takes: unknown[] = [];
    const outputs: string[] = [];
    const canvas = { exists: true };
    const pendingAssets: unknown[][] = [];
    let originalJob = { ...job };
    let originalOrder = { ...order };
    const client = {
      async query(sql: string, args: unknown[] = []) {
        if (sql === 'BEGIN') {
          originalJob = { ...job };
          originalOrder = { ...order };
        }
        if (sql === 'COMMIT') assets.push(...pendingAssets.splice(0));
        if (sql === 'ROLLBACK') {
          pendingAssets.length = 0;
          Object.assign(job, originalJob);
          Object.assign(order, originalOrder);
        }
        if (sql.includes('WITH due AS') && ['failed', 'succeeded', 'cancelled'].includes(order.status)) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('FROM tv_video_orders o JOIN tv_jobs j') || sql.includes('WITH due AS')) {
          return { rows: [{ ...order, prior_error_code: job.errorCode }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_video_orders') || sql.includes('SELECT count(*)::int AS attempts')) {
          assert.fail('unexpected attempt to rotate the idempotency key');
        }
        if (sql.includes('AND node_id=ANY')) return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT auth_user_id,app_user_id')) return { rows: [{ auth_user_id: 'user', app_user_id: 'app' }] };
        if (sql.includes('SELECT j.job_id AS id') && sql.includes('j.run_id=$2')) return { rows: [{ ...job }, ...dependents] };
        if (sql.includes('SELECT status FROM tv_jobs') || sql.includes('SELECT j.job_id AS id')) return { rows: [{ ...job }] };
        if (sql.includes('INSERT INTO tv_project_assets')) pendingAssets.push(args);
        if (sql.includes('UPDATE tv_canvases') && !canvas.exists) return { rows: [], rowCount: 0 };
        if (sql.includes("jsonb_build_object('takes'")) takes.push(args[4]);
        if (sql.includes("UPDATE tv_jobs SET status='submitting'")) job.status = 'submitting';
        if (sql.includes("UPDATE tv_video_orders SET status='submitting'")) {
          assert.equal(args[1], modality);
          order.status = 'submitting';
        }
        if (sql.includes('UPDATE tv_video_orders SET status=$2, task_id=$3')) {
          Object.assign(order, { status: args[1], task_id: args[2] });
        }
        if (sql.includes("UPDATE tv_video_orders SET status='failed' WHERE idempotency_key=$1 AND status='succeeded'")) {
          assert.equal(order.status, 'succeeded');
          assert.equal(args[0], order.idempotency_key);
          order.status = 'failed';
        }
        if (sql.includes('UPDATE tv_video_orders o SET task_id=$2')) {
          Object.assign(order, { task_id: args[1], status: args[2] });
          Object.assign(job, { status: 'running', errorCode: null, errorMessage: null });
        }
        if (sql.includes('UPDATE tv_jobs SET status=$3, error_code')) {
          Object.assign(job, { status: args[2], errorCode: args[3], errorMessage: args[4] });
        }
        if (sql.includes('UPDATE tv_jobs SET error_code=')) Object.assign(job, { errorCode: args[2], errorMessage: args[3] });
        if (job.status === 'queued' && sql.includes("UPDATE tv_jobs SET status='failed', error_code=$3")) {
          Object.assign(job, { status: 'failed', errorCode: args[2], errorMessage: args[3] });
        }
        if (sql.includes('SELECT r.project_id, r.canvas_id, j.node_id')) {
          return { rows: [{ project_id: 'p', canvas_id: 'c', node_id: 'node' }] };
        }
        if (sql.includes("'outputText'")) {
          outputs.push(String(args[4]));
        }
        return { rows: [], rowCount: 1 };
      },
      release() {},
    };
    const db = { query: client.query, connect: async () => client } as unknown as Pool;
    const bus = {
      load: async () => plan, reserve: async () => true, release: async () => 1, enqueue: async () => {},
      client: { publish: async () => 1 },
      queue: { remove: async () => 1 },
    } as unknown as Transport;
    const services = { bus, media: { saveBytes: async () => ({ sha: 'a'.repeat(64), size: 3 }) } } as unknown as Services;
    const calls: string[] = [];
    const requests: Array<[string | undefined, string | null]> = [];
    const api = (reply: () => Response) => ({
      ...createAmr({ AMR_API_INTERNAL_URL: 'https://amr.test', AMR_INTERNAL_TOKEN: 'token' }, async (input, init) => {
        requests.push([init?.method, new Headers(init?.headers).get('idempotency-key')]);
        calls.push(String(input));
        return reply();
      }),
      membership: async () => ({ workspaceId: 'ws', memberId: 'member', role: 'member', appUserId: 'app', writable: true }),
    });
    return {
      job, order, outputs, calls, requests, bus, canvas, db, plan, ticket, services, api, dependents, assets, takes,
      send: (reply: () => Response) => dispatch(db, api(reply), services, ticket),
      inspect: (reply: () => Response) => inspectDue(db, api(reply), services),
      advance: () => advance(db, bus, 'ws', 'run'),
    };
  }

  for (const outcome of ['succeeded', 'failed', 'cancelled', 'exception'] as const) {
    it(`renews a slow video slot beyond 180s and stops on ${outcome}`, async t => {
      t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1_700_000_000_000 });
      const clear = t.mock.method(globalThis, 'clearInterval');
      const f = fixture('video');
      const errors: string[] = [];
      f.services.onError = (_error, feature) => errors.push(feature);
      let expires = Date.now() + CONCURRENCY_PACE_TTL_MS;
      let renewals = 0;
      let releases = 0;
      f.bus.renewSlot = async (ws, job, modality, owner) => {
        assert.deepEqual([ws, job, modality, owner], ['ws', 'job', 'video', 'key']);
        if (++renewals === 2) throw new Error('temporary Redis outage');
        expires = Date.now() + CONCURRENCY_PACE_TTL_MS;
        return true;
      };
      f.bus.release = async (_ws, _job, options) => {
        assert.equal(options?.owner, 'key');
        releases++;
        return 1;
      };
      const slow = async () => {
        for (let i = 0; i < 36; i++) {
          t.mock.timers.tick(20_000);
          await Promise.resolve();
          assert.ok(Date.now() < expires);
        }
      };
      const api = f.api(() => Response.json({ task_id: 'task', status: outcome }));
      if (outcome === 'exception') {
        f.db.connect = async () => {
          await slow();
          throw new Error('claim failed');
        };
        await assert.rejects(dispatch(f.db, api, f.services, f.ticket), /claim failed/);
      } else {
        f.order.task_id = 'task';
        f.order.status = f.job.status = outcome === 'cancelled' ? 'cancelling' : 'running';
        f.services.media.cancel = async () => {
          await slow();
          return 'cancelled';
        };
        f.services.media.save = async () => ({ sha: 'a'.repeat(64), size: 10 });
        api.inspect = async () => {
          assert.notEqual(outcome, 'cancelled', 'a confirmed cancellation stops inspection');
          await slow();
          return Response.json({ task_id: 'task', status: outcome });
        };
        await inspectDue(f.db, api, f.services);
        assert.equal(f.job.status, outcome);
      }
      assert.deepEqual(errors, ['renew-slot']);
      assert.equal(releases, 1);
      assert.equal(clear.mock.callCount(), 1);
      assert.equal(renewals, 36);
      t.mock.timers.tick(360_000);
      assert.equal(renewals, 36);
    });
  }

  it('releases a queued slot if cancellation wins during membership validation', async t => {
    const f = fixture('video');
    const release = t.mock.method(f.bus, 'release');
    const api: Amr = {
      ...f.api(() => { throw new Error('unexpected submit'); }),
      membership: async () => {
        f.job.status = 'cancelled';
        return null;
      },
    };
    await dispatch(f.db, api, f.services, f.ticket);
    assert.equal(f.job.status, 'cancelled');
    assert.equal(release.mock.callCount(), 1);
    assert.equal(f.calls.length, 0);
  });

  it('does not overlap pending heartbeats or mask a dispatch exception when Redis is unavailable', async t => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const f = fixture('video');
    const errors: string[] = [];
    f.services.onError = (_error, feature) => errors.push(feature);
    const renewal = Promise.withResolvers<boolean>();
    let calls = 0;
    f.bus.renewSlot = () => {
      calls++;
      return renewal.promise;
    };
    f.bus.release = async () => { throw new Error('Redis offline'); };
    const api = f.api(() => Response.json({}));
    api.membership = async () => {
      t.mock.timers.tick(60_000);
      throw new Error('membership failed');
    };
    await assert.rejects(dispatch(f.db, api, f.services, f.ticket), /membership failed/);
    renewal.reject(new Error('Redis offline'));
    await Promise.resolve();
    t.mock.timers.tick(180_000);
    assert.equal(calls, 1);
    assert.deepEqual(errors, ['release-slot', 'renew-slot']);
  });

  it('honors execution-only confirmations in submitVideo and keeps legacy retries without either identifier', async () => {
    for (const executionId of ['run', undefined]) {
      const f = fixture('video');
      const body = JSON.stringify({ resolution: '720p' });
      const keys: string[] = [];
      const client = {
        async query(sql: string, args: unknown[] = []) {
          if (sql.includes('FROM tv_quote_confirmations')) {
            return { rows: [{ member_id: 'member', input_fingerprint: digest(body), auth_user_id: null }], rowCount: 1 };
          }
          if (sql.includes('WITH inserted AS')) {
            return { rows: [{
              ...f.order, status: 'submitting', request_body_sha256: args[4], idempotency_key: args[3],
              quote_id: args[6], execution_id: args[7],
            }], rowCount: 1 };
          }
          return f.db.query(sql, args);
        },
        release() {},
      };
      const db = { query: client.query, connect: async () => client } as unknown as Pool;
      const api = {
        submit: async (_actor: unknown, key: string) => {
          keys.push(key);
          return Response.json({ message: 'supported resolutions: 480p, 1080p' }, { status: 400 });
        },
      } as unknown as Amr;
      const outcome = await submitVideo(db, api, { ...f.ticket, executionId, body, orderSeq: '1' });
      const key = orderKey('ws', 'job', '1');
      assert.deepEqual(keys, executionId ? [key] : [key, key + ':video-adapt']);
      assert.equal(outcome.rejected, 'upstream_rejected');
      assert.equal(f.job.errorCode, executionId ? 'QUOTE_SPEC_UNAVAILABLE' : 'UPSTREAM_HTTP_400');
    }
  });

  for (const [modality, input, rejection, setting, options] of [
    ['video', { resolution: '720p' }, 'supported resolutions: 2160p', 'Resolution', ''],
    ['video', { resolution: '720p' }, 'supported resolutions: 480p, 1440p, 1080p, 1080p, 9999p', 'Resolution', '480p, 1080p'],
    ['video', { resolution: '720p' }, '支持的清晰度：480p、1080p。', 'Resolution', '480p, 1080p'],
    ['video', { generate_audio: true }, 'generate_audio not supported', 'Audio', ''],
    ['video', { ratio: '16:9' }, 'invalid ratio; supported ratios: 1:1, 9:16', 'Aspect ratio', '1:1, 9:16'],
    ['video', { images: [{ asset_id: 'ref', role: 'reference' }] }, 'reference not supported', 'Reference media', ''],
    ['video', { videos: [{ asset_id: 'clip' }] }, 'videos not supported', 'Reference media', ''],
    ['video', { duration: 6 }, 'unsupported duration; supported durations: 5s, 10s', 'Duration', '5s, 10s'],
    ['image', { output: { resolution: '1K', aspect_ratio: '9:16' } },
      'unpublished output profile; supported { aspect_ratio, resolution } profiles: { aspect_ratio: "1:1", resolution: "2K" }, { aspect_ratio: "4:5", resolution: "secret" }',
      'Image format', '1:1 / 2K'],
    ['image', { output: { resolution: '1K' } }, 'supported resolutions: 2K, 4K', 'Resolution', '2K, 4K'],
    ['image', { images: ['a', 'b'] }, 'at most 1 input images', 'Reference media', ''],
    ['image', { images: ['a'] }, 'does not support edits', 'Reference media', ''],
    ['image', { quality: 'high' }, 'invalid quality', 'Quality', ''],
    ['image', { count: 3 }, 'invalid count', 'Output count', ''],
    ['text', { messages: [{ role: 'user', content: [{ type: 'text', text: 'abc' }, { type: 'image_url' }] }] },
      'image_url not supported', 'Reference media', ''],
    ['video', {}, 'supported durations: 5, 10, 0, 70, secret', 'Duration', '5s, 10s'],
    ['video', {}, '支持的时长：5 秒、10秒、15', 'Duration', '5s, 10s, 15s'],
    ['video', {}, '支持的声音设置：开、关、未知', 'Audio', 'On / Off'],
    ['video', {}, 'supported generate_audio: on, off, true, false', 'Audio', 'On / Off'],
    ['video', {}, 'supported audio values: on/off', 'Audio', 'On / Off'],
    ['video', {}, '不支持的分辨率：480p', 'Resolution', ''],
    ['video', {}, 'supported durations: 3s, 5s, 25s', 'Duration', '5s'],
    ['video', {}, '支持的比例：1:1、16:9', 'Aspect ratio', '1:1, 16:9'],
  ] as const) {
    it(`stops a confirmed ${modality} order after 400 for ${setting}: ${rejection.slice(0, 16)}`, async () => {
      const f = fixture(modality);
      const body = JSON.stringify({ model: 'test', ...input });
      f.plan.steps[0].body = body;
      Object.assign(f.plan.steps[0], { quoteCapabilities: modality === 'image'
        ? { outputProfiles: { generations: { profiles: [{ aspect_ratio: '1:1', resolution: '2K' }, { aspect_ratio: '1:1', resolution: '4K' }] } } }
        : { resolutions: ['480p', '720p', '1080p'], aspectRatios: ['16:9', '1:1', '9:16'], durations: [5, 10, 15], audio: { values: ['on', 'off'] } } });
      Object.assign(f.order, { request_body_sha256: digest(body), quote_id: 'confirmed', execution_id: null });
      const keys: string[] = [];
      const api = {
        membership: async () => ({ workspaceId: 'ws', memberId: 'member', role: 'member', appUserId: 'app', writable: true }),
        submit: async (_actor: unknown, key: string) => {
          keys.push(key);
          return Response.json({ error: { code: 'invalid_request', message: rejection + '; private detail 4K' } }, { status: 400 });
        },
      } as unknown as Amr;
      await dispatch(f.db, api, { bus: f.bus, media: {} } as Services, f.ticket);
      assert.deepEqual(keys, ['key']);
      assert.equal(f.job.status, 'failed');
      assert.equal(f.job.errorCode, 'QUOTE_SPEC_UNAVAILABLE');
      assert.equal(f.job.errorMessage, setting === 'Reference media'
        ? 'Reference media unavailable. Replace or remove it, then request a new quote.'
        : setting + ' unavailable.' + (options ? ' Available options include ' + options + '.' : '') + ' Adjust the settings and request a new quote.');
    });
  }

  it('persists only the confirmed moderation stage without provider detail', async () => {
    for (const [code, message, stage] of [
      ['CONTENT_POLICY_VIOLATION', 'private OutputImageSensitiveContentDetected', 'output'],
      ['invalid_request', 'private output_policy', 'output'],
      ['output_moderation_blocked', 'private', 'output'],
      ['input_moderation_blocked', 'private', 'input'],
    ]) {
      const f = fixture('video');
      Object.assign(f.order, { quote_id: 'confirmed' });
      await f.send(() => Response.json({ error: { code, message } }, { status: 400 }));
      assert.equal(f.job.errorCode, 'CONTENT_POLICY_VIOLATION');
      assert.equal(f.job.errorMessage, stage + '_policy_rejected');
    }
  });

  for (const [code, message, policy] of [
    ['safety_system_unavailable', 'Content safety system unavailable'],
    ['moderation_timeout', 'Content moderation timed out'],
    ['invalid_request', 'Invalid parameter: content_moderation'],
    ['moderation_failed', 'Invalid parameter: moderation'],
    ['CONTENT_POLICY_VIOLATION', 'blocked', true],
    ['invalid_request', 'Input rejected by content moderation', true],
    ['', '参考素材未通过内容审核', true],
    ['invalid_request', 'Prompt too long'],
    ['invalid_request', '参考图片中包含的文字过长'],
    ['invalid_request', '音频模型已停用，请检查时长设置'],
    ['invalid_request', '积分不足，无法使用当前清晰度'],
    ['invalid_request', '参考视频的文案长度超出限制'],
    ['invalid_request', '参考素材上传失败，请稍后再试'],
    ['invalid_request', '当前账户余额不足，无法生成指定分辨率的视频'],
    ['invalid_request', 'unable to process 720p'],
    ['voice_not_found', 'Audio voice not found'],
    ['model_disabled', 'Audio model disabled'],
    ['insufficient_balance', 'Insufficient balance'],
    ['invalid_request', 'Audio service timed out'],
    ['invalid_request', 'Audio voice ID is not available'],
    ['invalid_request', 'Word count exceeds the maximum prompt length'],
  ] as const) {
    it(`preserves non-spec failures without retrying: ${message}`, async () => {
      const f = fixture('video');
      Object.assign(f.order, { quote_id: 'confirmed' });
      await f.send(() => Response.json({ error: { code, message } }, { status: 400 }));
      assert.equal(f.calls.length, 1);
      assert.equal(f.job.status, 'failed');
      assert.equal(f.job.errorCode, policy ? 'CONTENT_POLICY_VIOLATION' : code);
      assert.equal(f.job.errorMessage, policy ? 'Content blocked by safety checks.' : message);
    });
  }

  it('shows no alternatives without a catalog and never resubmits the rejected request', async () => {
    const f = fixture('video');
    Object.assign(f.order, { quote_id: 'confirmed' });
    await f.send(() => Response.json({ message: 'supported resolutions: 480p, 1080p' }, { status: 400 }));
    assert.equal(f.calls.length, 1);
    assert.equal(f.job.errorMessage, 'Resolution unavailable. Adjust the settings and request a new quote.');
  });

  it('matches exact image profiles per operation without recombining ratios and resolutions', async () => {
    const profile = (ratio: string, size: string) => ({ aspect_ratio: ratio, resolution: size });
    const generation = profile('1:1', '2K');
    const edit = profile('9:16', '4K');
    const message = 'unpublished output profile; supported { aspect_ratio, resolution } profiles: ' +
      '{ aspect_ratio: "1:1", resolution: "4K" }, { aspect_ratio: "9:16", resolution: "4K" }, { aspect_ratio: "1:1", resolution: "2K" }';
    for (const editing of [false, true]) {
      const f = fixture('image');
      const body = JSON.stringify({ model: 'test', ...(editing && { images: ['ref'] }) });
      Object.assign(f.order, { quote_id: 'confirmed', request_body_sha256: digest(body) });
      Object.assign(f.plan.steps[0], { body, quoteCapabilities: { outputProfiles: {
        generations: { profiles: [generation] }, edits: { profiles: [edit] },
      } } });
      await f.send(() => Response.json({ message }, { status: 400 }));
      assert.equal(f.calls.length, 1);
      assert.equal(f.job.errorMessage, 'Image format unavailable. Available options include ' +
        (editing ? '9:16 / 4K' : '1:1 / 2K') + '. Adjust the settings and request a new quote.');
    }
  });

  it('submits a quoted cast as references only and never rebinds them as first frames', async () => {
    const bytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const hash = createHash('sha256').update(bytes).digest('hex');
    for (const scenario of ['ok', 'rejected', 'changed', 'missing-uploader'] as const) {
      const f = fixture('video');
      Object.assign(f.order, { project_id: 'p', canvas_id: 'c' });
      const step = f.plan.steps[0];
      step.staticAssets = [{ assetId: 'cast-x', role: 'reference', expectedSha256: hash }];
      step.mode = 'reference-to-video';
      step.maxInputImages = 3;
      step.body = JSON.stringify({ model: 'fixed', ratio: '9:16', prompt: 'Move' });
      f.order.request_body_sha256 = digest(step.body);
      const db = { ...f.db, query: async (sql: string, params: unknown[]) => {
        if (sql.includes('SELECT graph') && sql.includes('FROM tv_canvases')) return { rows: [{ graph: { nodes: [] } }] };
        return f.db.query(sql, params);
      } } as unknown as Pool;
      const submitted: unknown[] = [];
      const api = {
        membership: async () => ({ workspaceId: 'ws', memberId: 'member', role: 'member', appUserId: 'app', writable: true }),
        uploadMedia: scenario === 'missing-uploader' ? undefined : async () => 'uploaded-id',
        submit: async (_actor: unknown, _key: string, body: string) => {
          submitted.push(JSON.parse(body));
          if (scenario === 'rejected') return Response.json({ error: { message: 'reference not supported' } }, { status: 400 });
          return Response.json({ task_id: 'vwt_test', status: 'running' });
        },
      } as unknown as Amr;
      const media = { readAsset: async (_db: Pool, ws: string, project: string, asset: string) => {
        assert.deepEqual([ws, project, asset], ['ws', 'p', 'cast-x']);
        return { bytes: scenario === 'changed' ? Uint8Array.from([...bytes, 1]) : bytes, contentType: 'image/png' };
      } };
      await dispatch(db, api, { bus: f.bus, media } as Services, f.ticket);
      if (scenario === 'changed' || scenario === 'missing-uploader') {
        assert.equal(f.job.status, 'failed');
        assert.deepEqual(submitted, []);
      } else {
        assert.deepEqual(submitted, [{ ...JSON.parse(step.body), images: [{ asset_id: 'uploaded-id', role: 'reference' }] }]);
        if (scenario === 'rejected') assert.equal(f.job.status, 'failed');
      }
    }
  });

  it('joins text parts without serializing metadata, and fails on a missing or blank first choice', async () => {
    const parts = [{ type: 'text', text: 'One ' }, { type: 'reasoning', text: 'hidden' }, { type: 'text', text: 'two' }];
    const good = fixture();
    await good.send(() => Response.json({ choices: [{ message: { content: parts } }] }));
    assert.deepEqual(good.outputs, ['One two']);
    assert.equal(good.job.status, 'succeeded');
    for (const choices of [undefined, [], [{}], ...['  ', [], null, {}, [parts[1]]].map(content => [{ message: { content } }])]) {
      const f = fixture();
      await f.send(() => Response.json({ choices }));
      assert.equal(f.job.status, 'failed');
      assert.equal(f.job.errorCode, 'EMPTY_TEXT_COMPLETION');
      assert.ok(f.job.errorMessage);
      assert.deepEqual(f.outputs, []);
    }
  });

  it('records sanitized rejection details on all modalities and handles invalid chat JSON, network and timeout errors', async () => {
    for (const modality of ['audio', 'image', 'text', 'video'] as const) {
      const f = fixture(modality);
      await f.send(() => Response.json({ error: 'invalid_request', issues: [{ message: 'bad https://private.test/path' }] }, { status: 422 }));
      assert.equal(f.job.status, 'failed');
      assert.equal(f.job.errorCode, 'invalid_request');
      assert.equal(f.job.errorMessage, 'bad [redacted-uri]');
    }
    for (const [reply, code] of [
      [() => new Response(null, { status: 503 }), 'GENERATION_RESULT_UNCONFIRMED'],
      [() => new Response('broken'), 'INVALID_UPSTREAM_RESPONSE'],
      [() => { throw new Error('https://private.test'); }, 'UPSTREAM_REQUEST_FAILED'],
      [() => { throw new DOMException('timeout', 'TimeoutError'); }, 'UPSTREAM_TIMEOUT'],
    ] as const) {
      const f = fixture();
      await f.send(reply);
      assert.equal(f.job.status, 'failed');
      assert.equal(f.job.errorCode, code);
      assert.ok(f.job.errorMessage);
      assert.doesNotMatch(f.job.errorMessage, /private/);
    }
  });

  it('keeps the paid image in assets and fails the job when the canvas update affects zero rows', async () => {
    const f = fixture('image');
    f.canvas.exists = false;
    await f.send(() => Response.json({ assets: [{ b64_json: 'YWJj' }] }));
    assert.deepEqual(f.assets, [['ws', 'p', 'job', 'a'.repeat(64), 'image', 'image/png']]);
    assert.equal(f.order.status, 'failed');
    assert.equal(f.job.status, 'failed');
    assert.equal(f.job.errorCode, 'GENERATION_PERSIST_FAILED');
    assert.equal(f.calls.length, 1);
  });

  it('commits a paid async image and terminates the order without publishing a missing canvas update', async t => {
    const f = fixture('image');
    f.canvas.exists = false;
    f.job.status = f.order.status = 'running';
    f.order.task_id = 'img-paid';
    const publish = t.mock.method(f.bus.client, 'publish');
    const release = t.mock.method(f.bus, 'release');
    await f.inspect(() => Response.json({
      task_id: 'img-paid', status: 'succeeded', assets: [{ b64_json: 'YWJj', content_type: 'image/png' }],
    }));
    assert.deepEqual(f.assets, [['ws', 'p', 'job', 'a'.repeat(64), 'image', 'image/png']]);
    assert.deepEqual(f.takes, []);
    assert.equal(f.order.task_id, 'img-paid');
    assert.equal(f.order.status, 'failed');
    assert.equal(f.job.status, 'failed');
    assert.equal(f.job.errorCode, 'GENERATION_PERSIST_FAILED');
    assert.match(String(f.job.errorMessage), /project assets/);
    assert.equal(release.mock.callCount(), 1);
    const events = publish.mock.calls.map(call => JSON.parse(String(call.arguments[1])));
    assert.partialDeepStrictEqual(events, [
      { type: 'job:progress', payload: { job: { status: 'failed', errorCode: 'GENERATION_PERSIST_FAILED' } } },
      { type: 'run:completed', payload: { status: 'failed' } },
    ]);
    assert.ok(!events.some(event => event.type === 'canvas:updated'));
    await f.inspect(() => assert.fail('a terminal order must not be polled or submitted again'));
    assert.equal(f.calls.length, 1);
    assert.match(f.calls[0], /img-paid/);
    assert.equal(f.assets.length, 1);
  });

  it('does not claim project asset recovery when the missing node has no stored output', async () => {
    const f = fixture('image');
    f.canvas.exists = false;
    f.job.status = f.order.status = 'running';
    f.order.task_id = 'img-incomplete';
    await assert.rejects(f.inspect(() => Response.json({
      task_id: 'img-incomplete', status: 'succeeded',
    })), /Media completion target no longer exists/);
    assert.deepEqual(f.assets, []);
    assert.equal(f.order.status, 'running');
    assert.equal(f.job.status, 'running');
    assert.doesNotMatch(String(f.job.errorMessage), /project assets/);
  });

  it('records a persistence failure if the text node vanished before completion', async () => {
    const f = fixture();
    f.canvas.exists = false;
    await assert.rejects(f.send(() => Response.json({ choices: [{ message: { content: 'result' } }] })), /no longer exists/);
    assert.equal(f.job.status, 'failed');
    assert.equal(f.job.errorCode, 'GENERATION_PERSIST_FAILED');
    assert.ok(f.job.errorMessage);
    assert.deepEqual(f.outputs, []);
  });

  it('gives in-flight chat time to finish and never polls a media endpoint even after losing the plan', async () => {
    for (const taskId of [null, 'chat-1']) {
      const f = fixture();
      f.bus.load = async () => null;
      f.job.status = f.order.status = 'submitting';
      f.order.task_id = taskId;
      f.order.uncertain_ms = 30_000;
      await f.inspect(() => assert.fail('unexpected request'));
      assert.equal(f.job.status, 'submitting');
      f.order.uncertain_ms = 150_000;
      await f.inspect(() => assert.fail('unexpected request'));
      assert.equal(f.job.status, 'failed');
      assert.equal(f.job.errorCode, 'TEXT_COMPLETION_TIMEOUT');
      assert.ok(f.job.errorMessage);
      assert.deepEqual(f.calls, []);
    }
  });

  it('distinguishes a lost receipt or a failed task lookup from a confirmed rejection with the same code', async () => {
    const unavailable = (status: number) => Response.json({ error: { code: 'server_busy' } }, { status });
    for (const task of [null, 'known-task']) {
      const f = fixture('video');
      await f.send(() => unavailable(503));
      assert.equal(f.job.status, 'submitting');
      assert.equal(f.job.errorCode, 'server_busy');
      f.order.uncertain_ms = 16 * 60_000;
      f.order.task_id = task;
      if (task) f.job.status = f.order.status = 'running';
      await f.inspect(() => unavailable(task ? 422 : 503));
      assert.equal(f.job.status, 'failed');
      assert.equal(f.job.errorCode, 'GENERATION_RESULT_UNCONFIRMED');
      assert.equal(f.calls.length, 2);
      assert.match(f.calls[1], task ? /known-task/ : /fingerprint=/);
    }
    const rejected = fixture('video');
    await rejected.send(() => unavailable(422));
    assert.equal(rejected.job.errorCode, 'server_busy');
    const chat = fixture();
    await chat.send(() => unavailable(503));
    assert.equal(chat.job.errorCode, 'GENERATION_RESULT_UNCONFIRMED');
  });

  it('reconciles uncertain paid requests without reposting and records terminal task errors', async () => {
    const f = fixture('audio');
    await f.send(() => new Response(null, { status: 502 }));
    assert.equal(f.job.status, 'submitting');
    assert.equal(f.job.errorCode, 'UPSTREAM_HTTP_502');
    f.order.uncertain_ms = 16 * 60_000;
    await f.inspect(() => new Response(null, { status: 404 }));
    assert.match(f.calls[1], /audio\/tasks\?fingerprint=/);
    assert.equal(f.job.status, 'failed');
    assert.equal(f.job.errorCode, 'GENERATION_RESULT_UNCONFIRMED');
    assert.ok(f.job.errorMessage);
    const running = fixture('image');
    running.job.status = running.order.status = 'running';
    running.order.task_id = 'task1';
    await running.inspect(() => Response.json({ status: 'expired', error_message: 'expired Bearer secret' }));
    assert.equal(running.job.status, 'failed');
    assert.equal(running.job.errorCode, 'UPSTREAM_TASK_EXPIRED');
    assert.equal(running.job.errorMessage, 'expired [redacted-auth]');
  });

  it('keeps an already-paid media task recoverable on transient 401 polling and succeeds when auth recovers', async () => {
    const f = fixture('audio');
    f.job.status = f.order.status = 'running';
    f.order.task_id = 'aud-task-1';
    await f.inspect(() => Response.json({ error: { code: 'invalid_internal_token', message: 'rotating token' } }, { status: 401 }));
    assert.equal(f.job.status, 'running');
    assert.equal(f.order.status, 'running');
    assert.equal(f.job.errorCode, 'UPSTREAM_HTTP_401');
    await f.inspect(() => Response.json({
      task_id: 'aud-task-1',
      status: 'succeeded',
      assets: [{ b64_json: Buffer.from('mp3-bytes').toString('base64'), content_type: 'audio/mpeg' }],
    }));
    assert.equal(f.job.status, 'succeeded');
    assert.equal(f.job.errorCode, null);
    assert.equal(f.calls.length, 2);
  });

  it('fails a running task immediately on terminal polling 404 or 422 responses', async () => {
    for (const status of [404, 422]) {
      const f = fixture('audio');
      f.job.status = f.order.status = 'running';
      f.order.task_id = `aud-task-${status}`;
      await f.inspect(() => Response.json({ error: { message: `task ${status}` } }, { status }));
      assert.equal(f.job.status, 'failed');
      assert.equal(f.job.errorCode, 'GENERATION_RESULT_UNCONFIRMED');
      assert.ok(f.job.errorMessage);
    }
  });

  it('prefers declared defaultVoice from input_schema or capabilities over voices[0] when planning TTS', async () => {
    const pm = createPilotMedia(
      { AMR_API_INTERNAL_URL: 'https://amr.internal/', AMR_INTERNAL_TOKEN: 'test-token-1234' },
      async () => Response.json({
        models: [
          {
            model: 'elevenlabs-v3',
            kind: 'audio_speech',
            input_schema: {
              properties: {
                voice: {
                  enum: ['voice-first', 'voice-default', 'voice-third'],
                  default: 'voice-default',
                },
              },
            },
          },
          {
            model: 'custom-tts-v1',
            kind: 'audio_speech',
            capabilities: {
              voices: { values: ['cap-first', 'cap-default'], default: 'cap-default' },
            },
          },
        ],
      }),
    );
    const catalog = await pm.catalog({ workspaceId: 'ws-1', memberId: 'm-1', role: 'member', appUserId: 'u-1', writable: true });
    const [elStep] = planSteps({
      nodes: [{ id: 'a1', type: 'audio', data: { model: 'opendesign:elevenlabs-v3', mode: 'text-to-speech', prompt: 'hello' } } as never],
    }, undefined, catalog);
    assert.equal(JSON.parse(elStep.body).voice, 'voice-default');

    const [capStep] = planSteps({
      nodes: [{ id: 'a2', type: 'audio', data: { model: 'opendesign:custom-tts-v1', mode: 'text-to-speech', prompt: 'hello' } } as never],
    }, undefined, catalog);
    assert.equal(JSON.parse(capStep.body).voice, 'cap-default');
  });

  it('stores and publishes the same failure when the queued plan has expired', async () => {
    const f = fixture();
    f.bus.load = async () => null;
    const [published] = await f.advance();
    assert.equal(f.job.status, 'failed');
    assert.equal(f.job.errorCode, 'GENERATION_PLAN_MISSING');
    assert.ok(f.job.errorMessage);
    assert.deepEqual(published, f.job);
  });

  it('OPEND-8353: retries transient async server_busy failures with rotated order_seq/idempotency_key until attempt cap', async () => {
    const orders: Array<{
      idempotency_key: string;
      order_seq: string;
      status: string;
      task_id: string | null;
      project_id: string;
      canvas_id: string;
      node_id: string;
      request_body_sha256: string;
      quote_id: string | null;
      execution_id: string | null;
      batch_id: string | null;
      modality: string | null;
    }> = [
      {
        idempotency_key: orderKey('ws-1', 'job-busy', '1'),
        order_seq: '1',
        status: 'running',
        task_id: 'amr-busy-1',
        project_id: 'p1',
        canvas_id: 'c1',
        node_id: 'img-1',
        request_body_sha256: 'a'.repeat(64),
        quote_id: 'q1',
        execution_id: 'e1',
        batch_id: 'b1',
        modality: 'image',
      },
    ];
    const job = { status: 'running', errorCode: null as string | null, errorMessage: null as string | null };
    const enqueued: Array<{ jobId: string; delay: number }> = [];
    let released = 0;

    const mockClient = {
      async query(sql: string, params: unknown[] = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT status FROM tv_jobs WHERE workspace_id=$1 AND job_id=$2 FOR UPDATE')) {
          return { rows: [{ status: job.status }], rowCount: 1 };
        }
        if (sql.includes('SELECT count(*)::int AS attempts FROM tv_video_orders')) {
          return { rows: [{ attempts: orders.length }], rowCount: 1 };
        }
        if (sql.includes("SET status='failed', task_id=COALESCE($2, task_id)")) {
          const cur = orders.find((o) => o.idempotency_key === params[0] && ['submitting', 'running', 'queued'].includes(o.status));
          if (!cur) return { rows: [], rowCount: 0 };
          cur.status = 'failed';
          cur.task_id = (params[1] as string | null) ?? cur.task_id;
          return { rows: [cur], rowCount: 1 };
        }
        if (sql.includes('SELECT COALESCE(max(order_seq), 0)::text AS seq')) {
          const maxSeq = orders.reduce((m, o) => (BigInt(o.order_seq) > m ? BigInt(o.order_seq) : m), 0n);
          return { rows: [{ seq: String(maxSeq) }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_video_orders(')) {
          orders.push({
            project_id: String(params[1]),
            canvas_id: String(params[2]),
            node_id: String(params[3]),
            order_seq: String(params[5]),
            idempotency_key: String(params[6]),
            request_body_sha256: String(params[7]),
            quote_id: (params[8] as string | null) ?? null,
            execution_id: (params[9] as string | null) ?? null,
            batch_id: (params[10] as string | null) ?? null,
            modality: (params[11] as string | null) ?? null,
            status: 'queued',
            task_id: null,
          });
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes("UPDATE tv_jobs SET status='queued', error_code=NULL, error_message=NULL")) {
          job.status = 'queued';
          job.errorCode = null;
          job.errorMessage = null;
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_video_orders SET status=$2, task_id=$3')) {
          const cur = orders.find((o) => o.idempotency_key === params[0]);
          if (!cur) return { rows: [], rowCount: 0 };
          cur.status = String(params[1]);
          cur.task_id = (params[2] as string | null) ?? null;
          return { rows: [{ status: cur.status }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_jobs SET status=$3, error_code=$4, error_message=$5')) {
          job.status = String(params[2]);
          job.errorCode = (params[3] as string | null) ?? null;
          job.errorMessage = (params[4] as string | null) ?? null;
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('FROM tv_jobs j JOIN tv_dag_runs r')) {
          return { rows: [{ id: 'job-busy', runId: 'run-busy', projectId: 'p1', canvasId: 'c1', nodeId: 'img-1', status: job.status, errorCode: job.errorCode, errorMessage: job.errorMessage }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };

    const db = {
      connect: async () => mockClient,
      query: async (sql: string, params: unknown[] = []) => {
        if (sql.includes('WITH due AS')) {
          const active = orders.find((o) => o.status === 'running' && o.task_id);
          if (!active) return { rows: [], rowCount: 0 };
          return {
            rows: [{
              ...active,
              workspaceId: 'ws-1',
              job_id: 'job-busy',
              run_id: 'run-busy',
              memberId: 'm-1',
              role: 'editor',
            }],
            rowCount: 1,
          };
        }
        return mockClient.query(sql, params);
      },
    } as unknown as Pool;

    const services = {
      bus: {
        client: { publish: async () => 1 },
        queue: { remove: async () => {} },
        load: async () => ({ sessionHash: 's', steps: [{ nodeId: 'img-1', parents: [], body: '{}', modality: 'image' as const }] }),
        reserve: async () => true,
        release: async () => { released += 1; },
        enqueue: async (_ws: string, jobId: string, delay = 0) => { enqueued.push({ jobId, delay }); },
      },
      media: {
        save: async () => ({ sha256: '0'.repeat(64), assetId: 'a1' }),
        cancel: async () => 'cancelled' as const,
      },
    } as unknown as Services;

    const busyApi = {
      inspect: async () => Response.json({
        task_id: orders.at(-1)!.task_id,
        status: 'failed',
        error: { code: 'server_busy', message: 'The service is temporarily busy. Please retry later.' },
      }),
    } as unknown as Amr;

    for (let attempt = 1; attempt <= 5; attempt++) {
      await inspectDue(db, busyApi, services, true);
      assert.equal(job.status, 'queued', `attempt ${attempt} should requeue on server_busy`);
      assert.equal(orders.length, attempt + 1);
      assert.equal(orders[attempt - 1].status, 'failed');
      assert.equal(orders[attempt].status, 'queued');
      assert.notEqual(orders[attempt].idempotency_key, orders[attempt - 1].idempotency_key);
      assert.equal(enqueued.length, attempt);
      assert.ok(enqueued[attempt - 1].delay >= 4000);
      orders[attempt].status = 'running';
      orders[attempt].task_id = `amr-busy-${attempt + 1}`;
      job.status = 'running';
    }
    assert.equal(released, 5);

    await inspectDue(db, busyApi, services, true);
    assert.equal(job.status, 'failed');
    assert.equal(job.errorCode, 'server_busy');
    assert.match(job.errorMessage ?? '', /temporarily busy/i);
  });

  it('OPEND-8354: buildCloudVideoBody enforces first-frame ratio & generate_audio wire constraints', () => {
    const seedanceI2v = buildCloudVideoBody(
      'doubao-seedance-2-5-260628',
      'slow dolly in',
      { aspectRatio: '16:9', duration: 5, resolution: '720p', generateAudio: true },
      true,
    );
    assert.equal(seedanceI2v.ratio, undefined, 'first-frame ratio model must omit ratio when frame attached');
    assert.equal(seedanceI2v.duration, 5, 'duration fallback works when durationSec omitted');
    assert.equal(seedanceI2v.generate_audio, true);

    const seedance20FastI2v = buildCloudVideoBody(
      'doubao-seedance-2-0-fast-260128',
      'slow dolly in',
      { aspectRatio: '16:9', durationSec: 5, resolution: '720p' },
      true,
    );
    assert.equal(seedance20FastI2v.ratio, undefined, 'all doubao-seedance-* models must omit ratio when frame attached');

    const seedance26FlashI2v = buildCloudVideoBody(
      'doubao-seedance-2-6-flash-261215',
      'camera pan',
      { aspectRatio: '9:16', durationSec: 5, resolution: '720p' },
      true,
    );
    assert.equal(seedance26FlashI2v.ratio, undefined, 'future doubao-seedance-2-6-* models must omit ratio when frame attached');

    const wanNoAudio = buildCloudVideoBody(
      'wan-2.7',
      'action cut',
      { aspectRatio: '9:16', durationSec: 5, generateAudio: false },
      false,
    );
    assert.equal(wanNoAudio.ratio, '9:16');
    assert.equal(wanNoAudio.generate_audio, undefined, 'wan-2.7 must omit unsupported generate_audio');

    const magiAlwaysAudio = buildCloudVideoBody(
      'magi-2',
      'dialogue scene',
      { durationSec: 5, generateAudio: false },
      false,
    );
    assert.equal(magiAlwaysAudio.generate_audio, undefined, 'magi-2 must omit generate_audio: false');

    const kling40I2v = buildCloudVideoBody(
      'kling-4.0',
      'slow dolly',
      { aspectRatio: '16:9', durationSec: 4, resolution: '720p' },
      true,
    );
    assert.equal(kling40I2v.ratio, undefined, 'any dynamic video model with first_frame omits explicit ratio without hardcoded allowlist');

    const futureModelI2v = buildCloudVideoBody(
      'future-brand-new-video-model-v9',
      'slow dolly',
      { aspectRatio: '9:16', durationSec: 5 },
      true,
    );
    assert.equal(futureModelI2v.ratio, undefined, 'unseen future video models omit ratio when frame-anchored');
    const futureModelT2v = buildCloudVideoBody(
      'future-brand-new-video-model-v9',
      'slow dolly',
      { aspectRatio: '9:16', durationSec: 5 },
      false,
    );
    assert.equal(futureModelT2v.ratio, '9:16', 'T2V preserves explicit aspectRatio when no frame is attached');
  });

  it('Layer 2 self-healing: retries pre-billing HTTP 400 unpublished output profile once with closest published image profile', async () => {
    const f = fixture('image');
    const stepBody = JSON.stringify({
      model: 'seedream-5.0',
      prompt: 'rain alley',
      output: { aspect_ratio: '9:16', resolution: '1K' },
    });
    f.order.request_body_sha256 = digest(stepBody);
    f.bus.load = async () => ({
      sessionHash: 'hash',
      steps: [{ nodeId: 'node', body: stepBody, parents: [], modality: 'image' }],
    });
    const submitted: Array<{ key: string | null; body: Record<string, unknown> }> = [];
    const customApi = {
      ...createAmr({ AMR_API_INTERNAL_URL: 'https://amr.test', AMR_INTERNAL_TOKEN: 'token' }, async (_input, init) => {
        const parsed = JSON.parse(String(init?.body ?? '{}'));
        const headers = new Headers(init?.headers);
        submitted.push({ key: headers.get('idempotency-key'), body: parsed });
        if (submitted.length === 1) {
          return new Response(
            JSON.stringify({
              error: {
                code: 'invalid_request',
                message:
                  'unpublished output profile ({ aspect_ratio: "9:16", resolution: "1K" }) for model; supported { aspect_ratio, resolution } profiles: { aspect_ratio: "1:1", resolution: "2K" }, { aspect_ratio: "9:16", resolution: "2K" }',
              },
            }),
            { status: 400, headers: { 'content-type': 'application/json' } },
          );
        }
        return Response.json({
          assets: [{ b64_json: Buffer.from('fake-png-bytes').toString('base64'), content_type: 'image/png' }],
        });
      }),
      membership: async () => ({ workspaceId: 'ws', memberId: 'member', role: 'member', appUserId: 'app', writable: true }),
    };

    const savedBlobs: number[] = [];
    const db = {
      query: async (sql: string, args?: unknown[]) => {
        if (sql.includes('FROM tv_video_orders o JOIN tv_jobs j')) return { rows: [{ ...f.order }], rowCount: 1 };
        if (sql.includes('SELECT auth_user_id,app_user_id')) return { rows: [{ auth_user_id: 'user', app_user_id: 'app' }], rowCount: 1 };
        if (sql.includes('SELECT status FROM tv_jobs') || sql.includes('SELECT j.job_id AS id')) return { rows: [{ ...f.job }], rowCount: 1 };
        if (sql.includes("UPDATE tv_jobs SET status='submitting'")) f.job.status = 'submitting';
        if (sql.includes("UPDATE tv_video_orders SET status='submitting'")) f.order.status = 'submitting';
        if (sql.includes('UPDATE tv_jobs SET status=$3, error_code')) {
          Object.assign(f.job, { status: args?.[2], errorCode: args?.[3], errorMessage: args?.[4] });
        }
        if (sql.includes('SELECT r.project_id, r.canvas_id, j.node_id')) {
          return { rows: [{ project_id: 'p', canvas_id: 'c', node_id: 'node' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      },
      connect: async () => ({
        query: (sql: string, args?: unknown[]) => db.query(sql, args),
        release() {},
      }),
    } as unknown as Pool;

    await dispatch(
      db,
      customApi,
      {
        bus: f.bus,
        media: {
          cancel: async () => 'cancelled' as const,
          save: async () => ({ sha: 'a'.repeat(64), size: 14 }),
          saveBytes: async (_actor, bytes) => {
            savedBlobs.push(bytes.byteLength);
            return { sha: 'b'.repeat(64), size: bytes.byteLength };
          },
        },
      },
      { workspaceId: 'ws', jobId: 'job' },
    );
    assert.equal(submitted.length, 2, 'must retry once pre-billing with adapted profile');
    assert.deepEqual(submitted[0].body.output, { aspect_ratio: '9:16', resolution: '1K' });
    assert.deepEqual(submitted[1].body.output, { aspect_ratio: '9:16', resolution: '2K' });
    assert.notEqual(submitted[1].key, submitted[0].key, 'must rotate idempotency key on adapted resubmit');
    assert.equal(savedBlobs.length, 1);
    assert.equal(f.job.status, 'succeeded');
  });

  it('settles unknown submissions and reconciliation phases without polling or reposting', async () => {
    for (const [status, payload, expectedTask] of [
      [409, { error: 'request_state_unknown', task_id: 'vwt_top' }, 'vwt_top'],
      [409, { error: { code: 'request_state_unknown', task_id: 'vwt_nested' } }, 'vwt_nested'],
      [409, { error: 'request_state_unknown' }, null],
      [409, { error: 'request_state_unknown', original_task_id: 'vwt_original' }, 'vwt_original'],
      [200, { status: 'running', phase: 'needs_reconciliation', task_id: 'vwt_poll' }, 'vwt_poll'],
      [200, { status: 'queued', phase: 'needs_reconciliation' }, 'vwt_poll'],
      [200, { status: 'queued', phase: 'needs_reconciliation', task_id: '   ' }, 'vwt_poll'],
      [200, { status: 'running', phase: 'needs_reconciliation', task_id: ' vwt_poll ' }, 'vwt_poll'],
      [200, { status: 'running', phase: 'needs_reconciliation', task_id: 'vwt_other' }, 'vwt_poll'],
    ] as const) {
      const f = fixture('video');
      const released: string[] = [];
      const events: string[] = [];
      f.plan.steps.push({ nodeId: 'edit', body: '{}', parents: ['node'], modality: 'editor' });
      f.dependents.push({ id: 'child', nodeId: 'edit', status: 'queued' });
      const removed: string[] = [];
      f.bus.queue.remove = async key => removed.push(key);
      f.bus.release = async (_ws, job) => released.push(job);
      f.bus.enqueue = async () => assert.fail('must not requeue');
      f.bus.client.publish = async (_channel, message) => events.push(JSON.parse(String(message)).type);
      if (status === 409) {
        assert.equal(await f.send(() => Response.json(payload, { status })), undefined);
      } else {
        f.job.status = f.order.status = 'running';
        f.order.task_id = 'vwt_poll';
        await f.inspect(() => Response.json(payload));
      }
      assert.equal(f.job.status, 'failed');
      assert.equal(f.job.errorCode, 'UPSTREAM_REQUEST_STATE_UNKNOWN');
      assert.match(String(f.job.errorMessage), /not resubmitted.*original task/);
      assert.equal(f.order.status, 'failed');
      assert.equal(f.order.task_id, expectedTask);
      if ('task_id' in payload && payload.task_id === 'vwt_other') assert.match(String(f.job.errorMessage), /did not match/);
      assert.deepEqual(released, ['job']);
      assert.equal(f.dependents[0].status, 'skipped_upstream_failed');
      assert.equal(removed.length, 1);
      assert.ok(events.includes('run:completed'));
      assert.equal(await f.inspect(() => assert.fail('unexpected inspection')), 0);
      assert.equal(f.calls.length, 1);
    }
  });

  const missingVideo = () => Response.json({ error: 'video_submission_not_found' }, { status: 404 });

  async function lostVideo(submit: () => Response = () => { throw new TypeError('connection lost'); }) {
    const f = fixture('video');
    const cache = new Map<string, string>();
    Object.assign(f.bus.client, {
      set: async (key: string, value: string) => cache.set(key, value),
      get: async (key: string) => cache.get(key) ?? null,
    });
    await f.send(submit);
    return { ...f, cache };
  }

  it('requires consecutive video receipt misses and a full POST grace period before offering a manual retry', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });
    const f = await lostVideo();
    for (const ms of [10_000, 40_000, 89_999]) {
      t.mock.timers.tick(ms - f.order.uncertain_ms);
      f.order.uncertain_ms = ms;
      await f.inspect(missingVideo);
      assert.equal(f.job.status, 'submitting');
    }
    t.mock.timers.tick(1);
    f.order.uncertain_ms = 90_000;
    await f.inspect(() => Response.json({ error: { code: 'video_submission_not_found' } }, { status: 404 }));
    assert.equal(f.job.status, 'failed');
    assert.equal(f.order.status, 'failed');
    assert.equal(f.job.errorCode, 'video_submission_not_found');
    assert.match(String(f.job.errorMessage), /retry/i);
    assert.equal(f.order.task_id, null);
    assert.equal(await f.inspect(() => assert.fail('terminal order polled again')), 0);
    assert.deepEqual(f.requests, [['POST', 'key'], ...Array(4).fill(['GET', 'key'])]);
  });

  it('protects a recent video POST when 895 seconds of pre-submit waiting exhaust the generic timeout', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });
    const f = await lostVideo();
    t.mock.timers.tick(10_500);
    f.order.uncertain_ms = 895_000 + 10_500;
    await f.inspect(missingVideo);
    assert.equal(f.job.status, 'submitting');
    assert.equal(f.order.status, 'submitting');
    assert.deepEqual(f.requests, [['POST', 'key'], ['GET', 'key']]);
    t.mock.timers.tick(79_499);
    f.order.uncertain_ms += 79_499;
    await f.inspect(() => Response.json({ error: 'video_submission_pending' }, { status: 409 }));
    assert.equal(f.job.status, 'submitting');
    t.mock.timers.tick(1);
    f.order.uncertain_ms += 1;
    await f.inspect(() => Response.json({ error: 'video_submission_pending' }, { status: 409 }));
    assert.equal(f.job.errorCode, 'GENERATION_RESULT_UNCONFIRMED');
    assert.equal(f.requests.filter(([method]) => method === 'POST').length, 1);
  });

  for (const payload of [
    { error: { code: 'video_submission_not_found', charged: true } },
    { error: 'video_submission_not_found', phase: ' NEEDS_RECONCILIATION ' },
    { error: { code: 'video_submission_not_found', phase: 'Needs_Reconciliation' } },
  ]) {
    it(`breaks a video receipt miss streak on contradictory billing evidence ${JSON.stringify(payload)}`, async t => {
      t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });
      const f = await lostVideo();
      t.mock.timers.tick(100_000);
      f.order.uncertain_ms = 100_000;
      await f.inspect(missingVideo);
      await f.inspect(() => Response.json(payload, { status: 404 }));
      assert.equal(f.job.status, 'submitting');
      await f.inspect(missingVideo);
      assert.equal(f.job.status, 'submitting');
      await f.inspect(() => Response.json({ task_id: 'late', status: 'running' }));
      assert.equal(f.order.task_id, 'late');
      assert.equal(f.requests.filter(([method]) => method === 'POST').length, 1);
    });
  }

  it('does not count a submit 404, pre-POST delays, or contradictory receipt evidence', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });
    const f = await lostVideo(missingVideo);
    f.order.uncertain_ms = 120_000;
    t.mock.timers.tick(90_000);
    await f.inspect(missingVideo);
    assert.equal(f.job.status, 'submitting');
    for (const fields of [{ task_id: 'existing' }, { charged: true }, { phase: 'needs_reconciliation' }]) {
      await f.inspect(() => Response.json({ error: 'video_submission_not_found', ...fields }, { status: 404 }));
      await f.inspect(missingVideo);
      assert.equal(f.job.status, 'submitting');
    }
    const queued = await lostVideo(() => Response.json({ status: 'queued' }));
    queued.order.uncertain_ms = 150_000;
    await queued.inspect(missingVideo);
    t.mock.timers.tick(60_000);
    await queued.inspect(missingVideo);
    assert.equal(queued.job.status, 'submitting');
    t.mock.timers.tick(30_000);
    await queued.inspect(missingVideo);
    assert.equal(queued.job.errorCode, 'video_submission_not_found');
    assert.equal(queued.requests.filter(([method]) => method === 'POST').length, 1);
  });

  it('resets receipt evidence on ambiguous responses and keeps the original timeout without resubmitting', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });
    for (const [status, error] of [
      [409, 'video_submission_pending'], [408, 'video_submission_not_found'], [429, 'rate_limit_exceeded'],
      [503, 'video_submission_not_found'], [404, 'not_found'], [0, 'TimeoutError'],
    ] as const) {
      const f = await lostVideo();
      t.mock.timers.tick(100_000);
      f.order.uncertain_ms = 100_000;
      await f.inspect(missingVideo);
      assert.equal(f.job.status, 'submitting', 'one late 404 is insufficient');
      const interrupt = async () => {
        if (status) await f.inspect(() => Response.json({ error }, { status }));
        else await assert.rejects(f.inspect(() => { throw new DOMException('timeout', 'TimeoutError'); }));
      };
      await interrupt();
      await f.inspect(missingVideo);
      assert.equal(f.job.status, 'submitting', String(status));
      f.order.uncertain_ms = 15 * 60_000;
      await interrupt();
      assert.equal(f.job.status, 'failed');
      assert.equal(f.requests.filter(([method]) => method === 'POST').length, 1);
    }
  });

  it('does not authorize a retry from fallback fingerprint misses after losing the submitted receipt reference', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });
    const f = await lostVideo();
    f.cache.clear();
    t.mock.timers.tick(120_000);
    f.order.uncertain_ms = 120_000;
    await f.inspect(missingVideo);
    await f.inspect(missingVideo);
    assert.equal(f.job.status, 'submitting');
    await f.inspect(() => Response.json({ task_id: 'late', status: 'running' }));
    assert.equal(f.order.task_id, 'late');
    assert.equal(f.job.status, 'running');
  });

  it('keeps pending AMR submissions on the original key across missing and delayed receipts', async () => {
    for (const error of ['request_in_progress', 'output_recovery_pending']) {
      const f = fixture('video');
      await f.send(() => Response.json({ error }, { status: 409, headers: { 'Retry-After': '1' } }));
      assert.equal(f.job.status, 'submitting');
      assert.equal(f.job.errorCode, error);
      await f.inspect(() => Response.json({ error: 'video_submission_not_found' }, { status: 404 }));
      await f.inspect(() => Response.json({ error: 'video_submission_pending' }, { status: 409 }));
      assert.equal(f.job.status, 'submitting');
      await f.inspect(() => Response.json({ task_id: 'vwt_existing', status: 'queued' }));
      assert.equal(f.job.status, 'running');
      assert.equal(f.order.task_id, 'vwt_existing');
      await f.inspect(() => Response.json({ task_id: ' vwt_existing ', status: 'running' }));
      assert.equal(f.job.errorCode, null);
      assert.deepEqual(f.requests, [['POST', 'key'], ['GET', 'key'], ['GET', 'key'], ['GET', 'key'], ['GET', null]]);
      assert.match(f.calls[4], /\/videos\/tasks\/vwt_existing$/);
    }
  });

  it('fails closed on a reused key and retains the original task only for inspection', async () => {
    for (const [fields, expectedId] of [
      [{ original_task_id: ' vwt_original ' }, 'vwt_original'],
      [{ task_id: 'vwt_legacy' }, 'vwt_legacy'],
      [{ original_task_id: '..' }, null],
      [{}, null],
    ] as const) {
      const f = fixture('video');
      await f.send(() => Response.json({ error: 'idempotency_key_reused', ...fields }, { status: 409 }));
      assert.equal(f.job.status, 'failed');
      assert.equal(f.job.errorCode, 'UPSTREAM_IDEMPOTENCY_KEY_REUSED');
      assert.equal(f.order.task_id, expectedId);
      assert.equal(await f.inspect(() => assert.fail('unexpected receipt lookup')), 0);
      assert.deepEqual(f.requests, [['POST', 'key']]);
    }
  });

  it('settles legacy unresolved conflicts without looking up a potentially stale receipt', async () => {
    for (const errorCode of ['idempotency_key_reused', 'request_state_unknown']) {
      const f = fixture('video');
      f.order.status = 'submitting';
      Object.assign(f.job, { status: 'submitting', errorCode });
      await f.inspect(() => assert.fail('unexpected lookup'));
      assert.equal(f.job.status, 'failed');
      assert.equal(f.job.errorCode, 'UPSTREAM_' + errorCode.toUpperCase());
      assert.equal(f.calls.length, 0);
    }
  });

  it('settles a confirmed video cancellation and still inspects rejected cancellations', async () => {
    for (const outcome of ['cancelled', 'not_found', 'not_cancellable', 'failed'] as const) {
      const f = fixture('video');
      f.job.status = f.order.status = 'cancelling';
      f.order.task_id = 'vwt_cancel';
      f.services.media.cancel = async () => outcome;
      await f.inspect(() => Response.json({ status: 'running', phase: 'needs_reconciliation' }));
      assert.equal(f.calls.length, outcome === 'cancelled' ? 0 : 1);
      assert.equal(f.job.status, outcome === 'cancelled' ? 'cancelled' : 'failed');
      assert.equal(f.job.errorCode, outcome === 'cancelled' ? null : 'UPSTREAM_REQUEST_STATE_UNKNOWN');
    }
  });

  it('saves paid video results when DELETE returns 404 or 409', async t => {
    t.mock.method(console, 'warn', () => {});
    for (const status of [404, 409]) {
      const f = fixture('video');
      f.job.status = f.order.status = 'cancelling';
      f.order.task_id = 'vwt_paid';
      const saved: string[] = [];
      const deleted: string[] = [];
      f.services.media = createMedia(
        { AMR_API_INTERNAL_URL: 'https://amr.test', AMR_INTERNAL_TOKEN: 'token' }, {} as Storage,
        async (url, init) => {
          deleted.push(`${init?.method} ${url}`);
          return Response.json({ error: status === 404 ? 'video_task_not_found' : 'video_task_not_queued' }, { status });
        },
      );
      f.services.media.save = async (_actor, id) => {
        saved.push(id);
        return { sha: 'a'.repeat(64), size: 123 };
      };
      await f.inspect(() => Response.json({ task_id: 'vwt_paid', status: 'succeeded' }));
      assert.deepEqual(deleted, ['DELETE https://amr.test/api/v1/media/videos/tasks/vwt_paid']);
      assert.deepEqual(saved, ['vwt_paid']);
      assert.deepEqual(f.assets, [['ws', 'p', 'job', 'a'.repeat(64), 'video', 'video/mp4']]);
      assert.partialDeepStrictEqual(f.takes, [{ id: 'job', outputAssets: [{ id: 'job', kind: 'video' }] }]);
      assert.equal(f.job.status, 'succeeded');
      assert.equal(f.order.status, 'succeeded');
    }
  });

  it('deletes the encoded video task and reports the AMR cancellation outcome', async t => {
    const warn = t.mock.method(console, 'warn', () => {});
    const actor = { workspaceId: 'ws', memberId: 'member', role: 'member' };
    for (const [status, expected] of [
      [200, 'cancelled'], [204, 'cancelled'], [404, 'not_found'], [409, 'not_cancellable'],
      [403, 'failed'], [503, 'failed'], [null, 'failed'],
    ] as const) {
      const requests: string[] = [];
      const media = createMedia(
        { AMR_API_INTERNAL_URL: 'https://amr.test', AMR_INTERNAL_TOKEN: 'token' }, {} as Storage,
        async (url, init) => {
          requests.push(`${init?.method} ${url}`);
          if (!status) throw new TypeError('private transport details');
          return new Response(null, { status });
        },
      );
      const before = warn.mock.callCount();
      assert.equal(await media.cancel(actor, 'vwt_a/b?'), expected);
      assert.deepEqual(requests, ['DELETE https://amr.test/api/v1/media/videos/tasks/vwt_a%2Fb%3F']);
      assert.equal(warn.mock.callCount(), before + Number(expected !== 'cancelled'));
      if (expected !== 'cancelled') {
        assert.deepEqual(warn.mock.calls[before].arguments[1], {
          taskId: 'vwt_a/b?', outcome: expected, ...(status ? { status } : { error: 'TypeError' }),
        });
      }
    }
  });

  it('uses the submitted body SHA for lost receipts and expires without resubmitting', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });
    const redisStore = new Map<string, string>();
    const receiptUrls: string[] = [];
    const fReceipt = fixture('video');
    const stepBody = JSON.stringify({ model: 'happywan', prompt: 'dolly in', duration: 5 });
    fReceipt.order.request_body_sha256 = digest(stepBody);
    const runtimeBus = {
      ...fReceipt.bus,
      load: async () => ({
        sessionHash: 'hash',
        steps: [{
          nodeId: 'node',
          body: stepBody,
          parents: [],
          modality: 'video' as const,
          mediaInputs: [{ sourceNodeId: 'img-1', role: 'first_frame' as const }],
        }],
      }),
      client: {
        publish: async () => 1,
        set: async (k: string, v: string) => { redisStore.set(k, v); return 'OK'; },
        get: async (k: string) => redisStore.get(k) ?? null,
      },
    } as unknown as Transport;
    let callIdx = 0;
    let submittedBodyText = '';
    const apiReceipt = {
      ...createAmr({ AMR_API_INTERNAL_URL: 'https://amr.test', AMR_INTERNAL_TOKEN: 'token' }, async (input, init) => {
        const url = String(input);
        if (url.includes('/v1/media/uploads') && !url.includes('/commit')) {
          return Response.json({ asset_id: 'amr_up_1', upload_url: 'https://upload.test/put' });
        }
        if (url.includes('upload.test/put') || url.includes('/commit')) {
          return Response.json({ ok: true });
        }
        if (init?.method === 'POST') {
          submittedBodyText = String(init.body ?? '');
          throw new TypeError('connection lost');
        }
        receiptUrls.push(url);
        callIdx += 1;
        return Response.json({ error: { code: 'video_submission_not_found', message: 'video_submission_not_found' } }, { status: 404 });
      }),
      membership: async () => ({ workspaceId: 'ws', memberId: 'member', role: 'member', appUserId: 'app', writable: true }),
    };
    const dbReceipt = {
      query: async (sql: string, args: unknown[] = []) => {
        if (sql.includes('FROM tv_video_orders o JOIN tv_jobs j') || sql.includes('WITH due AS')) {
          return { rows: [{ ...fReceipt.order, prior_error_code: fReceipt.job.errorCode }], rowCount: 1 };
        }
        if (sql.includes('SELECT auth_user_id,app_user_id')) return { rows: [{ auth_user_id: 'user', app_user_id: 'app' }], rowCount: 1 };
        if (sql.includes('SELECT graph') && sql.includes('FROM tv_canvases')) {
          return { rows: [{ graph: { nodes: [{ id: 'img-1', data: { outputAssets: [{ id: 'a-img-1', kind: 'image' }] } }] } }], rowCount: 1 };
        }
        if (sql.includes('SELECT project_id, canvas_id FROM tv_dag_runs')) {
          return { rows: [{ project_id: 'p1', canvas_id: 'c1' }], rowCount: 1 };
        }
        if (sql.includes("UPDATE tv_jobs SET status='submitting'")) { fReceipt.job.status = 'submitting'; return { rows: [{ job_id: 'job' }], rowCount: 1 }; }
        if (sql.includes("UPDATE tv_video_orders SET status='submitting'")) { fReceipt.order.status = 'submitting'; return { rows: [], rowCount: 1 }; }
        if (sql.includes('UPDATE tv_jobs SET error_code=$3')) {
          Object.assign(fReceipt.job, { errorCode: args[2], errorMessage: args[3] });
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_jobs SET status=$3, error_code=$4')) {
          Object.assign(fReceipt.job, { status: args[2], errorCode: args[3], errorMessage: args[4] });
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('SELECT status FROM tv_jobs') || sql.includes('SELECT j.job_id AS id')) return { rows: [{ ...fReceipt.job }], rowCount: 1 };
        if (sql.includes('UPDATE tv_video_orders SET status=$2, task_id=$3')) return { rows: [{ status: args[1] }], rowCount: 1 };
        return { rows: [], rowCount: 1 };
      },
      connect: async () => ({ query: (sql: string, args?: unknown[]) => dbReceipt.query(sql, args), release: () => {} }),
    } as unknown as Pool;
    const servicesReceipt = {
      bus: runtimeBus,
      media: {
        cancel: async () => 'cancelled' as const,
        save: async () => ({ sha: 'a'.repeat(64), size: 3 }),
        readAsset: async () => ({ bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), contentType: 'image/png' }),
      },
    } as Services;

    await dispatch(dbReceipt, apiReceipt, servicesReceipt, { workspaceId: 'ws', jobId: 'job' });
    assert.equal(fReceipt.job.status, 'submitting');
    assert.equal(fReceipt.job.errorCode, 'UPSTREAM_REQUEST_FAILED');
    assert.notEqual(digest(submittedBodyText), fReceipt.order.request_body_sha256, 'runtime body includes uploaded image');

    fReceipt.order.uncertain_ms = 16 * 60_000;
    t.mock.timers.tick(fReceipt.order.uncertain_ms);
    await inspectDue(dbReceipt, apiReceipt, servicesReceipt);
    assert.equal(callIdx, 1);
    assert.ok(
      receiptUrls[0].includes(`fingerprint=${digest(submittedBodyText)}`),
      `receipt must query submitted body SHA ${digest(submittedBodyText)}, got ${receiptUrls[0]}`,
    );
    assert.equal(fReceipt.job.status, 'failed');
    assert.equal(fReceipt.job.errorCode, 'GENERATION_RESULT_UNCONFIRMED');
  });

  it('adapts mixed roles once on a pre-billing video rejection', async () => {
    const fVidAdapt = fixture('video');
    const mixedStepBody = JSON.stringify({
      model: 'magi-2',
      prompt: 'pan',
      ratio: '9:16',
      images: [
        { asset_id: 'amr_1', role: 'first_frame' },
        { asset_id: 'amr_2', role: 'reference' },
      ],
    });
    fVidAdapt.order.request_body_sha256 = digest(mixedStepBody);
    fVidAdapt.bus.load = async () => ({
      sessionHash: 'hash',
      steps: [{ nodeId: 'node', body: mixedStepBody, parents: [], modality: 'video' }],
    });
    const vidSubmits: Array<{ key: string | null; body: Record<string, unknown> }> = [];
    const apiVidAdapt = {
      ...createAmr({ AMR_API_INTERNAL_URL: 'https://amr.test', AMR_INTERNAL_TOKEN: 'token' }, async (_input, init) => {
        const headers = new Headers(init?.headers);
        vidSubmits.push({ key: headers.get('idempotency-key'), body: JSON.parse(String(init?.body ?? '{}')) });
        if (vidSubmits.length === 1) {
          return Response.json(
            { error: { code: 'invalid_request', message: 'first_frame and last_frame cannot be combined with reference images, videos, or audios' } },
            { status: 400 },
          );
        }
        return Response.json({ task_id: 'vwt_adapted_1', status: 'queued' });
      }),
      membership: async () => ({ workspaceId: 'ws', memberId: 'member', role: 'member', appUserId: 'app', writable: true }),
    };
    const dbVidAdapt = {
      query: async (sql: string, args: unknown[] = []) => {
        if (sql.includes('FROM tv_video_orders o JOIN tv_jobs j')) return { rows: [{ ...fVidAdapt.order }], rowCount: 1 };
        if (sql.includes('SELECT auth_user_id,app_user_id')) return { rows: [{ auth_user_id: 'user', app_user_id: 'app' }], rowCount: 1 };
        if (sql.includes("UPDATE tv_jobs SET status='submitting'")) { fVidAdapt.job.status = 'submitting'; return { rows: [{ job_id: 'job' }], rowCount: 1 }; }
        if (sql.includes("UPDATE tv_video_orders SET status='submitting'")) { fVidAdapt.order.status = 'submitting'; return { rows: [], rowCount: 1 }; }
        if (sql.includes('UPDATE tv_video_orders o SET task_id=$2')) { fVidAdapt.order.task_id = String(args[1]); fVidAdapt.job.status = 'running'; return { rows: [], rowCount: 1 }; }
        if (sql.includes('SELECT j.job_id AS id')) return { rows: [{ ...fVidAdapt.job }], rowCount: 1 };
        return { rows: [], rowCount: 1 };
      },
      connect: async () => ({ query: (sql: string, args?: unknown[]) => dbVidAdapt.query(sql, args), release: () => {} }),
    } as unknown as Pool;
    await dispatch(dbVidAdapt, apiVidAdapt, { bus: fVidAdapt.bus, media: {} } as Services, { workspaceId: 'ws', jobId: 'job' });
    assert.equal(vidSubmits.length, 2, 'video Layer 2 should retry once pre-billing on mixed role 400');
    assert.notEqual(vidSubmits[1].key, vidSubmits[0].key);
    assert.deepEqual(vidSubmits[1].body.images, [
      { asset_id: 'amr_1', role: 'reference' },
      { asset_id: 'amr_2', role: 'reference' },
    ]);
    assert.equal(fVidAdapt.job.status, 'running');

    // 4. Upstream text LLM node outputText is dynamically hydrated into downstream image/audio nodes at dispatch time
    const llmGraph = {
      nodes: [
        { id: 'txt-llm', type: 'text' as const, position: { x: 0, y: 0 }, data: { model: 'gemini-3.8-flash', prompt: 'META INSTRUCTION: write a 10-word visual prompt' } },
        { id: 'img-down', type: 'image' as const, position: { x: 240, y: 0 }, data: { model: 'nano-banana-3', prompt: 'cinematic lighting' } },
        { id: 'aud-down', type: 'audio' as const, position: { x: 240, y: 200 }, data: { model: 'byteplus-tts-2', mode: 'text-to-speech', prompt: '' } },
      ],
      edges: [
        { id: 'e-ti', source: 'txt-llm', target: 'img-down' },
        { id: 'e-ta', source: 'txt-llm', target: 'aud-down' },
      ],
    };
    const llmSteps = planSteps(llmGraph as never);
    const imgDownStep = llmSteps.find(s => s.nodeId === 'img-down')!;
    const audDownStep = llmSteps.find(s => s.nodeId === 'aud-down')!;
    assert.ok(imgDownStep.promptSources, 'downstream image step must capture executable text parent promptSources');
    assert.ok(audDownStep.promptSources, 'downstream audio step must capture executable text parent promptSources');

    const liveCanvasAfterLlm = {
      nodes: [
        { id: 'txt-llm', type: 'text', data: { model: 'gemini-3.8-flash', prompt: 'META INSTRUCTION', outputText: 'Golden lighthouse beam sweeping over misty cliffs.' } },
        { id: 'img-down', type: 'image', data: { model: 'nano-banana-3', prompt: 'cinematic lighting' } },
        { id: 'aud-down', type: 'audio', data: { model: 'byteplus-tts-2', mode: 'text-to-speech', prompt: '' } },
      ],
      edges: llmGraph.edges,
    };
    const hydratedBodies: Array<Record<string, unknown>> = [];
    for (const targetStep of [imgDownStep, audDownStep]) {
      const fDyn = fixture(targetStep.modality as 'image' | 'audio');
      fDyn.order.node_id = targetStep.nodeId;
      fDyn.order.request_body_sha256 = digest(targetStep.body);
      fDyn.bus.load = async () => ({ sessionHash: 'hash', steps: llmSteps });
      const apiDyn = {
        ...createAmr({ AMR_API_INTERNAL_URL: 'https://amr.test', AMR_INTERNAL_TOKEN: 'token' }, async (_input, init) => {
          hydratedBodies.push(JSON.parse(String(init?.body ?? '{}')));
          return Response.json({ task_id: `t-${targetStep.nodeId}`, status: 'queued' });
        }),
        membership: async () => ({ workspaceId: 'ws', memberId: 'member', role: 'member', appUserId: 'app', writable: true }),
      };
      const dbDyn = {
        query: async (sql: string) => {
          if (sql.includes('FROM tv_video_orders o JOIN tv_jobs j')) return { rows: [{ ...fDyn.order }], rowCount: 1 };
          if (sql.includes('SELECT 1 FROM tv_jobs WHERE workspace_id=$1 AND run_id=$2')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
          if (sql.includes('SELECT auth_user_id,app_user_id')) return { rows: [{ auth_user_id: 'user', app_user_id: 'app' }], rowCount: 1 };
          if (sql.includes('SELECT project_id, canvas_id FROM tv_dag_runs')) return { rows: [{ project_id: 'p1', canvas_id: 'c1' }], rowCount: 1 };
          if (sql.includes('SELECT graph') && sql.includes('FROM tv_canvases')) return { rows: [{ graph: liveCanvasAfterLlm }], rowCount: 1 };
          if (sql.includes("UPDATE tv_jobs SET status='submitting'")) { fDyn.job.status = 'submitting'; return { rows: [{ job_id: 'job' }], rowCount: 1 }; }
          if (sql.includes("UPDATE tv_video_orders SET status='submitting'")) { fDyn.order.status = 'submitting'; return { rows: [], rowCount: 1 }; }
          if (sql.includes('SELECT j.job_id AS id')) return { rows: [{ ...fDyn.job }], rowCount: 1 };
          return { rows: [], rowCount: 1 };
        },
        connect: async () => ({ query: (sql: string) => dbDyn.query(sql), release: () => {} }),
      } as unknown as Pool;
      await dispatch(dbDyn, apiDyn, { bus: fDyn.bus, media: {} } as Services, { workspaceId: 'ws', jobId: 'job' });
    }
    assert.equal(hydratedBodies[0].prompt, 'Golden lighthouse beam sweeping over misty cliffs.\ncinematic lighting');
    assert.deepEqual(hydratedBodies[1].parameters, { text: 'Golden lighthouse beam sweeping over misty cliffs.' });
  });

  it('recovers stale unclaimed media:% editor handoffs and permits empty-body POST /generation/jobs/:id/cancel', async () => {
    let executedSql = '';
    const mockDb = {
      async query(sql: string) {
        executedSql = sql;
        return { rowCount: 2, rows: [] };
      },
    } as unknown as Pool;
    const recovered = await recoverStaleEditorHandoffs(mockDb);
    assert.equal(recovered, 2);
    assert.match(executedSql, /j\.status\s*=\s*'queued'/i);
    assert.match(executedSql, /o\.task_id\s+LIKE\s+'media:%'/i);
    assert.match(executedSql, /SET\s+status\s*=\s*'queued',\s*task_id\s*=\s*NULL/i);

    const app = new Hono();
    app.use('/api/opentv/*', guardApiRequests(true, ['https://app.test']));
    app.post('/api/opentv/generation/jobs/:id/cancel', c => c.json({ ok: true, id: c.req.param('id') }));
    const res = await app.request('https://app.test/api/opentv/generation/jobs/job-123/cancel', {
      method: 'POST',
      headers: { Origin: 'https://app.test' },
    });
    assert.equal(res.status, 200, 'empty-body POST /generation/jobs/:id/cancel must not fail with 415');
    assert.deepEqual(await res.json(), { ok: true, id: 'job-123' });
  });

  it('supports image/video -> text multimodal dispatch, editor chaining/stills, empty outputText fallback, director prompt & image maxInputImages', async () => {
    const comboGraph = {
      nodes: [
        {
          id: 'img-static',
          type: 'image' as const,
          position: { x: 0, y: 0 },
          data: {
            label: 'Static Uploaded',
            inputAssets: [{ id: 'a1', kind: 'image', relativePath: 'assets/hero.png' }],
          },
        },
        {
          id: 'scr-empty-out',
          type: 'script' as const,
          position: { x: 0, y: 100 },
          data: { prompt: 'Rainy neon harbor', outputText: '' },
        },
        {
          id: 'dir-1',
          type: 'director' as const,
          position: { x: 100, y: 100 },
          data: { prompt: 'Wide anamorphic framing' },
        },
        {
          id: 'note-1',
          type: 'note' as const,
          position: { x: 0, y: 200 },
          data: { label: 'Sticky Note' },
        },
        {
          id: 'txt-vision',
          type: 'text' as const,
          position: { x: 240, y: 0 },
          data: { model: 'gemini-3.8-flash', prompt: 'Describe the colors in this image.' },
        },
        {
          id: 'img-i2i',
          type: 'image' as const,
          position: { x: 240, y: 100 },
          data: { model: 'opendesign:custom-cap2-img', mode: 'image-to-image', prompt: 'Refine scene' },
        },
        {
          id: 'ed-stills',
          type: 'editor' as const,
          position: { x: 480, y: 0 },
          data: { label: 'Stills Editor' },
        },
        {
          id: 'ed-chain',
          type: 'editor' as const,
          position: { x: 720, y: 0 },
          data: { label: 'Chained Editor' },
        },
        {
          id: 'vid-from-ed',
          type: 'video' as const,
          position: { x: 720, y: 120 },
          data: { model: 'opendesign:happywan', mode: 'video-to-video', prompt: 'Extend' },
        },
      ],
      edges: [
        { id: 'e1', source: 'img-static', target: 'txt-vision', targetHandle: 'ref_image' },
        { id: 'e2', source: 'scr-empty-out', target: 'img-i2i', targetHandle: 'prompt' },
        { id: 'e3', source: 'dir-1', target: 'img-i2i', targetHandle: 'prompt' },
        { id: 'e4', source: 'img-static', target: 'img-i2i', targetHandle: 'ref_image' },
        { id: 'e5', source: 'img-static', target: 'ed-stills', targetHandle: 'ref_image' },
        { id: 'e6', source: 'ed-stills', target: 'ed-chain', targetHandle: 'video' },
        { id: 'e7', source: 'ed-stills', target: 'vid-from-ed', targetHandle: 'video' },
      ],
    };
    const capCatalog = [
      {
        id: 'opendesign:custom-cap2-img',
        name: 'Cap2',
        displayName: 'Cap2',
        providerId: 'opendesign-account' as const,
        providerKind: 'opendesign-account' as const,
        modality: 'image' as const,
        categories: ['IMAGE'],
        description: '',
        supportedModes: ['text-to-image', 'image-to-image'],
        capabilities: { edits: true, maxInputImages: 2 },
        source: 'live' as const,
      },
    ];
    const steps = planSteps(comboGraph as never, undefined, capCatalog);
    const stepIds = steps.map(s => s.nodeId);
    assert.ok(!stepIds.includes('img-static'), 'static uploaded image node without model must be skipped in whole-canvas plan');
    assert.ok(!stepIds.includes('note-1'), 'note node must be skipped in whole-canvas plan');
    assert.ok(stepIds.includes('txt-vision'));
    assert.ok(stepIds.includes('ed-stills'), 'image -> editor must be renderable');
    assert.ok(stepIds.includes('ed-chain'), 'editor -> editor must be renderable');
    assert.ok(stepIds.includes('vid-from-ed'));

    const visionStep = steps.find(s => s.nodeId === 'txt-vision')!;
    assert.deepEqual(visionStep.mediaInputs, [{ sourceNodeId: 'img-static', role: 'reference', targetHandle: 'ref_image' }]);

    const i2iStep = steps.find(s => s.nodeId === 'img-i2i')!;
    assert.equal(i2iStep.maxInputImages, 2);
    assert.equal(
      JSON.parse(i2iStep.body).prompt,
      'Rainy neon harbor\nWide anamorphic framing\nRefine scene',
      'empty outputText must not erase prompt and director prompt must forward',
    );

    const edChainStep = steps.find(s => s.nodeId === 'ed-chain')!;
    assert.deepEqual(edChainStep.editorInputs?.videoNodeIds, ['ed-stills']);
    const vidFromEdStep = steps.find(s => s.nodeId === 'vid-from-ed')!;
    assert.deepEqual(vidFromEdStep.mediaInputs, [{ sourceNodeId: 'ed-stills', role: 'video_ref', targetHandle: 'video' }]);

    // Dispatch txt-vision: verify inline base64 data URL image_url attachment AND Layer 2 fallback on text-only 400
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const chatBodies: Array<Record<string, unknown>> = [];
    const fVis = fixture('text');
    fVis.order.node_id = 'txt-vision';
    fVis.order.request_body_sha256 = digest(visionStep.body);
    fVis.bus.load = async () => ({ sessionHash: 'hash', steps });
    const apiVis = {
      ...createAmr({ AMR_API_INTERNAL_URL: 'https://amr.test', AMR_INTERNAL_TOKEN: 'token' }, async (_input, init) => {
        chatBodies.push(JSON.parse(String(init?.body ?? '{}')));
        if (chatBodies.length === 1) {
          return Response.json({ error: { message: 'model does not support image_url content' } }, { status: 400 });
        }
        return Response.json({ choices: [{ message: { content: 'Fallback text description' } }] });
      }),
      membership: async () => ({ workspaceId: 'ws', memberId: 'member', role: 'member', appUserId: 'app', writable: true }),
    };
    const dbVis = {
      query: async (sql: string) => {
        if (sql.includes('FROM tv_video_orders o JOIN tv_jobs j')) return { rows: [{ ...fVis.order }], rowCount: 1 };
        if (sql.includes('SELECT auth_user_id,app_user_id')) return { rows: [{ auth_user_id: 'user', app_user_id: 'app' }], rowCount: 1 };
        if (sql.includes('SELECT project_id, canvas_id FROM tv_dag_runs')) return { rows: [{ project_id: 'p1', canvas_id: 'c1' }], rowCount: 1 };
        if (sql.includes('SELECT graph') && sql.includes('FROM tv_canvases')) return { rows: [{ graph: comboGraph }], rowCount: 1 };
        if (sql.includes('SELECT status FROM tv_jobs')) return { rows: [{ status: 'submitting' }], rowCount: 1 };
        if (sql.includes('SELECT r.project_id, r.canvas_id, j.node_id')) return { rows: [{ project_id: 'p1', canvas_id: 'c1', node_id: 'txt-vision' }], rowCount: 1 };
        if (sql.includes("UPDATE tv_jobs SET status='submitting'")) { fVis.job.status = 'submitting'; return { rows: [{ job_id: 'job' }], rowCount: 1 }; }
        if (sql.includes("UPDATE tv_jobs SET status=$3")) { fVis.job.status = 'succeeded'; return { rows: [], rowCount: 1 }; }
        if (sql.includes('UPDATE tv_video_orders SET status=$2')) return { rows: [{ status: 'succeeded' }], rowCount: 1 };
        if (sql.includes('SELECT j.job_id AS id')) return { rows: [{ ...fVis.job }], rowCount: 1 };
        return { rows: [], rowCount: 1 };
      },
      connect: async () => ({ query: (sql: string) => dbVis.query(sql), release: () => {} }),
    } as unknown as Pool;
    const readAssetCalls: string[] = [];
    const servicesVis = {
      bus: fVis.bus,
      media: {
        cancel: async () => 'cancelled' as const,
        save: async () => ({ sha: 'a'.repeat(64), size: 1 }),
        readAsset: async (_db: Pool, _ws: string, _proj: string, assetId: string) => {
          readAssetCalls.push(assetId);
          return { bytes: pngBytes, contentType: 'image/png' };
        },
      },
    } as Services;
    await dispatch(dbVis, apiVis, servicesVis, { workspaceId: 'ws', jobId: 'job' });
    assert.deepEqual(readAssetCalls, ['assets/hero.png'], 'must preserve relativePath directory prefix and fall back to inputAssets');
    assert.equal(chatBodies.length, 2, 'should first send multimodal image_url then fall back to text-only on vision 400');
    const firstContent = (chatBodies[0].messages as Array<{ content: unknown }>)[0].content as Array<{ type: string; image_url?: { url: string } }>;
    assert.equal(firstContent[0].type, 'text');
    assert.equal(firstContent[1].type, 'image_url');
    assert.match(firstContent[1].image_url!.url, /^data:image\/png;base64,/);
    assert.equal((chatBodies[1].messages as Array<{ content: unknown }>)[0].content, 'Describe the colors in this image.');
    assert.equal(fVis.job.status, 'succeeded');
  });

  it('caps persistent pre-billing HTTP 429 retries and fails permanent 429 quota errors immediately with surfaced AMR errorCode', async () => {
    const makeEnv = (keySuffix: string, responseFactory: () => Response, model = 'happywan') => {
      const step = {
        nodeId: 'vid-429',
        parents: [] as string[],
        modality: 'video' as const,
        body: JSON.stringify({ model, prompt: 'test', duration: 5 }),
      };
      const job = { status: 'queued', errorCode: null as string | null, errorMessage: null as string | null };
      const order = {
        workspaceId: 'ws-429',
        job_id: `job-${keySuffix}`,
        run_id: `run-${keySuffix}`,
        node_id: 'vid-429',
        order_seq: '1',
        idempotency_key: `key-${keySuffix}`,
        request_body_sha256: digest(step.body),
        task_id: null as string | null,
        status: 'queued',
        modality: 'video' as const,
        memberId: 'member-1',
        role: 'editor',
        wait: 0,
        uncertain_since: null as Date | null,
      };
      const redisCounts = new Map<string, number>();
      const bus = {
        client: {
          incr: async (k: string) => {
            const next = (redisCounts.get(k) ?? 0) + 1;
            redisCounts.set(k, next);
            return next;
          },
          expire: async () => 1,
          del: async (k: string) => {
            redisCounts.delete(k);
            return 1;
          },
          publish: async () => 1,
        },
        load: async () => ({ sessionHash: 'sess-hash', steps: [step] }),
        reserve: async () => true,
        release: async () => 1,
        enqueue: async () => {},
      } as unknown as Services['bus'];
      const db = {
        query: async (sql: string, params: unknown[] = []) => {
          if (sql.includes('FROM tv_video_orders o JOIN tv_jobs j')) {
            return job.status === 'queued' && order.status === 'queued' ? { rows: [{ ...order }], rowCount: 1 } : { rows: [], rowCount: 0 };
          }
          if (sql.includes('SELECT auth_user_id,app_user_id')) {
            return { rows: [{ auth_user_id: 'auth-1', app_user_id: 'app-1' }], rowCount: 1 };
          }
          if (sql.includes("UPDATE tv_jobs SET status='submitting'")) {
            job.status = 'submitting';
            return { rows: [{ job_id: order.job_id }], rowCount: 1 };
          }
          if (sql.includes("UPDATE tv_video_orders SET status='submitting'")) {
            order.status = 'submitting';
            order.uncertain_since = order.uncertain_since
              ? new Date(order.uncertain_since.getTime() + Number(params[2])) : new Date();
            return { rows: [{ uncertain_since: order.uncertain_since }], rowCount: 1 };
          }
          if (sql.includes("SET status=CASE WHEN status='cancelling'")) {
            job.status = 'queued';
            return { rows: [{ status: 'queued' }], rowCount: 1 };
          }
          if (sql.includes('UPDATE tv_video_orders SET status=$2,inspect_at=')) {
            order.status = String(params[1]);
            return { rows: [], rowCount: 1 };
          }
          if (sql.includes('SELECT status FROM tv_jobs WHERE workspace_id=$1 AND job_id=$2 FOR UPDATE')) {
            return { rows: [{ status: job.status }], rowCount: 1 };
          }
          if (sql.includes('UPDATE tv_video_orders SET status=$2, task_id=$3')) {
            order.status = String(params[1]);
            return { rows: [{ status: order.status }], rowCount: 1 };
          }
          if (sql.includes('UPDATE tv_jobs SET status=$3, error_code=$4, error_message=$5')) {
            job.status = String(params[2]);
            job.errorCode = params[3] as string | null;
            job.errorMessage = params[4] as string | null;
            return { rows: [], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
        connect: async () => ({ query: (sql: string, params?: unknown[]) => db.query(sql, params), release: () => {} }),
      } as unknown as Pool;
      const api = createAmr({ AMR_API_INTERNAL_URL: 'https://amr.internal.test', AMR_INTERNAL_TOKEN: 'tok' }, async (input) => {
        if (String(input).includes('/internal/identity/')) {
          return Response.json({
            active: true, status: 'active', authUserId: 'auth-1', appUserId: 'app-1',
            workspace: { workspaceId: 'ws-429', workspaceMemberId: 'member-1', role: 'editor', lifecycleState: 'active', effectiveWriteAccess: 'writable' },
          });
        }
        return responseFactory();
      });
      return { db, api, services: { bus, media: { cancel: async () => 'cancelled' as const, save: async () => ({ sha: 'a'.repeat(64), size: 1 }) } } as Services, job, order };
    };

    // Real provider backoff consumes the retry budget, local cap waits do not.
    for (const model of ['happywan', 'magi-2']) {
      const env = makeEnv(model, () => Response.json({ error: 'video_concurrency_limit_exceeded' },
        { status: 429, headers: { 'retry-after': '12' } }), model);
      const ticket = { workspaceId: env.order.workspaceId, jobId: env.order.job_id };
      const submit = () => dispatch(env.db, env.api, env.services, ticket);
      assert.equal(await submit(), 12_000);
      env.services.bus.acquireSlot = async () => ({ acquired: false, reason: 'concurrency_cap', retryAfterMs: 3000 });
      env.order.uncertain_since = new Date(Date.now() - 12_000 - 40 * 60_000);
      env.order.wait = -40 * 60_000;
      assert.equal(await submit(), 3000);
      assert.equal(env.job.status, 'queued');
      env.services.bus.acquireSlot = async () => ({ acquired: true });
      assert.equal(await submit(), 12_000, model + ' should retry a real 429 after a long slot wait');
      assert.equal(env.job.status, 'queued');
      env.order.wait = 0;
      env.order.uncertain_since = new Date(Date.now() - 300_000);
      assert.equal(await submit(), undefined);
      assert.equal(env.job.status, 'failed', 'external occupancy still has a 300s window');
    }

    // 1. Persistent retryable 429 retries 5 times then terminates cleanly on attempt 6 with surfaced error code
    const persistent = makeEnv('persist', () => new Response(
      JSON.stringify({ error: { code: 'rate_limit_exceeded', message: 'Upstream happywan rate limit exceeded.' } }),
      { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '5' } },
    ));
    for (let attempt = 1; attempt <= 5; attempt++) {
      const delay = await dispatch(persistent.db, persistent.api, persistent.services, { workspaceId: 'ws-429', jobId: 'job-persist' });
      assert.equal(delay, 5000, `attempt ${attempt} should yield retry delay`);
      assert.equal(persistent.job.status, 'queued');
    }
    const finalDelay = await dispatch(persistent.db, persistent.api, persistent.services, { workspaceId: 'ws-429', jobId: 'job-persist' });
    assert.equal(finalDelay, undefined, 'attempt 6 must stop retrying');
    assert.equal(persistent.job.status, 'failed');
    assert.equal(persistent.job.errorCode, 'rate_limit_exceeded');
    assert.match(persistent.job.errorMessage ?? '', /rate limit exceeded/i);

    // 2. Permanent 429 (quota_exceeded) fails on attempt 1 without requeueing
    const permanent = makeEnv('perm', () => new Response(
      JSON.stringify({ error: { code: 'quota_exceeded', message: 'Monthly video quota exhausted.' } }),
      { status: 429, headers: { 'content-type': 'application/json' } },
    ));
    const permDelay = await dispatch(permanent.db, permanent.api, permanent.services, { workspaceId: 'ws-429', jobId: 'job-perm' });
    assert.equal(permDelay, undefined);
    assert.equal(permanent.job.status, 'failed');
    assert.equal(permanent.job.errorCode, 'quota_exceeded');

    // 3. OPEND-9131: Valid Retry-After windows (7s / 45s / 120s) are respected without truncating to 30s,
    //    while extreme values are capped at MAX_PRE_BILLING_429_WINDOW_MS (300s).
    for (const [label, headerSec, expectedMs] of [
      ['7s', '7', 7_000],
      ['45s', '45', 45_000],
      ['120s', '120', 120_000],
      ['cap600s', '600', 300_000],
    ] as const) {
      const envCase = makeEnv(`ra-${label}`, () => new Response(
        JSON.stringify({ error: { code: 'rate_limit_exceeded', message: 'Upstream rate limit.' } }),
        { status: 429, headers: { 'content-type': 'application/json', 'retry-after': headerSec } },
      ));
      let released = false;
      envCase.services.bus.release = async () => { released = true; return 1; };
      const delay = await dispatch(envCase.db, envCase.api, envCase.services, { workspaceId: 'ws-429', jobId: `job-ra-${label}` });
      assert.equal(delay, expectedMs, `Retry-After=${headerSec}s must return ${expectedMs}ms`);
      assert.equal(released, true, `Retry-After=${headerSec}s must release slot while waiting`);
      assert.equal(envCase.job.status, 'queued');
    }
  });

  it('OPEND-9139: auto-stitch dispatch preserves 5-shot vertical column order from graph/node_positions with scrambled node IDs', async () => {
    const f = fixture('video');
    const enqueuedMedia: Array<{ clips: string[]; clipConfigs?: Array<{ assetId: string }>; subtitles?: unknown[] }> = [];
    const graphNodes = [
      { id: 'v-zeta', type: 'video', position: { x: 960, y: 0 }, data: { label: 'S1 办公室甩锅', outputAssets: [{ id: 'shot-1.mp4', relativePath: 'shot-1.mp4', kind: 'video' }] } },
      { id: 'v-echo', type: 'video', position: { x: 960, y: 300 }, data: { label: 'S2 被逼进电梯', outputAssets: [{ id: 'shot-2.mp4', relativePath: 'shot-2.mp4', kind: 'video' }] } },
      { id: 'v-alpha', type: 'video', position: { x: 960, y: 600 }, data: { label: 'S3 停电拍门求救', outputAssets: [{ id: 'shot-3.mp4', relativePath: 'shot-3.mp4', kind: 'video' }] } },
      { id: 'v-delta', type: 'video', position: { x: 960, y: 900 }, data: { label: 'S4 掏录音笔', outputAssets: [{ id: 'shot-4.mp4', relativePath: 'shot-4.mp4', kind: 'video' }] } },
      { id: 'v-beta', type: 'video', position: { x: 960, y: 1200 }, data: { label: 'S5 反转定格', outputAssets: [{ id: 'shot-5.mp4', relativePath: 'shot-5.mp4', kind: 'video' }] } },
      { id: 'ed-final', type: 'editor', position: { x: 1400, y: 600 }, data: { label: '终剪' } },
    ];
    const planned = planSteps({
      nodes: graphNodes as never,
      edges: [
        { id: 'e5', source: 'v-beta', target: 'ed-final' },
        { id: 'e3', source: 'v-alpha', target: 'ed-final' },
        { id: 'e1', source: 'v-zeta', target: 'ed-final' },
        { id: 'e4', source: 'v-delta', target: 'ed-final' },
        { id: 'e2', source: 'v-echo', target: 'ed-final' },
      ] as never,
    }, 'ed-final');
    const editorStep = planned.find(s => s.nodeId === 'ed-final')!;
    assert.deepEqual(editorStep.editorInputs?.videoNodeIds, ['v-zeta', 'v-echo', 'v-alpha', 'v-delta', 'v-beta']);

    f.order.node_id = 'ed-final';
    f.order.request_body_sha256 = digest(editorStep.body);
    f.order.status = 'queued';
    f.order.task_id = null;
    f.job.status = 'queued';

    // Simulate node_positions overriding shot positions (e.g. after user rearranged on canvas)
    const nodePositions = {
      'v-zeta': { x: 960, y: 0 },
      'v-echo': { x: 962, y: 300 },
      'v-alpha': { x: 958, y: 600 },
      'v-delta': { x: 961, y: 900 },
      'v-beta': { x: 959, y: 1200 },
    };
    const db = {
      query: async (sql: string) => {
        if (sql.includes('FROM tv_video_orders o JOIN tv_jobs j')) return { rows: [{ ...f.order }], rowCount: 1 };
        if (sql.includes('SELECT auth_user_id,app_user_id')) return { rows: [{ auth_user_id: 'user', app_user_id: 'app' }], rowCount: 1 };
        if (sql.includes("UPDATE tv_jobs SET status='submitting'")) { f.job.status = 'submitting'; return { rows: [{ job_id: f.order.job_id }], rowCount: 1 }; }
        if (sql.includes("UPDATE tv_video_orders SET status='submitting'")) { f.order.status = 'submitting'; return { rows: [], rowCount: 1 }; }
        if (sql.includes('SELECT project_id, canvas_id FROM tv_dag_runs')) return { rows: [{ project_id: 'p1', canvas_id: 'c1' }], rowCount: 1 };
        if (sql.includes('SELECT graph') && sql.includes('FROM tv_canvases')) {
          return {
            rows: [{
              graph: {
                nodes: graphNodes.map(n => ({ id: n.id, type: n.type, data: n.data })),
              },
              node_positions: nodePositions,
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 1 };
      },
      connect: async () => ({ query: (sql: string) => db.query(sql), release: () => {} }),
    } as unknown as Pool;
    const services: Services = {
      bus: {
        ...f.bus,
        load: async () => ({ sessionHash: 'hash', steps: [editorStep] }),
        enqueueMedia: async (job: unknown) => {
          enqueuedMedia.push(job as { clips: string[]; clipConfigs?: Array<{ assetId: string }> });
        },
      },
      media: { cancel: async () => 'cancelled' as const, save: async () => ({ sha: 'a'.repeat(64), size: 1 }) },
    };
    const api = {
      membership: async () => ({ workspaceId: 'ws', memberId: 'member', role: 'member', appUserId: 'app', writable: true }),
    } as unknown as Amr;
    await dispatch(db, api, services, { workspaceId: 'ws', jobId: 'job' });
    assert.equal(enqueuedMedia.length, 1);
    assert.deepEqual(enqueuedMedia[0].clips, ['shot-1.mp4', 'shot-2.mp4', 'shot-3.mp4', 'shot-4.mp4', 'shot-5.mp4']);
    assert.deepEqual(
      enqueuedMedia[0].clipConfigs?.map(c => c.assetId),
      ['shot-1.mp4', 'shot-2.mp4', 'shot-3.mp4', 'shot-4.mp4', 'shot-5.mp4'],
    );
  });

  it('times out stuck upstream async video tasks past the watchdog limit and uses video/mp4 fallback MIME on saveUrl (OPEND-8354)', async () => {
    const fTimeout = fixture('video');
    fTimeout.order.status = 'running';
    fTimeout.order.task_id = 'vwt_stuck_1';
    fTimeout.job.status = 'running';
    let cancelledTaskId: string | null = null;
    let releasedJob: string | null = null;
    let recordedError: { code?: string; message?: string } = {};

    const dbTimeout = {
      query: async (sql: string, params?: unknown[]) => {
        if (sql.includes('WITH due AS')) {
          return { rows: [{ ...fTimeout.order, run_age_ms: 21 * 60_000 }], rowCount: 1 };
        }
        if (sql.includes('SELECT status FROM tv_jobs')) return { rows: [{ status: fTimeout.job.status }], rowCount: 1 };
        if (sql.includes('UPDATE tv_video_orders SET status=$2')) {
          fTimeout.order.status = String(params?.[1] ?? 'failed');
          return { rows: [{ status: fTimeout.order.status }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_jobs SET status=$3, error_code=$4')) {
          fTimeout.job.status = String(params?.[2] ?? 'failed');
          recordedError = { code: String(params?.[3] ?? ''), message: String(params?.[4] ?? '') };
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('SELECT j.job_id AS id')) return { rows: [{ ...fTimeout.job }], rowCount: 1 };
        return { rows: [], rowCount: 1 };
      },
      connect: async () => ({ query: (sql: string, params?: unknown[]) => dbTimeout.query(sql, params), release: () => {} }),
    } as unknown as Pool;

    const servicesTimeout: Services = {
      bus: {
        ...fTimeout.bus,
        release: async (_ws: string, job: string) => { releasedJob = job; return 1; },
      },
      media: {
        cancel: async (_actor, taskId) => { cancelledTaskId = taskId; return 'not_cancellable'; },
        save: async () => ({ sha: 'a'.repeat(64), size: 1 }),
      },
    };
    const apiStillRunning = createAmr(
      { AMR_API_INTERNAL_URL: 'https://amr.test', AMR_INTERNAL_TOKEN: 'token' },
      async () => Response.json({ task_id: 'vwt_stuck_1', status: 'running' }),
    );
    await inspectDue(dbTimeout, apiStillRunning, servicesTimeout, true);
    assert.equal(cancelledTaskId, 'vwt_stuck_1', 'watchdog should attempt best-effort upstream cancel');
    assert.equal(fTimeout.job.status, 'failed');
    assert.equal(recordedError.code, 'UPSTREAM_TASK_TIMEOUT');
    assert.equal(releasedJob, 'job', 'watchdog failure must release workspace concurrency slot');

    // Verify video saveUrl falls back to video/mp4 (not image/png) when upstream omits content_type
    const fMime = fixture('video');
    fMime.order.status = 'running';
    fMime.order.task_id = 'vwt_url_1';
    fMime.job.status = 'running';
    let savedMime = '';
    const dbMime = {
      query: async (sql: string) => {
        if (sql.includes('WITH due AS')) {
          return { rows: [{ ...fMime.order, run_age_ms: 60_000 }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_video_orders SET task_id=$2,inspect_at=')) return { rows: [], rowCount: 1 };
        if (sql.includes('SELECT status FROM tv_jobs')) return { rows: [{ status: fMime.job.status }], rowCount: 1 };
        if (sql.includes('UPDATE tv_video_orders SET status=$2')) return { rows: [{ status: 'succeeded' }], rowCount: 1 };
        if (sql.includes('UPDATE tv_jobs SET status=$3, error_code=$4')) { fMime.job.status = 'succeeded'; return { rows: [], rowCount: 1 }; }
        if (sql.includes('SELECT r.project_id, r.canvas_id, j.node_id')) return { rows: [{ project_id: 'p1', canvas_id: 'c1', node_id: 'vid-1' }], rowCount: 1 };
        if (sql.includes('SELECT j.job_id AS id')) return { rows: [{ ...fMime.job }], rowCount: 1 };
        return { rows: [], rowCount: 1 };
      },
      connect: async () => ({ query: (sql: string) => dbMime.query(sql), release: () => {} }),
    } as unknown as Pool;
    const servicesMime: Services = {
      bus: fMime.bus,
      media: {
        cancel: async () => 'cancelled' as const,
        save: async () => ({ sha: 'a'.repeat(64), size: 1 }),
        saveUrl: async (_actor, _url, contentType) => {
          savedMime = contentType;
          return { sha: 'b'.repeat(64), size: 2048 };
        },
      },
    };
    const apiSucceededUrl = createAmr(
      { AMR_API_INTERNAL_URL: 'https://amr.test', AMR_INTERNAL_TOKEN: 'token' },
      async () => Response.json({ task_id: 'vwt_url_1', status: 'succeeded', assets: [{ url: 'https://cdn.example/out.mp4' }] }),
    );
    await inspectDue(dbMime, apiSucceededUrl, servicesMime, true);
    assert.equal(savedMime, 'video/mp4', 'video saveUrl fallback contentType must be video/mp4');
    assert.equal(fMime.job.status, 'succeeded');
  });

  it('OPEND-9130: marks settled video with SETTLED_MEDIA_PERSIST_FAILED after repeated saveUrl failures and saves once upon recovery without re-submitting', async () => {
    const f = fixture('video');
    f.order.status = 'running';
    f.order.task_id = 'vwt_settled_1';
    f.job.status = 'running';
    let saveAttempts = 0;
    let shouldFailSave = true;
    const publishedEvents: string[] = [];
    let inspectResetTo30s = 0;
    let recordedErrorCode: string | null = null;
    let recordedErrorMessage: string | null = null;

    const db = {
      query: async (sql: string, params?: unknown[]) => {
        if (sql.includes('WITH due AS')) {
          return { rows: [{ ...f.order, run_age_ms: 45_000 }], rowCount: 1 };
        }
        if (sql.includes("UPDATE tv_video_orders SET task_id=$2,inspect_at=now()+interval '150 seconds'")) {
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes("UPDATE tv_jobs SET error_code=$3, error_message=$4")) {
          recordedErrorCode = String(params?.[2] ?? '');
          recordedErrorMessage = String(params?.[3] ?? '');
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes("inspect_at=now()+interval '30 seconds'")) {
          inspectResetTo30s += 1;
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('SELECT j.job_id AS id') && sql.includes('ANY($2::text[])')) {
          return {
            rows: [{
              id: f.job.id,
              runId: f.order.run_id,
              projectId: 'p1',
              canvasId: 'c1',
              nodeId: 'vid-1',
              status: f.job.status,
              errorCode: recordedErrorCode,
              errorMessage: recordedErrorMessage,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('SELECT status FROM tv_jobs')) return { rows: [{ status: f.job.status }], rowCount: 1 };
        if (sql.includes('UPDATE tv_video_orders SET status=$2, task_id=$3')) {
          f.order.status = String(params?.[1] ?? 'succeeded');
          return { rows: [{ status: f.order.status }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_jobs SET status=$3, error_code=$4, error_message=$5')) {
          f.job.status = String(params?.[2] ?? 'succeeded');
          recordedErrorCode = (params?.[3] ?? null) as string | null;
          recordedErrorMessage = (params?.[4] ?? null) as string | null;
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('SELECT r.project_id, r.canvas_id, j.node_id')) {
          return { rows: [{ project_id: 'p1', canvas_id: 'c1', node_id: 'vid-1' }], rowCount: 1 };
        }
        if (sql.includes('SELECT j.job_id AS id')) return { rows: [{ ...f.job }], rowCount: 1 };
        return { rows: [], rowCount: 1 };
      },
      connect: async () => ({ query: (sql: string, params?: unknown[]) => db.query(sql, params), release: () => {} }),
    } as unknown as Pool;

    const services: Services = {
      bus: {
        ...f.bus,
        client: {
          ...f.bus.client,
          publish: async (_ch: string, body: string) => {
            publishedEvents.push(body);
            return 1;
          },
        } as Services['bus']['client'],
      },
      media: {
        cancel: async () => 'cancelled' as const,
        save: async () => ({ sha: 'a'.repeat(64), size: 1 }),
        saveUrl: async () => {
          saveAttempts += 1;
          if (shouldFailSave) throw new Error('S3 upload timeout');
          return { sha: 'c'.repeat(64), size: 4096 };
        },
      },
    };
    let inspectCalls = 0;
    let submitCalls = 0;
    const apiSettled = createAmr(
      { AMR_API_INTERNAL_URL: 'https://amr.test', AMR_INTERNAL_TOKEN: 'token' },
      async (input, init) => {
        if (init?.method === 'POST') submitCalls += 1;
        inspectCalls += 1;
        return Response.json({
          task_id: 'vwt_settled_1',
          status: 'succeeded',
          settled: true,
          assets: [{ url: 'https://cdn.example/settled.mp4', content_type: 'video/mp4' }],
        });
      },
    );

    // 3 consecutive transfer failures keep original task_id, surface SETTLED_MEDIA_PERSIST_FAILED, and never resubmit
    for (let round = 1; round <= 3; round++) {
      await assert.rejects(() => inspectDue(db, apiSettled, services, true), /S3 upload timeout/);
      assert.equal(f.order.task_id, 'vwt_settled_1');
      assert.equal(f.order.status, 'running');
      assert.equal(f.job.status, 'running');
      assert.equal(recordedErrorCode, 'SETTLED_MEDIA_PERSIST_FAILED');
    }
    assert.equal(inspectCalls, 3);
    assert.equal(saveAttempts, 3);
    assert.equal(submitCalls, 0);
    assert.equal(inspectResetTo30s, 3);
    assert.ok(
      publishedEvents.some(ev => ev.includes('"SETTLED_MEDIA_PERSIST_FAILED"')),
      'must publish SSE job:progress with SETTLED_MEDIA_PERSIST_FAILED',
    );

    // 4th attempt after storage recovers saves once, clears errorCode, and commits succeeded with 0 new submissions
    shouldFailSave = false;
    await inspectDue(db, apiSettled, services, true);
    assert.equal(saveAttempts, 4);
    assert.equal(submitCalls, 0);
    assert.equal(f.order.status, 'succeeded');
    assert.equal(f.job.status, 'succeeded');
    assert.equal(recordedErrorCode, null);
  });
});

it('run:completed exposes exactly the failed job projections from job:progress', async () => {
  const jobs = [' RATE_LIMITED ', ' ', null, 'private provider trace'].map((errorCode, i) => ({
    id: 'j' + i, nodeId: 'n' + i, projectId: 'p', canvasId: 'c', runId: 'run',
    status: 'failed', errorCode, errorMessage: 'private provider trace',
  }));
  const db = { connect: async () => ({
    async query(sql: string) { return { rows: sql.includes('FOR UPDATE OF j') ? jobs : [] }; },
    release() {},
  }) } as unknown as Pool;
  const events: string[] = [];
  const bus = {
    load: async () => ({ steps: [] }),
    client: { publish: async (_topic: string, body: string) => events.push(body) },
  } as unknown as Transport;
  await advance(db, bus, 'ws', 'run');
  const batch = JSON.parse(events.pop()!);
  assert.equal(batch.type, 'run:completed');
  assert.equal(batch.payload.counts.failed, 4);
  assert.deepEqual(batch.payload.failedNodes, events.map(event => {
    const { id, nodeId, errorCode, errorMessage } = JSON.parse(event).payload.job;
    return { nodeId, jobId: id, errorCode, errorMessage };
  }));
  assert.doesNotMatch(JSON.stringify(batch), /private provider trace/);
  assert.equal(jobs[0].errorMessage, 'private provider trace');
});

it('the locked failure update compares bigint order sequences before replacing a newer take', async () => {
  const active = 9007199254740993n;
  const cx = {
    async query(sql: string, args: string[]) {
      if (sql.includes('FROM tv_jobs')) return { rows: [{ project_id: 'p', canvas_id: 'c', node_id: 'n' }] };
      assert.match(sql, /FOR UPDATE OF c/);
      assert.match(sql, /\$8::bigint\s*>=\s*COALESCE\(\(t.data->>'activeOrderSeq'\)::bigint,\s*0\)/);
      return { rowCount: BigInt(args[7]) >= active ? 1 : 0 };
    },
  } as unknown as Parameters<typeof writeNodeFailure>[0];
  const fail = (seq: bigint) => writeNodeFailure(cx, 'ws', 'j', 'TIMEOUT', 'internal only', String(seq));
  assert.equal(await fail(active - 1n), undefined);
  assert.deepEqual(await fail(active + 1n), { projectId: 'p', canvasId: 'c' });
});

const testRedisUrl = process.env.OPENTV_TEST_REDIS_URL;
it('renews learned pacing atomically without reviving released slots or affecting another order', {
  skip: !testRedisUrl,
}, async () => {
  const ws = randomUUID();
  const bus = transport({ REDIS_URL: testRedisUrl }, 'test-' + ws);
  const pace = 'tv:gen:pace:' + ws + ':video';
  try {
    assert.ok((await bus.acquireSlot(ws, 'video', 'video', 'first')).acquired);
    assert.ok((await bus.acquireSlot(ws, 'probe', 'video')).acquired);
    await bus.paceConcurrencyLimit(ws, 'video', 'probe', 300_000);
    assert.ok(await bus.renewSlot(ws, 'video', 'video', 'first'));
    assert.ok(await bus.client.pttl(pace) > 300_000, 'never shorten a longer Retry-After');
    await bus.client.hdel(pace, 'cooldown_until');
    for (const refresh of [bus.reserve, bus.renewSlot]) {
      await bus.client.pexpire(pace, 10_000);
      assert.ok(await refresh(ws, 'video', 'video', 'first'));
      assert.ok(await bus.client.pttl(pace) > CONCURRENCY_PACE_TTL_MS - 5_000);
      const wait = await bus.acquireSlot(ws, 'next', 'video');
      assert.ok(!wait.acquired && wait.reason === 'concurrency_cap');
    }
    assert.equal(await bus.release(ws, 'video', { owner: 'first', modality: 'video' }), 1);
    assert.equal(await bus.renewSlot(ws, 'video', 'video', 'first'), false);
    assert.ok((await bus.acquireSlot(ws, 'video', 'video', 'second')).acquired);
    await bus.client.pexpire(pace, 10_000);
    assert.ok(await bus.reserve(ws, 'image', 'image'));
    assert.equal(await bus.renewSlot(ws, 'video', 'video', 'first'), false);
    assert.equal(await bus.release(ws, 'video', { owner: 'first', modality: 'video', clearCooldown: true }), 0);
    const remaining = await bus.client.pttl(pace);
    assert.ok(remaining > 0 && remaining <= 10_000);
    assert.equal(await bus.release(ws, 'video', { owner: 'second', modality: 'video' }), 1);
    assert.equal(await bus.release(ws, 'image'), 1);
    assert.equal(await bus.client.exists('tv:video-slots:' + ws, 'tv:gen:slots:' + ws + ':video'), 0);
  } finally {
    await bus.client.del(pace, bus.queue.toKey('meta'));
    await bus.close();
  }
});

it('paces 20 concurrent happywan video jobs per workspace on video_concurrency_limit_exceeded without retry storms, isolates other modalities, and logs structured JSON', async () => {
  const logs: StructuredLogEntry[] = [];
  const env: NodeJS.ProcessEnv = {
    AMR_API_INTERNAL_URL: 'https://amr.internal.test',
    AMR_INTERNAL_TOKEN: 'amr-internal-secret-token-1234',
    LENS_ENVIRONMENT: 'test',
    APP_SURFACE: 'cloud',
  };
  const monitor = metrics(env, {
    role: 'worker-gen',
    listen: false,
    collectDefaultMetrics: false,
    logSink: entry => logs.push(entry),
  });
  try {
    const ws = 'mr16cfa8a7zuuplzimqto9ow';
    const videoNodes = Array.from({ length: 20 }, (_, i) => ({
      id: `vid-${i}`,
      type: 'video' as const,
      data: {
        model: 'opendesign:happywan',
        prompt: `TOP_SECRET_PROMPT_SHOT_${i} sk-secret-99999999 user@example.com`,
        durationSec: 5,
        aspectRatio: '9:16',
        resolution: '720p',
      },
    }));
    const imageNode = {
      id: 'img-parallel',
      type: 'image' as const,
      data: { model: 'opendesign:nano-banana-2', prompt: 'Hero frame', aspectRatio: '9:16', resolution: '1K' },
    };
    const steps = planSteps({ nodes: [...videoNodes, imageNode] as never, edges: [] });
    assert.equal(steps.length, 21);

    const jobState = new Map<string, { status: string; errorCode: string | null; errorMessage: string | null }>();
    const orderState = new Map<string, {
      status: string;
      taskId: string | null;
      seq: string;
      bodySha: string;
      nodeId: string;
      modality: 'video' | 'image';
      waitMs: number;
    }>();
    for (const [i, step] of steps.entries()) {
      const jobId = step.modality === 'image' ? 'job-img-parallel' : `job-vid-${i}`;
      jobState.set(jobId, { status: 'queued', errorCode: null, errorMessage: null });
      orderState.set(jobId, {
        status: 'queued',
        taskId: null,
        seq: String(i + 1),
        bodySha: digest(step.body),
        nodeId: step.nodeId,
        modality: step.modality === 'image' ? 'image' : 'video',
        waitMs: 0,
      });
    }

    // In-memory model matching queue.ts's atomic Redis Lua pacing state machine.
    let fakeNowMs = 1_700_000_000_000;
    const globalSlots = new Set<string>();
    const modalitySlotSets = new Map<string, Set<string>>();
    const paceState = new Map<string, { cap: number; cooldownUntil: number; expires: number }>();
    const redis429Counts = new Map<string, number>();
    const getModSet = (mod: string) => {
      let set = modalitySlotSets.get(mod);
      if (!set) {
        set = new Set<string>();
        modalitySlotSets.set(mod, set);
      }
      return set;
    };

    const bus: Transport = {
      client: {
        incr: async (k: string) => {
          const next = (redis429Counts.get(k) ?? 0) + 1;
          redis429Counts.set(k, next);
          return next;
        },
        expire: async () => 1,
        del: async (k: string) => {
          redis429Counts.delete(k);
          return 1;
        },
        publish: async () => 1,
      } as never,
      queue: { remove: async () => 0 } as never,
      close: async () => {},
      save: async () => {},
      load: async () => ({ sessionHash: 's'.repeat(64), steps }),
      reserve: async (_ws, jobId, modality = 'video') => {
        if (!globalSlots.has(jobId) && globalSlots.size >= 4) return false;
        globalSlots.add(jobId);
        getModSet(modality).add(jobId);
        const pace = paceState.get(modality);
        if (pace && pace.expires > fakeNowMs) pace.expires = fakeNowMs + CONCURRENCY_PACE_TTL_MS;
        return true;
      },
      acquireSlot: async (_ws, jobId, modality = 'video'): Promise<SlotAcquisitionResult> => {
        if (globalSlots.has(jobId)) return { acquired: true };
        if ((paceState.get(modality)?.expires ?? 0) <= fakeNowMs) paceState.delete(modality);
        const pace = paceState.get(modality);
        if (pace && pace.cooldownUntil > fakeNowMs) {
          return { acquired: false, reason: 'concurrency_cooldown', retryAfterMs: pace.cooldownUntil - fakeNowMs };
        }
        if (pace && pace.cap > 0 && getModSet(modality).size >= pace.cap) {
          return { acquired: false, reason: 'concurrency_cap', retryAfterMs: 3000 };
        }
        if (globalSlots.size >= 4) {
          return { acquired: false, reason: 'workspace_limit', retryAfterMs: 2500 };
        }
        globalSlots.add(jobId);
        getModSet(modality).add(jobId);
        return { acquired: true };
      },
      paceConcurrencyLimit: async (_ws, modality, jobId, cooldownMs) => {
        globalSlots.delete(jobId);
        const modSet = getModSet(modality);
        modSet.delete(jobId);
        const activeOther = modSet.size;
        const learnedCap = Math.max(1, activeOther);
        const prev = paceState.get(modality);
        const nextCap = prev && prev.cap > 0 ? Math.min(prev.cap, learnedCap) : learnedCap;
        const nextCooldown = Math.max(prev?.cooldownUntil ?? 0, fakeNowMs + cooldownMs);
        paceState.set(modality, { cap: nextCap, cooldownUntil: nextCooldown, expires: fakeNowMs + CONCURRENCY_PACE_TTL_MS });
        return { cap: nextCap, cooldownUntil: nextCooldown };
      },
      release: async (_ws, jobId, options?: ReleaseSlotOptions) => {
        const existed = globalSlots.delete(jobId) ? 1 : 0;
        if (options?.modality) {
          getModSet(options.modality).delete(jobId);
          if (options.clearCooldown) {
            const pace = paceState.get(options.modality);
            if (pace) pace.cooldownUntil = 0;
          }
        } else {
          for (const set of modalitySlotSets.values()) set.delete(jobId);
        }
        return existed;
      },
      enqueue: async () => {},
    };

    const mockClient = {
      async query(sql: string, params: unknown[] = []) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        if (sql.includes("UPDATE tv_jobs SET status='submitting'")) {
          const jid = String(params[1]);
          const j = jobState.get(jid);
          if (!j || j.status !== 'queued') return { rows: [], rowCount: 0 };
          j.status = 'submitting';
          return { rows: [{ job_id: jid }], rowCount: 1 };
        }
        if (sql.includes("UPDATE tv_video_orders SET status='submitting'")) {
          const ik = String(params[0]);
          const entry = [...orderState.entries()].find(([id]) => `ik-${id}` === ik)?.[1];
          if (!entry || entry.status !== 'queued') return { rows: [], rowCount: 0 };
          entry.status = 'submitting';
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes("SET status=CASE WHEN status='cancelling'")) {
          const jid = String(params[1]);
          const j = jobState.get(jid)!;
          j.status = 'queued';
          return { rows: [{ status: 'queued' }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_video_orders SET status=$2,inspect_at=')) {
          const ik = String(params[0]);
          const entry = [...orderState.entries()].find(([id]) => `ik-${id}` === ik)?.[1];
          if (entry) entry.status = String(params[1]);
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('SELECT status FROM tv_jobs WHERE workspace_id=$1 AND job_id=$2 FOR UPDATE')) {
          const j = jobState.get(String(params[1]))!;
          return { rows: [{ status: j.status }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_video_orders SET task_id=$2,inspect_at=')) {
          const ik = String(params[0]);
          const entry = [...orderState.entries()].find(([id]) => `ik-${id}` === ik)?.[1];
          if (entry) entry.taskId = String(params[1]);
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_video_orders SET status=$2, task_id=$3')) {
          const ik = String(params[0]);
          const entry = [...orderState.entries()].find(([id]) => `ik-${id}` === ik)?.[1];
          if (!entry) return { rows: [], rowCount: 0 };
          entry.status = String(params[1]);
          entry.taskId = (params[2] as string | null) ?? null;
          return { rows: [{ status: entry.status }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_jobs SET status=$3, error_code=$4, error_message=$5')) {
          const j = jobState.get(String(params[1]))!;
          j.status = String(params[2]);
          j.errorCode = (params[3] as string | null) ?? null;
          j.errorMessage = (params[4] as string | null) ?? null;
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_project_assets') || sql.includes('UPDATE tv_canvases')) return { rows: [], rowCount: 1 };
        if (sql.includes('SELECT r.project_id, r.canvas_id, j.node_id')) {
          const o = orderState.get(String(params[1]))!;
          return { rows: [{ project_id: 'p1', canvas_id: 'c1', node_id: o.nodeId }], rowCount: 1 };
        }
        if (sql.includes('FROM tv_jobs j JOIN tv_dag_runs r')) {
          return {
            rows: [...jobState.entries()].map(([id, j]) => ({
              id,
              runId: 'run-20',
              projectId: 'p1',
              canvasId: 'c1',
              nodeId: orderState.get(id)!.nodeId,
              status: j.status,
              errorCode: j.errorCode,
              errorMessage: j.errorMessage,
            })),
            rowCount: jobState.size,
          };
        }
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };

    const db = {
      async connect() { return mockClient; },
      async query(sql: string, params: unknown[] = []) {
        if (sql.includes('FROM tv_video_orders o JOIN tv_jobs j')) {
          const jid = String(params[1]);
          const j = jobState.get(jid);
          const o = orderState.get(jid);
          if (!j || !o || j.status !== 'queued' || o.status !== 'queued' || o.taskId !== null) {
            return { rows: [], rowCount: 0 };
          }
          return {
            rows: [{
              workspaceId: ws,
              job_id: jid,
              run_id: 'run-20',
              project_id: 'p1',
              canvas_id: 'c1',
              node_id: o.nodeId,
              order_seq: o.seq,
              idempotency_key: `ik-${jid}`,
              request_body_sha256: o.bodySha,
              task_id: null,
              status: 'queued',
              modality: o.modality,
              memberId: 'm-1',
              role: 'owner',
              wait: o.waitMs,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('UPDATE tv_video_orders o SET task_id=$2')) {
          const ik = String(params[0]);
          const entry = [...orderState.entries()].find(([id]) => `ik-${id}` === ik);
          if (entry) {
            entry[1].taskId = String(params[1]);
            entry[1].status = String(params[2]);
            jobState.get(entry[0])!.status = 'running';
          }
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('WITH due AS')) {
          const running = [...orderState.entries()].filter(([, o]) => o.taskId && o.status === 'queued' || (o.taskId && o.status === 'running'));
          return {
            rows: running.map(([jid, o]) => ({
              workspaceId: ws,
              job_id: jid,
              run_id: 'run-20',
              project_id: 'p1',
              canvas_id: 'c1',
              node_id: o.nodeId,
              order_seq: o.seq,
              idempotency_key: `ik-${jid}`,
              request_body_sha256: o.bodySha,
              task_id: o.taskId,
              status: o.status,
              modality: o.modality,
              memberId: 'm-1',
              role: 'owner',
            })),
            rowCount: running.length,
          };
        }
        if (sql.includes('SELECT auth_user_id,app_user_id FROM tv_auth_sessions')) {
          return { rows: [{ auth_user_id: 'auth-u1', app_user_id: 'u-1' }], rowCount: 1 };
        }
        return mockClient.query(sql, params);
      },
    } as unknown as Pool;

    // Fake AMR enforcing max_concurrent_tasks=1 for happywan video per workspace.
    const activeUpstreamVideos = new Set<string>();
    let videoSubmitCalls = 0;
    let video429Calls = 0;
    let nextTaskSeq = 1;
    const firstCompletion = fakeNowMs + 12 * 60_000;

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/internal/identity/')) {
        return Response.json({
          active: true,
          status: 'active',
          authUserId: 'auth-u1',
          appUserId: 'u-1',
          workspace: { workspaceId: ws, workspaceMemberId: 'm-1', role: 'owner', lifecycleState: 'active', effectiveWriteAccess: 'writable' },
        });
      }
      if (url.includes('/v1/media/images/generations')) {
        return Response.json({ data: [{ b64_json: Buffer.from('img').toString('base64') }] });
      }
      if (url.includes('/v1/media/videos/tasks') && init?.method === 'POST') {
        videoSubmitCalls += 1;
        if (activeUpstreamVideos.size >= 1) {
          video429Calls += 1;
          return new Response(
            JSON.stringify({
              error: 'video_concurrency_limit_exceeded',
              message: 'Service is busy. Try again later.',
            }),
            { status: 429, headers: { 'content-type': 'application/json' } },
          );
        }
        const taskId = `vwt_${nextTaskSeq++}`;
        activeUpstreamVideos.add(taskId);
        return Response.json({ task_id: taskId, status: 'queued' });
      }
      if (url.includes('/v1/media/videos/tasks/') && init?.method === 'GET') {
        const taskId = url.split('/').pop()!;
        if (fakeNowMs < firstCompletion) return Response.json({ task_id: taskId, status: 'running' });
        activeUpstreamVideos.delete(taskId);
        return Response.json({ task_id: taskId, status: 'succeeded' });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const api = createAmr(env, fakeFetch, monitor);
    const services: Services = {
      bus,
      media: {
        cancel: async () => 'cancelled' as const,
        save: async () => ({ sha: 'a'.repeat(64), size: 10 }),
        saveBytes: async () => ({ sha: 'b'.repeat(64), size: 3 }),
      },
      logMultimodalFailure: monitor.logMultimodalFailure,
    };

    // Wave 1: All 20 video jobs try to dispatch concurrently while AMR enforces max_concurrent_tasks=1.
    for (let i = 0; i < 20; i++) {
      await dispatch(db, api, services, { workspaceId: ws, jobId: `job-vid-${i}` });
    }
    assert.equal(activeUpstreamVideos.size, 1, 'exactly 1 video task should be active upstream');
    assert.equal(videoSubmitCalls, 2, 'only job-0 (accepted) and job-1 (probe 429) should hit AMR; jobs 2..19 must pace locally');
    assert.equal(video429Calls, 1, 'a 20-job burst must trigger at most 1 concurrency 429 instead of a ~118-request retry storm');
    assert.equal(paceState.get('video')?.cap, 1, 'workspace video concurrency cap must adapt to 1');

    // Parallel image job in the same workspace must NOT be blocked by the video concurrency cap.
    const imgDelay = await dispatch(db, api, services, { workspaceId: ws, jobId: 'job-img-parallel' });
    assert.equal(imgDelay, undefined);
    assert.equal(jobState.get('job-img-parallel')?.status, 'succeeded');

    // Even after the cooldown expires while job-0 is still running, jobs 1..19 must NOT hit AMR.
    for (fakeNowMs += 30_000; fakeNowMs < firstCompletion; fakeNowMs += 30_000) {
      await inspectDue(db, api, services, true);
      for (let i = 1; i < 20; i++) {
        const yieldDelay = await dispatch(db, api, services, { workspaceId: ws, jobId: `job-vid-${i}` });
        assert.ok(typeof yieldDelay === 'number' && yieldDelay >= 2500, `job-vid-${i} must yield while job-0 holds cap=1`);
      }
    }
    assert.equal(video429Calls, 1, 'no additional 429s while active video holds the learned cap');

    // Drain all 20 videos one by one via inspectDue -> finish (clears cooldown, keeps cap=1) -> next dispatch.
    for (let round = 0; round < 25; round++) {
      await inspectDue(db, api, services, true);
      for (let i = 0; i < 20; i++) {
        const jid = `job-vid-${i}`;
        if (jobState.get(jid)?.status === 'queued') {
          await dispatch(db, api, services, { workspaceId: ws, jobId: jid });
        }
      }
      if ([...jobState.values()].every(j => j.status === 'succeeded')) break;
    }

    for (let i = 0; i < 20; i++) {
      assert.equal(jobState.get(`job-vid-${i}`)?.status, 'succeeded', `job-vid-${i} must succeed cleanly`);
    }
    assert.equal(video429Calls, 1, 'entire 20-job burst must complete with only 1 total concurrency 429');
    assert.equal(videoSubmitCalls, 21, '20 accepted submissions + 1 initial cap-discovery 429');

    // Verify structured JSON log + Prometheus classification + zero secret/prompt leakage.
    const failureLogs = logs.filter(e => e.event === 'multimodal_upstream_failure');
    assert.equal(failureLogs.length, 1);
    assert.equal(failureLogs[0]?.level, 'warn');
    assert.equal(failureLogs[0]?.modality, 'video');
    assert.equal(failureLogs[0]?.failure_code, 'concurrency_limit_exceeded');
    assert.equal(failureLogs[0]?.upstream_error_code, 'video_concurrency_limit_exceeded');
    assert.equal(failureLogs[0]?.http_status, 429);
    assert.equal(failureLogs[0]?.job_id, 'job-vid-1');
    assert.equal(failureLogs[0]?.attempt, 1);
    assert.equal(failureLogs[0]?.action, 'requeue');
    assert.ok(typeof failureLogs[0]?.retry_delay_ms === 'number' && (failureLogs[0].retry_delay_ms as number) >= 8_000);
    const serialized = JSON.stringify(logs);
    assert.doesNotMatch(serialized, /TOP_SECRET_PROMPT/);
    assert.doesNotMatch(serialized, /sk-secret/);
    assert.doesNotMatch(serialized, /user@example\.com/);
    assert.doesNotMatch(serialized, /amr-internal-secret/);

    const prom = await monitor.renderMetrics();
    assert.match(
      prom,
      /opentv_multimodal_requests_total\{product="opentv",surface="cloud",caller_source="web",modality="video",outcome="error",failure_code="concurrency_limit_exceeded"\} 1\b/,
    );
    assert.doesNotMatch(prom, /failure_code="rate_limited"/);
    assert.match(
      prom,
      /opentv_multimodal_requests_total\{product="opentv",surface="cloud",caller_source="web",modality="video",outcome="ok",failure_code="none"\} 20\b/,
    );
  } finally {
    await monitor.close();
  }
});

it('bounds retries and logs attempts cleanly when video_concurrency_limit_exceeded persists (external occupancy) and respects Retry-After', async () => {
  // Verify calm jittered concurrency backoff schedule without Retry-After
  assert.equal(computeConcurrencyRetryDelayMs(1, () => 0), 8_000);
  assert.equal(computeConcurrencyRetryDelayMs(1, () => 0.5), 10_000);
  assert.equal(computeConcurrencyRetryDelayMs(2, () => 0), 16_000);
  assert.equal(computeConcurrencyRetryDelayMs(3, () => 0), 30_000);
  assert.equal(computeConcurrencyRetryDelayMs(4, () => 0), 45_000);
  assert.equal(computeConcurrencyRetryDelayMs(5, () => 0), 60_000);

  const logs: StructuredLogEntry[] = [];
  const env: NodeJS.ProcessEnv = {
    AMR_API_INTERNAL_URL: 'https://amr.internal.test',
    AMR_INTERNAL_TOKEN: 'tok',
    LENS_ENVIRONMENT: 'test',
    APP_SURFACE: 'cloud',
  };
  const monitor = metrics(env, {
    role: 'worker-gen',
    listen: false,
    collectDefaultMetrics: false,
    logSink: entry => logs.push(entry),
  });
  try {
    const step = {
      nodeId: 'vid-stuck',
      parents: [] as string[],
      modality: 'video' as const,
      body: JSON.stringify({ model: 'happywan', prompt: 'test', duration: 5 }),
    };
    const job = { status: 'queued', errorCode: null as string | null, errorMessage: null as string | null };
    const order = {
      workspaceId: 'ws-stuck',
      job_id: 'job-stuck',
      run_id: 'run-stuck',
      node_id: 'vid-stuck',
      order_seq: '1',
      idempotency_key: 'key-stuck',
      request_body_sha256: digest(step.body),
      task_id: null as string | null,
      status: 'queued',
      modality: 'video' as const,
      memberId: 'member-1',
      role: 'editor',
      wait: 0,
    };
    const redisCounts = new Map<string, number>();
    const paceCalls: Array<{ ws: string; modality: string; jobId: string; cooldownMs: number }> = [];
    const bus = {
      client: {
        incr: async (k: string) => {
          const next = (redisCounts.get(k) ?? 0) + 1;
          redisCounts.set(k, next);
          return next;
        },
        expire: async () => 1,
        del: async (k: string) => {
          redisCounts.delete(k);
          return 1;
        },
        publish: async () => 1,
      },
      load: async () => ({ sessionHash: 'sess-hash', steps: [step] }),
      reserve: async () => true,
      acquireSlot: async (): Promise<SlotAcquisitionResult> => ({ acquired: true }),
      paceConcurrencyLimit: async (ws: string, modality: string, jobId: string, cooldownMs: number) => {
        paceCalls.push({ ws, modality, jobId, cooldownMs });
        return { cap: 1, cooldownUntil: Date.now() + cooldownMs };
      },
      release: async () => 1,
      enqueue: async () => {},
    } as unknown as Services['bus'];
    const db = {
      query: async (sql: string, params: unknown[] = []) => {
        if (sql.includes('FROM tv_video_orders o JOIN tv_jobs j')) {
          return job.status === 'queued' && order.status === 'queued' ? { rows: [{ ...order }], rowCount: 1 } : { rows: [], rowCount: 0 };
        }
        if (sql.includes('SELECT auth_user_id,app_user_id')) {
          return { rows: [{ auth_user_id: 'auth-1', app_user_id: 'app-1' }], rowCount: 1 };
        }
        if (sql.includes("UPDATE tv_jobs SET status='submitting'")) {
          job.status = 'submitting';
          return { rows: [{ job_id: order.job_id }], rowCount: 1 };
        }
        if (sql.includes("UPDATE tv_video_orders SET status='submitting'")) {
          order.status = 'submitting';
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes("SET status=CASE WHEN status='cancelling'")) {
          job.status = 'queued';
          return { rows: [{ status: 'queued' }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_video_orders SET status=$2,inspect_at=')) {
          order.status = String(params[1]);
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('SELECT status FROM tv_jobs WHERE workspace_id=$1 AND job_id=$2 FOR UPDATE')) {
          return { rows: [{ status: job.status }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_video_orders SET status=$2, task_id=$3')) {
          order.status = String(params[1]);
          return { rows: [{ status: order.status }], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_jobs SET status=$3, error_code=$4, error_message=$5')) {
          job.status = String(params[2]);
          job.errorCode = params[3] as string | null;
          job.errorMessage = params[4] as string | null;
          return { rows: [], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      connect: async () => ({ query: (sql: string, params?: unknown[]) => db.query(sql, params), release: () => {} }),
    } as unknown as Pool;
    const api = createAmr(env, async (input) => {
      if (String(input).includes('/internal/identity/')) {
        return Response.json({
          active: true, status: 'active', authUserId: 'auth-1', appUserId: 'app-1',
          workspace: { workspaceId: 'ws-stuck', workspaceMemberId: 'member-1', role: 'editor', lifecycleState: 'active', effectiveWriteAccess: 'writable' },
        });
      }
      return new Response(
        JSON.stringify({ error: 'video_concurrency_limit_exceeded', message: 'Service is busy. Try again later.' }),
        { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '12' } },
      );
    }, monitor);
    const services: Services = {
      bus,
      media: { cancel: async () => 'cancelled' as const, save: async () => ({ sha: 'a'.repeat(64), size: 1 }) },
      logMultimodalFailure: monitor.logMultimodalFailure,
    };

    for (let attempt = 1; attempt <= 5; attempt++) {
      const delay = await dispatch(db, api, services, { workspaceId: 'ws-stuck', jobId: 'job-stuck' });
      assert.equal(delay, 12_000, `attempt ${attempt} must respect Retry-After=12`);
      assert.equal(job.status, 'queued');
    }
    assert.equal(paceCalls.length, 5);
    assert.equal(paceCalls[0]?.cooldownMs, 12_000);

    const terminal = await dispatch(db, api, services, { workspaceId: 'ws-stuck', jobId: 'job-stuck' });
    assert.equal(terminal, undefined, 'attempt 6 must fail cleanly when stuck');
    assert.equal(job.status, 'failed');
    assert.equal(job.errorCode, 'video_concurrency_limit_exceeded');

    const mmLogs = logs.filter(e => e.event === 'multimodal_upstream_failure' && e.job_id === 'job-stuck');
    assert.equal(mmLogs.length, 6, 'must emit exactly 1 structured log per attempt (no duplicates)');
    assert.deepEqual(mmLogs.map(e => e.attempt), [1, 2, 3, 4, 5, 6]);
    assert.deepEqual(mmLogs.map(e => e.action), ['requeue', 'requeue', 'requeue', 'requeue', 'requeue', 'fail']);
    assert.ok(mmLogs.every(e => e.failure_code === 'concurrency_limit_exceeded' && e.upstream_error_code === 'video_concurrency_limit_exceeded' && e.http_status === 429));
  } finally {
    await monitor.close();
  }
});

it('emits structured multimodal_upstream_failure logs during inspectDue poll failures without leaking secrets', async () => {
  const logs: StructuredLogEntry[] = [];
  const env: NodeJS.ProcessEnv = {
    AMR_API_INTERNAL_URL: 'https://amr.internal.test',
    AMR_INTERNAL_TOKEN: 'secret-token-poll-1234',
    LENS_ENVIRONMENT: 'test',
    APP_SURFACE: 'cloud',
  };
  const monitor = metrics(env, {
    role: 'worker-gen',
    listen: false,
    collectDefaultMetrics: false,
    logSink: entry => logs.push(entry),
  });
  try {
    const db = {
      async connect() {
        return { query: (sql: string) => db.query(sql), release: () => {} };
      },
      async query(sql: string) {
        if (sql.includes('WITH due AS')) {
          return {
            rows: [{
              workspaceId: 'ws-poll',
              job_id: 'job-poll-1',
              run_id: 'run-poll-1',
              node_id: 'vid-1',
              order_seq: '2',
              idempotency_key: 'ik-poll-1',
              request_body_sha256: 'a'.repeat(64),
              task_id: 'vwt_poll_1',
              status: 'running',
              modality: 'video',
              memberId: 'm-1',
              role: 'owner',
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 1 };
      },
    } as unknown as Pool;
    const bus = {
      load: async () => null,
      reserve: async () => true,
      release: async () => 1,
      client: { publish: async () => 1 },
    } as unknown as Transport;
    const api = createAmr(
      env,
      async () => new Response(
        JSON.stringify({ error: { code: 'upstream_gateway_error', message: 'internal bearer sk-secret-99999999' } }),
        { status: 503, headers: { 'content-type': 'application/json' } },
      ),
      monitor,
    );
    await inspectDue(db, api, {
      bus,
      media: { cancel: async () => 'cancelled' as const, save: async () => ({ sha: 'a'.repeat(64), size: 1 }) },
      logMultimodalFailure: monitor.logMultimodalFailure,
    }, true);

    const pollLogs = logs.filter(e => e.event === 'multimodal_upstream_failure' && e.phase === 'poll');
    assert.equal(pollLogs.length, 1);
    assert.equal(pollLogs[0]?.level, 'error');
    assert.equal(pollLogs[0]?.modality, 'video');
    assert.equal(pollLogs[0]?.failure_code, 'upstream_error');
    assert.equal(pollLogs[0]?.upstream_error_code, 'upstream_gateway_error');
    assert.equal(pollLogs[0]?.http_status, 503);
    assert.equal(pollLogs[0]?.job_id, 'job-poll-1');
    assert.equal(pollLogs[0]?.attempt, undefined, 'poll HTTP failures must not conflate canvas order_seq with retry attempt');
    assert.doesNotMatch(JSON.stringify(pollLogs), /sk-secret/);

    for (const [code, response] of [
      ['request_state_unknown', Response.json({ error: { code: 'request_state_unknown' } }, { status: 409 })],
      ['server_busy', Response.json({ status: 'failed', task_id: 'vwt_poll_1', error: 'server_busy' })],
    ] as const) {
      await inspectDue(db, createAmr(env, async () => response, monitor), {
        bus,
        media: { cancel: async () => 'cancelled' as const, save: async () => ({ sha: 'a'.repeat(64), size: 1 }) },
        logMultimodalFailure: monitor.logMultimodalFailure,
      }, true);
      const failure = logs.find(e => e.phase === 'poll' && e.upstream_error_code === code);
      assert.equal(failure?.failure_code, code);
      assert.equal(failure.http_status, response.status);
    }

    // Inline HTTP 200 status="failed" concurrency-limit payload must also invoke paceConcurrencyLimit.
    const paceCalls: Array<{ ws: string; modality: string; jobId: string; cooldownMs: number }> = [];
    const inlineDb = {
      async connect() {
        return { query: (sql: string) => inlineDb.query(sql), release: () => {} };
      },
      async query(sql: string) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
        if (sql.includes('WITH due AS')) {
          return {
            rows: [{
              workspaceId: 'ws-inline',
              job_id: 'job-inline-1',
              run_id: 'run-inline-1',
              node_id: 'vid-1',
              order_seq: '17',
              idempotency_key: 'ik-inline-1',
              request_body_sha256: 'a'.repeat(64),
              task_id: null,
              status: 'submitting',
              modality: 'video',
              memberId: 'm-1',
              role: 'owner',
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('SELECT status FROM tv_jobs')) return { rows: [{ status: 'submitting' }], rowCount: 1 };
        if (sql.includes('SELECT count(*)::int AS attempts')) return { rows: [{ attempts: 1 }], rowCount: 1 };
        if (sql.includes("SET status='failed'")) {
          return {
            rows: [{
              project_id: 'p1', canvas_id: 'c1', node_id: 'vid-1',
              request_body_sha256: 'a'.repeat(64), quote_id: null, execution_id: null, batch_id: null, modality: 'video',
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('COALESCE(max(order_seq)')) return { rows: [{ seq: '17' }], rowCount: 1 };
        return { rows: [], rowCount: 1 };
      },
    } as unknown as Pool;
    const inlineBus = {
      load: async () => null,
      reserve: async () => true,
      release: async () => 1,
      enqueue: async () => {},
      paceConcurrencyLimit: async (ws: string, modality: string, jobId: string, cooldownMs: number) => {
        paceCalls.push({ ws, modality, jobId, cooldownMs });
        return { cap: 1, cooldownUntil: Date.now() + cooldownMs };
      },
      client: { publish: async () => 1 },
    } as unknown as Transport;
    const inlineApi = createAmr(
      env,
      async () => Response.json({ status: 'failed', error: { code: 'video_concurrency_limit_exceeded' } }),
      monitor,
    );
    await inspectDue(inlineDb, inlineApi, {
      bus: inlineBus,
      media: { cancel: async () => 'cancelled' as const, save: async () => ({ sha: 'a'.repeat(64), size: 1 }) },
      logMultimodalFailure: monitor.logMultimodalFailure,
    }, false);
    assert.equal(paceCalls.length, 1);
    assert.equal(paceCalls[0]?.ws, 'ws-inline');
    assert.equal(paceCalls[0]?.modality, 'video');
    assert.ok((paceCalls[0]?.cooldownMs ?? 0) >= 8_000);
    const inlineLog = logs.find(e => e.event === 'multimodal_upstream_failure' && e.job_id === 'job-inline-1');
    assert.equal(inlineLog?.failure_code, 'concurrency_limit_exceeded');
    assert.equal(inlineLog?.attempt, 1, 'per-job attempt count must be 1 rather than canvas order_seq 17');
    assert.equal(inlineLog?.action, 'requeue');
  } finally {
    await monitor.close();
  }
});
