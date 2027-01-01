import { captureChatSubmission as capture, owners } from './chatOwnerBinding';
import { getPrivateAccountLeaveEpoch, getPrivateStorageEpoch, getPrivateSwrIdentity, isCurrentPrivateStorageEpoch } from './swrCache';
import type { ChatOwner, ChatSubmission } from '../../../shared/chat-submission';
import type { CloudAccountSummary } from './cloudAccountTypes';

type OwnerHint = Partial<ChatOwner> & { incompleteScope?: string; changed?: boolean };

async function resolveOwner(known: OwnerHint, observed?: () => ChatOwner | undefined, refresh = false) {
  const { readHostedAccountSummary } = await import('./AccountSettings');
  const read = async () => {
    const account = await readHostedAccountSummary(false, !refresh);
    if (account?.state !== 'signed-in' || !account.userId) return;
    // Even an incomplete or background read can rule out a later owner.
    const workspace = account.activeWorkspace?.id;
    if ((known.user && known.user !== account.userId) || (known.workspace && workspace && known.workspace !== workspace)) {
      known.changed = true;
      return;
    }
    known.user = account.userId;
    if (workspace) {
      known.workspace = workspace;
      return { user: account.userId, workspace };
    }
    // privateAccountIdentity uses this placeholder until a workspace is available.
    known.incompleteScope = `${account.userId}:default`;
  };
  try {
    return await read();
  } catch {
    // Auto-send cannot borrow a page identity published after the click.
    if (!observed) return;
    // A retry can refresh the account cache, but cannot prove who clicked before the failure.
    const original = observed();
    await read().catch(() => {
      console.warn('Could not refresh the account after a failed chat identity read');
    });
    return original;
  }
}

const accountBoundListeners = new Set<() => void>();

export function onceChatAccountBound(listener: () => void) {
  // A storage event can publish a new scope before the page has verified it.
  const owner = owners.capture(true).binding.owner;
  if (!owner || getPrivateSwrIdentity() !== `${owner.user}:${owner.workspace ?? ''}`) accountBoundListeners.add(listener);
  return () => { accountBoundListeners.delete(listener); };
}

export function bindChatAccount(account: CloudAccountSummary | null) {
  if (account?.state === 'signed-in') {
    if (!account.userId || !account.activeWorkspace?.id) return;
    owners.update(account.userId, account.activeWorkspace.id);
    // A cold reload can verify the persisted workspace without an account-change event.
    for (const listener of accountBoundListeners) {
      accountBoundListeners.delete(listener);
      listener();
    }
  } else if (!account || account.state === 'signed-out') owners.update();
}

export type StudioSubmission = ChatSubmission & { retryOwner?: () => Promise<ChatOwner | undefined> };

function captureSubmission(observeOnly: boolean, handoff: boolean) {
  const known: OwnerHint = {};
  const submission: StudioSubmission | undefined = capture(observeOnly, observed =>
    resolveOwner(known, handoff ? undefined : observed));
  if (!submission?.initial) return submission;

  // Only a manual upload retry may complete a cold lookup. Keep the selection's
  // lifetime and any partial identity, even if the page has since hydrated.
  const { binding, session } = submission;
  const leave = getPrivateAccountLeaveEpoch();
  const identity = getPrivateSwrIdentity();
  submission.retryOwner = async () => {
    if (known.changed) return;
    const owner = binding.owner ?? await resolveOwner(known, undefined, true);
    const page = capture(true);
    if (!owner || page?.session !== session || page?.binding !== binding) return;
    if (leave !== getPrivateAccountLeaveEpoch() || !isCurrentPrivateStorageEpoch(getPrivateStorageEpoch())) return;
    const matches = (hint: Partial<ChatOwner>) =>
      (!hint.user || hint.user === owner.user) && (!hint.workspace || hint.workspace === owner.workspace);
    if (!matches(known) || (binding.owner && !matches(binding.owner))) return;
    const scope = `${owner.user}:${owner.workspace}`;
    const current = getPrivateSwrIdentity();
    if (identity && identity !== scope) return;
    if (current && current !== scope && current !== known.incompleteScope) return;
    return owner;
  };
  return submission;
}

export function captureChatSubmission(observeOnly = false) {
  return captureSubmission(observeOnly, false);
}

// Resuming an already confirmed action must never trigger another identity read.
export function confirmedSubmission(submission = captureChatSubmission(true)) {
  const owner = submission?.binding.owner;
  if (!submission || !owner?.workspace || getPrivateSwrIdentity() !== `${owner.user}:${owner.workspace}`) return;
  const epoch = getPrivateStorageEpoch();
  return {
    ...submission,
    canDispatch: () => isCurrentPrivateStorageEpoch(epoch) && submission.canDispatch?.(submission) !== false,
  };
}

export function captureHandoffSubmission() {
  return captureSubmission(false, true);
}

export { generationSubmission } from '../../../shared/chat-submission';
