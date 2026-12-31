import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import type { LocalAgent } from '../../../shared/local-agents';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { currentGameUrl, replaceGameUrl } from '../gameHostBoundary/chrome';
import type { MessageValues } from '../i18n/I18n';
import { readHostedAccountSummary } from '../motion/AccountSettings';
import { holdSuperAgentHandoff } from '../motion/superAgentHandoff';
import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { MAX_TURN_ATTACHMENTS } from './composerUploads';
import type { AgentSelection } from './ConversationStream';
import type { SuperAgentCreationModeId } from './ModeResourceShowcase';
import {
  buildLandingHomeHandoffPayload,
  claimLandingHomeHandoff,
  conflictsWithLandingOwner,
  isHandoffExpired,
  isKnownLandingMediaModel,
  deleteLandingHomeHandoff,
  evaluateHandoffAccountMatch,
  getOrCreateLandingTabId,
  isGuestHandoffAuthorizedInCurrentTab,
  peekLandingHomeHandoffId,
  readLandingHomeHandoff,
  sameHostedAccountIdentity,
  type HostedAccountIdentity,
} from './landingHomeHandoff';
import { readSuperAgentPromptLink, withoutSuperAgentPromptLink } from './superAgentPromptLink';
import { startGuestRead } from './landingGuestRetry';
import { uploadSuperAgentFile } from './superAgentClient';

const accountUnverified = 'We could not verify your account. Return to the homepage in this tab and resubmit. Add any attachments again.';
// Object spread keeps this guard through queueing. JSON serialization never carries it.
const submissionCheck = Symbol('landing owner check');
type GuardedPayload = SuperAgentHandoffPayload & { [submissionCheck]?: () => Promise<boolean> };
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
  onNotice?: (message: string, values?: MessageValues) => void;
  onExpired?: () => void;
  onChatIdChange: (id: string | null, replace?: boolean, mode?: SuperAgentCreationModeId | null) => void;
  applyPendingHandoff: () => void;
}

interface PendingModelDispatch {
  handoffId: string;
  targetModel?: string;
  fileError?: 'limit' | 'upload';
  createdAt?: number;
  epoch: number;
  owner: HostedAccountIdentity | null;
  guestCheck: ReturnType<typeof startGuestRead>;
  payload: GuardedPayload;
  urlHref: string;
}

async function uploadHandoffFiles(
  files: File[],
): Promise<{ attachments: SuperAgentResourceAttachment[]; failedCount: number }> {
  if (files.length === 0) return { attachments: [], failedCount: 0 };
  const results = await Promise.allSettled(files.map(file => uploadSuperAgentFile(file)));
  const attachments: SuperAgentResourceAttachment[] = [];
  let failedCount = 0;
  for (const result of results) {
    if (result.status === 'fulfilled' && result.value) attachments.push(result.value);
    else failedCount += 1;
  }
  return { attachments, failedCount };
}

async function readHostedAccountIdentity(): Promise<HostedAccountIdentity | 'signed-out' | 'incomplete' | null> {
  try {
    // A cached summary can outlive a session or workspace change in another tab.
    const account = await readHostedAccountSummary(false, 'isolated');
    if (account.state === 'signed-out') return 'signed-out';
    if (account.state !== 'signed-in') return null;
    const appUserId = account.appUserId?.trim();
    const workspaceId = account.activeWorkspace?.id?.trim();
    return appUserId ? { appUserId, userId: account.userId?.trim(), workspaceId: workspaceId ?? '' } : 'incomplete';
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
  onChatIdChange,
  applyPendingHandoff,
}: LandingHomeHandoffOptions): void {
  const guestRead = useRef<ReturnType<typeof startGuestRead>>(null);
  useEffect(() => {
    if (cloudGuest && guestRead.current) guestRead.current.interrupted = true;
  }, [cloudGuest]);
  const consumingLandingHandoffRef = useRef<string | null>(null);
  const pendingModelDispatchRef = useRef<PendingModelDispatch | null>(null);
  const retryQueuedRef = useRef(false);
  const [retryTick, setRetryTick] = useState(0);
  const retry = useRef<{ id: string; count: number; timer?: number } | null>(null);
  const claimedRef = useRef<{
    id: string;
    owner: HostedAccountIdentity | null;
    claimed?: boolean;
    guestIdentityUncertain?: boolean;
    uploads?: Awaited<ReturnType<typeof uploadHandoffFiles>>;
  } | null>(null);
  const skipPointer = useRef(false);
  const mounted = useRef(false);
  const completed = useRef<string | null>(null);
  const waitingForQueue = useRef<string | null>(null);
  const lastAttemptEpoch = useRef(cloudAccountEpoch);
  const lastLoaded = useRef(agentsLoaded);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.clearTimeout(retry.current?.timer);
      retry.current = null;
    };
  }, []);

  const present = useCallback((payload: SuperAgentHandoffPayload) => {
    holdSuperAgentHandoff(payload);
    if (routedChatIdRef.current) onChatIdChange(null, true, payload.mode ?? null);
    else applyPendingHandoff();
  }, [applyPendingHandoff, onChatIdChange, routedChatIdRef]);

  const failGuestCheck = useCallback((id: string, urlHref: string) => {
    const url = currentGameUrl();
    if (!mounted.current || !latestRef.current.active || url.href !== urlHref) return;
    completed.current = id;
    // Only the URL is public. Never reuse a stored payload or its submission guard.
    const link = readSuperAgentPromptLink(url.search);
    if (link) {
      replaceGameUrl(withoutSuperAgentPromptLink(url.href));
      present(link);
    }
    latestRef.current.onNotice?.(accountUnverified);
  }, [present]);

  const unlock = useCallback((id: string, unavailable: boolean, urlHref: string) => {
    if (consumingLandingHandoffRef.current !== id) return;
    consumingLandingHandoffRef.current = null;
    if (!unavailable || !mounted.current) return;
    if (retryQueuedRef.current) {
      retryQueuedRef.current = false;
      setRetryTick(tick => tick + 1);
      return;
    }
    if (retry.current?.id !== id) {
      window.clearTimeout(retry.current?.timer);
      retry.current = { id, count: 0 };
    }
    const pending = retry.current;
    // Keep the single retry for an unverified guest login. Other transient reads can retry twice.
    const verifyingGuest = guestRead.current?.id === id;
    if (pending.count >= (verifyingGuest ? 1 : 2)) {
      if (verifyingGuest) failGuestCheck(id, urlHref);
      return;
    }
    if (pending.timer !== undefined) return;
    pending.count++;
    pending.timer = window.setTimeout(() => {
      pending.timer = undefined;
      setRetryTick(tick => tick + 1);
    }, 1000);
  }, [failGuestCheck]);

  // Always read the latest readiness state inside async steps so mid-flight updates
  // to `agentsLoaded` or account identity are never dropped by stale closures.
  const latestRef = useRef({ agents, agentsLoaded, selection, cloudAccountEpoch, onExpired, onNotice, active, cloudGuest });
  latestRef.current = { agents, agentsLoaded, selection, cloudAccountEpoch, onExpired, onNotice, active, cloudGuest };

  const dispatch = useCallback(async (queued: PendingModelDispatch) => {
    const { handoffId, owner, guestCheck, payload, urlHref, createdAt } = queued;
    const stillHere = () => mounted.current && latestRef.current.active && !latestRef.current.cloudGuest &&
      currentGameUrl().href === urlHref;
    const retire = () => {
      completed.current = handoffId;
      replaceGameUrl(withoutSuperAgentPromptLink(urlHref));
      void deleteLandingHomeHandoff(handoffId);
    };
    // The upload path just verified the account. A deferred model or queue needs a fresh check.
    const verify = async (refresh: boolean) => {
      const epoch = latestRef.current.cloudAccountEpoch;
      const current = owner && refresh ? await readHostedAccountIdentity() : owner;
      if (!stillHere()) return 'left';
      if (current === 'signed-out' && guestRead.current?.id === handoffId) guestRead.current.interrupted = true;
      if (current === 'signed-out' || current === 'incomplete' || (owner && !current?.workspaceId) || epoch !== latestRef.current.cloudAccountEpoch) return 'wait';
      if ((guestCheck && !guestCheck.isCurrent()) ||
          (guestRead.current?.id === handoffId && !guestRead.current.matches(current))) {
        failGuestCheck(handoffId, urlHref);
        return 'stop';
      }
      if (!sameHostedAccountIdentity(owner, current)) {
        retire();
        return 'stop';
      }
      if (expired(createdAt)) {
        latestRef.current.onExpired?.();
        retire();
        return 'stop';
      }
      return epoch === queued.epoch ? 'ready' : 'prefill';
    };
    const result = await verify(Boolean(queued.targetModel));
    if (result === 'wait') return false;
    if (result === 'stop' || result === 'left') return true;
    // Opening a new chat changes the URL that guards automatic submission.
    if (result === 'prefill' || routedChatIdRef.current) payload.autoSend = false;
    if (owner && payload.autoSend) {
      waitingForQueue.current = handoffId;
      payload[submissionCheck] = async () => {
        if (waitingForQueue.current !== handoffId) return false;
        const decision = await verify(true);
        if (waitingForQueue.current !== handoffId) return false;
        waitingForQueue.current = null;
        if (decision === 'ready') {
          retire();
          return true;
        }
        if (decision === 'prefill' || decision === 'wait') {
          consumingLandingHandoffRef.current = handoffId;
          if (decision === 'prefill') retryQueuedRef.current = true;
          unlock(handoffId, true, urlHref);
        }
        return false;
      };
    } else if (queued.fileError) {
      // Retain the original blobs and link for a reload. The claim prevents another automatic send.
      completed.current = handoffId;
    } else retire();
    if (guestRead.current?.id === handoffId) guestRead.current.release();
    present(payload);
    if (queued.fileError === 'limit') latestRef.current.onNotice?.('Limit of {max} files reached', { max: MAX_TURN_ATTACHMENTS });
    return true;
  }, [failGuestCheck, present, routedChatIdRef, unlock]);

  useEffect(() => {
    const queued = pendingModelDispatchRef.current;
    if (!active || !queued || selection.model !== queued.targetModel) return;
    pendingModelDispatchRef.current = null;
    retryQueuedRef.current = false;
    void dispatch(queued).then(done => unlock(queued.handoffId, !done, queued.urlHref));
  }, [active, dispatch, selection.model, unlock]);

  useEffect(() => {
    if (!active || typeof window === 'undefined') {
      skipPointer.current = false;
      return;
    }
    if (pendingModelDispatchRef.current) return;
    const url = currentGameUrl();
    const explicitId = url.searchParams.get('home_handoff');
    const link = readSuperAgentPromptLink(url.search);
    const hasLink = Boolean(link || url.searchParams.get('remix')?.trim());
    // Once this entry handled an explicit link, removing its query must not consume
    // a different draft from the same tab, even on subsequent readiness events.
    if (hasLink || explicitId !== null) skipPointer.current = true;
    const homeHandoffId = skipPointer.current ? explicitId : peekLandingHomeHandoffId(url.search, latestRef.current.onExpired);
    if (homeHandoffId) {
      if (cloudGuest || completed.current === homeHandoffId) return;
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
      lastAttemptEpoch.current = cloudAccountEpoch;
      lastLoaded.current = agentsLoaded;
      consumingLandingHandoffRef.current = homeHandoffId;
      retryQueuedRef.current = false;
      const fallbackLink = link;
      const tabId = getOrCreateLandingTabId();
      let unavailable = false;
      const attemptAccountEpoch = latestRef.current.cloudAccountEpoch;
      const tracksCloudAccountEpoch = getCachedCloudDisklessMode();
      const accountEpochChanged = () => (
        tracksCloudAccountEpoch && latestRef.current.cloudAccountEpoch !== attemptAccountEpoch
      );
      void (async () => {
        const rejectStaleUpload = async () => {
          await deleteLandingHomeHandoff(homeHandoffId);
          if (!mounted.current || currentGameUrl().href !== url.href) return;
          replaceGameUrl(withoutSuperAgentPromptLink(url.href));
          completed.current = homeHandoffId;
        };
        const fallback = async (wasExpired: boolean) => {
          await rejectStaleUpload();
          if (completed.current !== homeHandoffId) return;
          if (wasExpired) latestRef.current.onExpired?.();
          else if (explicitId && !fallbackLink) latestRef.current.onNotice?.('Could not restore draft');
          if (fallbackLink) present(fallbackLink);
        };
        try {
          // 1. Peek without claiming so we can verify account ownership (by appUserId)
          // and wait for model catalog before acquiring the cross-tab processing lock.
          const peeked = await readLandingHomeHandoff(homeHandoffId);
          if (peeked === 'unavailable') { unavailable = true; return; }
          if (!peeked || peeked === 'expired' || (peeked.ownerKind !== 'authenticated' && peeked.ownerKind !== 'guest')) {
            await fallback(peeked === 'expired');
            return;
          }

          const explainGuestFailure = () => failGuestCheck(homeHandoffId, url.href);
          // Leave another tab's draft untouched even when the link has a public prompt.
          if (peeked.ownerKind === 'guest' && !isGuestHandoffAuthorizedInCurrentTab(peeked.id)) {
            if (fallbackLink) explainGuestFailure();
            return;
          }

          const verifyOwner = tracksCloudAccountEpoch;
          const guest = peeked.ownerKind === 'guest';
          const retrying = guestRead.current?.id === homeHandoffId;
          if (guest && !retrying) {
            guestRead.current = startGuestRead(homeHandoffId);
            if (!guestRead.current) return explainGuestFailure();
          }
          const check = guest ? guestRead.current : null;
          const identity = verifyOwner ? await readHostedAccountIdentity() : null;
          if (check && !retrying && (!verifyOwner || identity !== null)) {
            check.release();
            guestRead.current = null;
          }
          if (!mounted.current || currentGameUrl().href !== url.href) return;
          const prior = claimedRef.current?.id === homeHandoffId ? claimedRef.current : null;
          if (check && !check.isCurrent()) return explainGuestFailure();
          if (retrying && identity !== null && (typeof identity === 'string' || !check?.matches(identity))) return explainGuestFailure();
          if (prior?.guestIdentityUncertain && !prior.owner) return;
          if (identity === 'signed-out' || (verifyOwner && identity === null)) {
            unavailable = true;
            return;
          }
          const owner = identity === 'incomplete' ? null : identity;
          if ((prior?.owner && owner && conflictsWithLandingOwner(prior.owner, owner)) ||
              (owner && evaluateHandoffAccountMatch(peeked, owner.appUserId) === 'mismatch')) {
            await rejectStaleUpload();
            return;
          }
          const incomplete = verifyOwner && (identity === 'incomplete' || !owner?.workspaceId);
          const attempt: NonNullable<typeof claimedRef.current> = prior ?? { id: homeHandoffId, owner };
          if (owner && !attempt.owner?.workspaceId) attempt.owner = owner;
          if (incomplete && peeked.ownerKind === 'guest') attempt.guestIdentityUncertain = true;
          claimedRef.current = attempt;
          if ((attempt.owner && !owner) || (incomplete && peeked.ownerKind !== 'guest')) { unavailable = true; return; }

          // Bind before waiting for the catalog, without taking the submission lock.
          const selected = latestRef.current.agents.find(item => item.id === latestRef.current.selection.engine);
          const waitingForModel = Boolean(peeked.model && !isKnownLandingMediaModel(peeked.model, peeked.mode) &&
            (!latestRef.current.agentsLoaded || (!tracksCloudAccountEpoch && !Array.isArray(selected?.models))));
          if (waitingForModel && !verifyOwner) return;
          const bindOnly = incomplete || waitingForModel || accountEpochChanged();
          const claimed = identity === 'incomplete'
            ? await claimLandingHomeHandoff(homeHandoffId, tabId, owner, bindOnly, true)
            : await claimLandingHomeHandoff(homeHandoffId, tabId, owner, bindOnly);
          if (claimed.status === 'unavailable') { unavailable = true; return; }
          if (claimed.status === 'mismatch') {
            await rejectStaleUpload();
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
          if (check && (!check.isCurrent() || (retrying && !check.matches(owner)))) return explainGuestFailure();
          if (bindOnly || claimed.status === 'bound') {
            if ((incomplete && !(peeked.ownerKind === 'guest' && identity === 'incomplete')) || retryQueuedRef.current) unavailable = true;
            return;
          }
          const { record } = claimed;
          if (!mounted.current || currentGameUrl().href !== url.href) return;
          let canAutoSend = claimed.canAutoSend && !attempt.claimed && !attempt.guestIdentityUncertain && record.rolloutAutoSend === true &&
            Boolean(owner) && explicitId === record.id && record.ownerKind !== 'unknown';
          attempt.claimed = true;
          if (accountEpochChanged()) { unavailable = true; return; }

          let matchedModelId: string | null = null;
          const liveSelection = latestRef.current.selection;
          if (record.model) {
            const wanted = record.model.trim().toLowerCase();
            const preferred = latestRef.current.agents.find(item => item.id === liveSelection.engine);
            const matched = resolveLandingModel(preferred, wanted);
            if (matched) {
              matchedModelId = matched.id;
            } else if (!isKnownLandingMediaModel(record.model, record.mode)) {
              canAutoSend = false;
            }
          }

          // The composer caps attachments. Never upload a batch it would truncate.
          const uploads = record.files.length > MAX_TURN_ATTACHMENTS
            ? null
            : (attempt.uploads ??= await uploadHandoffFiles(record.files));
          const fileError: PendingModelDispatch['fileError'] = !uploads ? 'limit' : uploads.failedCount ? 'upload' : undefined;
          if (fileError) canAutoSend = false;
          if (!mounted.current || currentGameUrl().href !== url.href) return;

          if (expired(record.createdAt)) {
            latestRef.current.onExpired?.();
            await rejectStaleUpload();
            return;
          }

          // Keep the handoff bound to the signed-in account and workspace that accepted its files.
          // A confirmed identity change aborts the transfer; an inconclusive read keeps the
          // draft available so a later readiness retry can verify it before dispatching.
          if (owner) {
            const accountAfterUpload = await readHostedAccountIdentity();
            if (retrying && accountAfterUpload === 'signed-out') return explainGuestFailure();
            if (!accountAfterUpload || accountAfterUpload === 'signed-out' || accountAfterUpload === 'incomplete' || !accountAfterUpload.workspaceId) { unavailable = true; return; }
            if (retrying && !check?.matches(accountAfterUpload)) return explainGuestFailure();
            if (!sameHostedAccountIdentity(owner, accountAfterUpload)) {
              await rejectStaleUpload();
              return;
            }
          }

          const payload = buildLandingHomeHandoffPayload(record, uploads?.attachments ?? [], { autoSend: canAutoSend });
          const queued = { handoffId: homeHandoffId, owner, guestCheck: check, payload, urlHref: url.href,
            createdAt: record.createdAt, fileError, epoch: attemptAccountEpoch };

          // 5. If switching models, keep consumingLandingHandoffRef locked until the
          // deferred dispatch deletes the draft and cleans the URL.
          if (matchedModelId && latestRef.current.selection.model !== matchedModelId) {
            pendingModelDispatchRef.current = { ...queued, targetModel: matchedModelId };
            markModelPicked();
            setSelection(prev => (prev.model === matchedModelId ? prev : { ...prev, model: matchedModelId }));
            return;
          }

          unavailable = !await dispatch(queued);
        } finally {
          if (!pendingModelDispatchRef.current) unlock(homeHandoffId, unavailable, url.href);
        }
      })();
      return;
    }
    if (!link) return;
    replaceGameUrl(withoutSuperAgentPromptLink(url.href));
    holdSuperAgentHandoff(link);
    if (chatId) onChatIdChange(null, true, link.mode ?? null);
    else applyPendingHandoff();
  }, [active, dispatch, failGuestCheck, present, unlock, agents, agentsLoaded, chatId, cloudAccountEpoch, cloudGuest, markModelPicked, onChatIdChange, applyPendingHandoff, retryTick, routedChatIdRef, selection.engine, selection.model, setSelection]);
}
