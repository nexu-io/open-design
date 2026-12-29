import { apiPath, toPublic } from '../../../../../shared/public-base.ts';
import { readHomePlacements } from './homePlacements.ts';
import type { Locale } from '../i18n/locale.ts';
import { BRAND } from '../../../../../packages/opentv-shared/brand.ts';
import { productApiPrefix, type AuthFailure, type SessionAccount } from '@opendesignai/contracts';
import { shellFetch, type ShellSdk } from '@opendesignai/shell-sdk';
import { hostedApiPrefix, standaloneApiPrefix } from '../../../../../packages/opentv-shared/api-prefix.ts';
import { localStartupRead, waitForProxyOrAbort } from '../../../../../packages/opentv-shared/desktop-startup.ts';
import { abortJobRequests } from './job-poll.ts';
import { isCloud, scopedRequest, switchWorkspace } from './cloud.ts';

interface ApiMount {
  manifest: { name: string };
  sdk: Pick<ShellSdk, 'fetch' | 'session'>;
  account?: SessionAccount;
}

type SessionListener = (event: 'reset' | 'dispose') => void;

interface HostedApi {
  send: typeof shellFetch;
  session: ShellSdk['session'];
  requests: AbortController;
  paused: boolean;
  streams: Set<SessionListener>;
}

// undefined means standalone. null keeps late callbacks from reaching the
// shell's /api between teardown and the next hosted mount.
let mounted: HostedApi | null | undefined;

export function isApiMounted(): boolean {
  return !!mounted;
}

function needsLogin(account?: SessionAccount) {
  return account?.state === 'reauth-required' || (account?.state === 'signed-out' && !account.guestMode);
}

// Called by mount after connectShell(ctx.bridge), before rendering the product.
// Unmount the React root and stop the store before calling the returned disposer.
export function mountApi({ manifest, sdk, account }: ApiMount): () => void {
  if (mounted) throw new Error(`${BRAND.displayName} API already mounted`);
  const prefix = productApiPrefix(manifest.name);
  if (prefix !== hostedApiPrefix) throw new Error(`Unexpected ${BRAND.displayName} product name`);
  const host: HostedApi = {
    send: sdk.fetch ?? shellFetch, session: sdk.session,
    requests: new AbortController(), paused: needsLogin(account), streams: new Set(),
  };
  let workspace = account?.workspace?.id;
  let user = account?.user?.id;
  if (workspace) switchWorkspace(workspace);
  const off = sdk.session.on('accountChanged', (next) => {
    if (mounted !== host) return;
    const previous = host.requests;
    host.requests = new AbortController();
    host.paused = needsLogin(next);
    // Also stop polling between HTTP requests, before the next account can issue a read.
    abortJobRequests();
    previous.abort();
    const id = next.workspace?.id;
    if ((isCloud() || id) && (workspace !== id || user !== next.user?.id)) {
      workspace = id;
      user = next.user?.id;
      switchWorkspace(id ?? '');
    }
    host.streams.forEach(listener => listener('reset'));
  });
  mounted = host;
  return () => {
    if (mounted !== host) return;
    mounted = null;
    off();
    abortJobRequests();
    host.requests.abort();
    host.streams.forEach(listener => listener('dispose'));
    host.streams.clear();
    if (isCloud()) switchWorkspace();
  };
}

export function apiUrl(path = ''): string {
  const prefix = mounted === undefined && !isCloud() ? standaloneApiPrefix : hostedApiPrefix;
  for (const base of [apiPath(hostedApiPrefix), hostedApiPrefix, standaloneApiPrefix]) {
    if (path.startsWith(base) && /^[/?#]?$/.test(path.charAt(base.length))) {
      path = path.slice(base.length);
      break;
    }
  }
  const url = path && !/^[/?#]/.test(path) ? prefix + '/' + path : prefix + path;
  return prefix === hostedApiPrefix ? apiPath(url) : url;
}

// A rejected operation does not necessarily mean the session expired. The
// shell may keep the same account (including a guest) without emitting an event.
async function reportFailure(host: HostedApi, failure: AuthFailure): Promise<void> {
  const generation = host.requests.signal;
  const result = await host.session.reportAuthFailure(failure);
  if (generation.aborted || !result.ok || !result.data.handled || host.paused) return;
  if (failure.status !== 401 || failure.code?.toLowerCase() === 'auth_unavailable' ||
      result.data.kind === 'auth_unavailable') return;
  const account = await host.session.getAccount();
  if (generation.aborted || !account.ok || !needsLogin(account.data) || host.paused) return;
  host.paused = true;
  host.streams.forEach(listener => listener('reset'));
}

declare const __OPENTV_MOUNTED__: boolean;
const mountedBuild = typeof __OPENTV_MOUNTED__ !== 'undefined' && __OPENTV_MOUNTED__;
const standaloneFetch = (url: string, init?: RequestInit) => fetch(url, init);
// Public CMS files live outside both API prefixes. Never route these
// requests through the host with the user's signed-in session.
export function fetchHomePlacements(language: Locale, signal: AbortSignal) {
  if (typeof document !== 'undefined' && document.documentElement?.dataset?.prismOff !== undefined) {
    return Promise.resolve(undefined);
  }
  return readHomePlacements(language, signal, standaloneFetch);
}

let pendingProxy: Promise<void> | undefined;
let waitForProxy = !mountedBuild && typeof document !== 'undefined' && document.documentElement?.dataset?.proxyPending !== undefined;

export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const host = mounted;
  const url = apiUrl(path);
  if (isCloud()) {
    init = scopedRequest(init, path.startsWith('/public/') && (init?.method ?? 'GET') === 'GET');
    init.signal?.throwIfAborted();
    if (host === undefined) {
      const response = await standaloneFetch(url, { ...init, credentials: 'same-origin', redirect: 'error' });
      init.signal?.throwIfAborted();
      return response;
    }
  }
  if (host === undefined) {
    // Pending background reads could otherwise occupy every Chromium HTTP/1
    // connection before the project, its JS chunks or the orb can load.
    if (!mountedBuild && waitForProxy && (!init?.method || init.method === 'GET') &&
        !localStartupRead(url.slice(standaloneApiPrefix.length).split('?')[0])) {
      pendingProxy ??= standaloneFetch(apiUrl('/health?media=0&waitForProxy=1'), { cache: 'no-store' })
        .then(response => response.body?.cancel())
        .catch(() => { /* fail-open: the server still gates every remote operation */ })
        .finally(() => { waitForProxy = false; });
      await waitForProxyOrAbort(pendingProxy, init?.signal);
      init?.signal?.throwIfAborted();
    }
    return standaloneFetch(url, init);
  }
  if (host === null) throw new DOMException(`${BRAND.displayName} API unmounted`, 'AbortError');
  const signal = init?.signal ? AbortSignal.any([host.requests.signal, init.signal]) : host.requests.signal;
  signal.throwIfAborted();
  const response = await host.send(url, {
    ...init, signal, mode: 'same-origin', credentials: 'same-origin', redirect: 'error',
  });
  signal.throwIfAborted();
  if (response.status === 401 || response.status === 503) {
    const body = await response.clone().json().catch(() => null);
    signal.throwIfAborted();
    // Only pass machine codes across the bridge, never a free-form error message.
    const rawCode = body?.code ?? body?.error?.code ?? body?.error;
    const code = typeof rawCode === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(rawCode) ? rawCode : undefined;
    if (response.status === 401 || code?.toLowerCase() === 'auth_unavailable') {
      // Return the original failure even when the shell is unavailable. Never replay writes.
      void reportFailure(host, { status: response.status, ...(code ? { code } : {}) }).catch(() => {});
    }
  }
  return response;
}

// Presigned PUTs are the only cross-origin writes. Never forward shell headers or cookies.
export async function putPart(url: string, body: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  const target = new URL(url);
  // A local MinIO sandbox can opt in to loopback-only uploads in Vite dev.
  const localStorageTarget = import.meta.env?.DEV && location.hostname === '127.0.0.1'
    && target.protocol === 'http:' && target.hostname === '127.0.0.1'
    && target.origin === import.meta.env.VITE_OPENTV_DEV_STORAGE_ORIGIN;
  if (target.protocol !== 'https:' && !localStorageTarget) throw new Error('Invalid upload URL');
  const response = await standaloneFetch(url, {
    method: 'PUT', body, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal,
  });
  signal.throwIfAborted();
  const etag = response.headers.get('etag');
  if (!response.ok || !etag) throw new Error('Part upload failed');
  return etag;
}

export function watchApiSession(listener: SessionListener): (() => void) | null {
  const host = mounted;
  if (host === null) return null;
  host?.streams.add(listener);
  return () => host?.streams.delete(listener);
}

export function canOpenEvents(): boolean {
  return mounted !== null && !mounted?.paused;
}

const STATIC_MEDIA_PATH_RE = /^\/(covers|stills|campaigns|model-icons)\//;

function normalizeStaticBase(raw?: string): string {
  if (!raw || raw === '/') return '';
  const withLeading = raw.startsWith('/') ? raw : `/${raw}`;
  return withLeading.replace(/\/+$/, '');
}

export function productMediaUrl(path: string, baseUrl?: string): string {
  if (!path) return path;
  if (isApiMounted() && /^\/(covers|stills)\//.test(path)) return apiUrl(path);
  if (path.startsWith('/opentv-app/')) return toPublic(path);
  if (!STATIC_MEDIA_PATH_RE.test(path)) return path;
  const resolvedBase = normalizeStaticBase(
    baseUrl ?? (typeof import.meta !== 'undefined' ? (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL : undefined),
  );
  if (!resolvedBase || path.startsWith(`${resolvedBase}/`)) return path;
  return toPublic(`${resolvedBase}${path}`);
}
