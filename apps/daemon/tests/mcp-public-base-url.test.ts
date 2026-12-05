import { afterEach, describe, expect, it, vi } from 'vitest';

import { handleMcpToolCall, publicBaseUrlFromEnv } from '../src/mcp.js';
import { _resetMcpWorkspaceContextCacheForTests } from '../src/mcp-workspace-context.js';

const originalFetch = globalThis.fetch;
const originalPublicBaseUrl = process.env.OD_PUBLIC_BASE_URL;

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
});
