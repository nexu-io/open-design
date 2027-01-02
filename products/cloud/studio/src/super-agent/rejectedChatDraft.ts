import { isAuthenticatedSummary } from '../motion/authenticatedSummary';
import { currentReturnToPath } from '../motion/authRecoveryStore';
import { captureChatSubmission } from '../motion/chatOwner';
import type { CloudSummaryApiResponse } from '../motion/cloudAccountTypes';
import { gatewayRequest } from '../motion/gatewayClient';
import { getPrivateAccountLeaveEpoch, getPrivateStorageEpoch, getPrivateSwrIdentity, isCurrentPrivateStorageEpoch } from '../motion/swrCache';
import type { ChatOwner, ChatSubmission } from '../../../shared/chat-submission';
import type { SuperAgentPromptSegment, SuperAgentQueuedMessage, SuperAgentTurnInput } from '../../../shared/super-agent';
import { mayHaveStarted } from './chatSend';
import { draftStatus, expiredHandoff } from './composerDraft';
import type { SuperAgentDraftSeed } from './optimisticHandoff';

type Draft = Omit<SuperAgentDraftSeed, 'id'> & {
  queueId?: string;
  segments?: SuperAgentPromptSegment[];
  workingDir?: string;
};
type Held = { draft: Draft; revision: number; expires: number; verifiedEpoch?: number };

// Never serialize rejected text, instructions or attachment references into another account's storage.
const held = new WeakMap<NonNullable<ChatSubmission['session']>, Map<string, Held>>();
const listeners = new Set<() => void>();

// Keep submitted drafts in memory across editor mounts until the user sends or edits them.
export type WaitingDraft = { route: string; task?: symbol; seed: Draft; editingQueuedId?: string | null };
const waiting = new WeakMap<NonNullable<ChatSubmission['session']>, WaitingDraft[]>();

export function waitForDraftOwner(route: string, seed: Draft, task?: symbol, editingQueuedId?: string | null) {
  const session = seed.submission?.session;
  if (!session || expiredHandoff(seed.submission)) return;
  const drafts = waiting.get(session) ?? [];
  const draft = { route, task, seed, editingQueuedId };
  if (seed.retryTurn) drafts.unshift(draft);
  else drafts.push(draft);
  waiting.set(session, drafts);
  for (const listener of listeners) listener();
}

function waitingDrafts() {
  const session = captureChatSubmission(true)?.session;
  return session && waiting.get(session);
}

export function moveWaitingDrafts(from: string, to: string, task?: symbol) {
  for (const draft of waitingDrafts() ?? []) {
    // A lost create response must retry on Home, even if a newer prompt created another chat.
    if (draft.route === from && (!task || draft.task === task) && !draft.seed.retryTurn) draft.route = to;
  }
}

export function removeWaitingDraft(draft: WaitingDraft) {
  const drafts = waitingDrafts();
  if (!drafts) return;
  const index = drafts.indexOf(draft);
  if (index >= 0) drafts.splice(index, 1);
}

function waitingStatus(draft: WaitingDraft, route: string) {
  const submission = draft.seed.submission;
  // A verified retry can share a session with another workspace.
  return submission?.unconfirmed ? draftStatus(submission)
    : currentDraftScope(route)?.submission.binding === submission?.binding;
}

export function canSendWaitingDraft(draft: WaitingDraft, route: string) {
  return Boolean(waitingDrafts()?.includes(draft)) && waitingStatus(draft, route) === true;
}

export function peekWaitingDraft(route: string, task?: symbol) {
  const drafts = waitingDrafts();
  if (!drafts) return;
  for (let i = 0; i < drafts.length;) {
    const draft = drafts[i];
    const status = waitingStatus(draft, route);
    if (!status) drafts.splice(i, 1);
    else if (draft.route !== route || (task && draft.task !== task)) i++;
    else if (status === 'pending') return;
    else return draft;
  }
}

export function subscribeRejectedDraftReady(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function draftRoute(chatId?: string | null, studio?: string | null) {
  const url = new URL(currentReturnToPath(), 'https://studio.invalid');
  for (const key of [...url.searchParams.keys()]) {
    if (/^utm_/i.test(key)) url.searchParams.delete(key);
  }
  return JSON.stringify([url.pathname, url.searchParams.toString(), url.hash, chatId, studio]);
}

function key(owner: ChatOwner, route: string) {
  return JSON.stringify([owner.user, owner.workspace, route]);
}

function currentDraftScope(route: string) {
  const epoch = getPrivateStorageEpoch();
  const submission = captureChatSubmission(true);
  const owner = submission?.binding.owner;
  const session = submission?.session;
  if (!owner || !session || getPrivateSwrIdentity() !== `${owner.user}:${owner.workspace ?? ''}`
    || !isCurrentPrivateStorageEpoch(epoch)) return;
  return { epoch, submission, session, id: key(owner, route) };
}

// A rejection only rules out this attempt. An earlier response may have been lost after acceptance.
export function turnToRetry(error: unknown, submission: ChatSubmission | undefined, turn?: SuperAgentTurnInput, previous?: SuperAgentTurnInput) {
  if (previous) return previous;
  if (!submission?.unconfirmed && mayHaveStarted(error)) return turn;
}

export function draftForNewWorkspace(draft: Draft): Draft {
  const { requestId, gameBriefRequestId, retryTurn, retryQueue, retryCreate, composerDraft, ...rest } = draft;
  return rest;
}

export function accountMismatch(error: unknown) {
  const conflict = error as { status?: number; code?: string };
  return conflict?.status === 409 && conflict.code === 'DRAFT_OWNER_MISMATCH';
}

// Only the original user can carry a conflict across one workspace change.
// A second departure also covers switching accounts and then returning.
export function workspaceHandoffTarget(error: unknown, submission: ChatSubmission | undefined, ownerEpoch: number) {
  const conflict = error as { status?: number; code?: string; current?: ChatOwner };
  const target = conflict?.current;
  if (conflict?.status !== 409 || conflict.code !== 'DRAFT_WORKSPACE_MISMATCH'
    || !target?.workspace || !target.user || target.user !== submission?.binding.owner?.user
    || getPrivateAccountLeaveEpoch() > ownerEpoch + 1) return;
  const current = captureChatSubmission(true);
  if (current?.session !== submission.session || current?.binding.owner?.user !== target.user) return;
  return target;
}

export function holdRejectedDraft(route: string, draft: Draft, target?: ChatOwner) {
  const owner = target ?? draft.submission?.binding.owner;
  const session = draft.submission?.session;
  if (!owner?.user || !session) return;
  const current = currentDraftScope(route);
  if (target && current?.session === session && current.id === key(target, route)) return current.submission;
  const drafts = held.get(session) ?? new Map<string, Held>();
  const id = key(owner, route);
  drafts.delete(id);
  const saved: Held = { draft, revision: session.revision, expires: Date.now() + 15 * 60_000 };
  drafts.set(id, saved);
  if (drafts.size > 16) drafts.delete(drafts.keys().next().value!);
  held.set(session, drafts);

  // The owner may already have returned before the 409 arrived. Verify this draft
  // with a new read, without publishing a binding or reusing a pre-rejection summary.
  if (target || !owner.workspace || current?.session !== session || current.id !== id) return;
  void gatewayRequest<CloudSummaryApiResponse>('account/summary').then(account => {
    if (!isAuthenticatedSummary(account) || account.user?.id !== owner.user || account.activeWorkspace?.id !== owner.workspace
      || !isCurrentPrivateStorageEpoch(current.epoch) || captureChatSubmission(true)?.session !== session || drafts.get(id) !== saved) return;
    saved.verifiedEpoch = current.epoch;
    for (const listener of listeners) listener();
  }, () => {
    console.warn('Could not verify the account for a rejected chat draft');
  });
}

export function takeRejectedDraft(route: string) {
  const current = currentDraftScope(route);
  if (!current) return;
  const { epoch, submission, session, id } = current;
  const drafts = held.get(session);
  const saved = drafts?.get(id);
  // A stale tab can still show the original user when the server has already rejected that identity.
  if (!saved || (session.revision <= saved.revision && saved.verifiedEpoch !== epoch)) return;
  drafts!.delete(id);
  if (Date.now() < saved.expires) return { ...saved.draft, submission };
}

export function restoreRejectedChatDraft(route: string, queue: SuperAgentQueuedMessage[], actions: {
  applySeed: (draft: Draft) => void;
  edit: (item: SuperAgentQueuedMessage, submission?: ChatSubmission) => void;
  missing: () => void;
}) {
  const saved = takeRejectedDraft(route);
  if (!saved) return false;
  if (!saved.queueId) {
    actions.applySeed(saved);
    return true;
  }
  const item = queue.find(message => message.id === saved.queueId);
  if (item) {
    actions.edit({ ...item, ...saved }, saved.submission);
  } else {
    actions.applySeed({ text: saved.text });
    actions.missing();
  }
  return true;
}
