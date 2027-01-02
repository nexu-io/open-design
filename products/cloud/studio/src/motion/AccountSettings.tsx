import { bindChatAccount } from './chatOwner';
import { confirmPrivateLogout, privateSessionEnabled, summaryChange, verifyPrivateSession, type Identity } from './privateSession';
import { hasOneTapGuestEvidence, isOneTapAccountCheckPending, pauseAutomaticOneTap, probeBrowserSession, publishOneTapAccount } from './oneTapAccountCheck';
import { confirmCredentialAccount } from './useOneTimeCredential';
import { type ResolutionTier } from '../../../shared/image-resolution-cap';
import { isCacheableSummary, normalizeAccountSummary, normalizeActiveWorkspace, privateAccountIdentity } from './normalizeAccountSummary';
import { takeBillingAccountRefresh } from './billingReturn';
import { deferLogoutNavigation, motionLaneEnabled } from '../utils/motionLane';
import type { CloudAccountSummary, CloudSummaryApiResponse, CloudWorkspaceSummary, CloudSummaryEpochStamp, PendingCloudSummaryEntry } from './cloudAccountTypes';
import {
  dispatchCloudSignOutAccountChanged, hasDocumentCloudAuthMeta, isCloudSignOutDispatch, isKnownCloudGuest, markInitialAccountHydrationEvent, setCloudAuthHint, subscribeStudioWindowEvent, useCloudDisklessMode, useIsKnownCloudGuest
} from '../utils/cloudRuntime';
import { finishLaneLogout, isSignInTrackingSuppressed, markOdSilentSignInResolved, pendingGameLogout, resetOdSilentSignInAfterSignIn, startOdSilentSignInIfEligible } from './odSilentSignIn';
import { suppressOneTapAfterConfirmedLogout } from './googleOneTap';
import { hadAuthenticatedSession, markAuthenticatedSession, pendingRecoveryOwner } from './authRecoveryStore';
import { cancelHostedPopup, hostedPopupPending } from '../utils/hostedPopup';
import { beginPrivateOwnerVerification, clearPrivateSwrCache, dispatchPrivateAccountChanged, isVerifyingPrivateOwner, getPrivateSwrIdentity, refreshPrivateSwrAfterSignIn, setPrivateSwrIdentity, subscribeRemoteAccountChange } from './swrCache';
import { resetMotionTrackingIdentity } from './trackingIdentity';
import { finishHostedSignoutNavigation, releaseHostedSignout, requestStudioLogout, shareHostedSignout } from './hostedSignout';
import { mergedSignoutEnabled, bindStudioSignoutOwner, noteOdSessionAccount, signOutMergedSiteAmrSessionBeforeNavigation, subscribeMergedSessionChanges, type MergedSessionSource, type MergedSessionState } from './odSessionChannel';
import { readPublicBase } from '../../../shared/public-base';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { AccountSummary } from '../../../shared/provider-directory';
import { gatewayRequest } from './gatewayClient';
import { notifyProvidersChanged } from './useProviderDirectory';
import { DEFAULT_CONSOLE_URL, setHostedSubscriptionAccount } from './accountOffer';
import { syncAccountAttributionBoundary } from './entitlementAttribution';
import { setMotionSignedIn } from './trackingContext';
export { InvalidAccountSummary } from './normalizeAccountSummary';
export { buildLoginUrl } from './accountLogin';

export type { CloudAccountSummary, CloudWorkspaceSummary } from './cloudAccountTypes';

export type { ResolutionTier };

export function parseResolutionTier(value: unknown): ResolutionTier | undefined {
  if (typeof value !== 'string') return undefined;
  const upper = value.trim().toUpperCase();
  if (upper === '1K' || upper === '2K' || upper === '4K') return upper;
  return undefined;
}

export function isInsufficientBalanceError(error: string | null | undefined): boolean {
  if (!error) return false;
  // Never show top-up CTA for rate limits, concurrency limits, timeouts, or 503/5xx outages.
  if (/\b(429|503|502|504)\b|rate[\s_-]?limit|too many requests|concurrent|service unavailable|timed?\s?out/i.test(error)) {
    return false;
  }
  return /\b402\b|insufficient[\s_-]?(balance|credit|credits|funds|quota)|balance is too low|low[\s_-]?balance|out of credits|not enough credits|余额不足|额度不足/i.test(error);
}


export function upgradePlan(account: AccountSummary | null | undefined): 'free' | 'go' | undefined {
  const plan = account?.state === 'signed-in' && !account.billingUnavailable ? account.plan?.trim().toLowerCase() : undefined;
  return plan === 'free' || plan === 'go' ? plan : undefined;
}

const DEFAULT_CLOUD_GUEST_ACCOUNT: CloudAccountSummary = Object.freeze({
  state: 'signed-out',
  consoleUrl: DEFAULT_CONSOLE_URL,
  authMode: 'oidc',
});

let hostedAccountSummary: CloudAccountSummary | null = null;
let hostedAccountChange = 0;
function advanceHostedAccount(login = false) { releaseHostedSignout(login); return ++hostedAccountChange; }
let pendingMergedSessionSignOut: { source: MergedSessionSource | null; consumed: boolean } | null = null;
type HostedAccountListener = (outcome?: 'applied' | 'failed') => void;
const hostedAccountListeners = new Set<HostedAccountListener>();
function publishHostedAccount(value: CloudAccountSummary | null, guest?: boolean, refreshed = true) {
  if (value) bindChatAccount(value);
  if (value !== null) pendingMergedSessionSignOut = null;
  if (value !== null) bindStudioSignoutOwner(value.state === 'signed-in' ? value.appUserId : null);
  if (value?.state === 'signed-in') {
    markOdSilentSignInResolved();
    if (!motionLaneEnabled()) resetOdSilentSignInAfterSignIn();
    noteOdSessionAccount(value.userId);
  }
  if (value && (guest || value.state === 'signed-in')) confirmCredentialAccount(value);
  hostedAccountSummary = value;
  publishOneTapAccount(value?.state !== 'signed-out' || guest === undefined ? 'unknown' : guest ? 'guest' : 'invalid');
  setHostedSubscriptionAccount(value);
  for (const listener of hostedAccountListeners) listener(value && refreshed ? 'applied' : undefined);
}
function subscribeHostedAccount(listener: HostedAccountListener) {
  hostedAccountListeners.add(listener);
  return () => {
    hostedAccountListeners.delete(listener);
    if (hostedAccountListeners.size === 0) {
      invalidateCloudAccountSummary();
      invalidateCloudBillingSummary();
    }
  };
}
const CLOUD_ACCOUNT_SUMMARY_FRESH_MS = 5_000;
const CLOUD_BILLING_SUMMARY_FRESH_MS = 10_000;
let pendingCloudAccountSummary: PendingCloudSummaryEntry | null = null;
let pendingCloudBillingSummary: PendingCloudSummaryEntry | null = null;
let recentCloudAccountSummary: { value: CloudSummaryApiResponse; at: number } | null = null;
let recentCloudBillingSummary: { value: CloudSummaryApiResponse; at: number } | null = null;
// An identity change discovered by a successful summary read is announced to
// other account-scoped consumers, but the shared account store is already fresh.
const verifiedSummaryEvents = new WeakSet<Event>();
// Deduplicate cache invalidation per external `motion:account-changed` event so
// multiple mounted `useAccountSummary()` subscribers coalesce onto one refetch.
const invalidatedAccountEvents = new WeakSet<Event>();
// Deduplicate post-silent-sign-in invalidation per `startOdSilentSignInIfEligible()`
// promise so multiple cold-mounted hooks coalesce onto one fresh summary fetch.
const invalidatedSilentSignInPromises = new WeakSet<Promise<boolean>>();
let cloudAccountEpoch = 0;
let cloudBillingEpoch = 0;
function invalidateCloudAccountSummary(): void {
  pendingCloudAccountSummary = null;
  recentCloudAccountSummary = null;
  cloudAccountEpoch++;
}
function invalidateCloudBillingSummary(): void {
  pendingCloudBillingSummary = null;
  recentCloudBillingSummary = null;
  cloudBillingEpoch++;
}
function recordFreshCloudSummary(raw: CloudSummaryApiResponse, billing: boolean): void {
  if (!isCacheableSummary(raw)) return;
  const at = Date.now();
  recentCloudAccountSummary = { value: raw, at };
  if (billing) {
    recentCloudBillingSummary = { value: raw, at };
  }
}
function readFreshCloudSummary(billing: boolean): { value: CloudSummaryApiResponse; isBilling: boolean } | null {
  const now = Date.now();
  const billingFresh = recentCloudBillingSummary && now - recentCloudBillingSummary.at < CLOUD_BILLING_SUMMARY_FRESH_MS
    ? recentCloudBillingSummary
    : null;
  if (billing) {
    return billingFresh ? { value: billingFresh.value, isBilling: true } : null;
  }
  const accountFresh = recentCloudAccountSummary && now - recentCloudAccountSummary.at < CLOUD_ACCOUNT_SUMMARY_FRESH_MS
    ? recentCloudAccountSummary
    : null;
  if (billingFresh && (!accountFresh || billingFresh.at >= accountFresh.at)) {
    return { value: billingFresh.value, isBilling: true };
  }
  if (accountFresh) {
    return { value: accountFresh.value, isBilling: false };
  }
  return null;
}
export function resetAccountSummaryCacheForTest() {
  confirmCredentialAccount(DEFAULT_CLOUD_GUEST_ACCOUNT);
  bindChatAccount(null);
  invalidateCloudAccountSummary();
  invalidateCloudBillingSummary();
  pendingMergedSessionSignOut = null;
  setCloudAuthHint(null);
  publishHostedAccount(null);
  publishOneTapAccount('document');
}
let pendingAccountSummary: Promise<AccountSummary> | null = null;

function fetchCloudAccountSummary(
  options?: { billing?: boolean; coalesce?: boolean },
  stamp?: CloudSummaryEpochStamp,
): Promise<CloudSummaryApiResponse> {
  const applyStamp = (accountEpoch: number, billingEpoch: number, isBilling: boolean) => {
    if (!stamp) return;
    stamp.accountEpoch = accountEpoch;
    stamp.billingEpoch = billingEpoch;
    stamp.isBilling = isBilling;
  };
  if (options?.billing) {
    if (!options.coalesce) invalidateCloudBillingSummary();
    const fresh = options.coalesce && readFreshCloudSummary(true);
    if (fresh) {
      applyStamp(cloudAccountEpoch, cloudBillingEpoch, true);
      return Promise.resolve(fresh.value);
    }
    // Background chrome refreshes (mount, focus, visibilitychange, lazy routes) can overlap
    // or fire back-to-back. Coalesce in-flight and short-window settled reads; explicit reads bypass.
    if (!pendingCloudBillingSummary) {
      invalidateCloudAccountSummary();
      const change = hostedAccountChange;
      const accountEpoch = cloudAccountEpoch;
      const billingEpoch = cloudBillingEpoch;
      let entry!: PendingCloudSummaryEntry;
      const promise = gatewayRequest<CloudSummaryApiResponse>('account/summary?refresh=true')
        .then(raw => {
          if (change === hostedAccountChange && billingEpoch === cloudBillingEpoch && isCacheableSummary(raw)) {
            const at = Date.now();
            recentCloudBillingSummary = { value: raw, at };
            if (accountEpoch === cloudAccountEpoch) recentCloudAccountSummary = { value: raw, at };
          }
          return raw;
        })
        .finally(() => {
          if (pendingCloudBillingSummary === entry) pendingCloudBillingSummary = null;
        });
      entry = { promise, accountEpoch, billingEpoch };
      pendingCloudBillingSummary = entry;
    }
    applyStamp(pendingCloudBillingSummary.accountEpoch, pendingCloudBillingSummary.billingEpoch, true);
    return pendingCloudBillingSummary.promise;
  }
  if (!options?.coalesce) {
    invalidateCloudAccountSummary();
    invalidateCloudBillingSummary();
    const change = hostedAccountChange;
    const accountEpoch = cloudAccountEpoch;
    const billingEpoch = cloudBillingEpoch;
    let entry!: PendingCloudSummaryEntry;
    const promise = gatewayRequest<CloudSummaryApiResponse>('account/summary')
      .then(raw => {
        if (change === hostedAccountChange && accountEpoch === cloudAccountEpoch && isCacheableSummary(raw)) {
          recentCloudAccountSummary = { value: raw, at: Date.now() };
        }
        return raw;
      })
      .finally(() => {
        if (pendingCloudAccountSummary === entry) pendingCloudAccountSummary = null;
      });
    entry = { promise, accountEpoch, billingEpoch };
    pendingCloudAccountSummary = entry;
    applyStamp(accountEpoch, billingEpoch, false);
    return promise;
  }
  const fresh = readFreshCloudSummary(false);
  if (fresh) {
    applyStamp(cloudAccountEpoch, cloudBillingEpoch, fresh.isBilling);
    return Promise.resolve(fresh.value);
  }
  // A fresh billing read also contains the account identity and workspace.
  // Never issue a second read merely because another automatic consumer needs it.
  if (pendingCloudBillingSummary) {
    applyStamp(pendingCloudBillingSummary.accountEpoch, pendingCloudBillingSummary.billingEpoch, true);
    return pendingCloudBillingSummary.promise;
  }
  if (!pendingCloudAccountSummary) {
    const change = hostedAccountChange;
    const accountEpoch = cloudAccountEpoch;
    const billingEpoch = cloudBillingEpoch;
    let entry!: PendingCloudSummaryEntry;
    const promise = gatewayRequest<CloudSummaryApiResponse>('account/summary')
      .then(raw => {
        if (change === hostedAccountChange && accountEpoch === cloudAccountEpoch && isCacheableSummary(raw)) {
          recentCloudAccountSummary = { value: raw, at: Date.now() };
        }
        return raw;
      })
      .finally(() => {
        if (pendingCloudAccountSummary === entry) pendingCloudAccountSummary = null;
      });
    entry = { promise, accountEpoch, billingEpoch };
    pendingCloudAccountSummary = entry;
  }
  applyStamp(pendingCloudAccountSummary.accountEpoch, pendingCloudAccountSummary.billingEpoch, false);
  return pendingCloudAccountSummary.promise;
}

async function readHostedAccountSummaryWithRaw(
  billing: boolean,
  coalesce: boolean,
  knownGuest = false,
  stamp?: CloudSummaryEpochStamp,
  pending = pendingGameLogout(),
): Promise<{ account: CloudAccountSummary; raw: CloudSummaryApiResponse | null; isBilling: boolean; silentSignedIn: boolean; confirmedGuest?: boolean }> {
  const checkingLogout = pendingMergedSessionSignOut, change = hostedAccountChange;
  let signedOut = DEFAULT_CLOUD_GUEST_ACCOUNT;
  let confirmedGuest = knownGuest && hasOneTapGuestEvidence();
  if (!knownGuest) {
    try {
      const fromBilling = billing || (coalesce && Boolean(pendingCloudBillingSummary || readFreshCloudSummary(true)));
      const raw = await fetchCloudAccountSummary({ billing, coalesce }, stamp);
      const account = normalizeAccountSummary(raw);
      if (account.state !== 'signed-out' || account.authMode === 'dev') {
        return { account, raw, isBilling: fromBilling, silentSignedIn: false };
      }
      if (change !== hostedAccountChange) return { account, raw: null, isBilling: false, silentSignedIn: false };
      if (pending && raw.authenticated === false) finishLaneLogout(pending.raw);
      // Clear cached settled summaries without bumping epochs so the caller's own
      // `superseded()` check does not discard this `signed-out` result.
      recentCloudAccountSummary = null;
      recentCloudBillingSummary = null;
      signedOut = account;
      confirmedGuest = raw.authenticated === false || (!!checkingLogout && raw.authenticated == null && raw.state === 'signed-out');
    } catch (error) {
      if (!(error instanceof Error && 'status' in error && error.status === 401)) throw error;
      if (change !== hostedAccountChange || privateSessionEnabled()) throw error;
      confirmedGuest = true;
      if (pending) finishLaneLogout(pending.raw);
      recentCloudAccountSummary = null;
      recentCloudBillingSummary = null;
    }
  }
  const silentAttempt = !checkingLogout && startOdSilentSignInIfEligible();
  if (silentAttempt && stamp) stamp.resumeOneTap = pauseAutomaticOneTap();
  if (silentAttempt && await silentAttempt) {
    if (!invalidatedSilentSignInPromises.has(silentAttempt)) {
      invalidatedSilentSignInPromises.add(silentAttempt);
      invalidateCloudAccountSummary();
      invalidateCloudBillingSummary();
    }
    if (change === hostedAccountChange) publishOneTapAccount();
    const raw = await fetchCloudAccountSummary({ coalesce: true }, stamp);
    const account = normalizeAccountSummary(raw);
    if (account.state === 'signed-out' && raw.authenticated !== false) throw new Error('Unconfirmed guest after silent sign-in');
    return { account, raw, isBilling: false, silentSignedIn: true, confirmedGuest: raw.authenticated === false };
  }
  return { account: signedOut, raw: null, isBilling: false, silentSignedIn: false, confirmedGuest };
}

export async function readHostedAccountSummary(billing: boolean, coalesce: boolean, knownGuest = false): Promise<CloudAccountSummary> {
  return (await readHostedAccountSummaryWithRaw(billing, coalesce, knownGuest)).account;
}

/** Coalesces simultaneous cold-start `settings/account` reads without caching settled responses. */
export function fetchAccountSummary(options?: { billing?: boolean; coalesce?: boolean }): Promise<AccountSummary> {
  if (options?.billing) {
    pendingAccountSummary = null;
    return gatewayRequest<AccountSummary>('settings/account?refresh=true');
  }
  if (!options?.coalesce) {
    pendingAccountSummary = null;
    return gatewayRequest<AccountSummary>('settings/account');
  }
  if (!pendingAccountSummary) {
    const request = gatewayRequest<AccountSummary>('settings/account').finally(() => {
      if (pendingAccountSummary === request) pendingAccountSummary = null;
    });
    pendingAccountSummary = request;
  }
  return pendingAccountSummary;
}

export function getHostedAccountState(): CloudAccountSummary['state'] | null {
  return hostedAccountSummary?.state ?? (isKnownCloudGuest() ? 'signed-out' : null);
}

function confirmHostedLogout() {
  suppressOneTapAfterConfirmedLogout();
  markAuthenticatedSession(false);
  markHostedAccountSignedOut(true);
  resetMotionTrackingIdentity();
}

export function markHostedAccountSignedOut(confirmed = false): void {
  confirmCredentialAccount(DEFAULT_CLOUD_GUEST_ACCOUNT);
  clearHostedAccount(confirmed);
}
function clearHostedAccount(confirmed = false) {
  advanceHostedAccount();
  syncAccountAttributionBoundary(DEFAULT_CLOUD_GUEST_ACCOUNT);
  invalidateCloudAccountSummary();
  invalidateCloudBillingSummary();
  if (hasDocumentCloudAuthMeta()) setCloudAuthHint('guest');
  setMotionSignedIn(false);
  setPrivateSwrIdentity(null, confirmed);
  publishHostedAccount(DEFAULT_CLOUD_GUEST_ACCOUNT);
}

/**
 * Synchronizes the client-side hosted account summary immediately after a workspace switch
 * so billing handoff links (e.g. Manage subscription) never read a stale previous workspace
 * while the fresh summary request is in flight.
 */
export function syncHostedActiveWorkspace(workspace: CloudWorkspaceSummary): void {
  hostedAccountChange++;
  invalidateCloudAccountSummary();
  invalidateCloudBillingSummary();
  if (!hostedAccountSummary || hostedAccountSummary.state !== 'signed-in') return;
  const activeWorkspace = normalizeActiveWorkspace(workspace);
  const nextWorkspaces = hostedAccountSummary.workspaces?.some(ws => ws.id === activeWorkspace.id)
    ? hostedAccountSummary.workspaces.map(ws => (ws.id === activeWorkspace.id ? activeWorkspace : ws))
    : hostedAccountSummary.workspaces;
  const workspaceChanged = hostedAccountSummary.activeWorkspace?.id !== activeWorkspace.id;
  const updated: CloudAccountSummary = {
    ...hostedAccountSummary,
    activeWorkspace,
    ...(nextWorkspaces ? { workspaces: nextWorkspaces } : {}),
    ...(workspaceChanged
      ? {
          plan: undefined,
          balance: undefined,
          billingInterval: undefined,
          walletBalanceUsd: undefined,
          hasBalance: undefined,
          hasWalletBalance: undefined,
          mediaEntitlement: undefined,
          billingUnavailable: undefined,
          billingError: undefined,
          signupGrant: undefined,
          signupGrantUsage: undefined,
        }
      : {}),
  };
  if (workspaceChanged) verifyPrivateSession(true, false);
  const identity = privateAccountIdentity(updated, getPrivateSwrIdentity());
  if (identity) setPrivateSwrIdentity(identity);
  // The workspace is current but its billing summary is still in flight.
  publishHostedAccount(updated, undefined, false);
}

/** Rejects summary reads from the previous account generation and makes the mounted hooks read the session again. */
function rereadHostedAccount(login = false): void {
  advanceHostedAccount(login);
  invalidateCloudAccountSummary();
  invalidateCloudBillingSummary();
  publishHostedAccount(null);
}
export function acceptVerifiedSession(account: Identity | null, changed: boolean) {
  if (!account) {
    const cleared = changed && !getPrivateSwrIdentity();
    const returnHome = cleared && !readPublicBase() && getHostedAccountState() === 'signed-in';
    if (cleared) clearPrivateSwrCache();
    if (changed || hadAuthenticatedSession()) {
      markAuthenticatedSession(false);
      setCloudAuthHint('guest');
      markHostedAccountSignedOut();
      resetMotionTrackingIdentity();
    } else if (getHostedAccountState() !== 'signed-out') markHostedAccountSignedOut();
    if (returnHome) finishHostedSignoutNavigation();
    return;
  }
  const workspaceId = account.activeWorkspaceId ?? account.activeWorkspace?.id, guestLogin = getHostedAccountState() === 'signed-out' && !getPrivateSwrIdentity();
  changed ||= Boolean(hostedAccountSummary?.activeWorkspace?.id && hostedAccountSummary.activeWorkspace.id !== workspaceId);
  setPrivateSwrIdentity({ userId: account.user?.id, workspaceId });
  if (!changed && hostedAccountSummary?.state === 'signed-in') return hostedAccountChange;
  const value = normalizeAccountSummary({ ...account, activeWorkspace: account.activeWorkspace ?? account.workspaces?.find(w => w.id === workspaceId) });
  const change = changed ? advanceHostedAccount() : hostedAccountChange;
  if (changed) { invalidateCloudAccountSummary(); invalidateCloudBillingSummary(); }
  setCloudAuthHint('authenticated');
  markAuthenticatedSession(true);
  setMotionSignedIn(true);
  publishHostedAccount(value);
  if (changed && !(guestLogin && hostedPopupPending())) dispatchPrivateAccountChanged(false, true);
  return change;
}
function checkMergedSession(state: MergedSessionState, source: MergedSessionSource) {
  const leaving = state === 'signed_out' || state === 'changed' && source === 'od-session';
  if (hostedPopupPending() && state !== 'signed_out' && getHostedAccountState() !== 'signed-in') return;
  if (privateSessionEnabled()) {
    beginPrivateOwnerVerification();
    verifyPrivateSession(true, leaving);
    const change = advanceHostedAccount(state === 'signed_in');
    void fetchCloudAccountSummary().catch(() => {
      if (change === hostedAccountChange && !hostedAccountSummary) publishOneTapAccount('invalid');
    });
    return;
  }
  const pending = pendingMergedSessionSignOut;
  if (state === 'signed_out' && pending?.source && pending.source !== source && !pending.consumed) {
    pending.consumed = true;
    return;
  }
  const rechecking = state === 'changed' && (pending || hostedAccountSummary?.state === 'signed-in' || hadAuthenticatedSession());
  pendingMergedSessionSignOut = state === 'signed_out' || rechecking
    ? { source: state === 'signed_out' ? source : null, consumed: false } : null;
  beginPrivateOwnerVerification();
  rereadHostedAccount(state === 'signed_in');
  dispatchPrivateAccountChanged(false, true);
}
subscribeMergedSessionChanges(checkMergedSession, {
  isSignedOut: () => !hostedPopupPending() && getHostedAccountState() === 'signed-out' && !hadAuthenticatedSession() && !(privateSessionEnabled() && isOneTapAccountCheckPending()),
});
subscribeRemoteAccountChange(change => {
  if (privateSessionEnabled()) {
    const leaving = change === 'signed-out' || change === 'scope-changed';
    if (leaving) advanceHostedAccount();
    return verifyPrivateSession(true, change === 'scope-changed' ? 'scope' : leaving);
  }
  if (change === 'signed-out') {
    confirmHostedLogout();
    queueMicrotask(() => { if (getPrivateSwrIdentity() === null) finishHostedSignoutNavigation(); });
  } else if (change === 'scope-cleared') {
    // A scope transition alone cannot confirm logout.
    clearHostedAccount();
  } else {
    // Reject summary reads from the previous generation.
    rereadHostedAccount();
  }
});

type SignoutOptions = { skipProviderRefresh?: boolean; account?: CloudAccountSummary | null };
export function signOutHostedAccount(options?: SignoutOptions) {
  cancelHostedPopup();
  return shareHostedSignout(() => performHostedSignout(options));
}
async function performHostedSignout(options?: SignoutOptions): Promise<CloudAccountSummary> {
  const account = options?.account ?? hostedAccountSummary, merged = mergedSignoutEnabled();
  let change = hostedAccountChange;
  const current = () => !merged || change === hostedAccountChange;
  const { owner, pending, outcome, remaining, mode } = await requestStudioLogout(account, hostedAccountSummary?.appUserId, current);
  if (!current() || outcome === 'superseded') return hostedAccountSummary ?? account ?? DEFAULT_CLOUD_GUEST_ACCOUNT;
  if (outcome === 'conflict') {
    finishLaneLogout(pending);
    rereadHostedAccount();
    dispatchPrivateAccountChanged(false, true);
    return readHostedAccountSummary(false, true);
  }
  const notice = await deferLogoutNavigation(async () => {
    finishLaneLogout(pending);
    confirmPrivateLogout();
    confirmHostedLogout();
    change = hostedAccountChange;
    if (!options?.skipProviderRefresh) notifyProvidersChanged();
    dispatchCloudSignOutAccountChanged();
    return signOutMergedSiteAmrSessionBeforeNavigation(owner, fetch, remaining(), mode, current).catch(error => console.warn('[auth] Merged-site AMR sign-out failed', error));
  });
  if (current()) finishHostedSignoutNavigation(notice);
  return hostedAccountSummary ?? DEFAULT_CLOUD_GUEST_ACCOUNT;
}

function verifiedSignIn(raw: CloudSummaryApiResponse | null, value: CloudAccountSummary) {
  return summaryChange(raw) === hostedAccountChange && value.state === 'signed-in'
    && hostedAccountSummary?.state === 'signed-in' && value.userId && value.userId === hostedAccountSummary.userId
    && value.activeWorkspace?.id && value.activeWorkspace.id === hostedAccountSummary.activeWorkspace?.id
    ? hostedAccountSummary : undefined;
}

/** Refresh account state after popup sign-in, preserving caches on transient failure. */
export async function syncHostedAccountAfterSignIn(accept?: (account: CloudAccountSummary) => boolean): Promise<CloudAccountSummary | null> {
  const change = advanceHostedAccount(true), pending = pendingGameLogout();
  invalidateCloudBillingSummary();
  const resumeOneTap = pauseAutomaticOneTap();
  publishOneTapAccount();
  try {
    const read = () => gatewayRequest<CloudSummaryApiResponse>('account/summary?refresh=true', 'GET', undefined, { suppressAuthRecovery: true, ...(accept && { rejectRedirects: true }) });
    let raw = await read(), value = normalizeAccountSummary(raw);
    const previous = getPrivateSwrIdentity() ?? pendingRecoveryOwner();
    if (previous && value.state === 'signed-in' && !privateAccountIdentity(value, previous)) {
      await new Promise(resolve => setTimeout(resolve, 500));
      if (change !== hostedAccountChange) return null;
      raw = await read();
      value = normalizeAccountSummary(raw);
    }
    const identity = privateAccountIdentity(value, previous);
    if ((change !== hostedAccountChange && !verifiedSignIn(raw, value)) || !identity || (accept && !accept(value))) return null;
    refreshPrivateSwrAfterSignIn(identity);
    invalidateCloudAccountSummary();
    invalidateCloudBillingSummary();
    recordFreshCloudSummary(raw, true);
    setCloudAuthHint('authenticated');
    setMotionSignedIn(true);
    markAuthenticatedSession(true);
    setPrivateSwrIdentity(identity);
    if (motionLaneEnabled()) resetOdSilentSignInAfterSignIn(pending, value.userId);
    publishHostedAccount(value);
    notifyProvidersChanged();
    return value;
  } catch {
    return null;
  } finally {
    resumeOneTap();
  }
}

/** Probe the guest-safe session endpoint first so canceling a popup avoids an unnecessary 401. */
export async function probeHostedAccountAfterSignIn(): Promise<CloudAccountSummary | null> {
  const change = hostedAccountChange;
  const pending = pendingGameLogout();
  try {
    const state = await probeBrowserSession(isSignInTrackingSuppressed());
    if (change !== hostedAccountChange) return null;
    if (state === 'guest' || (pending && state === 'unauthorized')) {
      if (pending) finishLaneLogout(pending.raw);
      return null;
    }
  } catch {
    if (change !== hostedAccountChange) return null;
    // Fall back to direct summary sync when the lightweight probe cannot be reached.
  }
  return syncHostedAccountAfterSignIn();
}

export function useAccountSummary(options?: {
  eager?: boolean;
  enabled?: boolean;
  /** Includes a newer read that superseded this hook's own request. */
  onRefreshSettled?: (summary: AccountSummary | null) => void;
}) {
  const onRefreshSettled = options?.onRefreshSettled;
  const cloud = useCloudDisklessMode();
  const cloudGuest = useIsKnownCloudGuest();
  const enabled = options?.enabled ?? true;
  const eager = options?.eager ?? true;
  const [localAccount, setLocalAccount] = useState<CloudAccountSummary | null>(null), [error, setError] = useState(false);
  const hostedAccount = useSyncExternalStore(
    useCallback((notify: () => void) => subscribeHostedAccount(outcome => {
      if (cloud && outcome === 'failed') {
        if (!hostedAccountSummary) setError(true);
        onRefreshSettled?.(null);
      } else if (cloud && hostedAccountSummary) {
        setError(false);
        if (outcome === 'applied') onRefreshSettled?.(hostedAccountSummary);
      }
      notify();
    }), [cloud, onRefreshSettled]),
    () => hostedAccountSummary ?? (cloud && cloudGuest ? DEFAULT_CLOUD_GUEST_ACCOUNT : null),
    () => null);
  const account = cloud ? hostedAccount : localAccount;
  const updateLocalAccount = useCallback((value: AccountSummary) => {
    confirmCredentialAccount(value);
    setLocalAccount(value);
  }, []);
  const updateAccount = cloud ? publishHostedAccount : updateLocalAccount;
  const request = useRef(0);
  const setAccount = useCallback((value: AccountSummary, guest?: boolean) => { request.current++; syncAccountAttributionBoundary(value); setMotionSignedIn(value.state === 'signed-in'); updateAccount(value, guest); setError(false); }, [updateAccount]);
  const refresh = useCallback(async function refresh(billing = false, coalesce = false, knownGuest = false, retry = true) {
    const current = ++request.current;
    const checkingLogout = pendingMergedSessionSignOut;
    const pending = cloud ? pendingGameLogout() : null;
    const change = hostedAccountChange;
    const stamp: CloudSummaryEpochStamp = {
      accountEpoch: cloudAccountEpoch,
      billingEpoch: cloudBillingEpoch,
      isBilling: cloud && (billing || (coalesce && Boolean(pendingCloudBillingSummary))),
    };
    const superseded = () => current !== request.current || (cloud && (
      hostedPopupPending() || change !== hostedAccountChange
      || stamp.accountEpoch !== cloudAccountEpoch
      || (stamp.isBilling && stamp.billingEpoch !== cloudBillingEpoch)
    ));
    try {
      const result = cloud ? await readHostedAccountSummaryWithRaw(billing, coalesce, knownGuest, stamp, pending) : null;
      const value: CloudAccountSummary = result?.account ?? await fetchAccountSummary({ billing, coalesce });
      if (superseded()) return result && change !== hostedAccountChange ? verifiedSignIn(result.raw, value) : undefined;
      const previous = cloud ? getPrivateSwrIdentity() ?? pendingRecoveryOwner() : null;
      const identity = privateAccountIdentity(value, previous);
      if (result && !result.confirmedGuest && !identity && (isVerifyingPrivateOwner() || (previous && value.state === 'signed-in'))) {
        // A signed-in profile can invalidate a secret even when it cannot unlock drafts.
        if (value.state === 'signed-in') confirmCredentialAccount(value);
        // Drop the incomplete result without superseding other consumers that need to show Retry.
        recentCloudAccountSummary = recentCloudBillingSummary = null;
        if (retry && !isVerifyingPrivateOwner()) setTimeout(() => { if (!superseded()) void refresh(false, true, false, false); }, 2000);
        setError(true);
        onRefreshSettled?.(null);
        return;
      }
      if (result && checkingLogout && value.state === 'signed-out') {
        if (!result.confirmedGuest) { setError(true); onRefreshSettled?.(null); return; }
        confirmHostedLogout();
        setError(false);
        return value;
      }
      syncAccountAttributionBoundary(value);
      setMotionSignedIn(value.state === 'signed-in');
      const previousHostedState = hostedAccountSummary?.state ?? null;
      if (cloud) {
        if (value.state === 'signed-in') {
          setCloudAuthHint('authenticated');
          markAuthenticatedSession(true);
        } else {
          invalidateCloudAccountSummary();
          invalidateCloudBillingSummary();
          if (hasDocumentCloudAuthMeta()) setCloudAuthHint('guest');
        }
      }
      const identityChanged = cloud && setPrivateSwrIdentity(identity);
      updateAccount(value, result?.confirmedGuest);
      if (!cloud) onRefreshSettled?.(value);
      setError(false);
      if (identityChanged) {
        if (motionLaneEnabled() && value.state === 'signed-in' && result?.raw?.authenticated === true) {
          resetOdSilentSignInAfterSignIn(pending, value.userId);
        }
        advanceHostedAccount();
        invalidateCloudAccountSummary();
        invalidateCloudBillingSummary();
        if (result?.raw && value.state === 'signed-in') {
          recordFreshCloudSummary(result.raw, result.isBilling);
        }
        const event = new Event('motion:account-changed');
        verifiedSummaryEvents.add(event);
        if (!result?.silentSignedIn && previousHostedState === null && !previous && !knownGuest && value.state === 'signed-in') {
          markInitialAccountHydrationEvent(event);
        }
        window.dispatchEvent(event);
      }
      return value;
    } catch (error) {
      if (superseded()) return;
      if (cloud && !privateSessionEnabled() && error instanceof Error && 'status' in error && error.status === 401) {
        invalidateCloudAccountSummary();
        invalidateCloudBillingSummary();
        if (hasDocumentCloudAuthMeta()) setCloudAuthHint('guest');
        setPrivateSwrIdentity(null);
        setAccount(DEFAULT_CLOUD_GUEST_ACCOUNT, true);
        return DEFAULT_CLOUD_GUEST_ACCOUNT;
      }
      if (cloud) publishOneTapAccount('invalid');
      // A billing read can replace another subscriber's in-flight request.
      if (cloud && stamp.isBilling) {
        for (const listener of hostedAccountListeners) listener('failed');
      } else {
        onRefreshSettled?.(null);
      }
      setError(true);
    } finally {
      stamp.resumeOneTap?.();
      if (cloud && checkingLogout === pendingMergedSessionSignOut && !superseded()) pendingMergedSessionSignOut = null;
    }
  }, [cloud, setAccount, updateAccount, onRefreshSettled]);
  useEffect(() => {
    if (!enabled) return;
    if (eager) {
      const returning = cloud && takeBillingAccountRefresh();
      // A successful silent sign-in can have a summary in flight while the shell still says guest.
      void refresh(returning, true, !returning && cloud && isKnownCloudGuest() && !pendingCloudAccountSummary && !pendingCloudBillingSummary && !readFreshCloudSummary(false));
    }
    const update = (event: Event) => {
      if (cloud && isCloudSignOutDispatch()) return;
      if (cloud && verifiedSummaryEvents.has(event)) {
        request.current++;
        setError(false);
        return;
      }
      // Identity/workspace and checkout events must never reuse an older
      // background summary or billing read, even when the new account is signed in.
      // Invalidate once per event instance so all mounted hooks coalesce onto one refetch.
      if (cloud && !invalidatedAccountEvents.has(event)) {
        invalidatedAccountEvents.add(event);
        invalidateCloudAccountSummary();
        invalidateCloudBillingSummary();
        if (isKnownCloudGuest()) {
          setCloudAuthHint('unknown');
        }
      }
      const resumeOneTap = cloud && hostedAccountSummary?.state === 'signed-out' ? pauseAutomaticOneTap() : undefined;
      void refresh(false, true).finally(resumeOneTap);
    };
    const resync = () => {
      if (cloud && isCloudSignOutDispatch()) return;
      if (cloud) {
        invalidateCloudAccountSummary();
        invalidateCloudBillingSummary();
      }
      void refresh(false, true);
    };
    const unsubChanged = subscribeStudioWindowEvent('motion:account-changed', update);
    const unsubResync = subscribeStudioWindowEvent('motion:account-resync', resync);
    return () => { request.current++; unsubChanged(); unsubResync(); };
  }, [enabled, eager, cloud, refresh]);
  useEffect(() => {
    if (!enabled || account?.state !== 'authorizing') return;
    let reading = false;
    const readStatus = async () => {
      if (reading) return;
      reading = true;
      try { await refresh(); } finally { reading = false; }
    };
    const onReturn = () => {
      if (document.visibilityState === 'visible') void readStatus();
    };
    const timer = setInterval(readStatus, 1500);
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [enabled, account?.state, refresh]);
  return { account, error, refresh, setAccount };
}

export function hasPendingCloudBillingSummary() {
  return Boolean(pendingCloudBillingSummary);
}
