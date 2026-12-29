import { randomUUID } from 'node:crypto';
import { GITHUB_EMAIL_UNVERIFIED_MESSAGE } from '../../shared/auth-popup.ts';
import githubEmailTranslations from '../../shared/github-email-ui.json' with { type: 'json' };
import { sanitizeEntryId, sanitizeHookId } from '../cloud-tracking.ts';
import { resolvePreloadLocale } from '../entrypoints/route-preloads.ts';
import type { VerifiedOidcTransaction } from './oidc.ts';
import { assertSafeReturnTo, randomBase64Url } from './store.ts';

function escapeHtmlText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Same-origin design-system entry for upgrade notice pages; its `@font-face` fonts load from the same origin. */
const UPGRADE_NOTICE_STYLESHEET_PATH = '/design-system/ui.css';
/**
 * Notice pages render no script, image or frame; they may only load the design-system stylesheet and
 * its fonts from this origin, plus the page-local layout `<style>`.
 */
const UPGRADE_NOTICE_CSP = "default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'";

export function renderUpgradeHandoffNoticeHtml(options: {
  title: string;
  heading: string;
  message: string;
  messageLocale?: string;
  primaryHref: string;
  primaryLabel: string;
  secondaryHref?: string;
  secondaryLabel?: string;
}): string {
  const secondaryAction =
    options.secondaryHref && options.secondaryLabel
      ? `<a class="ui-button" href="${escapeHtmlText(options.secondaryHref)}">${escapeHtmlText(options.secondaryLabel)}</a>`
      : '';
  // Appearance comes from the shared design system (same-origin `/design-system/ui.css`); without a
  // data-theme attribute it follows the system light/dark preference. Local rules are layout only.
  return `<!doctype html>
<html lang="en" data-motion-ui>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtmlText(options.title)}</title>
    <link rel="stylesheet" href="${UPGRADE_NOTICE_STYLESHEET_PATH}" />
    <style>
      body { display: grid; place-items: center; min-height: 100vh; min-height: 100dvh; padding: var(--motion-space-24) var(--motion-space-16); background: var(--motion-shell); }
      main { width: 100%; max-width: 440px; padding: var(--motion-space-28) var(--motion-space-32); border: 1px solid var(--motion-border); border-radius: var(--motion-radius-lg); background: var(--motion-raised); box-shadow: var(--motion-shadow-md); text-align: center; }
      h1 { margin-bottom: var(--motion-space-10); color: var(--motion-strong); font-size: var(--motion-text-heading); font-weight: var(--motion-weight-semibold); }
      p { margin-bottom: var(--motion-space-20); color: var(--motion-muted); }
      .actions { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--motion-space-8); }
    </style>
  </head>
  <body>
    <main>
      <h1>${escapeHtmlText(options.heading)}</h1>
      <p${options.messageLocale ? ` lang="${escapeHtmlText(options.messageLocale)}"` : ''}>${escapeHtmlText(options.message)}</p>
      <div class="actions">
        <a class="ui-button ui-button--primary" href="${escapeHtmlText(options.primaryHref)}">${escapeHtmlText(options.primaryLabel)}</a>
        ${secondaryAction}
      </div>
    </main>
  </body>
</html>`;
}

export function htmlNoticeResponse(status: number, html: string, headers?: Headers, script?: string): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('content-type', 'text/html; charset=utf-8');
  responseHeaders.set('cache-control', 'no-store');
  responseHeaders.set('pragma', 'no-cache');
  responseHeaders.set('referrer-policy', 'no-referrer');
  const nonce = script ? randomBase64Url(18) : null;
  responseHeaders.set('content-security-policy', nonce ? `${UPGRADE_NOTICE_CSP}; script-src 'nonce-${nonce}'` : UPGRADE_NOTICE_CSP);
  if (nonce) html = html.replace('<head>', () => `<head><script nonce="${nonce}">${script}</script>`);
  responseHeaders.set('x-content-type-options', 'nosniff');
  return new Response(html, { status, headers: responseHeaders });
}

/** Browser navigations ask for HTML; API clients and tests that ask for JSON keep the JSON error body. */
export function prefersHtmlResponse(acceptHeader: string | undefined): boolean {
  const accept = (acceptHeader ?? '').toLowerCase();
  return accept.includes('text/html') && !accept.includes('application/json');
}

export function appendLoginEntry(params: URLSearchParams, hook?: string, entry?: string) {
  const hookId = sanitizeHookId(hook);
  if (!hookId) return;
  params.set('hook_id', hookId);
  params.set('entry_id', sanitizeEntryId(entry) ?? randomUUID());
}

/**
 * Shown when an interactive sign-in callback fails, so the browser never lands on a raw JSON error with no way back.
 * - Server errors ask to try again.
 * - An unverified attempt (its state expired, was already used, or was replaced by a newer attempt) asks to sign in
 *   again.
 * - A verified attempt that still failed (AMR rejected the account, or the identity provider refused the code) asks to
 *   sign in again with `prompt=login`: the identity provider shows its sign-in page, so the retry cannot silently return
 *   to the same rejection, the user may pick another account there, and the current session is not revoked.
 */
export function renderSignInFailedHtml(options: {
  status: number;
  verified: VerifiedOidcTransaction | null;
  githubEmailUnverified?: boolean;
  acceptLanguage?: string;
  restartDestination?: string;
  trackingSuppressed: boolean;
}): string {
  const kind = options.status >= 500 ? 'retry' : options.verified ? 'rejected' : 'expired';
  const params = new URLSearchParams();
  // Only a rejected account forces the identity provider's sign-in page. An expired or unbound attempt restarts like
  // an ordinary sign-in, so a still-valid OpenDesign session completes it without asking again.
  if (kind === 'rejected') params.set('prompt', 'login');
  params.set('returnTo', assertSafeReturnTo(options.verified?.returnTo ?? options.restartDestination));
  // A restart bookmark proves a destination only. Never infer consent from it,
  // a device cookie, or any callback query parameter.
  if (!options.verified || options.verified.trackingSuppressed || options.trackingSuppressed) {
    params.set('tracking', 'off');
  } else {
    appendLoginEntry(params, options.verified.hookId ?? 'other_hook', options.verified.entryId);
  }
  const locale = options.githubEmailUnverified && kind === 'rejected'
    ? resolvePreloadLocale(options.acceptLanguage) ?? 'en' : undefined;
  const translations: Record<string, Record<string, string>> = githubEmailTranslations;
  return renderUpgradeHandoffNoticeHtml({
    title: 'Sign in to OpenDesign',
    heading: 'Sign-in did not finish',
    messageLocale: locale,
    message: locale ? translations[locale]?.[GITHUB_EMAIL_UNVERIFIED_MESSAGE] ?? GITHUB_EMAIL_UNVERIFIED_MESSAGE : {
      retry: 'We could not complete sign-in right now. Please try again in a moment.',
      rejected: 'We could not sign you in. Sign in again, or use another account.',
      expired: 'This sign-in link has expired or was already used. Sign in again to continue.',
    }[kind],
    primaryHref: `/auth/login?${params.toString()}`,
    primaryLabel: { retry: 'Try again', rejected: 'Sign in again', expired: 'Sign in again' }[kind],
    secondaryHref: '/',
    secondaryLabel: 'Back to Studio',
  });
}

export function renderUpgradeHandoffUnavailableHtml(retryPath: string): string {
  return renderUpgradeHandoffNoticeHtml({
    title: 'OpenDesign Account Verification Required',
    heading: 'Unable to verify billing handoff',
    message: 'We could not bind your current OpenDesign account for checkout. To avoid billing the wrong account, please retry in a moment.',
    primaryHref: retryPath,
    primaryLabel: 'Retry',
  });
}
