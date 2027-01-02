import { apiRelativePath, apiUrl } from '../../../shared/api-paths';
import { externalMediaTools } from '../../../shared/external-media-mcp';
import { readPublicBase } from '../../../shared/public-base';
import { getCachedCloudDisklessMode, isKnownCloudGuest } from '../utils/cloudRuntime';
import { AcceptedChatOutsideScope } from '../utils/chatResponseScope';
import { IncrementalSha256 } from '../utils/streamingSha256';
import { confirmPrivateResponseOwner, getPrivateAccountLeaveEpoch, getPrivateSwrIdentity, retirePrivateResponseOwner } from './swrCache';
import { cleanId, isAuthenticatedSummary } from '../utils/authenticatedSummary';
import { InvalidAccountSummary } from './normalizeAccountSummary';
import type { CloudSummaryApiResponse } from './cloudAccountTypes';

export type Identity = CloudSummaryApiResponse & { activeWorkspaceId?: string };
type View = { owner?: string | null; revision: number; masked: boolean; guest: boolean };
// A summary is verified from a clone before the gateway decodes the original response.
// Preserve that exact confirmation across the second asynchronous read.
const summaryChanges = new WeakMap<object, number>();
export function bindSummaryChange(response: Response, data: unknown) {
  const change = summaryChanges.get(response);
  if (change !== undefined && data && typeof data === 'object') summaryChanges.set(data, change);
}
export const summaryChange = (data: Identity | null) => data ? summaryChanges.get(data) : undefined;

const listeners = new Set<() => void>();
let view: View = { revision: 0, masked: false, guest: false };
type Cover = boolean | 'scope';
let check: ((explicit: boolean, mask: Cover) => void) | undefined;

let logout: (() => void) | undefined;
let verifiedWorkspaceEpoch: number | undefined;
export const isVerifiedPrivateWorkspace = () => !view.masked && !!view.owner && verifiedWorkspaceEpoch === getPrivateAccountLeaveEpoch();
export const confirmPrivateLogout = () => logout?.();

export const privateSessionEnabled = () => Boolean(check);
export const readPrivateView = () => view;
export function isCurrentPrivateView(start: View) {
  return !view.guest && start.revision === view.revision && (start.owner === undefined || start.owner === view.owner);
}
export function subscribePrivateView(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
/** Account notifications invalidate outstanding summaries even when the view stays visible. */
export function verifyPrivateSession(explicit = false, mask: Cover = explicit) {
  check?.(explicit, mask);
}

function publish(next: View) {
  if (view.owner === next.owner && view.revision === next.revision && view.masked === next.masked && view.guest === next.guest) return;
  view = next;
  for (const listener of listeners) listener();
}

const retryDelays = [800, 2400];
const maxProbeInterval = 5000;
const cancelled = () => new DOMException('Stale account request', 'AbortError');

// During a rolling upgrade only an authenticated identity response can supply a missing header.
async function identityOwner(response: Response, account: Identity) {
  const user = account?.user?.id;
  const workspace = account?.activeWorkspaceId ?? account?.activeWorkspace?.id;
  if (!isAuthenticatedSummary(account) || !cleanId(user)) throw new InvalidAccountSummary('Could not update account');
  if (!cleanId(workspace)) throw new InvalidAccountSummary('Could not update account', user);
  return response.headers.get('X-Studio-Owner') || ownerLabel(user, workspace);
}

// Storage notices must decide synchronously whether to cover the current editor.
function ownerLabel(user: string, workspace: string) {
  const pair = JSON.stringify([user, workspace]);
  return new IncrementalSha256().update(new TextEncoder().encode(pair)).digestHex();
}

// The asset gateway also transports reads over POST. Only its read-only calls
// can cross a covered interval, subject to the same response check as GET.
function canReadWhileCovered(method: string, path: string, body: RequestInit['body']) {
  if (method === 'GET' || method === 'HEAD') return true;
  if (method !== 'POST' || path !== apiUrl('phase1/call')) return false;
  // This bridge requires a JSON tool name to perform any mutation.
  if (body == null) return !view.masked;
  if (typeof body !== 'string') return false;
  try {
    const call = JSON.parse(body);
    return call?.name === externalMediaTools[1].name && ['list', 'get', 'jobs'].includes(call.arguments?.action);
  } catch { throw cancelled(); }
}

/** Keep public-base routing underneath this guard so internal Studio URLs work unchanged. */
export function installPrivateSession(onIdentity: (account: Identity | null, changed: boolean) => number | void) {
  const base = readPublicBase();
  if (!base && !getCachedCloudDisklessMode()) return () => {};
  const original = window.fetch;
  const initialGuest = isKnownCloudGuest();
  let userId: string | undefined;
  let probeGeneration = 0;
  let accountNotice = 0;
  let sequence = 0;
  let confirmed = 0;
  let conflict: { through: number; label: string } | undefined;
  let controller: AbortController | undefined;
  let pending: Promise<void> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let lastProbe = -Infinity;
  let checkedSinceHide = false;

  async function confirm(response: Response, data: Identity, order: number, current: () => boolean, guest: boolean) {
    const next = guest ? null : await identityOwner(response, data);
    if (!current() || order < confirmed && next !== view.owner) throw cancelled();
    // A passive probe already in flight when a read exposed a conflict cannot clear it with the old owner.
    if (conflict && order <= conflict.through && next !== conflict.label) throw cancelled();
    const changed = view.owner !== undefined && view.owner !== next;
    // A workspace switch still rebinds SWR, but must not reset the same user's open project.
    const leaving = changed && (!userId || guest || data.user?.id !== userId);
    if (view.owner && !userId) {
      if (changed) retirePrivateResponseOwner(guest ? null : data.user?.id ?? null);
      else confirmPrivateResponseOwner({ userId: data.user?.id, workspaceId: data.activeWorkspaceId ?? data.activeWorkspace?.id });
    }
    userId = guest ? undefined : data.user?.id;
    confirmed = Math.max(order, confirmed);
    clearTimeout(retry);
    publish({ owner: next, revision: view.revision + Number(leaving), masked: false, guest });
    const change = onIdentity(guest ? null : data, changed);
    // A storage notice can advance the workspace epoch before the server confirms it.
    verifiedWorkspaceEpoch = guest ? undefined : getPrivateAccountLeaveEpoch();
    return change;
  }

  async function probe(attempt: number, probeId: number) {
    lastProbe = performance.now();
    checkedSinceHide = true;
    const order = ++sequence;
    const current = controller = new AbortController();
    const timeout = setTimeout(() => current.abort(), 4000);
    try {
      const response = await original.call(window, '/auth/me', { cache: 'no-store', redirect: 'error', signal: current.signal });
      const data = await response.json();
      const guest = response.status === 401 && data?.errorCode === 'auth_required';
      if (!current.signal.aborted && (guest || response.ok)) await confirm(response, data, order, () => probeId === probeGeneration, guest);
    } catch {
      if (probeId !== probeGeneration) return;
    } finally {
      clearTimeout(timeout);
      if (controller === current) controller = undefined;
    }
    if (probeId === probeGeneration && view.masked && !document.hidden) {
      const remaining = maxProbeInterval - (performance.now() - lastProbe);
      retry = setTimeout(() => {
        if (probeId === probeGeneration && view.masked && !document.hidden) pending = probe(attempt + 1, probeId);
      }, Math.min(retryDelays[attempt] ?? maxProbeInterval, remaining));
    }
  }

  function compatibleScope() {
    const scope = /^([a-zA-Z0-9_-]+):([a-zA-Z0-9_-]+)$/.exec(getPrivateSwrIdentity() ?? '');
    const emptyGuest = view.guest || (view.owner === undefined && initialGuest);
    if (!scope) return;
    // The first private response can precede both the account summary and the shared marker.
    if (!userId && view.owner && ownerLabel(scope[1], scope[2]) === view.owner) userId = scope[1];
    if (emptyGuest || scope[1] === userId) return { user: scope[1], workspace: scope[2] };
  }

  logout = () => {
    accountNotice++;
    probeGeneration++;
    controller?.abort();
    controller = undefined;
    clearTimeout(retry);
    userId = undefined;
    verifiedWorkspaceEpoch = undefined;
    publish({ owner: null, revision: view.revision + Number(!view.guest), masked: false, guest: true });
  };

  check = (explicit, mask) => {
    if (explicit) accountNotice++;
    if (mask === 'scope') mask = !compatibleScope();
    if (mask) publish({ ...view, masked: true });
    clearTimeout(retry);
    controller?.abort();
    probeGeneration++;
    if (explicit || !view.masked || !document.hidden) pending = probe(0, probeGeneration);
  };

  const guarded = async (input: RequestInfo | URL, init?: RequestInit, retryRead = true): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    const path = base && url.pathname.startsWith(base.apiPrefix + '/') ? url.pathname.slice(base.apiPrefix.length) : url.pathname;
    if (url.origin !== location.origin || !/^\/(?:motion-api|cloud-api|api)\//.test(path)) return original.call(window, input, init);
    const request = input instanceof Request ? input : undefined;
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
    const write = !canReadWhileCovered(method, path, init?.body ?? request?.body);
    if (write && view.masked) throw cancelled();
    const owner = view.owner;
    if (write && owner) {
      const headers = new Headers(init?.headers ?? request?.headers);
      headers.set('X-Studio-Owner', owner);
      init = { ...init, headers };
    }
    const order = ++sequence, probeId = probeGeneration, revision = view.revision, notice = accountNotice;
    const response = await original.call(window, input, init);
    if (write && (response.status === 409 || response.status === 401 && owner)) {
      // Keep draft conflicts intact for the composer. Uploads must stop on either veto.
      // fail-open: unrelated non-JSON conflicts belong to their caller.
      const failure = await response.clone().json().catch(() => null);
      const uploadRefused = response.status === 409 && apiRelativePath(path)?.startsWith('/assets/uploads/')
        && (failure?.code === 'DRAFT_OWNER_MISMATCH' || failure?.code === 'DRAFT_WORKSPACE_MISMATCH');
      if (uploadRefused || failure?.errorCode === (response.status === 409 ? 'studio_owner_changed' : 'auth_required')) {
        if (!view.masked && owner === view.owner && revision === view.revision && notice === accountNotice) {
          // Let motionApi capture the expired owner before verification clears the account cache.
          if (response.status === 401 && method === 'POST' && isVerifiedPrivateWorkspace() && getPrivateSwrIdentity()
            && /^\/(?:projects|sessions(?:\/[^/]+\/artifacts)?|(?:projects|sessions|templates)\/[^/]+\/open)$/.test(apiRelativePath(path) ?? '')) return response;
          verifyPrivateSession(true);
        }
        throw cancelled();
      }
    }
    if (response.status === 401 && probeId === probeGeneration && !controller && !view.masked && performance.now() - lastProbe > 800) verifyPrivateSession();
    if (!response.ok || response.redirected) return response;
    if (path === apiUrl('account/summary')) {
      // A malformed success must not trigger the network-error fallback to a saved owner.
      const data = await response.clone().json().catch(() => null);
      const guest = data?.authenticated === false && !data.user && (data.state === undefined || data.state === 'signed-out');
      const change = await confirm(response, data, order, () => notice === accountNotice, guest);
      if (typeof change === 'number') summaryChanges.set(response, change);
      return response;
    }
    const label = response.headers.get('X-Studio-Owner');
    if (!label) return response;
    // A marker never binds an identity. Require the server label to match
    // the same user's new workspace, or the first payload on an empty guest page.
    const scope = label !== view.owner && compatibleScope();
    if (scope && label === ownerLabel(scope.user, scope.workspace)
      && !view.masked && notice === accountNotice && revision === view.revision && order > confirmed) {
      verifiedWorkspaceEpoch = getPrivateAccountLeaveEpoch();
      publish({ ...view, owner: label, guest: false });
      return response;
    }
    // A new owner mismatch shares the covered retry schedule instead of sending
    // callers into an immediate abort / reload loop during an identity outage.
    const mismatch = retryRead && (view.owner !== undefined || scope) && label !== view.owner
      && notice === accountNotice && order > confirmed && !view.masked;
    const startedCheck = mismatch && !controller;
    if (mismatch) {
      conflict = { through: sequence, label };
      if (startedCheck) verifyPrivateSession(true);
      else publish({ ...view, masked: true });
    }
    // A sibling can refresh the shared cache while identity verification is in flight.
    // Compare with the verified result before discarding a matching list response.
    while (view.masked || controller && (probeId !== probeGeneration || label !== view.owner)) {
      if (view.masked) {
        await new Promise<void>(resolve => {
          const unsubscribe = subscribePrivateView(() => { unsubscribe(); resolve(); });
        });
      } else await pending;
    }
    // A successful chat write must not become an unsent draft when we discard its private result.
    const staleResponse = () => write && /^\/super-agent\/chats(?:\/|$)/.test(apiRelativePath(path) ?? '')
      ? new AcceptedChatOutsideScope() : cancelled();
    if (startedCheck && revision !== view.revision) throw staleResponse();
    if (view.owner === undefined) {
      // A guest with a shared scope can bind only through the matching path above.
      if (initialGuest && (notice !== accountNotice || scope)) throw staleResponse();
      publish({ ...view, owner: label });
    }
    // A response may cross the current verification, never an entire A → B → A cycle.
    if (label === view.owner && view.revision <= revision + 1) return response;
    if (revision !== view.revision) throw staleResponse();
    // First binding need not invalidate a mounted list. Repeat a read once, never a write.
    if (retryRead && view.owner && method === 'GET') return guarded(input, init, false);
    throw staleResponse();
  };
  window.fetch = guarded;
  const onPageHide = () => { checkedSinceHide = false; };
  const onReturn = (event: Event) => {
    if (document.hidden) clearTimeout(retry);
    else if (event.type === 'visibilitychange' || (!controller && (event.type !== 'focus' || performance.now() - lastProbe > 250))) verifyPrivateSession();
  };
  // A cached restore can fire visibilitychange first. Keep its check alive and only fill a missing probe.
  const onPageShow = (event: PageTransitionEvent) => { if (event.persisted && !checkedSinceHide) onReturn(event); };
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
  window.addEventListener('focus', onReturn);
  window.addEventListener('online', onReturn);
  document.addEventListener('visibilitychange', onReturn);
  return () => {
    accountNotice++;
    probeGeneration++;
    controller?.abort();
    clearTimeout(retry);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('pageshow', onPageShow);
    window.removeEventListener('focus', onReturn);
    window.removeEventListener('online', onReturn);
    document.removeEventListener('visibilitychange', onReturn);
    if (window.fetch === guarded) window.fetch = original;
    check = undefined;
    logout = undefined;
    verifiedWorkspaceEpoch = undefined;
    publish({ revision: 0, masked: false, guest: false });
  };
}
