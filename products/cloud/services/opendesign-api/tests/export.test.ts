import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test, type TestContext } from 'node:test';
import type { DesignAuthContext } from '../src/contracts/auth.js';
import type { Queryable, QueryResultRow } from '../src/db/types.js';
import { CLOUD_EXPORT_FORMATS, handleProjectExport, trackExport, type ExportDependencies } from '../src/export/http.js';
import type { ShelfFile } from '../src/shelf/client.js';
import { createMockAuthorizeDesign } from './helpers/fake-auth.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

async function fixture(
  t: TestContext,
  files: ShelfFile[] = [{ path: 'index.html', data: 'hello' }],
  trackExport?: ExportDependencies['trackExport'],
) {
  const shelf = createMemoryShelf();
  const { projectId } = await shelf.createProject({ title: 'test', requestId: 'init', scopePath: 'team', files });
  const project = {
    project_id: 'design', workspace_id: 'team', owner_member_id: 'owner', scenario: 'deck',
    title: '设计 "A"/\r\n', visibility: 'team', project_mode: 'editable',
    head_revision: '1', shelf_project_id: projectId, entry_path: 'index.html', deleted_at: null,
  };
  const context: DesignAuthContext = {
    workspaceId: 'team', workspaceMemberId: 'member', appUserId: 'user', workspaceType: 'team',
    role: 'member', effectiveWriteAccess: 'writable', membershipVersion: null,
  };
  const queries: string[] = [];
  const db: Queryable = {
    async query<R extends QueryResultRow>(sql: string, args?: readonly unknown[]) {
      queries.push(sql);
      assert.match(sql, /^SELECT /);
      let rows: unknown[];
      if (sql.includes('FROM design_project_versions')) {
        assert.match(sql, /project_id = \$1 AND version_id = \$2/);
        rows = args?.[0] === 'design' && args[1] === 'v1' ? [{ shelf_revision: '1' }] : [];
      } else {
        assert.match(sql, /FROM design_projects WHERE project_id = \$1 AND workspace_id = \$2 AND deleted_at IS NULL/);
        rows = args?.[0] === project.project_id && args[1] === project.workspace_id ? [{ ...project }] : [];
      }
      return { rows: rows as R[], rowCount: rows.length };
    },
  };
  const authorizeDesign = t.mock.fn(createMockAuthorizeDesign(context));
  const create = t.mock.method(shelf, 'createProject');
  const commit = t.mock.method(shelf, 'commit');
  const list = t.mock.method(shelf, 'listFiles');
  const read = t.mock.method(shelf, 'readFileStream');
  const deps = { workspaceId: 'team', db, shelf, authorizeDesign, ...(trackExport && { trackExport }) };
  const server = createServer(async (req, res) => {
    if (!await handleProjectExport(req, res, deps)) {
      res.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const address = server.address();
  assert(address && typeof address !== 'string');
  const url = 'http://127.0.0.1:' + address.port + '/api/design/projects/design/export?';
  const get = (query: string) => fetch(url + query);
  async function save() {
    const { revision } = await shelf.commit({
      projectId, baseRevision: '1', requestId: 'save',
      puts: files.map(({ path }) => ({ path, data: 'changed' })),
    });
    project.head_revision = revision;
  }
  return { get, save, context, project, queries, create, commit, list, read, authorizeDesign, shelf, projectId };
}

async function failure(response: Response, status: number, code: string) {
  assert.equal(response.status, status);
  assert.equal((await response.json()).error.code, code);
}

function captureExports(t: TestContext, env: NodeJS.ProcessEnv = {
  APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai', APP_TRACKING_ENV: 'test', APP_TRACKING_TEST_RUN_ID: crypto.randomUUID(),
}) {
  const originalFetch = globalThis.fetch;
  const calls: { url: string; authorization: string | null; body: {
    spmA: number | string;
    scope_id?: string;
    batch: {
      event: string;
      context: { environment: string };
      identity: { user_id: string | null };
      properties: Record<string, unknown>;
    }[];
  } }[] = [];
  const sent = new EventTarget();
  const track: NonNullable<ExportDependencies['trackExport']> = input => trackExport(input, env);
  t.mock.method(globalThis, 'fetch', async (url: string | URL, init?: RequestInit) => {
    if (String(url).startsWith('http://127.0.0.1:')) return originalFetch(url, init);
    calls.push({ url: String(url), authorization: new Headers(init?.headers).get('authorization'), body: JSON.parse(String(init?.body)) });
    sent.dispatchEvent(new Event('sent'));
    return Response.json({ results: [{ status: 'accepted' }] });
  });
  const event = async (count: number) => {
    if (calls.length < count) await once(sent, 'sent', { signal: AbortSignal.timeout(2000) });
    assert.equal(calls.length, count);
    const { url, body } = calls[count - 1]!;
    assert.equal(url, 'https://tracert-analytics.com/t/events');
    assert.equal(body.spmA, 3);
    assert.equal(body.batch.length, 1);
    assert.equal(body.batch[0]!.event, 'export_finished');
    const props = body.batch[0]!.properties;
    assert.equal(body.batch[0]!.identity.user_id, props.account_id);
    assert.equal(props.schema_version, 2);
    assert.equal(props.env, env.APP_TRACKING_ENV);
    assert.equal(props.test_run_id, props.env === 'test' ? env.APP_TRACKING_TEST_RUN_ID : undefined);
    assert.equal(props.emitter, 'server');
    assert.equal(props.studio, 'design');
    assert.equal(props.caller, 'user');
    assert.equal(props.attempt_no, 1);
    assert.ok(typeof props.duration_ms === 'number' && props.duration_ms >= 0);
    return props;
  };
  return { track, event, env, calls };
}

const completedExport = {
  workId: 'design', scenario: 'deck', format: 'html', actor: undefined,
  startedMs: 1000, finishedMs: 1100, outcome: 'success',
} as const;

test('standalone tracking reports skips, invalid events and delivery failures without retrying', async t => {
  const env = { TRACERT_ENABLED: 'true', APP_TRACKING_ENV: 'test', APP_TRACKING_TEST_RUN_ID: crypto.randomUUID() };
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({ results: [{ status: 'accepted' }] }));
  assert.equal(await trackExport(completedExport, { ...env, DO_NOT_TRACK: '1' }), 'skipped');
  assert.equal(await trackExport(completedExport, { ...env, TRACERT_SPMA: 'x'.repeat(257) }), 'invalid');
  assert.equal(send.mock.callCount(), 0);
  assert.equal(await trackExport(completedExport, env), 'sent');
  send.mock.mockImplementation(async () => Response.json({ results: [{ status: 'rejected' }] }));
  assert.equal(await trackExport(completedExport, env), 'invalid');
  send.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  await assert.rejects(trackExport(completedExport, env), /delivery failed/);
  send.mock.mockImplementation(async () => { throw new Error('offline'); });
  await assert.rejects(trackExport(completedExport, env), /delivery failed/);
  assert.equal(send.mock.callCount(), 4);
});

test('unconfigured standalone exports succeed without sending identifiers to any collector', async t => {
  const { track, calls, env } = captureExports(t, { NODE_ENV: 'production', APP_PUBLIC_ORIGIN: 'https://studio.example.test' });
  const sender = t.mock.fn(track);
  const f = await fixture(t, undefined, sender);
  assert.equal(await (await f.get('format=html')).text(), 'hello');
  await sender.mock.calls[0]!.result;
  Object.assign(env, {
    APP_TRACERT_ENDPOINT: ' ', TRACERT_ENDPOINT: '', LENS_TRACERT_ENDPOINT: '  ',
    TRACERT_API_HOST: ' ', LENS_TRACERT_API_HOST: '', LENS_ENVIRONMENT: 'prod', APP_TRACKING_ENV: 'production',
  });
  assert.equal((await f.get('format=zip')).status, 200);
  assert.equal(sender.mock.callCount(), 2);
  await sender.mock.calls[1]!.result;
  for (const origin of ['', 'https://open-design.ai.example.test', 'http://open-design.ai',
    'https://open-design.ai@studio.example.test', 'https://open-design.app']) {
    env.APP_PUBLIC_ORIGIN = origin;
    await track(completedExport);
  }
  assert.equal(calls.length, 0);
});

test('a configured wildcard only permits HTTPS subdomains of its exact suffix', async t => {
  const { track, calls, env } = captureExports(t, { APP_TRACKING_PROD_HOSTS: '*.example.test' });
  for (const origin of ['https://example.test', 'https://lookalikeexample.test', 'http://studio.example.test']) {
    env.APP_PUBLIC_ORIGIN = origin;
    await track(completedExport);
  }
  assert.equal(calls.length, 0);
});

test('production hosts authorize the default collector and infer production', async t => {
  const { calls } = captureExports(t);
  for (const env of [
    { LENS_ENVIRONMENT: 'prod', APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai' },
    { NODE_ENV: 'production', APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai' },
    { NODE_ENV: 'production', APP_PUBLIC_ORIGIN: 'https://open-design.ai' },
    { NODE_ENV: 'production', APP_PUBLIC_ORIGIN: 'https://cloud.open-design.ai' },
    { APP_PUBLIC_ORIGIN: 'https://studio.example.test', APP_TRACKING_PROD_HOSTS: '*.example.test' },
    {
      APP_PUBLIC_ORIGIN: 'https://example.test',
      APP_MERGED_SITE_ORIGIN: 'https://example.test, https://studio.example.test',
      APP_TRACKING_PROD_HOSTS: '*.example.test',
    },
    { APP_MERGED_SITE_ORIGIN: 'https://host.example.test', APP_TRACKING_PROD_HOSTS: 'other.example.test,host.example.test' },
  ]) {
    await trackExport(completedExport, env);
    assert.equal(calls.length, 1);
    const { url, body, authorization } = calls.shift()!;
    assert.equal(url, 'https://tracert-analytics.com/t/events');
    assert.equal(authorization, null);
    assert.equal(body.spmA, 3);
    assert.equal(body.batch[0]!.context.environment, 'prod');
    assert.equal(body.batch[0]!.properties.env, 'production');
  }
});

test('non-production origins require opt-in and infer test even in production containers', async t => {
  const { calls } = captureExports(t);
  for (const host of [
    'test.open-design.ai', 'staging.open-design.ai', 'apps-test.open-design.ai',
    'new.cloud.open-design.ai', 'studio.example.test',
  ]) {
    const env = { NODE_ENV: 'production', APP_PUBLIC_ORIGIN: 'https://' + host };
    await trackExport(completedExport, env);
    assert.equal(calls.length, 0, host);
    for (const settings of [
      { TRACERT_ENABLED: 'true' },
      { APP_TRACERT_ENDPOINT: 'https://app.example.test/events' },
      { TRACERT_ENDPOINT: 'https://standalone.example.test/events' },
    ]) {
      await trackExport(completedExport, { ...env, ...settings });
      assert.equal(calls.length, 1, host);
      const event = calls.shift()!.body.batch[0]!;
      assert.equal(event.context.environment, 'test', host);
      assert.equal(event.properties.env, 'test', host);
    }
  }
});

test('standalone credentials follow only the standalone collector, never APP or the public fallback', async t => {
  const { calls, env } = captureExports(t);
  const app = 'https://app.example.test/events';
  const standalone = 'https://standalone.example.test';
  for (const credentials of [
    { TRACERT_WRITE_KEY: 'standalone-key', TRACERT_SCOPE_ID: 'export-team' },
    { LENS_TRACERT_WRITE_KEY: 'standalone-key', LENS_SCOPE_ID: 'export-team' },
  ]) {
    const settings = { ...env, ...credentials, APP_TRACERT_ENDPOINT: app };
    for (const route of ['TRACERT_ENDPOINT', 'LENS_TRACERT_ENDPOINT', 'TRACERT_API_HOST', 'LENS_TRACERT_API_HOST']) {
      const url = route.endsWith('API_HOST') ? standalone + '/t/events' : standalone + '/ingest';
      await trackExport(completedExport, { ...settings, [route]: standalone + '/ingest' });
      assert.equal(calls.length, 1, route);
      const call = calls.shift()!;
      assert.equal(call.url, url);
      assert.equal(call.authorization, 'Bearer standalone-key');
      assert.equal(call.body.scope_id, 'export-team');
    }
    await trackExport(completedExport, settings);
    await trackExport(completedExport, { ...env, ...credentials });
    assert.deepEqual(calls.map(call => call.url), [app, 'https://tracert-analytics.com/t/events']);
    for (const call of calls.splice(0)) {
      assert.equal(call.authorization, null);
      assert.equal(call.body.scope_id, undefined);
      assert.equal(JSON.stringify(call.body).includes('standalone-key'), false);
    }
  }
});

test('explicit collectors use the standalone API routing, authentication, scope and environment precedence', async t => {
  const { calls } = captureExports(t);
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'production', APP_PUBLIC_ORIGIN: 'https://studio.example.test', APP_TRACKING_TEST_RUN_ID: crypto.randomUUID(),
    LENS_TRACERT_API_HOST: 'https://lens.example/base', LENS_TRACERT_SPMA: 'export-site',
    LENS_TRACERT_WRITE_KEY: ' lens-key ', TRACERT_SCOPE_ID: 'team_1',
  };
  async function expectCollector(url: string, key: string, scope: string, production: boolean) {
    await trackExport(completedExport, env);
    assert.equal(calls.length, 1);
    const call = calls.shift()!;
    assert.equal(call.url, url);
    assert.equal(call.authorization, 'Bearer ' + key);
    assert.equal(JSON.stringify(call.body).includes(key), false);
    assert.equal(call.body.scope_id, scope);
    assert.equal(call.body.spmA, 'export-site');
    assert.equal(call.body.batch.length, 1);
    const { context, properties } = call.body.batch[0]!;
    assert.equal(context.environment, production ? 'prod' : 'test');
    assert.equal(properties.env, production ? 'production' : 'test');
    assert.equal(properties.test_run_id, production ? undefined : env.APP_TRACKING_TEST_RUN_ID);
  }
  await expectCollector('https://lens.example/t/events', 'lens-key', 'team_1', false);
  env.TRACERT_API_HOST = 'https://api.example:8443/base';
  env.TRACERT_WRITE_KEY = 'api-key';
  env.LENS_SCOPE_ID = 'tenant-A.v2';
  env.LENS_ENVIRONMENT = 'test';
  await expectCollector('https://api.example:8443/t/events', 'api-key', 'tenant-A.v2', false);
  env.LENS_TRACERT_ENDPOINT = 'https://private.example/ingest';
  env.TRACERT_ENVIRONMENT = 'prod';
  await expectCollector('https://private.example/ingest', 'api-key', 'tenant-A.v2', true);
  env.TRACERT_ENDPOINT = 'https://collector.example/events';
  delete env.TRACERT_ENVIRONMENT;
  delete env.LENS_ENVIRONMENT;
  await expectCollector('https://collector.example/events', 'api-key', 'tenant-A.v2', false);
  env.TRACERT_ENDPOINT = 'http://collector.example.test:8080/events';
  env.TRACERT_ENVIRONMENT = 'staging';
  await expectCollector('http://collector.example.test:8080/events', 'api-key', 'tenant-A.v2', false);
});

test('invalid explicit settings and opt-outs never fall back to the public or unscoped collector', async t => {
  const { calls, env } = captureExports(t);
  for (const overrides of [
    { APP_TRACERT_ENDPOINT: 'http://collector.example' },
    { APP_TRACERT_ENDPOINT: 'https://app.example.test/events', TRACERT_ENDPOINT: 'ftp://invalid.example.test' },
    { TRACERT_API_HOST: 'ftp://collector.example' }, { LENS_TRACERT_API_HOST: '/relative' },
    { TRACERT_ENDPOINT: 'https://collector.example/?x=1', TRACERT_API_HOST: 'https://api.example' },
    { LENS_TRACERT_ENDPOINT: 'https://user@collector.example' },
    { LENS_SCOPE_ID: 'bad scope', TRACERT_SCOPE_ID: 'valid' }, { TRACERT_SCOPE_ID: 's'.repeat(129) },
    { TRACERT_WRITE_KEY: 'bad\nkey', LENS_TRACERT_WRITE_KEY: 'valid' }, { LENS_TRACERT_WRITE_KEY: 'w'.repeat(513) },
    { TRACERT_ENABLED: 'false', TRACERT_ENDPOINT: 'https://collector.example' },
    { TRACERT_ENABLED: '0' }, { APP_TELEMETRY: 'off' }, { DO_NOT_TRACK: '1' },
  ]) {
    await trackExport(completedExport, { ...env, ...overrides });
  }
  assert.equal(calls.length, 0);
});

test('empty or whitespace Tracert overrides preserve the hosted default collector and site', async t => {
  const { track, event, env } = captureExports(t);
  env.LENS_TRACERT_ENDPOINT = '  ';
  env.LENS_TRACERT_SPMA = '';
  env.TRACERT_ENDPOINT = '';
  env.TRACERT_SPMA = '  ';
  await track(completedExport);
  await event(1);
  env.TRACERT_ENDPOINT = '  ';
  env.TRACERT_SPMA = '';
  await track(completedExport);
  await event(2);
});

test('standalone routes take precedence while APP overrides the site and environment', async t => {
  const { track, calls, env } = captureExports(t);
  async function expectExport(url: string, spmA: number, environment: 'production' | 'test') {
    await track(completedExport);
    assert.equal(calls.length, 1);
    const call = calls.shift()!;
    assert.equal(call.url, url);
    assert.equal(call.body.spmA, spmA);
    assert.equal(call.body.batch.length, 1);
    const { event, context, properties } = call.body.batch[0]!;
    assert.equal(event, 'export_finished');
    assert.equal(context.environment, environment === 'production' ? 'prod' : 'test');
    assert.equal(properties.env, environment);
    assert.equal(properties.test_run_id, environment === 'test' ? env.APP_TRACKING_TEST_RUN_ID : undefined);
  }
  env.NODE_ENV = 'production';
  env.APP_PUBLIC_ORIGIN = 'https://open-design.ai/studio';
  env.APP_TRACKING_ENV = ' ';
  env.TRACERT_ENVIRONMENT = '';
  env.TRACERT_ENDPOINT = '  ';
  env.TRACERT_SPMA = '';
  env.LENS_ENVIRONMENT = '  ';
  await expectExport('https://tracert-analytics.com/t/events', 3, 'production');

  delete env.NODE_ENV;
  env.LENS_ENVIRONMENT = ' prod ';
  env.LENS_TRACERT_ENDPOINT = ' /lens/events ';
  env.LENS_TRACERT_SPMA = ' 5 ';
  await expectExport('https://open-design.ai/lens/events', 5, 'production');
  env.LENS_ENVIRONMENT = 'test';
  await expectExport('https://open-design.ai/lens/events', 5, 'test');

  env.TRACERT_ENVIRONMENT = ' PROD ';
  env.TRACERT_ENDPOINT = 'https://collector.example/events';
  env.TRACERT_SPMA = '7';
  env.APP_TRACERT_ENDPOINT = '';
  env.APP_TRACERT_SPM_A = ' ';
  await expectExport('https://collector.example/events', 7, 'production');

  env.APP_TRACKING_ENV = 'test';
  env.APP_TRACERT_ENDPOINT = '/app/events';
  env.APP_TRACERT_SPM_A = '9';
  await expectExport('https://collector.example/events', 9, 'test');
});

test('relative Tracert and APP endpoints use the public origin', async t => {
  const { track, calls, env } = captureExports(t);
  env.APP_PUBLIC_ORIGIN = 'https://open-design.ai/studio';
  env.TRACERT_ENDPOINT = ' /collector ';
  env.TRACERT_SPMA = ' 7 ';
  await track(completedExport);
  delete env.TRACERT_ENDPOINT;
  env.APP_TRACERT_ENDPOINT = '/t/events';
  env.APP_TRACERT_SPM_A = '3';
  await track(completedExport);
  assert.deepEqual(calls.map(({ url, body }) => [url, body.spmA, body.batch[0]?.event]), [
    ['https://open-design.ai/collector', 7, 'export_finished'],
    ['https://open-design.ai/t/events', 3, 'export_finished'],
  ]);
});

test('relative Tracert endpoints require a valid public origin and cannot switch hosts', async t => {
  const { track, calls, env } = captureExports(t);
  env.APP_TRACERT_ENDPOINT = '/t/events';
  delete env.APP_PUBLIC_ORIGIN;
  await track(completedExport);
  env.APP_PUBLIC_ORIGIN = 'http://open-design.ai';
  await track(completedExport);
  env.APP_PUBLIC_ORIGIN = 'https://open-design.ai';
  env.APP_TRACERT_ENDPOINT = '//other.example/t/events';
  await track(completedExport);
  env.APP_TRACERT_ENDPOINT = '/\\other.example/t/events';
  await track(completedExport);
  assert.equal(calls.length, 0);
});

test('invalid test run IDs are omitted in test deployments and cannot enable automated test traffic', async t => {
  const { track, calls, env } = captureExports(t);
  env.APP_TRACKING_TEST_RUN_ID = 'invalid';
  await track(completedExport);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.body.batch[0]!.properties.test_run_id, undefined);
  env.NODE_ENV = 'test';
  await track(completedExport);
  assert.equal(calls.length, 1);
  env.APP_TRACKING_TEST_RUN_ID = crypto.randomUUID();
  await track(completedExport);
  assert.equal(calls[1]!.body.batch[0]!.properties.test_run_id, env.APP_TRACKING_TEST_RUN_ID);
});

test('HTML and ZIP send one Tracert export_finished each, with or without PostHog configured', async t => {
  const { track, event, env } = captureExports(t);
  const f = await fixture(t, undefined, track);
  assert.equal(await (await f.get('format=html')).text(), 'hello');
  const html = await event(1);
  assert.equal(html.work_id, 'design');
  assert.equal(html.work_type, 'ppt');
  assert.equal(html.account_id, 'user');
  assert.equal(html.workspace_id, 'team');
  assert.equal(html.format, 'html_bundle');
  assert.equal(html.outcome, 'success');
  assert.equal(html.failure_code, undefined);

  env.APP_TRACKING_ENV = 'production';
  assert.equal((await f.get('format=zip')).status, 200);
  assert.equal((await event(2)).outcome, 'success');


  env.APP_POSTHOG_TOKEN = 'phc_unused';
  env.APP_TRACKING_ENABLED = 'true';
  f.project.scenario = 'mobile-app';
  assert.equal((await f.get('format=zip')).status, 200);
  const zip = await event(3);
  assert.equal(zip.work_type, 'prototype');
  assert.equal(zip.format, 'source_zip');
  assert.equal(zip.outcome, 'success');
  assert.notEqual(zip.export_id, html.export_id);
});

test('export failures retain their HTTP status and use the gateway failure dimensions', async t => {
  const { track, event } = captureExports(t);
  const f = await fixture(t, undefined, track);
  f.project.scenario = 'design';
  f.shelf.listFiles = async () => { throw new Error('private shelf error'); };
  let count = 0;
  for (const [query, status, code, stage, reason, category] of [
    ['format=zip', 403, 'WORKSPACE_FORBIDDEN', 'validation', 'entitlement_required', 'user'],
    ['format=html&versionId=missing', 404, 'VERSION_NOT_FOUND', 'validation', 'invalid_project', 'user'],
    ['format=html&filePath=../x', 400, 'INVALID_ARGUMENT', 'validation', 'invalid_project', 'user'],
    ['format=zip', 503, 'SHELF_UNAVAILABLE', 'package', 'package_failed', 'infra'],
  ] as const) {
    f.context.workspaceId = status === 403 ? 'other' : 'team';
    await failure(await f.get(query), status, code);
    const props = await event(++count);
    assert.equal(props.outcome, 'failure');
    assert.equal(props.work_type, 'design');
    assert.deepEqual([props.failure_stage, props.failure_code, props.failure_category], [stage, reason, category]);
    assert.doesNotMatch(JSON.stringify(props), /private shelf error|filePath/);
  }
  f.project.visibility = 'private';
  await failure(await f.get('format=zip'), 404, 'PROJECT_NOT_FOUND');
  const hidden = await event(++count);
  assert.equal(hidden.failure_code, 'invalid_project');
  assert.ok(!hidden.account_id);
});

test('throwing, rejecting or stalled tracking cannot change or delay export responses', { timeout: 3000 }, async t => {
  const track = t.mock.fn(() => { throw new Error('tracking failure'); });
  const f = await fixture(t, undefined, track);
  assert.equal(await (await f.get('format=html')).text(), 'hello');
  await failure(await f.get('format=html&filePath=../x'), 400, 'INVALID_ARGUMENT');
  assert.equal(track.mock.callCount(), 2);

  const rejecting = await fixture(t, undefined, async () => { throw new Error('rejected'); });
  assert.equal((await rejecting.get('format=zip')).status, 200);
  const stalled = await fixture(t, undefined, () => new Promise<never>(() => {}));
  assert.equal(await (await stalled.get('format=html')).text(), 'hello');
});

test('an interrupted ZIP stream reports one packaging failure even after sending headers', async t => {
  const { track, event } = captureExports(t);
  const f = await fixture(t, undefined, track);
  const read = f.shelf.readFileStream;
  f.shelf.readFileStream = async input => {
    const file = await read.call(f.shelf, input);
    assert.equal(file.status, 'ok');
    return { ...file, stream: new ReadableStream<Uint8Array>({ start(controller) { controller.close(); } }) };
  };
  await assert.rejects(async () => (await f.get('format=zip')).arrayBuffer());
  const props = await event(1);
  assert.equal(props.outcome, 'failure');
  assert.equal(props.failure_code, 'package_failed');
});

test('only HTML and ZIP are offered, format validation precedes all lookups', async t => {
  assert.deepEqual(CLOUD_EXPORT_FORMATS, ['html', 'zip']);
  const track = t.mock.fn(() => 'sent' as const);
  const f = await fixture(t, undefined, track);
  for (const query of ['', 'format=', 'format=pptx', 'format=opendesign', 'format=zip&format=pdf', 'format=html&format=html']) {
    await failure(await f.get(query), 400, 'INVALID_ARGUMENT');
  }
  assert.equal(track.mock.callCount(), 0);
  assert.equal(f.queries.length, 0);
  assert.equal(f.list.mock.callCount(), 0);
  assert.equal(f.read.mock.callCount(), 0);
});

test('team readers, frozen members and private owners export without writes', async t => {
  const f = await fixture(t);
  for (const access of ['writable', 'read_only'] as const) {
    f.context.effectiveWriteAccess = access;
    for (const format of CLOUD_EXPORT_FORMATS) {
      const res = await f.get('format=' + format);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'private, no-store, no-transform');
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-export-revision'), '1');
      assert.equal(res.headers.get('content-type'), format === 'zip' ? 'application/zip' : 'text/html; charset=utf-8');
      const disposition = res.headers.get('content-disposition')!;
      assert.match(disposition, /^attachment; filename="[A-Za-z0-9._ -]+"; filename\*=UTF-8''%E8%AE%BE%E8%AE%A1/);
      assert.ok(disposition.endsWith('.' + format));
      await res.arrayBuffer();
    }
  }
  f.project.visibility = 'private';
  await failure(await f.get('format=html'), 404, 'PROJECT_NOT_FOUND');
  f.context.workspaceMemberId = 'owner';
  assert.equal(await (await f.get('format=html')).text(), 'hello');
  f.project.workspace_id = 'other';
  await failure(await f.get('format=zip'), 404, 'PROJECT_NOT_FOUND');
  assert.equal(f.authorizeDesign.mock.callCount(), 6);
  for (const call of f.authorizeDesign.mock.calls) assert.equal(call.arguments[0].operation, 'project.export');
  assert.equal(f.queries.length, 7);
  assert.equal(f.create.mock.callCount(), 0);
  assert.equal(f.commit.mock.callCount(), 0);
});

test('archived ZIP always available, HTML requires a valid entry', async t => {
  const f = await fixture(t, [{ path: 'page.html', data: 'archived' }]);
  f.project.project_mode = 'archived';
  f.context.effectiveWriteAccess = 'read_only';
  assert.equal((await f.get('format=zip')).status, 200);
  await failure(await f.get('format=html'), 400, 'INVALID_ARGUMENT');
  assert.equal(await (await f.get('format=html&filePath=page.html')).text(), 'archived');
  f.project.project_mode = 'editable';
  await failure(await f.get('format=html'), 404, 'NOT_FOUND');
  for (const path of ['../page.html', '/page.html', 'file.js', 'C:\\page.html']) {
    await failure(await f.get('format=html&filePath=' + encodeURIComponent(path)), 400, 'INVALID_ARGUMENT');
  }
});

test('version is project-scoped, pinned and mapped to 410 on manifest or file GC', async t => {
  const f = await fixture(t);
  await f.save();
  await failure(await f.get('format=zip&versionId=no'), 404, 'VERSION_NOT_FOUND');
  const old = await f.get('format=html&versionId=v1');
  assert.equal(old.headers.get('x-export-revision'), '1');
  assert.equal(await old.text(), 'hello');
  const list = f.shelf.listFiles;
  f.shelf.listFiles = async input => {
    const page = await list.call(f.shelf, input);
    f.shelf.purgeRevision(f.projectId, '1');
    return page;
  };
  await failure(await f.get('format=zip&versionId=v1'), 410, 'REVISION_GC_PURGED');
  await failure(await f.get('format=html&versionId=v1'), 410, 'REVISION_GC_PURGED');
});

// Independent bitwise CRC and central-directory driven extraction for Store entries.
function checksum(bytes: Buffer) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

function extract(zip: Buffer) {
  const u32 = (at: number) => zip.readUInt32LE(at);
  const u16 = (at: number) => zip.readUInt16LE(at);
  const end = zip.length - 22;
  assert.equal(u32(end), 0x06054b50);
  const count = u16(end + 10);
  assert.equal(u16(end + 8), count);
  const start = u32(end + 16);
  assert.equal(start + u32(end + 12), end);
  let central = start;
  let next = 0;
  const result = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    assert.equal(u32(central), 0x02014b50);
    const local = u32(central + 42);
    assert.equal(local, next);
    assert.equal(u32(local), 0x04034b50);
    assert.equal(u16(local + 6), 0x0808);
    assert.equal(u16(central + 8), 0x0808);
    assert.equal(u16(local + 8), 0);
    assert.equal(u16(central + 10), 0);
    const length = u16(central + 28);
    assert.equal(u16(local + 26), length);
    const name = zip.toString('utf8', central + 46, central + 46 + length);
    assert.equal(zip.toString('utf8', local + 30, local + 30 + length), name);
    const size = u32(central + 24);
    assert.equal(u32(central + 20), size);
    const data = local + 30 + length + u16(local + 28);
    const payload = zip.subarray(data, data + size);
    const descriptor = data + size;
    assert.equal(u32(descriptor), 0x08074b50);
    assert.equal(u32(descriptor + 4), checksum(payload));
    assert.equal(u32(central + 16), u32(descriptor + 4));
    assert.equal(u32(descriptor + 8), size);
    assert.equal(u32(descriptor + 12), size);
    result.set(name, payload);
    next = descriptor + 16;
    central += 46 + length + u16(central + 30) + u16(central + 32);
  }
  assert.equal(central, end);
  assert.equal(next, start);
  return result;
}

test('paginated ZIP extracts UTF-8 names and multi-chunk binary data across a concurrent save', async t => {
  const files = [
    { path: 'a/图片.png', data: randomBytes(256123) },
    { path: 'empty', data: Buffer.alloc(0) },
    { path: 'index.html', data: Buffer.from('old') },
  ];
  const f = await fixture(t, files);
  const list = f.shelf.listFiles;
  f.shelf.listFiles = input => list.call(f.shelf, { ...input, limit: 1 });
  const read = f.shelf.readFileStream;
  f.shelf.readFileStream = async input => {
    const file = await read.call(f.shelf, input);
    if (input.path === files[0]!.path) await f.save();
    return file;
  };
  const res = await f.get('format=zip');
  assert.equal(res.headers.get('transfer-encoding'), 'chunked');
  assert.equal(res.headers.get('x-export-revision'), '1');
  const extracted = extract(Buffer.from(await res.arrayBuffer()));
  assert.equal(extracted.size, files.length);
  for (const file of files) assert.deepEqual(extracted.get(file.path), file.data);
  assert.equal(f.list.mock.callCount(), 3);
  assert.equal(f.read.mock.callCount(), 3);
  for (const call of [...f.list.mock.calls, ...f.read.mock.calls]) assert.equal(call.arguments[0].revision, '1');
});

test('disconnect during the first ZIP entry aborts Shelf before the next file opens', { timeout: 5000 }, async t => {
  const { track, event } = captureExports(t);
  const f = await fixture(t, [{ path: 'a', data: 'first' }, { path: 'b', data: 'next' }], track);
  let aborted!: () => void;
  const cancelled = new Promise<void>(resolve => { aborted = resolve; });
  const read = f.shelf.readFileStream;
  f.shelf.readFileStream = async input => {
    const file = await read.call(f.shelf, input);
    assert.equal(file.status, 'ok');
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Buffer.from('fir'));
        input.signal!.addEventListener('abort', () => {
          controller.error(input.signal!.reason);
          aborted();
        });
      },
    });
    return { ...file, stream };
  };
  const res = await f.get('format=zip');
  const reader = res.body!.getReader();
  let received = 0;
  while (received < 34) received += (await reader.read()).value!.length;
  await reader.cancel();
  await cancelled;
  assert.equal((await event(1)).outcome, 'cancelled');
  assert.equal(f.read.mock.callCount(), 1);
});

test('standalone HTML pins referenced assets, resolves nested CSS and skips unrelated data', async t => {
  const page = `<link href="styles/sub/app.css" rel="stylesheet">
    <script type="module" src="./app.js"></script>
    <img src="photo.png?v=1"><source src='photo.png'>
    <video poster=photo.png></video><link rel="icon" href="photo.png">
    <script src="https://example.org/a.js"></script><img src="//cdn.example.org/image">
    <img src="data:image/png;base64,AA=="><img src="absent.png">
    <!-- <img src="large.png"> -->`;
  const f = await fixture(t, [
    { path: 'index.html', data: page },
    { path: 'app.js', data: 'const msg = "</ScRiPt><img src=large.png>";' },
    { path: 'styles/sub/app.css', data: 'a{background:url(../img/logo.svg)}b{src:url("./a.woff2")}' },
    { path: 'styles/img/logo.svg', data: '<svg/>' },
    { path: 'styles/sub/a.woff2', data: 'font' },
    { path: 'photo.png', data: 'photo' },
    { path: 'large.png', data: Buffer.alloc(5 * 1024 * 1024) },
  ]);
  const read = f.shelf.readFileStream;
  f.shelf.readFileStream = async input => {
    const file = await read.call(f.shelf, input);
    if (input.path === 'index.html') await f.save();
    return file;
  };
  const res = await f.get('format=html');
  assert.equal(res.headers.get('x-export-revision'), '1');
  const html = await res.text();
  assert.ok(html.includes('<style data-inlined="styles/sub/app.css">'));
  assert.ok(html.includes('url("data:image/svg+xml;base64,PHN2Zy8+")'));
  assert.ok(html.includes('url("data:font/woff2;base64,Zm9udA==")'));
  assert.ok(html.includes('<script type="module" data-inlined="./app.js">const msg = "<\\/ScRiPt>'));
  assert.equal(html.split('data:image/png;base64,cGhvdG8=').length - 1, 4);
  assert.ok(html.includes('<script src="https://example.org/a.js"></script>'));
  assert.ok(html.includes('<img src="//cdn.example.org/image">'));
  assert.ok(html.includes('<img src="data:image/png;base64,AA=="><img src="absent.png">'));
  assert.deepEqual(f.read.mock.calls.map(call => call.arguments[0].path),
    ['index.html', 'styles/sub/app.css', 'styles/img/logo.svg', 'styles/sub/a.woff2', 'app.js', 'photo.png']);
  for (const call of [...f.list.mock.calls, ...f.read.mock.calls]) assert.equal(call.arguments[0].revision, '1');
});

test('nested stylesheet imports keep media conditions and resolve their own URLs', async t => {
  const f = await fixture(t, [
    { path: 'pages/main.html', data: '<link rel="stylesheet" href="../css/base.css">' },
    { path: 'css/base.css', data: '@import url("theme/colors.css") screen;' },
    { path: 'css/theme/colors.css', data: '@import "../base.css";p{background:url(./logo.png)}' },
    { path: 'css/theme/logo.png', data: 'image' },
  ]);
  f.project.entry_path = 'pages/main.html';
  const html = await (await f.get('format=html')).text();
  const match = html.match(/@import url\("data:text\/css;base64,([^"]+)"\) screen;/);
  assert.ok(match);
  const nested = Buffer.from(match[1]!, 'base64').toString();
  assert.ok(nested.includes('url("data:image/png;base64,aW1hZ2U=")'));
  assert.equal(f.read.mock.callCount(), 4);
});

test('HTML export inlines referenced project data.json for offline live dashboards', async t => {
  const f = await fixture(t, [
    { path: 'index.html', data: '<!doctype html><html><head><title>Dash</title></head><body><script>fetch("./data.json")</script></body></html>' },
    { path: 'data.json', data: '{"gmv":653000000,"note":"</script>"}' },
    { path: 'unused.json', data: '{"secret":true}' },
  ]);
  const res = await f.get('format=html');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes('data-od-inlined-data="1"'));
  assert.ok(html.includes('653000000'));
  assert.ok(!html.includes('</script>"}'));
  assert.ok(html.includes('\\u003c/script>'));
  assert.ok(!html.includes('unused.json'));
});

test('HTML export bundles local ES modules referenced via static/dynamic imports and author importmap', async t => {
  const f = await fixture(t, [
    {
      path: 'index.html',
      data: '<!doctype html><html><head><script type="importmap">{"imports":{"three":"./assets/three.module.js"}}</script></head><body><script type="module" src="./assets/app.js"></script></body></html>',
    },
    {
      path: 'assets/app.js',
      data: 'import { scale } from "./math.js";\nasync function boot(){ const T = await import("./three.module.js"); return [scale, T]; }',
    },
    {
      path: 'assets/math.js',
      data: 'import { base } from "./sub/const.mjs";\nexport const scale = base * 2;',
    },
    {
      path: 'assets/sub/const.mjs',
      data: 'export const base = 21; // </script>',
    },
    {
      path: 'assets/three.module.js',
      data: 'export const REVISION = "160";',
    },
  ]);
  const res = await f.get('format=html');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'private, no-store, no-transform');
  const html = await res.text();
  assert.ok(html.includes('data-od-inlined-module-map="1"'));
  assert.ok(html.includes('@od-local/assets/math.js'));
  assert.ok(html.includes('@od-local/assets/three.module.js'));
  assert.ok(html.includes('@od-local/assets/sub/const.mjs'));
  assert.ok(html.includes('"three":"@od-local/assets/three.module.js"'));
  assert.ok(!html.includes('// </script>'));
  assert.ok(html.includes('\\u003c/script>'));
  assert.ok(html.indexOf('data-od-inlined-module-map="1"') < html.indexOf('data-inlined="./assets/app.js"'));
});

test('HTML export injects fixed-dimension 16:9 deck stage centering guard only for fixed-pixel decks', async t => {
  const f = await fixture(t, [
    {
      path: 'index.html',
      data: '<!doctype html><html><head><style>#stage{width:1920px;height:1080px}</style></head><body><div id="stage"><section class="slide">1</section><section class="slide">2</section></div></body></html>',
    },
  ]);
  const deckHtml = await (await f.get('format=html')).text();
  assert.ok(deckHtml.includes('data-od-export-stage-fit="1"'));
  assert.ok(deckHtml.indexOf('data-od-export-stage-fit="1"') < deckHtml.indexOf('</body>'));

  const poster = await fixture(t, [
    {
      path: 'index.html',
      data: '<!doctype html><html><head><style>body{overflow:hidden;display:grid;place-items:center}.stage{width:1080px;height:1440px}</style></head><body><div class="stage" id="stage"><h1>Poster</h1></div></body></html>',
    },
  ]);
  const posterHtml = await (await poster.get('format=html')).text();
  assert.ok(posterHtml.includes('data-od-export-stage-fit="1"'));
});

test('HTML export injects runtime asset map for project SVG/image paths assigned dynamically in JS (OPEND-8105)', async t => {
  const f = await fixture(t, [
    {
      path: 'index.html',
      data: '<!doctype html><html><head></head><body><img id="av" src="./assets/portrait-a.svg"><script src="./assets/app.js"></script></body></html>',
    },
    {
      path: 'assets/app.js',
      data: 'const list = ["./assets/portrait-a.svg", "./assets/portrait-b.svg"]; document.getElementById("av").src = list[1];',
    },
    {
      path: 'assets/portrait-a.svg',
      data: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>',
    },
    {
      path: 'assets/portrait-b.svg',
      data: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>',
    },
  ]);
  const html = await (await f.get('format=html')).text();
  assert.ok(html.includes('data-od-inlined-asset-map="1"'));
  assert.ok(html.includes('"assets/portrait-a.svg":"data:image/svg+xml;base64,'));
  assert.ok(html.includes('"assets/portrait-b.svg":"data:image/svg+xml;base64,'));
  assert.ok(html.indexOf('data-od-inlined-asset-map="1"') < html.indexOf('data-inlined="./assets/app.js"'));
});

test('HTML export hoists inlined classic <script defer src> tags to before </body> in order (OPEND-8119)', async t => {
  const f = await fixture(t, [
    {
      path: 'index.html',
      data: '<!doctype html><html><head><script src="./assets/early.js"></script><script defer src="./assets/data.js"></script><script defer src="./assets/app.js"></script><script type="module" defer src="./assets/mod.js"></script></head><body><div id="root"></div></body></html>',
    },
    { path: 'assets/early.js', data: 'window.__early = true;' },
    { path: 'assets/data.js', data: 'const ITEMS = ["a"];' },
    { path: 'assets/app.js', data: 'document.getElementById("root").textContent = ITEMS[0];' },
    { path: 'assets/mod.js', data: 'export const ok = true;' },
  ]);
  const html = await (await f.get('format=html')).text();
  const earlyIdx = html.indexOf('data-inlined="./assets/early.js"');
  const rootIdx = html.indexOf('<div id="root"></div>');
  const dataIdx = html.indexOf('data-inlined="./assets/data.js" data-od-deferred="1"');
  const appIdx = html.indexOf('data-inlined="./assets/app.js" data-od-deferred="1"');
  const bodyCloseIdx = html.lastIndexOf('</body>');
  const modIdx = html.indexOf('data-inlined="./assets/mod.js"');
  assert.ok(earlyIdx > 0 && earlyIdx < rootIdx, 'non-deferred script stays in <head>');
  assert.ok(modIdx > 0 && modIdx < rootIdx, 'module script stays in place (already defers per HTML5)');
  assert.ok(dataIdx > rootIdx, 'first deferred script hoisted after body content');
  assert.ok(appIdx > dataIdx && appIdx < bodyCloseIdx, 'deferred scripts preserve document order before </body>');
});

test('HTML export strips local preload links and inlines inline style url(), srcset, and SVG <image> assets', async t => {
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const f = await fixture(t, [
    {
      path: 'index.html',
      data: [
        '<!doctype html><html><head>',
        '<link rel="preload" as="image" href="./assets/hero.png" />',
        '<link rel="preload" as="image" href="https://example.com/keep.png" />',
        '</head><body>',
        '<div id="bg" style="background-image: url(\'./assets/hero.png\')"></div>',
        '<img src="./assets/hero.png" srcset="./assets/hero.png 1x, ./assets/hero.png 2x" />',
        '<svg><image href="./assets/hero.png" width="10" height="10" /></svg>',
        '</body></html>',
      ].join(''),
    },
    { path: 'assets/hero.png', data: png },
  ]);
  const html = await (await f.get('format=html')).text();
  const dataUri = 'data:image/png;base64,' + png.toString('base64');
  assert.ok(!html.includes('href="./assets/hero.png"'), 'local preload link stripped');
  assert.ok(html.includes('href="https://example.com/keep.png"'), 'external preload link preserved untouched');
  assert.ok(html.includes(`style="background-image: url(&quot;${dataUri}&quot;)"`), 'inline style url() inlined');
  assert.ok(html.includes(`srcset="${dataUri} 1x, ${dataUri} 2x"`), 'srcset local candidates inlined');
  assert.ok(html.includes(`<image href="${dataUri}"`), 'SVG <image> href inlined');
});

test('HTML export inlines <audio src> and both <video src> and <video poster>', async t => {
  const mp3 = Buffer.from('49443303000000000000', 'hex');
  const mp4 = Buffer.from('00000018667479706d703432', 'hex');
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const f = await fixture(t, [
    {
      path: 'index.html',
      data: [
        '<!doctype html><html><head></head><body>',
        '<audio id="vo" src="./assets/vo.mp3" preload="metadata"></audio>',
        '<video id="clip" src="./assets/clip.mp4" poster="./assets/poster.png"></video>',
        '</body></html>',
      ].join(''),
    },
    { path: 'assets/vo.mp3', data: mp3 },
    { path: 'assets/clip.mp4', data: mp4 },
    { path: 'assets/poster.png', data: png },
  ]);
  const html = await (await f.get('format=html')).text();
  assert.ok(html.includes(`src="data:audio/mpeg;base64,${mp3.toString('base64')}"`), '<audio src> inlined');
  assert.ok(html.includes(`src="data:video/mp4;base64,${mp4.toString('base64')}"`), '<video src> inlined');
  assert.ok(html.includes(`poster="data:image/png;base64,${png.toString('base64')}"`), '<video poster> inlined');
});
