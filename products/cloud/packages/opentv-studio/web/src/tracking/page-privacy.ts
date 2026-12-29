import { parseTrackingUuid, resolveTrackingPage, type BrowserTracertConfig } from '../../../../../packages/opentv-shared/tracking-config.ts';

// Build only from closed page names. Never copy unknown segments, basenames,
// query strings, fragments, document titles or local origins into telemetry.
export function trackingRoute(path?: string): string {
  const cleaned = typeof path === 'string' ? path.split(/[?#]/, 1)[0].trim().replace(/\/+$/, '') : '';
  const stripped = cleaned.replace(/^(?:\/[a-z0-9_-]+)?\/opentv-app(?=\/|$)/i, '') || '/';
  if (stripped === '/') return '/';
  const page = resolveTrackingPage(stripped);
  if (page === 'home') return '/';
  if (page === 'settings') return '/settings/:section';
  if (page === 'mcp') return '/mcp-hub';
  if (page === 'canvas' || page === 'storyboard' ||
      (page === 'interactive' && /\/projects\/[^/]+\/interactive(?:[/?#]|$)/i.test(stripped))) {
    return `/projects/:id/${page}/:cid`;
  }
  return `/${page}`;
}

export function pageFields(
  page: Record<string, unknown> | undefined,
  pathname: string | undefined,
  locale: string,
  spmA: string | number,
  raw: Record<string, unknown>,
  eventName?: string,
) {
  const properties: Record<string, string> = {};
  const route = trackingRoute(pathname);
  // Tracert copies the raw page ID into SPM before the hook.
  if (raw.spm_b !== undefined) {
    properties.spm_b = route;
    properties.spm = `${spmA}.${route}`;
  }
  if (eventName === 'renderer_memory_sample') {
    properties.route_template = route;
  }
  for (const key of ['from_path', 'to_path']) {
    if (typeof raw[key] === 'string') properties[key] = trackingRoute(raw[key]);
  }
  return {
    properties,
    page: {
      id: route, name: route, path: route, canonicalPath: route, url: route, locale,
      instanceId: parseTrackingUuid(page?.instanceId) ?? undefined,
      viewId: parseTrackingUuid(page?.viewId) ?? undefined,
    },
  };
}

// Tracert v1 restores wire envelopes without rerunning beforeSend. Discard
// pre-template records in our own outbox before initializing the SDK.
export function trackingQueue(surface: string, config: BrowserTracertConfig) {
  const kind = surface === 'desktop' ? 'localStorage' : 'sessionStorage';
  try {
    const storage = window[kind];
    const binding = { spmA: String(config.spmA), environment: config.environment, instanceName: 'default' };
    const prefix = `tracert:outbox:v1:${encodeURIComponent(JSON.stringify(binding))}:`;
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const page = JSON.parse(storage.getItem(key) ?? 'null')?.event?.context?.page;
      const route = trackingRoute(page?.path);
      if (!page || [page.id, page.name, page.path, page.canonical_path, page.url].some(value => value !== route)) {
        storage.removeItem(key);
      }
    }
    return kind;
  } catch {
    // Never replay an outbox we could not inspect.
    return 'memory';
  }
}
