import { workspaceRetryKey } from '../../../../../shared/chat-submission.ts';
import { useState, useSyncExternalStore } from 'react';
import { gameAccount, reportAuthFailure } from './index.ts';
import { getGameHost } from '../binding.ts';
import { draftKey, hasWorkspaceIntent, readDraft } from './draft.ts';
import type { GameAccount } from './session.ts';

// The mounted gateway does not serve model catalog requests.
export const modelCatalogAvailable = false;
// The shell verifies the owner. Mounted Game never installs Studio's fetch guard.
export const privateSessionEnabled = () => false;
export const captureChatSubmission = () => gameAccount().captureChatSubmission();

export function onceChatAccountBound(listener: () => void) {
  const account = gameAccount();
  // The composer already checked the initial snapshot. Only wait if the host has no owner yet.
  if (account.owner()) return () => {};
  const off = account.subscribeView(() => {
    if (!account.owner()) return;
    off();
    listener();
  });
  return off;
}

function hint(account: GameAccount) {
  const { state } = account.read();
  if (state === 'signed-in') return 'authenticated';
  if (state === 'unavailable') return 'unknown';
  return 'guest';
}

export const getCloudAuthHint = () => hint(gameAccount());
export const isKnownCloudGuest = () => getCloudAuthHint() === 'guest';
export const getCachedCloudDisklessMode = () => gameAccount().diskless();
export const useCloudDisklessMode = getCachedCloudDisklessMode;

export function subscribeCloudAuthHint(listener: (value: ReturnType<typeof hint>) => void) {
  const account = gameAccount();
  let previous = hint(account);
  return account.subscribeView(() => {
    const next = hint(account);
    if (next === previous) return;
    previous = next;
    listener(next);
  });
}

export function subscribeCloudDisklessMode(listener: (cloud: boolean) => void) {
  const account = gameAccount();
  return account.subscribe(() => listener(account.diskless()));
}

export function retryGameSession(account: GameAccount) {
  return account.refresh(true).then(next => {
    if (next.state === 'unavailable') account.unavailable('sign-in');
  }, account.failureHandler('sign-in'));
}

export function useGameSessionRetry() {
  const account = gameAccount();
  const unavailable = useSyncExternalStore(account.subscribeView, () => account.read().state === 'unavailable');
  const [pending, setPending] = useState(false);
  if (!unavailable) return null;
  return {
    pending,
    retry() {
      if (pending) return;
      setPending(true);
      void retryGameSession(account).finally(() => setPending(false));
    },
  };
}

// The shell owns navigation and already consults the mounted Game leave guard.
export function useGameDraftGuard(_hasUnsavedInput: boolean): void {}

// The surrounding product owns sign-out.
export function useUnsentContent(_check: () => boolean): void {}

function subscribeDraft(listener: () => void) {
  return getGameHost().storage.subscribe('session', ({ key }) => {
    if (key === draftKey || key === workspaceRetryKey || key === null) listener();
  });
}

export function useWorkspaceIntent() {
  return useSyncExternalStore(subscribeDraft, hasWorkspaceIntent);
}

export function useGameDraftReady() {
  return useSyncExternalStore(subscribeDraft, readDraft) !== null;
}

export function useGameBillingAvailable() {
  const account = gameAccount();
  return useSyncExternalStore(account.subscribeView, () => account.billing.read().available);
}

export function useIsKnownCloudGuest() {
  const account = gameAccount();
  return useSyncExternalStore(account.subscribeView, () => hint(account) === 'guest');
}

export function useCloudAccountEpoch() {
  const account = gameAccount();
  return useSyncExternalStore(account.subscribe, account.epoch);
}

export const usePrivateCacheEpoch = useCloudAccountEpoch;

export function markHostedAccountSignedOut() {
  void gameAccount().invalidate();
  void reportAuthFailure({ status: 401, code: 'auth_required' });
}

export function useAccountSummary(options?: { eager?: boolean; enabled?: boolean }) {
  const store = gameAccount();
  // The mount primes one shared snapshot before loading Studio. Reads and sign-in requests
  // publish it at the source, so a late legacy setter cannot overwrite a newer identity.
  const account = useSyncExternalStore(store.subscribeView, store.read, store.read);
  return {
    account: options?.enabled === false ? null : account,
    error: account.state === 'unavailable',
    refresh: store.refresh,
    setAccount(value: typeof account) {
      if (value === store.read()) store.notify();
    },
  };
}
