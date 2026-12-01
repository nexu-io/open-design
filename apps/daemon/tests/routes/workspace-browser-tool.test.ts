import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProjectBrowserCommandSsePayload, ProjectTabsState } from '@open-design/contracts';

import {
  normalizeWorkspaceBrowserUrl,
  registerWorkspaceBrowserToolRoutes,
} from '../../src/routes/workspace-browser-tool.js';
import {
  CHAT_TOOL_ENDPOINTS,
  CHAT_TOOL_OPERATIONS,
} from '../../src/tool-tokens.js';

type RouteHandler = (req: Request, res: Response) => unknown;
type JsonResult = { status: number; body: Record<string, any> };

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createRouteHarness(options: {
  initialTabs?: ProjectTabsState;
  hasActiveWindow?: boolean;
  activeWindowCount?: number;
  projectExists?: boolean;
  artifactsDir?: string;
  projectDir?: string;
  commandTimeoutMs?: number;
  maxCachedScreenshotsPerProject?: number;
  onEmit?: (
    payload: ProjectBrowserCommandSsePayload,
    postCallback: (projectId: string, body: Record<string, unknown>) => Promise<JsonResult>,
  ) => void;
} = {}) {
  let tabsState: ProjectTabsState = options.initialTabs ?? { tabs: ['index.html'], active: 'index.html' };
  let activeWindow = options.hasActiveWindow ?? true;
  const emittedEvents: ProjectBrowserCommandSsePayload[] = [];
  const routes = new Map<string, RouteHandler>();

  const fakeApp = {
    get(pathname: string, handler: RouteHandler) {
      routes.set(`GET ${pathname}`, handler);
    },
    post(pathname: string, handler: RouteHandler) {
      routes.set(`POST ${pathname}`, handler);
    },
  } as unknown as Express;

  async function invoke(
    method: 'GET' | 'POST',
    pathname: string,
    payload: { body?: Record<string, unknown>; query?: Record<string, string>; params?: Record<string, string> } = {},
  ): Promise<JsonResult> {
    const handler = routes.get(`${method} ${pathname}`);
    if (!handler) throw new Error(`missing handler for ${method} ${pathname}`);
    let statusCode = 200;
    let jsonBody: Record<string, any> = {};
    const res = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(data: Record<string, any>) {
        jsonBody = data;
        return this;
      },
    } as unknown as Response;
    const req = {
      body: payload.body ?? {},
      query: payload.query ?? {},
      params: payload.params ?? {},
      headers: { authorization: 'Bearer token' },
    } as unknown as Request;
    await handler(req, res);
    return { status: statusCode, body: jsonBody };
  }

  const postCallback = (projectId: string, body: Record<string, unknown>) =>
    invoke('POST', '/api/projects/:id/browser-tool-results', { params: { id: projectId }, body });

  registerWorkspaceBrowserToolRoutes(fakeApp, {
    auth: {
      authorizeToolRequest: () => ({
        token: 'token',
        runId: 'run-1',
        projectId: 'project-1',
        allowedEndpoints: CHAT_TOOL_ENDPOINTS,
        allowedOperations: CHAT_TOOL_OPERATIONS,
        issuedAt: new Date(0).toISOString(),
        expiresAt: new Date(60_000).toISOString(),
      }),
      requestProjectOverride: (supplied, grantProjectId) =>
        typeof supplied === 'string' && supplied.length > 0 && supplied !== grantProjectId,
    },
    http: {
      sendApiError: (res, status, code, message, extras = {}) => {
        res.status(status).json({ error: { code, message, ...extras } });
      },
    },
    ...(options.artifactsDir ? { paths: { ARTIFACTS_DIR: options.artifactsDir } } : {}),
    projects: {
      getProject: (id) => (options.projectExists === false ? null : { id }),
      listTabs: () => tabsState,
      setTabs: (_projectId, next) => {
        tabsState = next;
        return tabsState;
      },
      ...(options.projectDir ? { resolveProjectDir: () => options.projectDir! } : {}),
    },
    events: {
      hasActiveProjectWindow: () => activeWindow,
      countActiveProjectWindows: () => (activeWindow ? (options.activeWindowCount ?? 1) : 0),
      emitProjectEvent: (_projectId, payload) => {
        if (!activeWindow) return false;
        emittedEvents.push(payload);
        if (options.onEmit) {
          queueMicrotask(() => options.onEmit?.(payload, postCallback));
        }
        return true;
      },
    },
    ...(options.commandTimeoutMs !== undefined ? { commandTimeoutMs: options.commandTimeoutMs } : {}),
    ...(options.maxCachedScreenshotsPerProject !== undefined
      ? { maxCachedScreenshotsPerProject: options.maxCachedScreenshotsPerProject }
      : {}),
  });

  return {
    post: (pathname: string, body: Record<string, unknown>) => invoke('POST', pathname, { body }),
    get: (pathname: string, query: Record<string, string> = {}) => invoke('GET', pathname, { query }),
    postCallback,
    getTabsState: () => tabsState,
    setActiveWindow: (value: boolean) => {
      activeWindow = value;
    },
    emittedEvents,
  };
}

const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';

describe('normalizeWorkspaceBrowserUrl', () => {
  it('accepts http/https and bare local development addresses', () => {
    expect(normalizeWorkspaceBrowserUrl('https://example.com/canvas/1')).toEqual({
      ok: true,
      url: 'https://example.com/canvas/1',
    });
    expect(normalizeWorkspaceBrowserUrl('http://localhost:3000/app')).toEqual({
      ok: true,
      url: 'http://localhost:3000/app',
    });
    expect(normalizeWorkspaceBrowserUrl('localhost:5173/preview')).toEqual({
      ok: true,
      url: 'http://localhost:5173/preview',
    });
    expect(normalizeWorkspaceBrowserUrl('127.0.0.1:8080')).toEqual({
      ok: true,
      url: 'http://127.0.0.1:8080/',
    });
  });

  it('rejects unsafe schemes and empty inputs', () => {
    expect(normalizeWorkspaceBrowserUrl('')).toMatchObject({ ok: false });
    expect(normalizeWorkspaceBrowserUrl('javascript:alert(1)')).toMatchObject({ ok: false });
    expect(normalizeWorkspaceBrowserUrl('file:///etc/passwd')).toMatchObject({ ok: false });
    expect(normalizeWorkspaceBrowserUrl('data:text/html,<h1>x</h1>')).toMatchObject({ ok: false });
    expect(normalizeWorkspaceBrowserUrl('chrome://settings')).toMatchObject({ ok: false });
  });
});

describe('workspace browser tool routes', () => {
  it('opens and focuses a new browser tab and emits workspace-browser-command SSE', async () => {
    const ctx = createRouteHarness();
    const res = await ctx.post('/api/tools/browser/open', {
      url: 'https://lap.qq.com/canvas/abc',
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      tabId: '__browser__:1',
      url: 'https://lap.qq.com/canvas/abc',
      reused: false,
      focused: true,
      label: 'Browser',
      title: 'lap.qq.com',
    });
    expect(ctx.getTabsState().active).toBe('__browser__:1');
    expect(ctx.getTabsState().browserTabs).toHaveLength(1);
    expect(ctx.emittedEvents).toHaveLength(1);
    expect(ctx.emittedEvents[0]).toMatchObject({
      type: 'workspace-browser-command',
      projectId: 'project-1',
      action: 'open',
      tabId: '__browser__:1',
      url: 'https://lap.qq.com/canvas/abc',
      focus: true,
      focusOnly: false,
    });
  });

  it('reuses an existing tab with the same URL by default and supports forced --new-tab', async () => {
    const ctx = createRouteHarness();
    const first = await ctx.post('/api/tools/browser/open', {
      url: 'https://example.com',
    });
    expect(first.status).toBe(200);
    expect(first.body.tabId).toBe('__browser__:1');

    const reused = await ctx.post('/api/tools/browser/open', {
      url: 'https://example.com/',
    });
    expect(reused.status).toBe(200);
    expect(reused.body).toMatchObject({
      tabId: '__browser__:1',
      reused: true,
      focused: true,
    });
    expect(ctx.emittedEvents[1]).toMatchObject({
      action: 'open',
      tabId: '__browser__:1',
      focusOnly: true,
    });

    const forced = await ctx.post('/api/tools/browser/open', {
      url: 'https://example.com/',
      newTab: true,
      focus: false,
    });
    expect(forced.status).toBe(200);
    expect(forced.body).toMatchObject({
      tabId: '__browser__:2',
      reused: false,
      focused: false,
      label: 'Browser 2',
    });
    expect(ctx.getTabsState().active).toBe('__browser__:1');
    expect(ctx.getTabsState().browserTabs).toHaveLength(2);
  });

  it('navigates an explicitly targeted tabId to a new URL', async () => {
    const ctx = createRouteHarness({
      initialTabs: {
        tabs: ['index.html'],
        active: '__browser__:1',
        browserTabs: [{ id: '__browser__:1', label: 'Browser', title: 'example.com', url: 'https://example.com/' }],
      },
    });

    const res = await ctx.post('/api/tools/browser/open', {
      url: 'https://openai.com/docs',
      tabId: '__browser__:1',
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      tabId: '__browser__:1',
      url: 'https://openai.com/docs',
      reused: true,
      focused: true,
    });
    expect(ctx.emittedEvents[0]).toMatchObject({
      action: 'open',
      tabId: '__browser__:1',
      url: 'https://openai.com/docs',
      focusOnly: false,
    });
  });

  it('rejects illegal protocols, conflicting options, and missing active workspace windows', async () => {
    const ctx = createRouteHarness({ hasActiveWindow: true });

    const badScheme = await ctx.post('/api/tools/browser/open', {
      url: 'javascript:alert(1)',
    });
    expect(badScheme.status).toBe(400);
    expect(badScheme.body.error.code).toBe('INVALID_BROWSER_URL');

    const conflict = await ctx.post('/api/tools/browser/open', {
      url: 'https://example.com',
      newTab: true,
      tabId: '__browser__:1',
    });
    expect(conflict.status).toBe(400);
    expect(conflict.body.error.code).toBe('INVALID_INPUT');

    const missingTab = await ctx.post('/api/tools/browser/open', {
      url: 'https://example.com',
      tabId: '__browser__:9',
    });
    expect(missingTab.status).toBe(404);
    expect(missingTab.body.error.code).toBe('BROWSER_TAB_NOT_FOUND');

    ctx.setActiveWindow(false);
    const noWindow = await ctx.post('/api/tools/browser/open', {
      url: 'https://example.com',
    });
    expect(noWindow.status).toBe(409);
    expect(noWindow.body.error.code).toBe('NO_ACTIVE_WORKSPACE_WINDOW');
    expect(ctx.getTabsState().browserTabs).toBeUndefined();
  });

  it('supports list, focus, and refresh for existing browser tabs', async () => {
    const ctx = createRouteHarness({
      initialTabs: {
        tabs: ['index.html'],
        active: 'index.html',
        browserTabs: [
          { id: '__browser__:1', label: 'Browser', title: 'LAP Canvas', url: 'https://lap.qq.com/c/1' },
          { id: '__browser__:2', label: 'Browser 2', title: 'Docs', url: 'https://example.com/docs' },
        ],
      },
    });

    const listRes = await ctx.get('/api/tools/browser/list');
    expect(listRes.status).toBe(200);
    expect(listRes.body).toEqual({
      activeTabId: null,
      hasActiveWindow: true,
      tabs: [
        { tabId: '__browser__:1', label: 'Browser', title: 'LAP Canvas', url: 'https://lap.qq.com/c/1', active: false },
        { tabId: '__browser__:2', label: 'Browser 2', title: 'Docs', url: 'https://example.com/docs', active: false },
      ],
    });

    const focusRes = await ctx.post('/api/tools/browser/focus', {
      tabId: '__browser__:2',
    });
    expect(focusRes.status).toBe(200);
    expect(focusRes.body).toMatchObject({ tabId: '__browser__:2', focused: true });
    expect(ctx.getTabsState().active).toBe('__browser__:2');
    expect(ctx.emittedEvents[0]).toMatchObject({
      action: 'focus',
      tabId: '__browser__:2',
      focus: true,
      focusOnly: true,
    });

    const refreshRes = await ctx.post('/api/tools/browser/refresh', {
      tabId: '__browser__:1',
      focus: false,
    });
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body).toMatchObject({ tabId: '__browser__:1', focused: false });
    expect(ctx.getTabsState().active).toBe('__browser__:2');
    expect(ctx.emittedEvents[1]).toMatchObject({
      action: 'refresh',
      tabId: '__browser__:1',
      focus: false,
    });
  });

  it('reads readable text from the active browser tab, enforces maxChars, and annotates canvas-heavy pages', async () => {
    const ctx = createRouteHarness({
      initialTabs: {
        tabs: ['index.html'],
        active: '__browser__:2',
        browserTabs: [
          { id: '__browser__:1', label: 'Browser', title: 'Canvas', url: 'https://lap.qq.com/c/1' },
          { id: '__browser__:2', label: 'Browser 2', title: 'Docs', url: 'https://example.com/docs' },
        ],
      },
      onEmit: (payload, postCallback) => {
        if (payload.action === 'text' && payload.tabId === '__browser__:2') {
          void postCallback('project-1', {
            requestId: payload.requestId,
            ok: true,
            data: {
              url: 'https://example.com/docs',
              title: 'Example Docs',
              text: 'Hello OpenDesign built-in browser world!',
              truncated: false,
              hasCanvas: false,
            },
          });
        } else if (payload.action === 'text' && payload.tabId === '__browser__:1') {
          void postCallback('project-1', {
            requestId: payload.requestId,
            ok: true,
            data: {
              url: 'https://lap.qq.com/c/1',
              title: 'LightAI Canvas',
              text: '',
              truncated: false,
              hasCanvas: true,
            },
          });
        }
      },
    });

    const docsRes = await ctx.post('/api/tools/browser/text', { maxChars: 16 });
    expect(docsRes.status).toBe(200);
    expect(docsRes.body).toEqual({
      tabId: '__browser__:2',
      url: 'https://example.com/docs',
      title: 'Example Docs',
      text: 'Hello OpenDesign',
      truncated: true,
    });

    const canvasRes = await ctx.post('/api/tools/browser/text', { tabId: '__browser__:1' });
    expect(canvasRes.status).toBe(200);
    expect(canvasRes.body).toMatchObject({
      tabId: '__browser__:1',
      url: 'https://lap.qq.com/c/1',
      title: 'LightAI Canvas',
      text: '',
      truncated: false,
    });
    expect(canvasRes.body.note).toContain('Canvas/WebGL');
  });

  it('captures a viewport screenshot, writes it to disk, and supports default + custom --out paths', async () => {
    const artifactsDir = await makeTempDir('od-browser-artifacts-');
    const projectDir = await makeTempDir('od-browser-project-');
    const ctx = createRouteHarness({
      artifactsDir,
      projectDir,
      initialTabs: {
        tabs: ['index.html'],
        active: '__browser__:1',
        browserTabs: [
          { id: '__browser__:1', label: 'Browser', title: 'LightAI Canvas', url: 'https://lap.qq.com/c/1' },
        ],
      },
      onEmit: (payload, postCallback) => {
        if (payload.action === 'screenshot') {
          void postCallback('project-1', {
            requestId: payload.requestId,
            ok: true,
            data: {
              url: 'https://lap.qq.com/c/1',
              title: 'LightAI Canvas',
              dataUrl: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
              width: 1280,
              height: 800,
            },
          });
        }
      },
    });

    const defaultRes = await ctx.post('/api/tools/browser/screenshot', {});
    expect(defaultRes.status).toBe(200);
    expect(defaultRes.body).toMatchObject({
      tabId: '__browser__:1',
      url: 'https://lap.qq.com/c/1',
      title: 'LightAI Canvas',
      width: 1280,
      height: 800,
    });
    expect(defaultRes.body.path.startsWith(path.join(artifactsDir, 'browser-captures'))).toBe(true);
    const savedBytes = await fs.readFile(defaultRes.body.path);
    expect(savedBytes.length).toBeGreaterThan(0);

    const customRes = await ctx.post('/api/tools/browser/screenshot', {
      out: 'captures/canvas-view.png',
    });
    expect(customRes.status).toBe(200);
    expect(customRes.body.path).toBe(path.join(projectDir, 'captures/canvas-view.png'));
    const customBytes = await fs.readFile(customRes.body.path);
    expect(customBytes.equals(savedBytes)).toBe(true);

    const badExt = await ctx.post('/api/tools/browser/screenshot', {
      out: 'captures/invalid.txt',
    });
    expect(badExt.status).toBe(400);
    expect(badExt.body.error.code).toBe('INVALID_OUTPUT_PATH');

    const mismatchedFormat = await ctx.post('/api/tools/browser/screenshot', {
      out: 'captures/mismatch.jpg',
    });
    expect(mismatchedFormat.status).toBe(502);
    expect(mismatchedFormat.body.error.code).toBe('INVALID_SCREENSHOT_PAYLOAD');
  });

  it('returns clear errors when no browser tab is open, multiple tabs are inactive, or the workspace times out', async () => {
    const emptyCtx = createRouteHarness();
    const noTabRes = await emptyCtx.post('/api/tools/browser/text', {});
    expect(noTabRes.status).toBe(404);
    expect(noTabRes.body.error.code).toBe('NO_BROWSER_TAB_OPEN');

    const multiInactiveCtx = createRouteHarness({
      initialTabs: {
        tabs: ['index.html'],
        active: 'index.html',
        browserTabs: [
          { id: '__browser__:1', label: 'Browser', url: 'https://a.com' },
          { id: '__browser__:2', label: 'Browser 2', url: 'https://b.com' },
        ],
      },
    });
    const ambiguousRes = await multiInactiveCtx.post('/api/tools/browser/screenshot', {
      out: path.join(await makeTempDir('od-browser-ambig-'), 'shot.png'),
    });
    expect(ambiguousRes.status).toBe(409);
    expect(ambiguousRes.body.error.code).toBe('NO_ACTIVE_BROWSER_TAB');

    const timeoutCtx = createRouteHarness({
      commandTimeoutMs: 40,
      initialTabs: {
        tabs: [],
        active: '__browser__:1',
        browserTabs: [{ id: '__browser__:1', label: 'Browser', url: 'https://example.com' }],
      },
    });
    const timeoutRes = await timeoutCtx.post('/api/tools/browser/text', {});
    expect(timeoutRes.status).toBe(504);
    expect(timeoutRes.body.error.code).toBe('BROWSER_COMMAND_TIMEOUT');
  });

  it('rejects --out paths outside project, artifacts, and temp directories', async () => {
    const artifactsDir = await makeTempDir('od-browser-bound-art-');
    const projectDir = await makeTempDir('od-browser-bound-proj-');
    const ctx = createRouteHarness({
      artifactsDir,
      projectDir,
      initialTabs: {
        tabs: [],
        active: '__browser__:1',
        browserTabs: [{ id: '__browser__:1', label: 'Browser', url: 'https://example.com' }],
      },
    });

    const escapeAbs = await ctx.post('/api/tools/browser/screenshot', {
      out: path.join(os.homedir(), '.ssh', 'escape.png'),
    });
    expect(escapeAbs.status).toBe(400);
    expect(escapeAbs.body.error.code).toBe('INVALID_OUTPUT_PATH');
    expect(escapeAbs.body.error.message).toContain('must stay inside');

    const escapeRel = await ctx.post('/api/tools/browser/screenshot', {
      out: '../../../../../../etc/escape.png',
    });
    expect(escapeRel.status).toBe(400);
    expect(escapeRel.body.error.code).toBe('INVALID_OUTPUT_PATH');
  });

  it('waits for desktop success when a web-only window fails first in multi-window sessions', async () => {
    const ctx = createRouteHarness({
      activeWindowCount: 2,
      initialTabs: {
        tabs: [],
        active: '__browser__:1',
        browserTabs: [{ id: '__browser__:1', label: 'Browser', url: 'https://example.com' }],
      },
      onEmit: (payload, postCallback) => {
        if (payload.action === 'text') {
          // Web-only tab replies first with DESKTOP_WEBVIEW_REQUIRED; desktop window replies second with success.
          void postCallback('project-1', {
            requestId: payload.requestId,
            ok: false,
            error: {
              code: 'DESKTOP_WEBVIEW_REQUIRED',
              message: 'Built-in browser text extraction requires the desktop app.',
              status: 501,
            },
          }).then(() =>
            postCallback('project-1', {
              requestId: payload.requestId,
              ok: true,
              data: {
                url: 'https://example.com',
                title: 'Desktop Page',
                text: 'Desktop content wins',
                truncated: false,
                hasCanvas: false,
              },
            }),
          );
        }
      },
    });

    const res = await ctx.post('/api/tools/browser/text', {});
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      tabId: '__browser__:1',
      title: 'Desktop Page',
      text: 'Desktop content wins',
    });
  });

  it('prunes old default screenshots beyond maxCachedScreenshotsPerProject', async () => {
    const artifactsDir = await makeTempDir('od-browser-prune-');
    const ctx = createRouteHarness({
      artifactsDir,
      maxCachedScreenshotsPerProject: 2,
      initialTabs: {
        tabs: [],
        active: '__browser__:1',
        browserTabs: [{ id: '__browser__:1', label: 'Browser', url: 'https://lap.qq.com/c/1' }],
      },
      onEmit: (payload, postCallback) => {
        if (payload.action === 'screenshot') {
          void postCallback('project-1', {
            requestId: payload.requestId,
            ok: true,
            data: {
              url: 'https://lap.qq.com/c/1',
              title: 'Canvas',
              dataUrl: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
              width: 100,
              height: 100,
            },
          });
        }
      },
    });

    for (let i = 0; i < 4; i += 1) {
      const res = await ctx.post('/api/tools/browser/screenshot', {});
      expect(res.status).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    const captureDir = path.join(artifactsDir, 'browser-captures', 'project-1');
    const remaining = await fs.readdir(captureDir);
    expect(remaining).toHaveLength(2);
  });
});
