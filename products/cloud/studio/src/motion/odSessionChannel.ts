import { readPublicBase } from '../../../shared/public-base';
import { safeLocalStorage } from '../utils/safeStorage';
import { AMR_RESOLVE_TIMEOUT_MS, type AmrSessionTarget, postMergedStudioLogout, postAmrSessionAction, resolveAmrSession, type StudioSignoutOwner } from '../api/amrSession';

interface MetaDocument {
  querySelector(selectors: string): { getAttribute(name: string): string | null } | null;
}

/**
 * Same-origin session notices on the merged host. The OpenDesign site (`/cloud`) and Studio (`/studio`) share one
 * origin there, so a sign-out, sign-in or account switch on either side is announced on a BroadcastChannel and every
 * other page re-reads its own session. Messages never carry tokens or account details; the server revokes the linked
 * sessions itself. Nothing is sent or received without the merged host's public base element.
 */
export const OD_SESSION_CHANNEL_NAME = 'od:session' as const;
export const OD_AUTH_SESSION_CHANNEL_NAME = 'od-auth-session' as const;
export const AMR_SIGNOUT_NAVIGATION_TIMEOUT_MS = 3_000;
const OD_SESSION_CHANGED_TYPE = 'od-session-changed' as const;

export type OdSessionChangeReason = 'logout' | 'login' | 'switch';

export interface OdSessionChangedMessage {
  readonly type: typeof OD_SESSION_CHANGED_TYPE;
  readonly source: 'studio' | 'cloud';
  readonly reason: OdSessionChangeReason;
}

/** Last signed-in account this browser announced, so a changed identity can be announced as a switch. */
const LAST_ACCOUNT_KEY = 'od.session.lastAccount.v1';
const REASONS: ReadonlySet<string> = new Set(['logout', 'login', 'switch']);

let channel: BroadcastChannel | null = null;
let amrChannel: BroadcastChannel | null = null;

function openChannel(): BroadcastChannel | null {
  if (channel) return channel;
  if (!readPublicBase() || typeof BroadcastChannel !== 'function') return null;
  try {
    channel = new BroadcastChannel(OD_SESSION_CHANNEL_NAME);
  } catch {
    // fail-open: without a channel the next account request can still verify the session.
    channel = null;
  }
  return channel;
}

export function isOdSessionChangedMessage(value: unknown): value is OdSessionChangedMessage {
  if (!value || typeof value !== 'object') return false;
  const message = value as Record<string, unknown>;
  return message.type === OD_SESSION_CHANGED_TYPE && (message.source === 'studio' || message.source === 'cloud')
    && typeof message.reason === 'string' && REASONS.has(message.reason);
}

/** Tells the other same-origin pages to re-read their session. */
export function announceOdSessionChange(reason: OdSessionChangeReason): void {
  const target = openChannel();
  if (!target) return;
  const message: OdSessionChangedMessage = { type: OD_SESSION_CHANGED_TYPE, source: 'studio', reason };
  try {
    target.postMessage(message);
  } catch {
    // fail-open: a closed channel only skips the notice.
  }
  if (reason === 'logout') safeLocalStorage()?.removeItem(LAST_ACCOUNT_KEY);
}

/**
 * Records the verified signed-in account of this page and announces a change of account in this browser: the first
 * account after a sign-out (or on a fresh browser) as a sign-in, a different account than the last one as a switch.
 */
export function noteOdSessionAccount(userId: string | undefined): void {
  const storage = readPublicBase() && userId ? safeLocalStorage() : null;
  if (!storage || !userId) return;
  let previous: string | null = null;
  try {
    previous = storage.getItem(LAST_ACCOUNT_KEY);
    if (previous === userId) return;
    storage.setItem(LAST_ACCOUNT_KEY, userId);
  } catch {
    // fail-open: without storage only the notice is skipped.
    return;
  }
  announceOdSessionChange(previous ? 'switch' : 'login');
}

/** Calls `onChange` for every session notice from another same-origin page; returns the unsubscribe function. */
export function subscribeOdSessionChanges(onChange: (message: OdSessionChangedMessage) => void): () => void {
  const target = openChannel();
  if (!target?.addEventListener) return () => {};
  const listener = (event: MessageEvent) => {
    if (!isOdSessionChangedMessage(event.data)) return;
    // A sign-out elsewhere ends this browser's account record too, so the next account is announced as a sign-in.
    if (event.data.reason === 'logout') safeLocalStorage()?.removeItem(LAST_ACCOUNT_KEY);
    onChange(event.data);
  };
  target.addEventListener('message', listener);
  return () => target.removeEventListener('message', listener);
}

function readAmrSignoutConfig(doc?: MetaDocument): { origin: string; logout?: string } | null {
  const documentRef = doc ?? globalThis.document as MetaDocument | undefined;
  const base = readPublicBase(documentRef);
  if (!documentRef) return null;
  const meta = documentRef.querySelector('meta[data-amr-signout-enabled="1"]');
  if (!meta) return null;
  const raw = meta.getAttribute('data-amr-signout-origin')?.trim();
  if (!raw) return null;
  try {
    const origin = new URL(raw);
    if (!['https:', 'http:'].includes(origin.protocol) || origin.origin !== raw) return null;
    if (base) return { origin: origin.origin };
    if (meta.getAttribute('data-legacy-studio-origin') !== globalThis.location?.origin) return null;
    const logout = new URL(meta.getAttribute('data-merged-studio-logout') ?? '');
    if (!['https:', 'http:'].includes(logout.protocol) || !logout.pathname.endsWith('/auth/logout')) return null;
    return { origin: origin.origin, logout: logout.href };
  } catch {
    // fail-open: malformed runtime metadata must not interrupt local logout.
    return null;
  }
}

export type AmrAuthSessionMessage =
  | { readonly type: 'signed_out'; readonly confirmedAtMs: number }
  | { readonly type: 'signing_out' }
  | 'changed';

function openAmrAuthSessionChannel(): BroadcastChannel | null {
  if (amrChannel) return amrChannel;
  if (!readPublicBase() || !readAmrSignoutConfig() || typeof BroadcastChannel !== 'function') return null;
  try {
    amrChannel = new BroadcastChannel(OD_AUTH_SESSION_CHANNEL_NAME);
  } catch {
    // fail-open: a missing channel only skips the notice.
    amrChannel = null;
  }
  return amrChannel;
}

export function isAmrAuthSessionMessage(value: unknown): value is AmrAuthSessionMessage {
  if (value === 'changed') return true;
  if (!value || typeof value !== 'object') return false;
  const message = value as Record<string, unknown>;
  const keys = Object.keys(message);
  if (message.type === 'signing_out') return keys.length === 1;
  return message.type === 'signed_out'
    && keys.length === 2
    && typeof message.confirmedAtMs === 'number'
    && Number.isFinite(message.confirmedAtMs);
}

/** Calls `onChange` for confirmed AMR session notices from another same-origin page. */
export function subscribeAmrAuthSessionChanges(
  onChange: (message: Exclude<AmrAuthSessionMessage, { readonly type: 'signing_out' }>) => void,
): () => void {
  const target = openAmrAuthSessionChannel();
  if (!target?.addEventListener) return () => {};
  const listener = (event: MessageEvent) => {
    if (!isAmrAuthSessionMessage(event.data)
      || (event.data !== 'changed' && event.data.type === 'signing_out')) {
      return;
    }
    if (event.data !== 'changed' && event.data.type === 'signed_out') {
      safeLocalStorage()?.removeItem(LAST_ACCOUNT_KEY);
    }
    onChange(event.data);
  };
  target.addEventListener('message', listener);
  return () => target.removeEventListener('message', listener);
}

interface AmrSignoutNotificationState {
  isCurrent: () => boolean;
  recovered: boolean;
  notice?: 'changed' | 'signed_out';
  timedOut: boolean;
}

function broadcastAmrAuthSession(message: Exclude<AmrAuthSessionMessage, { type: 'signing_out' }>, state?: AmrSignoutNotificationState): void {
  if (state && (state.notice || !state.isCurrent())) return;
  if (state) state.notice = message === 'changed' ? message : message.type;
  const target = openAmrAuthSessionChannel();
  if (!target) return;
  try {
    target.postMessage(message);
  } catch {
    // fail-open: local Studio logout must never depend on the notification channel.
  }
}

// A pending lookup belongs to one signed-in Studio account. Never replace a
// verified binding during a summary refresh, even after another console login.
type BindingResult = AmrSessionTarget | 'studio-only' | null;
export type SignoutMode = 'recheck' | 'direct' | 'studio-only' | 'recovered';

interface SignoutBinding {
  appUserId: string;
  sessionId?: string;
  studioOnly?: boolean;
  pending?: Promise<BindingResult>;
  cancel?: () => void;
  requested?: boolean;
}
let binding: SignoutBinding | null = null;

export function mergedSignoutEnabled(): boolean {
  return Boolean(readPublicBase() && readAmrSignoutConfig());
}

function startBinding(entry: SignoutBinding, origin: string, fetcher: typeof fetch, retry: boolean): void {
  entry.requested = false;
  let timer: ReturnType<typeof setTimeout>;
  const interrupted = new Promise<null | { target: null; absent?: false }>(resolve => {
    entry.cancel = () => resolve(null);
    // Bound even a stalled response body or a fetch implementation ignoring abort.
    timer = setTimeout(() => resolve({ target: null }), AMR_RESOLVE_TIMEOUT_MS);
  });
  const unsubscribe = subscribeMergedSessionChanges(() => entry.cancel?.());
  entry.pending = Promise.race([resolveAmrSession(fetcher, origin, readPublicBase() ? 'binding' : 'recheck'), interrupted]).then(result => {
    clearTimeout(timer);
    unsubscribe();
    if (binding !== entry) return null;
    entry.pending = undefined;
    entry.cancel = undefined;
    if (result?.target?.appUserId === entry.appUserId) {
      entry.sessionId = result.target.sessionId;
      return result.target;
    }
    if (result?.absent || result?.target) {
      entry.studioOnly = true;
      return 'studio-only';
    }
    // A retry owns a separate promise. A click waiting on this one cannot
    // follow it into a login that happened after the click.
    if ((retry || entry.requested) && result && !result.target) startBinding(entry, origin, fetcher, false);
    return null;
  });
}

export function bindStudioSignoutOwner(appUserId: string | null | undefined, fetcher: typeof fetch = fetch): void {
  if (appUserId && binding?.appUserId === appUserId) return;
  binding?.cancel?.();
  binding = null;
  const config = appUserId && readAmrSignoutConfig();
  if (!appUserId || !config) return;
  binding = { appUserId };
  startBinding(binding, config.origin, fetcher, Boolean(readPublicBase()));
}

/** Snapshot Studio's verified owner before local logout clears the account store. */
export function studioSignoutOwner(appUserId?: string | null): StudioSignoutOwner | null {
  if (!appUserId) return null;
  const sessionId = binding?.appUserId === appUserId ? binding.sessionId : undefined;
  return sessionId ? { appUserId, sessionId } : { appUserId };
}

/** Only the request already running at click time may authorize this logout. */
export function pendingStudioSignoutOwner(appUserId: string): Promise<BindingResult> {
  const entry = binding;
  if (entry?.appUserId === appUserId && entry.studioOnly) return Promise.resolve('studio-only');
  if (entry?.appUserId === appUserId && entry.pending) {
    // If this attempt fails, prepare one fresh binding for the next click.
    entry.requested = true;
    return entry.pending;
  }
  const config = readAmrSignoutConfig();
  if (config && (!entry || entry.appUserId === appUserId && !entry.sessionId)) {
    binding = { appUserId };
    startBinding(binding, config.origin, fetch, false);
  }
  return Promise.resolve(null);
}

/** Ends the AMR browser session after local Studio logout, when enabled for a trusted merged-site page. */
async function signOutMergedSiteAmrSessionInternal(
  owner: StudioSignoutOwner | null,
  fetcher: typeof fetch,
  state?: AmrSignoutNotificationState,
  direct = false,
): Promise<void> {
  const config = readAmrSignoutConfig();
  if (!config || !owner?.appUserId) return;
  if (!direct) {
    const resolved = await resolveAmrSession(fetcher, config.origin);
    if (resolved.failed) {
      broadcastAmrAuthSession('changed', state);
      return;
    }
    if (!resolved.target || state?.timedOut) {
      if (state?.recovered) broadcastAmrAuthSession('changed', state);
      return;
    }
    // A post-click read may only confirm the previously verified binding.
    if (resolved.target.appUserId !== owner.appUserId || resolved.target.sessionId !== owner.sessionId) {
      broadcastAmrAuthSession('changed', state);
      return;
    }
  }
  if (!owner.sessionId?.trim()) {
    broadcastAmrAuthSession('changed', state);
    return;
  }
  const expected = { appUserId: owner.appUserId, sessionId: owner.sessionId };
  let transientFailure = false;
  for (let attempt = 0; attempt < 2 && !state?.timedOut; attempt++) {
    if (state && !state.isCurrent()) return;
    try {
      const response = await postAmrSessionAction(fetcher, config.origin, expected);
      if (state && !state.isCurrent()) return;
      if (response.status >= 200 && response.status < 300) {
        broadcastAmrAuthSession({ type: 'signed_out', confirmedAtMs: Date.now() }, state);
        return;
      }
      if (!state?.recovered && (response.status === 401 || response.status === 404)) {
        broadcastAmrAuthSession({ type: 'signed_out', confirmedAtMs: Date.now() }, state);
        return;
      }
      if (response.status === 409) {
        await resolveAmrSession(fetcher, config.origin);
        broadcastAmrAuthSession('changed', state);
        return;
      }
      transientFailure = response.status >= 500;
      if (!transientFailure && !state?.timedOut) console.warn(`[auth] AMR sign-out rejected (${response.status})`);
    } catch (error) {
      transientFailure = true;
      if (attempt === 1 && !state?.timedOut) console.warn('[auth] AMR sign-out failed after retry', error);
    }
    if (!transientFailure) break;
  }
  if (transientFailure && !state?.timedOut) console.warn('[auth] AMR sign-out unavailable after retry');
  broadcastAmrAuthSession('changed', state);
}

export async function signOutMergedSiteAmrSession(owner: StudioSignoutOwner | null, fetcher: typeof fetch = fetch): Promise<void> {
  await signOutMergedSiteAmrSessionInternal(owner, fetcher);
}

/** Wait for the AMR sign-out briefly so page navigation does not abort the browser request. */
export async function signOutMergedSiteAmrSessionBeforeNavigation(
  owner: StudioSignoutOwner | null,
  fetcher: typeof fetch = fetch,
  timeoutMs = AMR_SIGNOUT_NAVIGATION_TIMEOUT_MS,
  mode: SignoutMode = 'recheck',
  isCurrent: () => boolean = () => true,
): Promise<'logout' | 'changed'> {
  const config = readAmrSignoutConfig();
  if (!isCurrent()) return 'changed';
  if (mode === 'studio-only' || timeoutMs <= 0) {
    broadcastAmrAuthSession('changed');
    return 'changed';
  }
  if (!owner?.appUserId || !config) return 'logout';
  const state: AmrSignoutNotificationState = { timedOut: false, isCurrent, recovered: mode === 'recovered' };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>(resolve => {
    timer = setTimeout(() => {
      state.timedOut = true;
      console.warn('[auth] AMR sign-out timed out before navigation');
      broadcastAmrAuthSession('changed', state);
      resolve();
    }, timeoutMs);
  });
  try {
    await Promise.race([Promise.all([
      signOutMergedSiteAmrSessionInternal(owner, fetcher, state, mode === 'direct'),
      config.logout && postMergedStudioLogout(fetcher, config.logout, owner),
    ]), timeout]);
    // A recheck notice must not be followed by a logout on the other channel.
    return state.notice === 'changed' ? 'changed' : 'logout';
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export type MergedSessionState = 'signed_out' | 'signed_in' | 'changed';
export type MergedSessionSource = 'od-session' | 'od-auth-session';

interface MergedSessionSubscriptionOptions {
  /** Returns whether this tab's hosted-account store is already signed out. */
  isSignedOut?: () => boolean;
}

/** Calls `onChange` for merged-host transitions, deduping only paired sign-out notices. */
export function subscribeMergedSessionChanges(
  onChange: (state: MergedSessionState, source: MergedSessionSource) => void,
  options: MergedSessionSubscriptionOptions = {},
): () => void {
  const apply = (state: MergedSessionState, source: MergedSessionSource) => {
    if (state === 'signed_out' && options.isSignedOut?.()) return;
    onChange(state, source);
  };
  const unsubscribeOdSession = subscribeOdSessionChanges(message => {
    apply(message.reason === 'logout' ? 'signed_out' : message.reason === 'login' ? 'signed_in' : 'changed', 'od-session');
  });
  const unsubscribeAmrSession = subscribeAmrAuthSessionChanges(message => {
    apply(message === 'changed' ? 'changed' : 'signed_out', 'od-auth-session');
  });
  return () => {
    unsubscribeOdSession();
    unsubscribeAmrSession();
  };
}

/** Test hook: close the channel between isolated tests. */
export function resetOdSessionChannelForTest(): void {
  binding?.cancel?.();
  binding = null;
  channel?.close();
  channel = null;
  amrChannel?.close();
  amrChannel = null;
}
