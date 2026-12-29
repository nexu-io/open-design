import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { LocalAgent } from '../../../shared/local-agents';
import { currentGameUrl, replaceGameUrl } from '../gameHostBoundary/chrome';
import { readHostedAccountSummary } from '../motion/AccountSettings';
import { getPrivateAccountLeaveEpoch } from '../motion/swrCache';
import { holdSuperAgentHandoff } from '../motion/superAgentHandoff';
import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { safeSessionStorage } from '../utils/safeStorage';
import type { AgentSelection } from './ConversationStream';
import type { SuperAgentCreationModeId } from './ModeResourceShowcase';
import {
  buildLandingHomeHandoffPayload,
  claimLandingHomeHandoff,
  clearLandingHomeHandoffPointer,
  conflictsWithLandingOwner,
  isHandoffExpired,
  isKnownLandingMediaModel,
  deleteLandingHomeHandoff,
  landingOwnerAccess,
  getOrCreateLandingTabId,
  isGuestHandoffAuthorizedInCurrentTab,
  peekLandingHomeHandoffId,
  readLandingHomeHandoff,
  sameHostedAccountIdentity,
  type HostedAccountIdentity,
} from './landingHomeHandoff';
import { readSuperAgentPromptLink, withoutSuperAgentPromptLink } from './superAgentPromptLink';
import { landingTerminal } from './landingTerminal';
import { landingCommit, type LandingEntry } from './optimisticHandoff';
import { pageOwnerChanged, reattachFiles, transferFailed, useLandingDraft } from './useLandingDraft';
import { startGuestRead } from './landingGuestRetry';

// Object spread keeps this guard through queueing. JSON serialization never carries it.
const submissionCheck = Symbol('landing owner check');
const retryDelay = 1000;
const readWindow = 2 * retryDelay;
type LandingRetry = { id: string; epoch: number; deadline: number; timer?: number; notified?: boolean };
type ReadLimit = { id: string; timer: number; deadline: number; finish: (epoch: number) => void };
const accountUnverified = 'We could not verify your account. Return to the homepage in this tab and resubmit. Add any attachments again.';
type GuardedPayload = LandingEntry & {
  [submissionCheck]?: ((prefill?: boolean) => Promise<boolean>) & { sending: ReturnType<typeof landingTerminal>['sending']; model: () => string | undefined };
};
export function landingSubmissionGuard(payload: GuardedPayload) {
  return payload[submissionCheck];
}

interface LandingHomeHandoffOptions {
  active: boolean;
  agents: readonly LocalAgent[];
  agentsLoaded: boolean;
  chatId: string | null;
  cloudGuest: boolean;
  cloudAccountEpoch: number;
  selection: AgentSelection;
  routedChatIdRef: { current: string | null };
  setSelection: Dispatch<SetStateAction<AgentSelection>>;
  markModelPicked: () => void;
  onExpired?: () => void;
  resetLandingEditor?: () => void;
  onNotice?: (message: string) => void;
  onChatIdChange: (id: string | null, replace?: boolean, mode?: SuperAgentCreationModeId | null) => void;
  applyPendingHandoff: () => void;
}

interface PendingModelDispatch {
  handoffId: string;
  targetModel?: string;
  initialSelection: AgentSelection;
  hasAttachments?: boolean;
  temporary: boolean;
  createdAt?: number;
  epoch: number;
  owner: HostedAccountIdentity | null;
  payload: GuardedPayload;
  urlHref: string;
}

// Record entry before any account or model lookup. A login redirect can return as
// a fresh navigation with the same URL and no IndexedDB claim.
function startLandingVisit(id: string) {
  const key = 'om:studio:landing-visited:' + id;
  try {
    const storage = safeSessionStorage();
    if (!storage || storage.getItem(key) !== null) return null;
    storage.setItem(key, '1');
    const navigation = performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined;
    if (storage.getItem(key) !== '1' || (navigation && navigation.type !== 'navigate')) return null;
    return { id, leaveEpoch: getPrivateAccountLeaveEpoch() };
  } catch {
    console.warn('[useLandingHomeHandoff] Cannot verify first visit. Keeping the prompt for manual submission.');
    return null;
  }
}

async function readHostedAccountIdentity(onLogin?: () => void): Promise<HostedAccountIdentity | 'signed-out' | 'incomplete' | null> {
  try {
    // A cached summary can outlive a session or workspace change in another tab.
    const account = await readHostedAccountSummary(false, false);
    if (account.state === 'signed-out' || account.state === 'reauth-required') onLogin?.();
    if (account.state === 'signed-out') return 'signed-out';
    if (account.state !== 'signed-in') return null;
    const appUserId = account.appUserId?.trim();
    const workspaceId = account.activeWorkspace?.id?.trim();
    const userId = account.userId?.trim();
    return appUserId ? { appUserId, userId, workspaceId: userId ? workspaceId ?? '' : '' } : 'incomplete';
  } catch {
    console.warn('[useLandingHomeHandoff] Waiting for a verified account.');
    return null;
  }
}

function resolveLandingModel(agent: LocalAgent | undefined, wanted: string) {
  const models = agent?.models ?? [];
  const exact = models.filter(model => model.id.trim().toLowerCase() === wanted);
  if (exact.length) return exact.length === 1 ? exact[0] : undefined;
  const matches = models.filter(model => model.label.trim().toLowerCase() === wanted ||
    model.id.trim().toLowerCase().replace(/^[^/:]+[/:]/, '') === wanted);
  return matches.length === 1 ? matches[0] : undefined;
}

function expired(createdAt?: number) {
  // Stored drafts have already passed the required timestamp check in IndexedDB.
  return createdAt !== undefined && isHandoffExpired(createdAt);
}

// Mounted products use shell-owned identity and storage, not Studio browser storage.
// Select the hook at build time so the package never includes the IndexedDB reader.
declare const __OD_MOUNTED_PRODUCT__: string | undefined;
export const useLandingHomeHandoff = typeof __OD_MOUNTED_PRODUCT__ !== 'undefined'
  ? useMountedPrompt
  : useStudioLandingHomeHandoff;

function useMountedPrompt({ active, chatId, onChatIdChange, applyPendingHandoff }: LandingHomeHandoffOptions) {
  useEffect(() => {
    if (!active || typeof window === 'undefined') return;
    const url = currentGameUrl();
    if (url.searchParams.has('home_handoff')) return;
    const link = readSuperAgentPromptLink(url.search);
    if (!link) return;
    replaceGameUrl(withoutSuperAgentPromptLink(url.href));
    holdSuperAgentHandoff(link);
    if (chatId) onChatIdChange(null, true, link.mode ?? null);
    else applyPendingHandoff();
  }, [active, chatId, onChatIdChange, applyPendingHandoff]);
  return undefined;
}

function useStudioLandingHomeHandoff({
  active,
  agents,
  agentsLoaded,
  chatId,
  cloudGuest,
  cloudAccountEpoch,
  selection,
  routedChatIdRef,
  setSelection,
  markModelPicked,
  onExpired,
  onNotice,
  resetLandingEditor,
  onChatIdChange,
  applyPendingHandoff,
}: LandingHomeHandoffOptions) {
  const pendingManual = useRef<string | null>(null);
  const consumeSource = useCallback(async (requestId: string) => {
    if (pendingManual.current !== requestId) return;
    pendingManual.current = null;
    landingTerminal(requestId).consumed();
    const url = currentGameUrl();
    if (url.searchParams.get('home_handoff') === requestId) replaceGameUrl(withoutSuperAgentPromptLink(url.href));
    await deleteLandingHomeHandoff(requestId);
  }, []);
  const { remember, clear, onEditor, keepExisting, sourceId, recoverPending } = useLandingDraft({
    active, chatId, cloudGuest, cloudAccountEpoch, applyPendingHandoff, resetLandingEditor, onNotice, consumeSource,
  }, readHostedAccountIdentity);
  const latestTerminal = useRef<{ id: string; event: ReturnType<typeof landingTerminal> } | null>(null);
  const terminal = useCallback((id: string) => {
    if (latestTerminal.current?.id !== id) latestTerminal.current = { id, event: landingTerminal(id) };
    return latestTerminal.current.event;
  }, []);
  const guestRead = useRef<ReturnType<typeof startGuestRead>>(null);
  useEffect(() => {
    if (cloudGuest && guestRead.current) guestRead.current.interrupted = true;
  }, [cloudGuest]);
  const consumingLandingHandoffRef = useRef<string | null>(null);
  const retryQueuedRef = useRef(false);
  const [retryTick, setRetryTick] = useState(0);
  const retry = useRef<LandingRetry | null>(null);
  const readLimit = useRef<ReadLimit | null>(null);
  const clearReadLimit = useCallback(() => {
    window.clearTimeout(readLimit.current?.timer);
    readLimit.current = null;
  }, []);
  const claimedRef = useRef<{
    id: string;
    owner: HostedAccountIdentity | null;
    claimed?: boolean;
    guestIdentityUncertain?: boolean;
  } | null>(null);
  const skipPointer = useRef(false);
  const mounted = useRef(false);
  const completed = useRef<string | null>(null);
  const waitingForQueue = useRef<string | null>(null);
  const visit = useRef<ReturnType<typeof startLandingVisit> | undefined>(undefined);
  const uninterrupted = useCallback((id: string) =>
    visit.current?.id === id && visit.current.leaveEpoch === getPrivateAccountLeaveEpoch(), []);
  const lastAttemptEpoch = useRef(cloudAccountEpoch);
  const lastLoaded = useRef(agentsLoaded);
  useEffect(() => {
    mounted.current = true;
    const interrupt = () => { visit.current = null; };
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) interrupt(); };
    window.addEventListener('pagehide', interrupt);
    window.addEventListener('pageshow', onShow);
    window.addEventListener('popstate', interrupt);
    return () => {
      window.removeEventListener('pagehide', interrupt);
      window.removeEventListener('pageshow', onShow);
      window.removeEventListener('popstate', interrupt);
      mounted.current = false;
      window.clearTimeout(retry.current?.timer);
      clearReadLimit();
    };
  }, [clearReadLimit]);

  const unlock = useCallback((id: string, unavailable: boolean, writeFailed = false, onExhausted?: () => void) => {
    if (consumingLandingHandoffRef.current !== id) return;
    consumingLandingHandoffRef.current = null;
    if (!unavailable || !mounted.current) return;
    if (retryQueuedRef.current) {
      retryQueuedRef.current = false;
      setRetryTick(tick => tick + 1);
      return;
    }
    const previous = retry.current?.id === id ? retry.current : null;
    if (previous?.notified || previous?.timer !== undefined) return;
    const epoch = lastAttemptEpoch.current;
    const now = Date.now();
    // Give a refreshed identity its own retry, but cap repeated refreshes at two delay intervals.
    if (!previous || (previous.epoch !== epoch && now < previous.deadline)) {
      const deadline = previous?.deadline ?? now + readWindow;
      const next: LandingRetry = { id, epoch, deadline };
      retry.current = next;
      next.timer = window.setTimeout(() => {
        if (retry.current !== next) return;
        next.timer = undefined;
        setRetryTick(tick => tick + 1);
      }, Math.min(retryDelay, deadline - now));
      return;
    }
    previous.epoch = epoch;
    if (onExhausted) onExhausted();
    else terminal(id).report(writeFailed ? 'save_failed' : 'read_failed');
  }, [terminal]);

  // Always read the latest readiness state inside async steps so mid-flight updates
  // to `agentsLoaded` or account identity are never dropped by stale closures.
  const latestRef = useRef({ agents, agentsLoaded, selection, cloudAccountEpoch, onExpired, onNotice, active, cloudGuest });
  latestRef.current = { agents, agentsLoaded, selection, cloudAccountEpoch, onExpired, onNotice, active, cloudGuest };

  // A mismatch ends this attempt, never the original owner's IndexedDB draft.
  const stopForOwner = useCallback((id: string, href: string) => {
    terminal(id).report('owner_mismatch');
    clear(id);
    if (!mounted.current || currentGameUrl().href !== href) return;
    completed.current = id;
    latestRef.current.onNotice?.('Switch back to the original account and workspace to retrieve your prompt.');
  }, [clear, terminal]);

  const conflict = useCallback((id: string, href: string, owner: HostedAccountIdentity | null, queued = false, occupied = false) => {
    if (!occupied && !keepExisting(id, owner, queued)) return false;
    completed.current = id;
    terminal(id).report('kept_existing');
    if (queued) clear(id);
    clearLandingHomeHandoffPointer(id);
    replaceGameUrl(withoutSuperAgentPromptLink(href));
    latestRef.current.onNotice?.('Your content was kept. The homepage prompt was not added. You can resubmit it from the homepage.');
    return true;
  }, [clear, keepExisting, terminal]);

  const dispatch = useCallback(async (queued: PendingModelDispatch) => {
    const { handoffId, owner, payload, urlHref, createdAt } = queued;
    const event = terminal(handoffId);
    const stillHere = () => mounted.current && latestRef.current.active && !latestRef.current.cloudGuest &&
      currentGameUrl().href === urlHref;
    const retire = () => {
      completed.current = handoffId;
      replaceGameUrl(withoutSuperAgentPromptLink(urlHref));
      void deleteLandingHomeHandoff(handoffId);
    };
    // The claim path just verified the account. A deferred model or queue needs a fresh check.
    const verify = async (refresh: boolean) => {
      const epoch = latestRef.current.cloudAccountEpoch;
      const current = owner && refresh ? await readHostedAccountIdentity() : owner;
      if (!stillHere()) return 'left';
      if (guestRead.current?.id === handoffId && current !== null &&
          (typeof current === 'string' || !guestRead.current.matches(current))) {
        event.report('read_failed');
        latestRef.current.onNotice?.(accountUnverified);
        completed.current = handoffId;
        return 'stop';
      }
      if (current === 'signed-out' || current === 'incomplete' || (owner && !current?.workspaceId) || epoch !== latestRef.current.cloudAccountEpoch) return 'wait';
      if (!sameHostedAccountIdentity(owner, current) || (owner && pageOwnerChanged(owner))) {
        stopForOwner(handoffId, urlHref);
        return 'stop';
      }
      if (expired(createdAt)) {
        event.report('expired');
        retire();
        if (!recoverPending(handoffId)) {
          clear(handoffId);
          latestRef.current.onExpired?.();
        }
        return 'stop';
      }
      return epoch === queued.epoch && uninterrupted(handoffId) ? 'ready' : 'prefill';
    };
    const result = await verify(Boolean(queued.targetModel));
    if (result === 'wait') return false;
    if (result === 'stop' || result === 'left') return true;
    const notifyAttachments = () => {
      event.report('attachments_skipped');
      if (!event.consumed()) latestRef.current.onNotice?.(reattachFiles);
    };
    if (queued.hasAttachments && !payload.prompt.trim()) {
      if (guestRead.current?.id === handoffId) guestRead.current.release();
      notifyAttachments();
      retire();
      return true;
    }
    if (conflict(handoffId, urlHref, owner)) return true;
    if (result === 'prefill') payload.autoSend = false;
    const saveFailed = owner && !remember(owner, payload, queued.temporary);
    if (saveFailed) {
      payload.autoSend = false;
      event.report('save_failed');
    } else if (!owner) event.report('unknown');
    let submitted = false;
    let acceptedModel: string | undefined;
    const acceptModel = () => {
      const { initialSelection, targetModel } = queued;
      if (!targetModel || acceptedModel) return;
      const current = latestRef.current.selection;
      if (current.engine !== initialSelection.engine || current.runtimeId !== initialSelection.runtimeId ||
          current.model !== initialSelection.model) {
        acceptedModel = current.model;
        return;
      }
      acceptedModel = targetModel;
      markModelPicked();
      setSelection(prev => prev.model === initialSelection.model && prev.engine === initialSelection.engine &&
        prev.runtimeId === initialSelection.runtimeId ? { ...prev, model: targetModel } : prev);
    };
    payload[landingCommit] = occupied => {
      // After submission, any new input belongs to the next turn. Even a failed request must not replace it.
      if (guestRead.current?.id === handoffId && !guestRead.current.matches(owner)) {
        clear(handoffId);
        latestRef.current.onNotice?.(accountUnverified);
        return false;
      }
      if (owner && pageOwnerChanged(owner)) {
        if (!submitted) stopForOwner(handoffId, urlHref);
        return false;
      }
      if (submitted) return !occupied;
      if (occupied) return !conflict(handoffId, urlHref, owner, true, true);
      acceptModel();
      event.expectEditor();
      if (guestRead.current?.id === handoffId) guestRead.current.release();
      if (queued.hasAttachments) notifyAttachments();
      else if (!saveFailed) event.consumed();
      if (!saveFailed) retire();
      return true;
    };
    if (owner && payload.autoSend) {
      waitingForQueue.current = handoffId;
      payload[submissionCheck] = Object.assign(async (prefill?: boolean) => {
        if (waitingForQueue.current !== handoffId) return false;
        const decision = await verify(true);
        if (waitingForQueue.current !== handoffId) return false;
        waitingForQueue.current = null;
        if (decision === 'ready') {
          if (conflict(handoffId, urlHref, owner, true)) return false;
          if (!prefill) { acceptModel(); submitted = true; event.consumed(); retire(); }
          return true;
        }
        if (decision === 'prefill' || decision === 'wait') {
          consumingLandingHandoffRef.current = handoffId;
          if (decision === 'prefill') retryQueuedRef.current = true;
          unlock(handoffId, true);
        }
        return false;
      }, { sending: event.sending, model: () => acceptedModel });
    } else {
      if (saveFailed) pendingManual.current = handoffId;
      completed.current = handoffId;
    }
    holdSuperAgentHandoff(payload);
    if (routedChatIdRef.current) onChatIdChange(null, true, payload.mode ?? null);
    else applyPendingHandoff();
    return true;
  }, [applyPendingHandoff, clear, conflict, markModelPicked, setSelection, onChatIdChange, remember, recoverPending, routedChatIdRef, stopForOwner, terminal, uninterrupted, unlock]);

  useEffect(() => {
    if (!active || typeof window === 'undefined') {
      if (visit.current) visit.current = null;
      waitingForQueue.current = null;
      skipPointer.current = false;
      return;
    }
    const url = currentGameUrl();
    const explicitId = url.searchParams.get('home_handoff');
    if (visit.current === undefined) visit.current = explicitId ? startLandingVisit(explicitId) : null;
    if (cloudGuest || (visit.current && visit.current.id !== explicitId)) {
      visit.current = null;
      waitingForQueue.current = null;
    }
    const link = readSuperAgentPromptLink(url.search);
    const hasLink = Boolean(link || url.searchParams.get('remix')?.trim());
    // Once this entry handled an explicit link, removing its query must not consume
    // a different draft from the same tab, even on subsequent readiness events.
    if (hasLink || explicitId !== null) skipPointer.current = true;
    const homeHandoffId = skipPointer.current ? explicitId : peekLandingHomeHandoffId(url.search);
    if (readLimit.current && readLimit.current.id !== homeHandoffId) clearReadLimit();
    if (homeHandoffId) {
      if (cloudGuest || completed.current === homeHandoffId) return;
      if (readLimit.current && Date.now() >= readLimit.current.deadline) {
        readLimit.current.finish(cloudAccountEpoch);
        return;
      }
      if (waitingForQueue.current === homeHandoffId) {
        if (lastAttemptEpoch.current !== cloudAccountEpoch) retryQueuedRef.current = true;
        return;
      }
      if (consumingLandingHandoffRef.current === homeHandoffId) {
        // Readiness dependencies (agentsLoaded / cloudAccountEpoch) changed while a check
        // was already in flight: schedule a re-run if the in-flight pass exits early.
        if (lastAttemptEpoch.current !== cloudAccountEpoch || lastLoaded.current !== agentsLoaded) retryQueuedRef.current = true;
        return;
      }
      const pending = retry.current;
      if (pending && (pending.id !== homeHandoffId || pending.epoch !== cloudAccountEpoch)) {
        window.clearTimeout(pending.timer);
        retry.current = pending.id === homeHandoffId ? { ...pending, timer: undefined } : null;
      }
      lastAttemptEpoch.current = cloudAccountEpoch;
      lastLoaded.current = agentsLoaded;
      consumingLandingHandoffRef.current = homeHandoffId;
      retryQueuedRef.current = false;
      const fallbackLink = link;
      const tabId = getOrCreateLandingTabId();
      const event = terminal(homeHandoffId);
      let unavailable = false;
      let writeFailed = false;
      let readFailure: 'account' | 'storage' | undefined;
      const attemptAccountEpoch = latestRef.current.cloudAccountEpoch;
      const pastLimit = () => completed.current === homeHandoffId ||
        (readLimit.current?.id === homeHandoffId && Date.now() >= readLimit.current.deadline);
      const explainReadFailure = async (epoch = attemptAccountEpoch) => {
        const limit = readLimit.current;
        if (!limit || limit.id !== homeHandoffId) return;
        if (readFailure === 'account') {
          // Another tab may have claimed or consumed the draft during the last identity lookup.
          let taken = false;
          const source = await readLandingHomeHandoff(homeHandoffId, (_, holder) => {
            taken = Boolean(holder && holder !== tabId);
          });
          if (!source || source === 'expired' || taken) return;
        }
        const latest = latestRef.current;
        if (!mounted.current || !latest.active || latest.cloudGuest || currentGameUrl().href !== url.href ||
          completed.current === homeHandoffId || readLimit.current !== limit || epoch !== latest.cloudAccountEpoch) return;
        if (pastLimit()) completed.current = homeHandoffId;
        else if (retry.current?.id === homeHandoffId) retry.current.notified = true;
        clearReadLimit();
        event.report('read_failed');
        latest.onNotice?.(readFailure === 'account' ? accountUnverified : transferFailed);
      };
      const boundReadFailure = () => {
        if (!mounted.current || currentGameUrl().href !== url.href || (retry.current?.id === homeHandoffId && retry.current.notified)) return;
        if (readLimit.current) {
          readLimit.current.finish = explainReadFailure;
          return;
        }
        // Account refreshes can queue another read before each failure. They share one deadline.
        const deadline = Date.now() + readWindow;
        const timer = window.setTimeout(() => {
          const limit = readLimit.current;
          if (limit?.timer !== timer) return;
          window.clearTimeout(retry.current?.timer);
          limit.finish(latestRef.current.cloudAccountEpoch);
        }, readWindow);
        readLimit.current = { id: homeHandoffId, timer, deadline, finish: explainReadFailure };
      };
      const tracksCloudAccountEpoch = getCachedCloudDisklessMode();
      const accountEpochChanged = () => (
        tracksCloudAccountEpoch && latestRef.current.cloudAccountEpoch !== attemptAccountEpoch
      );
      void (async () => {
        const closeLink = () => {
          clearLandingHomeHandoffPointer(homeHandoffId);
          if (!mounted.current || currentGameUrl().href !== url.href) return;
          replaceGameUrl(withoutSuperAgentPromptLink(url.href));
          completed.current = homeHandoffId;
        };
        const fallback = async (wasExpired: boolean) => {
          if (!mounted.current || currentGameUrl().href !== url.href) return;
          if (wasExpired || explicitId) event.report(wasExpired ? 'expired' : 'not_found');
          if (fallbackLink && conflict(homeHandoffId, url.href, null)) return;
          closeLink();
          if (completed.current !== homeHandoffId) return;
          if (recoverPending(homeHandoffId)) return;
          if (wasExpired) latestRef.current.onExpired?.();
          if (!fallbackLink) {
            if (!wasExpired && explicitId && !event.alreadyConsumed) latestRef.current.onNotice?.('Your prompt was not found. Paste it here or resubmit it from the homepage.');
            return;
          }
          holdSuperAgentHandoff(fallbackLink);
          if (routedChatIdRef.current) onChatIdChange(null, true, fallbackLink.mode ?? null);
          else applyPendingHandoff();
        };
        try {
          // 1. Peek without claiming so we can verify account ownership (by appUserId)
          // and wait for model catalog before acquiring the cross-tab processing lock.
          const peeked = await readLandingHomeHandoff(homeHandoffId, (rollout, holder) =>
            event.observe(holder && holder !== tabId ? undefined : rollout));
          if (pastLimit()) return;
          if (peeked === 'unavailable') { readFailure = 'storage'; unavailable = true; return; }
          if (!peeked || peeked === 'expired') {
            await fallback(peeked === 'expired');
            return;
          }

          const explainGuestFailure = () => {
            if (!mounted.current || !latestRef.current.active || currentGameUrl().href !== url.href) return;
            completed.current = homeHandoffId;
            if (isGuestHandoffAuthorizedInCurrentTab(peeked.id)) event.report('read_failed');
            latestRef.current.onNotice?.(isGuestHandoffAuthorizedInCurrentTab(peeked.id) ? accountUnverified : transferFailed);
          };
          if (peeked.ownerKind === 'guest' && !isGuestHandoffAuthorizedInCurrentTab(peeked.id)) return explainGuestFailure();

          if (peeked.ownerKind === 'unknown' && !peeked.ownerAccountId) return stopForOwner(homeHandoffId, url.href);
          const verifyOwner = tracksCloudAccountEpoch || peeked.ownerKind === 'unknown' || peeked.ownerWorkspaceId !== undefined;
          const guest = peeked.ownerKind === 'guest';
          const retrying = guestRead.current?.id === homeHandoffId;
          if (guest && !retrying) {
            guestRead.current = startGuestRead(homeHandoffId);
            if (!guestRead.current) return explainGuestFailure();
          }
          const check = guest ? guestRead.current : null;
          const identity = verifyOwner ? await readHostedAccountIdentity(() => {
            // Ignore stale sign-out responses superseded by initial account hydration.
            if (!accountEpochChanged()) visit.current = null;
          }) : null;
          if (check && !retrying && (!verifyOwner || identity !== null)) {
            check.release();
            guestRead.current = null;
          }
          if (pastLimit() || !mounted.current || currentGameUrl().href !== url.href) return;
          const prior = claimedRef.current?.id === homeHandoffId ? claimedRef.current : null;
          if (retrying && identity !== null && (typeof identity === 'string' || !check?.matches(identity))) return explainGuestFailure();
          if (prior?.guestIdentityUncertain && !prior.owner) return explainGuestFailure();
          if (identity === 'signed-out' || (verifyOwner && identity === null)) {
            if (identity === 'signed-out') clearReadLimit();
            else readFailure = 'account';
            unavailable = true;
            return;
          }
          const owner = identity === 'incomplete' ? null : identity;
          if ((prior?.owner && owner && conflictsWithLandingOwner(prior.owner, owner)) ||
              landingOwnerAccess(peeked, owner) === 'mismatch' || (owner && pageOwnerChanged(owner))) {
            stopForOwner(homeHandoffId, url.href);
            return;
          }
          const incomplete = verifyOwner && (identity === 'incomplete' || !owner?.workspaceId);
          const attempt: NonNullable<typeof claimedRef.current> = prior ?? { id: homeHandoffId, owner };
          if (owner && !attempt.owner?.workspaceId) attempt.owner = owner;
          if (incomplete && peeked.ownerKind === 'guest') attempt.guestIdentityUncertain = true;
          claimedRef.current = attempt;
          if ((attempt.owner && !owner) || (incomplete && peeked.ownerKind !== 'guest')) {
            readFailure = 'account';
            unavailable = true;
            return;
          }

          // Bind before waiting for the catalog, without taking the submission lock.
          const selected = latestRef.current.agents.find(item => item.id === latestRef.current.selection.engine);
          const waitingForModel = Boolean(peeked.prompt.trim() && peeked.model && !isKnownLandingMediaModel(peeked.model, peeked.mode) &&
            (!latestRef.current.agentsLoaded || (!tracksCloudAccountEpoch && !Array.isArray(selected?.models))));
          if (waitingForModel && !verifyOwner) return clearReadLimit();
          const bindOnly = incomplete || waitingForModel || accountEpochChanged();
          const claimed = identity === 'incomplete'
            ? await claimLandingHomeHandoff(homeHandoffId, tabId, owner, bindOnly, true)
            : await claimLandingHomeHandoff(homeHandoffId, tabId, owner, bindOnly);
          if (pastLimit()) return;
          if (claimed.status === 'unavailable') {
            writeFailed = claimed.writeFailed === true;
            if (writeFailed) clearReadLimit();
            else readFailure = 'storage';
            unavailable = true;
            return;
          }
          // A retry after claiming still owes the final identity read.
          if (!attempt.claimed || waitingForModel || claimed.status !== 'claimed') clearReadLimit();
          if (claimed.status === 'unverified-guest') return explainGuestFailure();
          if (claimed.status === 'mismatch') {
            stopForOwner(homeHandoffId, url.href);
            return;
          }
          if (claimed.status === 'missing' || claimed.status === 'expired') {
            await fallback(claimed.status === 'expired');
            return;
          }
          if (claimed.status === 'claimed-by-other') {
            replaceGameUrl(withoutSuperAgentPromptLink(url.href));
            completed.current = homeHandoffId;
            return;
          }
          if (retrying && !check?.matches(owner)) return explainGuestFailure();
          if (bindOnly || claimed.status === 'bound') {
            if (peeked.ownerKind === 'guest' && identity === 'incomplete') return explainGuestFailure();
            if (incomplete || retryQueuedRef.current) unavailable = true;
            return;
          }
          const { record } = claimed;
          if (!mounted.current || currentGameUrl().href !== url.href) return;
          let canAutoSend = uninterrupted(homeHandoffId) && !event.settled && claimed.canAutoSend && !attempt.claimed && !attempt.guestIdentityUncertain && record.rolloutAutoSend === true &&
            tracksCloudAccountEpoch && Boolean(tabId) && explicitId === record.id && landingOwnerAccess(record, owner) === 'auto';
          attempt.claimed = true;
          if (accountEpochChanged()) { unavailable = true; return; }

          let matchedModelId: string | null = null;
          if (owner && pageOwnerChanged(owner)) return stopForOwner(homeHandoffId, url.href);
          const liveSelection = latestRef.current.selection;
          if (record.prompt.trim() && record.model) {
            const wanted = record.model.trim().toLowerCase();
            const preferred = latestRef.current.agents.find(item => item.id === liveSelection.engine);
            const matched = resolveLandingModel(preferred, wanted);
            if (matched) {
              matchedModelId = matched.id;
            } else if (!isKnownLandingMediaModel(record.model, record.mode)) {
              canAutoSend = false;
            }
          }

          if (expired(record.createdAt)) {
            event.report('expired');
            await deleteLandingHomeHandoff(homeHandoffId);
            closeLink();
            if (completed.current === homeHandoffId && !recoverPending(homeHandoffId)) latestRef.current.onExpired?.();
            return;
          }

          // Keep the handoff bound to the signed-in account and workspace that claimed it.
          // A confirmed identity change aborts the transfer; an inconclusive read keeps the
          // draft available so a later readiness retry can verify it before dispatching.
          if (owner) {
            const confirmedOwner = await readHostedAccountIdentity();
            if (pastLimit()) return;
            if (retrying && confirmedOwner === 'signed-out') return explainGuestFailure();
            if (confirmedOwner === 'signed-out' || confirmedOwner === 'incomplete' || !confirmedOwner?.workspaceId) {
              if (confirmedOwner !== 'signed-out') readFailure = 'account';
              else clearReadLimit();
              unavailable = true;
              return;
            }
            if (retrying && !check?.matches(confirmedOwner)) return explainGuestFailure();
            if (!sameHostedAccountIdentity(owner, confirmedOwner) || pageOwnerChanged(owner)) {
              stopForOwner(homeHandoffId, url.href);
              return;
            }
          }

          clearReadLimit();
          const hasAttachments = peeked.hasAttachments || record.hasAttachments;
          const payload = buildLandingHomeHandoffPayload(record, { autoSend: canAutoSend && !hasAttachments });
          unavailable = !await dispatch({
            handoffId: homeHandoffId, owner, payload, urlHref: url.href, hasAttachments,
            createdAt: record.createdAt, temporary: !tabId, epoch: attemptAccountEpoch, initialSelection: selection,
            targetModel: matchedModelId && matchedModelId !== selection.model ? matchedModelId : undefined,
          });
        } catch {
          event.report('unknown');
        } finally {
          if (readFailure) boundReadFailure();
          unlock(homeHandoffId, unavailable && !pastLimit(), writeFailed, readFailure && explainReadFailure);
        }
      })();
      return;
    }
    if (!link) return;
    replaceGameUrl(withoutSuperAgentPromptLink(url.href));
    holdSuperAgentHandoff(link);
    if (chatId) onChatIdChange(null, true, link.mode ?? null);
    else applyPendingHandoff();
  }, [active, clearReadLimit, conflict, dispatch, uninterrupted, unlock, stopForOwner, terminal, recoverPending, agents, agentsLoaded, chatId, cloudAccountEpoch, cloudGuest, onChatIdChange, applyPendingHandoff, retryTick, routedChatIdRef, selection]);

  const finish = useCallback(async (submissionId: string) => {
    const requestId = sourceId(submissionId);
    clear(requestId);
    await consumeSource(requestId);
  }, [clear, consumeSource, sourceId]);
  const trackEditor = useCallback((state: Parameters<typeof onEditor>[0]) => {
    const saved = onEditor(state);
    if (saved !== undefined && state.occupied && state.requestId === latestTerminal.current?.id) {
      latestTerminal.current?.event.edited(saved);
    }
  }, [onEditor]);
  return { finish, onEditor: trackEditor, clear };
}
