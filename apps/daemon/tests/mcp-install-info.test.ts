import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import express from 'express';
import { SIDECAR_ENV } from '@open-design/sidecar-proto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { isLocalSameOrigin } from '../src/origin-validation.js';
import { buildMcpInstallPayload, publicBaseUrlFromEnv } from '../src/mcp-install-info.js';

// The install-info endpoint is a self-contained handler that resolves
// absolute paths to node + cli.js so the Settings → MCP server panel
// can render snippets that work regardless of PATH. We re-build a
// minimal Express app rather than booting the full daemon (which needs
// SQLite, sidecar, fs scaffolding), but the payload itself is built by
// the same exported helper the production handler uses, so any shape
// divergence (env, args, buildHint) would fail this test.

interface InstallInfoOpts {
  cliPath: string;
  port: number;
  /** Stand-in for `process.env`. Lets each test simulate sidecar vs
   *  non-sidecar daemon launches and custom transport endpoints without
   *  mutating the real process env. */
  env?: NodeJS.ProcessEnv;
  /** Opaque inherited sidecar client entries already selected by
   *  SidecarFactory. Tests keep the transport key deliberately generic. */
  sidecarEnv?: Record<string, string>;
  /** Stand-in for the daemon's resolved RUNTIME_DATA_DIR (issue #848).
   *  Pinned in the snippet env so IDE-spawned MCP processes write to
   *  the same directory the daemon already uses. */
  dataDir: string;
}

interface InstallInfoPayload {
  command: string;
  args: string[];
  env: Record<string, string>;
  daemonUrl: string | null;
  platform: NodeJS.Platform;
  cliExists: boolean;
  nodeExists: boolean;
  buildHint: string | null;
  webBaseUrl: string | null;
  publicBaseUrl: string | null;
}

interface InstallInfoApp extends express.Express {
  _resolveCalls: () => number;
}

async function readInstallInfo(res: Response): Promise<InstallInfoPayload> {
  return (await res.json()) as InstallInfoPayload;
}

function makeInstallInfoApp({ cliPath, port, env = {}, sidecarEnv = {}, dataDir }: InstallInfoOpts): InstallInfoApp {
  const app = express();

  const TTL_MS = 5000;
  let cache: {
    t: number;
    payload: object;
    webPort: string | null;
    publicBaseUrl: string | null;
  } | null = null;
  let resolveCalls = 0;

  app.get('/api/mcp/install-info', (req, res) => {
    if (!isLocalSameOrigin(req, port)) {
      return res.status(403).json({ error: 'cross-origin request rejected' });
    }
    const now = Date.now();
    const webPort = env[SIDECAR_ENV.WEB_PORT] ?? null;
    const publicBaseUrl = publicBaseUrlFromEnv(env);
    if (
      cache
      && cache.webPort === webPort
      && cache.publicBaseUrl === publicBaseUrl
      && now - cache.t < TTL_MS
    ) {
      return res.json(cache.payload);
    }
    resolveCalls += 1;

    // Mirror the production handler's sidecar detection so this test
    // exercises the same path; the helper below is the same one
    // server.ts calls.
    const inheritedSidecarEnv = { ...sidecarEnv };
    const isSidecarMode = Object.keys(inheritedSidecarEnv).length > 0;
    for (const key of [
      'OD_MCP_BOOTSTRAP_COMMAND',
      'OD_MCP_BOOTSTRAP_ARGS',
    ] as const) {
      const value = env[key];
      if (value != null && value.length > 0) inheritedSidecarEnv[key] = value;
    }
    const webPortNum = webPort == null ? Number.NaN : Number(webPort);
    const webBaseUrl =
      publicBaseUrl
      ?? (Number.isFinite(webPortNum) && webPortNum > 0
        ? `http://127.0.0.1:${webPortNum}`
        : null);
    const payload = buildMcpInstallPayload({
      cliPath,
      cliExists: fs.existsSync(cliPath),
      execPath: process.execPath,
      nodeExists: fs.existsSync(process.execPath),
      port,
      platform: process.platform,
      dataDir,
      electronAsNode: env.ELECTRON_RUN_AS_NODE === '1',
      isSidecarMode,
      sidecarEnv: inheritedSidecarEnv,
      webBaseUrl,
      publicBaseUrl,
    });
    cache = { t: now, payload, webPort, publicBaseUrl };
    res.json(payload);
  });

  // Test-only escape hatch so assertions can prove the cache cold-paths.
  const typedApp = app as InstallInfoApp;
  typedApp._resolveCalls = () => resolveCalls;
  return typedApp;
}

interface Harness {
  app: InstallInfoApp;
  server: http.Server;
  port: number;
  baseUrl: string;
}

async function startHarness(
  cliPath: string,
  env: NodeJS.ProcessEnv,
  dataDir: string,
  sidecarEnv: Record<string, string> = {},
): Promise<Harness> {
  // Pick a free port first so the handler can compare against it for
  // isLocalSameOrigin.
  const port: number = await new Promise((resolveListen) => {
    const tmp = http.createServer();
    tmp.listen(0, '127.0.0.1', () => {
      const p = (tmp.address() as { port: number }).port;
      tmp.close(() => resolveListen(p));
    });
  });
  const app = makeInstallInfoApp({ cliPath, port, env, sidecarEnv, dataDir });
  const server: http.Server = await new Promise((resolveStart) => {
    const handle = app.listen(port, '127.0.0.1', () => resolveStart(handle));
  });
  return { app, server, port, baseUrl: `http://127.0.0.1:${port}` };
}

describe('GET /api/mcp/install-info', () => {
  const inheritedSidecarEnv = { OD_TEST_SIDECAR_CAPABILITY: 'opaque-client-capability' };
  let tmpDir: string;
  let cliPath: string;
  let dataDir: string;
  // Tests share the tmpDir but each top-level case spins its own
  // app instance so different env configurations stay isolated.
  let nonSidecar: { server: http.Server; port: number; app: InstallInfoApp };

  beforeAll(
    () =>
      new Promise<void>((resolveBoot) => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'od-mcp-info-'));
        cliPath = path.join(tmpDir, 'cli.js');
        fs.writeFileSync(cliPath, '// stub\n', 'utf8');
        dataDir = path.join(tmpDir, 'data');
        fs.mkdirSync(dataDir, { recursive: true });
        const tmp = http.createServer();
        tmp.listen(0, '127.0.0.1', () => {
          const port = (tmp.address() as { port: number }).port;
          tmp.close(() => {
            const app = makeInstallInfoApp({ cliPath, port, env: {}, dataDir });
            const server = app.listen(port, '127.0.0.1', () => {
              nonSidecar = { server, port, app };
              resolveBoot();
            });
          });
        });
      }),
  );

  afterAll(
    () =>
      new Promise<void>((resolve) => {
        nonSidecar.server.close(() => {
          fs.rmSync(tmpDir, { recursive: true, force: true });
          resolve();
        });
      }),
  );

  afterEach(() => {
    delete process.env.OD_ALLOWED_ORIGINS;
    delete process.env.OD_BIND_HOST;
  });

  it('non-sidecar launch bakes --daemon-url so custom ports keep working', async () => {
    const { port } = nonSidecar;
    const res = await fetch(`http://127.0.0.1:${port}/api/mcp/install-info`);
    expect(res.status).toBe(200);
    const body = await readInstallInfo(res);
    expect(body.command).toBe(process.execPath);
    // Direct `od` launches have no inherited sidecar client; the snippet bakes the
    // URL so the spawned `od mcp` reaches the right port without any
    // discovery.
    expect(body.args).toEqual([cliPath, 'mcp', '--daemon-url', `http://127.0.0.1:${port}`]);
    // env always carries OD_DATA_DIR (issue #848); no sidecar keys in
    // a non-sidecar launch.
    expect(body.env).toEqual({ OD_DATA_DIR: dataDir });
    expect(body.daemonUrl).toBe(`http://127.0.0.1:${port}`);
    expect(body.platform).toBe(process.platform);
    expect(body.cliExists).toBe(true);
    expect(body.nodeExists).toBe(true);
    expect(body.buildHint).toBeNull();
  });

  it('pins OD_DATA_DIR in the env so IDE-spawned MCP processes write to the daemon data dir (issue #848)', async () => {
    const { port } = nonSidecar;
    const res = await fetch(`http://127.0.0.1:${port}/api/mcp/install-info`);
    const body = await readInstallInfo(res);
    expect(body.env).toBeDefined();
    expect(body.env.OD_DATA_DIR).toBe(dataDir);
  });

  it('rejects cross-origin requests with 403', async () => {
    const { port } = nonSidecar;
    const res = await fetch(`http://127.0.0.1:${port}/api/mcp/install-info`, {
      headers: { Origin: 'https://evil.com' },
    });
    expect(res.status).toBe(403);
  });

  it('accepts requests with no Origin header (loopback fetch)', async () => {
    const { port } = nonSidecar;
    const res = await fetch(`http://127.0.0.1:${port}/api/mcp/install-info`);
    expect(res.status).toBe(200);
  });

  it('accepts requests with matching localhost Origin', async () => {
    const { port } = nonSidecar;
    const res = await fetch(`http://127.0.0.1:${port}/api/mcp/install-info`, {
      headers: { Origin: `http://127.0.0.1:${port}` },
    });
    expect(res.status).toBe(200);
  });

  it('accepts explicitly configured deployment origins', async () => {
    const { port } = nonSidecar;
    process.env.OD_ALLOWED_ORIGINS = `https://od.example.com,http://203.0.113.10:${port}`;
    const res = await fetch(`http://127.0.0.1:${port}/api/mcp/install-info`, {
      headers: {
        Host: 'od.example.com',
        Origin: 'https://od.example.com',
      },
    });
    expect(res.status).toBe(200);
  });

  it('caches the payload across rapid calls', async () => {
    const { port, app } = nonSidecar;
    const before = app._resolveCalls();
    await fetch(`http://127.0.0.1:${port}/api/mcp/install-info`);
    await fetch(`http://127.0.0.1:${port}/api/mcp/install-info`);
    await fetch(`http://127.0.0.1:${port}/api/mcp/install-info`);
    const after = app._resolveCalls();
    // 3 rapid calls add at most 1 fresh resolve, not 3.
    expect(after - before).toBeLessThanOrEqual(1);
  });

  it('sidecar launch omits --daemon-url and forwards only the opaque client capability', async () => {
    const { port, server } = await startHarness(cliPath, {}, dataDir, inheritedSidecarEnv);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/mcp/install-info`);
      const body = await readInstallInfo(res);
      expect(body.args).toEqual([cliPath, 'mcp']);
      expect(body.env).toEqual({
        OD_DATA_DIR: dataDir,
        ...inheritedSidecarEnv,
      });
    } finally {
      await new Promise<void>((done) => server?.close(() => done()));
    }
  });

  it('returns the live packaged web URL immediately when the registered dynamic port changes', async () => {
    const env: NodeJS.ProcessEnv = {};
    const { port, server } = await startHarness(cliPath, env, dataDir, inheritedSidecarEnv);
    try {
      const before = await readInstallInfo(
        await fetch(`http://127.0.0.1:${port}/api/mcp/install-info`),
      );
      expect(before.webBaseUrl).toBeNull();

      env[SIDECAR_ENV.WEB_PORT] = '64248';
      const firstRegistration = await readInstallInfo(
        await fetch(`http://127.0.0.1:${port}/api/mcp/install-info`),
      );
      expect(firstRegistration.webBaseUrl).toBe('http://127.0.0.1:64248');

      // A restarted packaged runtime may bind a different ephemeral port.
      // The 5-second install-info cache must not keep returning the old one.
      env[SIDECAR_ENV.WEB_PORT] = '53421';
      const afterRestart = await readInstallInfo(
        await fetch(`http://127.0.0.1:${port}/api/mcp/install-info`),
      );
      expect(afterRestart.webBaseUrl).toBe('http://127.0.0.1:53421');
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  });

  it('pins the packaged headless bootstrap in the installed MCP config', async () => {
    const bootstrapArgs =
      '["-g","-j","/Applications/Open Design.app","--args","--headless"]';
    const { port, server } = await startHarness(
      cliPath,
      {
        OD_MCP_BOOTSTRAP_COMMAND: '/usr/bin/open',
        OD_MCP_BOOTSTRAP_ARGS: bootstrapArgs,
      },
      dataDir,
      inheritedSidecarEnv,
    );
    try {
      const res = await fetch(
        `http://127.0.0.1:${port}/api/mcp/install-info`,
      );
      const body = await readInstallInfo(res);
      expect(body.env).toEqual({
        OD_DATA_DIR: dataDir,
        ...inheritedSidecarEnv,
        OD_MCP_BOOTSTRAP_COMMAND: '/usr/bin/open',
        OD_MCP_BOOTSTRAP_ARGS: bootstrapArgs,
      });
    } finally {
      await new Promise<void>((done) => server?.close(() => done()));
    }
  });

  it('sidecar capability values are forwarded without interpretation', async () => {
    const customCapability = { OD_TEST_SIDECAR_CAPABILITY: 'opaque-non-default-value' };
    const { port, server } = await startHarness(
      cliPath,
      {},
      dataDir,
      customCapability,
    );
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/mcp/install-info`);
      const body = await readInstallInfo(res);
      expect(body.args).toEqual([cliPath, 'mcp']);
      expect(body.env).toEqual({
        OD_DATA_DIR: dataDir,
        ...customCapability,
      });
    } finally {
      await new Promise<void>((done) => server?.close(() => done()));
    }
  });

  it('does not infer sidecar mode from unrelated legacy hints', async () => {
    const { port, server } = await startHarness(
      cliPath,
      {
        [SIDECAR_ENV.NAMESPACE]: 'foo',
        OD_UNRELATED_RUNTIME_HINT: '/var/run/open-design',
      },
      dataDir,
    );
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/mcp/install-info`);
      const body = await readInstallInfo(res);
      expect(body.env).toEqual({
        OD_DATA_DIR: dataDir,
      });
      expect(body.args).toContain('--daemon-url');
    } finally {
      await new Promise<void>((done) => server?.close(() => done()));
    }
  });

  it('forwards and advertises validated OD_PUBLIC_BASE_URL in install-info and env', async () => {
    const env: NodeJS.ProcessEnv = {
      [SIDECAR_ENV.WEB_PORT]: '64248',
      OD_PUBLIC_BASE_URL: 'https://studio.example.com/design///',
    };
    const { port, server } = await startHarness(cliPath, env, dataDir);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/mcp/install-info`);
      const body = await readInstallInfo(res);
      expect(body.publicBaseUrl).toBe('https://studio.example.com/design');
      expect(body.webBaseUrl).toBe('https://studio.example.com/design');
      expect(body.env.OD_PUBLIC_BASE_URL).toBe('https://studio.example.com/design');

      // Invalid OD_PUBLIC_BASE_URL is rejected and falls back to OD_WEB_PORT immediately.
      env.OD_PUBLIC_BASE_URL = 'https://user:pass@studio.example.com/design';
      const afterInvalid = await readInstallInfo(
        await fetch(`http://127.0.0.1:${port}/api/mcp/install-info`),
      );
      expect(afterInvalid.publicBaseUrl).toBeNull();
      expect(afterInvalid.webBaseUrl).toBe('http://127.0.0.1:64248');
      expect(afterInvalid.env.OD_PUBLIC_BASE_URL).toBeUndefined();
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  });
});
