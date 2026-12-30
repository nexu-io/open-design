import type { Context } from 'hono';
import { sanitizeAuthPopupAttemptId } from '../../shared/auth-popup.ts';
import { mergedSiteOrigins } from '../infra/merged-site.ts';
import { renderAuthPopupCallbackResponse } from './browser-handoff.ts';
import { mergedSiteCallbackUrl, requestAppOrigin } from './merged-site-auth.ts';
import type { AuthMiddlewareDeps } from './middleware.ts';
import { probe } from './journey.ts';
import type { AuthRoutesDeps } from './routes.ts';
import { finishOidcProbe, OidcAttempt } from './oidc-diagnostics.ts';
import { OIDC_TX_TTL_SEC } from './oidc.ts';
import { hasActiveBrowserSessionToken, OIDC_INTENT_COOKIE_NAME, OIDC_TX_COOKIE_NAME, parseCookies, readBrowserSessionToken, silentSessionBinding } from './session.ts';
import { sha256Hex } from './store.ts';

export const HOSTED_POPUP_TTL_SEC = 120;

// The hosted window proves the account. Only the originating page can start the
// matching silent exchange after it has checked that this attempt is still live.
export function hostedPopup(deps: AuthMiddlewareDeps, origin: string, cookies: Record<string, string>) {
  // The opener only knows its own random popup ID. Bind cancellation to
  // the HttpOnly transaction cookie too, so a late failure cannot cancel a newer login.
  const cancellationKey = (id: string, tx: string) =>
    'studio:popup-cancel:' + sha256Hex(JSON.stringify([origin, id, tx]));
  const enabled = deps.config.STUDIO_HOSTED_POPUP_ORIGIN === origin;
  const key = (id: string) => 'studio:popup:' + sha256Hex(JSON.stringify([origin, silentSessionBinding(cookies), id]));
  // During rollout a callback can reach a replica that no longer offers the dialog.
  // Without an explicit popup origin, only the sole trusted passthrough site can dismiss it.
  const sites = mergedSiteOrigins(deps.config.APP_MERGED_SITE_ORIGIN);
  const draining = !deps.config.STUDIO_HOSTED_POPUP_ORIGIN && deps.config.AUTH_MODE === 'oidc' &&
    deps.config.APP_MERGED_SITE_PASSTHROUGH && sites.length === 1 && sites[0] === origin && origin.startsWith('https://');
  const studioAttempt = (id?: string): id is string => Boolean(id?.startsWith('studio_') && sanitizeAuthPopupAttemptId(id));
  const accepts = (id?: string): id is string => enabled && studioAttempt(id);
  const completionId = (returnTo: string) => {
    if (!enabled) return null;
    const target = new URL(returnTo, origin);
    return target.pathname === '/auth/silent-complete' ? target.searchParams.get('popup_id') : null;
  };
  return {
    accepts,
    // Journey storage prefixes this binding with om:journey: and never consumes the popup proof.
    journeyKey: key,
    completionJourneyKey(returnTo: string) {
      const id = completionId(returnTo);
      return id && accepts(id) ? key(id) : undefined;
    },
    async rememberCancellation(id: string, tx: string, state: string) {
      if (!deps.cache?.getdel) return;
      try {
        await deps.cache.set(cancellationKey(id, tx), state, OIDC_TX_TTL_SEC);
      } catch {
        // fail-open: a missing cancellation record must not interrupt a successful provider login.
      }
    },
    async cancel(id: string | undefined, request: Request) {
      const tx = cookies[OIDC_TX_COOKIE_NAME];
      if (!accepts(id) || !tx || !deps.oidc) return false;
      const state = await deps.cache?.getdel?.(cancellationKey(id, tx));
      if (!state) return false;
      const result = await deps.oidc.resolveCancelledCallback({
        state, txCookieValue: tx, error: 'access_denied', attempt: new OidcAttempt(false),
        expectedCallbackUrl: mergedSiteCallbackUrl(deps.config, request) ?? null,
      });
      return result.verified && result.popup && result.popupAttemptId === id;
    },
    dismissOnly: (id?: string) => draining && studioAttempt(id),
    async record(id: string, userId: string) {
      if (!cookies[OIDC_INTENT_COOKIE_NAME] || !deps.cache?.getdel) return false;
      await deps.cache.set(key(id), userId, HOSTED_POPUP_TTL_SEC);
      return true;
    },
    async ready(id: string) {
      return Boolean(cookies[OIDC_INTENT_COOKIE_NAME] && await deps.cache?.get(key(id)));
    },
    async allows(returnTo: string, userId: string) {
      const id = completionId(returnTo);
      if (id === null) return true;
      return accepts(id) && await deps.cache?.getdel?.(key(id)) === userId;
    },
  };
}

/** Provider denial must never enter OIDC, even when a previous account is still signed in. */
export function hostedPopupError(deps: AuthMiddlewareDeps, c: Context) {
  const targetOrigin = requestAppOrigin(deps.config, c.req.raw);
  const attemptId = c.req.param('attemptId');
  const popup = hostedPopup(deps, targetOrigin, {});
  if (!popup.accepts(attemptId) && !popup.dismissOnly(attemptId)) {
    return deps.config.STUDIO_HOSTED_POPUP_ORIGIN ? c.notFound() : undefined;
  }
  const error = c.req.query('error');
  return renderAuthPopupCallbackResponse({
    status: error === 'access_denied' || error === 'user_cancelled_authorize' ? 'cancelled' : 'provider-error',
    attemptId, targetOrigin, returnTo: '/',
  });
}

export async function browserSessionStatus(deps: AuthRoutesDeps, c: Context) {
  c.header('Cache-Control', 'private, no-store');
  c.header('Vary', 'Cookie, Authorization');
  const authMode = deps.config.AUTH_MODE;
  if (authMode === 'dev') return c.json({ authenticated: true, authMode }, 200);
  const cookies = parseCookies(c.req.header('cookie'));
  const rawSession = readBrowserSessionToken(cookies);
  const authenticated = !!rawSession && await hasActiveBrowserSessionToken(deps.store, rawSession, { authMode, cache: deps.cache });
  void probe(c, deps.cache, deps.cloudTracking, cookies, authenticated);
  const clearProbe = finishOidcProbe(deps.config, cookies, authenticated);
  if (clearProbe) c.header('Set-Cookie', clearProbe, { append: true });
  const id = c.req.header('x-studio-popup-id');
  if (id && deps.config.STUDIO_HOSTED_POPUP_ORIGIN) {
    const popup = hostedPopup(deps, requestAppOrigin(deps.config, c.req.raw), cookies);
    if (popup.accepts(id)) return c.json({ authenticated, authMode, popupReady: await popup.ready(id) }, 200);
  }
  return c.json({ authenticated, authMode }, 200);
}
