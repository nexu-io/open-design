import type { IncomingMessage } from 'node:http';
import type {
  OpenGameResolvedWorkspace,
  OpenGameSessionResolveResponse,
  OpenGameWorkspaceSelectResponse,
} from '@open-design/contracts';
import { AuthError } from './common.js';
import type { Identity } from './identity.js';
import type { BrowserWorkspaceLookup } from './routes.js';
import type { Session } from './session.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function isMutatingHttpMethod(method: string | undefined): boolean {
  return MUTATING_METHODS.has((method ?? 'GET').toUpperCase());
}

/**
 * Enforces strict same-origin CSRF protection for cookie-authenticated browser mutations.
 * Mirrors the host application's CSRF origin rule:
 * - If `Origin` is present, it must exactly match an allowed browser origin (never `"null"` or foreign).
 * - If `Origin` is absent, falls back to `Sec-Fetch-Site: same-origin` or matching `Referer`.
 */
export function verifyBrowserSameOrigin(req: IncomingMessage, expectedOrigin: string, mergedOrigins: readonly string[] = []): void {
  let targetOrigin: string;
  try {
    targetOrigin = new URL(expectedOrigin).origin;
  } catch {
    throw new AuthError(403, 'INVALID_ORIGIN');
  }

  const allowed = [targetOrigin, ...mergedOrigins];
  const rawOrigin = req.headers.origin;
  if (rawOrigin !== undefined) {
    if (!allowed.includes(rawOrigin)) throw new AuthError(403, 'INVALID_ORIGIN');
    return;
  }

  const secFetchSite = typeof req.headers['sec-fetch-site'] === 'string'
    ? req.headers['sec-fetch-site'].trim().toLowerCase()
    : '';
  if (secFetchSite === 'same-origin') {
    return;
  }

  const referer = req.headers.referer;
  if (typeof referer === 'string' && referer.trim()) {
    try {
      if (allowed.includes(new URL(referer.trim()).origin)) {
        return;
      }
    } catch {
      // Fall through to reject malformed Referer.
    }
  }

  throw new AuthError(403, 'INVALID_ORIGIN');
}

export interface ResolvedIdentitySession {
  payload: OpenGameSessionResolveResponse;
  session: Session;
  toIdentity(workspaceId?: string | null): Identity;
}

/**
 * Pluggable identity boundary for `opendesign-api`.
 *
 * Isolates all cross-service session resolution behind a single interface so the
 * Design backend can authenticate against `opengame-api` today and switch to
 * `od-platform` or a standalone auth service in the future without touching domain code.
 */
export interface IdentityResolver {
  readonly mode: 'opengame';
  /**
   * Resolves the caller's session from the incoming HTTP request.
   * Returns `null` when the request carries no active authenticated session.
   * Throws `AuthError(403, 'INVALID_ORIGIN')` when cookie-backed mutations fail CSRF checks.
   */
  resolve(req: IncomingMessage, workspaceId?: string | null): Promise<ResolvedIdentitySession | null>;
  /**
   * Persists the user's active workspace selection back to the authoritative session store
   * (`opengame-api` `auth_sessions`) so all products share one active workspace.
   */
  selectWorkspace(req: IncomingMessage, workspaceId: string): Promise<OpenGameWorkspaceSelectResponse>;
  /**
   * Checks whether a previously issued session ID is still live (used by private preview verification).
   */
  isSessionLive(sessionId: string): Promise<boolean>;
  /**
   * Builds a `BrowserWorkspaceLookup` compatible with `browserAuthorizer` and `dispatchCollab`.
   * Re-checks live session validity across lock waits.
   */
  browserWorkspace(req: IncomingMessage): Promise<BrowserWorkspaceLookup | undefined>;
  /**
   * Requires an authenticated `Session` object (throws `AuthError(401, 'UNAUTHORIZED')` if unauthenticated).
   */
  requireSession(req: IncomingMessage): Promise<Session>;
}

export function mapLifecycleState(
  state: OpenGameResolvedWorkspace['lifecycleState'],
): 'active' | 'billing_past_due' | 'locked' | 'deleting' | 'deleted' {
  switch (state) {
    case 'active':
      return 'active';
    case 'billing_past_due':
      return 'billing_past_due';
    case 'locked':
    case 'frozen':
    case 'archived':
      return 'locked';
    case 'deleted':
      return 'deleted';
  }
}
