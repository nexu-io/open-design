import { randomUUID } from 'node:crypto';
import { signSignedTokenEnvelope, verifySignedTokenEnvelope } from '../../auth/signed-token-envelope.ts';
import { normalizeStrictHttpsCspOrigin } from '../../infra/studio-csp.ts';
import type { HtmlCommunityStorePort } from './ports.ts';
import { seoVersion } from './seo-review.ts';

export const reviewPath = '/html-review';
export type ReviewTarget = { submissionId: string; version: string };
export type ReviewConfig = { secret?: string; previewOrigin?: string; appOrigin: string };

const format = { prefix: 'om_hr_', keyDomain: 'html-community:review-preview:v1' };
const lifetime = 15 * 60_000;

function validFile(path: string) {
  return path.split('/').every(part => part && !part.startsWith('.') && !/[\\:\x00-\x1f\x7f]/.test(part));
}

export function createReviewerPreview(store: HtmlCommunityStorePort, config?: ReviewConfig) {
  const normalized = normalizeStrictHttpsCspOrigin(config?.previewOrigin);
  if (!normalized || !config?.secret?.trim()) return null;
  const secret = config.secret.trim();
  const origin = new URL(normalized);
  if (origin.hostname === new URL(config.appOrigin).hostname) return null;

  async function current({ submissionId, version }: ReviewTarget) {
    const item = await store.getSubmission(submissionId);
    if (!item || item.id !== submissionId || item.visibility !== 'public' || item.moderationStatus !== 'pending'
      || !item.snapshotRevision || !item.entryPath || !item.preflight?.fileCount || !validFile(item.entryPath)
      || seoVersion(item) !== version) return null;
    return { revision: item.snapshotRevision, entry: item.entryPath };
  }

  function sign(target: ReviewTarget, expires: number, scope: string) {
    return signSignedTokenEnvelope({
      submissionId: target.submissionId, version: target.version, origin: origin.origin, expires, scope,
    }, secret, format);
  }

  async function authorize(token: string | undefined, scope: string) {
    const claims = verifySignedTokenEnvelope(token, secret, format);
    if (!claims || claims.origin !== origin.origin || claims.scope !== scope
      || typeof claims.submissionId !== 'string' || typeof claims.version !== 'string'
      || typeof claims.expires !== 'number' || claims.expires <= Date.now()) return null;
    const { submissionId, version, expires } = claims;
    const target = { submissionId, version };
    // Accept only the canonical encoding of an already verified envelope.
    if (sign(target, expires, scope) !== token) return null;
    const snapshot = await current(target);
    return snapshot && expires > Date.now() ? { ...snapshot, target, expires } : null;
  }

  return {
    origin,
    async createReviewerPreviewUrl(target: ReviewTarget) {
      if (!await current(target)) return null;
      return origin.origin + reviewPath + '#' + sign(target, Date.now() + lifetime, 'link');
    },
    async exchange(token: string | undefined) {
      const access = await authorize(token, 'link');
      if (!access) return null;
      const scope = randomUUID();
      return {
        scope, expires: access.expires, entry: access.entry.split('/').map(encodeURIComponent).join('/'),
        grant: sign(access.target, access.expires, scope),
      };
    },
    async file(grant: string | undefined, scope: string, path: string) {
      if (!/^[a-f0-9-]{36}$/.test(scope) || !validFile(path)) return null;
      return authorize(grant, scope);
    },
  };
}
