export type State = 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';
export type Report = { jobId: string; state: State; seq: number; progress?: number };
type Bridge = { report(input: Report): Promise<{ ok: boolean; data?: null; error?: { retryable: boolean } }> };

export function desktopJobsBridge() {
  try {
    if (typeof window === 'undefined' || window.top !== window) return;
    const host = (window as Window & { odJobsV1?: Bridge }).odJobsV1;
    if (typeof host?.report === 'function') return host;
  } catch {
    // fail-open: A revoked desktop getter must leave the browser flow available.
    return undefined;
  }
}

// Scripted user previews must not share the editor's origin when it has a desktop bridge.
export function previewSandbox(url: string | null | undefined, permissions: string) {
  if (!desktopJobsBridge()) return permissions;
  const target = URL.parse(url || 'about:blank', window.location.href);
  if (target && /^https?:$/.test(target.protocol) && target.origin !== window.location.origin) return permissions;
  return permissions.split(' ').filter(token => token !== 'allow-same-origin').join(' ');
}

export function mayReceiveDesktopJobs() {
  if (typeof window === 'undefined' || window.top !== window) return false;
  const ua = navigator.userAgent;
  return Boolean(desktopJobsBridge()) || /Electron\//i.test(ua) || !/(?:Chrome|Firefox|Safari|Edg|CriOS|FxiOS)\//i.test(ua);
}

export function subscribeDesktopJobs(source: EventTarget, signal: 'ready' | 'reconcile', listener: () => void) {
  const event = signal === 'ready' ? 'od-jobs-v1-ready' : 'od-jobs-v1-reconcile';
  source.addEventListener(event, listener);
  return () => source.removeEventListener(event, listener);
}

let unsubscribeReady: (() => void) | undefined;
const subscribers = new Set<() => void>();
function notifyReady() {
  for (const notify of subscribers) notify();
}

export function subscribeDesktopReady(listener: () => void) {
  if (!mayReceiveDesktopJobs()) return () => {};
  unsubscribeReady ??= subscribeDesktopJobs(window, 'ready', notifyReady);
  subscribers.add(listener);
  return () => {
    if (subscribers.delete(listener) && !subscribers.size) {
      unsubscribeReady?.();
      unsubscribeReady = undefined;
    }
  };
}
