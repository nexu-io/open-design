import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { test, type TestContext } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js';
import { createApp, type DesignRuntime } from '../src/app.js';
import { DesignAccessError } from '../src/auth/design-authorize.js';
import { bindDesignTool } from '../src/auth/tools.js';
import { CloudError } from '../src/contracts/errors.js';
import { ExternalMcpError } from '../src/contracts/external-mcp.js';
import type { McpEndpoint } from '../src/mcp/registry.js';

const origin = 'https://design.test';
const subject = {
  credentialId: 'original', credentialRevision: '1', authUserId: 'user', appUserId: 'actor',
  workspaceId: 'team', workspaceMemberId: 'member', projectId: 'design',
};
const write = {
  requestId: 'd911f2c3-2eda-4a70-849d-e77a0d05d0e2', expectedRevision: '9223372036854775807',
  path: 'dir/README.Markdown', content: '😀'.repeat(65536),
};
const rpc = (method: string, params = {}, id = 1) => ({ jsonrpc: '2.0', id, method, params });
const list = rpc('tools/list');
const call = (name: string, args: unknown = {}) => rpc('tools/call', { name, arguments: args });

async function fixture(t: TestContext, mode: 'off' | 'missing' | 'on' = 'on', appPublicOrigin = origin,
  proxy?: { peer: string; cidrs?: readonly string[] }) {
  const state = { attempts: 0, writes: 0, outage: false, fail: null as Error | null, revoked: false };
  const endpoint: McpEndpoint = {
    ...(proxy?.cidrs && { trustedProxyCidrs: proxy.cidrs }),
    credentials: {
      async authenticate(value) {
        state.attempts++;
        if (value === 'incomplete') return { ...subject, credentialRevision: '' };
        if (value === 'down') throw new DesignAccessError('AUTH_UNAVAILABLE', 'private');
        if (value === 'alias') return { ...subject, credentialId: 'both' };
        if (value !== 'read' && value !== 'both') throw new CloudError('UNAUTHORIZED', 'private');
        return { ...subject, credentialId: value };
      },
      async resolveCredential(id) {
        if (state.outage) throw new DesignAccessError('AUTH_UNAVAILABLE', 'private');
        if (state.revoked) return null;
        return {
          ...subject, credentialId: id, credentialKind: 'mcp',
          allows: req => req.action === 'project.read' || id === 'both', allowsTool: () => true,
        };
      },
    },
    bindTool: (binding, resolveCredential) => bindDesignTool({
      resolveCredential,
      authority: {
        async membership() {
          return { ...subject, workspaceType: 'team', role: 'member', effectiveWriteAccess: 'writable', membershipVersion: null };
        },
        async preflight() { assert.fail('Unexpected billing'); },
      },
      resources: {
        async project() { return { ownerMemberId: 'member', visibility: 'private', mode: 'editable' }; },
        async commentAuthor() { return null; },
      },
    }, binding),
    handlers: {
      async design_get_state() {
        if (state.fail) throw state.fail;
        return { projectId: 'design', entryPath: 'index.html', headRevision: '0', currentVersionId: null,
          versionCount: 0, debug: 'private' };
      },
      async design_read_entry() { throw new CloudError('VERSION_NOT_FOUND', 'private'); },
      async design_write_entry(_, args) {
        assert.deepEqual(args, write);
        state.writes++;
        return { projectId: 'design', requestId: args.requestId, revision: '18', versionId: 'v2', idempotentReplay: false };
      },
    },
  };
  const design = {
    appPublicOrigin, bindAuthorize() { assert.fail('No browser authorization'); },
    ...(mode === 'off' ? {} : { mcp: mode === 'missing' ? { ...endpoint, credentials: undefined } : endpoint }),
  } as unknown as DesignRuntime;
  const pass = async () => {};
  const server = createApp('https://preview.test', { postgres: pass, redis: pass, storage: pass }, design);
  // Keep all traffic on loopback and simulate only the TCP peer seen by the server.
  if (proxy) server.on('connection', socket => Object.defineProperty(socket, 'remoteAddress', { value: proxy.peer }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const { port } = address;
  async function send(body: unknown, headers: Record<string, string> = {}, method = 'POST') {
    const req = request({ host: '127.0.0.1', port, method, path: '/mcp', agent: false,
      headers: {
        host: 'design.test', 'x-forwarded-proto': 'https', 'content-type': 'application/json',
        accept: 'application/json, text/event-stream', authorization: 'Bearer both', ...headers,
      },
    });
    for (const [name, value] of Object.entries(headers)) if (!value) req.removeHeader(name);
    req.end(body === undefined ? undefined : typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    const [res] = await once(req, 'response');
    let text = '';
    for await (const chunk of res) text += chunk;
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.headers['set-cookie'], undefined);
    assert.equal(res.headers['mcp-session-id'], undefined);
    assert.doesNotMatch(text, /private/);
    return { status: res.statusCode, headers: res.headers, json: text ? JSON.parse(text) : null };
  }
  return { send, state };
}

test('disabled and incomplete endpoints fail closed, preview and insecure origins never authenticate', async t => {
  assert.equal((await (await fixture(t, 'off')).send(list)).status, 404);
  assert.equal((await (await fixture(t, 'missing')).send(list)).status, 503);
  assert.equal((await (await fixture(t, 'on', 'http://design.test')).send(list)).status, 403);
  const { send, state } = await fixture(t);
  for (const headers of [
    { host: 'preview.test' }, { host: 'untrusted.test', 'x-forwarded-host': 'design.test' },
    { origin: 'https://other.test' }, { origin: 'null' }, { 'x-forwarded-proto': '' }, { 'x-forwarded-proto': 'http' },
  ]) assert.equal((await send(list, headers)).status, 403);
  for (const method of ['GET', 'DELETE']) {
    const res = await send(undefined, {}, method);
    assert.equal(res.status, 405);
    assert.equal(res.headers.allow, 'POST');
  }
  for (const authorization of ['', 'Basic invalid', 'Bearer bad extra']) {
    const res = await send(list, { authorization, cookie: 'session=fake', 'x-dev-user-id': 'user', 'mcp-session-id': 'session' });
    assert.equal(res.status, 401);
    assert.match(res.headers['www-authenticate'], /^Bearer/);
  }
  assert.equal(state.attempts, 0);
  assert.equal((await send(list, { authorization: 'Bearer bad' })).status, 401);
  assert.equal((await send(rpc('initialize'), { authorization: 'Bearer incomplete' })).status, 401);
  assert.equal((await send(list, { authorization: 'Bearer down' })).status, 503);
});

test('stateless SDK negotiation, empty notification and per-request visibility across connections', async t => {
  const { send, state } = await fixture(t);
  const init = await send(rpc('initialize', {
    clientInfo: { name: 'test', version: '1' }, capabilities: {}, protocolVersion: 'unknown',
  }), { origin });
  assert.equal(init.status, 200);
  assert.equal(init.json.result.protocolVersion, LATEST_PROTOCOL_VERSION);
  assert.deepEqual(init.json.result.capabilities, { tools: {} });
  const headers = { 'mcp-protocol-version': LATEST_PROTOCOL_VERSION };
  const notification = await send({ jsonrpc: '2.0', method: 'notifications/initialized' }, headers);
  assert.equal(notification.status, 202);
  assert.equal(notification.json, null);
  const names = ['design_get_state', 'design_read_entry', 'design_write_entry'];
  for (const role of ['read', 'both']) {
    const res = await send(list, { ...headers, authorization: 'Bearer ' + role });
    const tools = res.json.result.tools;
    assert.deepEqual(tools.map((tool: { name: string }) => tool.name), role === 'read' ? names.slice(0, 2) : names);
    for (const tool of tools) {
      assert.ok(tool.description);
      assert.equal(tool.inputSchema.additionalProperties, false);
    }
    if (role === 'both') assert.deepEqual(tools[2].inputSchema.required.sort(), Object.keys(write).sort());
  }
  const result = (await send(call('design_get_state'), headers)).json.result;
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.equal(result.structuredContent.projectId, 'design');
  assert.equal(state.attempts, 5);
});

test('protocol errors, invalid UTF-8, batches and oversized requests are rejected without dispatch', async t => {
  const { send, state } = await fixture(t);
  assert.equal((await send(list, { accept: 'text/html' })).status, 406);
  assert.equal((await send(list, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await send(list, { 'content-type': 'text/plain; note=application/json' })).status, 415);
  assert.equal((await send(rpc('tools/call', { name: 'design_get_state', projectId: 'other' }))).json.error.code, -32602);
  assert.equal((await send(call('design_get_state', null))).json.error.code, -32602);
  assert.equal((await send(list, { 'mcp-protocol-version': 'private' })).status, 400);
  assert.equal((await send('{')).json.error.code, -32700);
  assert.equal((await send(rpc('unknown'))).json.error.code, -32601);
  assert.equal((await send(call('__proto__'))).json.error.code, -32602);
  const message = JSON.stringify(call('design_write_entry', { ...write, content: '#invalid' }));
  assert.equal((await send([JSON.parse(message)])).status, 400);
  const [start, end] = message.split('#invalid');
  assert.equal((await send(Buffer.concat([Buffer.from(start!), Buffer.from([255]), Buffer.from(end!)]))).status, 400);
  assert.equal((await send('x'.repeat(2 * 1024 * 1024 + 1))).status, 413);
  assert.equal(state.writes, 0);
});

test('direct calls reauthorize, preserve exact UTF-8 input and use safe structured tool errors', async t => {
  const { send, state } = await fixture(t);
  const check = async (request: unknown, code: string, headers = {}) => {
    const res = await send(request, headers);
    assert.equal(res.status, 200);
    const result = res.json.result;
    assert.equal(result.isError, true);
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    assert.equal(result.structuredContent.error.code, code);
    return result.structuredContent.error;
  };
  const request = call('design_write_entry', write);
  await check(request, 'INSUFFICIENT_SCOPE', { authorization: 'Bearer read' });
  await check(call('design_read_entry', { versionId: 'v' }), 'INVALID_ARGUMENT');
  await check(call('design_get_state', { ['__proto__']: 'other' }), 'INVALID_ARGUMENT');
  await check(call('design_write_entry', { ...write, content: write.content + 'x' }), 'PAYLOAD_TOO_LARGE');
  await check(call('design_read_entry'), 'VERSION_NOT_FOUND');
  state.revoked = true;
  await check(request, 'UNAUTHORIZED');
  state.revoked = false;
  state.outage = true;
  assert.equal((await send(list)).status, 503);
  await check(request, 'AUTH_UNAVAILABLE');
  state.outage = false;
  assert.equal(state.writes, 0);
  assert.equal((await send(request)).json.result.structuredContent.requestId, write.requestId);
  assert.equal(state.writes, 1);
  state.fail = new CloudError('PROJECT_BUSY', 'private', { details: { retryAfterMs: 12, extra: 'private' } });
  const busy = await check(call('design_get_state'), 'PROJECT_BUSY');
  assert.equal(busy.retryAfterMs, 12);
  assert.equal(busy.retryable, true);
  state.fail = new ExternalMcpError({ error: { code: 'REQUEST_CONFLICT', retryable: false, message: 'private' } });
  await check(call('design_get_state'), 'REQUEST_CONFLICT');
  state.fail = new CloudError('CONFLICT', 'private');
  assert.equal((await check(call('design_get_state'), 'RECONCILIATION_REQUIRED')).retryable, false);
  state.fail = new CloudError('REVISION_GC_PURGED', 'private');
  await check(call('design_get_state'), 'REVISION_GC_PURGED');
  state.fail = new ExternalMcpError({ error: { code: 'SHELF_UNAVAILABLE', message: 'private', retryable: true } });
  assert.equal((await check(call('design_get_state'), 'SHELF_UNAVAILABLE')).retryable, true);
  state.fail = new Error('private');
  assert.equal((await check(call('design_get_state'), 'SERVICE_UNAVAILABLE')).retryable, false);
});

test('the SDK client can negotiate, discover and read without a session or an SSE stream', async t => {
  const { send } = await fixture(t);
  const transport = new StreamableHTTPClientTransport(new URL('/mcp', origin), {
    requestInit: { headers: { authorization: 'Bearer read' } },
    // Preserve the public authority while connecting only to the loopback test server.
    async fetch(_, init) {
      const headers = Object.fromEntries(new Headers(init?.headers));
      const { status, json } = await send(init?.body, headers, init?.method);
      return new Response(json && JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } });
    },
  });
  const client = new Client({ name: 'design-test', version: '1' });
  t.after(() => client.close());
  // SDK 1.29 declares sessionId as optional on Transport but as string | undefined on this client.
  await client.connect(transport as Parameters<Client['connect']>[0]);
  assert.equal(transport.sessionId, undefined);
  assert.deepEqual((await client.listTools()).tools.map(tool => tool.name), ['design_get_state', 'design_read_entry']);
  const result = await client.callTool({ name: 'design_get_state' });
  assert.equal(result.isError, false);
  assert.deepEqual(result.structuredContent, { projectId: 'design', entryPath: 'index.html', headRevision: '0',
    currentVersionId: null, versionCount: 0 });
});

test('forwarded HTTPS requires a trusted socket peer and a single HTTPS scheme', async t => {
  const peer = '192.0.2.95';
  const cidrs = ['192.0.2.64/27', '2001:db8:abcd::/48'];
  for (const proxy of [
    { peer }, { peer: '192.0.2.96', cidrs }, { peer: '2001:db8:abce::1', cidrs },
    { peer, cidrs: ['192.0.2.0/33'] }, { peer, cidrs: ['0.0.0.0/0'] }, { peer, cidrs: ['::ffff:0:0/96'] },
    { peer, cidrs: [...cidrs, 'invalid'] },
  ]) {
    const { send, state } = await fixture(t, 'on', origin, proxy);
    assert.equal((await send(list, { 'x-forwarded-for': '192.0.2.65', forwarded: 'for=127.0.0.1;proto=https' })).status, 403);
    assert.equal(state.attempts, 0);
  }
  for (const source of [peer, '::ffff:192.0.2.65', '2001:db8:abcd::1']) {
    const { send, state } = await fixture(t, 'on', origin, { peer: source, cidrs });
    for (const scheme of ['', 'http', 'https, http']) {
      assert.equal((await send(list, { 'x-forwarded-proto': scheme })).status, 403);
    }
    assert.equal((await send(list, { origin: 'https://other.test' })).status, 403);
    assert.equal((await send(list, { host: 'other.test' })).status, 403);
    assert.equal((await send(list)).status, 200);
    assert.equal(state.attempts, 1);
  }
});

test('bad media headers take precedence over malformed request bodies', async t => {
  const { send } = await fixture(t);
  assert.equal((await send('not JSON', { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await send('not JSON', { accept: 'application/json' })).status, 406);
  assert.equal((await send('not JSON', { accept: 'application/json;q=0, text/event-stream' })).status, 406);
  assert.equal((await send(list, { 'content-type': 'APPLICATION/JSON; charset=utf-8',
    accept: 'application/json;q=0.9, text/event-stream' })).status, 200);
});

test('unauthenticated traffic has a small budget isolated from valid credentials', async t => {
  const { send, state } = await fixture(t);
  for (let i = 0; i < 20; i++) {
    assert.equal((await send(list, { authorization: i % 2 ? '' : 'Bearer invalid' })).status, 401);
  }
  for (const authorization of ['', 'Bearer invalid']) {
    const limited = await send(list, { authorization });
    assert.equal(limited.status, 429);
    assert.equal(limited.json.error.code, 'QUOTA_EXCEEDED');
    assert.equal(limited.json.error.retryable, true);
    assert.ok(limited.json.error.retryAfterMs > 0);
  }
  assert.equal((await send(list)).status, 200);
  assert.equal(state.attempts, 12);
});

test('limits follow authenticated credential IDs across connections and reset each minute', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const { send } = await fixture(t);
  const notification = { jsonrpc: '2.0', method: 'notifications/initialized' };
  for (let i = 0; i < 120; i++) assert.equal((await send(notification)).status, 202);
  const limited = await send(list, { authorization: 'Bearer alias' });
  assert.equal(limited.status, 429);
  assert.equal(limited.json.error.retryAfterMs, 60000);
  assert.equal((await send(list, { authorization: 'Bearer read' })).status, 200);
  assert.equal((await send(list, { authorization: '' })).status, 401);
  t.mock.timers.tick(60000);
  assert.equal((await send(list)).status, 200);
});

test('explicit non-retryable quota failures do not invite retries', async t => {
  const { send, state } = await fixture(t);
  state.fail = new ExternalMcpError({ error: { code: 'QUOTA_EXCEEDED', retryable: false, retryAfterMs: 1, message: 'private' } });
  const { json } = await send(call('design_get_state'));
  assert.equal(json.result.isError, true);
  const { error } = json.result.structuredContent;
  assert.equal(error.code, 'QUOTA_EXCEEDED');
  assert.equal(error.retryable, false);
  assert.equal(error.retryAfterMs, undefined);
});
