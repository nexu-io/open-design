import { amrAccountResolveUrl } from '../../../shared/api-paths';
import { runWithRequestTimeout } from '../motion/requestTimeout';

export interface AmrSessionTarget {
  readonly appUserId: string;
  readonly sessionId: string;
}

export type StudioSignoutOwner = Pick<AmrSessionTarget, 'appUserId'> & Partial<Pick<AmrSessionTarget, 'sessionId'>>;

interface AmrSessionResponse {
  readonly current?: unknown;
  readonly appUserId?: unknown;
  readonly sessionId?: unknown;
}

export const AMR_RESOLVE_TIMEOUT_MS = 2_000;
const AMR_SIGNOUT_TIMEOUT_MS = 5_000;

async function fetchWithTimeout(fetcher: typeof fetch, input: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  return runWithRequestTimeout(signal => fetcher(input, { ...init, signal }), timeoutMs, init.signal ?? undefined);
}

function parseAmrSession(raw: unknown, binding: boolean): AmrSessionTarget | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const payload = raw as AmrSessionResponse;
  // A malformed envelope cannot supply a binding through unrelated top-level fields.
  if (binding && 'current' in payload && (!payload.current || typeof payload.current !== 'object' || Array.isArray(payload.current))) return null;
  const nested = payload.current && typeof payload.current === 'object' && !Array.isArray(payload.current)
    ? payload.current as AmrSessionResponse
    : payload;
  return typeof nested.appUserId === 'string' && nested.appUserId.trim() && typeof nested.sessionId === 'string' && nested.sessionId.trim()
    ? { appUserId: nested.appUserId, sessionId: nested.sessionId }
    : null;
}

export async function resolveAmrSession(
  fetcher: typeof fetch, origin: string, mode: 'binding' | 'recheck' = 'recheck', signal?: AbortSignal,
): Promise<{ target: AmrSessionTarget | null; failed: boolean; absent?: boolean }> {
  const binding = mode === 'binding';
  try {
    const { response, raw } = await runWithRequestTimeout(async signal => {
      const response = await fetcher(amrAccountResolveUrl(origin), {
        method: 'GET', credentials: 'include', cache: 'no-store', ...(binding && { redirect: 'error' }), headers: { Accept: 'application/json' }, signal,
      });
      if (!response.ok) return { response, raw: null };
      try {
        return { response, raw: await response.json() as unknown };
      } catch {
        // fail-open: An unreadable body has no target for legacy rechecks. Binding still fails below.
        return { response, raw: null };
      }
    }, AMR_RESOLVE_TIMEOUT_MS, signal);
    if (response.status === 401) return { target: null, failed: false, ...(binding && { absent: true }) };
    if (response.status === 404) return { target: null, failed: binding };
    if (!response.ok) throw new Error(`AMR account resolve failed (${response.status})`);
    if (binding && raw && typeof raw === 'object' && 'current' in raw && raw.current === null
      && !('appUserId' in raw) && !('sessionId' in raw)) {
      return { target: null, failed: false, absent: true };
    }
    const target = parseAmrSession(raw, binding);
    return { target, failed: binding && !target };
  } catch (error) {
    if (!signal?.aborted) console.warn('[auth] Failed to resolve AMR session', error);
    return { target: null, failed: true };
  }
}

export async function postAmrSessionAction(
  fetcher: typeof fetch,
  origin: string,
  owner: AmrSessionTarget,
): Promise<Response> {
  return fetchWithTimeout(fetcher, `${origin}/api/auth/sign-out`, {
    method: 'POST', credentials: 'include', cache: 'no-store',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    keepalive: true,
    body: JSON.stringify({ expectedAppUserId: owner.appUserId, expectedSessionId: owner.sessionId }),
  }, AMR_SIGNOUT_TIMEOUT_MS);
}

export async function postMergedStudioLogout(fetcher: typeof fetch, url: string, owner: StudioSignoutOwner): Promise<void> {
  try {
    const response = await fetchWithTimeout(fetcher, url, {
      method: 'POST', credentials: 'include', cache: 'no-store', redirect: 'error', keepalive: true,
      headers: { 'x-expected-app-user-id': encodeURIComponent(owner.appUserId) },
    }, AMR_SIGNOUT_TIMEOUT_MS);
    if (!response.ok && response.status !== 409) console.warn(`[auth] Studio logout rejected (${response.status})`);
  } catch {
    console.warn('[auth] Studio logout unavailable');
  }
}

// A timed-out logout may have committed. Check the uncached browser session
// without triggering sign-in or updating the account store.
export async function confirmStudioGuest(fetcher: typeof fetch, signal: AbortSignal): Promise<boolean> {
  const response = await fetcher('/auth/session', {
    method: 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
  });
  return response.status === 200 && (await response.json())?.authenticated === false;
}

export async function postStudioLogout(fetcher: typeof fetch, owner: StudioSignoutOwner | null, requireConfirmation: boolean, signal?: AbortSignal) {
  const headers = owner ? { 'x-expected-app-user-id': encodeURIComponent(owner.appUserId) } : undefined;
  const response = await fetcher('/auth/logout', {
    method: 'POST', credentials: 'same-origin', ...(headers && { headers }), ...(signal && { signal }),
  });
  if (owner && response.status === 409) return 'conflict';
  if (!response.ok) throw new Error('Could not sign out');
  if (requireConfirmation) {
    const result = await response.json().catch(cause => { throw new Error('Could not sign out', { cause }); });
    if (result?.ok !== true) throw new Error('Could not sign out');
  }
  return 'confirmed';
}
