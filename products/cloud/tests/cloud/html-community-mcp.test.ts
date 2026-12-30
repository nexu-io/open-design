import { CLIENT_CAPABILITIES_META_KEY, CLIENT_INFO_META_KEY, PROTOCOL_VERSION_META_KEY } from '@modelcontextprotocol/server';
import { sanitizeSearchQuery, sanitizeV2EntityId } from '../../tracking/v2/contract.ts';
import { sha256Hex } from '../../src/auth/store.ts';
import { redactString } from '../../src/infra/logger.ts';
import { sanitizeSentryEvent, sanitizeText, sanitizeUrl } from '../../packages/observability/sanitize.ts';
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

async function setup(t: TestContext, paid = false, enabled: boolean | null | string = true, product = 'openmotion', billingPlan?: string, configured = false) {
  const config = parseConfig({ APP_PRODUCT: product, ...(enabled === null ? {} : { HTML_COMMUNITY_ENABLED: String(enabled) }), APP_PUBLIC_ORIGIN: origin, AUTH_MODE: 'oidc', OIDC_ISSUER: origin, OIDC_CLIENT_ID: 'test', SESSION_SECRET: randomUUID(),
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
  const adminToken = randomUUID();
  const reserve = t.mock.fn(async () => false);
  const request = t.mock.fn(async () => new Response(null, { status: 400 }));
  const service = new HtmlCommunityService({ store, adminToken,
    seoLlmConfig: { enabled: true, baseUrl: 'https://example.invalid/internal/v1', model: 'sample',
      apiKey: configured ? randomUUID() : undefined, reserve, fetchImpl: request }, policy: createHtmlCommunityPolicy({ freeDailyDeployLimit: 1 }),
    publisher: { publishBundle: publish, readSnapshotFile: async () => html } as never, catalog: { loadCuratedItems: async () => [] } });
  const approvals = new PublishApprovals(new LocalPublishApprovalStore());
  const limiter = new WindowedRateLimiter();
  const authDeps = { config, store: authStore };
  const authenticate = createAuthMiddleware(authDeps);
  const app = new Hono<AuthEnv>();
  const { htmlAgent, objects } = testHtmlAgent(origin, authStore, approvals, billingPlan);
  const dispatcher = new McpToolDispatcher(config, { htmlCommunity: service, htmlAgent, publishApprovals: approvals });
  app.route('/', createHtmlAgentUploadRoutes({ ...htmlAgent, authDeps, authenticate: createMcpBearerAuthMiddleware(authDeps) }));
  app.route('/', createMcpHttpRoutes({ config, dispatcher, auth: authDeps, sessionStore: new InMemoryMcpSessionStore() }));
  app.route('/publish-approval', publishApprovalRoutes(approvals, authenticate, origin));
  app.route('/motion-api/html-community', createHtmlCommunityRoutes({ service, authenticate, authStore, limiter, publicUrl: (_request, path) => origin + path,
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
  return { dispatcher, authStore, adminToken, request, reserve, app, auth, invoke, approve, store, publish, studio, cookie, pat, service, approvals, stage, objects };
}

for (const [product, restricted] of [['openmotion', false], ['opengame', true]] as const) for (const flag of [true, false, null, '', 'invalid']) {
test(product + ' HTML discovery, workflow and calls follow the feature flag ' + JSON.stringify(flag), async t => {
  const enabled = flag === true;
  const h = await setup(t, false, flag, product);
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
  const guide = (await rpc('resources/read', { uri }, init.id)).result.contents[0].text;
  assert.match(guide, /prepare_upload/);
  assert.match(guide, /single-use/);
  assert.doesNotMatch(guide, /Bearer/i);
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

for (const configured of [false, true]) {
  test('public MCP submissions respect moderation and ' + (configured ? 'the author budget' : 'missing configuration'), async t => {
    const h = await setup(t, false, true, 'openmotion', undefined, configured);
    const params = { ...await h.stage(), visibility: 'public' };
    const pending = await h.invoke('publish', params);
    await h.approve(pending.approvalId);
    const { submission } = await h.invoke('publish', params, pending.approvalId);
    const itemId = submission.id;
    assert.equal(submission.moderationStatus, 'pending');
    assert.equal((await h.store.getSubmission(itemId))?.seoEnrichment, undefined);
    assert.equal(h.reserve.mock.callCount(), 0);
    await h.service.moderateSubmission({ actorId: 'editor', itemId, decision: 'approved', providedToken: h.adminToken });
    await new Promise<void>(resolve => setImmediate(resolve));
    const draft = (await h.store.getSubmission(itemId))?.seoEnrichment;
    assert.equal(h.request.mock.callCount(), 0);
    if (configured) {
      assert.equal(h.reserve.mock.callCount(), 1);
      assert.deepEqual(h.reserve.mock.calls[0].arguments.slice(0, 2), [h.auth.userId, itemId]);
      assert.equal(draft, undefined);
    } else {
      assert.equal(h.reserve.mock.callCount(), 0);
      assert.equal(draft?.source, 'heuristic');
      assert.equal(draft.review?.status, 'pending');
    }
    const targetItem = { submissionId: itemId };
    const withdrawal = await h.invoke('withdraw', targetItem);
    await h.approve(withdrawal.approvalId);
    assert.equal((await h.invoke('withdraw', targetItem, withdrawal.approvalId)).submission.visibility, 'unlisted');
    assert.equal((await h.service.listPublicSeoItems()).some(item => item.id === itemId), false);
    assert.equal((await h.service.findSeoItem(itemId))?.seoDisplay, undefined);
  });
}

async function stageConnection(t: TestContext, oauth = false) {
  const h = await setup(t, false, true, 'opengame');
  const { userId, workspaceId } = h.auth;
  const raw = 'om_oat_' + randomUUID();
  const row = oauth && await h.authStore.createOAuthToken({
    userId, workspaceId, clientId: randomUUID(), accessTokenHash: sha256Hex(raw),
    refreshTokenHash: null, scope: 'mcp:tools projects:write projects:read', resource: origin + '/mcp',
    accessExpiresAt: new Date(Date.now() + 3600_000), refreshExpiresAt: null,
  });
  const headers = {
    Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json', Host: new URL(origin).host,
    Authorization: 'Bearer ' + (oauth ? raw : h.pat.token),
  };
  const rpc = async (method: string, params: object, session?: string) => h.app.request(origin + '/mcp', {
    method: 'POST', headers: { ...headers, ...(session ? { 'Mcp-Session-Id': session } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const init = await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(init.status, 200);
  const issue = async (sizeBytes = html.length) => {
    const res = await rpc('tools/call', { name: 'opendesign_publish', arguments: {
      target, action: 'prepare_upload', params: { kind: 'html', filename: 'orbit.html', sizeBytes },
    } }, init.headers.get('mcp-session-id')!);
    assert.equal(res.status, 200);
    const result = (await res.json() as any).result.structuredContent;
    return { ...result, cache: res.headers.get('cache-control') };
  };
  const put = (url: string, body = html, type = 'text/html', extra: Record<string, string> = {}) =>
    h.app.request(url, { method: 'PUT', body, headers: { 'content-type': type, ...extra } });
  const revoke = () => row ? h.authStore.revokeOAuthTokenById(row.id) : h.authStore.revokePat(workspaceId, h.pat.id);
  return { ...h, issue, put, revoke, headers };
}

for (const oauth of [true, false]) {
  test('HTML staging uses the active ' + (oauth ? 'OAuth' : 'PAT') + ' connection', async t => {
    const h = await stageConnection(t, oauth);
    const upload = await h.issue();
    assert.match(upload.instructions, /No Authorization/);
    assert.equal(upload.contentType, 'text/html');
    assert.ok(!(await h.app.request(upload.uploadUrl)).ok);
    assert.equal((await h.put(upload.uploadUrl, html, 'text/html', { Cookie: h.cookie })).status, 403);
    const responses = await Promise.all([h.put(upload.uploadUrl), h.put(upload.uploadUrl)]);
    assert.deepEqual(responses.map(r => r.status).sort(), [201, 404]);
    assert.match(upload.cache, /no-store/);
    for (const response of responses) assert.match(response.headers.get('cache-control')!, /no-store/);
    assert.equal((await h.put(upload.uploadUrl)).status, 404);
    assert.equal(h.objects.size, 1);
    assert.equal(h.publish.mock.callCount(), 0);
    const legacy = new URL((await h.issue()).uploadUrl);
    legacy.search = '';
    assert.equal((await h.put(legacy.href, html, 'text/html', { authorization: h.headers.Authorization })).status, 201);
    const last = await h.issue();
    assert.ok(await h.revoke());
    assert.equal((await h.put(last.uploadUrl)).status, 404);
    assert.equal(h.objects.size, 2);
  });
}

test('HTML staging observes the selected account, file and transfer window', async t => {
  const h = await stageConnection(t);
  const one = await h.issue();
  const two = await h.issue();
  const other = h.authStore.seedWorkspace({ displayName: 'Second author' });
  for (const auth of [h.auth, { ...h.auth, userId: other.user.id, workspaceId: other.workspace.id }]) {
    const pat = await createPat(h.authStore, { ...auth, authMethod: 'session_cookie' }, { name: 'Another connection' });
    assert.equal((await h.put(one.uploadUrl, html, 'text/html', { authorization: 'Bearer ' + pat.token })).status, 404);
  }
  const moved = new URL(one.uploadUrl);
  moved.pathname = new URL(two.uploadUrl).pathname;
  assert.equal((await h.put(moved.href)).status, 404);
  assert.equal((await h.put(one.uploadUrl, html, 'application/zip')).status, 400);
  assert.equal((await h.put(two.uploadUrl, html.subarray(1))).status, 400);
  assert.equal((await h.put(two.uploadUrl)).status, 404);
  const large = await h.issue();
  assert.equal((await h.put(large.uploadUrl, Buffer.concat([html, html]))).status, 413);
  assert.equal((await h.issue(20 * 1024 * 1024 + 1)).error.status, 413);
  const timed = await h.issue();
  const expires = Date.parse(timed.expiresAt);
  assert.ok(expires > Date.now() && expires <= Date.now() + 300_000);
  t.mock.timers.enable({ apis: ['Date'], now: expires + 1 });
  assert.equal((await h.put(timed.uploadUrl)).status, 404);
  assert.equal(h.objects.size, 0);
});

test('HTML staging keeps transfer details out of diagnostics', async t => {
  const h = await stageConnection(t);
  const { uploadUrl } = await h.issue();
  const value = new URL(uploadUrl).searchParams.get('ticket');
  assert.ok(value);
  assert.ok(sanitizeV2EntityId(value) === undefined);
  assert.equal(sanitizeSearchQuery(value), '[redacted]');
  for (const output of [redactString(uploadUrl), redactString(value), sanitizeUrl(uploadUrl),
    sanitizeText(value), JSON.stringify(sanitizeSentryEvent({ request: { url: uploadUrl }, message: value }))]) {
    assert.ok(!output.includes(value));
  }
});

test('HTML staging checks connection status through completion', async t => {
  const h = await stageConnection(t, true);
  const ticket = await h.issue();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      assert.ok(await h.revoke());
      controller.enqueue(html);
      controller.close();
    },
  }, { highWaterMark: 0 });
  const response = await h.app.request(ticket.uploadUrl, {
    method: 'PUT', body, duplex: 'half', headers: { 'content-type': 'text/html' },
  } as RequestInit);
  assert.equal(response.status, 404);
  assert.equal(h.objects.size, 0);
  assert.equal(h.publish.mock.callCount(), 0);
});

for (const revision of ['2025-11-25', '2026-07-28']) {
  test('HTML upload responses follow the MCP cache policy for ' + revision, async t => {
    const h = await stageConnection(t, true);
    const method = 'tools/call';
    const name = 'opendesign_publish';
    const modern = revision === '2026-07-28';
    const headers = {
      ...h.headers, 'Mcp-Protocol-Version': revision,
      ...(modern ? { 'Mcp-Method': method, 'Mcp-Name': name } : {}),
    };
    const call = (sizeBytes: number) => h.app.request(origin + '/mcp', {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: {
        name, arguments: { target, action: 'prepare_upload', params: { filename: 'orbit.html', kind: 'html', sizeBytes } },
        ...(modern ? { _meta: {
          [PROTOCOL_VERSION_META_KEY]: revision, [CLIENT_CAPABILITIES_META_KEY]: {}, [CLIENT_INFO_META_KEY]: { name: 'test', version: '1' },
        } } : {}),
      } }),
    });
    for (const size of [html.length, 20 * 1024 * 1024 + 1]) {
      const response = await call(size);
      assert.equal(response.status, 200);
      const { result } = await response.json() as { result: { structuredContent: { uploadUrl?: string; error?: { status: number } } } };
      if (size === html.length) assert.ok(result.structuredContent.uploadUrl);
      else assert.equal(result.structuredContent.error?.status, 413);
      assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    }
  });
}

test('MCP request errors follow the same cache policy', async t => {
  const h = await stageConnection(t);
  for (const [authorization, status] of [[h.headers.Authorization, 400], ['', 401]] as const) {
    const response = await h.app.request(origin + '/mcp', {
      method: 'POST', headers: { ...h.headers, Authorization: authorization }, body: '{',
    });
    assert.equal(response.status, status);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  }
});
