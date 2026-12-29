import { captureChatSubmission as capture, owners } from './chatOwnerBinding';
import { getPrivateStorageEpoch, getPrivateSwrIdentity, isCurrentPrivateStorageEpoch } from './swrCache';
import type { ChatOwner } from '../../../shared/chat-submission';
import type { CloudAccountSummary } from './cloudAccountTypes';

async function resolveOwner(observed?: () => ChatOwner | undefined) {
  const { readHostedAccountSummary } = await import('./AccountSettings');
  let account: CloudAccountSummary;
  try {
    account = await readHostedAccountSummary(false, true);
  } catch {
    // Auto-send cannot borrow a page identity published after the click.
    if (!observed) return;
    // A retry can refresh the account cache, but cannot prove who clicked before the failure.
    const original = observed();
    await readHostedAccountSummary(false, true).catch(() => {
      console.warn('Could not refresh the account after a failed chat identity read');
    });
    return original;
  }
  if (account?.state === 'signed-in' && account.userId && account.activeWorkspace?.id) {
    return { user: account.userId, workspace: account.activeWorkspace.id };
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

export function captureChatSubmission(observeOnly = false) {
  return capture(observeOnly, resolveOwner);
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
  return capture(false, () => resolveOwner());
}

// Attach the owner to a request without including private state in the gateway JSON.
export const generationSubmission = Symbol('generationSubmission');
