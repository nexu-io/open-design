import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { chmodSync, closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const session = randomBytes(32).toString('base64url');
const bearer = 'od_mcp_' + randomBytes(32).toString('base64url');
const token = {
  credentialId: randomUUID(), projectId: 'my project', workspaceId: 'team', scopes: ['project.read'],
  createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 3600000).toISOString(), revokedAt: null,
};

async function invoke(origin: string, args: string[], json = true, output: number | 'pipe' | 'closed' = 'pipe') {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'design-mcp', ...args,
    ...(json ? ['--json'] : []), '--session-fd', '3'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe', 'pipe', output === 'closed' ? 'pipe' : output] });
  const result = once(child, 'close');
  let out = '', err = '', secret = '';
  child.stdout!.on('data', data => { out += data; });
  child.stderr!.on('data', data => { err += data; });
  if (output === 'closed') child.stdio[4]!.destroy();
  else child.stdio[4]?.on('data', data => { secret += data; });
  const auth = child.stdio[3]!;
  if (!('end' in auth)) throw new Error('Expected session pipe');
  // Invalid arguments exit before reading the session pipe.
  auth.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ECONNRESET' && error.code !== 'EPIPE') throw error;
  });
  auth.end(JSON.stringify({ origin, session, workspaceId: 'team', workspaceMemberId: 'member' }));
  const [code] = await result;
  expect([session, bearer, 'private'].some(value => (out + err).includes(value))).toBe(false);
  return { code, delivered: secret.trim() === bearer, empty: !secret, output: json ? JSON.parse(out) : out + err };
}

it('od design-mcp delivers the PAT only on a private descriptor and projects safe metadata', async () => {
  const calls: unknown[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push([req.method, req.url, body && JSON.parse(body)]);
    if (req.headers.cookie !== 'od_session=' + session || req.headers.origin !== 'http://' + req.headers.host ||
        req.headers['x-od-workspace-id'] !== 'team' || req.headers['x-od-workspace-member-id'] !== 'member') {
      res.writeHead(403).end();
      return;
    }
    if (req.url?.includes('/bad/')) {
      res.writeHead(403).end(JSON.stringify({ error: { code: 'INSUFFICIENT_SCOPE', message: session, details: bearer } }));
      return;
    }
    if (req.url?.includes('/redirect/')) {
      res.writeHead(307, { location: '/unexpected' }).end();
      return;
    }
    const metadata = { ...token, private: session, ...(body && JSON.parse(body)),
      ...(req.method === 'DELETE' && { revokedAt: new Date().toISOString() }) };
    res.writeHead(req.method === 'POST' ? 201 : 200).end(JSON.stringify({ token: metadata, tokens: [metadata], bearer }));
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing address');
    const origin = 'http://127.0.0.1:' + address.port;
    const base = '/api/design/projects/my%20project/mcp-tokens';
    const create = ['create', token.projectId, '--token-fd', '4'];
    expect(await invoke(origin, create)).toMatchObject({ code: 0, output: { token }, delivered: true });
    expect(await invoke(origin, [...create, '--write'])).toMatchObject({ code: 0, delivered: true,
      output: { token: { scopes: ['project.read', 'project.write'] } } });
    expect(await invoke(origin, ['list', token.projectId])).toMatchObject({ code: 0, output: { tokens: [token] }, empty: true });
    expect(await invoke(origin, ['config', token.projectId])).toMatchObject({ code: 0, empty: true,
      output: { url: origin + '/mcp' } });
    expect(await invoke(origin, ['revoke', token.projectId, token.credentialId])).toMatchObject({ code: 0, empty: true,
      output: { token: { revokedAt: expect.any(String) } } });
    expect(calls).toEqual([
      ['POST', base, { scopes: ['project.read'] }], ['POST', base, { scopes: ['project.read', 'project.write'] }],
      ['GET', base, ''], ['GET', base, ''], ['DELETE', base + '/' + token.credentialId, ''],
    ]);
    expect((await invoke(origin, ['list', 'bad'], false)).output).toContain('temporarily read-only');
    expect((await invoke(origin, ['list', 'bad'])).output.error.code).toBe('INSUFFICIENT_SCOPE');
    expect((await invoke(origin, ['list', 'redirect'])).code).toBe(1);
    expect(calls).toHaveLength(8);
  } finally { server.close(); }
}, 30000);

it('rejects unsafe origins, traversal and missing or aliased output descriptors before issuance', async () => {
  for (const args of [['create', 'p'], ['create', 'p', '--token-fd', '1'], ['create', 'p', '--token-fd', '3'],
    ['list', '..'], ['list', 'p', '--write']]) {
    expect(await invoke('http://127.0.0.1', args)).toMatchObject({ code: 1, empty: true, output: { error: { code: 'INVALID_ARGUMENT' } } });
  }
  expect(await invoke('https://other.invalid', ['list', 'p'])).toMatchObject({
    code: 1, empty: true, output: { error: { code: 'INVALID_CLOUD_SESSION' } },
  });
}, 30000);

it.skipIf(process.platform === 'win32')('checks file permissions, emptiness and fd writability before requesting a PAT', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'od-mcp-'));
  const file = join(dir, 'token');
  const args = ['create', token.projectId, '--token-fd', '4'];
  let calls = 0;
  const server = createServer((req, res) => {
    calls++;
    req.resume();
    res.writeHead(201).end(JSON.stringify({ token, bearer }));
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing address');
    const origin = 'http://127.0.0.1:' + address.port;
    const run = async (mode: number, content: string, flags: string) => {
      writeFileSync(file, content, { mode: 0o600 });
      chmodSync(file, mode);
      const fd = openSync(file, flags);
      try { return await invoke(origin, args, true, fd); }
      finally { closeSync(fd); }
    };
    expect(await run(0o644, '', 'r+')).toMatchObject({ code: 1 });
    expect(await run(0o600, 'existing', 'r+')).toMatchObject({ code: 1 });
    expect(readFileSync(file, 'utf8')).toBe('existing');
    expect(await run(0o600, '', 'r')).toMatchObject({ code: 1, output: { error: { code: 'INVALID_ARGUMENT' } } });
    expect(calls).toBe(0);
    expect(await run(0o600, '', 'w')).toMatchObject({ code: 0, output: { token } });
    expect(readFileSync(file, 'utf8') === bearer).toBe(true);
    expect(calls).toBe(1);
    const failure = await invoke(origin, args, true, 'closed');
    expect(failure).toMatchObject({ code: 1, output: { error: { code: 'TOKEN_DELIVERY_FAILED' } } });
    expect(failure.output.error.message).toContain(token.credentialId);
    expect(calls).toBe(2);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
