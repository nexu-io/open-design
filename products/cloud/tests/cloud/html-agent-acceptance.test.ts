import assert from 'node:assert/strict';
import { request } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createZipArchive, readZipEntries } from '../../shared/browser-zip.ts';
import { testHtmlAgent } from './html-agent.fixture.ts';
import { createHtmlAgentUploadRoutes } from '../../src/routes/html-community/agent-upload.ts';
import { LocalPublishApprovalStore, PublishApprovals } from '../../shared/publish-approval.ts';
import { publishApprovalRoutes } from '../../src/routes/publish-approval.ts';
import { createPat, InMemoryAuthStore, createAuthMiddleware, createMcpBearerAuthMiddleware, createBrowserSession, SESSION_COOKIE_NAME, type AuthEnv } from '../../src/auth/index.ts';
import { DEFAULT_PAT_SCOPES } from '../../src/contracts/auth.ts';
import { createMcpHttpRoutes, InMemoryMcpSessionStore, McpToolDispatcher } from '../../src/mcp/index.ts';
import { createCloudHtmlArtifactPublisher } from '../../src/services/html-community/cloud-publisher.ts';
import { HtmlCommunityService } from '../../src/services/html-community/service.ts';
import { createInMemoryHtmlCommunityStore } from './html-community-test-store.ts';
import { signPilotTurnToken } from '../../src/auth/pilot-turn-token.ts';
import { makeConfig, SECRET, seedGrant } from './mcp-pilot-turn.fixture.ts';

const limit = 20 * 1024 * 1024;
const entry = Buffer.from('<!doctype html><title>Garden</title><main>Garden</main><script src="assets/seed.js"></script>');
const script = Buffer.from('document.querySelector("main").dataset.ready="yes";');

async function directoryZip(size?: number) {
  const files = [{ name: 'index.html', data: entry }, { name: 'assets/seed.js', data: script }];
  const small = await createZipArchive(files, { deflate: false });
  if (!size) return small;
  files[1]!.data = Buffer.concat([script, Buffer.alloc(size - small.length, 32)]);
  return createZipArchive(files, { deflate: false });
}

test('Directory fixtures retain referenced files across the free upload boundary', async () => {
  for (const size of [undefined, limit - 1, limit, limit + 1]) {
    const zip = await directoryZip(size);
    if (size) assert.equal(zip.length, size);
    const files = await readZipEntries(zip);
    assert.equal(files.size, 2);
    assert.deepEqual(Buffer.from(files.get('index.html')!), entry);
    const asset = files.get('assets/seed.js')!;
    assert.deepEqual(Buffer.from(asset.subarray(0, script.length)), script);
    if (size) assert.ok(asset.length > limit - 1024);
  }
});

function payload(value: unknown) {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
}

async function connectLocal(t: TestContext, pilot = false) {
  const config = { ...makeConfig(), APP_PUBLIC_ORIGIN: 'http://127.0.0.1', HTML_COMMUNITY_ENABLED: true };
  const store = new InMemoryAuthStore();
  const { user, workspace } = store.seedWorkspace({ displayName: 'Garden author' });
  user.planTier = 'free';
  const session = await createBrowserSession(store, { userId: user.id, workspaceId: workspace.id });
  const pat = await createPat(store, {
    authMode: 'oidc', authMethod: 'session_cookie', entry: 'web', role: 'owner',
    userId: user.id, workspaceId: workspace.id, scopes: DEFAULT_PAT_SCOPES,
  }, { name: 'Local acceptance', scopes: [...DEFAULT_PAT_SCOPES] });
  const dataDir = await mkdtemp(join(tmpdir(), 'garden-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const shareOrigin = 'https://share.example.test';
  const adminToken = crypto.randomUUID();
  const htmlCommunity = new HtmlCommunityService({
    adminToken,
    store: createInMemoryHtmlCommunityStore(),
    publisher: createCloudHtmlArtifactPublisher({ shareOrigin, trustedOrigins: [shareOrigin], dataDir }),
  });
  const app = new Hono<AuthEnv>();
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const url = new URL('/mcp', 'http://127.0.0.1:' + address.port);
  config.APP_PUBLIC_ORIGIN = url.origin;
  const approvals = new PublishApprovals(new LocalPublishApprovalStore());
  const { htmlAgent } = testHtmlAgent(url.origin, store, approvals);
  const claims = { userId: user.id, workspaceId: workspace.id, chatId: 'chat-1', turnId: 'turn-1' };
  if (pilot) seedGrant(store, claims);
  const auth = { config, store, isPilotTurnActive: async () => pilot };
  app.route('/', createHtmlAgentUploadRoutes({ ...htmlAgent, authDeps: auth, authenticate: createMcpBearerAuthMiddleware(auth) }));
  app.route('/publish-approval', publishApprovalRoutes(approvals, createAuthMiddleware({ config, store }), url.origin));
  app.route('/', createMcpHttpRoutes({
    config, dispatcher: new McpToolDispatcher(config, { htmlCommunity, htmlAgent }),
    sessionStore: new InMemoryMcpSessionStore(), auth,
  }));
  assert.equal((await app.request(url, { method: 'POST' })).status, 401);
  const client = new Client({ name: 'local-acceptance', version: '1' });
  t.after(() => client.close());
  const authorization = 'Bearer ' + (pilot ? signPilotTurnToken(claims, SECRET, { ttlSec: 3600 }) : pat.token);
  await client.connect(new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { authorization } },
  }));
  const name = 'opendesign_publish';
  const approve = async (approvalUrl: unknown) => {
    assert.ok(typeof approvalUrl === 'string' && new URL(approvalUrl).origin === url.origin);
    const cookie = SESSION_COOKIE_NAME + '=' + session.token;
    assert.equal((await app.request(approvalUrl, { headers: { authorization } })).status, 401);
    assert.equal((await app.request(approvalUrl, { headers: { cookie } })).status, 200);
    const confirmation = await app.request(approvalUrl, { method: 'POST', body: new URLSearchParams({ decision: 'approve' }),
      headers: { cookie, Origin: url.origin, 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-User': '?1', 'Sec-Fetch-Site': 'same-origin' } });
    assert.equal(confirmation.status, 200);
  };
  const review = (itemId: string) => htmlCommunity.moderateSubmission({
    itemId, actorId: 'reviewer', providedToken: adminToken, decision: 'approved',
  });
  return { client, name, url, authorization, approve, review };
}

test('A standard HTTP client can initialize a local cloud session', async t => {
  const { client } = await connectLocal(t);
  const { tools } = await client.listTools();
  const publish = tools.find(tool => tool.name === 'opendesign_publish');
  assert.ok(publish);
  assert.equal(publish.inputSchema.type, 'object');
  for (const key of ['oneOf', 'anyOf', 'allOf']) assert.ok(!(key in publish.inputSchema), key);
  const bytes = Buffer.byteLength(JSON.stringify(tools));
  assert.ok(bytes < 28_000, `Expected < 28 KB total tools/list, got ${bytes} B`);
});

test('A standard HTTP client can discover and list HTML publications locally', async t => {
  const { client, name } = await connectLocal(t);
  assert.ok((await client.listTools()).tools.some(tool => tool.name === name));
  const result = await client.callTool({ name, arguments: { target: 'html_community', action: 'list' } });
  assert.ok(!result.isError);
  assert.deepEqual(payload(result.structuredContent).publications, []);
});

for (const kind of ['single', 'pilot', 'directory', 'near-limit', 'single-transfer', 'directory-transfer'] as const) {
  test('Local HTML approval handoff for ' + kind, async t => {
    const { client, name, url, authorization, approve, review } = await connectLocal(t, kind === 'pilot');
    const { tools } = await client.listTools();
    assert.ok(tools.some(entry => entry.name === name));
    if (kind === 'pilot') assert.ok(tools.some(entry => entry.name === 'opendesign_catalog'));
    const uri = 'opendesign://workflow/html-community/start';
    assert.ok((await client.listResources()).resources.some(resource => resource.uri === uri));
    const [content] = (await client.readResource({ uri })).contents;
    assert.ok(content && 'text' in content, 'Expected a text resource for ' + uri);
    assert.match(content.text, /prepare_upload/);
    const call = async (action: string, params: Record<string, unknown>, approvalId?: string) => {
      const result = await client.callTool({
        name, arguments: { target: 'html_community', action, params, approvalId },
      });
      if (['publish', 'submit', 'withdraw'].includes(action) && result.isError) {
        assert.equal(result.isError, true);
        assert.equal(payload(result.structuredContent).code, 'PUBLISH_APPROVAL_REQUIRED');
      } else {
        assert.ok(!result.isError, action + ' returned a tool error');
      }
      return payload(result.structuredContent);
    };
    const single = kind.startsWith('single') || kind === 'pilot';
    const bytes = single ? Buffer.from('<!doctype html><title>Garden</title><main>Garden</main>')
      : await directoryZip(kind === 'near-limit' ? limit - 1 : undefined);
    const upload = await call('prepare_upload', {
      kind: single ? 'html' : 'zip', filename: single ? 'index.html' : 'garden.zip', sizeBytes: bytes.length,
    });
    assert.equal(upload.maxBytes, limit);
    assert.ok(typeof upload.uploadId === 'string' && upload.uploadId.length > 0);
    assert.ok(typeof upload.uploadUrl === 'string' && typeof upload.method === 'string');
    const endpoint = new URL(upload.uploadUrl, url);
    assert.equal(endpoint.origin, url.origin);
    assert.equal(upload.method, 'PUT');
    const response = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(endpoint, {
        method: 'PUT', headers: { ...(kind.endsWith('-transfer') ? {} : { authorization }), 'content-type': single ? 'text/html' : 'application/zip' },
      }, res => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', reject);
      req.end(bytes);
    });
    assert.equal(response, 201);
    const params = { uploadId: upload.uploadId, title: 'Garden' };
    const pending = await call('publish', params);
    assert.equal(pending.code, 'PUBLISH_APPROVAL_REQUIRED');
    assert.equal(pending.applied, false);
    assert.ok(typeof pending.approvalId === 'string' && pending.approvalId.length > 0);
    assert.ok(typeof pending.approvalUrl === 'string');
    assert.equal(new URL(pending.approvalUrl).origin, url.origin);
    assert.deepEqual((await call('list', {})).publications, []);
    const retry = await call('publish', params, pending.approvalId);
    assert.equal(retry.applied, false);
    assert.deepEqual((await call('list', {})).publications, []);
    await approve(pending.approvalUrl);
    const published = payload((await call('publish', params, pending.approvalId)).submission);
    assert.equal(published.visibility, 'unlisted');
    assert.equal(payload(published.webPublish).fileCount, single ? 1 : 2);
    const publications = (await call('list', {})).publications;
    assert.ok(Array.isArray(publications));
    assert.equal(payload(publications[0]).id, published.id);
    assert.ok(typeof published.id === 'string');
    const selection = { submissionId: published.id };
    for (const action of ['submit', 'withdraw']) {
      const decision = await call(action, selection);
      assert.equal(decision.applied, false);
      await approve(decision.approvalUrl);
      assert.ok(typeof decision.approvalId === 'string');
      const result = await call(action, selection, decision.approvalId);
      const expected = action === 'submit' ? 'public' : 'unlisted';
      assert.equal(payload(result.submission).visibility, expected);
      assert.equal(payload((await call('status', selection)).submission).visibility, expected);
      if (kind === 'pilot' && action === 'submit') {
        await review(published.id);
        const catalog = async (args: object) => {
          const reply = await client.callTool({ name: 'opendesign_catalog', arguments: { kind: 'html_community', ...args } });
          assert.ok(!reply.isError);
          return payload(reply.structuredContent);
        };
        const { items } = await catalog({ action: 'search', query: 'Garden' });
        assert.ok(Array.isArray(items) && items.some(item => item.id === published.id));
        assert.equal(payload((await catalog({ action: 'get', id: published.slug })).item).id, published.id);
      }
    }
    const excess = await client.callTool({ name, arguments: { target: 'html_community', action: 'prepare_upload',
      params: { kind: 'zip', filename: 'garden.zip', sizeBytes: limit + 1 } } });
    assert.equal(excess.isError, true);
    assert.equal(payload(payload(excess.structuredContent).error).status, 413);
  });
}
