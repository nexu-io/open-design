import { createHash } from 'node:crypto';
import { expect, vi } from 'vitest';
import { beginGuestAction, guestLoginFragment, takeGuestLoginReturn, verifyGuestLoginReturn } from '../src/motion/guestAction';
import { setPrivateSwrIdentity } from '../src/motion/swrCache';
import { readStorage, writeStorage } from '../src/gameHostBoundary/storage';

export const signedIn = { userId: 'user-1', workspaceId: 'ws-1' };
export const account = { user: { id: signedIn.userId }, activeWorkspace: { id: signedIn.workspaceId } };

export function startRedirect(key: string) {
  const entry = crypto.randomUUID();
  beginGuestAction(key, entry);
  prepareRedirect(entry);
}

export async function loginRedirect(key: string) {
  startRedirect(key);
  return completeRedirect();
}

export function prepareRedirect(entry: string) {
  expect(guestLoginFragment(entry)).toMatch(/^#[a-f0-9-]{36}$/);
}

export async function completeRedirect(options: {
  scope?: typeof signedIn; navigation?: NavigationTimingType; wrongId?: boolean; slow?: boolean;
} = {}) {
  const id = readStorage('session', 'om:studio-login-start');
  expect(id).toBeTruthy();
  const transaction = createHash('sha256').update(crypto.randomUUID()).digest('hex');
  const owner = createHash('sha256').update(transaction + ':user-1:ws-1').digest('hex');
  const receipt = JSON.stringify({ id: options.wrongId ? crypto.randomUUID() : id, transaction, owner });
  const action = readStorage('session', 'om:guest-action');
  writeStorage('session', 'om:studio-login-success', receipt);
  const timing = vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: options.navigation ?? 'navigate' } as PerformanceNavigationTiming]);
  try {
    takeGuestLoginReturn();
    const scope = options.scope ?? signedIn;
    setPrivateSwrIdentity(scope);
    // A slow account check opens the page before the owner is known.
    await verifyGuestLoginReturn(options.slow ? null
      : { state: 'signed-in', userId: scope.userId, activeWorkspace: { id: scope.workspaceId } });
    expect(readStorage('session', 'om:studio-login-success')).toBeNull();
  } finally {
    timing.mockRestore();
  }
  return async () => {
    writeStorage('session', 'om:studio-login-success', receipt);
    writeStorage('session', 'om:guest-action', action);
    const navigation = vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: 'navigate' } as PerformanceNavigationTiming]);
    try {
      takeGuestLoginReturn();
      await verifyGuestLoginReturn({ state: 'signed-in', userId: signedIn.userId, activeWorkspace: { id: signedIn.workspaceId } });
    } finally {
      navigation.mockRestore();
    }
  };
}
