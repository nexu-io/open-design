import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { SIDECAR_ENV } from '@open-design/sidecar-proto';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { handleMcpToolCall, publicBaseUrlFromEnv } from '../src/mcp.js';
import type { McpInstallPayload } from '../src/mcp-install-info.js';
import { registerMcpRoutes, type RegisterMcpRoutesDeps } from '../src/mcp-routes.js';
import { isLocalSameOrigin } from '../src/origin-validation.js';
import { _resetMcpWorkspaceContextCacheForTests } from '../src/mcp-workspace-context.js';

const originalFetch = globalThis.fetch;
const originalPublicBaseUrl = process.env.OD_PUBLIC_BASE_URL;
const originalWebPort = process.env[SIDECAR_ENV.WEB_PORT];

function emptyDirectory(): Response {
  return new Response(JSON.stringify({ items: [], activeWorkspaceId: null }), { status: 200 });
}

function firstJson<T>(result: { content: Array<{ text: string }> }): T {
  const item = result.content[0];
  if (!item) throw new Error('expected MCP text content');
  return JSON.parse(item.text) as T;
}

describe('OD_PUBLIC_BASE_URL for MCP browser links', () => {
  afterEach(() => {
    if (originalPublicBaseUrl === undefined) {
      delete process.env.OD_PUBLIC_BASE_URL;
    } else {
      process.env.OD_PUBLIC_BASE_URL = originalPublicBaseUrl;
    }
    if (originalWebPort === undefined) {
      delete process.env[SIDECAR_ENV.WEB_PORT];
    } else {
      process.env[SIDECAR_ENV.WEB_PORT] = originalWebPort;
    }
    _resetMcpWorkspaceContextCacheForTests();
    vi.unstubAllGlobals();
    globalThis.fetch = originalFetch;
  });

  it('normalizes valid http(s) URLs and ignores invalid ones', () => {
    expect(publicBaseUrlFromEnv({})).toBeNull();
    expect(publicBaseUrlFromEnv({ OD_PUBLIC_BASE_URL: '   ' })).toBeNull();
    expect(publicBaseUrlFromEnv({ OD_PUBLIC_BASE_URL: 'https://studio.example.com/design' })).toBe(
      'https://studio.example.com/design',
    );
    expect(publicBaseUrlFromEnv({ OD_PUBLIC_BASE_URL: 'https://studio.example.com/design///' })).toBe(
      'https://studio.example.com/design',
    );
    expect(publicBaseUrlFromEnv({ OD_PUBLIC_BASE_URL: 'https://studio.example.com/' })).toBe(
      'https://studio.example.com',
    );
    expect(publicBaseUrlFromEnv({ OD_PUBLIC_BASE_URL: 'http://localhost:8080/design/' })).toBe(
      'http://localhost:8080/design',
    );

    expect(publicBaseUrlFromEnv({ OD_PUBLIC_BASE_URL: 'not-a-url' })).toBeNull();
    expect(publicBaseUrlFromEnv({ OD_PUBLIC_BASE_URL: 'javascript:alert(1)' })).toBeNull();
    expect(publicBaseUrlFromEnv({ OD_PUBLIC_BASE_URL: 'file:///etc/passwd' })).toBeNull();
    expect(publicBaseUrlFromEnv({ OD_PUBLIC_BASE_URL: 'ftp://studio.example.com/design' })).toBeNull();
    expect(publicBaseUrlFromEnv({ OD_PUBLIC_BASE_URL: 'https://user:pass@studio.example.com/design' })).toBeNull();
    expect(publicBaseUrlFromEnv({ OD_PUBLIC_BASE_URL: 'https://studio.example.com/design?foo=bar' })).toBeNull();
    expect(publicBaseUrlFromEnv({ OD_PUBLIC_BASE_URL: 'https://studio.example.com/design#frag' })).toBeNull();
  });

  it('get_project uses OD_PUBLIC_BASE_URL for previewUrl and studioUrl while keeping daemon fetches local', async () => {
    process.env.OD_PUBLIC_BASE_URL = 'https://studio.example.com/design/';
    const base = 'http://127.0.0.1:7456';
    const projectId = '11111111-1111-1111-1111-111111111111';
    const requestedUrls: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        requestedUrls.push(String(url));
        if (url.endsWith('/api/workspace/directory')) return emptyDirectory();
        if (url.endsWith(`/api/projects/${projectId}`)) {
          return new Response(
            JSON.stringify({
              project: {
                id: projectId,
                name: 'Studio Shell',
                metadata: { entryFile: 'pages/index.html', kind: 'prototype' },
              },
            }),
            { status: 200 },
          );
        }
        if (url.endsWith(`/api/projects/${projectId}/conversations`)) {
          return new Response(JSON.stringify({ conversations: [{ id: 'conv-1' }] }), { status: 200 });
        }
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    const result = await handleMcpToolCall(base, 'get_project', { project: projectId });
    const parsed = firstJson<{ previewUrl?: string; studioUrl?: string }>(result);

    expect(parsed.previewUrl).toBe(
      `https://studio.example.com/design/api/projects/${projectId}/raw/pages/index.html`,
    );
    expect(parsed.studioUrl).toBe(
      `https://studio.example.com/design/projects/${projectId}/conversations/conv-1/files/pages/index.html`,
    );
    expect(requestedUrls.every((u) => u.startsWith(base))).toBe(true);
    expect(requestedUrls.some((u) => u.endsWith('/api/mcp/install-info'))).toBe(false);
  });

  it('get_project falls back to daemon URL and install-info when OD_PUBLIC_BASE_URL is unset or invalid', async () => {
    const base = 'http://127.0.0.1:7456';
    const projectId = '22222222-2222-2222-2222-222222222222';

    const stubDaemon = () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          if (url.endsWith('/api/workspace/directory')) return emptyDirectory();
          if (url.endsWith(`/api/projects/${projectId}`)) {
            return new Response(
              JSON.stringify({
                project: {
                  id: projectId,
                  name: 'Demo',
                  metadata: { entryFile: 'index.html' },
                },
              }),
              { status: 200 },
            );
          }
          if (url.endsWith('/api/mcp/install-info')) {
            return new Response(JSON.stringify({ webBaseUrl: 'http://127.0.0.1:65321///' }), { status: 200 });
          }
          if (url.endsWith(`/api/projects/${projectId}/conversations`)) {
            return new Response(JSON.stringify({ conversations: [{ id: 'conv-2' }] }), { status: 200 });
          }
          throw new Error(`unexpected fetch: ${url}`);
        }),
      );
    };

    delete process.env.OD_PUBLIC_BASE_URL;
    stubDaemon();
    const unsetResult = firstJson<{ previewUrl?: string; studioUrl?: string }>(
      await handleMcpToolCall(base, 'get_project', { project: projectId }),
    );
    expect(unsetResult.previewUrl).toBe(`${base}/api/projects/${projectId}/raw/index.html`);
    expect(unsetResult.studioUrl).toBe(
      `http://127.0.0.1:65321/projects/${projectId}/conversations/conv-2/files/index.html`,
    );

    process.env.OD_PUBLIC_BASE_URL = 'ftp://invalid.example.com/design';
    _resetMcpWorkspaceContextCacheForTests();
    stubDaemon();
    const invalidResult = firstJson<{ previewUrl?: string; studioUrl?: string }>(
      await handleMcpToolCall(base, 'get_project', { project: projectId }),
    );
    expect(invalidResult.previewUrl).toBe(`${base}/api/projects/${projectId}/raw/index.html`);
    expect(invalidResult.studioUrl).toBe(
      `http://127.0.0.1:65321/projects/${projectId}/conversations/conv-2/files/index.html`,
    );
  });

  it('start_run and get_run use OD_PUBLIC_BASE_URL for studioUrl and previewUrl', async () => {
    process.env.OD_PUBLIC_BASE_URL = 'https://studio.example.com/design';
    const base = 'http://127.0.0.1:7456';
    const projectId = '33333333-3333-3333-3333-333333333333';

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/api/workspace/directory')) return emptyDirectory();
        if (url.endsWith('/api/runs') && init?.method === 'POST') {
          return new Response(
            JSON.stringify({ id: 'run-1', status: 'queued', projectId, conversationId: 'conv-9' }),
            { status: 200 },
          );
        }
        if (url.endsWith('/api/runs/run-1')) {
          return new Response(
            JSON.stringify({
              id: 'run-1',
              status: 'running',
              projectId,
              conversationId: 'conv-9',
              eventsLogPath: '/tmp/run-1.events.log',
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/api/runs/run-2')) {
          return new Response(
            JSON.stringify({
              id: 'run-2',
              status: 'succeeded',
              projectId,
              conversationId: 'conv-9',
              deliverableValid: true,
              deliverableValidation: 'valid',
              deliverableEntryFile: 'index.html',
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/api/runs/run-2/events')) {
          return new Response('', { status: 200 });
        }
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    const started = firstJson<{ studioUrl?: string }>(
      await handleMcpToolCall(base, 'start_run', { project: projectId, prompt: 'Make a mockup' }),
    );
    expect(started.studioUrl).toBe(
      `https://studio.example.com/design/projects/${projectId}/conversations/conv-9`,
    );

    const running = firstJson<{ studioUrl?: string; hint?: string }>(
      await handleMcpToolCall(base, 'get_run', { runId: 'run-1' }),
    );
    expect(running.studioUrl).toBe(
      `https://studio.example.com/design/projects/${projectId}/conversations/conv-9`,
    );
    expect(running.hint).toContain(
      `https://studio.example.com/design/projects/${projectId}/conversations/conv-9`,
    );

    const succeeded = firstJson<{ previewUrl?: string; studioUrl?: string }>(
      await handleMcpToolCall(base, 'get_run', { runId: 'run-2' }),
    );
    expect(succeeded.previewUrl).toBe(
      `https://studio.example.com/design/api/projects/${projectId}/raw/index.html`,
    );
    expect(succeeded.studioUrl).toBe(
      `https://studio.example.com/design/projects/${projectId}/conversations/conv-9/files/index.html`,
    );
  });

  it('propagates daemon OD_PUBLIC_BASE_URL through /api/mcp/install-info to an MCP client without an inherited env var', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'od-mcp-public-url-'));
    const cliPath = path.join(tmpDir, 'cli.js');
    fs.writeFileSync(cliPath, '// stub\n', 'utf8');
    const dataDir = path.join(tmpDir, 'data');
    fs.mkdirSync(dataDir, { recursive: true });

    const resolvedPortRef = { current: 0 };
    const app = express();
    const deps = {
      http: {
        isLocalSameOrigin,
        resolvedPortRef,
        sendApiError: (_res: unknown, _status: number, _code: string, _msg: string) => {},
      },
      paths: {
        OD_BIN: cliPath,
        RUNTIME_DATA_DIR: dataDir,
        PROJECTS_DIR: path.join(dataDir, 'projects'),
      },
      mcp: {
        pendingAuth: { put: () => {}, consume: () => null },
        daemonUrlRef: { current: '' },
        inheritedEnvironment: () => ({}),
      },
    } as unknown as RegisterMcpRoutesDeps;
    registerMcpRoutes(app, deps);

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const port = (server.address() as { port: number }).port;
      resolvedPortRef.current = port;
      const daemonBase = `http://127.0.0.1:${port}`;

      // 1. Daemon configured with OD_PUBLIC_BASE_URL (even headless with no OD_WEB_PORT)
      //    advertises it in publicBaseUrl + webBaseUrl and forwards it in env.
      delete process.env[SIDECAR_ENV.WEB_PORT];
      process.env.OD_PUBLIC_BASE_URL = 'https://studio.example.com/design/';
      const installResp = await originalFetch(`${daemonBase}/api/mcp/install-info`);
      expect(installResp.status).toBe(200);
      const installPayload = (await installResp.json()) as McpInstallPayload;
      expect(installPayload.publicBaseUrl).toBe('https://studio.example.com/design');
      expect(installPayload.webBaseUrl).toBe('https://studio.example.com/design');
      expect(installPayload.env.OD_PUBLIC_BASE_URL).toBe('https://studio.example.com/design');

      // 1b. Changing OD_PUBLIC_BASE_URL alone invalidates the route cache immediately.
      process.env.OD_PUBLIC_BASE_URL = 'https://alt.example.com/studio/';
      const updatedResp = await originalFetch(`${daemonBase}/api/mcp/install-info`);
      expect(updatedResp.status).toBe(200);
      const updatedPayload = (await updatedResp.json()) as McpInstallPayload;
      expect(updatedPayload.publicBaseUrl).toBe('https://alt.example.com/studio');
      expect(updatedPayload.webBaseUrl).toBe('https://alt.example.com/studio');
      expect(updatedPayload.env.OD_PUBLIC_BASE_URL).toBe('https://alt.example.com/studio');

      // 2. Invalid OD_PUBLIC_BASE_URL on the daemon is safely ignored and falls back to OD_WEB_PORT.
      process.env[SIDECAR_ENV.WEB_PORT] = '65321';
      process.env.OD_PUBLIC_BASE_URL = 'javascript:alert(1)';
      const invalidResp = await originalFetch(`${daemonBase}/api/mcp/install-info`);
      expect(invalidResp.status).toBe(200);
      const invalidPayload = (await invalidResp.json()) as McpInstallPayload;
      expect(invalidPayload.publicBaseUrl).toBeNull();
      expect(invalidPayload.webBaseUrl).toBe('http://127.0.0.1:65321');
      expect(invalidPayload.env.OD_PUBLIC_BASE_URL).toBeUndefined();

      // 3. Independently launched `od mcp` client WITHOUT OD_PUBLIC_BASE_URL in its own env
      //    consumes the daemon's advertised public base URL for BOTH studioUrl and previewUrl
      //    while keeping all daemon API requests local.
      delete process.env.OD_PUBLIC_BASE_URL;
      const projectId = '44444444-4444-4444-4444-444444444444';
      const requestedUrls: string[] = [];

      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string, init?: RequestInit) => {
          requestedUrls.push(String(url));
          if (url.endsWith('/api/workspace/directory')) return emptyDirectory();
          if (url.endsWith('/api/mcp/install-info')) {
            return new Response(JSON.stringify(installPayload), { status: 200 });
          }
          if (url.endsWith(`/api/projects/${projectId}`)) {
            return new Response(
              JSON.stringify({
                project: {
                  id: projectId,
                  name: 'Propagated Studio',
                  metadata: { entryFile: 'pages/index.html', kind: 'prototype' },
                },
              }),
              { status: 200 },
            );
          }
          if (url.endsWith(`/api/projects/${projectId}/conversations`)) {
            return new Response(JSON.stringify({ conversations: [{ id: 'conv-4' }] }), { status: 200 });
          }
          if (url.endsWith('/api/runs') && init?.method === 'POST') {
            return new Response(
              JSON.stringify({ id: 'run-4', status: 'queued', projectId, conversationId: 'conv-4' }),
              { status: 200 },
            );
          }
          if (url.endsWith('/api/runs/run-4')) {
            return new Response(
              JSON.stringify({
                id: 'run-4',
                status: 'succeeded',
                projectId,
                conversationId: 'conv-4',
                deliverableValid: true,
                deliverableValidation: 'valid',
                deliverableEntryFile: 'pages/index.html',
              }),
              { status: 200 },
            );
          }
          if (url.endsWith('/api/runs/run-4/events')) {
            return new Response('', { status: 200 });
          }
          throw new Error(`unexpected fetch: ${url}`);
        }),
      );

      const projectResult = firstJson<{ previewUrl?: string; studioUrl?: string }>(
        await handleMcpToolCall(daemonBase, 'get_project', { project: projectId }),
      );
      expect(projectResult.previewUrl).toBe(
        `https://studio.example.com/design/api/projects/${projectId}/raw/pages/index.html`,
      );
      expect(projectResult.studioUrl).toBe(
        `https://studio.example.com/design/projects/${projectId}/conversations/conv-4/files/pages/index.html`,
      );

      const started = firstJson<{ studioUrl?: string }>(
        await handleMcpToolCall(daemonBase, 'start_run', { project: projectId, prompt: 'Redesign header' }),
      );
      expect(started.studioUrl).toBe(
        `https://studio.example.com/design/projects/${projectId}/conversations/conv-4`,
      );

      const succeeded = firstJson<{ previewUrl?: string; studioUrl?: string }>(
        await handleMcpToolCall(daemonBase, 'get_run', { runId: 'run-4' }),
      );
      expect(succeeded.previewUrl).toBe(
        `https://studio.example.com/design/api/projects/${projectId}/raw/pages/index.html`,
      );
      expect(succeeded.studioUrl).toBe(
        `https://studio.example.com/design/projects/${projectId}/conversations/conv-4/files/pages/index.html`,
      );

      expect(requestedUrls.every((u) => u.startsWith(daemonBase))).toBe(true);
      expect(requestedUrls.some((u) => u.endsWith('/api/mcp/install-info'))).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('gracefully falls back to local previewUrl and omits studioUrl when /api/mcp/install-info fails or advertises invalid publicBaseUrl', async () => {
    delete process.env.OD_PUBLIC_BASE_URL;
    const base = 'http://127.0.0.1:7456';
    const projectId = '55555555-5555-5555-5555-555555555555';

    // 1. Metadata fetch fails.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/api/workspace/directory')) return emptyDirectory();
        if (url.endsWith(`/api/projects/${projectId}`)) {
          return new Response(
            JSON.stringify({
              project: {
                id: projectId,
                name: 'Fallback Demo',
                metadata: { entryFile: 'index.html' },
              },
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/api/mcp/install-info')) {
          return new Response('boom', { status: 500 });
        }
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    const failedInfo = firstJson<{ previewUrl?: string; studioUrl?: string }>(
      await handleMcpToolCall(base, 'get_project', { project: projectId }),
    );
    expect(failedInfo.previewUrl).toBe(`${base}/api/projects/${projectId}/raw/index.html`);
    expect(failedInfo.studioUrl).toBeUndefined();

    // 2. Metadata advertises an invalid publicBaseUrl — client rejects it safely.
    _resetMcpWorkspaceContextCacheForTests();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/api/workspace/directory')) return emptyDirectory();
        if (url.endsWith(`/api/projects/${projectId}`)) {
          return new Response(
            JSON.stringify({
              project: {
                id: projectId,
                name: 'Invalid Public URL Demo',
                metadata: { entryFile: 'index.html' },
              },
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/api/mcp/install-info')) {
          return new Response(
            JSON.stringify({
              webBaseUrl: 'javascript:alert(1)',
              publicBaseUrl: 'ftp://evil.example.com/design',
              env: { OD_PUBLIC_BASE_URL: 'https://user:pass@evil.example.com/design' },
            }),
            { status: 200 },
          );
        }
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    const invalidInfo = firstJson<{ previewUrl?: string; studioUrl?: string }>(
      await handleMcpToolCall(base, 'get_project', { project: projectId }),
    );
    expect(invalidInfo.previewUrl).toBe(`${base}/api/projects/${projectId}/raw/index.html`);
    expect(invalidInfo.studioUrl).toBeUndefined();
  });
});
