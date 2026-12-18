import {
  hostedResourceUrl, installWorkbenchHost,
  type WorkbenchFrameElement, type WorkbenchHost,
} from '../src/platform/hosted-runtime';
import { getCloudTraceHeaderOptions } from '../src/analytics/cloud-lens';
import { wrapHostedCloudFetch } from '../src/analytics/cloud-trace';

function scopedStorage(host: WorkbenchHost, area: 'local' | 'session', initial: string | null): Storage {
  let values = new Map<string, string>();
  try {
    const parsed: unknown = JSON.parse(initial ?? '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      values = new Map(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
    }
  } catch { /* ignore invalid old cache */ }
  const persist = () => {
    const value = JSON.stringify(Object.fromEntries(values));
    void host.storage.write(area, value).catch(() => undefined);
  };
  return {
    get length() { return values.size; },
    getItem: key => values.get(String(key)) ?? null,
    key: index => Array.from(values.keys())[index] ?? null,
    setItem(key, value) { values.set(String(key), String(value)); persist(); },
    removeItem(key) { if (values.delete(String(key))) persist(); },
    clear() { if (values.size) { values.clear(); persist(); } },
  };
}

export async function connectFrame(): Promise<WorkbenchHost> {
  const frame = window.frameElement as WorkbenchFrameElement | null;
  if (!frame?.connectWorkbench) throw new Error('OpenDesign is not mounted by the platform shell.');
  const rawHost = frame.connectWorkbench(window);
  // Preserve own property descriptors (notably dynamic getters such as
  // `rawHost.embedded` that track `?embedded=1` across SPA navigations).
  const descriptors = Object.getOwnPropertyDescriptors(rawHost);
  descriptors.fetch = {
    value: wrapHostedCloudFetch(rawHost.fetch.bind(rawHost), () =>
      getCloudTraceHeaderOptions({ apiPrefix: rawHost.apiPrefix }),
    ),
    enumerable: true,
    configurable: true,
    writable: true,
  };
  const host: WorkbenchHost = Object.defineProperties(
    Object.create(Object.getPrototypeOf(rawHost)),
    descriptors,
  );
  installWorkbenchHost(host);
  const [local, session] = await Promise.all([host.storage.read('local'), host.storage.read('session')]);
  // The legacy app reads Storage synchronously (including at module init).
  // Give this document a product-scoped cache; never touch shell storage.
  Object.defineProperties(window, {
    localStorage: { value: scopedStorage(host, 'local', local) },
    sessionStorage: { value: scopedStorage(host, 'session', session) },
  });

  const nativeFetch = window.fetch.bind(window);
  const origin = window.location.origin;
  const destination = (input: string): { url: string; product: boolean } => {
    const url = new URL(input, document.baseURI);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin) return { url: url.href, product: false };
    if (url.pathname.startsWith(host.assetPrefix)) return { url: url.href, product: false };
    const mapped = hostedResourceUrl(url.pathname + url.search + url.hash);
    if (mapped.startsWith(host.apiPrefix + '/')) return { url: new URL(mapped, origin).href, product: true };
    // Do not silently route an unknown product URL into another application.
    throw new TypeError('OpenDesign resource is outside the product namespace');
  };
  // Only the isolated workbench document is patched. External APIs remain
  // direct, while every daemon request uses the SDK's release-aware fetch.
  window.fetch = (input, init) => {
    let target: ReturnType<typeof destination>;
    try { target = destination(input instanceof Request ? input.url : String(input)); }
    catch (error) { return Promise.reject(error); }
    if (!target.product) return nativeFetch(input, init);
    const { url } = target;
    if (input instanceof Request) {
      const request = new Request(input, init);
      return host.fetch(url, {
        method: request.method, headers: request.headers, body: request.body,
        credentials: request.credentials, cache: request.cache, redirect: request.redirect,
        signal: request.signal,
        ...(request.body ? { duplex: 'half' } : {}),
      } as RequestInit);
    }
    return host.fetch(url, init);
  };
  const NativeEventSource = window.EventSource;
  window.EventSource = class extends NativeEventSource {
    constructor(url: string | URL, init?: EventSourceInit) {
      super(destination(String(url)).url, init);
    }
  };
  // Service worker scope and notifications belong to the standalone app;
  // in this document the shell owns browser-wide facilities.
  if (navigator.sendBeacon) {
    const nativeBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url, data) => {
      try { return nativeBeacon(destination(String(url)).url, data); }
      catch { return false; }
    };
  }
  return host;
}
