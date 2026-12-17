import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// Preload an isolated transport in the actual CLI process. Never contact the Test site.
function mockTransport() {
  globalThis.fetch = async (url, init) => {
    const headers = new Headers(init?.headers);
    const bearer = headers.get('authorization');
    if (String(url) !== 'https://open-design-cloud.powerformer.net/mcp' || init?.redirect !== 'error' ||
        headers.has('cookie') || !bearer?.startsWith('Bearer od_mcp_')) throw new Error();
    if (init.method === 'GET') return new Response(null, { status: 405 });
    const { method, params, id } = JSON.parse(String(init.body));
    const respond = (result: object) => Response.json({ jsonrpc: '2.0', id, result });
    if (method === 'initialize') return respond({ protocolVersion: params.protocolVersion,
      capabilities: { tools: {} }, serverInfo: { name: 'test', version: '1' } });
    if (method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (method !== 'tools/call') throw new Error();
    const args = params.arguments;
    const content = '一😀\r\n';
    const projectId = 'project', path = 'index.html', revision = '2', versionId = 'current';
    const result = (data: object, isError = false) => respond({ isError, content: [],
      structuredContent: { ...data, private: bearer } });
    if (params.name === 'design_write_entry') {
      if (args.content === 'busy') return result({ error: { code: 'PROJECT_BUSY', retryable: true,
        retryAfterMs: 1000, message: bearer } }, true);
      if (args.content !== content || args.path !== path || args.expectedRevision !== '1' ||
          Object.keys(args).length !== 4) throw new Error();
      return result({ projectId, requestId: args.requestId, revision, versionId, idempotentReplay: false });
    }
    if (Object.keys(args).length) throw new Error();
    if (params.name === 'design_read_entry') return result({ projectId, versionId, revision, path, content: '😀'.repeat(65536) });
    if (params.name === 'design_get_state') return result({ projectId, headRevision: revision, entryPath: path,
      currentVersionId: versionId, versionCount: 2 });
    throw new Error();
  };
}

async function invoke(args: string[], input = '', fd = '3') {
  const preload = 'data:text/javascript,' + encodeURIComponent('(' + mockTransport.toString() + ')()');
  const child = spawn(process.execPath, ['--import', 'tsx', '--import', preload, 'src/cli.ts',
    'design-entry', ...args, '--token-fd', fd, '--json'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
  });
  const token = 'od_mcp_' + randomBytes(32).toString('base64url');
  const pipe = child.stdio[3]!;
  if (!('end' in pipe)) throw new Error('Expected private pipe');
  let stdout = '', stderr = '';
  child.stdout!.setEncoding('utf8');
  child.stdout!.on('data', chunk => { stdout += chunk; });
  child.stderr!.on('data', chunk => { stderr += chunk; });
  const closed = once(child, 'close');
  // Argument errors can close the descriptor before reading any token.
  pipe.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ECONNRESET' && error.code !== 'EPIPE') throw error;
  });
  pipe.end(token + '\n');
  child.stdin!.end(input);
  const [code] = await closed;
  expect((stdout + stderr).includes(token)).toBe(false);
  expect(stdout.length).toBeGreaterThan(0);
  return { code, data: JSON.parse(stdout) };
}

const requestId = randomUUID();
const write = ['write', '--request-id', requestId, '--path', 'index.html', '--expected-revision', '1', '--prompt-file', '-'];

it('od design-entry reads the registered state and entry and writes with the original request ID', async () => {
  expect(await invoke(['state'])).toEqual({ code: 0, data: { projectId: 'project', headRevision: '2',
    entryPath: 'index.html', currentVersionId: 'current', versionCount: 2 } });
  expect(await invoke(['read'])).toEqual({ code: 0, data: { projectId: 'project', versionId: 'current',
    revision: '2', path: 'index.html', content: '😀'.repeat(65536) } });
  expect(await invoke(write, '一😀\r\n')).toEqual({ code: 0, data: { projectId: 'project', requestId,
    versionId: 'current', revision: '2', idempotentReplay: false } });
});

it('od design-entry preserves safe retry details and rejects tokens on stdin and caller-selected origins', async () => {
  expect(await invoke(write, 'busy')).toEqual({ code: 1,
    data: { error: { code: 'PROJECT_BUSY', retryable: true, retryAfterMs: 1000 } } });
  expect((await invoke(['read'], '', '0')).code).toBe(1);
  expect((await invoke(['read', '--origin', 'https://other.invalid'])).code).toBe(1);
});

it('od design-entry bounds UTF-8 file input before sending', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'entry-'));
  const file = join(dir, 'index.html');
  const args = [...write.slice(0, -1), file];
  try {
    await writeFile(file, '一😀\r\n');
    expect((await invoke(args)).code).toBe(0);
    for (const data of [Buffer.alloc(262145, 65), Buffer.from([0xff])]) {
      await writeFile(file, data);
      expect(await invoke(args)).toEqual({ code: 1, data: { error: { code: 'INVALID_ARGUMENT', retryable: false } } });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
