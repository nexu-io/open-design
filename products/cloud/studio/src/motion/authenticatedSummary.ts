import type { CloudSummaryApiResponse } from './cloudAccountTypes';

// The game package bundles this check without the account offer and sign-in code.
export function isAuthenticatedSummary(raw: CloudSummaryApiResponse) {
  return raw?.authenticated === true && !!raw.user && typeof raw.user === 'object' && !Array.isArray(raw.user)
    && (raw.state === undefined || raw.state === 'signed-in');
}
