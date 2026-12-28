export type AccountSwitchAction =
  | { phase: 'start'; via: 'switch' | 'login'; popupAttemptId?: string }
  | { phase: 'callback' }
  | { phase: 'clear' };

// This function also runs verbatim in the nonce-protected OIDC documents, before Studio loads.
export function updateAccountSwitch(
  storageArea: Storage | null,
  target: Window,
  id: string,
  action: AccountSwitchAction,
): void {
  if (!storageArea || !id) return;
  const key = 'om:account-switch-pending';
  try {
    const notify = (oldValue: string | null, newValue: string | null) => {
      target.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue, storageArea }));
    };
    const oldValue = storageArea.getItem(key);
    if (action.phase !== 'start' && oldValue && JSON.parse(oldValue)?.id !== id) return;
    if (action.phase !== 'clear') {
      const via = action.phase === 'start' ? action.via : 'login';
      const newValue = JSON.stringify({ v: 1, id, at: Date.now(), via });
      storageArea.setItem(key, newValue);
      notify(oldValue, newValue);
      if (action.phase === 'start') {
        if (action.popupAttemptId) {
          target.opener?.postMessage({
            type: 'om:account-switch-start', attemptId: action.popupAttemptId, id,
          }, target.location.origin);
        }
        return;
      }
      if (storageArea.getItem(key) === newValue) {
        storageArea.setItem('om:account-change', JSON.stringify({ revision: crypto.randomUUID(), signedOut: false }));
      }
    }
    // A synchronous listener or a different tab may already have started another login.
    const current = storageArea.getItem(key);
    if (current && JSON.parse(current)?.id === id) {
      storageArea.removeItem(key);
      notify(current, null);
    }
  } catch {
    // fail-open: storage restrictions must not block navigation or popup completion.
    return;
  }
}
