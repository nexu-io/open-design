import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import type { Pool } from 'pg';
import { digest, type Amr } from '../../auth/amr.ts';
import { router } from '../../pilot/access.ts';
import type { Plan } from '../../workers/gen/plan.ts';
import type { Transport } from '../../workers/gen/queue.ts';
import { production } from './production.ts';

it('binds the price to the reviewed take, submits once and changes films only after a successful retake', async t => {
  const actor = { workspaceId: 'w', memberId: 'm', appUserId: 'u', role: 'owner' as const, writable: true };
  const env = { SESSION_SECRET: randomUUID(), AMR_API_INTERNAL_URL: 'https://media.invalid', AMR_INTERNAL_TOKEN: 'test' };
  const film = randomUUID();
  const review = { status: 'passed', issues: [] };
  const workflow = { projectId: 'p', canvasId: 'c', runId: 'r', videoModel: 'base',
    characters: [{ id: 'a', name: 'Mei', libraryItemId: 'cast-mei' }], shots: [{}, { characterIds: ['a'] }] };
  let portraitHash = digest('portrait');
  const doc = { version: 1, analysis: { id: 's' }, media: {}, runs: { r: { workflow, filmCheck: { asset: film, result: review } } } };
  const nodes = [1, 2].map(i => ({ id: 'shot-' + i, type: 'video', data: {
    model: 'base', durationSec: 5, aspectRatio: '9:16', prompt: 'action ' + i, status: 'completed',
    outputAssets: [{ id: randomUUID() as string, kind: 'video' }],
  } }));
  const filmId = () => 'adapt-film/' + digest(JSON.stringify(nodes.map(n => n.data.outputAssets[0].id)));
  const rows = [{ node_id: filmId(), status: 'succeeded', job_id: String(film) }];
  const plans = new Map<string, Plan>();
  const enqueued: string[] = [];
  const confirmations = new Set<string>();
  const orders: string[] = [];
  const bus = {
    async load(_: string, run: string) { return plans.get(run); },
    async save(_: string, run: string, plan: Plan) { plans.set(run, plan); },
    async enqueue(_: string, job: string) { enqueued.push(job); },
    client: { publish: async () => 1 },
  } as unknown as Transport;
  const client = { release() {}, async query(sql: string, params: string[]) {
    if (sql.includes('FROM tv_project_assets')) {
      assert.deepEqual(params, ['w', 'p', ['cast-mei']]);
      return { rows: portraitHash ? [{ asset_id: 'cast-mei', blob_sha256: portraitHash }] : [] };
    }
    if (sql.includes('FROM tv_auth_sessions')) return { rows: [{ auth_user_id: 'auth' }] };
    if (sql.includes('FROM tv_adapt_sources')) return { rows: [
      { source_id: 's', project_id: 'p', run_id: 'r', source_text: JSON.stringify(doc) },
    ] };
    if (sql.includes('FROM tv_canvases')) return { rows: [{ revision: '1', graph: JSON.stringify({ nodes }) }] };
    if (sql.includes('FROM tv_jobs') && sql.includes('FOR UPDATE OF j')) {
      return { rows: [{ id: rows[0].job_id, nodeId: rows[0].node_id, status: rows[0].status }] };
    }
    if (sql.includes('FROM tv_jobs')) return { rows };
    if (sql.includes('INSERT INTO tv_quote_confirmations')) {
      assert.equal(params[8], 'shot-2');
      if (confirmations.has(params[6])) return { rowCount: 0 };
      confirmations.add(params[6]);
      return { rowCount: 1 };
    }
    if (sql.includes('max(order_seq)')) return { rows: [{ seq: '5' }] };
    if (sql.includes('INSERT INTO tv_jobs')) {
      rows.unshift({ job_id: params[1], node_id: params[3], status: 'queued' });
    } else if (sql.includes('INSERT INTO tv_video_orders')) {
      assert.equal(params[5], '6');
      orders.push(params[3]);
    } else if (!/^(BEGIN|COMMIT|ROLLBACK)|tv_dag_runs/.test(sql)) assert.fail('Unexpected SQL ' + sql);
    return { rows: [] };
  } };
  const db = { ...client, connect: async () => client } as unknown as Pool;
  const app = router();
  app.use('*', async (c, next) => { c.set('actor', actor); c.set('sessionSecret', 'session'); await next(); });
  const inputCounts: number[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    if (url.pathname.endsWith('/models')) return Response.json({ models: [{ model: 'new', kind: 'video',
      capabilities: { max_input_images: 4, durations: { values: [5] }, ratios: { values: ['9:16'] }, resolutions: { values: ['720p'] } } }] });
    assert.ok(url.pathname.endsWith('/pricing/estimate'));
    inputCounts.push(JSON.parse(String(init.body)).input_images);
    return Response.json({ exact: true, credits: 12 });
  });
  app.route('/', production(db, { membership: async () => actor } as unknown as Amr, env, bus));
  const read = async () => (await app.request('/s/r/production')).json();
  const retake = { nodeId: 'shot-2', asset: nodes[1].data.outputAssets[0].id };
  const batch = { model: 'new', preview: false, batchId: randomUUID(), retake };
  const quote = async (data: object, expected: number) => {
    const res = await app.request('/s/r/production/quote', { method: 'POST', body: JSON.stringify({ ...batch, ...data }) });
    const body = await res.json();
    assert.equal(res.status, expected, JSON.stringify(body));
    return body;
  };
  const legacy = await quote({}, 200);
  assert.deepEqual([legacy.referencedShots, legacy.referenceImages], [0, 0]);
  const { count, credits, quoteId, expiresAt, referencedShots, referenceImages } = await quote({ useCastReferences: true }, 200);
  assert.deepEqual([referencedShots, referenceImages], [1, 1]);
  assert.deepEqual(inputCounts, [0, 1]);
  assert.equal(count, 1);
  assert.equal(credits, '12');
  const card = { quoteId, expiresAt, useCastReferences: true };
  assert.equal((await quote({ ...card, useCastReferences: false }, 409)).error, 'QUOTE_CHANGED');
  for (portraitHash of ['', digest('changed')]) {
    assert.equal((await quote(card, 409)).error, 'QUOTE_CHANGED');
  }
  portraitHash = digest('portrait');
  const other = { nodeId: 'shot-1', asset: nodes[0].data.outputAssets[0].id };
  assert.equal((await quote({ ...card, retake: other }, 409)).error, 'QUOTE_CHANGED');
  nodes[1].data.outputAssets[0].id = randomUUID();
  assert.equal((await quote(card, 409)).error, 'QUOTE_CHANGED');
  nodes[1].data.outputAssets[0].id = retake.asset;
  assert.deepEqual(orders, []);
  const { runId } = await quote(card, 202);
  assert.equal((await quote(card, 409)).error, 'ACTIVE_GENERATION');
  assert.deepEqual(plans.get(runId)?.steps.map(s => s.nodeId), ['shot-2']);
  assert.deepEqual(plans.get(runId)?.steps[0].staticAssets,
    [{ assetId: 'cast-mei', role: 'reference', expectedSha256: portraitHash }]);
  assert.deepEqual(plans.get(runId)?.steps[0].quoteCapabilities?.resolutions, ['720p']);
  assert.equal((await read()).film.asset, film);
  Object.assign(rows[0], { status: 'running', error_code: 'server_busy' });
  assert.equal((await read()).shots[1].unconfirmed, true);
  rows[0].status = 'failed';
  assert.equal((await read()).shots[1].unconfirmed, undefined);
  Object.assign(rows[0], { error_code: 'UPSTREAM_TASK_TIMEOUT' });
  const uncertain = await read();
  assert.equal(uncertain.shots[1].unconfirmed, true);
  assert.equal(uncertain.shots[1].asset, retake.asset);
  assert.equal(uncertain.film.asset, film);
  assert.deepEqual(uncertain.review, review);
  assert.equal((await quote(card, 409)).error, 'ALREADY_CONFIRMED');
  const errorMessage = 'Audio unavailable. Available options include On / Off. Adjust the settings and request a new quote.';
  Object.assign(rows[0], { error_code: 'QUOTE_SPEC_UNAVAILABLE', error_message: errorMessage });
  Object.assign(nodes[1].data, { status: 'error', lastJobId: rows[0].job_id, activeTakeIndex: 0,
    takeHistory: [{ id: retake.asset, outputAssets: nodes[1].data.outputAssets }] });
  const failed = await read();
  assert.equal(failed.shots?.[1].errorCode, 'QUOTE_SPEC_UNAVAILABLE');
  assert.equal(failed.shots[1].errorMessage, errorMessage);
  await quote({ batchId: randomUUID() }, 200);
  assert.equal(failed.shots[1].asset, retake.asset);
  assert.equal(failed.film.asset, film);
  assert.deepEqual(failed.review, review);
  // A new stitch request may reuse the film after a failed retake, without buying another shot.
  const stitch = await app.request('/s/r/production/stitch', { method: 'POST' });
  assert.equal(stitch.status, 202);
  assert.deepEqual(await stitch.json(), {});
  assert.equal((await read()).film.asset, film);
  assert.equal((await quote(card, 409)).error, 'QUOTE_CHANGED');
  assert.deepEqual(orders, ['shot-2']);
  assert.deepEqual(enqueued, [rows[0].job_id]);
  // Simulate the worker committing a new active take in the graph.
  rows[0].status = 'succeeded';
  nodes[1].data.status = 'completed';
  nodes[1].data.outputAssets[0].id = rows[0].job_id;
  const changed = await read();
  assert.equal(changed.shots[1].unconfirmed, undefined);
  assert.equal(changed.videoModel, 'base');
  assert.equal(changed.film, undefined);
  assert.equal(changed.previousFilm, film);
  assert.equal(changed.review, undefined);
  const next = randomUUID();
  rows.unshift({ node_id: filmId(), status: 'succeeded', job_id: next });
  const assembled = await read();
  assert.equal(assembled.film.asset, next);
  assert.equal(assembled.previousFilm, film);
  assert.equal(assembled.review, undefined);
});
