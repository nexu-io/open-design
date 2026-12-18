import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const session = 's'.repeat(43);

function isExpectedPipeClose(error: unknown): boolean {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  return code === 'ECONNRESET' || code === 'EPIPE';
}

async function invoke(origin: string, args: string[], input = '') {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'pilot', ...args,
    '--json', '--session-fd', '3'], { cwd: root, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] });
  const auth = child.stdio[3]!;
  if (!('end' in auth)) throw new Error('Expected a writable pipe');
  // On Linux, stdio[3] is an AF_UNIX socketpair: when the child exits before reading
  // fd 3 (e.g. rejecting `..` traversal in argv), closing the unread peer emits ECONNRESET.
  // Likewise, non-start subcommands exit without reading stdin (EPIPE).
  auth.on('error', error => { if (!isExpectedPipeClose(error)) throw error; });
  child.stdin!.on('error', error => { if (!isExpectedPipeClose(error)) throw error; });
  const result = once(child, 'close');
  let out = '', err = '';
  child.stdout!.on('data', data => { out += data; });
  child.stderr!.on('data', data => { err += data; });
  auth.end(JSON.stringify({ origin, session, workspaceId: 'team', workspaceMemberId: 'member' }));
  child.stdin!.end(input);
  const [code] = await result;
  auth.destroy();
  expect(out + err).not.toContain(session);
  return { code, output: JSON.parse(out) };
}

describe('od pilot', () => {
  it('uses the authenticated cloud routes and keeps the prompt and session on separate inputs', async () => {
    const calls: unknown[] = [];
    const dir = await mkdtemp(join(tmpdir(), 'od-pilot-'));
    const server = createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      calls.push([req.method, req.url, body && JSON.parse(body)]);
      if (req.headers.cookie !== 'od_session=' + session || req.headers.origin !== 'http://' + req.headers.host ||
          req.headers['x-od-workspace-id'] !== 'team' || req.headers['x-od-workspace-member-id'] !== 'member') {
        res.writeHead(403).end();
        return;
      }
      if (req.url?.endsWith('/redirect')) {
        res.writeHead(307, { location: '/unexpected' }).end();
        return;
      }
      const requestId = body && JSON.parse(body).requestId || 'r1';
      const state = req.method === 'GET' ? 'running' : req.url?.endsWith('/cancel') ? 'cancelled' : 'queued';
      res.end(JSON.stringify({ requestId, state, privateField: session }));
    });
    try {
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('No test server');
      const origin = 'http://127.0.0.1:' + address.port;
      const path = join(dir, 'question.txt');
      await writeFile(path, 'second question');
      const base = '/api/design/projects/my%20project/pilot/runs';
      const run = (action: string, id = 'r1', file?: string) => invoke(origin,
        [action, 'my project', id, ...(file ? ['--prompt-file', file] : [])], 'first question');
      expect(await run('start', 'r1', '-')).toEqual({ code: 0, output: { requestId: 'r1', state: 'queued' } });
      expect((await run('status')).output.state).toBe('running');
      expect((await run('cancel')).output.state).toBe('cancelled');
      expect((await run('start', 'r2', path)).output.requestId).toBe('r2');
      expect((await run('status', 'redirect')).code).toBe(1);
      expect(calls).toEqual([
        ['POST', base, { requestId: 'r1', text: 'first question' }],
        ['GET', base + '/r1', ''], ['POST', base + '/r1/cancel', {}],
        ['POST', base, { requestId: 'r2', text: 'second question' }],
        ['GET', base + '/redirect', ''],
      ]);
    } finally {
      server.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 30000);

  it('rejects an insecure remote session and traversal before sending', async () => {
    expect(await invoke('http://example.invalid', ['status', 'p', 'r'])).toEqual({
      code: 1, output: { error: 'INVALID_CLOUD_SESSION' },
    });
    expect(await invoke('https://example.invalid', ['cancel', '..', 'r'])).toEqual({
      code: 1, output: { error: 'INVALID_ARGUMENT' },
    });
  }, 15000);
});
