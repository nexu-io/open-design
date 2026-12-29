import { createHmac } from 'node:crypto';
import type { AmrOneTapError } from './amr-identity.ts';
import { syncAmrPilotSessionWorkspaceCache } from './amr-pilot-auth.ts';
import { sessionCacheKey, type ResolvedBrowserSession } from './session.ts';
import { sha256Hex, timingSafeStringEqual, type AuthKeyValueCache, type AuthStore } from './store.ts';

/**
 * Signed-in billing recovery for `/auth/upgrade-handoff` when a session has no usable AMR session proof.
 * The handoff URL carries a server-owned stage (`silent` after the prompt=none attempt, `login` after one
 * hosted sign-in) so each step runs at most once per click, and a grant that binds the workspace to restore
 * to the signed-in user.
 */
export type ReproofStage = 'silent' | 'login';

/** Handoff query keys owned by this recovery (`reauth` is the stage marker of the previous flow, `od_sso` the silent miss flag). */
export const REPROOF_QUERY_KEYS = ['reproof', 'reproofGrant', 'reauth', 'od_sso'] as const;
/** Long enough for a hosted sign-in that includes email verification. */
const REPROOF_GRANT_TTL_SEC = 30 * 60;

export function readReproofStage(url: URL): ReproofStage | null {
  const stage = url.searchParams.get('reproof');
  return stage === 'silent' || stage === 'login' ? stage : null;
}

function signGrant(secret: string, userId: string, workspace: string, expiresAtSec: number): string {
  return createHmac('sha256', secret)
    .update(`upgrade-reproof:${userId}:${workspace}:${expiresAtSec}`)
    .digest('base64url')
    .slice(0, 43);
}

/**
 * The handoff path to resume at `stage`. Only a verified session supplies `workspace`; the client
 * expectation was already checked against it.
 */
export function buildReproofReturnToPath(
  requestUrl: URL,
  secret: string,
  stage: ReproofStage,
  userId: string,
  workspace: string | null,
): string {
  const url = new URL(requestUrl.toString());
  url.searchParams.set('requireAuth', '1');
  for (const key of ['expectedSession', 'expectedAppUserId', 'unavailable', 'expectedWorkspaceId', 'auth_cancelled', 'prompt', ...REPROOF_QUERY_KEYS]) {
    url.searchParams.delete(key);
  }
  if (workspace) {
    url.searchParams.set('expectedExternalWorkspaceId', workspace);
  } else {
    url.searchParams.delete('expectedExternalWorkspaceId');
  }
  const expiresAtSec = Math.floor(Date.now() / 1000) + REPROOF_GRANT_TTL_SEC;
  url.searchParams.set('reproof', stage);
  url.searchParams.set('reproofGrant', `${expiresAtSec}.${signGrant(secret, userId, workspace ?? '', expiresAtSec)}`);
  return `${url.pathname}${url.search}`;
}

/** True when `requestUrl` carries an unexpired grant minted for `userId` and its expected workspace. */
export function hasReproofGrant(requestUrl: URL, secret: string, userId: string): boolean {
  const [rawExpiresAt, signature] = (requestUrl.searchParams.get('reproofGrant') ?? '').split('.');
  const expiresAtSec = Number(rawExpiresAt);
  if (!signature || !/^\d{1,12}$/.test(rawExpiresAt ?? '') || expiresAtSec < Date.now() / 1000) return false;
  const workspace = requestUrl.searchParams.get('expectedExternalWorkspaceId')?.trim() ?? '';
  return timingSafeStringEqual(signature, signGrant(secret, userId, workspace, expiresAtSec));
}

/**
 * A recovery sign-in creates a new session in the default workspace. Select the workspace the original
 * session had open again, only for the user the grant was minted for and only while that user is a member.
 * Returns whether the session changed.
 */
export async function restoreReproofWorkspace(input: {
  store: AuthStore;
  cache?: AuthKeyValueCache;
  requestUrl: URL;
  secret: string;
  rawSession: string;
  resolved: ResolvedBrowserSession;
  expectedWorkspace: string | null;
}): Promise<boolean> {
  const { store, resolved, expectedWorkspace } = input;
  if (
    !readReproofStage(input.requestUrl) ||
    !expectedWorkspace ||
    resolved.auth.externalWorkspaceId === expectedWorkspace ||
    !resolved.auth.sessionId ||
    !hasReproofGrant(input.requestUrl, input.secret, resolved.auth.userId)
  ) {
    return false;
  }
  const workspace = await store.findWorkspaceByExternalId(expectedWorkspace);
  if (!workspace || !await store.findMembership(workspace.id, resolved.auth.userId)) return false;
  await store.updateSessionWorkspace(resolved.auth.sessionId, workspace.id);
  const tokenHash = sha256Hex(input.rawSession);
  await input.cache?.del(sessionCacheKey(tokenHash));
  await syncAmrPilotSessionWorkspaceCache(input.cache, tokenHash, workspace.externalWorkspaceId);
  return true;
}

/**
 * AMR handoff-ticket rejections that retrying with the same Motion session cannot fix: the stored
 * session proof is invalid, expired or no longer matches the account (401 SESSION_PROOF_INVALID), or
 * the proof's account no longer exists (404 USER_NOT_FOUND).
 */
export function isTerminalSessionProofRejection(error: AmrOneTapError): boolean {
  return (
    (error.status === 401 && error.code === 'SESSION_PROOF_INVALID') ||
    (error.status === 404 && error.code === 'USER_NOT_FOUND')
  );
}
