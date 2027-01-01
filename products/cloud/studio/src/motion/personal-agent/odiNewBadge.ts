import { useSyncExternalStore } from 'react';
import { notifyStorage, readStorage, subscribeStorage, writeStorage } from '../../gameHostBoundary/storage';
import { getPrivateSwrIdentity, subscribePrivateSwrIdentity } from '../swrCache';

function badgeKey() {
  return `odi:first-turn-sent:${getPrivateSwrIdentity() ?? 'local'}`;
}

function subscribe(onChange: () => void) {
  const offIdentity = subscribePrivateSwrIdentity(onChange);
  const offStorage = subscribeStorage('local', ({ key }) => {
    if (key === null || key === badgeKey()) onChange();
  });
  return () => {
    offStorage();
    offIdentity();
  };
}

function newBadgeKey() {
  try {
    const key = badgeKey();
    return readStorage('local', key) === '1' ? null : key;
  } catch {
    // fail-open: keep the normal ready indicator when preferences cannot be read.
    return null;
  }
}

export function useOdiNewBadge() {
  return useSyncExternalStore(subscribe, newBadgeKey, () => null);
}

export function dismissOdiNewBadge() {
  const key = newBadgeKey();
  if (!key) return;
  try {
    writeStorage('local', key, '1');
    notifyStorage('local', key);
  } catch {
    // fail-open: storage restrictions must not turn a successful message into a send error.
  }
}
