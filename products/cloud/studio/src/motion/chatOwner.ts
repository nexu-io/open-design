import { captureChatSubmission as capture, owners } from './chatOwnerBinding';
import {
  getPrivateAccountLeaveEpoch, getPrivateStorageEpoch, getPrivateSwrIdentity,
  isCurrentPrivateStorageEpoch, isWorkspaceHydration, logoutRevision,
} from './swrCache';
import type { ChatOwner, ChatSubmission } from '../../../shared/chat-submission';
import type { CloudAccountSummary } from './cloudAccountTypes';

type OwnerHint = Partial<ChatOwner> & { incompleteScope?: string; changed?: boolean; unreadable?: boolean };

async function resolveOwner(known: OwnerHint, fallback?: (refreshed?: ChatOwner) => ChatOwner | undefined, refresh = false) {
  const { InvalidAccountSummary, readHostedAccountSummary } = await import('./AccountSettings');
  const read = async () => {
    const account = await readHostedAccountSummary(false, !refresh).catch(error => {
      if (!(error instanceof InvalidAccountSummary)) throw error;
      // A malformed success cannot authorize a write, even with a saved workspace.
      known.unreadable = true;
    });
    if (account?.state === 'signed-out') known.changed = true;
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
    if (!fallback) return;
    let refreshed;
    try {
      refreshed = await read();
    } catch {
      console.warn('Could not refresh the account after a failed chat identity read');
      return fallback();
    }
    return refreshed && fallback(refreshed);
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

export type StudioSubmission = ChatSubmission & {
  retryOwner?: () => Promise<ChatOwner | undefined>;
  canRestoreDraft?: () => boolean | 'pending';
  workspaceHydrated?: (owner: ChatOwner) => boolean;
};

function captureSubmission(observeOnly: boolean, handoff: boolean) {
  const known: OwnerHint = {};
  const submission: StudioSubmission | undefined = capture(observeOnly, async () => {
    const owner = await resolveOwner(known, handoff ? undefined : fallback);
    // A returning tab already knows which account the click belonged to.
    if (!identity || !owner || confirmedOwner(owner)) return owner;
    known.changed = true;
  });
  if (!submission?.initial) return submission;

  const { binding, session } = submission;
  const storage = getPrivateStorageEpoch();
  const leave = getPrivateAccountLeaveEpoch();
  const identity = getPrivateSwrIdentity();
  const logout = logoutRevision();
  const stillBound = () => {
    const page = capture(true);
    return page?.session === session && page?.binding === binding;
  };

  // The first bind mutates the click's binding. It can only confirm an identity
  // already present at the click, never supply a missing one after a failed read.
  function fallback(refreshed?: ChatOwner) {
    const owner = binding.owner ?? refreshed;
    if (!owner?.workspace || !stillBound() || !isCurrentPrivateStorageEpoch(storage) || logout !== logoutRevision()) return;
    if (identity !== `${owner.user}:${owner.workspace}` || owner.workspace === 'default') return;
    if (refreshed && (refreshed.user !== owner.user || refreshed.workspace !== owner.workspace)) return;
    return owner;
  }

  // A background read can rule out restoring a draft even when it could not authorize the send.
  submission.canRestoreDraft = () => {
    if (known.changed) return false;
    const owner = binding.owner;
    if (!owner) {
      if (!stillBound() || !isCurrentPrivateStorageEpoch(storage) || logout !== logoutRevision()) return false;
      return known.unreadable ? 'pending' : true;
    }
    return getPrivateSwrIdentity() === `${owner.user}:${owner.workspace}` && !!confirmedOwner(owner);
  };

  // Only a manual upload retry may complete a cold lookup.
  submission.retryOwner = async () => {
    if (known.changed) return;
    return confirmedOwner(binding.owner ?? await resolveOwner(known, undefined, true));
  };

  // Only the first transition from this user's placeholder to a real workspace
  // may cross a leave epoch. A different workspace and back must still fail.
  function workspaceHydrated(owner: ChatOwner) {
    return (!identity || identity === `${owner.user}:default`)
      && getPrivateSwrIdentity() === `${owner.user}:${owner.workspace}`
      && getPrivateAccountLeaveEpoch() <= leave + 1
      && isWorkspaceHydration(storage + (identity ? 1 : 2), logout);
  }
  submission.workspaceHydrated = owner => workspaceHydrated(owner) && stillBound()
    && isCurrentPrivateStorageEpoch(getPrivateStorageEpoch());

  function confirmedOwner(owner?: ChatOwner) {
    if (!owner || !stillBound() || !isCurrentPrivateStorageEpoch(getPrivateStorageEpoch())) return;
    const matches = (hint: Partial<ChatOwner>) =>
      (!hint.user || hint.user === owner.user) && (!hint.workspace || hint.workspace === owner.workspace);
    if (!matches(known) || (binding.owner && !matches(binding.owner))) return;
    if (workspaceHydrated(owner)) return owner;
    if (getPrivateAccountLeaveEpoch() !== leave || logout !== logoutRevision()) return;
    const scope = `${owner.user}:${owner.workspace}`;
    const current = getPrivateSwrIdentity();
    if (identity === `${owner.user}:default` && current === identity) return owner;
    if (identity && identity !== scope) return;
    if (current && current !== scope && current !== known.incompleteScope) return;
    return owner;
  }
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
