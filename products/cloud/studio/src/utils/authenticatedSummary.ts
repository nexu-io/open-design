import type { CloudSummaryApiResponse } from '../motion/cloudAccountTypes';

// The game package bundles these checks, so they stay out of motion/ and its sign-in code.
export function cleanId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && !/[\p{Cc}\p{Cf}\p{Z}]/u.test(id);
}

export function isAuthenticatedSummary(raw: CloudSummaryApiResponse) {
  return raw?.authenticated === true && !!raw.user && typeof raw.user === 'object' && !Array.isArray(raw.user)
    && (raw.state === undefined || raw.state === 'signed-in');
}
