import { captureChatSubmission as capture, owners } from './chatOwnerBinding';
import {
  getPrivateStorageEpoch, getPrivateSwrIdentity,
  isCurrentPrivateStorageEpoch, isVerifyingPrivateOwner, isWorkspaceHydration, logoutRevision, subscribePrivateSwrIdentity,
} from './swrCache';
import type { ChatOwner, ChatSubmission } from '../../../shared/chat-submission';
import type { CloudAccountSummary } from './cloudAccountTypes';

type OwnerHint = Partial<ChatOwner> & { changed?: boolean };

async function resolveOwner(known: OwnerHint, fallback?: () => ChatOwner | undefined, refresh = false) {
  const { InvalidAccountSummary, readHostedAccountSummary } = await import('./AccountSettings');
  const matchesUser = (user: string) => {
    if (known.user && known.user !== user) known.changed = true;
    known.user ??= user;
    return !known.changed;
  };
  const read = async () => {
    // An unreadable success cannot authorize a write, even with a saved workspace.
    const account = await readHostedAccountSummary(false, !refresh).catch(error => {
      if (!(error instanceof InvalidAccountSummary)) throw error;
      if (error.userId) matchesUser(error.userId);
    });
    if (account?.state === 'signed-out') known.changed = true;
    if (account?.state !== 'signed-in' || !account.userId) return;
    // Even an incomplete or background read can rule out a later owner.
    const workspace = account.activeWorkspace?.id;
    if (known.workspace && workspace && known.workspace !== workspace) known.changed = true;
    if (!matchesUser(account.userId)) return;
    if (workspace) {
      known.workspace = workspace;
      return { user: account.userId, workspace };
    }
  };
  try {
    return await read();
  } catch {
    if (!fallback) return;
    try {
      if (!await read()) return;
    } catch {
      console.warn('Could not refresh the account after a failed chat identity read');
    }
    return fallback();
  }
}

const accountBoundListeners = new Set<() => void>();
let pendingUser: string | undefined;

export function onceChatAccountBound(listener: () => void) {
  // A storage event can publish a new scope before the page has verified it.
  const owner = owners.capture(true).binding.owner;
  if (!owner || getPrivateSwrIdentity() !== `${owner.user}:${owner.workspace ?? ''}`) {
    accountBoundListeners.add(listener);
  } else if (isVerifyingPrivateOwner()) {
    // The same session can finish verification without binding the account again.
    const stop = subscribePrivateSwrIdentity(() => {
      if (isVerifyingPrivateOwner()) return;
      stop();
      listener();
    });
    return stop;
  }
  return () => { accountBoundListeners.delete(listener); };
}

export function bindChatAccount(account: CloudAccountSummary | null) {
  if (account?.state === 'signed-in') {
    if (!account.userId) return;
    // A user alone can rule out an owner, but cannot authorize a send.
    if (pendingUser && pendingUser !== account.userId) owners.update();
    if (!account.activeWorkspace?.id) {
      const owner = owners.capture(true).binding.owner;
      if (owner?.user === account.userId) return;
      if (owner) owners.update();
      pendingUser = account.userId;
      return;
    }
    pendingUser = undefined;
    owners.update(account.userId, account.activeWorkspace.id);
    // A cold reload can verify the persisted workspace without an account-change event.
    for (const listener of accountBoundListeners) {
      accountBoundListeners.delete(listener);
      listener();
    }
  } else if (!account || account.state === 'signed-out') {
    pendingUser = undefined;
    owners.update();
  }
}

export type StudioSubmission = ChatSubmission & {
  retryOwner?: () => Promise<ChatOwner | undefined>;
  canRestoreDraft?: () => boolean | 'pending';
  workspaceHydrated?: (owner: ChatOwner) => boolean;
};

function captureSubmission(observeOnly: boolean, handoff: boolean) {
  const known: OwnerHint = { user: pendingUser };
  const submission: StudioSubmission | undefined = capture(observeOnly, async () => {
    const owner = await resolveOwner(known, handoff ? undefined : fallback);
    // A returning tab already knows which account the click belonged to.
    if (!identity || !owner || ownerState(owner) === true) return owner;
    known.changed = true;
  });
  if (!submission) return;

  const { binding, session } = submission;
  const identity = getPrivateSwrIdentity();
  // A bound generation can start while the page still has the default workspace.
  if (!submission.initial && (!binding.owner || identity !== `${binding.owner.user}:default`)) return submission;
  const storage = getPrivateStorageEpoch();
  const logout = logoutRevision();

  // After a failed read, a background retry alone must never send the prompt.
  function fallback() {
    const owner = binding.owner;
    if (owner?.workspace && owner.workspace !== 'default' && identity === `${owner.user}:${owner.workspace}`
      && storage === getPrivateStorageEpoch()) return owner;
  }

  // A fresh read can authorize its own request. Only the page binding can reveal a draft.
  function ownerState(candidate?: ChatOwner) {
    const page = capture(true);
    const current = getPrivateStorageEpoch();
    const verifying = isVerifyingPrivateOwner();
    if (known.changed || page?.session !== session || page?.binding !== binding
      || (!verifying && !isCurrentPrivateStorageEpoch(current))) return false;
    const uninterrupted = storage === current ? logout === logoutRevision() : isWorkspaceHydration(storage, logout);
    if (!uninterrupted) return false;
    if (verifying) return 'pending';

    const owner = candidate ?? binding.owner;
    if (!owner?.workspace) return 'pending';
    const matches = (hint: Partial<ChatOwner>) =>
      (!hint.user || hint.user === owner.user) && (!hint.workspace || hint.workspace === owner.workspace);
    if (!matches(known) || (binding.owner && !matches(binding.owner))) return false;

    const scope = `${owner.user}:${owner.workspace}`;
    const live = getPrivateSwrIdentity();
    const compatible = (value: string | null) => !value || value === scope || value === `${owner.user}:default`;
    if (!compatible(identity) || !compatible(live)) return false;
    return !candidate && live !== scope ? 'pending' : true;
  }

  submission.workspaceHydrated = owner => storage !== getPrivateStorageEpoch()
    && getPrivateSwrIdentity() === `${owner.user}:${owner.workspace}` && ownerState(owner) === true;
  if (!submission.initial) return submission;
  submission.canRestoreDraft = () => ownerState();
  submission.retryOwner = async () => {
    if (ownerState() === false) return;
    const owner = binding.owner ?? await resolveOwner(known, undefined, true);
    if (owner && ownerState(owner) === true) return owner;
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
