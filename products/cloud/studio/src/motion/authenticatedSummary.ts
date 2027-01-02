import type { CloudSummaryApiResponse } from './cloudAccountTypes';

// The game package bundles this check without the account offer and sign-in code.
export const cleanId = (id: unknown) => typeof id === 'string' && !!id && id === id.trim();

export function isAuthenticatedSummary(raw: CloudSummaryApiResponse) {
  const id = raw?.user?.id;
  // A missing ID can still show the account menu. A padded or non-string one is not a real account.
  return raw?.authenticated === true && !!raw.user && typeof raw.user === 'object' && !Array.isArray(raw.user)
    && (!id || cleanId(id)) && (raw.state === undefined || raw.state === 'signed-in');
}
