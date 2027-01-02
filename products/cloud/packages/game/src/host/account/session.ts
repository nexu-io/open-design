import { createChatOwners, type ChatSubmission } from '../../../../../shared/chat-submission.ts';
import type { HostInvokeResult, SessionAccount, SignInRequest } from '@opendesignai/contracts';
import type { AccountSummary } from '../../../../../shared/provider-directory.ts';
import type { GameHost, Off } from '../types.ts';
import { createSignIn } from './signIn.ts';
import { createBilling } from '../billing/summary.ts';

type Problem = 'billing' | 'sign-in';
/**
 * chrome@1 1.1 signs in through a window and resolves once the shell has the new session.
 * The shell replays nothing: the caller resumes its own in-memory action.
 */
export type PopupSignIn = (
  request: Pick<SignInRequest, 'mode' | 'returnTo' | 'hookId' | 'entryId'>,
  signal: AbortSignal,
) => Promise<HostInvokeResult<{ started: boolean }>>;

type AccountHost = Pick<GameHost, 'session' | 'billing' | 'chrome' | 'basePath' | 'signal'> & {
  billingEnabled?: boolean;
  signInChrome?: (signal: AbortSignal) => GameHost['chrome'];
  /** Present only when the shell offers window sign-in. */
  popupSignIn?: PopupSignIn;
  billingReturn?: boolean;
  onUnavailable: (problem: Problem) => void;
};

function ownerOf(account: SessionAccount) {
  if (account.state !== 'signed-in' || !account.user?.id) return null;
  return JSON.stringify([account.user.id, account.workspace?.id ?? null]);
}

function normalize(account: SessionAccount): SessionAccount {
  if (ownerOf(account)) return account;
  if (account.state === 'signed-out' || account.state === 'reauth-required') return { state: account.state };
  return { state: 'unavailable' };
}

export async function createGameAccount(host: AccountHost) {
  const { signal, basePath, session } = host;
  signal.throwIfAborted();
  let account: SessionAccount = { state: 'unavailable' };
  let snapshot: AccountSummary = { state: 'unavailable', consoleUrl: basePath };
  const owners = createChatOwners();
  // A click can precede enqueue by an upload or a route change. Never renew its lifetime on requeue.
  const clicks = new WeakMap<ChatSubmission['binding'], AbortSignal>();
  let epoch = 0;
  let revision = 0;
  let workspaceVersion = 0;
  let lifetime = new AbortController();
  let publishSession = new AbortController();
  const listeners = new Set<() => void>();
  const notifications = new Set<() => void>();
  const views = new Set<() => void>();
  const unavailable = (problem: Problem) => {
    if (!signal.aborted) host.onUnavailable(problem);
  };
  function failureHandler(problem: Problem) {
    const current = epoch;
    const scope = lifetime.signal;
    return (error: unknown) => {
      if (current !== epoch || scope.aborted || (error instanceof DOMException && error.name === 'AbortError')) return;
      unavailable(problem);
    };
  }
  const billing = createBilling(host, publish);
  const signIn = createSignIn(host, {
    changed() { revision++; publish(); },
    confirm: (next, cancelled) => apply(next, false, cancelled ? 'cancelled' : 'event'),
  });

  function subscribeTo(set: Set<() => void>, listener: () => void): Off {
    signal.throwIfAborted();
    set.add(listener);
    return () => { set.delete(listener); };
  }

  function publish(switched = false) {
    const { plan, balance, quota, available } = billing.read();
    const signedIn = account.state === 'signed-in';
    const signInEntryId = signIn.entryId();
    snapshot = {
      state: signInEntryId && !signedIn ? 'authorizing' : account.state,
      consoleUrl: basePath,
      ...(signInEntryId && { signInEntryId }),
      ...(signedIn && {
        user: { name: account.user?.name, email: account.user?.email },
        billingUnavailable: billing.loading() ? undefined : !available,
        plan, balance,
        quota: quota && { kind: quota.window, remainingPercent: quota.remainingPercent, resetsAt: quota.resetsAt },
      }),
    };
    // Invalidate private stores before a view or a replay callback reads the new owner.
    if (switched) listeners.forEach(listener => listener());
    views.forEach(listener => listener());
  }

  function notify() {
    notifications.forEach(listener => listener());
  }

  async function apply(next: SessionAccount, forceBilling: boolean, source: 'read' | 'event' | 'cancelled' = 'read') {
    // A fast account event can race the shell's permission to start. Do not publish
    // or replay guest work until the shell has accepted this particular request.
    const previous = account;
    const previousOwner = ownerOf(previous);
    const nextOwner = ownerOf(next);
    const confirmsLogin = nextOwner && (!previousOwner || (source === 'event' && nextOwner === previousOwner));
    if (confirmsLogin && signIn.deferConfirmation(next, ownerOf)) return;
    account = normalize(next);
    const switched = previousOwner !== nextOwner || previous.state !== account.state;
    // An unchanged guest read must not retire work that is waiting for the first sign-in.
    if (account.state !== 'unavailable' && (nextOwner || switched)) owners.update(account.user?.id, account.workspace?.id);
    if (switched) {
      // A guest signing in continues the same handoff. Leaving an authenticated scope
      // must release its retained cards, even if the conversation is currently hidden.
      if (previousOwner || source === 'cancelled') {
        const stale = signIn.takeAttempt();
        if (stale) void signIn.clearIntent(stale.intent).catch(() => {
          console.warn('Could not clear expired Game sign-in intent');
        });
        workspaceVersion++;
        lifetime.abort();
        lifetime = new AbortController();
        // A click keeps the lifetime of its binding, so the next click needs a new one.
        owners.renew();
      }
      epoch++;
      billing.reset(account.state === 'signed-in', forceBilling);
    }
    const completed = source === 'event' || (switched && nextOwner) ? signIn.takeAttempt() : undefined;
    if (switched || (completed && account.state === 'signed-in')) {
      publishSession.abort();
      publishSession = new AbortController();
    }
    const current = epoch;
    const summary = (forceBilling || source === 'event') && !switched && nextOwner ? billing.refresh() : billing.loading();
    publish(switched);
    if (switched || source === 'event') notify();
    if (completed) {
      try {
        await signIn.clearIntent(completed.intent);
      } catch {
        console.warn('Could not clear completed Game sign-in intent');
      }
      if (signal.aborted || current !== epoch) return;
      try {
        if (account.state === 'signed-in') await completed.onAuthSuccess?.();
        else completed.onAuthCancel?.();
      } catch {
        console.warn('Game sign-in continuation failed');
      }
    }
    await summary;
  }

  async function readSession(options?: { refresh: boolean }): Promise<SessionAccount> {
    try {
      const result = await session.getAccount(options);
      if (result.ok) return result.data;
    } catch {
      // Keep the composer mounted for retry when the session bridge rejects a read.
      signal.throwIfAborted();
    }
    return { state: 'unavailable' };
  }

  async function refresh(forceBilling = false) {
    signal.throwIfAborted();
    const stamp = ++revision;
    const current = epoch;
    let next = await readSession({ refresh: forceBilling });
    // Retry a transient bridge failure before retiring the signed-in editor and its pending send.
    if (next.state === 'unavailable' && account.state === 'signed-in' && stamp === revision) {
      next = await readSession({ refresh: forceBilling });
    }
    signal.throwIfAborted();
    if (stamp === revision) {
      const applying = apply(next, forceBilling);
      const appliedEpoch = epoch;
      await applying;
      if (epoch !== appliedEpoch) throw new Error('Game account changed');
    } else if (current !== epoch) {
      throw new Error('Game account changed');
    }
    const pending = billing.loading();
    if (pending) {
      const owner = epoch;
      await pending;
      if (owner !== epoch) throw new Error('Game account changed');
    }
    signal.throwIfAborted();
    return snapshot;
  }

  const off = session.on('accountChanged', next => {
    if (signal.aborted) return;
    revision++;
    const failed = failureHandler('sign-in');
    void apply(next, false, 'event').catch(failed);
  });
  function dispose() {
    signal.removeEventListener('abort', dispose);
    off();
    lifetime.abort();
    publishSession.abort();
    signIn.takeAttempt();
    billing.reset(false);
    account = { state: 'unavailable' };
    snapshot = { state: 'unavailable', consoleUrl: basePath };
    listeners.clear();
    views.clear();
    notifications.clear();
  }
  signal.addEventListener('abort', dispose, { once: true });

  try {
    const initial = ++revision;
    const next = await readSession(host.billingReturn ? { refresh: true } : undefined);
    signal.throwIfAborted();
    if (initial === revision) await apply(next, !!host.billingReturn);
    signal.throwIfAborted();
  } catch (error) {
    if (!signal.aborted) dispose();
    throw error;
  }

  return {
    captureChatSubmission() {
      const submission = owners.capture();
      if (!clicks.has(submission.binding)) clicks.set(submission.binding, lifetime.signal);
      return submission;
    },
    ownsChatSubmission(submission: ChatSubmission) {
      const owner = submission.binding.owner;
      return !signal.aborted && clicks.get(submission.binding) === lifetime.signal
        && submission.session === owners.capture().session
        && account.user?.id === owner?.user && account.workspace?.id === owner?.workspace;
    },
    owner: () => ownerOf(account),
    diskless: () => true,
    subscribe: (listener: () => void) => subscribeTo(listeners, listener),
    subscribeView: (listener: () => void) => subscribeTo(views, listener),
    subscribeNotifications: (listener: () => void) => subscribeTo(notifications, listener),
    read: () => snapshot,
    epoch: () => epoch,
    workspaceVersion: () => workspaceVersion,
    lifetime: () => lifetime.signal,
    publishSession: () => publishSession.signal,
    failureHandler,
    invalidate() {
      revision++;
      return apply({ state: 'reauth-required' }, false);
    },
    billing, refresh, login: signIn.login, cancel: signIn.cancel, notify, unavailable,
    popupSignIn: host.popupSignIn,
  } satisfies GameHost['account'] & Record<string, unknown>;
}

export type GameAccount = Awaited<ReturnType<typeof createGameAccount>>;
