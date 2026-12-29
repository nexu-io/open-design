import { pilotTurnTools } from '../../src/mcp/pilot-turn-tools.ts';
import { validateInput } from '../../shared/phase1-tools.ts';
import { apiUrl } from '../../shared/api-paths.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { Hono } from 'hono';
import { testHtmlAgent } from './html-agent.fixture.ts';
import { createHtmlAgentUploadRoutes } from '../../src/routes/html-community/agent-upload.ts';
import { LocalPublishApprovalStore, PublishApprovals } from '../../shared/publish-approval.ts';
import { createAuthMiddleware, createMcpBearerAuthMiddleware, createBrowserSession, createPat, InMemoryAuthStore, SESSION_COOKIE_NAME, type AuthEnv } from '../../src/auth/index.ts';
import { PAT_SCOPES, type AuthContext } from '../../src/contracts/auth.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { WindowedRateLimiter } from '../../src/infra/request-rate-limit.ts';
import { createMcpHttpRoutes, InMemoryMcpSessionStore, McpToolDispatcher } from '../../src/mcp/index.ts';
import { createHtmlCommunityRoutes } from '../../src/routes/html-community/index.ts';
import { publishApprovalRoutes } from '../../src/routes/publish-approval.ts';
import { createHtmlCommunityPolicy } from '../../src/services/html-community/policy.ts';
import { HtmlCommunityService } from '../../src/services/html-community/service.ts';
import { createInMemoryHtmlCommunityStore } from './html-community-test-store.ts';

const origin = 'http://127.0.0.1:4173';
const html = Buffer.from('<!doctype html><html><head><title>Orbit</title></head><body><h1>Orbit</h1></body></html>');
const target = 'html_community';

async function setup(t: TestContext, paid = false, enabled = true, product = 'openmotion', billingPlan?: string) {
  const config = parseConfig({ APP_PRODUCT: product, HTML_COMMUNITY_ENABLED: String(enabled), APP_PUBLIC_ORIGIN: origin, AUTH_MODE: 'oidc', OIDC_ISSUER: origin, OIDC_CLIENT_ID: 'test', SESSION_SECRET: randomUUID(),
    DATABASE_URL: 'postgres://localhost/test', REDIS_URL: 'redis://localhost', PAT_AUTH_ENABLED: 'true', MODEL_GATEWAY_MODE: 'mock' });
  const authStore = new InMemoryAuthStore();
  const { user, workspace } = authStore.seedWorkspace({ displayName: 'Creator' });
  const auth: AuthContext = { userId: user.id, workspaceId: workspace.id, role: 'owner', scopes: [...PAT_SCOPES],
    authMethod: 'pat', authMode: 'oidc', entry: 'mcp' };
  const pat = await createPat(authStore, { ...auth, authMethod: 'session_cookie' }, { name: 'HTML test' });
  const browser = await createBrowserSession(authStore, auth);
  const find = authStore.findUserById.bind(authStore);
  t.mock.method(authStore, 'findUserById', async (id: string) => {
    const row = await find(id);
    return row && { ...row, planTier: paid ? 'plus' : 'free' };
  });
  const store = createInMemoryHtmlCommunityStore();
  const publish = t.mock.fn(async ({ slug, entryPath }: { slug: string; entryPath: string }) => ({
    shareUrl: origin + '/' + slug, previewUrl: origin + '/' + slug, snapshotRevision: randomUUID(),
    contentFingerprint: randomUUID(), entryPath, fileCount: 1, totalBytes: html.length,
  }));
  const service = new HtmlCommunityService({ store, policy: createHtmlCommunityPolicy({ freeDailyDeployLimit: 1 }),
    publisher: { publishBundle: publish } as never, catalog: { loadCuratedItems: async () => [] } });
  const approvals = new PublishApprovals(new LocalPublishApprovalStore());
  const limiter = new WindowedRateLimiter();
  const authDeps = { config, store: authStore };
  const authenticate = createAuthMiddleware(authDeps);
  const app = new Hono<AuthEnv>();
  const { htmlAgent, objects } = testHtmlAgent(origin, authStore, approvals, billingPlan);
  const dispatcher = new McpToolDispatcher(config, { htmlCommunity: service, htmlAgent, publishApprovals: approvals });
  app.route('/', createHtmlAgentUploadRoutes({ ...htmlAgent, authenticate: createMcpBearerAuthMiddleware(authDeps) }));
  app.route('/', createMcpHttpRoutes({ config, dispatcher, auth: authDeps, sessionStore: new InMemoryMcpSessionStore() }));
  app.route('/publish-approval', publishApprovalRoutes(approvals, authenticate, origin));
  app.route('/motion-api/html-community', createHtmlCommunityRoutes({ service, authenticate, authStore, limiter,
    trustProxyHops: 0, playOrigin: origin, frameAncestors: "'self'" }));
  const invoke = async (action: string, params = {}, approvalId?: string, actor = auth) => {
    const result = await dispatcher.dispatch('opendesign_publish', { target, action, params, ...(approvalId ? { approvalId } : {}) }, { auth: actor, supportsMcpAppsUi: false });
    return result.structuredContent as Record<string, any>;
  };
  const approve = async (id: string) => {
    assert.equal(await approvals.decide(id, { user: user.id, workspace: workspace.id }, true), true);
  };
  const cookie = SESSION_COOKIE_NAME + '=' + browser.token;
  const studio = () => app.request(origin + apiUrl('html-community/upload-deploy'), { method: 'POST',
    headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ htmlContent: html.toString(), visibility: 'unlisted' }) });
  const stage = async () => {
    const ticket = await invoke('prepare_upload', { kind: 'html', filename: 'index.html', sizeBytes: html.length });
    const response = await app.request(ticket.uploadUrl, { method: 'PUT', headers: { Authorization: 'Bearer ' + pat.token }, body: html });
    assert.equal(response.status, 201);
    return { uploadId: ticket.uploadId, title: 'Orbit' };
  };
  return { app, auth, dispatcher, invoke, approve, store, publish, studio, cookie, pat, service, approvals, stage, objects };
}

for (const [product, restricted] of [['openmotion', false], ['opengame', true]] as const) for (const enabled of [true, false]) {
test(product + ' HTML discovery, workflow and calls follow the feature flag ' + enabled, async t => {
  const h = await setup(t, false, enabled, product);
  const rpc = async (method: string, params: object, session?: string) => {
    const response = await h.app.request(origin + '/mcp', { method: 'POST', headers: {
      Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json', Host: new URL(origin).host,
      Authorization: 'Bearer ' + h.pat.token, ...(session ? { 'Mcp-Session-Id': session } : {}),
    }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    assert.equal(response.status, 200);
    return { id: response.headers.get('mcp-session-id')!, result: (await response.json() as any).result };
  };
  const init = await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  const tools = (await rpc('tools/list', {}, init.id)).result.tools;
  assert.equal(tools.some((tool: { name: string }) => tool.name === 'opendesign_publish'), enabled);
  const call = await rpc('tools/call', { name: 'opendesign_publish', arguments: { target, action: 'list' } }, init.id);
  if (!enabled) {
    assert.equal(call.result.structuredContent.error.status, 404);
    assert.doesNotMatch(init.result.instructions, /html_community/);
    if (restricted) assert.equal(init.result.capabilities.resources, undefined);
    else assert.ok(!(await rpc('resources/list', {}, init.id)).result.resources.some((r: { uri: string }) => r.uri.includes('html-community')));
    assert.equal((await rpc('resources/read', { uri: 'opendesign://workflow/html-community/start' }, init.id)).result, undefined);
    return;
  }
  assert.deepEqual(call.result.structuredContent.publications, []);
  const uri = 'opendesign://workflow/html-community/start';
  assert.ok((await rpc('resources/list', {}, init.id)).result.resources.some((r: { uri: string }) => r.uri === uri));
  assert.match((await rpc('resources/read', { uri }, init.id)).result.contents[0].text, /prepare_upload/);
  const publish = async (action: string, params: object, approvalId?: string) => (await rpc('tools/call', {
    name: 'opendesign_publish', arguments: { target, action, params, approvalId },
  }, init.id)).result.structuredContent;
  const ticket = await publish('prepare_upload', { kind: 'html', filename: 'index.html', sizeBytes: html.length });
  const uploaded = await h.app.request(ticket.uploadUrl, {
    method: 'PUT', headers: { Authorization: 'Bearer ' + h.pat.token }, body: html,
  });
  assert.equal(uploaded.status, 201);
  const params = { uploadId: ticket.uploadId, title: 'Remote Orbit' };
  const pending = await publish('publish', params);
  assert.equal(pending.code, 'PUBLISH_APPROVAL_REQUIRED');
  assert.equal(h.publish.mock.callCount(), 0);
  await h.approve(pending.approvalId);
  assert.equal((await publish('publish', params, pending.approvalId)).submission.title, 'Remote Orbit');
  assert.equal(h.publish.mock.callCount(), 1);
});
}

test('HTML submission and withdrawal require a current browser decision for this account, revision and action', async t => {
  const h = await setup(t);
  const response = await h.studio();
  assert.equal(response.status, 201);
  const { submission } = await response.json() as any;
  const params = { submissionId: submission.id };
  const pending = await h.invoke('submit', params);
  assert.equal(pending.code, 'PUBLISH_APPROVAL_REQUIRED');
  assert.equal((await h.store.getSubmission(submission.id))?.visibility, 'unlisted');
  assert.equal((await h.app.request(pending.approvalUrl, { headers: { Authorization: 'Bearer ' + h.pat.token } })).status, 401);
  assert.equal(await h.approvals.decide(pending.approvalId, { user: randomUUID(), workspace: h.auth.workspaceId }, true), false);
  await h.approve(pending.approvalId);
  assert.equal((await h.invoke('withdraw', params, pending.approvalId)).applied, false);
  await h.store.upsertSubmission({ ...submission, snapshotRevision: randomUUID() });
  assert.equal((await h.invoke('submit', params, pending.approvalId)).applied, false);
  const fresh = await h.invoke('submit', params);
  await h.approve(fresh.approvalId);
  assert.equal((await h.invoke('submit', params, fresh.approvalId)).submission.visibility, 'public');
  const withdrawal = await h.invoke('withdraw', params);
  assert.equal((await h.invoke('status', params)).submission.visibility, 'public');
  await h.approve(withdrawal.approvalId);
  assert.equal((await h.invoke('withdraw', params, withdrawal.approvalId)).submission.visibility, 'unlisted');
  assert.equal((await h.invoke('list')).publications.length, 1);
});

test('the upload ticket follows the current account plan', async t => {
  const free = await setup(t);
  const paid = await setup(t, true);
  const params = { kind: 'html', filename: 'index.html', sizeBytes: 50 * 1024 * 1024 };
  assert.equal((await free.invoke('prepare_upload', params)).error.status, 413);
  assert.equal((await paid.invoke('prepare_upload', params)).maxBytes, params.sizeBytes);
  assert.equal((await paid.invoke('prepare_upload', { ...params, sizeBytes: params.sizeBytes + 1 })).error.status, 413);
});

test('Studio submission endpoints only accept browser actors', async t => {
  const h = await setup(t);
  const response = await h.app.request(origin + apiUrl('html-community/upload-deploy'), { method: 'POST',
    headers: { Authorization: 'Bearer ' + h.pat.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ htmlContent: html.toString() }) });
  assert.equal(response.status, 403);
  assert.equal(h.publish.mock.callCount(), 0);
});

test('only the approved HTML bytes and metadata reach publication', async t => {
  const h = await setup(t);
  const params = await h.stage();
  const pending = await h.invoke('publish', params);
  assert.equal(pending.code, 'PUBLISH_APPROVAL_REQUIRED');
  assert.equal(h.publish.mock.callCount(), 0);
  assert.equal((await h.invoke('list')).publications.length, 0);
  assert.equal(h.objects.size, 1);
  await h.approve(pending.approvalId);
  assert.equal((await h.invoke('publish', { ...params, title: 'Other' }, pending.approvalId)).applied, false);
  assert.equal(h.publish.mock.callCount(), 0);
  assert.equal((await h.invoke('publish', params, pending.approvalId)).submission.title, 'Orbit');
  assert.equal(h.objects.size, 0);
  assert.equal((await h.invoke('publish', params, pending.approvalId)).error.status, 404);
  assert.equal(h.publish.mock.callCount(), 1);
});

test('the Studio quota check and write are serialized for one account', async t => {
  const h = await setup(t);
  const viewer = { userId: h.auth.userId, signedIn: true, displayName: 'Creator', handle: 'creator' };
  const results = await Promise.allSettled([1, 2].map(() => h.service.uploadAndDeploy(viewer, { htmlContent: html.toString() })));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
});

test('Studio and MCP share the last daily slot under concurrent publication', async t => {
  const h = await setup(t);
  const params = await h.stage();
  const pending = await h.invoke('publish', params);
  await h.approve(pending.approvalId);
  const [agent, studio] = await Promise.all([h.invoke('publish', params, pending.approvalId), h.studio()]);
  assert.deepEqual([agent.submission ? 201 : agent.error.status, studio.status].sort(), [201, 429]);
  assert.equal((await h.invoke('list')).publications.length, 1);
});

test('an active paid account can publish past the shared free daily limit', async t => {
  const h = await setup(t, true);
  assert.equal((await h.studio()).status, 201);
  const params = { ...await h.stage(), visibility: 'private' };
  const pending = await h.invoke('publish', params);
  await h.approve(pending.approvalId);
  assert.equal((await h.invoke('publish', params, pending.approvalId)).submission.visibility, 'private');
  assert.equal((await h.invoke('list')).publications.length, 2);
});

test('the same HTML change works in Pilot with a separate browser decision', async t => {
  const h = await setup(t);
  const params = await h.stage();
  const pilot = { ...h.auth, authMethod: 'pilot_turn' as const, pilotTurn: { chatId: randomUUID(), turnId: randomUUID() } };
  const pending = await h.invoke('publish', params, undefined, pilot);
  assert.equal(pending.code, 'PUBLISH_APPROVAL_REQUIRED');
  assert.equal(h.publish.mock.callCount(), 0);
  await h.approve(pending.approvalId);
  assert.equal((await h.invoke('publish', params, pending.approvalId, pilot)).submission.title, 'Orbit');
});

test('the approved publication revision is checked inside the account transaction', async t => {
  const h = await setup(t);
  const { submission } = await (await h.studio()).json() as any;
  const params = { submissionId: submission.id };
  const pending = await h.invoke('submit', params);
  await h.approve(pending.approvalId);
  const lock = h.store.withUserLock.bind(h.store);
  h.store.withUserLock = async (id, save) => lock(id, async scoped => {
    await scoped.upsertSubmission({ ...submission, title: 'Revised' });
    return save(scoped);
  });
  assert.equal((await h.invoke('submit', params, pending.approvalId)).error.status, 409);
  const saved = await h.store.getSubmission(submission.id);
  assert.equal(saved?.title, 'Revised');
  assert.equal(saved?.visibility, 'unlisted');
});

test('the account publication tools enforce project permissions', async t => {
  const h = await setup(t);
  const reader = { ...h.auth, scopes: ['mcp:tools', 'projects:read'] as const };
  assert.deepEqual((await h.invoke('list', {}, undefined, reader)).publications, []);
  const input = { kind: 'html', filename: 'index.html', sizeBytes: html.length };
  assert.equal((await h.invoke('prepare_upload', input, undefined, reader)).error.status, 403);
  assert.equal((await h.invoke('list', {}, undefined, { ...h.auth, scopes: [] })).error.status, 403);
});

test('MCP uses the billing plan when it differs from the local profile', async t => {
  const paid = await setup(t, false, true, 'opengame', 'plus');
  const free = await setup(t, true, true, 'opengame', 'free');
  const input = { kind: 'zip', filename: 'Garden.zip', sizeBytes: 50 * 1024 * 1024 };
  assert.equal((await paid.invoke('prepare_upload', input)).maxBytes, input.sizeBytes);
  assert.equal((await free.invoke('prepare_upload', input)).error.status, 413);
});

test('Pilot advertises browser-approved HTML actions only with the upload service enabled', () => {
  const name = 'opendesign_publish';
  const publishing = (enabled: boolean, available: boolean) =>
    pilotTurnTools(available ? [{ name }] : [], enabled).find(tool => tool.name === name)!;
  const enabled = publishing(true, true);
  assert.match(enabled.description, /approvalUrl/);
  const publish = { target, action: 'publish', params: { uploadId: 'example' }, approvalId: 'pending' };
  validateInput(enabled.inputSchema, publish);
  for (const action of ['prepare_upload', 'submit', 'withdraw', 'status', 'list']) {
    validateInput(enabled.inputSchema, { target, action });
  }
  assert.throws(() => validateInput(enabled.inputSchema, { target: 'cloud_web', action: 'publish', studio: 'game', projectId: 'example' }));
  assert.throws(() => validateInput(publishing(true, false).inputSchema, publish));
  assert.doesNotMatch(JSON.stringify(publishing(false, true)), /html_community|html-community/);
});

test('write-scoped Pilot actions require a browser decision before any publication write', async t => {
  const h = await setup(t);
  const auth = { ...h.auth, authMethod: 'pilot_turn' as const, pilotTurn: { chatId: randomUUID(), turnId: randomUUID() } };
  const { submission } = await (await h.studio()).json() as any;
  const staged = await h.stage();
  const writes = [
    t.mock.method(h.service, 'uploadAndDeploy'),
    t.mock.method(h.service, 'updateSubmissionSettings'),
    t.mock.method(h.service, 'withdrawSubmission'),
    t.mock.method(h.store, 'upsertSubmission'),
    t.mock.method(h.store, 'recordDeployment'),
  ];
  for (const action of ['publish', 'deploy', 'submit', 'withdraw']) {
    const params = action === 'publish' || action === 'deploy' ? staged : { submissionId: submission.id };
    const result = await h.invoke(action, params, undefined, auth);
    assert.equal(result.error.status, 403);
    assert.equal(result.applied, false);
    assert.ok(result.approvalUrl);
    for (const write of writes) assert.equal(write.mock.callCount(), 0);
    assert.equal(h.publish.mock.callCount(), 1);
    assert.equal(h.objects.size, 1);
  }
});

test('Pilot searches and reads Explore and lists owned publications without a project', async t => {
  const h = await setup(t);
  const auth = { ...h.auth, authMethod: 'pilot_turn' as const, pilotTurn: { chatId: randomUUID(), turnId: randomUUID() } };
  const { submission } = await (await h.studio()).json() as any;
  await h.store.upsertSubmission({ ...submission, moderationStatus: 'approved', visibility: 'public', title: 'Orbit' });
  const catalog = async (args: object) => {
    const response = await h.dispatcher.dispatch('opendesign_catalog', { kind: target, ...args }, { auth, supportsMcpAppsUi: false });
    return response.structuredContent as Record<string, any>;
  };
  assert.equal((await catalog({ action: 'search', query: 'Orbit' })).items[0].id, submission.id);
  assert.equal((await catalog({ action: 'get', id: submission.slug })).item.id, submission.id);
  assert.equal((await h.invoke('list', {}, undefined, auth)).publications[0].id, submission.id);
});
