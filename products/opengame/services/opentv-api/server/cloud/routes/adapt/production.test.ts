import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import type { Pool } from 'pg';
import { digest, type Amr } from '../../auth/amr.ts';
import { router } from '../../pilot/access.ts';
import { production } from './production.ts';

it('revalidates the login and live writer before starting a stitch transaction', async () => {
  const actor = { workspaceId: 'w', memberId: 'm', appUserId: 'u', role: 'owner', writable: true };
  let loggedIn = false;
  let member: typeof actor | null = null;
  const events: string[] = [];
  const db = {
    async query(sql: string, params: string[]) {
      events.push('session');
      assert.match(sql, /FROM tv_auth_sessions/);
      assert.match(sql, /revoked_at IS NULL AND expires_at>now\(\)/);
      assert.deepEqual(params, ['w', digest('session'), 'u']);
      return { rows: loggedIn ? [{ auth_user_id: 'auth' }] : [] };
    },
    async connect() { events.push('transaction'); throw new Error('Unexpected write'); },
  } as unknown as Pool;
  const amr = { async membership(user: string, workspace: string) {
    events.push('membership');
    assert.deepEqual([user, workspace], ['auth', 'w']);
    return member;
  } } as unknown as Amr;
  const app = router();
  app.use('*', async (c, next) => { c.set('actor', actor); c.set('sessionSecret', 'session'); await next(); });
  app.route('/', production(db, amr, {}));
  async function denied(error: string, expected: string[]) {
    events.length = 0;
    const response = await app.request('/s/r/production/stitch', { method: 'POST' });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error });
    assert.deepEqual(events, expected);
  }
  await denied('SESSION_REVOKED', ['session']);
  loggedIn = true;
  for (member of [null, { ...actor, writable: false }, { ...actor, memberId: 'changed' }, { ...actor, role: 'editor' }]) {
    await denied('ACCESS_REVOKED', ['session', 'membership']);
  }
  actor.writable = false;
  await denied('READ_ONLY', []);
});

it('binds quotes to a session, time, price and ordered missing shots before any order is created', async t => {
  const actor = { workspaceId: 'w', memberId: 'm', appUserId: 'u', role: 'owner', writable: true };
  let secret = 'test-session';
  let credits = 50;
  let revision = '1';
  let active = false;
  let writes = 0;
  const env = { SESSION_SECRET: randomUUID(), AMR_API_INTERNAL_URL: 'https://media.invalid', AMR_INTERNAL_TOKEN: 'test',
    OPENTV_ADAPT_ALLOW_ESTIMATES: '0' };
  const workflow = { projectId: 'p', canvasId: 'c', runId: 'r', shots: [{}, {}, {}] };
  const doc = { version: 1, analysis: { id: 's' }, media: {}, runs: { r: { workflow } } };
  const nodes = [1, 2, 3].map(i => ({ id: 'shot-' + i, type: 'video', data: {
    prompt: 'scene ' + i, durationSec: 5, aspectRatio: '9:16', model: 'm',
    ...(i === 1 ? { status: 'completed', outputAssets: [{ kind: 'video', id: 'clip' }] } : {}),
  } }));
  const db = { query: async (sql: string) => {
    if (sql.includes('FROM tv_adapt_sources')) return { rows: [
      { source_id: 's', project_id: 'p', run_id: 'r', source_text: JSON.stringify(doc) },
    ] };
    if (sql.includes('FROM tv_canvases')) return { rows: [{ revision, graph: JSON.stringify({ nodes }) }] };
    if (sql.includes('FROM tv_jobs')) return { rows: active ? [{ node_id: 'shot-2', status: 'running' }] : [] };
    if (sql.includes('FROM tv_auth_sessions')) return { rows: [] };
    writes++;
    throw Error('Unexpected database mutation');
  } } as unknown as Pool;
  const models = [{ model: 'm', kind: 'video', capabilities: {
    durations: { values: [5] }, ratios: { values: ['9:16'] }, resolutions: { values: ['720p'] },
  } }];
  let priceFlags: Record<string, unknown> = { exact: false, is_estimate: true };
  let pricingError = '';
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (url.pathname.endsWith('/models')) return Response.json({ models });
    if (pricingError) return Response.json({ error: { code: pricingError } }, { status: 402 });
    return Response.json({ credits, ...priceFlags });
  });
  const app = router();
  app.use('*', async (c, next) => { c.set('actor', actor); c.set('sessionSecret', secret); await next(); });
  app.route('/', production(db, {} as Amr, env));
  const batch = { model: 'm', preview: false, batchId: randomUUID() };
  async function quote(data: object, status: number) {
    const res = await app.request('/s/r/production/quote', { method: 'POST', body: JSON.stringify({ ...batch, ...data }) });
    assert.equal(res.status, status);
    return res.json();
  }
  pricingError = 'insufficient_balance';
  assert.deepEqual(await quote({}, 402), { error: 'INSUFFICIENT_BALANCE' });
  pricingError = 'unknown';
  assert.deepEqual(await quote({}, 503), { error: 'MEDIA_UNAVAILABLE' });
  assert.equal(writes, 0);
  pricingError = '';
  assert.equal((await quote({}, 409)).error, 'EXACT_PRICE_REQUIRED');
  env.OPENTV_ADAPT_ALLOW_ESTIMATES = '1';
  assert.equal((await quote({ preview: true }, 200)).count, 1);
  Reflect.deleteProperty(env, 'OPENTV_ADAPT_ALLOW_ESTIMATES');
  for (const flags of [{}, { exact: false }, { is_estimate: true }, { exact: false, is_estimate: false }]) {
    priceFlags = flags;
    assert.equal((await quote({}, 409)).error, 'EXACT_PRICE_REQUIRED');
  }
  priceFlags = { exact: false, is_estimate: true, range: { min: 10, max: 50 } };
  assert.equal((await quote({}, 409)).error, 'PRICE_UNAVAILABLE');
  priceFlags = { exact: false, range: false };
  assert.equal((await quote({}, 200)).estimated, true);
  credits = 0;
  assert.equal((await quote({}, 409)).error, 'PRICE_UNAVAILABLE');
  priceFlags = { exact: true };
  assert.equal((await quote({}, 200)).credits, '0');
  credits = 50;
  assert.equal((await quote({}, 200)).estimated, false);
  priceFlags = { exact: false, is_estimate: true };
  const { count, credits: total, quoteId, expiresAt, estimated } = await quote({}, 200);
  assert.equal(estimated, true);
  assert.equal((await quote({ quoteId, expiresAt }, 409)).error, 'QUOTE_CHANGED');
  assert.equal(count, 2);
  assert.equal(total, '100');
  const card = { quoteId, expiresAt, acceptEstimate: true };
  for (const edit of [{ acceptEstimate: false }, { expiresAt: 1 }, { expiresAt: expiresAt + 1 }, { preview: true }]) {
    assert.equal((await quote({ ...card, ...edit }, 409)).error, 'QUOTE_CHANGED');
  }
  secret = 'different-session';
  assert.equal((await quote(card, 409)).error, 'QUOTE_CHANGED');
  secret = 'test-session';
  credits++;
  assert.equal((await quote(card, 409)).error, 'QUOTE_CHANGED');
  credits--;
  revision = '2';
  assert.equal((await quote(card, 409)).error, 'QUOTE_CHANGED');
  revision = '1';
  assert.equal((await quote(card, 403)).error, 'SESSION_REVOKED');
  active = true;
  assert.equal((await quote({}, 409)).error, 'ACTIVE_GENERATION');
  assert.equal(writes, 0);
});

it('only reviews the current complete film, rejects concurrent work and reuses a bound result', async t => {
  const actor = { workspaceId: 'w', memberId: 'm', appUserId: 'u', role: 'owner' as const, writable: true };
  const env = { OPENTV_ADAPT_FILM_REVIEW: '1', AMR_API_INTERNAL_URL: 'https://media.invalid' };
  const asset = randomUUID();
  const { stores } = await import('../assets/media.ts');
  const bytes = Buffer.from('000000146674797069736f6d0000020069736f6d', 'hex');
  const workflow = { projectId: 'p', canvasId: 'c', runId: 'r', shots: [{ title: '取件' }] };
  const node = { id: 'shot-1', type: 'video', data: { prompt: 'action', durationSec: 6, aspectRatio: '9:16',
    model: 'wan', status: 'completed', outputAssets: [{ id: 'clip', kind: 'video' }] } };
  let doc = JSON.stringify({ version: 1, analysis: { id: 's' }, media: {}, runs: { r: { workflow } } });
  let member = false;
  let calls = 0;
  const client = { release() {}, async query(sql: string, params: string[]) {
    if (sql.includes('FROM tv_auth_sessions')) return { rows: [{ auth_user_id: 'auth' }] };
    if (sql.includes('FROM tv_adapt_sources')) return { rows: [{ source_id: 's', project_id: 'p', run_id: 'r', source_text: doc }] };
    if (sql.includes('FROM tv_canvases')) return { rows: [{ revision: '1', graph: JSON.stringify({ nodes: [node] }) }] };
    if (sql.includes('FROM tv_project_assets')) {
      assert.deepEqual(params, ['w','p',asset]);
      return { rows: [{ size_bytes: String(bytes.length), blob_sha256: digest(bytes.toString()) }] };
    }
    if (sql.includes('FROM tv_jobs')) return { rows: [{ node_id: 'adapt-film/' + digest('["clip"]'), status: 'succeeded', job_id: asset }] };
    if (sql.includes('UPDATE tv_adapt_sources')) doc = params[2];
    else assert.match(sql, /^(BEGIN|COMMIT|ROLLBACK)$/);
    return { rows: [] };
  } };
  const db = { ...client, connect: async () => client } as unknown as Pool;
  stores.set(db, {
    signGet: async () => 'https://storage.invalid/films/bucket-probe',
    client: { send: async () => ({ ContentLength: bytes.length, Body: {
      transformToWebStream: () => new Blob([bytes]).stream(),
    } }) },
  } as unknown as import('../../storage/index.ts').Storage);
  const amr = { membership: async () => ({ ...actor, writable: member }) } as unknown as Amr;
  const app = router();
  app.use('*', async (c, next) => { c.set('actor', actor); c.set('sessionSecret', 'session'); await next(); });
  app.route('/', production(db, amr, env));
  const review = (body: object) => app.request('/s/r/production/review', { method: 'POST', body: JSON.stringify(body) });
  const expected = { status: 'issues', issues: [{ shotNumber: 1, atSec: 2, kind: 'sound', reason: '少了一句', suggestion: '补齐对白' }] };
  t.mock.method(globalThis, 'fetch', async (_: URL, init: RequestInit) => {
    calls++;
    assert.equal(new Headers(init.headers).get('idempotency-key'), 'film-review-' + asset);
    assert.equal(JSON.parse(String(init.body)).model, 'gemini-4-neon');
    assert.match(JSON.parse(String(init.body)).messages[1].content[1].image_url.url, /^data:video\/mp4;base64,/);
    assert.equal((await review({ asset })).status, 409);
    if (calls === 1) return new Response('private upstream response', { status: 404 });
    return Response.json({ choices: [{ finish_reason: 'STOP', message: { content: [{ type: 'text', text: JSON.stringify(expected) }] } }] });
  });
  assert.equal((await review({ asset })).status, 403);
  member = true;
  env.OPENTV_ADAPT_FILM_REVIEW = '0';
  assert.equal((await review({ asset })).status, 403);
  Reflect.deleteProperty(env, 'OPENTV_ADAPT_FILM_REVIEW');
  assert.equal((await review({ asset: randomUUID() })).status, 409);
  assert.equal((await review({ asset, url: 'https://invalid.test' })).status, 400);
  assert.equal(calls, 0);
  assert.deepEqual(await (await review({ asset })).json(), { status: 'unavailable', reason: 'model', issues: [] });
  assert.equal(calls, 1);
  assert.deepEqual(await (await review({ asset })).json(), expected);
  assert.deepEqual(await (await review({ asset })).json(), expected);
  assert.deepEqual((await (await app.request('/s/r/production')).json()).review, expected);
  assert.equal(calls, 2);
});
