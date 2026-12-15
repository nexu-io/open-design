import { createServer, type Server } from 'node:http';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestService, testRoute } from '../../shell/test-service';

const fixed = 'https://apps-test.powerformer.net';
const id = 'synthetic-project';
const api = '/api/design/api';
const originHeaders = { 'x-forwarded-host': new URL(fixed).host, 'x-forwarded-proto': 'https', Origin: fixed };
const revision = 'a'.repeat(64);
let root = '';
let upstream: Server;
let service: Awaited<ReturnType<typeof createTestService>>;
let serviceUrl = '';
let daemonCalls: Array<{ path: string; method: string; headers: Record<string, unknown>; body: string }> = [];

async function listen(server: Server): Promise<string> {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing listener');
  return 'http://127.0.0.1:' + address.port;
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'od-test-service-'));
  await mkdir(join(root, revision));
  await writeFile(join(root, revision, 'index.html'), '<h1>Trusted synthetic frame</h1>');
  upstream = createServer(async (req, res) => {
    const pieces: Buffer[] = [];
    for await (const piece of req) pieces.push(Buffer.from(piece));
    daemonCalls.push({ path: req.url ?? '', method: req.method ?? '', headers: req.headers, body: Buffer.concat(pieces).toString() });
    const isAsset = req.url?.includes('/raw/') || req.url?.includes('/preview/');
    res.writeHead(200, {
      'Content-Type': isAsset ? 'text/html' : 'application/json',
      'Set-Cookie': 'synthetic=ignore',
    }).end(isAsset ? '<h1>Synthetic preview</h1>' : JSON.stringify({ projects: [], id }));
  });
  const daemonOrigin = await listen(upstream);
  service = await createTestService({ daemonOrigin, daemonToken: 'test-only-dummy', shellOrigin: fixed, framesRoot: root });
  serviceUrl = await listen(service.server);
});
afterAll(async () => {
  await Promise.all([upstream, service.server].map(server => new Promise<void>(resolve => server.close(() => resolve()))));
  await rm(root, { recursive: true, force: true });
});

describe('fixed Test service policy', () => {
  it('only admits the small synthetic project surface', () => {
    expect(testRoute('GET', api + '/projects')).toMatchObject({ kind: 'read' });
    expect(testRoute('POST', api + '/projects')).toMatchObject({ kind: 'create' });
    expect(testRoute('GET', api + '/projects/' + id + '/preview-url?file=theme.css')).toMatchObject({ kind: 'read' });
    expect(testRoute('POST', api + '/app-config')).toBeNull();
    expect(testRoute('POST', api + '/projects/' + id + '/deploy')).toBeNull();
    expect(testRoute('GET', api + '/projects/' + id + '/unknown')).toBeNull();
    expect(testRoute('GET', api + '/workspace/members')).toBeNull();
  });

  it('requires the fixed host and same origin for writes', async () => {
    const before = daemonCalls.length;
    expect((await fetch(serviceUrl + api + '/projects')).status).toBe(403);
    expect((await fetch(serviceUrl + api + '/projects', { method: 'POST', headers: { ...originHeaders, Origin: 'https://other.invalid' } })).status).toBe(403);
    expect(daemonCalls.length).toBe(before);
  });

  it('constructs synthetic project payloads without forwarding shared identity', async () => {
    const response = await fetch(serviceUrl + api + '/projects', {
      method: 'POST',
      headers: { ...originHeaders, 'content-type': 'application/json', Cookie: 'synthetic=not-forwarded', Authorization: 'Bearer synthetic-client', 'x-od-workspace-id': 'synthetic-untrusted' },
      body: JSON.stringify({ id, name: 'Synthetic', metadata: { kind: 'other', nameSource: 'generated' } }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.has('set-cookie')).toBe(false);
    const call = daemonCalls.at(-1)!;
    expect(call.headers.cookie).toBeUndefined();
    expect(call.headers['x-od-workspace-id']).toBeUndefined();
    expect(call.headers.authorization).toBe('Bearer test-only-dummy');
    expect(JSON.parse(call.body)).toEqual({ id, name: 'Synthetic', skillId: null, designSystemId: null, metadata: { kind: 'other', nameSource: 'generated' } });
  });

  it('rejects non-synthetic creation and blank-scope writes', async () => {
    const before = daemonCalls.length;
    const response = await fetch(serviceUrl + api + '/projects', {
      method: 'POST', headers: { ...originHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ id, name: 'Synthetic', metadata: { importedFrom: 'folder' } }),
    });
    expect(response.status).toBe(400);
    expect(daemonCalls.length).toBe(before);
    expect((await fetch(serviceUrl + api + '/projects/' + id + '/raw/page.html', { headers: { ...originHeaders, Origin: 'null' } })).status).toBe(403);
  });

  it('only allows opaque scoped asset reads and isolates active responses', async () => {
    const response = await fetch(serviceUrl + api + '/projects/' + id + '/preview/scope-test/page.html', { headers: { ...originHeaders, Origin: 'null' } });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-security-policy')).toContain('sandbox');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('preserves the daemon preview-renewal contract without forwarding extra headers', async () => {
    const path = api + '/projects/' + id + '/preview/scope-test/renew';
    expect((await fetch(serviceUrl + path, { method: 'POST', headers: originHeaders })).status).toBe(403);
    const response = await fetch(serviceUrl + path, { method: 'POST', headers: { ...originHeaders, 'x-od-preview-scope-renewal': '1' } });
    expect(response.status).toBe(200);
    expect(daemonCalls.at(-1)?.headers['x-od-preview-scope-renewal']).toBe('1');
  });

  it('accepts real tab state and file editing metadata but reconstructs only synthetic values', async () => {
    const path = api + '/projects/' + id;
    const tabs = await fetch(serviceUrl + path + '/tabs', {
      method: 'PUT', headers: { ...originHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ tabs: ['index.html'], active: 'index.html', browserTabs: [], hasSavedState: true, updatedAt: 123 }),
    });
    expect(tabs.status).toBe(200);
    expect(JSON.parse(daemonCalls.at(-1)!.body)).toEqual({ tabs: ['index.html'], active: 'index.html', browserTabs: [] });
    const save = await fetch(serviceUrl + path + '/files', {
      method: 'POST', headers: { ...originHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'page.html', content: '<h1>synthetic</h1>', versionSource: 'manual', versionLabel: 'edit' }),
    });
    expect(save.status).toBe(200);
    expect(JSON.parse(daemonCalls.at(-1)!.body)).toEqual({ name: 'page.html', content: '<h1>synthetic</h1>', encoding: 'utf8' });
    const invalid = await fetch(serviceUrl + path + '/files', {
      method: 'POST', headers: { ...originHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'not%20literal.html', content: 'synthetic' }),
    });
    expect(invalid.status).toBe(400);
  });

  it('serves only retained trusted frame files with a bounded CSP', async () => {
    const response = await fetch(serviceUrl + '/api/design/__od_frame/' + revision + '/index.html', { headers: originHeaders });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('Trusted synthetic frame');
    expect(response.headers.get('content-security-policy')).toContain("connect-src 'self'");
  });
});
