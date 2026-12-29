import { createHash, randomBytes } from 'node:crypto';
import type { HttpBindings } from '@hono/node-server';
import type { Context } from 'hono';
import { Counter, Gauge } from 'prom-client';
import { studioCountryVary } from '../../shared/runtime-country.ts';
import {
  hasActiveBrowserSessionToken, oidcEndSessionOnLogoutCacheKeyForHash, parseCookies,
  readBrowserSessionToken, resolveBrowserSession, serializeCookie,
} from '../auth/session.ts';
import type { AuthKeyValueCache, AuthStore } from '../auth/store.ts';
import type { AppConfig } from '../infra/config.ts';
import { mergedSiteVary, resolveMergedSiteBase } from '../infra/merged-site.ts';
import { METRIC_NAME_PREFIX, metricsRegistry } from '../observability/metrics.ts';
import { isDocumentNavigation, legacyPageTarget, studioOrigin } from './legacy-page-navigation.ts';
import { appendVary } from './static-compression.ts';

const controlKey = 'om:rollout:apps-pages:v1';
const guestCookie = '__Host-om_apps_rollout';
const decisions = new Counter({
  name: `${METRIC_NAME_PREFIX}apps_navigation_total`, help: 'Eligible legacy navigations by rollout decision.',
  labelNames: ['page', 'percent', 'decision'], registers: [metricsRegistry],
});
const documents = new Counter({
  name: `${METRIC_NAME_PREFIX}rollout_documents_total`, help: 'Page responses at Game, including direct Studio arrivals.',
  labelNames: ['site', 'page', 'status'], registers: [metricsRegistry],
});
const readErrors = new Counter({
  name: `${METRIC_NAME_PREFIX}apps_navigation_read_errors_total`, help: 'Failed page eligibility checks.',
  labelNames: ['source', 'reason'], registers: [metricsRegistry],
});
const revision = new Gauge({
  name: `${METRIC_NAME_PREFIX}apps_rollout_revision`, help: 'Last observed control revision, zero on missing or failed read.',
  registers: [metricsRegistry],
});

function pageGroup(path: string): string {
  const head = path.replace(/^\/studios\//, '/').split('/')[1];
  if (!head) return 'root';
  if (head === 'super-agent') return 'agent';
  return ['game', 'motion', 'agent', 'explore', 'templates', 'editor', 'settings', 'open'].includes(head) ? head : 'other';
}

// A deadline stops waiting for a decision. Underlying store operations may still settle later.
async function boundedRead<T>(source: 'control' | 'session' | 'desktop', load: () => Promise<T>): Promise<T | undefined> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<undefined>(resolve => {
      timeout = setTimeout(() => {
        readErrors.inc({ source, reason: 'timeout' });
        resolve(undefined);
      }, 75);
    });
    return await Promise.race([load(), deadline]);
  } catch {
    readErrors.inc({ source, reason: 'error' });
    return undefined;
  } finally {
    clearTimeout(timeout);
  }
}

function bucket(kind: 'user' | 'guest', id: string) {
  return createHash('sha256').update('apps-pages:v1:' + kind + ':' + id).digest().readUInt32BE(0) % 10000;
}

type Session = Awaited<ReturnType<typeof resolveBrowserSession>> | undefined;

async function decide(cache: AuthKeyValueCache, session: Session, guest: string | undefined) {
  const raw = await boundedRead('control', () => cache.get(controlKey));
  const control = raw && /^v1:([1-9]\d{0,9}):(0|5|20|50|100)$/.exec(raw);
  revision.set(control ? Number(control[1]) : 0);
  if (!control) return { percent: 0, decision: raw === null ? 'unset' : 'control_error' };
  const percent = Number(control[2]);
  if (!percent) return { percent, decision: 'off' };
  if (session === undefined) return { percent, decision: 'session_error' };
  if (session) {
    const desktop = await boundedRead('desktop', () => cache.get(oidcEndSessionOnLogoutCacheKeyForHash(session.tokenHash)));
    if (desktop !== null) return { percent, decision: desktop ? 'desktop' : 'session_error' };
  }
  if (percent === 100) return { percent, decision: 'redirect' };
  const user = session?.auth.userId;
  const index = user ? bucket('user', user)
    : guest && /^[a-f0-9]{32}$/.test(guest) ? bucket('guest', guest) : null;
  if (index === null) return { percent, decision: 'new_guest' };
  return { percent, decision: index < percent * 100 ? 'redirect' : 'hold' };
}

export function createPageRollout(config: AppConfig, store: AuthStore, cache: AuthKeyValueCache) {
  const authMode = config.AUTH_MODE;
  const base = authMode === 'oidc' ? `Cookie, Authorization, ${studioCountryVary}` : studioCountryVary;
  const vary = mergedSiteVary(config, appendVary(appendVary(base, 'Accept-Language'), 'Accept-Encoding'));
  const privateHeaders = {
    'Cache-Control': 'private, no-store',
    Vary: vary + ', Accept, Sec-Fetch-Mode, Sec-Fetch-Dest',
  };

  return async (c: Context, alias = false) => {
    const request = c.req.raw;
    const incoming = (c.env as Partial<HttpBindings> | undefined)?.incoming;
    const target = authMode === 'oidc' && cache.getdel ? legacyPageTarget(config, request, incoming) : null;
    const cookies = parseCookies(request.headers.get('cookie'));
    const token = readBrowserSessionToken(cookies);
    // Preserve the original document probe outside the rollout. For eligible pages,
    // distinguish an inconclusive lookup from a confirmed guest and reuse it for HTML.
    const session = token && target
      ? await boundedRead('session', () => resolveBrowserSession(store, token, { authMode, cache }))
      : null;
    const hasSession = token && !target && !alias
      ? await hasActiveBrowserSessionToken(store, token, { authMode, cache })
      : session === undefined ? undefined : session !== null;
    const cloudAuthState = authMode === 'dev' ? 'dev'
      : request.headers.has('authorization') || hasSession ? 'session'
      : hasSession === undefined ? 'unknown' : 'guest';
    const page = pageGroup(new URL(request.url).pathname);
    const result = target ? await decide(cache, session, cookies[guestCookie]) : null;
    if (result) decisions.inc({ page, ...result });
    const redirect = target && result?.decision === 'redirect'
      ? new Response(null, { status: 302, headers: { ...privateHeaders, Location: target } })
      : null;
    const studio = !target && resolveMergedSiteBase(config, request)?.origin === studioOrigin && isDocumentNavigation(request);

    function finish(response: Response) {
      if (target) {
        for (const [key, value] of Object.entries(privateHeaders)) response.headers.set(key, value);
        // Let the legacy alias land on its original page before issuing the first guest cookie.
        if (!alias && result?.decision === 'new_guest') {
          response.headers.append('Set-Cookie', serializeCookie(guestCookie, randomBytes(16).toString('hex'), {
            secure: true, maxAgeSec: 7 * 86400,
          }));
        }
      }
      if (studio || target) documents.inc({ site: studio ? 'studio' : 'apps', page, status: response.status });
      return response;
    }
    return { cookies, hasSession, cloudAuthState, redirect, finish, vary, eligible: Boolean(target) };
  };
}
