import type { CloudSummaryApiResponse } from './cloudAccountTypes';

// The game package bundles this check without the account offer and sign-in code.
export function isAuthenticatedSummary(raw: CloudSummaryApiResponse) {
  // A missing ID can still show the account menu. A blank or non-string one is not a real account.
  const malformed = [raw?.user?.id, raw?.activeWorkspace?.id].some((id: unknown) => id && (typeof id !== 'string' || !id.trim()));
  return raw?.authenticated === true && !!raw.user && typeof raw.user === 'object' && !Array.isArray(raw.user) && !malformed
    && (raw.state === undefined || raw.state === 'signed-in');
}
