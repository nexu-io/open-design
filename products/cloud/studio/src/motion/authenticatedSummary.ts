import type { CloudSummaryApiResponse } from './cloudAccountTypes';

// The game package bundles these checks without the account offer and sign-in code.
export function cleanId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && !/[\p{Cc}\p{Cf}\p{Z}]/u.test(id);
}

export function isAuthenticatedSummary(raw: CloudSummaryApiResponse) {
  return raw?.authenticated === true && !!raw.user && typeof raw.user === 'object' && !Array.isArray(raw.user)
    && (raw.state === undefined || raw.state === 'signed-in');
}
