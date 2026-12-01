import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import type {
  ProjectBrowserCommandSsePayload,
  ProjectBrowserWorkspaceTab,
  ProjectTabsState,
} from '@open-design/contracts';
import type { ToolTokenGrant } from '../tool-tokens.js';
import {
  WORKSPACE_BROWSER_FOCUS_TOOL_ENDPOINT,
  WORKSPACE_BROWSER_LIST_TOOL_ENDPOINT,
  WORKSPACE_BROWSER_OPEN_TOOL_ENDPOINT,
  WORKSPACE_BROWSER_REFRESH_TOOL_ENDPOINT,
  WORKSPACE_BROWSER_SCREENSHOT_TOOL_ENDPOINT,
  WORKSPACE_BROWSER_TEXT_TOOL_ENDPOINT,
} from '../tool-tokens.js';

export const WORKSPACE_BROWSER_TAB_PREFIX = '__browser__:';
export const DEFAULT_BROWSER_TEXT_MAX_CHARS = 20_000;
export const MAX_BROWSER_TEXT_MAX_CHARS = 200_000;
const DEFAULT_BROWSER_COMMAND_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_CACHED_SCREENSHOTS_PER_PROJECT = 50;

const LOCAL_DEV_HOST_RE = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/.*)?$/i;
const EXPLICIT_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

function parseScreenshotDataUrl(
  dataUrl: string,
  expectedFormat: 'png' | 'jpeg',
): { ok: true; buffer: Buffer } | { ok: false; message: string } {
  const markerIndex = dataUrl.indexOf(';base64,');
  if (markerIndex <= 0) {
    return { ok: false, message: 'workspace returned an invalid screenshot payload' };
  }
  const header = dataUrl.slice(0, markerIndex).toLowerCase();
  let actualFormat: 'png' | 'jpeg' | null = null;
  if (header === 'data:image/png') actualFormat = 'png';
  else if (header === 'data:image/jpeg' || header === 'data:image/jpg') actualFormat = 'jpeg';
  if (!actualFormat) {
    return { ok: false, message: 'workspace returned an unsupported screenshot image format' };
  }
  if (actualFormat !== expectedFormat) {
    return {
      ok: false,
      message: `workspace returned ${actualFormat} screenshot data for requested ${expectedFormat} output`,
    };
  }
  const base64Body = dataUrl.slice(markerIndex + ';base64,'.length).replace(/\s+/g, '');
  if (!base64Body || !/^[A-Za-z0-9+/=]+$/.test(base64Body)) {
    return { ok: false, message: 'workspace returned a malformed base64 screenshot payload' };
  }
  const buffer = Buffer.from(base64Body, 'base64');
  if (buffer.length === 0) {
    return { ok: false, message: 'workspace returned an empty screenshot' };
  }
  return { ok: true, buffer };
}

type SendApiError = (
  res: Response,
  status: number,
  code: string,
  message: string,
  extras?: Record<string, unknown>,
) => void;

export interface BrowserToolCallbackPayload {
  ok: boolean;
  data?: Record<string, unknown>;
  error?: {
    code?: string;
    message?: string;
    status?: number;
  };
}

export interface RegisterWorkspaceBrowserToolRoutesDeps {
  auth: {
    authorizeToolRequest: (req: Request, res: Response, operation: string) => ToolTokenGrant | null;
    requestProjectOverride: (supplied: unknown, grantProjectId: string) => boolean;
  };
  http: {
    sendApiError: SendApiError;
    isLocalSameOrigin?: (req: Request, port: number) => boolean;
    resolvedPortRef?: { current: number };
  };
  paths?: {
    ARTIFACTS_DIR: string;
  };
  projects: {
    getProject: (id: string) => { id: string; metadata?: Record<string, unknown> } | null | undefined;
    listTabs: (projectId: string) => ProjectTabsState;
    setTabs: (projectId: string, state: ProjectTabsState) => ProjectTabsState;
    resolveProjectDir?: (projectId: string) => string | null;
  };
  events: {
    hasActiveProjectWindow: (projectId: string) => boolean;
    countActiveProjectWindows?: (projectId: string) => number;
    emitProjectEvent: (projectId: string, payload: ProjectBrowserCommandSsePayload) => boolean;
  };
  commandTimeoutMs?: number;
  maxCachedScreenshotsPerProject?: number;
}

export type WorkspaceBrowserUrlResult =
  | { ok: true; url: string }
  | { ok: false; message: string };

/**
 * Validate and normalize an agent-supplied URL for the built-in workspace
 * browser. Allows `http://` and `https://`, plus bare local dev addresses
 * (`localhost`, `127.0.0.1`, `0.0.0.0`, `[::1]`) which normalize to `http://`.
 * Rejects all other schemes (`javascript:`, `file:`, `data:`, `chrome:`, etc.).
 */
export function normalizeWorkspaceBrowserUrl(rawUrl: unknown): WorkspaceBrowserUrlResult {
  if (typeof rawUrl !== 'string') {
    return { ok: false, message: 'url must be a non-empty string' };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, message: 'url is required' };
  }

  let candidate = trimmed;
  if (LOCAL_DEV_HOST_RE.test(trimmed)) {
    candidate = `http://${trimmed}`;
  } else if (!EXPLICIT_SCHEME_RE.test(trimmed)) {
    return {
      ok: false,
      message: 'url must start with http:// or https:// (or a localhost/127.0.0.1 development address)',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, message: 'url is not a valid URL' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      message: `unsupported URL protocol "${parsed.protocol}"; only http: and https: are allowed`,
    };
  }

  if (!parsed.hostname) {
    return { ok: false, message: 'url must include a valid host' };
  }

  return { ok: true, url: parsed.toString() };
}

export function isValidBrowserTabId(tabId: unknown): tabId is string {
  if (typeof tabId !== 'string') return false;
  const trimmed = tabId.trim();
  if (!trimmed.startsWith(WORKSPACE_BROWSER_TAB_PREFIX)) return false;
  const suffix = trimmed.slice(WORKSPACE_BROWSER_TAB_PREFIX.length);
  return /^[1-9]\d*$/.test(suffix);
}

function browserTabIndex(tabId: string): number {
  if (!tabId.startsWith(WORKSPACE_BROWSER_TAB_PREFIX)) return 0;
  const parsed = Number.parseInt(tabId.slice(WORKSPACE_BROWSER_TAB_PREFIX.length), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function maxBrowserTabSequence(browserTabs: readonly ProjectBrowserWorkspaceTab[]): number {
  let max = 0;
  for (const tab of browserTabs) {
    max = Math.max(max, browserTabIndex(tab.id));
  }
  return max;
}

function labelFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, '') || url;
  } catch {
    return url;
  }
}

function canonicalUrlKey(url: string): string {
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return url.trim();
  }
}

function sanitizeBrowserTabs(state: ProjectTabsState | null | undefined): ProjectBrowserWorkspaceTab[] {
  if (!state || !Array.isArray(state.browserTabs)) return [];
  const seen = new Set<string>();
  const out: ProjectBrowserWorkspaceTab[] = [];
  for (const tab of state.browserTabs) {
    if (!tab || typeof tab.id !== 'string' || !tab.id.startsWith(WORKSPACE_BROWSER_TAB_PREFIX)) continue;
    if (seen.has(tab.id)) continue;
    seen.add(tab.id);
    out.push({ ...tab });
  }
  return out;
}

function lastTabAnchor(state: ProjectTabsState, browserTabs: readonly ProjectBrowserWorkspaceTab[]): string | null {
  if (browserTabs.length > 0) return browserTabs[browserTabs.length - 1]!.id;
  if (Array.isArray(state.tabs) && state.tabs.length > 0) return state.tabs[state.tabs.length - 1] ?? null;
  return state.active ?? null;
}

function sanitizePathSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'project';
}

export function resolveTargetBrowserTab(
  currentState: ProjectTabsState,
  rawTabId?: string,
):
  | { ok: true; tab: ProjectBrowserWorkspaceTab }
  | { ok: false; status: number; code: string; message: string; details?: Record<string, unknown> } {
  const browserTabs = sanitizeBrowserTabs(currentState);
  if (rawTabId !== undefined) {
    const trimmed = rawTabId.trim();
    if (!isValidBrowserTabId(trimmed)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_TAB_ID',
        message: `tabId must match "${WORKSPACE_BROWSER_TAB_PREFIX}<positive-integer>"`,
      };
    }
    const found = browserTabs.find((tab) => tab.id === trimmed);
    if (!found) {
      return {
        ok: false,
        status: 404,
        code: 'BROWSER_TAB_NOT_FOUND',
        message: `browser tab "${trimmed}" was not found in the current workspace`,
      };
    }
    return { ok: true, tab: found };
  }

  if (browserTabs.length === 0) {
    return {
      ok: false,
      status: 404,
      code: 'NO_BROWSER_TAB_OPEN',
      message: 'No built-in browser tab is currently open in this workspace. Open a URL first with tools browser open --url <url>.',
    };
  }

  const activeTab = typeof currentState.active === 'string'
    ? browserTabs.find((tab) => tab.id === currentState.active)
    : undefined;
  if (activeTab) {
    return { ok: true, tab: activeTab };
  }

  if (browserTabs.length === 1) {
    return { ok: true, tab: browserTabs[0]! };
  }

  return {
    ok: false,
    status: 409,
    code: 'NO_ACTIVE_BROWSER_TAB',
    message: 'Multiple built-in browser tabs exist and none is currently active. Specify --tab-id (check tools browser list).',
    details: { availableTabIds: browserTabs.map((tab) => tab.id) },
  };
}

function canonicalizePathWithExistingAncestor(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  const tail: string[] = [];
  let cursor = resolved;
  while (true) {
    try {
      const real = realpathSync(cursor);
      return tail.length > 0 ? path.join(real, ...tail.reverse()) : real;
    } catch {
      const parent = path.dirname(cursor);
      if (parent === cursor) return resolved;
      tail.push(path.basename(cursor));
      cursor = parent;
    }
  }
}

function isPathInsideDirectory(targetPath: string, rootDir: string): boolean {
  const canonicalTarget = canonicalizePathWithExistingAncestor(targetPath);
  const canonicalRoot = canonicalizePathWithExistingAncestor(rootDir);
  const rel = path.relative(canonicalRoot, canonicalTarget);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function resolveScreenshotOutput(options: {
  out?: unknown;
  projectId: string;
  tabId: string;
  artifactsDir?: string | undefined;
  projectDir?: string | null | undefined;
  tempDir?: string | undefined;
}):
  | { ok: true; outputPath: string; format: 'png' | 'jpeg'; managedDefault: boolean }
  | { ok: false; message: string } {
  if (options.out === undefined || options.out === null || options.out === '') {
    if (!options.artifactsDir) {
      return { ok: false, message: 'screenshot artifact storage directory is not configured' };
    }
    const dir = path.join(options.artifactsDir, 'browser-captures', sanitizePathSegment(options.projectId));
    const idx = browserTabIndex(options.tabId) || 1;
    const filename = `browser-${Date.now()}-tab${idx}-${randomUUID().slice(0, 8)}.png`;
    return { ok: true, outputPath: path.join(dir, filename), format: 'png', managedDefault: true };
  }

  if (typeof options.out !== 'string' || !options.out.trim()) {
    return { ok: false, message: 'out must be a non-empty file path' };
  }

  let candidate = options.out.trim();
  if (!path.isAbsolute(candidate)) {
    if (!options.projectDir) {
      return { ok: false, message: 'relative --out path requires a resolved project directory; pass an absolute path' };
    }
    candidate = path.resolve(options.projectDir, candidate);
  } else {
    candidate = path.resolve(candidate);
  }

  const ext = path.extname(candidate).toLowerCase();
  let finalPath = candidate;
  let format: 'png' | 'jpeg';
  if (ext === '') {
    finalPath = `${candidate}.png`;
    format = 'png';
  } else if (ext === '.png') {
    format = 'png';
  } else if (ext === '.jpg' || ext === '.jpeg') {
    format = 'jpeg';
  } else {
    return {
      ok: false,
      message: `unsupported screenshot extension "${ext}"; use .png, .jpg, or .jpeg`,
    };
  }

  const allowedRoots = [
    options.projectDir,
    options.artifactsDir,
    options.tempDir ?? os.tmpdir(),
  ].filter((root): root is string => typeof root === 'string' && root.trim().length > 0);

  if (!allowedRoots.some((root) => isPathInsideDirectory(finalPath, root))) {
    return {
      ok: false,
      message: 'out path must stay inside the current project directory, OpenDesign artifacts directory, or system temp directory',
    };
  }

  return { ok: true, outputPath: finalPath, format, managedDefault: false };
}

async function pruneOldDefaultScreenshots(dir: string, keepCount: number): Promise<void> {
  if (!Number.isInteger(keepCount) || keepCount < 1) return;
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const imageFiles = entries
      .filter((entry) => entry.isFile() && /\.(png|jpe?g)$/i.test(entry.name))
      .map((entry) => path.join(dir, entry.name));
    if (imageFiles.length <= keepCount) return;

    const withStats = await Promise.all(
      imageFiles.map(async (filePath) => {
        try {
          const stat = await fs.stat(filePath);
          return { filePath, mtimeMs: stat.mtimeMs };
        } catch {
          return null;
        }
      }),
    );
    const sorted = withStats
      .filter((item): item is { filePath: string; mtimeMs: number } => item !== null)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    const stale = sorted.slice(keepCount);
    await Promise.all(stale.map((item) => fs.unlink(item.filePath).catch(() => {})));
  } catch {
    // Best-effort cleanup; never fail a screenshot call on housekeeping error.
  }
}

export function parseMaxChars(raw: unknown): { ok: true; value: number } | { ok: false; message: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: DEFAULT_BROWSER_TEXT_MAX_CHARS };
  }
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isInteger(num) || num < 1 || num > MAX_BROWSER_TEXT_MAX_CHARS) {
    return {
      ok: false,
      message: `maxChars must be an integer between 1 and ${MAX_BROWSER_TEXT_MAX_CHARS}`,
    };
  }
  return { ok: true, value: num };
}

export interface BrowserOpenMutationResult {
  nextState: ProjectTabsState;
  tabId: string;
  url: string;
  reused: boolean;
  focused: boolean;
  focusOnly: boolean;
  label: string;
  title: string;
}

export function planBrowserOpenMutation(
  currentState: ProjectTabsState,
  input: {
    url: string;
    newTab: boolean;
    focus: boolean;
    tabId?: string;
  },
): { ok: true; value: BrowserOpenMutationResult } | { ok: false; status: number; code: string; message: string } {
  const existingBrowserTabs = sanitizeBrowserTabs(currentState);
  const nextTitle = labelFromUrl(input.url);
  const requestedUrlKey = canonicalUrlKey(input.url);

  let targetTab: ProjectBrowserWorkspaceTab | undefined;
  let reused = false;
  let focusOnly = false;

  if (input.tabId) {
    targetTab = existingBrowserTabs.find((tab) => tab.id === input.tabId);
    if (!targetTab) {
      return {
        ok: false,
        status: 404,
        code: 'BROWSER_TAB_NOT_FOUND',
        message: `browser tab "${input.tabId}" was not found in the current workspace`,
      };
    }
    reused = true;
    focusOnly = Boolean(targetTab.url && canonicalUrlKey(targetTab.url) === requestedUrlKey);
  } else if (!input.newTab) {
    targetTab = existingBrowserTabs.find(
      (tab) => typeof tab.url === 'string' && tab.url.trim().length > 0 && canonicalUrlKey(tab.url) === requestedUrlKey,
    );
    if (targetTab) {
      reused = true;
      focusOnly = true;
    }
  }

  let nextBrowserTabs: ProjectBrowserWorkspaceTab[];
  let resolvedTabId: string;
  let resolvedLabel: string;
  let resolvedTitle: string;

  if (targetTab) {
    resolvedTabId = targetTab.id;
    resolvedLabel = targetTab.label;
    resolvedTitle = focusOnly ? (targetTab.title?.trim() || nextTitle) : nextTitle;
    nextBrowserTabs = existingBrowserTabs.map((tab) =>
      tab.id === targetTab.id
        ? {
            ...tab,
            url: input.url,
            title: resolvedTitle,
          }
        : tab,
    );
  } else {
    const nextIndex = maxBrowserTabSequence(existingBrowserTabs) + 1;
    resolvedTabId = `${WORKSPACE_BROWSER_TAB_PREFIX}${nextIndex}`;
    resolvedLabel = nextIndex === 1 ? 'Browser' : `Browser ${nextIndex}`;
    resolvedTitle = nextTitle;
    const anchor = lastTabAnchor(currentState, existingBrowserTabs);
    const created: ProjectBrowserWorkspaceTab = {
      id: resolvedTabId,
      label: resolvedLabel,
      title: resolvedTitle,
      url: input.url,
      ...(anchor !== undefined ? { insertAfter: anchor } : {}),
    };
    nextBrowserTabs = [...existingBrowserTabs, created];
  }

  const nextActive = input.focus ? resolvedTabId : (currentState.active ?? null);
  const nextState: ProjectTabsState = {
    tabs: Array.isArray(currentState.tabs) ? currentState.tabs.slice() : [],
    active: nextActive,
    ...(nextBrowserTabs.length > 0 ? { browserTabs: nextBrowserTabs } : {}),
  };

  return {
    ok: true,
    value: {
      nextState,
      tabId: resolvedTabId,
      url: input.url,
      reused,
      focused: input.focus,
      focusOnly,
      label: resolvedLabel,
      title: resolvedTitle,
    },
  };
}

let lastCommandNonce = 0;
function nextCommandNonce(): number {
  lastCommandNonce = Math.max(lastCommandNonce + 1, Date.now() * 1000);
  return lastCommandNonce;
}

interface PendingBrowserRequest {
  projectId: string;
  expectedResponders: number;
  errorCount: number;
  bestError: BrowserToolCallbackPayload | null;
  resolve: (payload: BrowserToolCallbackPayload) => void;
  timer: NodeJS.Timeout;
}

function isLowPriorityMultiWindowError(code: string | undefined): boolean {
  return code === 'DESKTOP_WEBVIEW_REQUIRED' || code === 'BROWSER_TAB_NOT_FOUND';
}

function choosePreferredBrowserError(
  existing: BrowserToolCallbackPayload | null,
  incoming: BrowserToolCallbackPayload,
): BrowserToolCallbackPayload {
  if (!existing) return incoming;
  const existingLow = isLowPriorityMultiWindowError(existing.error?.code);
  const incomingLow = isLowPriorityMultiWindowError(incoming.error?.code);
  if (existingLow && !incomingLow) return incoming;
  return existing;
}

function statusForFrontendError(code: string | undefined, explicitStatus: number | undefined): number {
  if (typeof explicitStatus === 'number' && explicitStatus >= 400 && explicitStatus < 600) {
    return explicitStatus;
  }
  switch (code) {
    case 'BROWSER_TAB_NOT_FOUND':
    case 'NO_BROWSER_TAB_OPEN':
      return 404;
    case 'BROWSER_TAB_BLANK':
    case 'BROWSER_PAGE_NOT_READY':
    case 'NO_ACTIVE_WORKSPACE_WINDOW':
      return 409;
    case 'DESKTOP_WEBVIEW_REQUIRED':
      return 501;
    case 'BROWSER_COMMAND_TIMEOUT':
      return 504;
    default:
      return 502;
  }
}

export function registerWorkspaceBrowserToolRoutes(
  app: Express,
  ctx: RegisterWorkspaceBrowserToolRoutesDeps,
): void {
  const { authorizeToolRequest, requestProjectOverride } = ctx.auth;
  const { sendApiError, isLocalSameOrigin, resolvedPortRef } = ctx.http;
  const commandTimeoutMs = ctx.commandTimeoutMs ?? DEFAULT_BROWSER_COMMAND_TIMEOUT_MS;
  const maxCachedScreenshots =
    ctx.maxCachedScreenshotsPerProject ?? DEFAULT_MAX_CACHED_SCREENSHOTS_PER_PROJECT;
  const pendingRequests = new Map<string, PendingBrowserRequest>();

  const ensureActiveWindow = (res: Response, projectId: string): boolean => {
    if (ctx.events.hasActiveProjectWindow(projectId)) return true;
    sendApiError(
      res,
      409,
      'NO_ACTIVE_WORKSPACE_WINDOW',
      'No active OpenDesign workspace window is currently connected for this project; open the project in OpenDesign first.',
      { details: { projectId } },
    );
    return false;
  };

  const dispatchAndAwaitWorkspaceCommand = async (
    projectId: string,
    payloadWithoutRequestId: Omit<ProjectBrowserCommandSsePayload, 'requestId'>,
    res?: Response,
  ): Promise<BrowserToolCallbackPayload> => {
    const requestId = randomUUID();
    return new Promise<BrowserToolCallbackPayload>((resolve) => {
      let settled = false;
      const finish = (payload: BrowserToolCallbackPayload) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        pendingRequests.delete(requestId);
        if (res && typeof res.off === 'function') {
          res.off('close', onResponseClose);
        }
        resolve(payload);
      };

      const onResponseClose = () => {
        if (res && !res.writableEnded) {
          finish({
            ok: false,
            error: {
              code: 'CLIENT_DISCONNECTED',
              message: 'Client disconnected while waiting for workspace browser response.',
              status: 499,
            },
          });
        }
      };

      const expectedResponders = Math.max(
        1,
        ctx.events.countActiveProjectWindows?.(projectId) ?? 1,
      );

      const timer = setTimeout(() => {
        const current = pendingRequests.get(requestId);
        if (current?.bestError) {
          finish(current.bestError);
          return;
        }
        finish({
          ok: false,
          error: {
            code: 'BROWSER_COMMAND_TIMEOUT',
            message: `Timed out after ${Math.round(commandTimeoutMs / 1000)}s waiting for the OpenDesign workspace browser tab to respond. Ensure the project window is open and the page is responsive.`,
            status: 504,
          },
        });
      }, commandTimeoutMs);
      timer.unref?.();

      pendingRequests.set(requestId, {
        projectId,
        expectedResponders,
        errorCount: 0,
        bestError: null,
        resolve: finish,
        timer,
      });
      if (res && typeof res.on === 'function') {
        res.on('close', onResponseClose);
      }

      const delivered = ctx.events.emitProjectEvent(projectId, {
        ...payloadWithoutRequestId,
        requestId,
      });
      if (!delivered) {
        finish({
          ok: false,
          error: {
            code: 'NO_ACTIVE_WORKSPACE_WINDOW',
            message: 'No active OpenDesign workspace window is currently connected for this project.',
            status: 409,
          },
        });
      }
    });
  };

  // Frontend callback channel for bidirectional browser tool commands (`text`, `screenshot`).
  app.post('/api/projects/:id/browser-tool-results', (req, res) => {
    try {
      if (isLocalSameOrigin && resolvedPortRef && !isLocalSameOrigin(req, resolvedPortRef.current)) {
        return sendApiError(res, 403, 'FORBIDDEN', 'cross-origin request rejected');
      }
      const projectId = req.params.id;
      if (!ctx.projects.getProject(projectId)) {
        return sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const requestId = typeof body.requestId === 'string' ? body.requestId.trim() : '';
      if (!requestId) {
        return sendApiError(res, 400, 'INVALID_INPUT', 'requestId is required');
      }
      const pending = pendingRequests.get(requestId);
      if (!pending || pending.projectId !== projectId) {
        return sendApiError(res, 404, 'REQUEST_NOT_FOUND', 'browser tool request not found or already completed');
      }

      const ok = body.ok === true;
      const data = body.data && typeof body.data === 'object' && !Array.isArray(body.data)
        ? (body.data as Record<string, unknown>)
        : undefined;
      const rawError = body.error && typeof body.error === 'object' && !Array.isArray(body.error)
        ? (body.error as Record<string, unknown>)
        : undefined;
      const error = rawError
        ? {
            ...(typeof rawError.code === 'string' ? { code: rawError.code } : {}),
            ...(typeof rawError.message === 'string' ? { message: rawError.message } : {}),
            ...(typeof rawError.status === 'number' ? { status: rawError.status } : {}),
          }
        : undefined;

      const callbackPayload: BrowserToolCallbackPayload = {
        ok,
        ...(data ? { data } : {}),
        ...(error ? { error } : {}),
      };

      if (ok) {
        pending.resolve(callbackPayload);
        return res.json({ ok: true });
      }

      pending.errorCount += 1;
      pending.bestError = choosePreferredBrowserError(pending.bestError, callbackPayload);
      if (pending.errorCount >= pending.expectedResponders) {
        pending.resolve(pending.bestError);
      }
      res.json({ ok: true });
    } catch (error) {
      sendApiError(res, 500, 'INTERNAL_ERROR', error instanceof Error ? error.message : String(error));
    }
  });

  app.post(WORKSPACE_BROWSER_OPEN_TOOL_ENDPOINT, (req, res) => {
    try {
      const grant = authorizeToolRequest(req, res, 'browser:open');
      if (!grant) return;

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      if (requestProjectOverride(body.projectId, grant.projectId)) {
        return sendApiError(res, 403, 'FORBIDDEN', 'projectId is derived from the tool token', {
          details: { suppliedProjectId: body.projectId },
        });
      }

      if (!ctx.projects.getProject(grant.projectId)) {
        return sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      }

      const normalizedUrl = normalizeWorkspaceBrowserUrl(body.url);
      if (!normalizedUrl.ok) {
        return sendApiError(res, 400, 'INVALID_BROWSER_URL', normalizedUrl.message);
      }

      const newTab = body.newTab === true;
      const focus = body.focus !== false;
      const rawTabId = typeof body.tabId === 'string' && body.tabId.trim() ? body.tabId.trim() : undefined;

      if (newTab && rawTabId) {
        return sendApiError(res, 400, 'INVALID_INPUT', 'newTab and tabId cannot be used together');
      }
      if (rawTabId && !isValidBrowserTabId(rawTabId)) {
        return sendApiError(
          res,
          400,
          'INVALID_TAB_ID',
          `tabId must match "${WORKSPACE_BROWSER_TAB_PREFIX}<positive-integer>"`,
        );
      }

      if (!ensureActiveWindow(res, grant.projectId)) return;

      const currentTabs = ctx.projects.listTabs(grant.projectId);
      const planned = planBrowserOpenMutation(currentTabs, {
        url: normalizedUrl.url,
        newTab,
        focus,
        ...(rawTabId ? { tabId: rawTabId } : {}),
      });
      if (!planned.ok) {
        return sendApiError(res, planned.status, planned.code, planned.message);
      }

      const { nextState, tabId, url, reused, focused, focusOnly, label, title } = planned.value;
      ctx.projects.setTabs(grant.projectId, nextState);

      const delivered = ctx.events.emitProjectEvent(grant.projectId, {
        type: 'workspace-browser-command',
        projectId: grant.projectId,
        action: 'open',
        tabId,
        url,
        focus: focused,
        focusOnly,
        label,
        title,
        nonce: nextCommandNonce(),
      });
      if (!delivered) {
        ctx.projects.setTabs(grant.projectId, currentTabs);
        return sendApiError(
          res,
          409,
          'NO_ACTIVE_WORKSPACE_WINDOW',
          'Failed to deliver browser open command: no active OpenDesign workspace window is connected for this project.',
          { details: { projectId: grant.projectId } },
        );
      }

      res.json({
        tabId,
        url,
        reused,
        focused,
        label,
        title,
      });
    } catch (error) {
      sendApiError(res, 500, 'INTERNAL_ERROR', error instanceof Error ? error.message : String(error));
    }
  });

  app.get(WORKSPACE_BROWSER_LIST_TOOL_ENDPOINT, (req, res) => {
    try {
      const grant = authorizeToolRequest(req, res, 'browser:list');
      if (!grant) return;

      const suppliedProjectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
      if (requestProjectOverride(suppliedProjectId, grant.projectId)) {
        return sendApiError(res, 403, 'FORBIDDEN', 'projectId is derived from the tool token', {
          details: { suppliedProjectId },
        });
      }

      if (!ctx.projects.getProject(grant.projectId)) {
        return sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      }

      const currentTabs = ctx.projects.listTabs(grant.projectId);
      const browserTabs = sanitizeBrowserTabs(currentTabs);
      const activeTabId = typeof currentTabs.active === 'string' && currentTabs.active.startsWith(WORKSPACE_BROWSER_TAB_PREFIX)
        ? currentTabs.active
        : null;

      res.json({
        activeTabId,
        hasActiveWindow: ctx.events.hasActiveProjectWindow(grant.projectId),
        tabs: browserTabs.map((tab) => ({
          tabId: tab.id,
          label: tab.label,
          title: tab.title ?? tab.label,
          url: tab.url ?? '',
          active: currentTabs.active === tab.id,
        })),
      });
    } catch (error) {
      sendApiError(res, 500, 'INTERNAL_ERROR', error instanceof Error ? error.message : String(error));
    }
  });

  app.post(WORKSPACE_BROWSER_FOCUS_TOOL_ENDPOINT, (req, res) => {
    try {
      const grant = authorizeToolRequest(req, res, 'browser:focus');
      if (!grant) return;

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      if (requestProjectOverride(body.projectId, grant.projectId)) {
        return sendApiError(res, 403, 'FORBIDDEN', 'projectId is derived from the tool token', {
          details: { suppliedProjectId: body.projectId },
        });
      }

      if (!ctx.projects.getProject(grant.projectId)) {
        return sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      }

      const rawTabId = typeof body.tabId === 'string' ? body.tabId.trim() : '';
      if (!isValidBrowserTabId(rawTabId)) {
        return sendApiError(
          res,
          400,
          'INVALID_TAB_ID',
          `tabId is required and must match "${WORKSPACE_BROWSER_TAB_PREFIX}<positive-integer>"`,
        );
      }

      if (!ensureActiveWindow(res, grant.projectId)) return;

      const currentTabs = ctx.projects.listTabs(grant.projectId);
      const browserTabs = sanitizeBrowserTabs(currentTabs);
      const target = browserTabs.find((tab) => tab.id === rawTabId);
      if (!target) {
        return sendApiError(
          res,
          404,
          'BROWSER_TAB_NOT_FOUND',
          `browser tab "${rawTabId}" was not found in the current workspace`,
        );
      }

      ctx.projects.setTabs(grant.projectId, {
        tabs: Array.isArray(currentTabs.tabs) ? currentTabs.tabs.slice() : [],
        active: target.id,
        browserTabs,
      });

      const delivered = ctx.events.emitProjectEvent(grant.projectId, {
        type: 'workspace-browser-command',
        projectId: grant.projectId,
        action: 'focus',
        tabId: target.id,
        ...(target.url ? { url: target.url } : {}),
        focus: true,
        focusOnly: true,
        label: target.label,
        title: target.title ?? target.label,
        nonce: nextCommandNonce(),
      });
      if (!delivered) {
        ctx.projects.setTabs(grant.projectId, currentTabs);
        return sendApiError(
          res,
          409,
          'NO_ACTIVE_WORKSPACE_WINDOW',
          'Failed to deliver browser focus command: no active OpenDesign workspace window is connected for this project.',
          { details: { projectId: grant.projectId } },
        );
      }

      res.json({
        tabId: target.id,
        url: target.url ?? '',
        title: target.title ?? target.label,
        focused: true,
      });
    } catch (error) {
      sendApiError(res, 500, 'INTERNAL_ERROR', error instanceof Error ? error.message : String(error));
    }
  });

  app.post(WORKSPACE_BROWSER_REFRESH_TOOL_ENDPOINT, (req, res) => {
    try {
      const grant = authorizeToolRequest(req, res, 'browser:refresh');
      if (!grant) return;

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      if (requestProjectOverride(body.projectId, grant.projectId)) {
        return sendApiError(res, 403, 'FORBIDDEN', 'projectId is derived from the tool token', {
          details: { suppliedProjectId: body.projectId },
        });
      }

      if (!ctx.projects.getProject(grant.projectId)) {
        return sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      }

      const rawTabId = typeof body.tabId === 'string' ? body.tabId.trim() : '';
      if (!isValidBrowserTabId(rawTabId)) {
        return sendApiError(
          res,
          400,
          'INVALID_TAB_ID',
          `tabId is required and must match "${WORKSPACE_BROWSER_TAB_PREFIX}<positive-integer>"`,
        );
      }

      const focus = body.focus !== false;
      if (!ensureActiveWindow(res, grant.projectId)) return;

      const currentTabs = ctx.projects.listTabs(grant.projectId);
      const browserTabs = sanitizeBrowserTabs(currentTabs);
      const target = browserTabs.find((tab) => tab.id === rawTabId);
      if (!target) {
        return sendApiError(
          res,
          404,
          'BROWSER_TAB_NOT_FOUND',
          `browser tab "${rawTabId}" was not found in the current workspace`,
        );
      }

      if (focus) {
        ctx.projects.setTabs(grant.projectId, {
          tabs: Array.isArray(currentTabs.tabs) ? currentTabs.tabs.slice() : [],
          active: target.id,
          browserTabs,
        });
      }

      const delivered = ctx.events.emitProjectEvent(grant.projectId, {
        type: 'workspace-browser-command',
        projectId: grant.projectId,
        action: 'refresh',
        tabId: target.id,
        ...(target.url ? { url: target.url } : {}),
        focus,
        label: target.label,
        title: target.title ?? target.label,
        nonce: nextCommandNonce(),
      });
      if (!delivered) {
        if (focus) {
          ctx.projects.setTabs(grant.projectId, currentTabs);
        }
        return sendApiError(
          res,
          409,
          'NO_ACTIVE_WORKSPACE_WINDOW',
          'Failed to deliver browser refresh command: no active OpenDesign workspace window is connected for this project.',
          { details: { projectId: grant.projectId } },
        );
      }

      res.json({
        tabId: target.id,
        url: target.url ?? '',
        title: target.title ?? target.label,
        focused: focus,
      });
    } catch (error) {
      sendApiError(res, 500, 'INTERNAL_ERROR', error instanceof Error ? error.message : String(error));
    }
  });

  app.post(WORKSPACE_BROWSER_TEXT_TOOL_ENDPOINT, async (req, res) => {
    try {
      const grant = authorizeToolRequest(req, res, 'browser:text');
      if (!grant) return;

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      if (requestProjectOverride(body.projectId, grant.projectId)) {
        return sendApiError(res, 403, 'FORBIDDEN', 'projectId is derived from the tool token', {
          details: { suppliedProjectId: body.projectId },
        });
      }

      if (!ctx.projects.getProject(grant.projectId)) {
        return sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      }

      const maxCharsParsed = parseMaxChars(body.maxChars);
      if (!maxCharsParsed.ok) {
        return sendApiError(res, 400, 'INVALID_INPUT', maxCharsParsed.message);
      }

      const rawTabId = typeof body.tabId === 'string' && body.tabId.trim() ? body.tabId.trim() : undefined;
      const currentTabs = ctx.projects.listTabs(grant.projectId);
      const resolvedTab = resolveTargetBrowserTab(currentTabs, rawTabId);
      if (!resolvedTab.ok) {
        return sendApiError(
          res,
          resolvedTab.status,
          resolvedTab.code,
          resolvedTab.message,
          resolvedTab.details ? { details: resolvedTab.details } : undefined,
        );
      }

      if (!ensureActiveWindow(res, grant.projectId)) return;

      const response = await dispatchAndAwaitWorkspaceCommand(grant.projectId, {
        type: 'workspace-browser-command',
        projectId: grant.projectId,
        action: 'text',
        tabId: resolvedTab.tab.id,
        ...(resolvedTab.tab.url ? { url: resolvedTab.tab.url } : {}),
        focus: false,
        maxChars: maxCharsParsed.value,
        nonce: nextCommandNonce(),
      }, res);

      if (res.writableEnded || res.headersSent) return;

      if (!response.ok) {
        const code = response.error?.code ?? 'BROWSER_TEXT_FAILED';
        const message = response.error?.message ?? 'Failed to read text from built-in browser tab';
        return sendApiError(res, statusForFrontendError(code, response.error?.status), code, message);
      }

      const data = response.data ?? {};
      const rawText = typeof data.text === 'string' ? data.text : '';
      const serverTruncated = rawText.length > maxCharsParsed.value;
      const text = serverTruncated ? rawText.slice(0, maxCharsParsed.value) : rawText;
      const truncated = Boolean(data.truncated) || serverTruncated;
      const hasCanvas = data.hasCanvas === true;
      const url = typeof data.url === 'string' && data.url.trim()
        ? data.url.trim()
        : (resolvedTab.tab.url ?? '');
      const title = typeof data.title === 'string' && data.title.trim()
        ? data.title.trim()
        : (resolvedTab.tab.title ?? resolvedTab.tab.label);

      let note: string | undefined;
      if (text.trim().length === 0) {
        note = hasCanvas
          ? 'No readable DOM text found (this page appears to render primarily via Canvas/WebGL). Use tools browser screenshot to inspect it visually.'
          : 'No readable DOM text was found on the current page. If the page is visual or still rendering, try tools browser screenshot.';
      } else if (hasCanvas && text.trim().length < 80) {
        note = 'Page contains Canvas/WebGL elements with limited DOM text. Use tools browser screenshot if you need to inspect the visual canvas.';
      }

      res.json({
        tabId: resolvedTab.tab.id,
        url,
        title,
        text,
        truncated,
        ...(note ? { note } : {}),
      });
    } catch (error) {
      sendApiError(res, 500, 'INTERNAL_ERROR', error instanceof Error ? error.message : String(error));
    }
  });

  app.post(WORKSPACE_BROWSER_SCREENSHOT_TOOL_ENDPOINT, async (req, res) => {
    try {
      const grant = authorizeToolRequest(req, res, 'browser:screenshot');
      if (!grant) return;

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      if (requestProjectOverride(body.projectId, grant.projectId)) {
        return sendApiError(res, 403, 'FORBIDDEN', 'projectId is derived from the tool token', {
          details: { suppliedProjectId: body.projectId },
        });
      }

      if (!ctx.projects.getProject(grant.projectId)) {
        return sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      }

      const rawTabId = typeof body.tabId === 'string' && body.tabId.trim() ? body.tabId.trim() : undefined;
      const currentTabs = ctx.projects.listTabs(grant.projectId);
      const resolvedTab = resolveTargetBrowserTab(currentTabs, rawTabId);
      if (!resolvedTab.ok) {
        return sendApiError(
          res,
          resolvedTab.status,
          resolvedTab.code,
          resolvedTab.message,
          resolvedTab.details ? { details: resolvedTab.details } : undefined,
        );
      }

      const output = resolveScreenshotOutput({
        out: body.out,
        projectId: grant.projectId,
        tabId: resolvedTab.tab.id,
        artifactsDir: ctx.paths?.ARTIFACTS_DIR,
        projectDir: ctx.projects.resolveProjectDir?.(grant.projectId) ?? null,
      });
      if (!output.ok) {
        return sendApiError(res, 400, 'INVALID_OUTPUT_PATH', output.message);
      }

      if (!ensureActiveWindow(res, grant.projectId)) return;

      const response = await dispatchAndAwaitWorkspaceCommand(grant.projectId, {
        type: 'workspace-browser-command',
        projectId: grant.projectId,
        action: 'screenshot',
        tabId: resolvedTab.tab.id,
        ...(resolvedTab.tab.url ? { url: resolvedTab.tab.url } : {}),
        focus: true,
        format: output.format,
        nonce: nextCommandNonce(),
      }, res);

      if (res.writableEnded || res.headersSent) return;

      if (!response.ok) {
        const code = response.error?.code ?? 'BROWSER_SCREENSHOT_FAILED';
        const message = response.error?.message ?? 'Failed to capture screenshot from built-in browser tab';
        return sendApiError(res, statusForFrontendError(code, response.error?.status), code, message);
      }

      const data = response.data ?? {};
      const dataUrl = typeof data.dataUrl === 'string' ? data.dataUrl.trim() : '';
      const parsedImage = parseScreenshotDataUrl(dataUrl, output.format);
      if (!parsedImage.ok) {
        return sendApiError(res, 502, 'INVALID_SCREENSHOT_PAYLOAD', parsedImage.message);
      }

      await fs.mkdir(path.dirname(output.outputPath), { recursive: true });
      await fs.writeFile(output.outputPath, parsedImage.buffer);
      if (output.managedDefault) {
        await pruneOldDefaultScreenshots(path.dirname(output.outputPath), maxCachedScreenshots);
      }

      const width = typeof data.width === 'number' && Number.isFinite(data.width) ? Math.round(data.width) : 0;
      const height = typeof data.height === 'number' && Number.isFinite(data.height) ? Math.round(data.height) : 0;
      const url = typeof data.url === 'string' && data.url.trim()
        ? data.url.trim()
        : (resolvedTab.tab.url ?? '');
      const title = typeof data.title === 'string' && data.title.trim()
        ? data.title.trim()
        : (resolvedTab.tab.title ?? resolvedTab.tab.label);

      res.json({
        tabId: resolvedTab.tab.id,
        url,
        title,
        path: output.outputPath,
        width,
        height,
      });
    } catch (error) {
      sendApiError(res, 500, 'INTERNAL_ERROR', error instanceof Error ? error.message : String(error));
    }
  });
}
