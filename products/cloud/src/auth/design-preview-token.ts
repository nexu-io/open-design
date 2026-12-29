import { DESIGN_PREVIEW_TOKEN_PREFIX } from '../../shared/design-project.ts';
import { signSignedTokenEnvelope, verifySignedTokenEnvelope, type SignedTokenEnvelopeFormat } from './signed-token-envelope.ts';

/**
 * Signed, project-scoped credentials for cloud Design Studio previews (OPEND-6489). The isolated preview origin never
 * sees the session cookie, so the token in the preview path names the person and the one design project it may read.
 * A token covers every file and version of that project, so a deck's relative assets load under the same path.
 */
export const DESIGN_PREVIEW_TOKEN_TYPE = 'om_design_preview' as const;
// Shared with Studio, which reads a token's lifetime to renew open previews before it ends.
export { DESIGN_PREVIEW_TOKEN_PREFIX } from '../../shared/design-project.ts';
/** An editor keeps a preview open for a working session; Studio reloads the project, and so the token, before it ends. */
export const DESIGN_PREVIEW_TOKEN_TTL_SEC = 3600;

const DESIGN_PREVIEW_ENVELOPE: SignedTokenEnvelopeFormat = {
  prefix: DESIGN_PREVIEW_TOKEN_PREFIX,
  keyDomain: 'opengame:design-preview-token:hmac-sha256:v1',
  maxLength: 1024,
};
const UUID_RE = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export interface DesignPreviewTokenPayload {
  readonly typ: typeof DESIGN_PREVIEW_TOKEN_TYPE;
  readonly pid: string;
  readonly wid: string;
  readonly uid: string;
  readonly iat: number;
  readonly exp: number;
}

export function signDesignPreviewToken(
  input: { projectId: string; workspaceId: string; userId: string; nowMs?: number },
  secret: string,
): { token: string; exp: number } {
  if (!UUID_RE.test(input.projectId)) throw new Error('Invalid design project id for preview token');
  const iat = Math.floor((input.nowMs ?? Date.now()) / 1000);
  const exp = iat + DESIGN_PREVIEW_TOKEN_TTL_SEC;
  const payload: DesignPreviewTokenPayload = {
    typ: DESIGN_PREVIEW_TOKEN_TYPE, pid: input.projectId, wid: input.workspaceId, uid: input.userId, iat, exp,
  };
  return { token: signSignedTokenEnvelope(payload, secret, DESIGN_PREVIEW_ENVELOPE), exp };
}

/** The token's claims when it is genuine, unexpired and for `projectId`; null otherwise. */
export function verifyDesignPreviewToken(
  token: string | null | undefined,
  secret: string,
  projectId: string,
  nowMs = Date.now(),
): DesignPreviewTokenPayload | null {
  if (typeof token !== 'string') return null;
  const payload = verifySignedTokenEnvelope(token, secret, DESIGN_PREVIEW_ENVELOPE) as Partial<DesignPreviewTokenPayload> | null;
  if (!payload || payload.typ !== DESIGN_PREVIEW_TOKEN_TYPE || payload.pid !== projectId) return null;
  if (typeof payload.wid !== 'string' || typeof payload.uid !== 'string') return null;
  if (typeof payload.iat !== 'number' || typeof payload.exp !== 'number' || payload.exp <= Math.floor(nowMs / 1000)) return null;
  return { typ: DESIGN_PREVIEW_TOKEN_TYPE, pid: payload.pid, wid: payload.wid, uid: payload.uid, iat: payload.iat, exp: payload.exp };
}

/** The preview path base of a design project: files are served below it on the isolated preview origin. */
export function designPreviewBase(previewOrigin: string, projectId: string, token: string): string {
  return `${previewOrigin}/motion-api/design/raw/${projectId}/~t/${encodeURIComponent(token)}/`;
}

/** Matches `/motion-api/design/raw/<projectId>/~t/<token>/<file path>` on the preview origin. */
export const DESIGN_PREVIEW_PATH_RE = /^\/motion-api\/design\/raw\/([^/]+)\/~t\/([^/]+)\/(.*)$/;
