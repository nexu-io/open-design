/**
 * Issues, refreshes and revokes the MCP tokens of one Pilot turn (OPEND-6188).
 *
 * Each turn gets a grant row that stores the generation and a hash of the current refresh token's nonce.
 * Every access token expires with the grant (OPEND-6432), so one token normally lasts the whole turn and Pilot
 * does not refresh during it; a deploy then cannot cost a running turn its tools. Pilot, a confidential OAuth
 * client, can still refresh at `POST /oauth/token`: every refresh returns a new access token and a refresh
 * token of the next generation, both ending with the same grant. A refresh token of an earlier
 * generation presented again means a copy leaked, so the whole turn is revoked (RFC 9700 §4.14.2), with the
 * same grace window for a concurrent refresh that `oauth21.ts` gives OAuth clients. The turn's end revokes the
 * grant as well; the access token verifier checks both the grant and the turn.
 */
import { CloudError } from '../contracts/errors.ts';
import { DEFAULT_PILOT_TURN_TIMEOUT_MINUTES, type AppConfig } from '../infra/config.ts';
import { recordPilotGrantToken } from '../observability/metrics.ts';
import { REFRESH_REUSE_GRACE_SEC } from './oauth21.ts';
import {
  signPilotTurnRefreshToken,
  signPilotTurnToken,
  verifyPilotTurnRefreshToken,
  type PilotTurnClaims,
  type PilotTurnTokens,
} from './pilot-turn-token.ts';
import { resolvePreviewTokenSecret } from './preview-token.ts';
import { randomBase64Url, sha256Hex, timingSafeStringEqual, type AuthStore, type PilotTurnGrantRecord } from './store.ts';

/**
 * How long a turn's grant, and so its access tokens, last: the turn limit (`PILOT_TURN_TIMEOUT_MINUTES`, which also
 * holds for a turn picked up after a restart) plus 30 minutes. The turn check normally ends the grant much earlier.
 */
export function pilotTurnGrantTtlSec(turnLimitMinutes: number): number {
  return (turnLimitMinutes + 30) * 60;
}

/** What the cloud bridge uses to give each Pilot turn its tokens and to end them with the turn. */
export interface PilotTurnTokenIssuer {
  issue(claims: PilotTurnClaims): Promise<PilotTurnTokens>;
  revoke(turnId: string): Promise<void>;
}

function invalidGrant(reason: string): CloudError {
  return new CloudError('INVALID_ARGUMENT', `invalid_grant: ${reason}`, { status: 400 });
}

function sameTurn(grant: PilotTurnGrantRecord, claims: PilotTurnClaims): boolean {
  return grant.workspaceId === claims.workspaceId && grant.userId === claims.userId
    && grant.chatId === claims.chatId && grant.turnId === claims.turnId;
}

function turnClaims(claims: PilotTurnClaims): PilotTurnClaims {
  const { workspaceId, userId, chatId, turnId } = claims;
  return { workspaceId, userId, chatId, turnId };
}

/** The longest `mcpTokenExpiresIn` Pilot's `sendInput` accepts; a longer grant is refreshed once a day. */
const PILOT_MAX_TOKEN_TTL_SEC = 24 * 60 * 60;

/**
 * Mints the turn's tokens. The access token expires with the grant, rounded down to a whole second, and no
 * later than Pilot accepts.
 */
function mintTokens(
  claims: PilotTurnClaims,
  generation: number,
  nonce: string,
  secret: string,
  grantExpiresAt: Date,
  nowMs = Date.now(),
): PilotTurnTokens {
  const grantLeftSec = Math.floor((grantExpiresAt.getTime() - nowMs) / 1000);
  if (grantLeftSec <= 0) throw invalidGrant('the turn grant has expired');
  const expiresIn = Math.min(grantLeftSec, PILOT_MAX_TOKEN_TTL_SEC);
  return {
    accessToken: signPilotTurnToken(claims, secret, { ttlSec: expiresIn, nowMs }),
    refreshToken: signPilotTurnRefreshToken({ ...claims, generation, nonce }, secret),
    expiresIn,
  };
}

/** Starts the turn's grant and returns its first tokens. */
export async function issuePilotTurnTokens(
  store: AuthStore,
  secret: string,
  claims: PilotTurnClaims,
  grantTtlSec = pilotTurnGrantTtlSec(DEFAULT_PILOT_TURN_TIMEOUT_MINUTES),
  nowMs = Date.now(),
): Promise<PilotTurnTokens> {
  try {
    const turn = turnClaims(claims);
    const nonce = randomBase64Url(32);
    const grant = await store.issuePilotTurnGrant({
      ...turn,
      refreshNonceHash: sha256Hex(nonce),
      expiresAt: new Date(nowMs + grantTtlSec * 1000),
    });
    if (grant === null) throw new Error('The Pilot turn grant was revoked');
    const tokens = mintTokens(turn, grant.generation, nonce, secret, grant.expiresAt, nowMs);
    recordPilotGrantToken('issue', 'ok');
    return tokens;
  } catch (error) {
    recordPilotGrantToken('issue', 'error');
    throw error;
  }
}

/**
 * Exchanges a turn's current refresh token for new tokens while the turn is running. Throws `invalid_grant`
 * for any other token; an earlier generation outside the grace window also revokes the turn. An error from
 * the turn check (503 while this instance shuts down) passes through and leaves the grant alone.
 */
export async function refreshPilotTurnTokens(
  store: AuthStore,
  secret: string,
  refreshToken: string | undefined,
  isTurnActive: (claims: PilotTurnClaims) => Promise<boolean>,
): Promise<PilotTurnTokens> {
  try {
    if (!refreshToken) throw new CloudError('INVALID_ARGUMENT', 'refresh_token is required', { status: 400 });
    const claims = verifyPilotTurnRefreshToken(refreshToken, secret);
    if (!claims) throw invalidGrant('refresh token is invalid');
    const turn = turnClaims(claims);
    const grant = await store.findPilotTurnGrant(turn.turnId);
    if (!grant || !sameTurn(grant, turn) || grant.revokedAt || grant.expiresAt.getTime() <= Date.now()) {
      throw invalidGrant('refresh token is invalid or expired');
    }
    const current = { generation: grant.generation, refreshNonceHash: grant.refreshNonceHash };
    if (claims.generation !== grant.generation || !timingSafeStringEqual(sha256Hex(claims.nonce), grant.refreshNonceHash)) {
      if (claims.generation < grant.generation && !withinReuseGrace(grant, claims.generation)) {
        await store.revokePilotTurnGrant(grant.turnId);
      }
      throw invalidGrant('refresh token already used');
    }
    if (!(await isTurnActive(turn))) {
      await store.revokePilotTurnGrant(grant.turnId);
      throw invalidGrant('the turn has ended');
    }
    const nonce = randomBase64Url(32);
    // A concurrent refresh with the same token won the rotation; this one gets nothing.
    if (!(await store.rotatePilotTurnGrant(grant.turnId, current, sha256Hex(nonce)))) {
      throw invalidGrant('refresh token already used');
    }
    const tokens = mintTokens(turn, grant.generation + 1, nonce, secret, grant.expiresAt);
    recordPilotGrantToken('refresh', 'ok');
    return tokens;
  } catch (error) {
    recordPilotGrantToken('refresh', 'error');
    throw error;
  }
}

/** The token just before the current one, presented shortly after the rotation: a lost race, not theft. */
function withinReuseGrace(grant: PilotTurnGrantRecord, generation: number): boolean {
  return generation === grant.generation - 1
    && grant.rotatedAt !== null
    && Date.now() - grant.rotatedAt.getTime() < REFRESH_REUSE_GRACE_SEC * 1000;
}

/** True while the turn's grant exists for exactly these claims and was neither revoked nor expired. */
export async function isPilotTurnGrantLive(store: AuthStore, claims: PilotTurnClaims): Promise<boolean> {
  const grant = await store.findPilotTurnGrant(claims.turnId);
  return Boolean(grant && sameTurn(grant, turnClaims(claims)) && !grant.revokedAt && grant.expiresAt.getTime() > Date.now());
}

/**
 * Parses an HTTP Basic `Authorization` header using RFC 6749 §2.3.1 percent-decoding.
 * Shared between `/oauth/token` and Pilot's authenticated skill-bundle endpoint (`GET /mcp/skill-bundles/:sha256`).
 */
export function parseBasicClientAuth(
  header: string | undefined,
): { clientId: string; clientSecret: string } | null {
  if (!header || !header.startsWith('Basic ')) return null;
  try {
    const decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    if (sep <= 0) return null;
    return {
      clientId: decodeURIComponent(decoded.slice(0, sep)),
      clientSecret: decodeURIComponent(decoded.slice(sep + 1)),
    };
  } catch {
    // fail-open: malformed Basic header encoding fails closed as unauthenticated
    return null;
  }
}

/** True when `clientId` names Pilot's configured OAuth client. */
export function isPilotOAuthClient(
  config: Pick<AppConfig, 'PILOT_OAUTH_CLIENT_ID'>,
  clientId: string | undefined,
): boolean {
  return Boolean(config.PILOT_OAUTH_CLIENT_ID) && clientId === config.PILOT_OAUTH_CLIENT_ID;
}

/** Checks Pilot's client secret; throws `invalid_client` otherwise. */
export function authenticatePilotOAuthClient(
  config: Pick<AppConfig, 'PILOT_OAUTH_CLIENT_SECRET'>,
  clientSecret: string | undefined,
): void {
  const expected = config.PILOT_OAUTH_CLIENT_SECRET;
  if (!expected || !clientSecret || !timingSafeStringEqual(sha256Hex(clientSecret), sha256Hex(expected))) {
    throw new CloudError('UNAUTHORIZED', 'invalid_client', { status: 401 });
  }
}

/** The issuer for the cloud bridge, signing with the preview-token secret; none without one. */
export function createPilotTurnTokenIssuer(
  store: AuthStore,
  config: Pick<AppConfig, 'SESSION_SECRET' | 'DEV_PAT' | 'AUTH_MODE' | 'PILOT_TURN_TIMEOUT_MINUTES'>,
): PilotTurnTokenIssuer | undefined {
  let secret: string;
  try {
    secret = resolvePreviewTokenSecret(config);
  } catch {
    return undefined;
  }
  return {
    issue: claims => issuePilotTurnTokens(store, secret, claims, pilotTurnGrantTtlSec(config.PILOT_TURN_TIMEOUT_MINUTES)),
    async revoke(turnId) {
      await store.revokePilotTurnGrant(turnId);
    },
  };
}
