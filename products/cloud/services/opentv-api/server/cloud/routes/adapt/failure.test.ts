import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { Pool } from 'pg';
import { createBlankStory } from '../../../../../../packages/opentv-shared/interactive-templates.ts';
import { fingerprint } from '../../pilot/quotes.ts';
import { jobs as interactiveJobs } from '../interactive/jobs.ts';
import { publishJobSnapshots, type Transport } from '../../workers/gen/queue.ts';
import { processMedia } from '../../workers/media/jobs.ts';
import { mediaConfig } from '../../workers/media/runtime.ts';
import { generation } from '../generation/index.ts';
import { router } from '../projects/common.ts';
import { execute, type Ticket } from './jobs.ts';
import { services } from './worker.ts';

const actor = { appUserId: 'user', memberId: 'member', workspaceId: 'ws', writable: true, role: 'owner' };
const ticket: Ticket = { kind: 'adapt_draft_script', jobId: 'job', analysisId: 'source', runId: 'run',
  workspaceId: actor.workspaceId, sessionHash: 'test', input: {} };

function fixture(status = 524) {
  const history: string[] = [];
  const cache = new Map<string, string>();
  const job = { id: 'job', projectId: 'adapt-studio', nodeId: ticket.kind, status: 'failed', errorMessage: null };
  const query = async (sql: string, params: string[]) => {
    if (sql.includes('FROM tv_adapt_sources')) return { rows: [{ source_id: 'source', run_id: 'run' }] };
    if (sql.includes('j.job_id AS id')) return { rows: params[1] === job.id ? [job] : [] };
    if (sql.includes('UPDATE tv_jobs SET status=CASE')) {
      history.push('failed');
      return { rows: [{ status: 'failed' }] };
    }
    return { rows: [{ amr_workspace_member_id: actor.memberId, amr_workspace_role: actor.role }], rowCount: 1 };
  };
  const db = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
  const api = services(db, { AMR_API_INTERNAL_URL: 'https://mock.invalid', AMR_INTERNAL_TOKEN: 'test' },
    async () => ({}), async url => String(url).endsWith('/models') ? Response.json({ models: [
      { model: 'wan-2.7', kind: 'video', capabilities: { durations: { values: [5] }, ratios: { values: ['9:16'] },
        resolutions: { values: ['720p'] } } },
    ] }) : new Response('private upstream text', { status }));
  api.authorize = async () => actor;
  api.recordFailure = async (key, code) => { history.push(code); cache.set(key, code); };
  const app = router();
  app.use('*', async (c, next) => {
    c.set('actor', { ...actor, workspaceId: c.req.header('workspace') ?? actor.workspaceId });
    await next();
  });
  const client = { get: async (key: string) => cache.get(key) };
  app.route('/generation', generation(db, { client } as unknown as Transport));
  const poll = async (workspace = 'ws') => (await app.request('/generation/jobs/job', { headers: { workspace } })).json();
  return { db, api, job, poll, history, cache, client };
}

it('exposes a writer 524 as a scoped timeout only after a failed Adapt job is found', async () => {
  const { db, api, job, poll, history, cache, client } = fixture();
  await assert.rejects(execute(db, ticket, api), { message: 'MODEL_TIMEOUT' });
  assert.deepEqual(history, ['MODEL_TIMEOUT', 'failed']);
  assert.deepEqual(await poll(), { ...job, errorCode: 'MODEL_TIMEOUT' });
  assert.deepEqual(await poll('other'), { ...job, errorCode: 'GENERATION_FAILED' });
  for (const status of ['running', 'cancelled', 'succeeded']) {
    job.status = status;
    assert.deepEqual(await poll(), job);
  }
  job.status = 'failed';
  job.projectId = 'other';
  assert.deepEqual(await poll(), { ...job, errorCode: 'GENERATION_FAILED' });
  job.projectId = 'adapt-studio';
  cache.set([...cache.keys()][0], 'MODEL_TIMEOUT: private upstream text');
  assert.deepEqual(await poll(), { ...job, errorCode: 'GENERATION_FAILED' });
  client.get = async () => { throw new Error('Redis unavailable'); };
  assert.deepEqual(await poll(), { ...job, errorCode: 'GENERATION_FAILED' });
});

it('preserves only safe download errors through the media queue message boundary', async () => {
  const videoUrl = 'https://media.invalid/video.mp4?token=private';
  for (const [code, expected] of [['VIDEO_RESTRICTED', 'VIDEO_RESTRICTED'], ['DOWNLOAD_TIMEOUT', 'DOWNLOAD_TIMEOUT'],
    ['ETIMEDOUT', 'DOWNLOAD_TIMEOUT'], ['unknown', 'DOWNLOAD_FAILED'], ['ECONNRESET', 'VIDEO_NETWORK_ERROR'],
    ['VIDEO_FORMAT_UNAVAILABLE', 'VIDEO_FORMAT_UNAVAILABLE']]) {
    const { db, api, job, poll } = fixture();
    job.nodeId = 'adapt_analyze';
    api.media = async () => {
      const fetchFile = async () => { throw Object.assign(new Error(videoUrl), { code }); };
      const work = processMedia(db, {} as Parameters<typeof processMedia>[1], mediaConfig({}),
        { kind: 'adapt_analyze', workspaceId: 'ws', sourceId: 'source', videoUrl }, false, fetchFile);
      const error = await work.catch((e: Error) => e);
      assert.ok(error instanceof Error);
      throw new Error(error.message);
    };
    await assert.rejects(execute(db, { ...ticket, kind: 'adapt_analyze', ref: { videoUrl, sha: undefined } }, api), { message: expected });
    assert.deepEqual(await poll(), { ...job, errorCode: expected });
  }
});

it('commits failure when Redis is down or stalled and never records arbitrary exception messages', async () => {
  for (const record of [async () => { throw new Error('Redis unavailable'); }, () => new Promise(() => {})]) {
    const { db, api, history } = fixture();
    api.recordFailure = record;
    await assert.rejects(execute(db, ticket, api), { message: 'MODEL_TIMEOUT' });
    assert.deepEqual(history, ['failed']);
  }
  const { db, api, history } = fixture();
  api.generate = async () => { throw new Error('private upstream text'); };
  await assert.rejects(execute(db, ticket, api));
  assert.deepEqual(history, ['failed']);
});

it('reports a provider payment refusal separately from a failed download', async () => {
  const { db, api, job, poll } = fixture(402);
  await assert.rejects(execute(db, ticket, api), { message: 'INSUFFICIENT_BALANCE' });
  assert.deepEqual(await poll(), { ...job, errorCode: 'INSUFFICIENT_BALANCE' });
  assert.deepEqual(await poll('other'), { ...job, errorCode: 'GENERATION_FAILED' });
});

it('preserves processing and storage failures without disclosing URLs or queue error details', async t => {
  const logs: unknown[][] = [];
  t.mock.method(console, 'error', (...args: unknown[]) => { logs.push(args); });
  const videoUrl = 'https://media.invalid/file.mp4?token=private';
  const sourceId = 'media-12345678-1234-4123-8123-123456789012';
  for (const [stage, code] of [['read', 'MEDIA_STORAGE_FAILED'], ['probe', 'MEDIA_PROCESSING_FAILED']]) {
    const { db, api, job, poll } = fixture();
    job.nodeId = 'adapt_analyze';
    const sha = '0'.repeat(64);
    const ref = stage === 'read' ? { sha, videoUrl: undefined } : { videoUrl, sha: undefined };
    const store = { get: async () => { throw new Error(videoUrl); } } as unknown as Parameters<typeof processMedia>[1];
    api.media = async () => {
      await processMedia(db, store, mediaConfig({ FFPROBE_PATH: '/missing-probe-for-test' }), {
        kind: 'adapt_analyze', workspaceId: 'ws', sourceId, videoUrl: ref.videoUrl, blobSha256: ref.sha,
      }, false, async () => 'source.mp4');
      throw new Error('Expected media failure');
    };
    await assert.rejects(execute(db, { ...ticket, kind: 'adapt_analyze', ref }, api), { message: code });
    assert.deepEqual(await poll(), { ...job, errorCode: code });
    assert.deepEqual(logs.find(args => args[0] === '[opentv-adapt-media-failed]' &&
      (args[1] as { stage: string }).stage === stage)?.[1], { jobId: sourceId.slice(6), stage, code });
  }
  for (const upstreamStatus of [412, 'token=private', 700]) {
    const { db } = fixture();
    const fetchFile = async () => { throw Object.assign(new Error(videoUrl), { code: 'VIDEO_RESTRICTED', upstreamStatus }); };
    await assert.rejects(processMedia(db, {} as Parameters<typeof processMedia>[1], mediaConfig({}),
      { kind: 'adapt_analyze', workspaceId: 'ws', sourceId, videoUrl }, false, fetchFile), {
      message: upstreamStatus === 412 ? 'VIDEO_RESTRICTED|download/unknown HTTP 412' : 'VIDEO_RESTRICTED',
    });
    assert.deepEqual(logs.at(-1), ['[opentv-adapt-media-failed]', {
      jobId: sourceId.slice(6), stage: 'download', code: 'VIDEO_RESTRICTED',
      ...(upstreamStatus === 412 ? { upstreamStatus, detail: 'download/unknown HTTP 412' } : {}),
    }]);
  }
  assert.doesNotMatch(JSON.stringify(logs), /token|private|missing-probe-for-test|media\.invalid/);
});

it('reports an incomplete source timeline separately from failed media preparation', async () => {
  const { db, api, job, poll } = fixture();
  job.nodeId = 'adapt_analyze';
  api.generate = async () => { throw new Error('INCOMPLETE_TIMELINE'); };
  await assert.rejects(execute(db, { ...ticket, kind: 'adapt_analyze' }, api), { message: 'INCOMPLETE_TIMELINE' });
  assert.deepEqual(await poll(), { ...job, errorCode: 'INCOMPLETE_TIMELINE' });
});

it('OPEND-8515: persists a safe media preparation error when the worker fails without identifying a stage', async () => {
  const { db, api, job, poll, client } = fixture();
  job.nodeId = 'adapt_analyze';
  const origConnect = db.connect.bind(db);
  (db as unknown as { connect: () => Promise<{ query: (sql: string, params?: unknown[]) => Promise<unknown>; release(): void }> }).connect = async () => {
    const cx = await origConnect();
    const origCxQuery = cx.query.bind(cx);
    return {
      query: async (sql: string, params?: unknown[]) => {
        if (sql.includes('UPDATE tv_jobs SET status=CASE') && typeof params?.[2] === 'string') {
          (job as Record<string, unknown>).errorCode = params[2];
        }
        return origCxQuery(sql as never, params as never);
      },
      release: () => cx.release(),
    };
  };
  api.media = async () => {
    throw new Error('unexpected queue crash');
  };
  await assert.rejects(
    execute(db, { ...ticket, kind: 'adapt_analyze', ref: { videoUrl: 'https://x.com/OpenAI/status/123', sha: undefined } }, api),
    { message: 'MEDIA_PREPARATION_FAILED' },
  );
  // The persistent code survives a Redis outage.
  client.get = async () => { throw new Error('Redis unavailable'); };
  assert.deepEqual(await poll(), { ...job, errorCode: 'MEDIA_PREPARATION_FAILED' });

  // Safe internal adapt model rejections & malformed JSON/suggestions map cleanly to ADAPT_ANALYSIS_FAILED while private errors stay hidden.
  const f2 = fixture(500);
  f2.job.nodeId = 'adapt_analyze';
  await assert.rejects(execute(f2.db, { ...ticket, kind: 'adapt_analyze' }, f2.api), { message: 'Adapt generation rejected' });
  assert.deepEqual(await f2.poll(), { ...f2.job, errorCode: 'ADAPT_ANALYSIS_FAILED' });

  const f3 = fixture(200);
  f3.job.nodeId = 'adapt_analyze';
  f3.api.generate = async () => ({ logline: 'no suggestions array' });
  await assert.rejects(execute(f3.db, { ...ticket, kind: 'adapt_analyze' }, f3.api), { message: 'Invalid suggestions' });
  assert.deepEqual(await f3.poll(), { ...f3.job, errorCode: 'ADAPT_ANALYSIS_FAILED' });
});

it('returns a safe failure code on detail, list and progress for all generation and Adapt jobs', async () => {
  for (const nodeId of ['image', 'video', 'audio', 'adapt_analyze', 'adapt_draft_script',
    'adapt_regenerate_suggestions', 'adapt_replan', 'adapt_revise_shot', 'adapt_cast_generate']) {
    const adapt = nodeId.startsWith('adapt_');
    const projectId = adapt ? 'adapt-studio' : 'project';
    for (const code of [null, adapt ? 'MODEL_TIMEOUT' : 'UPSTREAM_HTTP_429']) {
      const row = { id: 'job', projectId, nodeId, status: 'failed', errorCode: code, errorMessage: 'private upstream record #123' };
      const db = { query: async () => ({ rows: [row] }) } as unknown as Pool;
      const messages: string[] = [];
      const client = {
        get: async () => undefined,
        publish: async (_channel: string, message: string) => { messages.push(message); return 1; },
      } as unknown as Transport['client'];
      const app = router();
      app.use('*', async (c, next) => { c.set('actor', actor); await next(); });
      app.route('/generation', generation(db, { client } as Transport));
      const list = await (await app.request('/generation/jobs')).json() as unknown[];
      const detail = await (await app.request('/generation/jobs/job')).json();
      await publishJobSnapshots(db, client, 'ws', ['job']);
      const expected = { ...row, errorCode: code ?? 'GENERATION_FAILED', errorMessage: null };
      assert.deepEqual(detail, expected);
      assert.deepEqual(list, [expected]);
      assert.deepEqual(JSON.parse(messages[0]).payload.job, expected);
    }
  }
});

it('signals a committed Adapt failure even without a safe hint and survives a notification outage', async () => {
  const { db, api, history } = fixture();
  api.generate = async () => { throw new Error('private diagnostic'); };
  Object.assign(api, { publishFailure: async (job: Ticket) => {
    history.push('publish:' + job.jobId);
    throw new Error('offline');
  } });
  await assert.rejects(execute(db, ticket, api), { message: 'private diagnostic' });
  assert.deepEqual(history, ['failed', 'publish:job']);
});

it('handles a hint store rejection after the deadline without an unhandled rejection', async () => {
  const { tryHint } = await import('../../adapt-errors.ts');
  const delayed = Promise.withResolvers<string>();
  assert.equal(await tryHint(() => delayed.promise), undefined);
  delayed.reject(new Error('late publish failure'));
  await new Promise(resolve => setImmediate(resolve));
});

for (const path of ['jobs/job/cancel', 'projects/p/canvases/c/run']) {
  it('redacts stored diagnostics on terminal replay via ' + path, async () => {
    const graph = JSON.stringify({ nodes: [{ id: 'image', type: 'image', data: { model: 'image-model' } }], edges: [] });
    const binding = { canvasId: 'c', expectedRevision: '1', batchId: 'batch' };
    const runId = fingerprint('p', binding, graph);
    const job = { id: 'job', runId, projectId: 'p', canvasId: 'c', nodeId: 'image',
      status: 'failed', errorCode: 'MODEL_TIMEOUT', errorMessage: 'provider record #123' };
    const query = async (sql: string) => {
      if (sql.includes('FROM tv_canvases')) return { rows: [{ graph, revision: binding.expectedRevision }], rowCount: 1 };
      if (sql.includes('FROM tv_quote_confirmations')) return { rows: [{
        batch_id: binding.batchId, input_fingerprint: runId, execution_id: runId, node_id: null,
      }], rowCount: 1 };
      return { rows: [sql.includes('j.job_id AS id') ? job : { project_id: 'p', owner_member_id: actor.memberId }], rowCount: 1 };
    };
    const db = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
    const bus = { load: async () => ({ steps: [] }), client: { publish: async () => 1 } } as unknown as Transport;
    const app = router();
    app.use('*', async (c, next) => { c.set('actor', actor); c.set('sessionSecret', 'test'); await next(); });
    app.route('/generation', generation(db, bus));
    const res = await app.request('/generation/' + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ quoteId: 'q' }),
    });
    assert.equal(res.status, path.endsWith('/run') ? 202 : 200);
    const result = await res.json() as { jobs?: unknown[] };
    assert.deepEqual(result.jobs?.[0] ?? result, { ...job, errorMessage: null });
  });
}

it('redacts the same failed job on generation and interactive replays and progress without new orders', async () => {
  const graph = JSON.stringify({ nodes: [{ id: 'a', type: 'video', data: { model: 'happywan', prompt: 'clip' } }], edges: [] });
  const binding = { canvasId: 'c', expectedRevision: '1', batchId: 'batch', nodeId: 'a' };
  const runId = fingerprint('p', binding, graph);
  const canvas = { graph, revision: binding.expectedRevision };
  const quote = { batch_id: binding.batchId, input_fingerprint: runId, execution_id: runId, node_id: 'a' };
  const job = { id: 'job', runId, projectId: 'p', canvasId: 'c', nodeId: 'a',
    status: 'failed', errorCode: 'MODEL_TIMEOUT', errorMessage: 'local diagnostic' };
  const story = createBlankStory({ projectId: 'p', storyId: 'story' });
  Object.assign(story.nodes[0].media, { sourceCanvasId: 'c', sourceCanvasNodeId: 'a' });
  const orders = [{ job_id: job.id, node_id: job.nodeId, modality: 'video' }];
  const query = async (sql: string) => {
    if (sql.includes('INSERT INTO tv_video_orders')) assert.fail('Replay must reuse the existing order');
    if (sql.includes('FROM tv_video_orders')) return { rows: orders, rowCount: orders.length };
    if (sql.includes('FROM tv_interactive_stories')) return { rows: [{ project_id: 'p', story_id: 'story', draft: story }] };
    if (sql.includes('FROM tv_quote_confirmations')) return { rows: [{ ...quote, ...canvas }], rowCount: 1 };
    if (sql.includes('FROM tv_canvases')) return { rows: [canvas], rowCount: 1 };
    if (sql.includes('SELECT job_id, node_id, status FROM tv_jobs')) {
      return { rows: [{ job_id: job.id, node_id: job.nodeId, status: job.status }] };
    }
    if (sql.includes('j.job_id AS id')) return { rows: [job], rowCount: 1 };
    return { rows: [{ project_id: 'p', owner_member_id: actor.memberId }], rowCount: 1 };
  };
  const db = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
  const events: unknown[] = [];
  const bus = {
    load: async () => ({ steps: [] }),
    client: { publish: async (_channel: string, message: string) => {
      const event = JSON.parse(message);
      if (event.type === 'job:progress') events.push(event.payload.job);
      return 1;
    } },
  } as unknown as Transport;
  const app = router();
  app.use('*', async (c, next) => { c.set('actor', actor); c.set('sessionSecret', 'test'); await next(); });
  app.route('/generation', generation(db, bus));
  interactiveJobs(app, db, bus);
  const expected = { ...job, errorMessage: null };
  await publishJobSnapshots(db, bus.client, 'ws', [job.id]);
  assert.deepEqual(events, [expected]);
  for (const [path, input] of [
    ['/generation/projects/p/canvases/c/nodes/a/run', {}],
    ['/story/generate-node', { target: 'video', nodeId: story.nodes[0].id }],
  ] as const) {
    const response = await app.request(path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ quoteId: 'q', ...input }),
    });
    assert.equal(response.status, 202);
    assert.deepEqual((await response.json() as { jobs: unknown[] }).jobs, [expected]);
  }
  assert.equal(orders.length, 1);
  assert.equal(job.errorMessage, 'local diagnostic');
});

it('keeps only validated download diagnostics through BullMQ, durable failure and polling', async t => {
  t.mock.method(console, 'error', () => {});
  for (const [reason, code, detail] of [
    ['VIDEO_RESTRICTED|download/api HTTP 412 BILI -352', 'VIDEO_RESTRICTED', 'download/api HTTP 412 BILI -352'],
    ['VIDEO_RATE_LIMITED|download/page HTTP 429', 'VIDEO_RATE_LIMITED', 'download/page HTTP 429'],
    ['VIDEO_NETWORK_ERROR|download/stream HTTP 503', 'VIDEO_NETWORK_ERROR', 'download/stream HTTP 503'],
    ['VIDEO_LOGIN_REQUIRED|download/resolver', 'VIDEO_LOGIN_REQUIRED', 'download/resolver'],
    ['VIDEO_RANGE_TOO_LONG', 'VIDEO_RANGE_TOO_LONG', null],
    ['VIDEO_RESTRICTED|download/api HTTP 412|private', 'MEDIA_PREPARATION_FAILED', null],
    ['VIDEO_RESTRICTED|download/page BILI -999', 'MEDIA_PREPARATION_FAILED', null],
    ['VIDEO_RESTRICTED|download/api HTTP 412\nsecret', 'MEDIA_PREPARATION_FAILED', null],
    ['VIDEO_RESTRICTED|https://private.invalid', 'MEDIA_PREPARATION_FAILED', null],
  ] as const) {
    const { db, api, job, client, poll } = fixture();
    job.nodeId = 'adapt_analyze';
    const connect = db.connect.bind(db);
    Object.assign(db, { connect: async () => {
      const tx = await connect();
      const query = tx.query.bind(tx);
      return { release() {}, query(sql: string, params?: unknown[]) {
        if (sql.includes('UPDATE tv_jobs SET status=CASE')) {
          assert.match(sql, /error_message=.*\$4/);
          Object.assign(job, { errorCode: params?.[2], errorMessage: params?.[3] });
        }
        return query(sql, params);
      } };
    } });
    api.media = async () => { throw new Error(reason); };
    api.generate = async () => assert.fail('A download failure cannot invoke a model');
    await assert.rejects(execute(db, { ...ticket, kind: 'adapt_analyze',
      ref: { videoUrl: 'https://www.bilibili.com/video/fixture', sha: undefined } }, api), { message: code });
    client.get = async () => { throw new Error('Redis offline'); };
    assert.deepEqual(await poll(), { ...job, errorCode: code, errorMessage: detail });
  }
});

it('keeps a truncated draft distinct from source analysis failure without exposing partial output', async () => {
  const f = fixture(500);
  f.api.generate = async () => { throw new Error('Adapt output truncated'); };
  await assert.rejects(execute(f.db, ticket, f.api), { message: 'Adapt output truncated' });
  assert.deepEqual(await f.poll(), { ...f.job, errorCode: 'ADAPT_OUTPUT_TRUNCATED' });
});

it('publishes committed media outcomes with the original run time on retry, failure and success', async () => {
  for (const status of ['queued', 'failed', 'succeeded']) {
    const job = {
      id: 'stitch', runId: 'run', runCreatedAt: new Date(0), projectId: 'p', canvasId: 'c', nodeId: 'n',
      status, errorCode: status === 'failed' ? 'MEDIA_STITCH_FAILED' : null,
      errorMessage: status === 'succeeded' ? null : 'private media diagnostic #123',
    };
    const db = { async query(sql: string, params: unknown[]) {
      assert.match(sql, /r.created_at AS "runCreatedAt"/);
      assert.deepEqual(params, ['workspace', ['stitch']]);
      return { rows: [job] };
    } } as unknown as Pool;
    const events: string[] = [];
    const bus = { async publish(_channel: string, message: string) {
      events.push(message);
      return 1;
    } } as unknown as Transport['client'];
    await publishJobSnapshots(db, bus, 'workspace', ['stitch']);
    assert.equal(events.length, 1);
    assert.deepEqual(JSON.parse(events[0]).payload.job, { ...job, errorMessage: null, runCreatedAt: new Date(0).toISOString() });
  }
});
