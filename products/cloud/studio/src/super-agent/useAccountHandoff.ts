import { manualSubmission, type ChatSubmission } from '../../../shared/chat-submission';
import { clearCardRetry, hasCardRetry, takeWorkspaceRetry, canRetryCard } from '../utils/chatConflict';
import type { ConversationPromptEditorHandle } from './ConversationPromptEditor';
import { getPrivateAccountLeaveEpoch } from '../motion/swrCache';
import { captureChatSubmission, onceChatAccountBound } from '../motion/chatOwner';
import { useCallback, useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react';
import type { AccountSummary } from '../../../shared/provider-directory';
import type { SuperAgentActionCard, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { notifyAccountChanged, subscribeAccountChanged, useAccountLifetime } from '../gameHostBoundary/account';
import { gatewayRequest } from '../motion/gatewayClient';
import { useAccountSummary } from '../motion/AccountSettings';
import { openEntitlementModal, useCloudWebMode } from '../motion/entitlementModalBus';
import { resolveTemplateAttribution, type ActiveTemplateIds } from '../motion/entitlementAttribution';
import { currentReturnToPath } from '../motion/authRecoveryStore';
import { newCampaignEntryId } from '../motion/campaignAttribution';
import { reportEntitlementRefresh } from '../motion/pageTracking';
import { notifyProvidersChanged } from '../motion/useProviderDirectory';
import { accountHandoffReducer, planMediaEntitlement, type AccountHandoffState } from './accountHandoff';
import { subscribeRejectedDraftReady } from './rejectedChatDraft';

export type AccountHandoffResume = (card: SuperAgentActionCard, account: { plan?: string; key: string; submission?: ChatSubmission }) => void | Promise<unknown>;
// Allow the full 15-minute device authorization window, matching the gateway's backstop.
const LOGIN_TIMEOUT = 16 * 60_000;
const UPGRADE_TIMEOUT = 20 * 60_000;

// The conversation stream unmounts while the preview is expanded. In-flight handoffs live here, keyed by
// chat + turn + card (gateway card ids repeat across turns and chats), so a remounted card picks up its
// pending request, polling and deadline instead of falling back to idle; resumes stay once per key.
type HandoffSession = { submission?: ChatSubmission; state: AccountHandoffState; entryId: string; deadline: number; plansEntryId: string | null };

/**
 * Same touchpoint hook ids as the commercialization gates (#24), so one funnel covers these cards. Publish sign-in
 * cards reuse the Cloud Share hooks of the publish popover (game_publish_signin for games, cloud_share_signin otherwise).
 */
export function accountHandoffHookId(card: Pick<SuperAgentActionCard, 'kind' | 'targetKind'>) {
  if (card.kind === 'web_publish_sign_in') return card.targetKind === 'game' ? 'game_publish_signin' as const : 'cloud_share_signin' as const;
  return card.kind === 'sign_in' ? 'studio_generate' as const : 'studio_free_gate' as const;
}
const sessions = new Map<string, HandoffSession>();
// One continuation per key, shared by every mount: in flight or succeeded. A failed one is removed so Retry re-sends.
const resumeRuns = new Map<string, Promise<void>>();
/** Forget in-flight handoffs and resumed cards when the account is released. */
export function resetAccountHandoffSessions() { sessions.clear(); resumeRuns.clear(); }
function persisted(state: AccountHandoffState) {
  return ['starting', 'signed_in', 'authorizing', 'opening_plan', 'awaiting_upgrade', 'failed'].includes(state.status);
}

export function useAccountHandoff(
  card: SuperAgentActionCard,
  onResume?: AccountHandoffResume,
  handoffKey = card.id,
  templateContext?: ActiveTemplateIds,
  studioId = 'game',
) {
  const cloud = useCloudWebMode();
  const lifetime = useAccountLifetime(resetAccountHandoffSessions);
  const { refresh: refreshAccount } = useAccountSummary({ eager: false });
  const readAccount = useCallback(async (billing = false) => {
    if (!cloud) return gatewayRequest<AccountSummary>('settings/account' + (billing ? '?refresh=true' : ''));
    return refreshAccount(billing);
  }, [cloud, refreshAccount]);
  const [state, setState] = useState<AccountHandoffState>({ status: 'idle' });
  const [alreadySignedIn, setAlreadySignedIn] = useState(false);
  // Signed in on Free/Go at mount: an upgrade card can go straight to the pricing link.
  const [signedInForPlans, setSignedInForPlans] = useState(false);
  const [entryIdState, setEntryIdState] = useState('');
  const attempts = useRef(0);
  // entry_id carried by the pricing link the user last opened; its checkout-return refresh reports this id.
  const plansEntryId = useRef<string | null>(null);
  const hookId = useRef(accountHandoffHookId(card));
  hookId.current = accountHandoffHookId(card);
  // Publishing only needs a signed-in account: plan entitlement never applies to publish sign-in cards.
  const signInOnly = card.kind === 'web_publish_sign_in';
  const current = useRef(state);
  const mounted = useRef(false);
  const generation = useRef(0);
  const entryId = useRef('');
  const deadline = useRef(0);
  const key = useRef(handoffKey);
  key.current = handoffKey;
  const submission = useRef<ChatSubmission | undefined>(undefined);
  const resume = useRef(onResume);
  resume.current = onResume;
  const templateContextRef = useRef(templateContext);
  templateContextRef.current = templateContext;
  const studioIdRef = useRef(studioId);
  studioIdRef.current = studioId;
  const polling = useRef<object | null>(null);
  const cancellation = useRef<Promise<unknown> | null>(null);

  const transition = useCallback((next: AccountHandoffState) => {
    if (!mounted.current) return;
    current.current = next;
    setState(next);
    // A pricing link already used keeps its id; the next one the card renders gets a fresh entry_id.
    if (next.status === 'failed' && next.phase === 'upgrade' && plansEntryId.current === entryId.current) {
      entryId.current = newCampaignEntryId();
      setEntryIdState(entryId.current);
    }
    if (persisted(next)) sessions.set(key.current, { submission: submission.current, state: next, entryId: entryId.current, deadline: deadline.current, plansEntryId: plansEntryId.current });
    else sessions.delete(key.current);
  }, []);
  const isCurrent = useCallback((run: number) => !lifetime?.aborted && mounted.current && generation.current === run, [lifetime]);
  // Right after sign-in the connector may report signed-in before its first billing read lands (no plan yet).
  // Read once with refresh so Free/Go accounts are not mistaken for "unknown plan" and resumed without the plans page.
  const withPlan = useCallback(async (summary: AccountSummary) => (
    !signInOnly && summary.state === 'signed-in' && !summary.billingUnavailable && !summary.plan
      ? (await readAccount(true).catch(() => undefined)) ?? summary
      : summary
  ), [readAccount, signInOnly]);
  const notify = useCallback(() => {
    notifyProvidersChanged();
    // A hosted read already publishes identity changes. A second notification
    // would invalidate the same chat and clear the user's unrelated draft.
    if (!cloud || !submission.current?.binding.owner) notifyAccountChanged();
  }, [cloud]);

  // Confirms the local sign-in, then lets the reducer pick resume / plans / polling. The login POST is
  // idempotent, so a remounted card whose start step was cut short simply runs it again with the same entryId.
  const runStart = useCallback(async (run: number) => {
    try {
      await cancellation.current;
      if (!isCurrent(run)) return;
      let summary = await readAccount();
      if (!isCurrent(run)) return;
      const resolvedTpl = resolveTemplateAttribution(templateContextRef.current);
      if (cloud && summary?.state !== 'signed-in') {
        transition({ status: 'idle' });
        openEntitlementModal({
          mode: 'guest',
          hookId: 'studio_generate',
          entryId: entryId.current,
          returnTo: currentReturnToPath(),
          attribution: {
            studioId: studioIdRef.current,
            ...(resolvedTpl?.gameId ? { gameId: resolvedTpl.gameId } : {}),
            ...(resolvedTpl?.templateId ? { templateId: resolvedTpl.templateId } : {}),
            ...(resolvedTpl?.hubId ? { hubId: resolvedTpl.hubId } : {}),
            ...(resolvedTpl?.skillId ? { skillId: resolvedTpl.skillId } : {}),
          },
        });
        return;
      }
      if (!summary || summary.state !== 'signed-in') {
        summary = await gatewayRequest<AccountSummary>('settings/account/login', 'POST', {
          hookId: hookId.current,
          entryId: entryId.current,
          studioId: studioIdRef.current,
          ...(resolvedTpl?.gameId ? { gameId: resolvedTpl.gameId } : {}),
          ...(resolvedTpl?.templateId ? { templateId: resolvedTpl.templateId } : {}),
          ...(resolvedTpl?.hubId ? { hubId: resolvedTpl.hubId } : {}),
          ...(resolvedTpl?.skillId ? { skillId: resolvedTpl.skillId } : {}),
        });
      }
      if (!isCurrent(run)) return;
      summary = await withPlan(summary);
      if (!isCurrent(run)) return;
      if (summary.state === 'signed-in') notify();
      const next = accountHandoffReducer({ status: 'starting' }, summary, { signInOnly });
      transition(next);
    } catch (error) {
      if (isCurrent(run)) transition({ status: 'failed', reason: 'start_failed', message: error instanceof Error ? error.message : undefined });
    }
  }, [cloud, isCurrent, notify, readAccount, signInOnly, transition, withPlan]);

  useEffect(() => {
    mounted.current = true;
    const run = ++generation.current;
    const saved = sessions.get(handoffKey);
    submission.current = saved?.submission;
    if (saved) {
      entryId.current = saved.entryId;
      deadline.current = saved.deadline;
      plansEntryId.current = saved.plansEntryId;
      attempts.current = 1;
      setEntryIdState(saved.entryId);
      const restored: AccountHandoffState = saved.state.status === 'signed_in' ? { status: 'starting' } : saved.state;
      current.current = restored;
      setState(restored);
      if (restored.status === 'starting') void runStart(run);
      return () => { mounted.current = false; generation.current++; };
    }
    current.current = { status: 'idle' };
    setState(current.current);
    setAlreadySignedIn(false);
    setSignedInForPlans(false);
    entryId.current = newCampaignEntryId();
    attempts.current = 0;
    setEntryIdState(entryId.current);
    // A restored card never resumes by itself. Its initial read only changes the idle CTA.
    void readAccount().then(summary => {
      if (summary && isCurrent(run) && current.current.status === 'idle') {
        if (hasCardRetry(handoffKey)) {
          submission.current = captureChatSubmission();
          transition({ status: 'failed', reason: 'continue_failed', plan: summary.plan });
          return;
        }
        if (signInOnly) { setAlreadySignedIn(summary.state === 'signed-in'); return; }
        const signedIn = summary.state === 'signed-in' && !summary.billingUnavailable;
        setAlreadySignedIn(signedIn && planMediaEntitlement(summary.plan) === 'included');
        setSignedInForPlans(signedIn && planMediaEntitlement(summary.plan) === 'not-included');
      }
    }).catch(() => {});
    return () => { mounted.current = false; generation.current++; };
  }, [handoffKey, isCurrent, readAccount, runStart, signInOnly, transition]);

  const start = useCallback(async (target: SuperAgentActionCard = card) => {
    if (!mounted.current || !['idle', 'failed'].includes(current.current.status)) return;
    const previous = current.current;
    if (previous.status === 'failed' && previous.reason === 'continue_failed' && submission.current) {
      if (!canRetryCard(submission.current)) return;
      submission.current = manualSubmission(submission.current) ?? captureChatSubmission();
      transition({ status: 'resuming', plan: previous.plan });
      return;
    }
    submission.current ??= captureChatSubmission();
    const reopenPlans = previous.status === 'failed' && previous.phase === 'upgrade';
    const run = ++generation.current;
    polling.current = null;
    // Checkout failures go back to the plans CTA. Everything else (including upgrade cards) first confirms the
    // local sign-in: a web checkout cannot sign the local connector in, so a signed-out upgrade card signs in first.
    if (reopenPlans) {
      transition({ status: 'opening_plan' });
      return;
    }
    deadline.current = Date.now() + LOGIN_TIMEOUT;
    transition({ status: 'starting' });
    await runStart(run);
  }, [card, runStart, transition]);

  const refresh = useCallback(async () => {
    const previous = current.current;
    const upgrade = previous.status === 'awaiting_upgrade' || (previous.status === 'failed' && previous.phase === 'upgrade');
    if (previous.status !== 'authorizing' && !upgrade) return;
    if (polling.current) return;
    const request = {};
    polling.current = request;
    const run = generation.current;
    try {
      let summary = await readAccount(upgrade);
      if (!summary || !isCurrent(run) || current.current.status !== previous.status) return;
      if (!upgrade) summary = await withPlan(summary);
      if (!isCurrent(run) || current.current.status !== previous.status) return;
      const next = accountHandoffReducer(current.current, summary, { signInOnly });
      if (summary.state === 'signed-in' && (previous.status === 'authorizing' || next.status === 'resuming')) notify();
      if (upgrade && next.status === 'resuming') reportEntitlementRefresh('creative_studio', hookId.current, plansEntryId.current ?? entryId.current, 'success', true);
      if (next.status === 'opening_plan') deadline.current = Date.now() + UPGRADE_TIMEOUT;
      transition(next);
    } catch {
      // Transient read failures do not cancel an otherwise valid browser handoff; the deadline still applies.
    } finally {
      if (polling.current === request) polling.current = null;
    }
  }, [isCurrent, notify, readAccount, signInOnly, transition, withPlan]);

  // The pricing link is opened by the card's own anchor (a user gesture, so popup blockers allow it).
  // That click starts the upgrade wait; detection then polls the local account like the checkout-return refresh.
  const openPlans = useCallback((planUrl: string) => {
    const status = current.current.status;
    const upgradeFailed = status === 'failed' && (current.current as { phase?: string }).phase === 'upgrade';
    if (lifetime?.aborted || !mounted.current || !(status === 'opening_plan' || status === 'idle' || upgradeFailed)) return;
    ++generation.current;
    polling.current = null;
    submission.current ??= captureChatSubmission();
    deadline.current = Date.now() + UPGRADE_TIMEOUT;
    plansEntryId.current = entryId.current;
    attempts.current++;
    transition({ status: 'awaiting_upgrade', planUrl });
  }, [lifetime, transition]);

  useEffect(() => {
    const login = state.status === 'starting' || state.status === 'authorizing';
    const upgrade = state.status === 'awaiting_upgrade';
    if (!login && !upgrade) return;
    const run = generation.current;
    const timer = window.setTimeout(() => {
      if (!isCurrent(run)) return;
      const status = current.current.status;
      if (login ? status !== 'starting' && status !== 'authorizing' : status !== 'awaiting_upgrade') return;
      generation.current++;
      polling.current = null;
      // The gateway owns connector expiry and cleanup. Only an explicit Cancel action reports an app cancellation.
      transition({ status: 'failed', reason: 'timeout', phase: upgrade ? 'upgrade' : 'sign_in' });
    }, Math.max(0, deadline.current - Date.now()));
    return () => window.clearTimeout(timer);
  }, [state.status, isCurrent, transition]);

  useEffect(() => {
    if (state.status !== 'authorizing' && state.status !== 'awaiting_upgrade') return;
    const timer = window.setInterval(() => void refresh(), state.status === 'authorizing' ? 2_000 : 5_000);
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    const onFocus = () => void refresh();
    if (state.status === 'awaiting_upgrade') {
      window.addEventListener('focus', onFocus);
      document.addEventListener('visibilitychange', onVisible);
    }
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [state.status, refresh]);

  useEffect(() => {
    if (state.status !== 'resuming' || (lifetime && current.current !== state)) return;
    const run = generation.current;
    const resumeKey = key.current;
    const draft = submission.current;
    let runOnce = resumeRuns.get(resumeKey);
    if (!runOnce) {
      // Reserved before the callback runs (Strict Mode, remounts). It still runs if this mount goes away first;
      // the workspace's stable requestId keeps a re-send idempotent.
      runOnce = Promise.resolve().then(() => lifetime?.aborted ? undefined : resume.current?.(card, { plan: state.plan, key: resumeKey, ...(draft && { submission: draft }) })).then(() => undefined);
      resumeRuns.set(resumeKey, runOnce);
      runOnce.catch(() => { if (resumeRuns.get(resumeKey) === runOnce) resumeRuns.delete(resumeKey); });
    }
    runOnce.then(() => {
      clearCardRetry(resumeKey);
      if (isCurrent(run)) transition({ status: 'done' });
    }, error => {
      // Signed in fine; only the follow-up send failed. Retry re-sends the same continuation.
      if (isCurrent(run)) transition({ status: 'failed', reason: 'continue_failed', plan: state.plan, message: error instanceof Error ? error.message : undefined });
    });
  }, [state, card, isCurrent, lifetime, transition]);

  const cancel = useCallback(async () => {
    if (current.current.status !== 'authorizing') return;
    const run = ++generation.current;
    polling.current = null;
    // Ignore a poll already in flight while the connector cancels the attempt.
    transition({ status: 'idle' });
    cancellation.current = gatewayRequest('settings/account/cancel', 'POST').catch(() => {});
    await cancellation.current;
    if (isCurrent(run)) setAlreadySignedIn(false);
  }, [isCurrent, transition]);

  /** One entry_id per click: the first click reuses the id its exposure was reported with; later clicks get a new one. */
  const beginAttempt = useCallback(() => {
    if (attempts.current++ > 0) {
      entryId.current = newCampaignEntryId();
      setEntryIdState(entryId.current);
    }
    return entryId.current;
  }, []);

  return {
    state, alreadySignedIn, signedInForPlans, entryId: entryIdState, hookId: hookId.current,
    beginAttempt, start, retry: () => start(card), cancel, refresh, openPlans,
  };
}

export function useDraftRecovery(
  active: boolean,
  scope: string,
  seed: unknown,
  composerRef: RefObject<ConversationPromptEditorHandle | null>,
  attachmentsRef: RefObject<SuperAgentResourceAttachment[]>,
  setText: (text: string) => void,
  restoreAccount: () => boolean,
) {
  const ownerEpoch = getPrivateAccountLeaveEpoch();
  const [publication, refresh] = useState(0);
  const restore = useEffectEvent((epoch: number) => {
    // A change notification can precede the editor reset. Let the new scope handle recovery.
    if (!active || epoch !== getPrivateAccountLeaveEpoch()) return;
    const editor = composerRef.current;
    if (!editor || editor.getSnapshot().text || attachmentsRef.current.length || restoreAccount() || seed) return;
    takeWorkspaceRetry(text => {
      editor.setStructuredContent(text, [], [], { resetHistory: true });
      if (editor.getSnapshot().text !== text) return false;
      setText(text);
      return true;
    });
  });
  useEffect(() => {
    if (!active) return;
    const attempt = () => refresh(n => n + 1);
    const offBound = onceChatAccountBound(attempt);
    const offChanged = subscribeAccountChanged(attempt);
    const offDraft = subscribeRejectedDraftReady(attempt);
    return () => { offBound(); offChanged(); offDraft(); };
    // A new waiting draft needs a listener for the verification running now.
  }, [active, scope, ownerEpoch, publication]);
  useEffect(() => { restore(ownerEpoch); }, [active, seed, scope, ownerEpoch, publication]);
  return publication;
}
