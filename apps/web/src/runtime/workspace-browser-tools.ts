import type { ProjectBrowserCommandSsePayload } from '@open-design/contracts';
import type { BrandBrowserHandle } from './brand-browser-bridge';

export interface WorkspaceBrowserTextExtraction {
  title: string;
  url: string;
  text: string;
  truncated: boolean;
  hasCanvas: boolean;
}

export interface WorkspaceBrowserCallbackBody {
  requestId: string;
  ok: boolean;
  data?: Record<string, unknown>;
  error?: {
    code: string;
    message: string;
    status?: number;
  };
}

/**
 * Build a self-contained script executed inside the Electron <webview> guest
 * page to extract readable visible text while excluding script/style noise and
 * sensitive form/password values.
 */
export function buildWorkspaceBrowserTextScript(maxChars: number): string {
  const safeLimit = Math.max(1, Math.floor(maxChars));
  return `(() => {
    const LIMIT = ${safeLimit};
    const SKIP_TAGS = new Set([
      'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'HEAD', 'TITLE',
      'INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'AUDIO', 'VIDEO', 'IFRAME',
    ]);
    const BLOCK_TAGS = new Set([
      'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BR', 'DD', 'DETAILS',
      'DIALOG', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE',
      'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER',
      'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'SUMMARY',
      'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL',
    ]);
    const isHidden = (el) => {
      if (!el || el.nodeType !== 1) return false;
      if (el.hidden || el.getAttribute('aria-hidden') === 'true') return true;
      try {
        const style = window.getComputedStyle(el);
        if (style && (style.display === 'none' || style.visibility === 'hidden')) return true;
      } catch {}
      return false;
    };
    const body = document.body;
    const chunks = [];
    let length = 0;
    let truncated = false;
    let lastWasBreak = true;

    const pushBreak = () => {
      if (!lastWasBreak && chunks.length > 0 && !truncated) {
        chunks.push('\\n');
        length += 1;
        lastWasBreak = true;
      }
    };

    const walk = (node) => {
      if (!node || truncated) return;
      if (node.nodeType === 1) {
        const tag = node.tagName;
        if (SKIP_TAGS.has(tag)) return;
        if (isHidden(node)) return;
        const isBlock = BLOCK_TAGS.has(tag);
        if (isBlock) pushBreak();
        for (let child = node.firstChild; child; child = child.nextSibling) {
          walk(child);
          if (truncated) return;
        }
        if (isBlock) pushBreak();
        return;
      }
      if (node.nodeType === 3) {
        const normalized = String(node.nodeValue || '').replace(/[\\t\\r\\n\\f\\v ]+/g, ' ');
        const text = lastWasBreak ? normalized.trimStart() : normalized;
        if (!text || text.trim().length === 0) return;
        if (length + text.length > LIMIT) {
          const remaining = Math.max(0, LIMIT - length);
          if (remaining > 0) chunks.push(text.slice(0, remaining));
          length = LIMIT;
          truncated = true;
          return;
        }
        chunks.push(text);
        length += text.length;
        lastWasBreak = false;
      }
    };

    if (body) walk(body);
    const cleaned = chunks
      .join('')
      .replace(/[ \\t]+\\n/g, '\\n')
      .replace(/\\n{3,}/g, '\\n\\n')
      .trim();
    const finalTruncated = truncated || cleaned.length > LIMIT;
    const finalText = cleaned.length > LIMIT ? cleaned.slice(0, LIMIT) : cleaned;
    const hasCanvas = document.querySelectorAll('canvas').length > 0;

    return {
      title: String(document.title || ''),
      url: String(window.location.href || ''),
      text: finalText,
      truncated: finalTruncated,
      hasCanvas,
    };
  })()`;
}

export async function convertPngDataUrlToJpeg(
  dataUrl: string,
  quality = 0.92,
): Promise<string | null> {
  if (!dataUrl || typeof Image === 'undefined' || typeof document === 'undefined') {
    return null;
  }
  return new Promise<string | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width || 1;
        canvas.height = img.naturalHeight || img.height || 1;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        resolve(canvas.toDataURL('image/jpeg', quality));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function defaultWait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function defaultWaitForRepaint(): Promise<void> {
  if (typeof requestAnimationFrame !== 'function') return defaultWait(40);
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

export async function postWorkspaceBrowserToolResult(
  projectId: string,
  body: WorkspaceBrowserCallbackBody,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await fetchImpl(`/api/projects/${encodeURIComponent(projectId)}/browser-tool-results`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export interface ExecuteWorkspaceBrowserToolCommandDeps {
  projectId: string;
  event: ProjectBrowserCommandSsePayload;
  focusTab: (tabId: string, url: string, nonce: number) => void;
  getBrowserHandle: (projectId: string, tabId: string) => BrandBrowserHandle | null;
  submitResult?: (projectId: string, body: WorkspaceBrowserCallbackBody) => Promise<void>;
  wait?: (ms: number) => Promise<void>;
  waitForRepaint?: () => Promise<void>;
  maxLoadWaitMs?: number;
}

const DEFAULT_LOAD_WAIT_MS = 5_000;
const LOAD_POLL_INTERVAL_MS = 150;

async function waitForBrowserLoadToSettle(
  handle: BrandBrowserHandle,
  options: {
    wait: (ms: number) => Promise<void>;
    waitForRepaint: () => Promise<void>;
    maxWaitMs: number;
  },
): Promise<void> {
  if (!handle.isLoading) return;
  let sawLoading = false;
  const maxAttempts = Math.max(1, Math.ceil(options.maxWaitMs / LOAD_POLL_INTERVAL_MS));
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let loading = false;
    try {
      loading = handle.isLoading();
    } catch {
      loading = false;
    }
    if (!loading) break;
    sawLoading = true;
    await options.wait(LOAD_POLL_INTERVAL_MS);
  }
  if (sawLoading) {
    await options.waitForRepaint();
  }
}

async function waitForMountedBrowserHandle(
  deps: Pick<ExecuteWorkspaceBrowserToolCommandDeps, 'projectId' | 'getBrowserHandle' | 'wait'>,
  tabId: string,
  attempts = 15,
  intervalMs = 100,
): Promise<BrandBrowserHandle | null> {
  const wait = deps.wait ?? defaultWait;
  for (let i = 0; i < attempts; i += 1) {
    const handle = deps.getBrowserHandle(deps.projectId, tabId);
    if (handle) return handle;
    await wait(intervalMs);
  }
  return null;
}

export async function executeWorkspaceBrowserToolCommand(
  deps: ExecuteWorkspaceBrowserToolCommandDeps,
): Promise<void> {
  const { projectId, event } = deps;
  const requestId = event.requestId;
  if (!requestId) return;

  const submit = deps.submitResult ?? ((pid, body) => postWorkspaceBrowserToolResult(pid, body));
  const wait = deps.wait ?? defaultWait;
  const waitForRepaint = deps.waitForRepaint ?? defaultWaitForRepaint;

  const sendError = async (code: string, message: string, status?: number) => {
    try {
      await submit(projectId, {
        requestId,
        ok: false,
        error: { code, message, ...(status ? { status } : {}) },
      });
    } catch {
      // Best-effort delivery; daemon timeout handles network failure.
    }
  };

  try {
    let handle = deps.getBrowserHandle(projectId, event.tabId);

    // Screenshots require the tab to be foregrounded and visible on screen so
    // the desktop compositor captures real Canvas/WebGL pixels. Text reads also
    // wake an unmounted tab if it was restored lazily from tabs_state.
    if (event.action === 'screenshot' || !handle) {
      deps.focusTab(event.tabId, event.url ?? '', event.nonce);
      await waitForRepaint();
      handle = await waitForMountedBrowserHandle(deps, event.tabId);
    }

    if (!handle) {
      await sendError(
        'BROWSER_TAB_NOT_FOUND',
        `Built-in browser tab "${event.tabId}" is not mounted in the active workspace.`,
        404,
      );
      return;
    }

    const currentUrl = handle.getURL?.()?.trim() ?? '';
    if (handle.isBlank?.() || !currentUrl || currentUrl === 'about:blank') {
      await sendError(
        'BROWSER_TAB_BLANK',
        'The built-in browser tab has no page loaded yet. Open a URL first with tools browser open --url <url>.',
        409,
      );
      return;
    }

    if (!handle.isDesktopWebview) {
      await sendError(
        'DESKTOP_WEBVIEW_REQUIRED',
        'Built-in browser text extraction and screenshots require the OpenDesign desktop app.',
        501,
      );
      return;
    }

    await waitForBrowserLoadToSettle(handle, {
      wait,
      waitForRepaint,
      maxWaitMs: deps.maxLoadWaitMs ?? DEFAULT_LOAD_WAIT_MS,
    });

    if (event.action === 'text') {
      const maxChars = typeof event.maxChars === 'number' && event.maxChars > 0 ? event.maxChars : 20_000;
      const script = buildWorkspaceBrowserTextScript(maxChars);
      let extracted: WorkspaceBrowserTextExtraction | null = null;
      let lastErr: unknown = null;

      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          const maybePromise = handle.executeJavaScript<WorkspaceBrowserTextExtraction>(script, false);
          if (!maybePromise) {
            await sendError(
              'DESKTOP_WEBVIEW_REQUIRED',
              'Built-in browser webview does not support script execution in this host.',
              501,
            );
            return;
          }
          extracted = await maybePromise;
          break;
        } catch (err) {
          lastErr = err;
          if (attempt < 2) await wait(300);
        }
      }

      if (!extracted) {
        const msg = lastErr instanceof Error ? lastErr.message : String(lastErr ?? 'page is not ready yet');
        await sendError(
          'BROWSER_PAGE_NOT_READY',
          `Could not read text from browser tab "${event.tabId}": ${msg}`,
          409,
        );
        return;
      }

      await submit(projectId, {
        requestId,
        ok: true,
        data: {
          url: extracted.url || currentUrl,
          title: extracted.title || handle.getTitle?.() || '',
          text: extracted.text ?? '',
          truncated: Boolean(extracted.truncated),
          hasCanvas: Boolean(extracted.hasCanvas),
        },
      });
      return;
    }

    if (event.action === 'screenshot') {
      if (!handle.captureViewportSnapshot) {
        await sendError(
          'SCREENSHOT_UNAVAILABLE',
          'Built-in browser tab does not expose viewport screenshot capture.',
          501,
        );
        return;
      }
      // Give the newly foregrounded webview a brief frame settle so the
      // desktop compositor surface reflects live Canvas/WebGL pixels.
      await waitForRepaint();
      const format = event.format === 'jpeg' ? 'jpeg' : 'png';
      const snapshot = await handle.captureViewportSnapshot(format);
      if (!snapshot || !snapshot.dataUrl) {
        await sendError(
          'BROWSER_SCREENSHOT_FAILED',
          `Could not capture viewport screenshot for browser tab "${event.tabId}". Ensure the page has finished loading and the window is visible.`,
          409,
        );
        return;
      }

      await submit(projectId, {
        requestId,
        ok: true,
        data: {
          url: handle.getURL?.() || currentUrl,
          title: handle.getTitle?.() || '',
          dataUrl: snapshot.dataUrl,
          width: snapshot.width,
          height: snapshot.height,
        },
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await sendError('BROWSER_COMMAND_FAILED', message, 500);
  }
}
