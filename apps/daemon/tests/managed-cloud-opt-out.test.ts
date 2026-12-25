// #9729: a self-hosted operator can turn off OpenDesign-managed cloud agents
// with one daemon setting. These cases pin the parser, the agent list, the
// AMR account routes, the managed media/stock paths and the delayed terminal
// report delivery. Each disabled path must answer before it reads stored
// credentials, spawns the Vela CLI or sends a request.

import { execFile } from 'node:child_process';
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AppConfigPrefs } from '../src/app-config.js';
import {
  isManagedCloudAgentDisabled,
  isManagedCloudMediaProviderDisabled,
  ManagedCloudDisabledError,
  readManagedCloudPolicy,
} from '../src/integrations/managed-cloud-policy.js';
import { testAgentConnection } from '../src/connectionTest.js';
import { generateMedia } from '../src/media/index.js';
import { stockSearch } from '../src/media/stock-search.js';
import { searchVelaStockPhotos } from '../src/media/vela-stock-search.js';
import { mediaTaskErrorFromFailure } from '../src/media/task-error.js';
import { registerVelaRoutes } from '../src/routes/vela.js';
import { offeredAgentDefs } from '../src/runtimes/detection.js';
import { startAmrTerminalReportDeliveryAfterBind } from '../src/server.js';

const DISABLED: NodeJS.ProcessEnv = { OD_DISABLE_MANAGED_CLOUD: 'agents' };

describe('readManagedCloudPolicy', () => {
  it('changes nothing when the setting is absent or blank', () => {
    expect(readManagedCloudPolicy({})).toEqual({ disabled: [], unknown: [] });
    expect(readManagedCloudPolicy({ OD_DISABLE_MANAGED_CLOUD: '  ' })).toEqual({
      disabled: [],
      unknown: [],
    });
  });

  it('accepts capability keys and `all`, case- and separator-insensitive', () => {
    expect(readManagedCloudPolicy(DISABLED).disabled).toEqual(['agents']);
    expect(readManagedCloudPolicy({ OD_DISABLE_MANAGED_CLOUD: ' Agents ' }).disabled).toEqual(['agents']);
    expect(readManagedCloudPolicy({ OD_DISABLE_MANAGED_CLOUD: 'ALL' }).disabled).toEqual(['agents']);
  });

  it('reports keys this build does not enforce instead of accepting them silently', () => {
    expect(
      readManagedCloudPolicy({ OD_DISABLE_MANAGED_CLOUD: 'agents, collaboration publishing' }),
    ).toEqual({ disabled: ['agents'], unknown: ['collaboration', 'publishing'] });
    expect(isManagedCloudAgentDisabled('amr', { OD_DISABLE_MANAGED_CLOUD: 'collaboration' })).toBe(false);
  });

  it('only matches managed agents and managed media providers', () => {
    expect(isManagedCloudAgentDisabled('amr', DISABLED)).toBe(true);
    expect(isManagedCloudAgentDisabled('claude', DISABLED)).toBe(false);
    expect(isManagedCloudAgentDisabled('amr', {})).toBe(false);
    expect(isManagedCloudMediaProviderDisabled('vela', DISABLED)).toBe(true);
    expect(isManagedCloudMediaProviderDisabled('openai', DISABLED)).toBe(false);
  });
});

describe('agent list', () => {
  it('stops offering the managed AMR agent and keeps every local agent', () => {
    const all = offeredAgentDefs({}).map((def) => def.id);
    const offered = offeredAgentDefs(DISABLED).map((def) => def.id);
    expect(all).toContain('amr');
    expect(offered).not.toContain('amr');
    expect(offered).toEqual(all.filter((id) => id !== 'amr'));
  });
});

describe('AMR account routes', () => {
  let server: Server | null = null;
  let dataDir: string | null = null;

  afterEach(async () => {
    if (server) {
      const toClose = server;
      server = null;
      await new Promise<void>((resolve) => toClose.close(() => resolve()));
    }
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    dataDir = null;
  });

  const start = async (env: NodeJS.ProcessEnv) => {
    dataDir = mkdtempSync(path.join(tmpdir(), 'od-managed-cloud-'));
    const readAppConfig = vi.fn(async () => ({ agentCliEnv: {} }) as AppConfigPrefs);
    const app = express();
    app.use(express.json());
    registerVelaRoutes(app, {
      paths: { RUNTIME_DATA_DIR: dataDir },
      appConfig: { readAppConfig },
      http: {},
      env,
    });
    server = createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    return { baseUrl: `http://127.0.0.1:${port}`, readAppConfig };
  };

  it('refuses sign-in, status and model reads before touching stored credentials', async () => {
    const { baseUrl, readAppConfig } = await start(DISABLED);
    const requests: Array<[string, RequestInit?]> = [
      ['/api/integrations/vela/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }],
      ['/api/integrations/vela/status'],
      ['/api/integrations/vela/wallet'],
      ['/api/integrations/vela/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }],
      ['/api/integrations/vela/api-proxy/v1/anything'],
      ['/api/amr/models'],
      ['/api/amr/web-intent', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }],
    ];
    for (const [route, init] of requests) {
      const response = await fetch(`${baseUrl}${route}`, init);
      expect(response.status, route).toBe(403);
      expect(await response.json(), route).toMatchObject({
        error: { code: 'MANAGED_CLOUD_DISABLED', message: expect.stringContaining('OD_DISABLE_MANAGED_CLOUD') },
      });
    }
    expect(readAppConfig).not.toHaveBeenCalled();
  });

  it('leaves AMR analytics mirroring and the public message feed to a later key', async () => {
    const { baseUrl } = await start(DISABLED);
    const response = await fetch(`${baseUrl}/api/integrations/vela/analytics-entry`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    // The route's own validation answers, so the guard let it through.
    expect(response.status).toBe(400);
  });

  it('keeps the current behaviour when the setting is absent', async () => {
    const { baseUrl } = await start({});
    const response = await fetch(`${baseUrl}/api/integrations/vela/analytics-entry`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(response.status).toBe(400);
    const login = await fetch(`${baseUrl}/api/amr/web-intent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(login.status).not.toBe(403);
  });
});

describe('managed media and stock search', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('does not run the Vela CLI for stock search', async () => {
    vi.stubEnv('OD_DISABLE_MANAGED_CLOUD', 'agents');
    const runCommand = vi.fn(async () => '{}');
    await expect(
      searchVelaStockPhotos(
        { slots: [], requestTimeoutMs: 1_000, budgetMs: 1_000, concurrency: 1 },
        runCommand,
      ),
    ).rejects.toBeInstanceOf(ManagedCloudDisabledError);
    expect(runCommand).not.toHaveBeenCalled();
  });

  it('refuses a managed media model before the prompt leaves the machine', async () => {
    vi.stubEnv('OD_DISABLE_MANAGED_CLOUD', 'agents');
    const root = mkdtempSync(path.join(tmpdir(), 'od-managed-media-'));
    const projectsRoot = path.join(root, '.od', 'projects');
    mkdirSync(path.join(projectsRoot, 'project-1'), { recursive: true });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      await expect(
        generateMedia({
          projectRoot: root,
          projectsRoot,
          projectId: 'project-1',
          surface: 'image',
          model: 'vela/gpt-image-2',
          prompt: 'a lighthouse at dusk',
          output: 'cloud.png',
        }),
      ).rejects.toMatchObject({ code: 'MANAGED_CLOUD_DISABLED', status: 403 });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('reports the opt-out from stock search instead of a generic outage', async () => {
    vi.stubEnv('OD_DISABLE_MANAGED_CLOUD', 'agents');
    await expect(
      stockSearch({ slots: [{ id: 'hero', query: 'lighthouse' }] }),
    ).rejects.toBeInstanceOf(ManagedCloudDisabledError);
  });

  it('records a non-retryable media failure that points at another model', () => {
    const failure = mediaTaskErrorFromFailure(new ManagedCloudDisabledError('agents'), {
      model: 'vela/gpt-image-2',
    });
    expect(failure).toMatchObject({
      code: 'MANAGED_CLOUD_DISABLED',
      status: 403,
      retryable: false,
      nextStep: 'switch-model',
    });
  });
});

describe('AMR terminal report delivery', () => {
  it('stays queued while managed cloud agents are disabled', () => {
    const start = vi.fn();
    expect(startAmrTerminalReportDeliveryAfterBind({ start }, 7456, DISABLED)).toBe(false);
    expect(start).not.toHaveBeenCalled();
    expect(startAmrTerminalReportDeliveryAfterBind({ start }, 7456, {})).toBe(true);
    expect(start).toHaveBeenCalledOnce();
  });
});

describe('agent connection test', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('throws before resolving or launching a disabled managed agent', async () => {
    vi.stubEnv('OD_DISABLE_MANAGED_CLOUD', 'agents');
    await expect(testAgentConnection({ agentId: 'amr' })).rejects.toBeInstanceOf(
      ManagedCloudDisabledError,
    );
  });
});

describe('od media models --cloud', () => {
  const execFileP = promisify(execFile);
  const here = path.dirname(fileURLToPath(import.meta.url));
  const cliSrc = path.resolve(here, '../src/cli.ts');
  const tsxCli = path.resolve(here, '../../../node_modules/tsx/dist/cli.mjs');
  let stub: Server | null = null;

  afterEach(async () => {
    if (stub) {
      const toClose = stub;
      stub = null;
      await new Promise<void>((resolve) => toClose.close(() => resolve()));
    }
  });

  it('prints the daemon refusal as a structured error', async () => {
    const urls: string[] = [];
    stub = createServer((req, res) => {
      urls.push(req.url ?? '');
      res.statusCode = 403;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({
        error: { code: 'MANAGED_CLOUD_DISABLED', message: 'managed cloud capability `agents` is disabled' },
      }));
    });
    await new Promise<void>((resolve) => stub!.listen(0, '127.0.0.1', resolve));
    const { port } = stub.address() as AddressInfo;
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.NODE_OPTIONS;
    delete env.OD_TOOL_TOKEN;
    const failure = await execFileP(
      process.execPath,
      [tsxCli, cliSrc, 'media', 'models', '--cloud', '--project', 'p1', '--daemon-url', `http://127.0.0.1:${port}`],
      { cwd: path.resolve(here, '..'), env, timeout: 15_000 },
    ).then(() => null, (error: { code?: number; stderr?: string }) => error);
    expect(failure?.code).not.toBe(0);
    expect(failure?.stderr ?? '').toContain('MANAGED_CLOUD_DISABLED');
    expect(urls).toEqual(['/api/media/models?cloud=true&projectId=p1']);
  });
});
