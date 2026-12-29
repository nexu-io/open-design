import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { signSignedTokenEnvelope, verifySignedTokenEnvelope } from '../../auth/signed-token-envelope.ts';
import { normalizeStrictHttpsCspOrigin } from '../../infra/studio-csp.ts';
import type { HtmlCommunityStorePort } from './ports.ts';
import { seoVersion } from './seo-review.ts';

export const reviewPath = '/html-review';
export type ReviewTarget = { submissionId: string; version: string };
export type ReviewConfig = { secret?: string; previewOrigin?: string; appOrigin: string };

const format = { prefix: 'om_hr_', keyDomain: 'html-community:review-preview:v1' };
// Stay under the redacted preview prefix while separating author and reviewer keys.
const authorFormat = { prefix: 'om_hr_author_', keyDomain: 'html-community:author-preview:v1' };
const startFormat = { prefix: 'om_hr_start_', keyDomain: 'html-community:author-start:v1' };
type PreviewTarget = ReviewTarget & { authorId?: string };
const lifetime = 15 * 60_000;

// An author link only opens in the browser that proved the author's session, never from a copied URL.
function browserScope(challenge: string) {
  return 'author:' + challenge;
}

function challengeFor(verifier: string) {
  return createHash('sha256').update(verifier).digest('hex');
}

function validFile(path: string) {
  return path.split('/').every(part => part && !part.startsWith('.') && !/[\\:\x00-\x1f\x7f]/.test(part));
}

export function createReviewerPreview(store: HtmlCommunityStorePort, config?: ReviewConfig) {
  const normalized = normalizeStrictHttpsCspOrigin(config?.previewOrigin);
  if (!normalized || !config?.secret?.trim()) return null;
  const secret = config.secret.trim();
  const origin = new URL(normalized);
  if (origin.hostname === new URL(config.appOrigin).hostname) return null;

  async function current({ submissionId, version, authorId }: PreviewTarget) {
    const item = await store.getSubmission(submissionId);
    if (!item || item.id !== submissionId
      || !item.snapshotRevision || !item.entryPath || !item.preflight?.fileCount || !validFile(item.entryPath)
      || seoVersion(item) !== version) return null;
    if (authorId !== undefined) {
      if (!authorId || item.authorId !== authorId || item.visibility !== 'private'
        || item.moderationStatus === 'taken_down' || item.moderationStatus === 'rejected') return null;
    } else if (item.visibility !== 'public' || item.moderationStatus !== 'pending') return null;
    return { revision: item.snapshotRevision, entry: item.entryPath };
  }

  function sign(target: PreviewTarget, expires: number, scope: string) {
    return signSignedTokenEnvelope({
      submissionId: target.submissionId, version: target.version, origin: origin.origin, expires, scope,
      authorId: target.authorId,
    }, secret, target.authorId === undefined ? format : authorFormat);
  }

  async function authorize(token: string | undefined, scope: string) {
    const author = token?.startsWith(authorFormat.prefix);
    const claims = verifySignedTokenEnvelope(token, secret, author ? authorFormat : format);
    if (!claims || claims.origin !== origin.origin || claims.scope !== scope
      || typeof claims.submissionId !== 'string' || typeof claims.version !== 'string'
      || typeof claims.expires !== 'number' || claims.expires <= Date.now()) return null;
    const { submissionId, version, expires } = claims;
    const authorId = author && typeof claims.authorId === 'string' ? claims.authorId : undefined;
    if (author && !authorId) return null;
    const target = { submissionId, version, authorId };
    // Accept only the canonical encoding of an already verified envelope.
    if (sign(target, expires, scope) !== token) return null;
    const snapshot = await current(target);
    return snapshot && expires > Date.now() ? { ...snapshot, target, expires } : null;
  }

  return {
    origin,
    // The returned URL grants nothing. It asks the browser to confirm the author's session at confirmUrl.
    async createAuthorPreviewUrl(target: ReviewTarget & { authorId: string }, confirmUrl: string) {
      if (!target.authorId || !await current(target)) return null;
      const state = signSignedTokenEnvelope({ confirmUrl, origin: origin.origin, expires: Date.now() + lifetime },
        secret, startFormat);
      return origin.origin + reviewPath + '/author?state=' + state;
    },
    beginAuthorPreview(state: string | undefined, existing: string | undefined) {
      const claims = verifySignedTokenEnvelope(state, secret, startFormat);
      if (!claims || claims.origin !== origin.origin || typeof claims.confirmUrl !== 'string'
        || typeof claims.expires !== 'number' || claims.expires <= Date.now()) return null;
      // Reuse the browser's verifier so that several previews can open at once.
      const verifier = existing && /^[a-f0-9]{64}$/.test(existing) ? existing : randomBytes(32).toString('hex');
      const url = new URL(claims.confirmUrl);
      url.searchParams.set('challenge', challengeFor(verifier));
      return { verifier, url: url.href };
    },
    async confirmAuthorPreview(target: ReviewTarget & { authorId: string }, challenge: string) {
      if (!/^[a-f0-9]{64}$/.test(challenge) || !target.authorId || !await current(target)) return null;
      return origin.origin + reviewPath + '#' + sign(target, Date.now() + lifetime, browserScope(challenge));
    },
    async createReviewerPreviewUrl({ submissionId, version }: ReviewTarget) {
      const target = { submissionId, version };
      if (!await current(target)) return null;
      return origin.origin + reviewPath + '#' + sign(target, Date.now() + lifetime, 'link');
    },
    async exchange(token: string | undefined, verifier?: string) {
      const author = token?.startsWith(authorFormat.prefix);
      if (author && !verifier) return null;
      const access = await authorize(token, author ? browserScope(challengeFor(verifier!)) : 'link');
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
