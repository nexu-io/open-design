import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleMcpToolCall, TOOL_DEFS } from '../src/mcp.js';
import { _resetMcpWorkspaceContextCacheForTests } from '../src/mcp-workspace-context.js';

const originalFetch = globalThis.fetch;
const PROJECT_ID = '123e4567-e89b-42d3-a456-426614174000';

afterEach(() => {
  vi.unstubAllGlobals();
  globalThis.fetch = originalFetch;
  _resetMcpWorkspaceContextCacheForTests();
});

describe('MCP browser inspection tool contract', () => {
  it('exposes a read-only project-scoped tool for snapshots and selector inspection', () => {
    const tool = TOOL_DEFS.find((entry) => entry.name === 'browser_inspect');
    expect(tool).toBeDefined();
    expect(tool?.annotations).toMatchObject({ readOnlyHint: true, idempotentHint: true });
    expect(tool?.inputSchema).toMatchObject({
      type: 'object',
      required: ['action'],
      properties: {
        action: { enum: ['snapshot', 'inspect', 'hierarchy', 'accessibility', 'viewport'] },
        selector: { type: 'string' },
        maxElements: { type: 'integer', minimum: 1, maximum: 100 },
        maxDepth: { type: 'integer', minimum: 1, maximum: 8 },
        viewport: { type: 'object', required: ['width', 'height'] },
      },
    });
  });

  it('exposes screenshot capture as a separate write tool', () => {
    const tool = TOOL_DEFS.find((entry) => entry.name === 'browser_screenshot');
    expect(tool?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
  });

  it('routes screenshot capture through the separate project write tool', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/workspace/directory')) return new Response('', { status: 404 });
      if (url.endsWith(`/api/projects/${PROJECT_ID}/browser-inspection`)) {
        expect(JSON.parse(String(init?.body))).toMatchObject({ tabId: '__browser__:1', action: 'screenshot' });
        return new Response(JSON.stringify({ result: { file: 'browser/capture.png', width: 1280, height: 800 } }), { status: 200 });
      }
      throw new Error(`unexpected URL ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const result = await handleMcpToolCall('http://127.0.0.1:17456', 'browser_screenshot', { project: PROJECT_ID });
    expect(result.isError).not.toBe(true);
    expect(result.content[0]?.text).toContain('browser/capture.png');
  });

  it('routes an agent inspection request through the daemon project bridge', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/workspace/directory')) return new Response('', { status: 404 });
      if (url.endsWith(`/api/projects/${PROJECT_ID}/browser-inspection`)) {
        expect(init?.method).toBe('POST');
        expect(JSON.parse(String(init?.body))).toEqual({
          tabId: '__browser__:1',
          action: 'inspect',
          selector: 'main h1',
          maxElements: 4,
        });
        return new Response(JSON.stringify({ result: { title: 'Example', count: 1, elements: [] } }), { status: 200 });
      }
      throw new Error(`unexpected URL ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await handleMcpToolCall('http://127.0.0.1:17456', 'browser_inspect', {
      project: PROJECT_ID,
      action: 'inspect',
      selector: 'main h1',
      maxElements: 4,
    });

    expect(result.isError).not.toBe(true);
    expect(result.content[0]?.text).toContain('Example');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
