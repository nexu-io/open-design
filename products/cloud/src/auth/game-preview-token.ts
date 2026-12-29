import type { GamePlayKind } from '../services/game-ports.ts';
import {
  signSignedTokenEnvelope,
  verifySignedTokenEnvelope,
  type SignedTokenEnvelopeFormat,
} from './signed-token-envelope.ts';

export const GAME_PREVIEW_TOKEN_TYPE = 'om_game_preview' as const;
export const GAME_PREVIEW_TOKEN_PREFIX = 'om_gpt_' as const;
export const GAME_PREVIEW_TOKEN_QUERY_PARAM = 'gpt' as const;
export const GAME_PREVIEW_TOKEN_HEADER = 'x-opengame-preview-token' as const;
export const DEFAULT_GAME_PREVIEW_TOKEN_TTL_SEC = 900;

const GAME_PREVIEW_ENVELOPE: SignedTokenEnvelopeFormat = {
  prefix: GAME_PREVIEW_TOKEN_PREFIX,
  keyDomain: 'opengame:game-preview-token:hmac-sha256:v1',
  maxLength: 2048,
};
const VALID_GAME_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/;
const VALID_REVISION_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/;

export interface GamePreviewTokenPayload {
  readonly typ: typeof GAME_PREVIEW_TOKEN_TYPE;
  readonly gid: string;
  readonly kind: GamePlayKind;
  readonly rev: string;
  readonly wid?: string;
  readonly uid?: string;
  readonly iat: number;
  readonly exp: number;
}

export interface SignGamePreviewTokenInput {
  readonly gameId: string;
  readonly kind: GamePlayKind;
  readonly revision: string;
  readonly workspaceId?: string;
  readonly userId?: string;
  readonly ttlSec?: number;
  readonly nowMs?: number;
}

export interface SignedGamePreviewToken {
  readonly token: string;
  readonly expiresAt: string;
  readonly exp: number;
}

export interface VerifyGamePreviewTokenOptions {
  readonly expectedGameId?: string;
  readonly expectedKind?: GamePlayKind;
  readonly expectedRevision?: string;
  readonly nowMs?: number;
}

/**
 * Sign a short-lived HMAC-SHA256 game preview token bound strictly to `(gameId, kind, revision)`
 * and optional tenant/user claims for private drafts.
 * Format: `om_gpt_<base64url(payload)>.<base64url(hmacSha256)>`.
 */
export function signGamePreviewToken(
  input: SignGamePreviewTokenInput,
  secret: string,
): SignedGamePreviewToken {
  if (!VALID_GAME_ID_RE.test(input.gameId)) {
    throw new Error('Invalid gameId for preview token');
  }
  if (!VALID_REVISION_RE.test(input.revision)) {
    throw new Error('Invalid revision for preview token');
  }
  const ttlSec = input.ttlSec ?? DEFAULT_GAME_PREVIEW_TOKEN_TTL_SEC;
  if (!Number.isFinite(ttlSec) || ttlSec <= 0) {
    throw new Error('Game preview token ttlSec must be positive');
  }

  const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);
  const exp = nowSec + Math.floor(ttlSec);

  const payload: GamePreviewTokenPayload = {
    typ: GAME_PREVIEW_TOKEN_TYPE,
    gid: input.gameId,
    kind: input.kind,
    rev: input.revision,
    ...(input.workspaceId ? { wid: input.workspaceId } : {}),
    ...(input.userId ? { uid: input.userId } : {}),
    iat: nowSec,
    exp,
  };

  const token = signSignedTokenEnvelope(payload, secret, GAME_PREVIEW_ENVELOPE);

  return {
    token,
    expiresAt: new Date(exp * 1000).toISOString(),
    exp,
  };
}

/**
 * Timing-safe verification of a game preview token.
 * Rejects tampered payloads/signatures, expired tokens, wrong token prefixes, and mismatched gameId/kind/revision.
 */
export function verifyGamePreviewToken(
  token: string | null | undefined,
  secret: string,
  options: VerifyGamePreviewTokenOptions = {},
): GamePreviewTokenPayload | null {
  if (typeof token !== 'string') return null;
  const rawPayload = verifySignedTokenEnvelope(token, secret, GAME_PREVIEW_ENVELOPE);
  if (!rawPayload) return null;
  const payload = rawPayload as Partial<GamePreviewTokenPayload>;

  if (payload.typ !== GAME_PREVIEW_TOKEN_TYPE) return null;
  if (typeof payload.gid !== 'string' || !VALID_GAME_ID_RE.test(payload.gid)) return null;
  if (payload.kind !== 'template' && payload.kind !== 'project' && payload.kind !== 'share') {
    return null;
  }
  if (typeof payload.rev !== 'string' || !VALID_REVISION_RE.test(payload.rev)) return null;
  if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat)) return null;
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) return null;
  if (payload.wid !== undefined && typeof payload.wid !== 'string') return null;
  if (payload.uid !== undefined && typeof payload.uid !== 'string') return null;

  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  if (payload.exp <= nowSec) return null;

  if (options.expectedGameId !== undefined && payload.gid !== options.expectedGameId) {
    return null;
  }
  if (options.expectedKind !== undefined && payload.kind !== options.expectedKind) {
    return null;
  }
  if (options.expectedRevision !== undefined && payload.rev !== options.expectedRevision) {
    return null;
  }

  return {
    typ: GAME_PREVIEW_TOKEN_TYPE,
    gid: payload.gid,
    kind: payload.kind,
    rev: payload.rev,
    ...(payload.wid ? { wid: payload.wid } : {}),
    ...(payload.uid ? { uid: payload.uid } : {}),
    iat: payload.iat,
    exp: payload.exp,
  };
}

/**
 * Extract a game preview token strictly from `X-OpenGame-Preview-Token` header, `?gpt=...`,
 * or path-embedded `/play/~t/<token>/...`. Never reads session cookies or Bearer headers.
 */
export function extractGamePreviewToken(request: Request): string | null {
  const fromHeader = request.headers.get(GAME_PREVIEW_TOKEN_HEADER)?.trim();
  if (fromHeader) return fromHeader;
  try {
    const url = new URL(request.url);
    const pathMatch = /^\/(?:motion-api|cloud-api)\/games\/[^/]+\/play\/~t\/([^/]+)(?:\/|$)/.exec(url.pathname);
    if (pathMatch?.[1]) {
      return decodeURIComponent(pathMatch[1]);
    }
    const fromQuery = url.searchParams.get(GAME_PREVIEW_TOKEN_QUERY_PARAM)?.trim();
    return fromQuery || null;
  } catch {
    return null;
  }
}
