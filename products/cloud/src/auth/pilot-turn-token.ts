/**
 * Per-turn MCP tokens for the cloud Pilot Agent (OPEND-6188).
 *
 * For each Pilot turn OpenGame issues an access token and a refresh token and hands both to Pilot with
 * `sendInput`. Pilot sends the access token as `Authorization: Bearer` when the Agent calls OpenGame's cloud
 * MCP during that turn. The access token expires with the turn's grant (OPEND-6432), so it normally lasts the
 * whole turn; Pilot can still exchange the refresh token at `POST /oauth/token` for a new pair. Both tokens name the user, the workspace, the conversation and the turn,
 * not a project: the projects recorded for the conversation decide what its tool calls may touch (OPEND-6489). The access token is
 * never stored; the verifier also confirms the turn is still running, so it stops working as soon as its turn
 * ends. The refresh token carries the generation of the turn's grant (`pilot-turn-grants.ts`), which stores
 * only a hash of the current one.
 *
 * Pilot commits the sandbox changes to new Shelf revisions before each MCP call and names them in the
 * `X-Shelf-Revisions` header (or, for a single mounted project, `X-Shelf-Revision`), so the tools read exactly
 * what the Agent just wrote.
 */
import {
  signSignedTokenEnvelope,
  verifySignedTokenEnvelope,
  type SignedTokenEnvelopeFormat,
} from './signed-token-envelope.ts';

export const PILOT_TURN_TOKEN_TYPE = 'og_pilot_turn' as const;
export const PILOT_TURN_TOKEN_PREFIX = 'og_ptt_' as const;
export const PILOT_TURN_REFRESH_TOKEN_TYPE = 'og_pilot_turn_refresh' as const;
export const PILOT_TURN_REFRESH_TOKEN_PREFIX = 'og_ptr_' as const;
/** The request header in which Pilot names the Shelf revision it committed before the MCP call (one project). */
export const PILOT_SHELF_REVISION_HEADER = 'x-shelf-revision' as const;
/** The request header in which Pilot names each mounted project's revision: a JSON object by Shelf project ID. */
export const PILOT_SHELF_REVISIONS_HEADER = 'x-shelf-revisions' as const;

/** The Shelf revisions Pilot committed before an MCP call: by Shelf project, or one for a single mounted project. */
export type PilotShelfRevisions = { byProject?: Readonly<Record<string, string>>; single?: string };

const SHELF_REVISION = /^\S{1,200}$/;
const SHELF_PROJECT = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/;
const MAX_REVISIONS = 64;

/**
 * Reads both revision headers. Returns undefined when neither is sent and null when either is malformed: the
 * revisions header must be a JSON object of Shelf project IDs to revisions.
 */
export function readPilotShelfRevisions(headers: { get(name: string): string | null }): PilotShelfRevisions | null | undefined {
  const rawSingle = headers.get(PILOT_SHELF_REVISION_HEADER);
  const rawMap = headers.get(PILOT_SHELF_REVISIONS_HEADER);
  if (rawSingle === null && rawMap === null) return undefined;
  const out: { byProject?: Record<string, string>; single?: string } = {};
  if (rawSingle !== null) {
    const single = rawSingle.trim();
    if (!SHELF_REVISION.test(single)) return null;
    out.single = single;
  }
  if (rawMap !== null) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawMap);
    } catch {
      return null;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const entries = Object.entries(parsed);
    if (entries.length > MAX_REVISIONS) return null;
    for (const [project, revision] of entries) {
      if (!SHELF_PROJECT.test(project) || typeof revision !== 'string' || !SHELF_REVISION.test(revision)) return null;
    }
    out.byProject = Object.fromEntries(entries) as Record<string, string>;
  }
  return out;
}
const PILOT_TURN_ENVELOPE: SignedTokenEnvelopeFormat = {
  prefix: PILOT_TURN_TOKEN_PREFIX,
  keyDomain: 'opengame:pilot-turn-token:hmac-sha256:v1',
  maxLength: 2048,
};

const PILOT_TURN_REFRESH_ENVELOPE: SignedTokenEnvelopeFormat = {
  prefix: PILOT_TURN_REFRESH_TOKEN_PREFIX,
  keyDomain: 'opengame:pilot-turn-refresh-token:hmac-sha256:v1',
  maxLength: 2048,
};

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/;
const NONCE_RE = /^[A-Za-z0-9_-]{16,128}$/;

export interface PilotTurnClaims {
  readonly workspaceId: string;
  readonly userId: string;
  readonly chatId: string;
  /** The Pilot input request ID of the turn. */
  readonly turnId: string;
}

/** A refresh token's claims: the turn, the grant generation it was issued for and its single-use nonce. */
export interface PilotTurnRefreshClaims extends PilotTurnClaims {
  readonly generation: number;
  readonly nonce: string;
}

/** What Pilot receives for one turn, and again from each refresh. */
export interface PilotTurnTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
  /** Seconds until the access token expires. */
  readonly expiresIn: number;
}

type ClaimPayload = { wid: string; uid: string; cid: string; tid: string };

type Payload = ClaimPayload & {
  typ: typeof PILOT_TURN_TOKEN_TYPE;
  iat: number;
  exp: number;
};

type RefreshPayload = ClaimPayload & {
  typ: typeof PILOT_TURN_REFRESH_TOKEN_TYPE;
  gen: number;
  jti: string;
};

export function isPilotTurnToken(token: string | null | undefined): boolean {
  return typeof token === 'string' && token.startsWith(PILOT_TURN_TOKEN_PREFIX);
}

function claimPayload(claims: PilotTurnClaims): ClaimPayload {
  for (const value of [claims.workspaceId, claims.userId, claims.chatId, claims.turnId]) {
    if (!ID_RE.test(value)) throw new Error('Invalid Pilot turn token claim');
  }
  return {
    wid: claims.workspaceId,
    uid: claims.userId,
    cid: claims.chatId,
    tid: claims.turnId,
  };
}

/** Reads the claims; a `gid` left by tokens issued before OPEND-6489 is ignored. */
function readClaims(raw: Record<string, unknown>): PilotTurnClaims | null {
  const { wid, uid, cid, tid } = raw;
  for (const value of [wid, uid, cid, tid]) {
    if (typeof value !== 'string' || !ID_RE.test(value)) return null;
  }
  return {
    workspaceId: wid as string,
    userId: uid as string,
    chatId: cid as string,
    turnId: tid as string,
  };
}

export function signPilotTurnToken(
  claims: PilotTurnClaims,
  secret: string,
  options: { ttlSec: number; nowMs?: number },
): string {
  const iat = Math.floor((options.nowMs ?? Date.now()) / 1000);
  const payload: Payload = {
    typ: PILOT_TURN_TOKEN_TYPE,
    ...claimPayload(claims),
    iat,
    exp: iat + options.ttlSec,
  };
  return signSignedTokenEnvelope(payload, secret, PILOT_TURN_ENVELOPE);
}

/** Checks the signature, shape and expiry. Returns the claims, or null for any invalid token. */
export function verifyPilotTurnToken(
  token: string | null | undefined,
  secret: string,
  options: { nowMs?: number } = {},
): PilotTurnClaims | null {
  const raw = verifySignedTokenEnvelope(token, secret, PILOT_TURN_ENVELOPE);
  if (!raw || raw.typ !== PILOT_TURN_TOKEN_TYPE) return null;
  const claims = readClaims(raw);
  const { iat, exp } = raw;
  if (!claims) return null;
  if (typeof iat !== 'number' || typeof exp !== 'number' || !Number.isInteger(iat) || !Number.isInteger(exp) || exp <= iat) return null;
  const now = Math.floor((options.nowMs ?? Date.now()) / 1000);
  if (exp <= now) return null;
  return claims;
}

/** Signs a refresh token. It has no expiry of its own: its grant decides how long it can be used. */
export function signPilotTurnRefreshToken(claims: PilotTurnRefreshClaims, secret: string): string {
  if (!Number.isSafeInteger(claims.generation) || claims.generation < 0 || !NONCE_RE.test(claims.nonce)) {
    throw new Error('Invalid Pilot turn refresh token claim');
  }
  const payload: RefreshPayload = {
    typ: PILOT_TURN_REFRESH_TOKEN_TYPE,
    ...claimPayload(claims),
    gen: claims.generation,
    jti: claims.nonce,
  };
  return signSignedTokenEnvelope(payload, secret, PILOT_TURN_REFRESH_ENVELOPE);
}

/** Checks the signature and shape of a refresh token. Returns its claims, or null for any invalid token. */
export function verifyPilotTurnRefreshToken(
  token: string | null | undefined,
  secret: string,
): PilotTurnRefreshClaims | null {
  const raw = verifySignedTokenEnvelope(token, secret, PILOT_TURN_REFRESH_ENVELOPE);
  if (!raw || raw.typ !== PILOT_TURN_REFRESH_TOKEN_TYPE) return null;
  const claims = readClaims(raw);
  const { gen, jti } = raw;
  if (!claims) return null;
  if (typeof gen !== 'number' || !Number.isSafeInteger(gen) || gen < 0) return null;
  if (typeof jti !== 'string' || !NONCE_RE.test(jti)) return null;
  return { ...claims, generation: gen, nonce: jti };
}
