import { isSpaRoutePath } from '../../../shared/spa-routes';
import { readPublicBase } from '../../../shared/public-base';
import {
  initializeWorkspaceHistory,
  navigateWorkspaceHistory,
  workspaceHistoryIndex,
  workspaceSettingsSource,
} from './workspaceHistory';
import { publicUrl, studioHref, studioPathname } from './publicBase';

const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
const presentationKeys = ['embed', 'sidebar', 'conversation', 'hostChrome'];
const trackingContextPattern = /^[0-9a-f-]{36}$/i;

function preserveTrackingContext(target: URL, current: URL): void {
  const currentTracking = current.searchParams.get('tracking_context');
  if (!currentTracking || !trackingContextPattern.test(currentTracking)) return;
  const targetTracking = target.searchParams.get('tracking_context');
  if (targetTracking && trackingContextPattern.test(targetTracking)) return;
  target.searchParams.set('tracking_context', currentTracking);
}

export function resolveWorkspaceLink(href: string, currentHref: string): URL | null {
  let target: URL;
  let current: URL;
  try {
    current = new URL(currentHref);
    target = new URL(href, current);
  } catch { return null; }
  if (!/^https?:$/.test(target.protocol) || target.username || target.password || href.startsWith('#')) return null;
  const sameLocalServer = loopbackHosts.has(target.hostname) && loopbackHosts.has(current.hostname)
    && target.port === current.port && target.protocol === current.protocol;
  const base = readPublicBase();
  const internalPathname = studioPathname(target.pathname, base);
  if ((target.origin !== current.origin && !sameLocalServer) || !isSpaRoutePath(internalPathname)) return null;
  if (base && !href.startsWith('/') && target.pathname === '/') return null;
  const resolvedPath = base ? publicUrl(target.pathname + target.search + target.hash, base) : target.pathname + target.search + target.hash;
  if (
    base
    && resolvedPath !== base.pagePrefix
    && !resolvedPath.startsWith(`${base.pagePrefix}/`)
    && !resolvedPath.startsWith(`${base.pagePrefix}?`)
    && !resolvedPath.startsWith(`${base.pagePrefix}#`)
  ) {
    return null;
  }
  const result = new URL(resolvedPath, current.origin);
  // Agent handoff URLs may request an embedded view; navigation keeps the current app shell.
  for (const key of presentationKeys) {
    result.searchParams.delete(key);
    if (current.searchParams.has(key)) result.searchParams.set(key, current.searchParams.get(key)!);
  }
  preserveTrackingContext(result, current);
  return result;
}

export function openWorkspaceLink(target: URL): Promise<void> {
  initializeWorkspaceHistory();
  const current = new URL(studioHref());
  const next = new URL(studioHref(target.href));
  preserveTrackingContext(next, current);
  const index = workspaceHistoryIndex();
  const source = index === null ? null : { href: location.href, index };
  const isSettings = (url: URL) => /^\/settings(?:\/|$)/.test(url.pathname)
    || (url.pathname === '/' && url.searchParams.get('page') === 'settings');
  let settings = null;
  if (isSettings(next)) settings = isSettings(current) ? workspaceSettingsSource() : source;
  return navigateWorkspaceHistory(next, false, { page: source, settings });
}
