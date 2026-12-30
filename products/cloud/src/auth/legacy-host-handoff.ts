/**
 * Merged-site sign-in hand-off: carries a signed-in visitor of the application host (`APP_PUBLIC_ORIGIN`) over to the
 * merged host (`APP_MERGED_SITE_ORIGIN`, sign-in routes under its auth prefix) without asking for credentials. Both
 * hosts reach this backend; the gateway marks merged-host requests (see `src/infra/merged-site.ts`).
 *
 * 1. Merged host `GET /auth/legacy-handoff/start?returnTo=/studio/...`: sets a 120-second state cookie scoped to the
 *    hand-off path and redirects to the application host's page, passing only `sha256(state)` and `returnTo`.
 * 2. Application host `GET /auth/legacy-handoff` (top-level navigation only): with a valid session it stores a 60-second
 *    single-use code and serves a small page that reads local drafts through the collector hooks and navigates to the
 *    merged host's complete route, the drafts in the URL fragment. Without a session it redirects there with
 *    `error=no_session`.
 * 3. Merged host `GET /auth/legacy-handoff/complete?code=...`: consumes the code with GETDEL, checks it against the state
 *    cookie, re-checks the application-host session and the AMR account, and creates a new session that expires no
 *    later than that session and joins its sign-in lineage. A merged-host session that is already active is kept.
 *
 * In passthrough mode a verified guest response can instead start one top-level prompt=none transaction.
 * Both ends are fixed by configuration; no request parameter names a host. Responses are `no-store` with
 * `Referrer-Policy: no-referrer`; the access log records route templates only, never the code. Every route is
 * registered only while `APP_MERGED_SITE_ORIGIN` is set.
 */
import { ACCOUNT_SCOPE_STORAGE_KEY, PRODUCT_CARRY_COLLECTOR_SOURCE } from '../../shared/studio-products.ts';
import { Hono, type Env } from 'hono';
import {
  LEGACY_HANDOFF_CARRY_MAX_CHARS,
  type LegacyHandoffCarryCollectorSource,
  type LegacyHandoffProductCollector,
} from './legacy-handoff-carry.ts';
import { DRAFT_CARRY_COLLECTOR_SOURCE } from '../../shared/draft-carry.ts';
import { fromPublic, type PublicBase } from '../../shared/public-base.ts';
import type { AuthContext, AuthMode } from '../contracts/auth.ts';
import { createLogger } from '../infra/logger.ts';
import {
  configuredMergedSiteBase,
  mergedSiteOrigins,
  MERGED_SITE_KEEP_LOCATION_HEADER,
  resolveMergedSiteBase,
  type MergedSiteConfig,
} from '../infra/merged-site.ts';
import type { OidcService } from './oidc.ts';
import { EMBEDDED_AUTH_COOKIE } from './embedded-auth.ts';
import {
  handoffGroupKey, handoffTransactionKey, HANDOFF_COOKIE_PREFIX, HANDOFF_SILENT_PREFIX, silentSignInCookie, SILENT_SIGNIN_COOKIE_MAX_AGE_SEC,
} from './silent-signin.ts';
import { serializeScriptJson } from './browser-handoff.ts';
import {
  clearCookie,
  createBrowserSession,
  isHttpsOrigin,
  parseCookies,
  readBrowserSessionToken,
  resolveBrowserSession,
  resolveBrowserSessionByTokenHash,
  revokeBrowserSession,
  serializeCookie,
  SESSION_COOKIE_NAME,
  OIDC_TX_COOKIE_NAME,
  silentSessionBinding,
} from './session.ts';
import { claimSessionLineage, copySessionCapabilities, MAX_SESSION_LINEAGE_MEMBERS } from './session-lineage.ts';
import {
  assertSafeReturnTo,
  randomBase64Url,
  sha256Hex,
  timingSafeStringEqual,
  type AuthKeyValueCache,
  type AuthStore,
} from './store.ts';

export const LEGACY_HANDOFF_PAGE_PATH = '/auth/legacy-handoff';
export const LEGACY_HANDOFF_START_PATH = '/auth/legacy-handoff/start';
export const LEGACY_HANDOFF_COMPLETE_PATH = '/auth/legacy-handoff/complete';
export const LEGACY_HANDOFF_STATE_COOKIE = 'om_legacy_handoff';
const STATE_COOKIE_PATH = '/auth/legacy-handoff';
const STATE_TTL_SEC = 120;
export const LEGACY_HANDOFF_CODE_TTL_SEC = 60;
const RANDOM_32_BYTES = /^[A-Za-z0-9_-]{43}$/;
const SHA256_HEX = /^[a-f0-9]{64}$/;
const CLIENT_ATTEMPT = /^[a-f0-9]{32}$/;
const PASSTHROUGH_STATE = /^([A-Za-z0-9_-]{43})(?:\.([a-f0-9]{32}))?(?:~([a-f0-9]{64}))?$/;
const MAX_RETURN_TO_LENGTH = 2048;

export function legacyHandoffCodeKey(codeHash: string): string {
  return `om:auth:legacy-handoff:${codeHash}`;
}

export interface LegacyHostHandoffDeps {
  readonly config: MergedSiteConfig & { readonly AUTH_MODE: AuthMode };
  readonly store: AuthStore;
  readonly cache?: AuthKeyValueCache;
  readonly oidc?: OidcService;
  readonly amrIdentity?: {
    verifyAndEnrichAuthContext(
      store: AuthStore,
      auth: AuthContext,
      options?: { bypassCache?: boolean },
    ): Promise<AuthContext>;
  };
  /** Optional overrides for the inline draft and product collectors. */
  readonly carryCollectorSource?: LegacyHandoffCarryCollectorSource;
  readonly collectProducts?: LegacyHandoffProductCollector;
  readonly now?: () => number;
}

interface HandoffCodeRecord {
  readonly v: 1;
  readonly userId: string;
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly tokenHash: string;
  readonly stateHash: string;
  readonly returnTo: string;
  /** Absent on codes issued before issuance logging was enabled. */
  readonly issuedAt?: number;
  readonly expiresAt: number;
}

// Count whole UTC minutes once their last code has expired. A missing completion stays in the denominator.
function issuanceFields(record: HandoffCodeRecord | null, completedAt?: number) {
  const issuedAt = record?.issuedAt;
  if (typeof issuedAt !== 'number' || !Number.isSafeInteger(issuedAt) ||
      record?.expiresAt !== issuedAt + LEGACY_HANDOFF_CODE_TTL_SEC * 1000) return {};
  const issuedMinute = Math.floor(issuedAt / 60_000);
  return completedAt === undefined ? { issuedMinute } : { issuedMinute, elapsedMs: completedAt - issuedAt };
}

function parseCodeRecord(raw: string | null): HandoffCodeRecord | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<HandoffCodeRecord>;
    const strings = [value.userId, value.workspaceId, value.sessionId, value.tokenHash, value.stateHash, value.returnTo];
    if (value.v !== 1 || strings.some(entry => typeof entry !== 'string' || !entry) || typeof value.expiresAt !== 'number') return null;
    return value as HandoffCodeRecord;
  } catch {
    // fail-open: an unreadable record is treated as no record, so it cannot be redeemed.
    return null;
  }
}

/**
 * A `returnTo` the hand-off may navigate to: a relative public page path under the page prefix, without a fragment,
 * dot segments, encoded separators or a sign-in/API prefix. Null for anything else.
 */
export function legacyHandoffReturnTo(value: string | null | undefined, base: PublicBase): string | null {
  if (!value || value.length > MAX_RETURN_TO_LENGTH || assertSafeReturnTo(value) !== value) return null;
  // Encoded separators in a business query are data. Still validate the raw path before URL normalization.
  const singlePrefix = [base.authPrefix, base.apiPrefix, base.assetPrefix].every(prefix => prefix === base.pagePrefix);
  const path = singlePrefix ? value.split('?', 1)[0]! : value;
  if (value.includes('#') || /%(?:2e|2f|5c)/i.test(path)) return null;
  let url: URL;
  try {
    url = new URL(value, 'http://return.invalid');
  } catch {
    // fail-open: an unparsable path is treated as no return target.
    return null;
  }
  if (url.origin !== 'http://return.invalid' || url.pathname + url.search !== value) return null;
  const internal = fromPublic(url.pathname, base);
  if (internal === url.pathname || /^\/(oauth|\.well-known)(?:\/|$)/.test(internal)) return null;
  return value;
}

function encodeStateCookie(state: string, returnTo: string): string {
  return `${state}.${Buffer.from(returnTo, 'utf8').toString('base64url')}`;
}

function parseStateCookie(value: string | undefined, base: PublicBase, passthrough = false) {
  if (!value) return null;
  const dot = passthrough ? value.lastIndexOf('.') : value.indexOf('.');
  const state = value.slice(0, dot);
  const parts = passthrough ? PASSTHROUGH_STATE.exec(state) : RANDOM_32_BYTES.exec(state);
  if (dot < 0 || !parts) return null;
  const returnTo = legacyHandoffReturnTo(Buffer.from(value.slice(dot + 1), 'base64url').toString('utf8'), base);
  return returnTo ? { state, returnTo, attempt: parts[2], group: parts[3] } : null;
}

/** `navigation` for a top-level document navigation, `unknown` for a browser without fetch metadata, else `rejected`. */
function navigationKind(request: Request): 'navigation' | 'unknown' | 'rejected' {
  const mode = request.headers.get('sec-fetch-mode');
  const dest = request.headers.get('sec-fetch-dest');
  if (mode === null && dest === null) return 'unknown';
  return mode === 'navigate' && dest === 'document' ? 'navigation' : 'rejected';
}

function protectiveHeaders(headers: Headers): Headers {
  headers.set('Cache-Control', 'no-store');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Content-Security-Policy', "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  return headers;
}

function refusal(status: 403 | 404 | 405): Response {
  const headers = protectiveHeaders(new Headers({ 'Content-Type': 'text/plain; charset=utf-8' }));
  if (status === 405) headers.set('Allow', 'GET');
  return new Response(status === 405 ? 'Method Not Allowed' : status === 403 ? 'Forbidden' : 'Not Found', { status, headers });
}

function escapeHtmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * The application host's hand-off page: reads local data through the hooks, then replaces itself with the merged
 * host's complete URL plus the carry fragment. Without script it still continues, without the local data.
 */
export function renderLegacyHandoffPage(
  target: string,
  hooks: Pick<LegacyHostHandoffDeps, 'carryCollectorSource' | 'collectProducts'> = {},
  expectedScope?: string,
): Response {
  const nonce = randomBase64Url(18);
  const readProducts = hooks.collectProducts
    ? `(${hooks.collectProducts.toString()})(window.localStorage)`
    : `(${PRODUCT_CARRY_COLLECTOR_SOURCE})(window)`;
  const script = `(function () {
  var target = ${serializeScriptJson(target)};
  var fragment = '';
  try {
    var products = [];
    try {
      var expected = ${serializeScriptJson(expectedScope ?? '')};
      if (!expected || window.localStorage.getItem(${serializeScriptJson(ACCOUNT_SCOPE_STORAGE_KEY)}) === expected) {
        products = ${readProducts};
      }
    } catch (e) { products = []; }
    if (!Array.isArray(products)) products = [];
    var carried = (${hooks.carryCollectorSource ?? DRAFT_CARRY_COLLECTOR_SOURCE})(window, { products: products, expectedScope: expected });
    var value = carried && typeof carried.value === 'string' ? carried.value : '';
    if (value && value.length <= ${LEGACY_HANDOFF_CARRY_MAX_CHARS} && /^[A-Za-z0-9_-]+$/.test(value)) fragment = '#og_carry=' + value;
  } catch (e) {
    fragment = '';
  }
  window.location.replace(target + fragment);
})();`;
  if (/<\/script/i.test(script)) throw new Error('Hand-off page hooks must not contain a closing script tag.');
  const headers = protectiveHeaders(new Headers({ 'Content-Type': 'text/html; charset=utf-8' }));
  headers.set('Content-Security-Policy',
    `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`);
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex"><title>Signing you in</title>
<noscript><meta http-equiv="refresh" content="0;url=${escapeHtmlAttr(target)}"></noscript></head>
<body><script nonce="${nonce}">${script}</script></body></html>`;
  return new Response(body, { status: 200, headers });
}

/** The three hand-off routes, or null while the merged site is off or the cache cannot consume codes atomically. */
export function createLegacyHostHandoffRoutes(deps: LegacyHostHandoffDeps): Hono | null {
  const origins = mergedSiteOrigins(deps.config.APP_MERGED_SITE_ORIGIN);
  const cache = deps.cache;
  if (!origins.length || deps.config.TRUST_PROXY_HOPS <= 0 || !cache?.getdel) return null;
  const getdel = cache.getdel.bind(cache);
  const now = deps.now ?? (() => Date.now());
  const log = createLogger({ bindings: { component: 'legacy-handoff' } });
  const appOrigin = new URL(deps.config.APP_PUBLIC_ORIGIN).origin;
  const multiple = origins.length > 1;
  const stateKey = (hash: string) => `om:auth:legacy-handoff:origin:${hash}`;
  const codeKey = (code: string, origin: string) =>
    legacyHandoffCodeKey(sha256Hex(multiple ? origin + ':' + code : code));
  const silent = deps.config.APP_MERGED_SITE_PASSTHROUGH && deps.config.AUTH_MODE === 'oidc' ? deps.oidc : undefined;
  // A later tab must not replace the earlier tab's target or clear its pending cookie.
  const passthrough = deps.config.APP_MERGED_SITE_PASSTHROUGH;
  const stateName = (hash: string) => passthrough ? LEGACY_HANDOFF_STATE_COOKIE + '_' + hash : LEGACY_HANDOFF_STATE_COOKIE;
  // Co-locate an origin's claims for atomic consumption on Redis Cluster.
  const authorizationKey = (origin: string, group: string) =>
    `om:auth:legacy-handoff:authorization:{${sha256Hex(origin)}}:${group}`;
  const readGroup = cache.get.bind(cache);
  async function pendingGroups(cookies: Record<string, string>, base: PublicBase): Promise<string[]> {
    const groups: string[] = [];
    const seen = new Set<string>();
    for (const [name, value] of Object.entries(cookies)) {
      if (!name.startsWith(LEGACY_HANDOFF_STATE_COOKIE + '_')) continue;
      const previous = parseStateCookie(value, base, true);
      if (!previous) continue;
      const hash = sha256Hex(previous.state);
      if (stateName(hash) !== name) continue;
      const group = previous.group ?? hash;
      if (seen.has(group)) continue;
      seen.add(group);
      // A closed tab can leave a valid target cookie after its sibling consumed the claim.
      // Discovery grants no authorization. Completion must still claim the target group.
      try {
        if (await readGroup(handoffGroupKey(group)) === base.origin) groups.push(group);
      } catch {
        // On an uncertain read, keep the existing group rather than issuing a competing claim.
        groups.push(group);
      }
    }
    return groups;
  }
  const attemptKey = (hash: string, origin: string, target: string) =>
    `om:auth:legacy-handoff:attempt:${hash}:${sha256Hex(origin + target)}`;
  const missKey = (hash: string) => `om:auth:legacy-handoff:miss:${hash}`;
  const sessionOptions = { authMode: deps.config.AUTH_MODE, cache };

  async function amrAccountActive(auth: AuthContext, bypassCache: boolean): Promise<boolean> {
    if (deps.config.AUTH_MODE !== 'oidc' || !deps.amrIdentity) return true;
    try {
      await deps.amrIdentity.verifyAndEnrichAuthContext(deps.store, auth, { bypassCache });
      return true;
    } catch {
      // fail-closed: a suspended account or an unreachable AMR ends the hand-off; normal sign-in remains.
      return false;
    }
  }

  const app = new Hono();

  app.all(LEGACY_HANDOFF_START_PATH, async (c) => {
    const base = resolveMergedSiteBase(deps.config, c.req.raw);
    if (!base) return c.notFound();
    if (c.req.method !== 'GET') return refusal(405);
    const returnTo = legacyHandoffReturnTo(c.req.query('returnTo'), base) ?? base.pagePrefix;
    if (c.req.query('check') === '1') {
      // Studio reads only whether this redirect survives the proxies in front. It creates no state.
      // Those proxies accept nothing but the exact shape of a real hand-off, so use one with an unusable hash.
      const probe = new URL(LEGACY_HANDOFF_PAGE_PATH, appOrigin);
      probe.searchParams.set('sh', '0'.repeat(64));
      probe.searchParams.set('returnTo', returnTo);
      return new Response(null, { status: 302, headers: protectiveHeaders(new Headers({
        Location: probe.toString(), [MERGED_SITE_KEEP_LOCATION_HEADER]: '1',
      })) });
    }
    if (navigationKind(c.req.raw) === 'rejected') return refusal(403);
    const clientAttempt = c.req.query('attempt') ?? '';
    const cookies = parseCookies(c.req.header('cookie'));
    // Two completions can already be on the wire before either browser response sets an OIDC cookie.
    // Link overlapping starts to one atomic authorization claim, but keep their return targets independent.
    const group = silent && (await pendingGroups(cookies, base))[0];
    const state = randomBase64Url(32) + (silent && CLIENT_ATTEMPT.test(clientAttempt) ? '.' + clientAttempt : '')
      + (group ? '~' + group : '');
    const target = new URL(LEGACY_HANDOFF_PAGE_PATH, appOrigin);
    const hash = sha256Hex(state);
    if (multiple) {
      try {
        await cache.set(stateKey(hash), base.origin, STATE_TTL_SEC);
      } catch {
        // Fail closed when the application host cannot recover the initiating origin.
        return refusal(403);
      }
    }
    if (silent && navigationKind(c.req.raw) === 'navigation') {
      // Bind the whole round trip to this browser's sign-in intent, including a logout while away.
      const binding = silentSessionBinding(cookies);
      try {
        if (!group) {
          await cache.set(authorizationKey(base.origin, hash), base.origin, STATE_TTL_SEC);
          await cache.set(handoffGroupKey(hash), base.origin, STATE_TTL_SEC);
        }
        await cache.set(attemptKey(hash, base.origin, returnTo), binding, STATE_TTL_SEC);
      } catch {
        log.info('Legacy hand-off will skip silent authorization', { reason: 'cache_unavailable' });
      }
    }
    target.searchParams.set('sh', hash);
    target.searchParams.set('returnTo', returnTo);
    const headers = protectiveHeaders(new Headers({ Location: target.toString() }));
    headers.set(MERGED_SITE_KEEP_LOCATION_HEADER, '1');
    headers.append('Set-Cookie', serializeCookie(stateName(hash), encodeStateCookie(state, returnTo), {
      httpOnly: true, secure: isHttpsOrigin(base.origin), sameSite: 'Lax', path: STATE_COOKIE_PATH, maxAgeSec: STATE_TTL_SEC,
    }));
    return new Response(null, { status: 302, headers });
  });

  app.all(LEGACY_HANDOFF_PAGE_PATH, async (c) => {
    // The page belongs to the application host; the merged host never serves it.
    if (resolveMergedSiteBase(deps.config, c.req.raw)) return c.notFound();
    if (c.req.method !== 'GET') return refusal(405);
    const navigation = navigationKind(c.req.raw);
    if (navigation === 'rejected') return refusal(403);
    const stateHash = c.req.query('sh') ?? '';
    if (!SHA256_HEX.test(stateHash)) return refusal(403);
    const selected = multiple ? await getdel(stateKey(stateHash)).catch(() => {
      // fail-open: one-time handoff state lookup failures reject the handoff.
      return null;
    }) : origins[0];
    const mergedBase = selected && configuredMergedSiteBase(deps.config, selected);
    if (!mergedBase) return refusal(403);
    const completeUrl = `${mergedBase.origin}${mergedBase.authPrefix}${LEGACY_HANDOFF_COMPLETE_PATH}`;
    const returnTo = legacyHandoffReturnTo(c.req.query('returnTo'), mergedBase) ?? mergedBase.pagePrefix;
    const selector = passthrough ? '&sh=' + stateHash : '';
    const noSession = (reason: string, miss?: string) => {
      log.info('Legacy sign-in hand-off found no session', { reason });
      const headers = protectiveHeaders(new Headers({ Location: `${completeUrl}?error=no_session` + (miss ? '&miss=' + miss : '') + selector }));
      return new Response(null, { status: 302, headers });
    };
    if (navigation !== 'navigation') return noSession('no_fetch_metadata');
    const rawSession = readBrowserSessionToken(parseCookies(c.req.header('cookie')));
    // fail-open: a session that cannot be resolved counts as none; the merged host falls back to normal sign-in.
    const session = rawSession ? await resolveBrowserSession(deps.store, rawSession, sessionOptions).catch(() => null) : null;
    if (!session) {
      // Only a genuine guest navigation may advance to OIDC. A failed lookup or inactive account must not.
      if (silent && !rawSession) {
        const key = attemptKey(stateHash, mergedBase.origin, returnTo);
        // fail-open: No proof is issued if the initiating intent cannot be read.
        const binding = await getdel(key).catch(() => null);
        if (binding) {
          const miss = randomBase64Url(32);
          const proof = JSON.stringify([stateHash, mergedBase.origin, returnTo, binding]);
          try {
            await cache.set(missKey(sha256Hex(miss)), proof, LEGACY_HANDOFF_CODE_TTL_SEC);
            return noSession('no_session', miss);
          } catch {
            return noSession('miss_store_failed');
          }
        }
      }
      return noSession('no_session');
    }
    if (!await amrAccountActive(session.auth, false)) return noSession('account_inactive');
    const code = randomBase64Url(32);
    const issuedAt = now();
    const record: HandoffCodeRecord = {
      v: 1,
      userId: session.auth.userId,
      workspaceId: session.auth.workspaceId,
      sessionId: session.auth.sessionId ?? '',
      tokenHash: session.tokenHash,
      stateHash,
      returnTo,
      issuedAt,
      expiresAt: issuedAt + LEGACY_HANDOFF_CODE_TTL_SEC * 1000,
    };
    if (!record.sessionId) return noSession('no_session');
    try {
      await cache.set(codeKey(code, mergedBase.origin), JSON.stringify(record), LEGACY_HANDOFF_CODE_TTL_SEC);
    } catch {
      // fail-closed: without a stored code the merged host falls back to normal sign-in.
      return noSession('code_store_failed');
    }
    if (record.expiresAt <= now()) return noSession('code_expired');
    log.info('Legacy sign-in hand-off issued', { outcome: 'issued', ...issuanceFields(record) });
    if (deps.config.APP_MERGED_SITE_PASSTHROUGH) {
      // Transfer the session without rendering collectors or inheriting a caller's fragment.
      const headers = protectiveHeaders(new Headers({ Location: `${completeUrl}?code=${code}${selector}#` }));
      return new Response(null, { status: 302, headers });
    }
    return renderLegacyHandoffPage(`${completeUrl}?code=${code}`, deps, `${record.userId}:${record.workspaceId}`);
  });

  app.all(LEGACY_HANDOFF_COMPLETE_PATH, async (c) => {
    const base = resolveMergedSiteBase(deps.config, c.req.raw);
    if (!base) return c.notFound();
    if (c.req.method !== 'GET') return refusal(405);
    const navigation = navigationKind(c.req.raw);
    if (navigation === 'rejected') return refusal(403);
    const cookies = parseCookies(c.req.header('cookie'));
    const hash = c.req.query('sh') ?? '';
    const name = stateName(hash);
    const parsed = !passthrough || SHA256_HEX.test(hash) ? parseStateCookie(cookies[name], base, passthrough) : null;
    const pending = parsed && (!passthrough || timingSafeStringEqual(sha256Hex(parsed.state), hash)) ? parsed : null;
    const headers = protectiveHeaders(new Headers());
    if (!passthrough || pending) {
      headers.append('Set-Cookie', clearCookie(name, isHttpsOrigin(base.origin), STATE_COOKIE_PATH));
    }
    const fallback = pending?.returnTo ?? base.pagePrefix;
    const code = c.req.query('code') ?? '';
    // Consume first: a code works at most once, whatever happens next (including an `error` sent along with it).
    // fail-open: an unreadable code counts as invalid and ends in normal sign-in.
    const raw = RANDOM_32_BYTES.test(code) ? await getdel(codeKey(code, base.origin)).catch(() => null) : null;
    const record = parseCodeRecord(raw);
    // The page's local data rides in the URL fragment, which a redirect without one keeps. Only a hand-off that ends
    // with this person signed in keeps it; every other outcome replaces it with an empty fragment, so another account
    // signed in on the merged host never receives it.
    const finish = (location: string, outcome: string, keepCarry = false) => {
      log.info('Legacy sign-in hand-off finished', { outcome, ...issuanceFields(record, now()) });
      headers.set('Location', keepCarry && !deps.config.APP_MERGED_SITE_PASSTHROUGH ? location : `${location}#`);
      return new Response(null, { status: 302, headers });
    };
    const miss = c.req.query('miss') ?? '';
    if (silent && pending && navigation === 'navigation' && RANDOM_32_BYTES.test(miss) &&
        new URL(c.req.url).search === '?error=no_session&miss=' + miss + '&sh=' + hash) {
      // fail-open: An unreadable proof returns the visitor to the guest page.
      const proof = await getdel(missKey(sha256Hex(miss))).catch(() => null);
      const expected = JSON.stringify([sha256Hex(pending.state), base.origin, fallback, silentSessionBinding(cookies)]);
      if (proof !== expected ||
          cookies[OIDC_TX_COOKIE_NAME] || cookies[EMBEDDED_AUTH_COOKIE] ||
          Object.keys(cookies).some(name => name.startsWith(HANDOFF_COOKIE_PREFIX))) {
        return finish(fallback, 'silent_skipped');
      }
      const claimed: string[] = [];
      try {
        const token = readBrowserSessionToken(cookies);
        if (token && await resolveBrowserSession(deps.store, token, sessionOptions)) {
          return finish(fallback, 'no_session_already_signed_in');
        }
        // The verified state binds this target to its original group, even after that group closes.
        // Independent starts can overlap. A stale target must never consume a live sibling's claim.
        const targetGroup = pending.group ?? hash;
        const groups = [...new Set([targetGroup, ...await pendingGroups(cookies, base)])];
        const keys = groups.map(group => authorizationKey(base.origin, group));
        const won = keys.length === 1
          ? await getdel(keys[0]!) === base.origin
          : await cache.consumeMatching?.(keys, base.origin);
        if (!won) return finish(fallback, 'silent_already_claimed');
        claimed.push(...groups);
        const attempt = pending.attempt;
        const login = await silent.startLogin(fallback, {
          callbackUrl: base.origin + base.authPrefix + '/auth/callback',
          prompt: 'none', statePrefix: HANDOFF_SILENT_PREFIX + (attempt ? attempt + '.' : ''), trackingSuppressed: true,
        });
        await cache.set(handoffTransactionKey(login.txCookieValue), claimed.join(','), SILENT_SIGNIN_COOKIE_MAX_AGE_SEC);
        await silent.prepareSilentSession(login.txCookieValue, silentSessionBinding(cookies), SILENT_SIGNIN_COOKIE_MAX_AGE_SEC);
        headers.append('Set-Cookie', silentSignInCookie(login.state, login.txCookieValue, isHttpsOrigin(base.origin)));
        claimed.length = 0; // The verified callback or cancellation now owns cleanup.
        return finish(login.authorizationUrl, 'silent_started');
      } catch {
        return finish(fallback, 'silent_unavailable');
      } finally {
        for (const group of claimed) {
          await cache.del(handoffGroupKey(group)).catch(() => {
            log.warn('Unable to release a failed silent sign-in group');
          });
        }
      }
    }
    if (c.req.query('error')) return finish(fallback, 'no_session');
    if (!RANDOM_32_BYTES.test(code)) return finish(fallback, 'missing_code');
    if (!record || record.expiresAt <= now()) return finish(fallback, 'invalid_code');
    if (navigation !== 'navigation') return finish(fallback, 'no_fetch_metadata');
    if (!pending || !timingSafeStringEqual(sha256Hex(pending.state), record.stateHash) || pending.returnTo !== record.returnTo) {
      return finish(fallback, 'state_mismatch');
    }
    const returnTo = legacyHandoffReturnTo(record.returnTo, base);
    if (!returnTo) return finish(base.pagePrefix, 'invalid_return');

    const existingToken = readBrowserSessionToken(cookies);
    // fail-open: an unresolvable merged-host cookie counts as signed out, as everywhere else.
    const existing = existingToken ? await resolveBrowserSession(deps.store, existingToken, sessionOptions).catch(() => {
      // fail-open: an unresolved browser session is treated as absent.
      return null;
    }) : null;
    if (existing) {
      const samePerson = existing.auth.userId === record.userId;
      return finish(returnTo, samePerson ? 'already_signed_in' : 'account_mismatch', samePerson);
    }

    // fail-open: an application-host session that cannot be re-checked counts as ended; no session is created.
    const original = await resolveBrowserSessionByTokenHash(deps.store, record.tokenHash, sessionOptions).catch(() => null);
    if (!original || original.auth.sessionId !== record.sessionId || original.auth.userId !== record.userId) {
      return finish(returnTo, 'session_ended');
    }
    if (!await amrAccountActive(original.auth, true)) return finish(returnTo, 'account_inactive');
    const ttlSec = Math.floor((original.expiresAt.getTime() - now()) / 1000);
    if (ttlSec <= 0) return finish(returnTo, 'session_ended');
    // fail-open: without a lineage the sessions could not be signed out together, so no session is created.
    const lineageRoot = await claimSessionLineage(deps.store, record.sessionId).catch(() => null);
    if (!lineageRoot) return finish(returnTo, 'lineage_unavailable');

    const session = await createBrowserSession(deps.store, { userId: record.userId, workspaceId: original.auth.workspaceId, ttlSec });
    // Link (with the member cap, serialized on the root) before the final check, so a sign-out on the application
    // host at any point either is seen here or ends this session through the lineage.
    // fail-open: a session that could not be linked is revoked below instead of being handed out.
    const linked = await deps.store.sessionLineage?.link(session.sessionId, lineageRoot, MAX_SESSION_LINEAGE_MEMBERS).catch(() => false);
    const stillActive = linked ? await deps.store.findActiveSessionByTokenHash(record.tokenHash) : null;
    if (!stillActive || await deps.store.sessionLineage?.isRevoked(lineageRoot)) {
      await revokeBrowserSession(deps.store, { tokenHash: session.tokenHash }, cache);
      return finish(returnTo, linked ? 'session_ended' : 'lineage_unavailable');
    }
    await copySessionCapabilities(cache, record.tokenHash, session.tokenHash, ttlSec, now());
    headers.append('Set-Cookie', serializeCookie(SESSION_COOKIE_NAME, session.token, {
      httpOnly: true, secure: isHttpsOrigin(base.origin), sameSite: 'Lax', path: '/', maxAgeSec: ttlSec,
    }));
    return finish(returnTo, 'signed_in', true);
  });

  return app;
}

/** Test seam: the state cookie value for a state and return path. */
export const legacyHandoffStateCookieValue = encodeStateCookie;

/**
 * Mounts the hand-off routes on the application while the merged site is on; nothing otherwise. The page carries this
 * host's unsent drafts with B's collector (`shared/draft-carry.ts`) unless the caller passes another source.
 */
export function mountLegacyHostHandoff<E extends Env>(app: Hono<E>, deps: LegacyHostHandoffDeps): void {
  const routes = createLegacyHostHandoffRoutes({ ...deps, carryCollectorSource: deps.carryCollectorSource ?? DRAFT_CARRY_COLLECTOR_SOURCE });
  if (routes) app.route('/', routes);
}
