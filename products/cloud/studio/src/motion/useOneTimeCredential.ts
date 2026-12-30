import { useLayoutEffect, useState, type SetStateAction } from 'react';
import type { CloudAccountSummary } from './cloudAccountTypes';

const resets = new Set<() => void>();
let owner: { id?: string; email?: string } | null = null;
let revision = 0;

export function confirmCredentialAccount(account: CloudAccountSummary) {
  if (account.state === 'signed-in') {
    const id = account.userId || undefined;
    const email = account.user?.email?.trim().toLowerCase() || undefined;
    // An empty profile still confirms sign-in. Without IDs or emails, two accounts
    // cannot be distinguished reliably. A display name is not an identifier.
    const changed = owner && (owner.id || owner.email) && (id || email)
      && (id && owner.id ? id !== owner.id : email !== owner.email);
    if (!changed) {
      owner = { id: id ?? owner?.id, email: email ?? owner?.email };
      return;
    }
    owner = { id, email };
  } else if ((account.state === 'signed-out' || account.state === 'reauth-required') && owner) {
    owner = null;
  } else {
    return;
  }
  revision++;
  for (const reset of resets) reset();
}

export function useOneTimeCredential<T extends object>() {
  const [panel, setPanel] = useState<{ revision: number; value: T | null }>(() => ({ revision, value: null }));
  useLayoutEffect(() => {
    const reset = () => setPanel({ revision, value: null });
    resets.add(reset);
    return () => { resets.delete(reset); };
  }, []);

  // Check completion effects synchronously, even before React processes a reset.
  const isCurrent = () => panel.revision === revision;
  function update(next: SetStateAction<T | null>) {
    setPanel(current => {
      if (current.revision !== panel.revision) return current;
      return { revision: current.revision, value: typeof next === 'function' ? next(current.value) : next };
    });
  }
  return [panel.value, update, isCurrent] as const;
}
