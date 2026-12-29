import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import dns from 'node:dns/promises';
import { readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { it } from 'node:test';
import { Pool } from 'pg';
import { INTERNAL_SERVICE_TOKEN_HEADER, type TvCanvasGraphDocument } from '../../../../../../packages/opentv-contracts/index.ts';
import type { Storage } from '../../storage/index.ts';
import { internalSuperAgentRoutes } from '../internal.ts';
import { MAX_INTERNAL_ASSET_INGEST_BYTES } from '../projects/bind-asset.ts';
import { router } from '../projects/common.ts';
import { stores } from '../assets/media.ts';
import { generation } from '../generation/index.ts';
import { ADAPT_WORKER_INTERRUPTED } from '../../adapt-errors.ts';
import { CloudShutdownRegistry, createCloudShutdown } from '../../shutdown.ts';
import { recoverJob, sweepStaleJobs } from './stale.ts';
import { adaptProcessor, services } from './worker.ts';
import { adapt } from './index.ts';
import { execute, failed, type Ticket } from './jobs.ts';

const headers = {
  [INTERNAL_SERVICE_TOKEN_HEADER]: 'service', 'content-type': 'application/json',
  'x-od-auth-user-id': 'auth-alice', 'x-od-app-user-id': 'app-alice', 'x-od-pilot-turn-id': 'og-turn:chat-id:turn-alice',
  'x-od-workspace-id': 'ws', 'x-od-workspace-type': 'team', 'x-od-member-id': 'alice',
  'x-od-member-role': 'member', 'x-od-writable': '1',
};

function setup(platform = false) {
  const actor = { workspaceId: 'ws', workspaceType: 'team' as const, memberId: 'alice',
    appUserId: 'app-alice', role: 'member', writable: true };
  const tickets: Ticket[] = [];
  const graphs: TvCanvasGraphDocument[] = [];
  const blobs = new Set<string>();
  const grants = new Map<string, string[]>();
  const jobs = new Map<string, { status: string; node_id: string; member: string; heartbeat_at?: Date | null; created_at?: Date; error_code?: string; error_message?: string }>();
  const sources = new Map<string, { source_id: string; source_text: string; run_id: string; status: string }>();
  let completing: string | undefined;
  const query = async (sql: string, args: string[] = []) => {
    const [, id] = args;
    if (sql.includes('INSERT INTO tv_canvases(workspace_id,project_id,canvas_id,graph)')) {
      graphs.push(args[3] as unknown as TvCanvasGraphDocument);
    }
    if (sql.includes('INSERT INTO tv_projects(') && sql.includes('RETURNING')) {
      return { rows: [{ id }] };
    }
    assert.doesNotMatch(sql, /INSERT INTO tv_(video_orders|quote_confirmations)/);
    const row = [...sources.values()].find(source => source.source_id === id);
    if (sql.includes('INSERT INTO tv_adapt_sources')) {
      sources.set(args[4], { source_id: id, source_text: args[5], run_id: '', status: 'queued' });
    }
    if (sql.includes('SELECT DISTINCT ON')) return { rows: id == null ? [...sources.values()] : [sources.get(id)].filter(Boolean) };
    if (sql.includes('strpos(s.source_text')) return { rows: [...sources.values()].filter(r => r.source_text.includes(id)) };
    if (sql.includes('FROM tv_adapt_sources')) return { rows: row ? [row] : [] };
    if (sql.includes('INSERT INTO tv_adapt_runs')) {
      row!.run_id = args[2];
      row!.status = args[3];
    }
    if (sql.includes('UPDATE tv_adapt_sources')) row!.source_text = args[2];
    if (sql.includes('UPDATE tv_adapt_runs SET status=$4')) {
      const run = (row ?? [...sources.values()].find(r => r.run_id === id))!;
      if (!sql.includes("AND status='queued'") || run.status === 'queued') run.status = args[3];
    }
    if (sql.includes('INSERT INTO tv_auth_sessions')) grants.set(args[0], args.slice(1));
    if (sql.includes('DELETE FROM tv_auth_sessions')) grants.delete(id);
    if (sql.includes('INSERT INTO tv_workspace_blobs')) blobs.add(id);
    if (sql.includes('FROM tv_workspace_blobs')) return { rowCount: blobs.has(id) ? 1 : 0 };
    if (sql.includes('INSERT INTO tv_jobs')) jobs.set(id, { status: 'queued', node_id: args[2], member: args[3] });
    const job = jobs.get(id);
    if (sql.includes('SELECT j.workspace_id,j.job_id FROM tv_jobs j')) {
      return { rows: [...jobs].filter(([, value]) => ['running', 'queued', 'cancelling'].includes(value.status))
        .map(([job_id]) => ({ workspace_id: 'ws', job_id })) };
    }
    if (sql.includes('UPDATE tv_jobs j SET')) {
      const stale = jobs.get(args[4])!;
      if (!['running', 'queued', 'cancelling'].includes(stale.status)) return { rows: [] };
      if (stale.status === 'cancelling') stale.status = 'cancelled';
      else Object.assign(stale, { status: 'failed', error_code: ADAPT_WORKER_INTERRUPTED });
      return { rows: [{ ...stale, run_id: args[4] }] };
    }
    if (sql.includes('j.heartbeat_at AS "heartbeatAt"')) {
      return { rows: [...jobs].filter(([key]) => !id || id === key).map(([key, value]) => ({
        id: key, projectId: 'adapt-studio', nodeId: value.node_id, status: value.status, createdAt: value.created_at,
        heartbeatAt: value.heartbeat_at, errorCode: value.error_code,
      })) };
    }
    if (sql.includes('SELECT j.job_id, j.run_id, j.status')) {
      return { rows: job ? [{ job_id: id, run_id: id, status: job.status, project_id: 'adapt-studio', node_id: job.node_id,
        heartbeat_at: job.heartbeat_at, created_at: job.created_at }] : [] };
    }
    if (sql.includes('SELECT j.status,j.error_code,j.heartbeat_at')) return { rows: job ? [job] : [] };
    if (sql.includes('FROM tv_jobs j')) {
      assert.match(sql, /j.amr_workspace_member_id=\$3/);
      assert.match(sql, /r.project_id='adapt-studio'/);
      if (Array.isArray(id)) {
        assert.match(sql, /j.job_id=ANY\(\$2::text\[\]\)/);
        assert.match(sql, /j.node_id IN \('adapt_draft_script','adapt_replan'\)/);
        assert.match(sql, /ORDER BY array_position\(\$2::text\[\],j.job_id\) DESC LIMIT 1/);
        for (const job_id of [...id].reverse()) {
          const write = jobs.get(job_id);
          if (write?.member === args[2] && ['adapt_draft_script', 'adapt_replan'].includes(write.node_id)) {
            return { rows: [{ ...write, job_id }] };
          }
        }
        return { rows: [] };
      }
      return { rows: job?.member === args[2] ? [job] : [] };
    }
    if (sql.includes("UPDATE tv_jobs SET status='running'")) {
      assert.match(sql, /heartbeat_at=now/);
      job!.status = 'running';
      return { rowCount: 1, rows: [{ amr_workspace_member_id: job!.member, amr_workspace_role: 'member' }] };
    }
    if (sql.includes("UPDATE tv_jobs SET status='succeeded'")) completing = id;
    if (sql === 'COMMIT' && completing) jobs.get(completing)!.status = 'succeeded';
    if (sql === 'COMMIT' || sql === 'ROLLBACK') completing = undefined;
    if (sql.includes('UPDATE tv_jobs SET status=CASE')) {
      if (!['queued', 'running', 'cancelling'].includes(job!.status)) return { rows: [] };
      Object.assign(job!, { status: 'failed', error_code: args[2], error_message: args[3] });
      return { rows: [job] };
    }
    return { rowCount: 1, rows: [] };
  };
  const db = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
  const routes = adapt(db, async ticket => { tickets.push(ticket); }, undefined, false, platform ? 'platform' : 'uploads');
  const storage = { exists: async () => false, put: async () => {} } as unknown as Storage;
  const app = internalSuperAgentRoutes(db, 'service', { storage, adaptation: {
    routes, membership: async (user, ws) => user === 'auth-alice' && ws === 'ws' ? actor : null,
  } });
  const post = (subAction: string, params: object, override: Record<string, string> = {}, extra: object = {}) =>
    app.request('/adapt', { method: 'POST', headers: { ...headers, ...override },
      body: JSON.stringify({ workspaceId: 'ws', memberId: 'alice', subAction, params: { ...params, subAction }, ...extra }) });
  const ingest = (body: string, override: Record<string, string> = {}) =>
    app.request('/adapt/ingest', { method: 'POST', headers: { ...headers, ...override }, body });
  const complete = async (ticket: Ticket, result: Record<string, unknown>) => execute(db, ticket, {
    authorize: async () => actor, generate: async () => result,
    media: async () => assert.fail('unexpected download'), cast: async () => assert.fail('unexpected cast generation'),
  });
  return { db, post, ingest, actor, tickets, jobs, grants, blobs, complete, graphs, sources };
}

it('requires the internal token, verified turn and exact live workspace actor before any job or upload', async () => {
  const { actor, post, ingest, tickets, grants } = setup();
  const story = { storyText: 'At the station' };
  assert.equal((await post('analyze', story, { [INTERNAL_SERVICE_TOKEN_HEADER]: '' })).status, 401);
  for (const [header, value] of Object.entries({
    'x-od-pilot-turn-id': '', 'x-od-member-id': 'bob', 'x-od-member-role': 'owner', 'x-od-app-user-id': 'bob',
    'x-od-auth-user-id': 'other', 'x-od-workspace-type': 'personal', 'x-od-writable': '0', 'x-od-workspace-id': 'other',
  })) {
    const overrides = { [header]: value };
    assert.equal((await post('analyze', story, overrides)).status, 403);
    assert.equal((await ingest('0000ftypisom', overrides)).status, 403);
  }
  assert.equal((await post('analyze', story, {}, { memberId: 'bob' })).status, 403);
  assert.equal((await post('analyze', { ...story, sessionSecret: 'forged' })).status, 400);
  assert.equal((await post('produce', {})).status, 400);
  assert.equal((await post('get', { analysisId: 'sessions' })).status, 400);
  actor.writable = false;
  assert.equal((await post('analyze', story)).status, 403);
  assert.equal((await post('list', {}, { 'x-od-writable': '0' })).status, 200);
  assert.equal(tickets.length + grants.size, 0);
});

it('resumes a real Adapt job, returns analysis and script only on success, and releases distinct grants', async () => {
  const { db, post, tickets, jobs, grants, complete } = setup();
  const story = { storyText: 'At the station' };
  const res = await post('analyze', story);
  assert.equal(res.status, 202);
  const first = await res.json();
  assert.doesNotMatch(JSON.stringify(first), /cookie|sessionHash|auth-alice|app-alice|turn-alice/);
  assert.deepEqual(grants.get(tickets[0].sessionHash), ['auth-alice', 'app-alice', 'ws']);
  assert.equal((await (await post('analyze', story)).json()).jobId, first.jobId);
  assert.equal((await (await post('analyze', { ...story, force: true })).json()).jobId, first.jobId);
  assert.equal(tickets.length, 1);
  assert.equal((await (await post('status', first)).json()).status, 'queued');
  assert.equal((await post('get', first)).status, 409);
  assert.deepEqual(await (await post('list', {})).json(), { sessions: [] });
  jobs.get(first.jobId)!.status = 'running';
  assert.equal((await (await post('status', first)).json()).status, 'running');
  await complete(tickets[0], { relationships: [{ source: 'A', target: 'B' }], suggestions: [{ id: 's1' }] });
  assert.equal(grants.size, 0);
  const done = await (await post('status', first)).json();
  assert.equal(done.status, 'succeeded');
  assert.equal(done.analysis.directorAvailable, false);
  assert.equal(done.analysis.relationships[0].target, 'B');
  const restored = await (await post('get', first)).json();
  assert.equal(restored.runStatus, 'analyzed');
  assert.equal(restored.status, 'succeeded');
  const reused = await (await post('analyze', story)).json();
  assert.equal(reused.status, 'succeeded');
  assert.equal(reused.analysisId, first.analysisId);
  assert.equal(grants.size, 0);
  const input = { analysisId: first.analysisId, runId: first.runId, suggestionId: 's1', customDirection: 'B greets A.' };
  const draft = await (await post('draft_script', input)).json();
  assert.notEqual(tickets[1].sessionHash, tickets[0].sessionHash);
  assert.deepEqual(tickets[1].input, input);
  assert.equal((await (await post('draft_script', input, { 'x-od-pilot-turn-id': 'other-turn' })).json()).jobId, draft.jobId);
  assert.equal(tickets.length, 2);
  await complete(tickets[1], { shots: [{ index: 1, motionPrompt: input.customDirection }] });
  assert.equal((await (await post('status', draft)).json()).draft.shots[0].motionPrompt, input.customDirection);
  assert.equal(grants.size, 0);
  const replayed = await (await post('draft_script', input)).json();
  assert.equal(replayed.jobId, draft.jobId);
  assert.equal(replayed.status, 'succeeded');
  assert.equal(tickets.length, 2);
  const next = await (await post('regenerate_suggestions', { ...input, preferenceHint: 'more suspense' })).json();
  assert.equal(tickets[2].input.preferenceHint, 'more suspense');
  await failed(db, tickets[2], 'MODEL_TIMEOUT');
  assert.equal(grants.size, 0);
  assert.equal((await post('status', { ...next, analysisId: 'other' })).status, 404);
  jobs.get(next.jobId)!.member = 'other';
  assert.equal((await post('status', next)).status, 404);
});

it('uses the same platform flag and public resolver, and never returns raw worker failures', async t => {
  const dnsMock = t.mock.method(dns, 'lookup', async (host: string) =>
    [{ address: host === 'mixed.bilibili.com' ? '127.0.0.1' : '8.8.8.8', family: 4 }]);
  syncBuiltinESMExports();
  t.after(() => { dnsMock.mock.restore(); syncBuiltinESMExports(); });
  const videoUrl = 'https://www.bilibili.com/video/BV1xx411c7mD?p=2';
  for (const params of [{ videoUrl }, { referenceUrl: videoUrl }, { videoUrl: 'https://cdn.example.com/v.mp4' }]) {
    const session = setup();
    assert.equal((await session.post('analyze', params)).status, 422);
    assert.equal(session.tickets.length, 0);
  }
  const { db, post, tickets, jobs, grants } = setup(true);
  assert.equal((await post('analyze', { videoUrl: 'https://mixed.bilibili.com/video' })).status, 422);
  const first = await (await post('analyze', { videoUrl })).json();
  assert.equal(tickets[0].ref?.videoUrl, videoUrl);
  await failed(db, tickets[0], 'VIDEO_RESTRICTED', 'download/api HTTP 403');
  assert.equal(grants.size, 0);
  const error = await (await post('status', first)).json();
  assert.equal(error.status, 'failed');
  assert.equal(error.errorCode, 'VIDEO_RESTRICTED');
  assert.equal(error.errorMessage, 'download/api HTTP 403');
  jobs.get(first.jobId)!.error_message = 'private upstream output';
  assert.doesNotMatch(await (await post('status', first)).text(), /private|bilibili/);
});

it('registers only verified video bytes without a project, then accepts only a registered workspace digest', async () => {
  const { post, ingest, tickets, blobs } = setup();
  const bytes = '0000ftypisom';
  const blobSha256 = createHash('sha256').update(bytes).digest('hex');
  assert.equal((await post('analyze', { blobSha256 })).status, 404);
  assert.equal((await ingest('GIF89a', { 'x-od-asset-mime': 'video/mp4' })).status, 400);
  assert.equal((await ingest('invalid', { 'x-od-asset-mime': 'video/mp4' })).status, 400);
  assert.equal((await ingest(bytes, { 'content-length': String(MAX_INTERNAL_ASSET_INGEST_BYTES + 1) })).status, 413);
  assert.equal((await ingest(bytes, { 'x-od-asset-sha256': 'bad' })).status, 400);
  assert.equal(blobs.size, 0);
  const uploaded = await ingest(bytes, { 'x-od-asset-sha256': blobSha256 });
  assert.equal(uploaded.status, 201);
  assert.deepEqual(await uploaded.json(), { blobSha256 });
  assert.equal((await post('analyze', { blobSha256 })).status, 202);
  assert.equal(tickets[0].ref?.sha, blobSha256);
});

it('isolates output ratios for the same clip and carries each choice through the draft and canvas', async () => {
  const { db, actor, ingest, post, tickets, complete, graphs } = setup();
  const clip = await (await ingest('0000ftypisom')).json();
  const originals = [];
  for (const aspectRatio of ['16:9', '1:1', '9:16', undefined]) {
    const input = { ...clip, aspectRatio };
    const response = await post('analyze', input);
    assert.equal(response.status, 202, 'a different output ratio must not resume a previous cut');
    const job = await response.json();
    assert.equal((await (await post('analyze', input)).json()).jobId, job.jobId);
    const expected = aspectRatio ?? '9:16';
    await execute(db, tickets.at(-1)!, {
      authorize: async () => actor,
      media: async () => ({ source: { blobSha256: clip.blobSha256, contentType: 'video/mp4',
        sizeBytes: 12, width: 540, height: 960, duration: 5 } }),
      generate: async (_ticket, _actor, data) => {
        assert.equal((data as { analysis: { aspectRatio: string } }).analysis.aspectRatio, expected);
        return { suggestions: [], beats: [{ startSec: 0, endSec: 5 }], aspectRatio: '1:1' };
      },
      cast: async () => assert.fail('unexpected cast generation'),
    });
    const analyzed = await (await post('status', job)).json();
    assert.equal(analyzed.analysis.aspectRatio, expected);
    assert.equal(analyzed.analysis.evidence.sourceAspectRatio, '9:16');
    const ids = { analysisId: job.analysisId, runId: job.runId };
    await post('draft_script', ids);
    await complete(tickets.at(-1)!, { shots: [{ index: 1, durationSec: 5, motionPrompt: 'Turn the key.' }] });
    const { draft } = await (await post('get', ids)).json();
    assert.equal(draft.aspectRatio, expected);
    const built = await (await post('build_workflow', { ...ids, expectedDraftRevision: draft.revision })).json();
    assert.equal(built.workflow.aspectRatio, expected);
    assert.equal(graphs.at(-1)?.aspectRatio, expected);
    assert.equal(graphs.at(-1)?.nodes[0].data.aspectRatio, expected);
    originals.push({ input, expected, ids });
  }
  for (const { input, expected, ids } of originals) {
    const reused = await (await post('analyze', input)).json();
    assert.equal(reused.analysisId, ids.analysisId);
    assert.equal(reused.draft.aspectRatio, expected);
  }
  assert.equal(tickets.length, 8);
  assert.equal(graphs.length, 4);
});

it('rechecks revoked write access before sending a queued clip for media processing', async () => {
  const { actor, post, tickets, db, grants, ingest } = setup();
  const source = await (await ingest('0000ftypisom')).json();
  const job = await (await post('analyze', source)).json();
  actor.writable = false;
  let calls = 0;
  await assert.rejects(execute(db, tickets[0], {
    authorize: async () => actor,
    media: async () => { calls++; return {}; },
    generate: async () => { calls++; return {}; },
    cast: async () => assert.fail('unexpected cast generation'),
  }), { message: 'Membership changed' });
  assert.equal(calls, 0);
  assert.equal(grants.size, 0);
  const result = await (await post('status', job, { 'x-od-writable': '0' })).json();
  assert.equal(result.status, 'failed');
  assert.equal(result.errorCode, 'ADAPT_ANALYSIS_FAILED');
});

it('builds an editable workflow once, checking the draft revision without starting production', async () => {
  const { post, tickets, complete } = setup();
  const { analysisId, runId } = await (await post('analyze', { storyText: 'The key' })).json();
  await complete(tickets[0], { suggestions: [{ id: 's1' }] });
  const params = { analysisId, runId };
  await post('draft_script', { ...params, suggestionId: 's1' });
  await complete(tickets[1], { shots: [{ index: 1, durationSec: 5, motionPrompt: 'Turn the key.' }] });
  const { draft } = await (await post('get', params)).json();
  const confirmed = { ...params, expectedDraftRevision: draft.revision };
  const stale = await post('build_workflow', { ...params, expectedDraftRevision: draft.revision + 1 });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).error, 'stale_draft');
  assert.equal((await post('build_workflow', { ...params, expectedDraftRevision: '1' })).status, 400);
  const forged = { ...draft, shots: [{ index: 1, motionPrompt: 'A different script.' }] };
  for (const input of [params, confirmed]) {
    const rejected = await post('build_workflow', { ...input, draft: forged });
    assert.equal(rejected.status, 400);
    assert.equal((await rejected.json()).error, 'saved_draft_required');
  }
  const first = await post('build_workflow', confirmed);
  assert.equal(first.status, 201);
  const built = await first.json();
  assert.equal(built.status, 'succeeded');
  assert.equal(built.workflow.nodeCount, 1);
  assert.equal(built.workflow.shots[0].motionPrompt, 'Turn the key.');
  assert.equal((await post('build_workflow', { ...params, expectedDraftRevision: draft.revision + 1 })).status, 409);
  assert.ok(built.workflow.projectId && built.workflow.canvasId);
  assert.deepEqual(await (await post('build_workflow', params)).json(), built);
  assert.equal(tickets.length, 2);
});

it('keeps the browser editor able to submit its own draft without a Pilot version field', async () => {
  const { actor, db, post, tickets, complete } = setup();
  const { analysisId, runId } = await (await post('analyze', { storyText: 'The key' })).json();
  await complete(tickets[0], { suggestions: [] });
  const browser = router();
  browser.use('*', async (c, next) => {
    c.set('actor', actor);
    c.set('sessionSecret', 'browser-test');
    await next();
  });
  browser.route('/', adapt(db, async () => assert.fail('unexpected job')));
  const draft = { analysisId, runId, shots: [{ index: 1, motionPrompt: 'From the editor.' }] };
  const response = await browser.request('/adapt/build-workflow', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ analysisId, runId, draft }),
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).workflow.shots[0].motionPrompt, 'From the editor.');
});

const onRetry = { 'x-od-pilot-turn-id': 'og-turn:chat-id:retry' };
function scriptResult(...durations: number[]) {
  return { recommendedVideoModel: 'fixed-model', videoModelMode: 'fixed', allowedTakeSeconds: [5,10,15,20],
    shots: durations.map((durationSec, i) => ({ index: i + 1, durationSec, motionPrompt: 'Action ' + i })) };
}

it('resumes only the current member’s active Pilot writer on get, falling back to the saved analysis and draft', async () => {
  const { post, tickets, complete, jobs, db } = setup();
  const { analysisId, runId } = await (await post('analyze', { storyText: 'At the station' })).json();
  const ids = { analysisId, runId };
  await complete(tickets[0], { suggestions: [{ id: 's1' }] });
  const writing = { ...ids, targetDurationSec: 60, suggestionId: 's1' };
  const queued = await (await post('draft_script', writing)).json();
  const restore = async (params: object = ids) => (await post('get', params, onRetry)).json();
  assert.deepEqual(await restore(), await (await post('status', queued)).json());
  const worker = jobs.get(queued.jobId)!;
  worker.status = 'running';
  assert.deepEqual(await restore({ analysisId }), await (await post('status', queued)).json());
  worker.member = 'bob';
  const hidden = await restore();
  assert.equal(hidden.jobId, undefined);
  assert.equal(hidden.analysis.suggestions[0].id, 's1');
  worker.member = 'alice';
  assert.equal((await post('get', { analysisId, runId: 'wrong' })).status, 404);
  assert.equal(tickets.length, 2);
  await failed(db, tickets[1], 'MODEL_TIMEOUT');
  assert.equal((await restore()).analysis.suggestions[0].id, 's1');
  await post('draft_script', writing, onRetry);
  await complete(tickets[2], scriptResult(10,10,10,10,10,10));
  const revised = await (await post('replan', { ...ids, targetDurationSec: 30 })).json();
  assert.deepEqual(await restore(), await (await post('status', revised)).json());
  await failed(db, tickets[3], 'MODEL_TIMEOUT');
  const saved = await restore();
  assert.equal(saved.jobId, undefined);
  assert.equal(saved.draft.shots.length, 6);
  assert.equal(saved.targetDurationSec, 60);
});

it('finds untargeted writing jobs on the same run, ignoring suggestion refreshes and terminal writers', async () => {
  const { post, tickets, complete, jobs } = setup();
  const { analysisId, runId } = await (await post('analyze', { storyText: 'The key' })).json();
  const ids = { analysisId, runId };
  await complete(tickets[0], { suggestions: [] });
  const queued = await (await post('draft_script', ids)).json();
  await post('regenerate_suggestions', ids);
  assert.deepEqual(await (await post('get', ids, onRetry)).json(), await (await post('status', queued)).json());
  jobs.get(queued.jobId)!.status = 'cancelled';
  assert.equal((await (await post('get', ids, onRetry)).json()).jobId, undefined);
});

it('preserves a 30-second user budget and selected direction across failed jobs, saving and building only 30 seconds', async () => {
  const { post, tickets, complete } = setup();
  const story = { storyText: 'A visitor arrives.' };
  for (const targetDurationSec of [0, 61, 30.5, '30']) {
    assert.equal((await post('analyze', { ...story, targetDurationSec })).status, 400);
  }
  const analysis = await (await post('analyze', { ...story, targetDurationSec: 30 })).json();
  assert.equal(analysis.targetDurationSec, 30);
  await complete(tickets[0], { durationSec: 197, suggestions: [{ id: 's1' }] });
  const { analysisId, runId } = analysis;
  const bound = { analysisId, runId };
  const direction = { suggestionId: 's1', targetStyle: 'real', shotCount: 3,
    customDirection: 'A comedy at a station', videoModelMode: 'fixed', videoModel: 'fixed-model' };
  const queued = await (await post('draft_script', { ...bound, ...direction })).json();
  assert.equal(queued.targetDurationSec, 30);
  await assert.rejects(complete(tickets[1], scriptResult(20,20,20)), { message: 'ADAPT_TARGET_DURATION_MISMATCH' });
  const failure = await (await post('status', queued)).json();
  assert.equal(failure.targetDurationSec, 30);
  assert.equal(failure.errorCode, 'ADAPT_TARGET_DURATION_MISMATCH');
  assert.equal((await post('build_workflow', bound)).status, 409);
  const retry = await (await post('draft_script', { ...bound, suggestionId: 's1' }, onRetry)).json();
  assert.notEqual(retry.jobId, queued.jobId);
  assert.deepEqual(tickets[2].input, { ...bound, ...direction, targetDurationSec: 30 });
  await complete(tickets[2], scriptResult(10,10,10));
  const detail = await (await post('get', bound)).json();
  assert.equal(detail.analysis.durationSec, 197);
  assert.equal(detail.targetDurationSec, 30);
  assert.equal(detail.draft.targetDurationSec, 30);
  assert.equal((await post('build_workflow', { ...bound, targetDurationSec: 60 })).status, 409);
  const response = await post('build_workflow', { ...bound, expectedDraftRevision: 1 });
  assert.equal(response.status, 201);
  const built = await response.json();
  assert.equal(built.targetDurationSec, 30);
  assert.deepEqual(built.workflow.shots.map((s: { durationSec: number }) => s.durationSec), [10,10,10]);
  assert.equal(built.workflow.videoModel, 'fixed-model');
  const version = await (await post('analyze', { ...story, targetDurationSec: 15 })).json();
  assert.equal(version.analysisId, analysisId);
  assert.notEqual(version.runId, runId);
  assert.equal(version.targetDurationSec, 15);
  assert.equal(version.draft, null);
  assert.equal(tickets.length, 3);
});

it('uses the latest explicit target on replan, refusing an earlier result that arrives late', async () => {
  const { post, tickets, complete } = setup();
  const { analysisId, runId } = await (await post('analyze', { storyText: 'A late train' })).json();
  await complete(tickets[0], { suggestions: [] });
  const bound = { analysisId, runId };
  await post('draft_script', { ...bound, targetDurationSec: 30, customDirection: 'A thriller' });
  await post('draft_script', { ...bound, targetDurationSec: 15, customDirection: 'A comedy' });
  await assert.rejects(complete(tickets[1], scriptResult(10,10,10)), { message: 'ADAPT_TARGET_DURATION_MISMATCH' });
  await complete(tickets[2], scriptResult(10,5));
  const res = await post('replan', { ...bound, customDirection: 'A musical' }, onRetry);
  assert.equal(res.status, 202);
  assert.equal(tickets[3].input.targetDurationSec, 15);
  assert.equal(tickets[3].input.customDirection, 'A musical');
  await complete(tickets[3], scriptResult(5,5,5));
  const detail = await (await post('get', bound)).json();
  assert.equal(detail.draft.revision, 2);
  assert.equal(detail.draft.targetDurationSec, 15);
});

it('rejects invalid edited timing and edited model durations before saving a targeted draft or building a canvas', async () => {
  const { actor, db, post, tickets, complete } = setup();
  const { analysisId, runId } = await (await post('analyze', { storyText: 'A visitor' })).json();
  await complete(tickets[0], { suggestions: [] });
  const bound = { analysisId, runId };
  await post('draft_script', { ...bound, targetDurationSec: 30 });
  await complete(tickets[1], scriptResult(15,15));
  const browser = router();
  browser.use('*', async (c, next) => {
    c.set('actor', actor);
    c.set('sessionSecret', 'browser-test');
    await next();
  });
  browser.route('/', adapt(db, async () => assert.fail('unexpected job')));
  const valid = scriptResult(15,15).shots;
  for (const edit of [
    { shots: valid, targetDurationSec: 60 },
    { shots: valid, recommendedVideoModel: 'other-model' },
    { shots: [{ index: 1, durationSec: 60 }] },
    { shots: [{ index: 1, durationSec: 14.5 }, { index: 2, durationSec: 15.5 }] },
    { shots: [{ index: 1, durationSec: 14 }, { index: 2, durationSec: 16 }], allowedTakeSeconds: [14,16] },
    { shots: [{ ...valid[0], joinedDurations: [10,10] }, valid[1]] },
    { shots: [{ ...valid[0], lines: [{ speakerName: 'A', text: 'Hi', startSec: 1, endSec: 16 }] }, valid[1]] },
  ]) {
    const draft = { ...bound, revision: 1, ...edit };
    for (const [method, path, body] of [
      ['PATCH', '/adapt/' + analysisId + '/draft', draft],
      ['POST', '/adapt/build-workflow', { ...bound, draft }],
    ] as const) {
      const response = await browser.request(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      assert.equal(response.status, 409);
    }
  }
  assert.equal((await (await post('get', bound)).json()).draft.revision, 1);
});

it('checks the reviewed Pilot duration and resolves prefixed cast media before building from a merged-site browser', async () => {
  const { actor, db, post, tickets, complete } = setup();
  const { analysisId, runId } = await (await post('analyze', { storyText: 'A visitor' })).json();
  const bound = { analysisId, runId };
  await complete(tickets[0], { suggestions: [] });
  await post('draft_script', { ...bound, targetDurationSec: 30 });
  await complete(tickets[1], scriptResult(15, 15));

  const browser = router();
  browser.use('*', async (c, next) => {
    c.set('actor', actor);
    c.set('sessionSecret', 'browser-test');
    c.set('publicPagePrefix', '/studio');
    await next();
  });
  browser.route('/', adapt(db, async () => assert.fail('unexpected job')));
  const canonical = '/api/opentv/remake/library/cast-actor/image';
  const build = (revision: number, photoUrl: string, shots = scriptResult(15, 15).shots) =>
    browser.request('/adapt/build-workflow', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...bound, expectedDraftRevision: revision,
        draft: { ...bound, revision, characters: [{ libraryItemId: 'cast-actor', photoUrl }], shots } }),
    });
  const prefixed = '/studio' + canonical;
  assert.equal((await build(2, prefixed)).status, 409);
  assert.equal((await build(1, prefixed, scriptResult(10, 10).shots)).status, 409);
  assert.equal((await build(1, '/elsewhere' + canonical)).status, 404);
  const response = await build(1, prefixed);
  assert.equal(response.status, 201);
  const { workflow } = await response.json();
  assert.equal(workflow.targetDurationSec, 30);
  assert.equal(workflow.videoModel, 'fixed-model');
  assert.equal(workflow.characters[0].photoUrl, canonical);
  assert.equal((await (await post('get', bound)).json()).draft.characters[0].photoUrl, canonical);
  assert.equal((await (await browser.request('/adapt/' + analysisId)).json()).draft.characters[0].photoUrl, prefixed);
});

it('isolates replacement directions, new versions and late results even for the same runtime', async () => {
  const { db, post, tickets, complete } = setup();
  const { analysisId, runId } = await (await post('analyze', { storyText: 'The train' })).json();
  await complete(tickets[0], { suggestions: [{ id: 's1' }, { id: 's2' }] });
  const bound = { analysisId, runId, targetDurationSec: 30 };
  const old = { ...bound, suggestionId: 's1', customDirection: 'Old story', useCustomOnly: true,
    videoModel: 'old', videoModelMode: 'fixed' };
  await post('draft_script', old);
  await failed(db, tickets[1], 'MODEL_TIMEOUT');
  await post('draft_script', { ...bound, suggestionId: 's2' }, onRetry);
  assert.deepEqual(tickets[2].input, { ...bound, suggestionId: 's2' });
  await post('draft_script', { ...old, suggestionId: 's2' }, onRetry);
  await assert.rejects(complete(tickets[2], scriptResult(15,15)), { message: 'Draft changed during generation' });
  await failed(db, tickets[3], 'MODEL_TIMEOUT');
  const fresh = { ...bound, suggestionId: 's2', customDirection: 'New story' };
  await post('draft_script', fresh, onRetry);
  assert.deepEqual(tickets[4].input, fresh);
  await complete(tickets[4], scriptResult(10,10,10));
  await post('replan', old);
  await failed(db, tickets[5], 'MODEL_TIMEOUT');
  const next = { analysisId, targetDurationSec: 30, suggestionId: 's1' };
  const version = await (await post('draft_script', next, onRetry)).json();
  assert.notEqual(version.runId, runId);
  assert.deepEqual(tickets[6].input, next);
});

it('does not retarget an active analysis, a saved draft after a failed replan, or a completed canvas', async () => {
  const { post, tickets, complete } = setup();
  const source = { storyText: 'The train', targetDurationSec: 30 };
  const analysis = await (await post('analyze', source)).json();
  const { analysisId, runId } = analysis;
  const bound = { analysisId, runId };
  assert.equal((await post('analyze', { ...source, targetDurationSec: 15 }, onRetry)).status, 409);
  assert.equal((await (await post('status', analysis)).json()).targetDurationSec, 30);
  assert.equal(tickets.length, 1);
  await complete(tickets[0], { suggestions: [] });
  await post('draft_script', bound);
  await complete(tickets[1], scriptResult(15,15));
  const original = await (await post('get', bound)).json();
  const shorter = { ...bound, targetDurationSec: 15 };
  const changed = await (await post('replan', shorter)).json();
  await assert.rejects(complete(tickets[2], scriptResult(15,15)), { message: 'ADAPT_TARGET_DURATION_MISMATCH' });
  assert.equal((await (await post('status', changed)).json()).targetDurationSec, 15);
  const saved = await (await post('get', bound)).json();
  assert.equal(saved.targetDurationSec, 30);
  assert.deepEqual(saved.draft, original.draft);
  const built = await (await post('build_workflow', { ...bound, expectedDraftRevision: 1 })).json();
  assert.equal(built.workflow.targetDurationSec, 30);
  assert.equal((await post('replan', shorter, onRetry)).status, 409);
  assert.equal((await post('draft_script', shorter, onRetry)).status, 409);
  assert.deepEqual((await (await post('get', bound)).json()).workflow, built.workflow);
  assert.equal(tickets.length, 3);
});

it('keeps the ordinary browser writer independent of a failed Pilot request on the same source', async () => {
  const { actor, db, post, tickets, complete } = setup();
  const { analysisId, runId } = await (await post('analyze', { storyText: 'A visitor' })).json();
  await complete(tickets[0], { suggestions: [{ id: 's1' }] });
  const bound = { analysisId, runId, suggestionId: 's1' };
  await post('draft_script', { ...bound, targetDurationSec: 30, customDirection: 'A musical', useCustomOnly: true });
  await failed(db, tickets[1], 'MODEL_TIMEOUT');
  const browser = router();
  browser.use('*', async (c, next) => {
    c.set('actor', actor);
    c.set('sessionSecret', 'browser-test');
    await next();
  });
  browser.route('/', adapt(db, async ticket => { tickets.push(ticket); }));
  const response = await browser.request('/adapt/draft-script', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(bound),
  });
  assert.equal(response.status, 202);
  assert.deepEqual(tickets[2].input, bound);
  await complete(tickets[2], scriptResult(20,20,20));
  const saved = await (await post('get', bound)).json();
  assert.equal(saved.targetDurationSec, undefined);
  assert.equal(saved.draft.targetDurationSec, undefined);
  assert.equal(saved.draft.shots.length, 3);
});

const old = new Date(Date.now() - 25 * 60_000);
const missed = new Date(Date.now() - 100_000);
for (const zombie of [
  { status: 'running', heartbeat_at: missed, created_at: missed },
  { status: 'running', heartbeat_at: null, created_at: old },
  { status: 'queued', heartbeat_at: null, created_at: old },
]) {
  const label = zombie.heartbeat_at ? 'missed heartbeats' : 'legacy ' + zombie.status;
  it('replaces stale analysis and same-turn script reservations after ' + label, async () => {
    const { post, jobs, tickets, complete } = setup();
    const story = { storyText: 'An abandoned lighthouse' };
    const first = await (await post('analyze', story)).json();
    Object.assign(jobs.get(first.jobId)!, zombie);
    const next = await (await post('analyze', story)).json();
    assert.notEqual(next.jobId, first.jobId);
    assert.equal(jobs.get(first.jobId)?.status, 'failed');
    await complete(tickets[1], { suggestions: [] });
    const input = { analysisId: next.analysisId, runId: next.runId, targetDurationSec: 30 };
    const draft = await (await post('draft_script', input)).json();
    Object.assign(jobs.get(draft.jobId)!, zombie);
    const retry = await post('draft_script', input);
    assert.equal(retry.status, 202);
    assert.notEqual((await retry.json()).jobId, draft.jobId);
    assert.equal(jobs.get(draft.jobId)?.error_code, ADAPT_WORKER_INTERRUPTED);
    assert.equal(tickets.length, 4);
  });

  it('reaps on Pilot history, status and generation reads after ' + label, async () => {
    for (const action of ['get', 'status', 'jobs', 'jobs/:id', ':id']) {
      const { post, db, actor, jobs, tickets, complete } = setup();
      const { analysisId, runId } = await (await post('analyze', { storyText: 'The key' })).json();
      await complete(tickets[0], { suggestions: [] });
      const draft = await (await post('draft_script', { analysisId, runId })).json();
      Object.assign(jobs.get(draft.jobId)!, zombie);
      const app = router();
      app.use('*', async (c, next) => { c.set('actor', actor); await next(); });
      app.route('/generation', generation(db));
      const result = action.startsWith('jobs') || action === ':id'
        ? await (await app.request('/generation/' + action.replace(':id', draft.jobId))).json()
        : await (await post(action, draft)).json();
      const row = Array.isArray(result) ? result.find(j => j.id === draft.jobId) : result;
      if (action === 'get') {
        assert.equal(row.jobId, undefined);
        assert.equal(row.draft, null);
        assert.equal(row.runStatus, 'analyzed');
      } else {
        assert.equal(row.status, 'failed', action);
        if (action !== ':id') assert.equal(row.errorCode, 'ADAPT_ANALYSIS_FAILED', action);
      }
      assert.equal(jobs.get(draft.jobId)?.status, 'failed');
    }
  });
}

it('resumes long-running jobs with fresh heartbeats and cancels abandoned cancelling jobs', async () => {
  const { post, jobs, tickets } = setup();
  const story = { storyText: 'The last train' };
  const first = await (await post('analyze', story)).json();
  const job = jobs.get(first.jobId)!;
  Object.assign(job, { status: 'running', created_at: old, heartbeat_at: new Date() });
  assert.equal((await (await post('analyze', story)).json()).jobId, first.jobId);
  assert.equal((await (await post('status', first)).json()).status, 'running');
  assert.equal(tickets.length, 1);
  Object.assign(job, { status: 'cancelling', heartbeat_at: missed });
  assert.equal((await (await post('status', first)).json()).status, 'cancelled');
});

it('deduplicates ordinary same-turn ADAPT_ANALYSIS_FAILED while replacing drain-interrupted and background-swept jobs', async () => {
  const { db, post, jobs, tickets, complete } = setup();
  const { analysisId, runId } = await (await post('analyze', { storyText: 'The lighthouse' })).json();
  await complete(tickets[0], { suggestions: [] });
  const input = { analysisId, runId, targetDurationSec: 30 };

  // 1. Ordinary model failure (ADAPT_ANALYSIS_FAILED): same-turn resumes without double-billing; new turn retries.
  const first = await (await post('draft_script', input)).json();
  await failed(db, tickets[1], 'ADAPT_ANALYSIS_FAILED');
  const sameTurnOrdinary = await post('draft_script', input);
  assert.equal(sameTurnOrdinary.status, 200);
  const sameTurnBody = await sameTurnOrdinary.json();
  assert.equal(sameTurnBody.jobId, first.jobId);
  assert.equal(sameTurnBody.status, 'failed');
  assert.equal(sameTurnBody.errorCode, 'ADAPT_ANALYSIS_FAILED');
  assert.equal(tickets.length, 2);

  // 2. Shutdown-drain interruption (persists ADAPT_WORKER_INTERRUPTED): same-turn retry reserves a replacement,
  //    while status API maps the internal code to public ADAPT_ANALYSIS_FAILED.
  const second = await (await post('draft_script', input, onRetry)).json();
  assert.notEqual(second.jobId, first.jobId);
  await failed(db, tickets[2], ADAPT_WORKER_INTERRUPTED);
  const drainedStatus = await (await post('status', second, onRetry)).json();
  assert.equal(drainedStatus.status, 'failed');
  assert.equal(drainedStatus.errorCode, 'ADAPT_ANALYSIS_FAILED');
  const sameTurnAfterDrain = await post('draft_script', input, onRetry);
  assert.equal(sameTurnAfterDrain.status, 202);
  const third = await sameTurnAfterDrain.json();
  assert.notEqual(third.jobId, second.jobId);
  assert.equal(tickets.length, 4);

  // 3. Background 30s sweeper already reaped stale job before retry arrives: same-turn retry still reserves a replacement.
  Object.assign(jobs.get(third.jobId)!, { status: 'running', heartbeat_at: missed, created_at: missed });
  await sweepStaleJobs(db, {});
  assert.equal(jobs.get(third.jobId)?.status, 'failed');
  assert.equal(jobs.get(third.jobId)?.error_code, ADAPT_WORKER_INTERRUPTED);
  const sameTurnAfterSweep = await post('draft_script', input, onRetry);
  assert.equal(sameTurnAfterSweep.status, 202);
  assert.notEqual((await sameTurnAfterSweep.json()).jobId, third.jobId);
  assert.equal(tickets.length, 5);
});

for (const timeout of [false, true]) {
  it(timeout ? 'interrupts analysis without a paid fallback and publishes before resource shutdown'
    : 'drains an in-flight script and commits success before resource shutdown', async () => {
    const { post, jobs, tickets, complete, db, actor, sources } = setup();
    const { analysisId, runId } = await (await post('analyze', { storyText: 'The last train' })).json();
    if (timeout) {
      const source = [...sources.values()][0];
      const doc = JSON.parse(source.source_text);
      doc.media['contact.jpg'] = 'a'.repeat(64);
      source.source_text = JSON.stringify(doc);
      stores.set(db, { signGet: async () => 'https://example.invalid/image' } as unknown as Storage);
    } else {
      await complete(tickets[0], { suggestions: [] });
      await post('draft_script', { analysisId, runId });
    }
    const ticket = tickets.at(-1)!;
    const job = jobs.get(ticket.jobId)!;
    const order: string[] = [];
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    let calls = 0;
    const handlers = services(db, { AMR_API_INTERNAL_URL: 'https://example.invalid', AMR_INTERNAL_TOKEN: 'test',
      OPENTV_ADAPT_MODEL: 'reader', OPENTV_ADAPT_FALLBACK_MODEL: 'fallback' }, async () => ({}), async (_, init) => {
      calls++;
      started.resolve();
      return new Promise<Response>((_, reject) => {
        init!.signal!.addEventListener('abort', () => {
          order.push('abort');
          reject(init!.signal!.reason);
        }, { once: true });
      });
    });
    handlers.authorize = async () => actor;
    handlers.recordFailure = async (_, code) => { order.push(code); };
    handlers.publishFailure = async () => { order.push('publish:' + job.status); };
    if (!timeout) handlers.generate = async () => {
      started.resolve();
      await finish.promise;
      return { shots: [{ index: 1, motionPrompt: 'Turn around' }] };
    };
    let generation: Promise<Record<string, unknown>> | undefined;
    const generate = handlers.generate;
    handlers.generate = (...args) => generation = generate(...args);
    const processor = adaptProcessor(db, handlers);
    const work = processor.run(ticket, 1);
    const done = timeout ? assert.rejects(work, { message: ADAPT_WORKER_INTERRUPTED }) : work;
    await started.promise;
    const registry = new CloudShutdownRegistry();
    registry.register('workers', ms => processor.drain({
      async close(force) {
        order.push(force ? 'force' : 'close');
        await done;
      },
      async disconnect() { assert.fail('unexpected disconnection'); },
    }, ms));
    registry.register('resources', () => { order.push('redis:' + job.status); });
    const controller = new AbortController();
    const { shutdown } = createCloudShutdown(createServer(), controller, () => { order.push('db.end'); },
      { registry, workerDrainTimeoutMs: timeout ? 5 : 1000 });
    const closing = shutdown();
    assert.equal(shutdown(), closing);
    assert.ok(controller.signal.aborted);
    await Promise.resolve();
    assert.deepEqual(order, ['close']);
    finish.resolve();
    await closing;
    await done;
    if (timeout) {
      await assert.rejects(generation!, { message: ADAPT_WORKER_INTERRUPTED });
      assert.equal(calls, 1);
      assert.equal(job.error_code, ADAPT_WORKER_INTERRUPTED);
      assert.ok(!order.includes('MODEL_TIMEOUT'));
      assert.deepEqual(order.filter(s => s !== 'ADAPT_ANALYSIS_FAILED'),
        ['close', 'abort', 'publish:failed', 'force', 'redis:failed', 'db.end']);
    } else assert.deepEqual(order, ['close', 'redis:succeeded', 'db.end']);
  });
}

const { OPENTV_TEST_DATABASE_URL: pgUrl } = process.env;
it('rechecks the heartbeat under the PostgreSQL write lock and publishes a single committed recovery',
  { skip: !pgUrl }, async t => {
    const schema = 'adapt_' + randomUUID().replaceAll('-', '');
    const db = new Pool({ connectionString: pgUrl, options: '-c search_path=' + schema });
    t.after(async () => {
      try { await db.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
      finally { await db.end(); }
    });
    await db.query('CREATE SCHEMA ' + schema);
    const migrations = new URL('../../../db/migrations/', import.meta.url);
    for (const file of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
      await db.query(await readFile(new URL(file, migrations), 'utf8'));
    }
    const { actor } = setup();
    const app = router();
    app.use('*', async (c, next) => {
      c.set('actor', actor);
      c.set('adaptPilot', { authUserId: 'alice', turnId: 'turn' });
      await next();
    });
    app.route('/', adapt(db, async () => {}));
    const response = await app.request('/adapt/analyze', {
      method: 'POST', headers, body: JSON.stringify({ storyText: 'An abandoned lighthouse' }),
    });
    assert.equal(response.status, 202);
    const { jobId, runId } = await response.json();
    const expire = () => db.query(`UPDATE tv_jobs SET status='running',heartbeat_at=now()-interval '100 seconds'
      WHERE job_id=$1 RETURNING status,heartbeat_at`, [jobId]);
    const { rows: [stale] } = await expire();
    await db.query('UPDATE tv_jobs SET heartbeat_at=now() WHERE job_id=$1', [jobId]);
    assert.equal((await recoverJob(db, 'ws', jobId, stale))?.status, 'running');
    await expire();
    const snapshots: unknown[] = [];
    const options = { publish: async () => {
      const { rows } = await db.query(`SELECT j.status,j.error_code,d.status AS dag,a.status AS adapt FROM tv_jobs j
        JOIN tv_dag_runs d USING(workspace_id,run_id) JOIN tv_adapt_runs a USING(workspace_id)
        WHERE j.job_id=$1 AND a.run_id=$2`, [jobId, runId]);
      snapshots.push(...rows);
    } };
    await Promise.all([sweepStaleJobs(db, options), recoverJob(db, 'ws', jobId, stale, options)]);
    assert.deepEqual(snapshots, [{ status: 'failed', error_code: ADAPT_WORKER_INTERRUPTED, dag: 'failed', adapt: 'failed' }]);
  });
