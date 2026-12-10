import http from 'node:http';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve as pathResolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const execFileP = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));
const DAEMON_ROOT = pathResolve(__dirname, '..');
const REPO_ROOT = pathResolve(__dirname, '../../..');
const CLI_SRC = pathResolve(__dirname, '../src/cli.ts');
const TSX_CLI = pathResolve(REPO_ROOT, 'node_modules/tsx/dist/cli.mjs');

interface CapturedRequest {
  method: string;
  url: string;
}

interface StubResponse {
  status: number;
  body: unknown;
}

interface StubServer {
  baseUrl: string;
  requests: CapturedRequest[];
  setResponder: (fn: (req: CapturedRequest) => StubResponse) => void;
  close: () => Promise<void>;
}

async function startStubServer(): Promise<StubServer> {
  const requests: CapturedRequest[] = [];
  let responder: (req: CapturedRequest) => StubResponse = () => ({
    status: 404,
    body: { error: 'unexpected request' },
  });
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const captured = {
        method: req.method ?? '',
        url: req.url ?? '',
      };
      requests.push(captured);
      const response = responder(captured);
      res.statusCode = response.status;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(response.body));
    });
  });
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('stub server has no address');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    requests,
    setResponder: (fn) => {
      responder = fn;
    },
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.close((err) => (err ? rejectClose(err) : resolveClose()));
      }),
  };
}

async function runCli(args: string[]): Promise<{ stdout: string; stderr: string; code: number | null }> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.NODE_OPTIONS;
  try {
    const { stdout, stderr } = await execFileP(
      process.execPath,
      [TSX_CLI, CLI_SRC, ...args],
      {
        cwd: DAEMON_ROOT,
        env,
        timeout: 15_000,
        maxBuffer: 4 * 1024 * 1024,
      },
    );
    return { stdout, stderr, code: 0 };
  } catch (err) {
    const failed = err as { stdout?: string; stderr?: string; code?: number | null };
    return {
      stdout: failed.stdout ?? '',
      stderr: failed.stderr ?? '',
      code: failed.code ?? 1,
    };
  }
}

// #9730: `od version` keeps the bare version on its first line so scripts that
// read it are unaffected, and adds the optional instance name on a second line
// only when the daemon reports one.
function versionBody(instanceName: string | null) {
  return {
    version: {
      version: '1.2.3',
      channel: 'stable',
      packaged: false,
      platform: 'linux',
      arch: 'x64',
      capabilities: { slideRenderer: false },
    },
    instance: { name: instanceName },
  };
}

describe('od version CLI', () => {
  let stub: StubServer;

  beforeAll(async () => {
    stub = await startStubServer();
  });

  afterAll(async () => {
    await stub.close();
  });

  beforeEach(() => {
    stub.requests.length = 0;
    stub.setResponder(() => ({ status: 404, body: { error: 'unexpected request' } }));
  });

  it('prints the version, then the instance name when one is configured', async () => {
    stub.setResponder((req) =>
      req.url === '/api/version'
        ? { status: 200, body: versionBody('Atelier Éloïse — "staging" #2') }
        : { status: 404, body: { error: 'unexpected request' } },
    );

    const result = await runCli(['version', '--daemon-url', stub.baseUrl]);

    expect(result.code).toBe(0);
    expect(result.stdout).toBe('1.2.3\ninstance: Atelier Éloïse — "staging" #2\n');
    expect(stub.requests).toEqual([{ method: 'GET', url: '/api/version' }]);
  });

  it('prints only the version when no instance name is configured', async () => {
    stub.setResponder(() => ({ status: 200, body: versionBody(null) }));

    const result = await runCli(['version', '--daemon-url', stub.baseUrl]);

    expect(result.code).toBe(0);
    expect(result.stdout).toBe('1.2.3\n');
  });

  it('prints only the version against an older daemon without the field', async () => {
    const { instance: _omitted, ...older } = versionBody(null);
    stub.setResponder(() => ({ status: 200, body: older }));

    const result = await runCli(['version', '--daemon-url', stub.baseUrl]);

    expect(result.code).toBe(0);
    expect(result.stdout).toBe('1.2.3\n');
  });

  it('passes the instance name through --json unchanged', async () => {
    stub.setResponder(() => ({ status: 200, body: versionBody('Studio Nord') }));

    const result = await runCli(['version', '--json', '--daemon-url', stub.baseUrl]);

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual(versionBody('Studio Nord'));
  });
});
