/**
 * Agent-neutral registry for mounted project browser tabs.
 *
 * The renderer owns Electron webview elements, so daemon/runtime code must not
 * retain DOM nodes or assume a particular agent. This registry exposes a small
 * project + tab scoped capability that a later host bridge can dispatch to.
 */
/** Stable browser tab used by the built-in brand extraction workflow. */
export const BRAND_BROWSER_TAB_ID = '__browser__:1';

export interface ProjectBrowserPageSnapshotResult {
  ok: boolean;
  baseUrl?: string;
  htmlFile?: string;
  cssFile?: string;
  indexFile?: string;
  manifestFile?: string;
  message?: string;
}

export interface ProjectBrowserHandle {
  /** Execute code in the currently loaded page. Null means no desktop webview. */
  executeJavaScript: <T = unknown>(code: string, userGesture?: boolean) => Promise<T> | null;
  /** Save the currently rendered page using the browser's native snapshot flow. */
  downloadPageSnapshot?: () => Promise<ProjectBrowserPageSnapshotResult>;
  /** The webview's current committed URL. */
  getURL: () => string;
  /** Current document title, or an empty string when the tab is unavailable. */
  getTitle: () => string;
  /** True only for the Electron webview, not the web-only iframe fallback. */
  isDesktopWebview: boolean;
}

const registry = new Map<string, ProjectBrowserHandle>();

function key(projectId: string, tabId: string): string {
  return `${projectId}::${tabId}`;
}

/** Register or unregister the live browser capability for a project tab. */
export function registerProjectBrowser(
  projectId: string,
  tabId: string,
  handle: ProjectBrowserHandle | null,
): void {
  const registryKey = key(projectId, tabId);
  if (handle) registry.set(registryKey, handle);
  else registry.delete(registryKey);
}

/** Resolve a mounted browser capability for a specific project tab. */
export function getProjectBrowser(
  projectId: string,
  tabId: string,
): ProjectBrowserHandle | null {
  return registry.get(key(projectId, tabId)) ?? null;
}
