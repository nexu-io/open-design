import {
  createRemoteJWKSet,
  decodeProtectedHeader,
  jwtVerify,
  type JWTPayload,
  type JWTVerifyGetKey,
} from 'jose';
import { isUuid } from '../../shared/project-validation.ts';
import { isSpaRoutePath } from '../../shared/spa-routes.ts';
import type { AuthContext, PatScope } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import type { OidcAttempt } from './oidc-diagnostics.ts';
import type { AppConfig } from '../infra/config.ts';
import type { AmrPilotAuthClient, AmrPilotIdentity } from './amr-pilot-auth.ts';
import type { AmrIdentityClient } from './amr-identity.ts';
import type { V2AuthJourneyTransport } from '../../tracking/v2/auth-journey-enums.ts';
import {
  assertSafeReturnTo,
  intersectScopesWithRole,
  isValidPatScope,
  randomBase64Url,
  roleAllowedScopes,
  sha256Base64Url,
  sha256Hex,
  timingSafeStringEqual,
  type AuthKeyValueCache,
  type AuthStore,
  type MembershipResolution,
} from './store.ts';

// Preserve the public CloudError response. Only a verified code exchange can
// supply this display hint, never a browser callback parameter.
export class GithubEmailUnverifiedError extends CloudError {}

export const ASYMMETRIC_OIDC_ALGS = [
  'RS256',
  'RS384',
  'RS512',
  'PS256',
  'PS384',
  'PS512',
  'ES256',
  'ES384',
  'ES512',
  'EdDSA',
] as const;

export const SYMMETRIC_OIDC_ALGS = ['HS256'] as const;

export const OIDC_CANCELLED_ERRORS: ReadonlySet<string> = new Set([
  'access_denied',
  'login_required',
  'consent_required',
  'interaction_required',
  'account_selection_required',
  'cancelled',
  'canceled',
]);

export interface OidcDiscoveryDocument {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri?: string;
  userinfo_endpoint?: string;
  end_session_endpoint?: string;
  id_token_signing_alg_values_supported?: string[];
}

export interface OidcClientConfig {
  issuer: string;
  clientId: string;
  clientSecret?: string;
  callbackUrl: string;
  scopes: string;
  audience?: string;
  claimSub: string;
  claimEmail: string;
  claimName: string;
  claimWorkspace?: string;
  discovery?: OidcDiscoveryDocument;
  jwks?: JWTVerifyGetKey;
  fetcher?: typeof fetch;
}

export function oidcConfigFromAppConfig(config: AppConfig): OidcClientConfig {
  if (!config.OIDC_ISSUER || !config.OIDC_CLIENT_ID) {
    throw new CloudError('SERVICE_UNAVAILABLE', 'OIDC_ISSUER and OIDC_CLIENT_ID are required', {
      status: 500,
    });
  }
  const baseOrigin = config.APP_PUBLIC_ORIGIN.replace(/\/$/, '');
  return {
    issuer: config.OIDC_ISSUER.replace(/\/$/, ''),
    clientId: config.OIDC_CLIENT_ID,
    clientSecret: config.OIDC_CLIENT_SECRET,
    callbackUrl: config.OIDC_CALLBACK_URL ?? `${baseOrigin}/auth/callback`,
    scopes: config.OIDC_SCOPES,
    claimSub: config.OIDC_CLAIM_SUB,
    claimEmail: config.OIDC_CLAIM_EMAIL,
    claimName: config.OIDC_CLAIM_NAME,
    claimWorkspace: config.OIDC_CLAIM_WORKSPACE,
  };
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = randomBase64Url(32);
  const codeChallenge = sha256Base64Url(codeVerifier);
  return { codeVerifier, codeChallenge };
}

export function verifyPkceS256(codeVerifier: string, expectedChallenge: string): boolean {
  if (!codeVerifier || codeVerifier.length < 43 || codeVerifier.length > 128) return false;
  const computed = sha256Base64Url(codeVerifier);
  return timingSafeStringEqual(computed, expectedChallenge);
}

export interface VerifiedOidcTransaction {
  journeyMetadata?: OidcTransactionRecord['journeyMetadata'];
  popup: boolean;
  trackingSuppressed: boolean;
  popupAttemptId?: string;
  returnTo: string;
  hookId?: string;
  entryId?: string;
  journeyId?: string;
  attemptId?: string;
  transport: V2AuthJourneyTransport;
}

export type OidcJourneyStage = 'entry_start' | 'oidc_begin' | 'callback_received' | 'code_exchanged' | 'session_established' | 'first_probe_succeeded';
export type OidcJourneyStageEvent = {
  journeyId: string;
  stage: OidcJourneyStage;
  transport: V2AuthJourneyTransport;
  hookId?: string;
  entryId?: string;
  attemptId?: string;
};

interface CallbackContext {
  /** When multiple origins share a transaction store, null selects the application's default callback. */
  expectedCallbackUrl?: string | null;
  state: string;
  txCookieValue?: string | null;
  iss?: string | null;
  attempt: OidcAttempt;
  onTransactionVerified?: (meta: VerifiedOidcTransaction) => void;
}

interface OidcTransactionRecord {
  journeyMetadata?: Pick<OidcJourneyStageEvent, 'hookId' | 'entryId' | 'attemptId'>;
  trackingSuppressed?: boolean;
  attemptId?: string;
  hookId?: string;
  entryId?: string;
  journeyId?: string;
  transport?: V2AuthJourneyTransport;
  nonce: string;
  codeVerifier: string;
  returnTo: string;
  txSecretHash: string;
  popup?: boolean;
  popupAttemptId?: string;
  previousUserId?: string;
  /** Redirect URI of a transaction started on another configured host (the merged site); absent for the default. */
  callbackUrl?: string;
  createdAt: number;
}

export const OIDC_TX_TTL_SEC = 600;
export const OIDC_RESTART_TTL_SEC = 1800;

function restartKey(state: string, secret: string) {
  return 'om:oidc:restart:' + sha256Hex(JSON.stringify([state, secret]));
}

// Never resume an authorization, checkout, CLI consent or other service endpoint
// after the original transaction expires. Only a Studio navigation can survive.
function studioDestination(raw: string) {
  const target = new URL(assertSafeReturnTo(raw), 'https://local.invalid');
  if (!isSpaRoutePath(target.pathname)) return '/';
  return assertSafeReturnTo(target.pathname + target.search + target.hash);
}

export function oidcTxCacheKey(state: string): string {
  return `om:oidc:tx:${state}`;
}

function readStringClaim(payload: JWTPayload, claimName: string): string | null {
  const value = payload[claimName];
  if (typeof value === 'string' && value.trim().length > 0) return value.trim();
  return null;
}

export class OidcService {
  private readonly cfg: OidcClientConfig;
  private readonly cache: AuthKeyValueCache;
  private readonly fetcher: typeof fetch;
  private cachedDiscovery: { doc: OidcDiscoveryDocument; expiresAt: number } | null = null;
  private cachedJwks: JWTVerifyGetKey | null = null;

  constructor(cfg: OidcClientConfig, cache: AuthKeyValueCache) {
    this.cfg = cfg;
    this.cache = cache;
    this.fetcher = cfg.fetcher ?? fetch;
    if (cfg.discovery) {
      this.cachedDiscovery = { doc: cfg.discovery, expiresAt: Number.MAX_SAFE_INTEGER };
    }
    if (cfg.jwks) {
      this.cachedJwks = cfg.jwks;
    }
  }

  async discover(): Promise<OidcDiscoveryDocument> {
    if (this.cachedDiscovery && Date.now() < this.cachedDiscovery.expiresAt) {
      return this.cachedDiscovery.doc;
    }
    const url = `${this.cfg.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`;
    const response = await this.fetcher(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      throw new CloudError(
        'SERVICE_UNAVAILABLE',
        `OIDC discovery failed with HTTP ${response.status}`,
        { status: 502 },
      );
    }
    const doc = (await response.json()) as Partial<OidcDiscoveryDocument>;
    const jwksUri =
      typeof doc.jwks_uri === 'string' && doc.jwks_uri.trim().length > 0
        ? doc.jwks_uri.trim()
        : undefined;
    const supportedAlgs = Array.isArray(doc.id_token_signing_alg_values_supported)
      ? doc.id_token_signing_alg_values_supported.filter((v): v is string => typeof v === 'string')
      : undefined;
    const supportsHs256 =
      Boolean(this.cfg.clientSecret) && (!supportedAlgs || supportedAlgs.includes('HS256'));
    if (
      !doc.issuer ||
      !doc.authorization_endpoint ||
      !doc.token_endpoint ||
      (!jwksUri && !this.cachedJwks && !supportsHs256)
    ) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'OIDC discovery document is incomplete', {
        status: 502,
      });
    }
    const resolved: OidcDiscoveryDocument = {
      issuer: doc.issuer,
      authorization_endpoint: doc.authorization_endpoint,
      token_endpoint: doc.token_endpoint,
      jwks_uri: jwksUri,
      userinfo_endpoint: doc.userinfo_endpoint,
      end_session_endpoint: doc.end_session_endpoint,
      id_token_signing_alg_values_supported: supportedAlgs,
    };
    this.cachedDiscovery = { doc: resolved, expiresAt: Date.now() + 15 * 60 * 1000 };
    return resolved;
  }

  async getJwks(): Promise<JWTVerifyGetKey | null> {
    if (this.cachedJwks) return this.cachedJwks;
    const doc = await this.discover();
    if (!doc.jwks_uri) return null;
    this.cachedJwks = createRemoteJWKSet(new URL(doc.jwks_uri), {
      cooldownDuration: 30_000,
      cacheMaxAge: 5 * 60 * 1000,
    });
    return this.cachedJwks;
  }

  private async verifyIdToken(idToken: string, doc: OidcDiscoveryDocument): Promise<JWTPayload> {
    const header = decodeProtectedHeader(idToken);
    const alg = header.alg;

    if (alg === 'HS256') {
      const supported = doc.id_token_signing_alg_values_supported;
      const hs256Allowed =
        supported && supported.length > 0
          ? supported.includes('HS256')
          : !doc.jwks_uri && !this.cachedJwks;
      if (!this.cfg.clientSecret || !hs256Allowed) {
        throw new Error('HS256 id_token is not permitted for this OIDC configuration');
      }
      const verified = await jwtVerify(idToken, new TextEncoder().encode(this.cfg.clientSecret), {
        issuer: doc.issuer,
        audience: this.cfg.clientId,
        algorithms: [...SYMMETRIC_OIDC_ALGS],
      });
      return verified.payload;
    }

    if (typeof alg === 'string' && (ASYMMETRIC_OIDC_ALGS as readonly string[]).includes(alg)) {
      const jwks = await this.getJwks();
      if (!jwks) {
        throw new Error('No JWKS available to verify asymmetric id_token');
      }
      const verified = await jwtVerify(idToken, jwks, {
        issuer: doc.issuer,
        audience: this.cfg.clientId,
        algorithms: [...ASYMMETRIC_OIDC_ALGS],
      });
      return verified.payload;
    }

    throw new Error('Unsupported id_token signing algorithm');
  }

  async startLogin(
    returnTo?: string | null,
    options: {
      prompt?: string | null;
      statePrefix?: string;
      popup?: boolean;
      popupAttemptId?: string;
      previousUserId?: string;
      v2Handoff?: Record<string, string>;
      journeyMetadata?: { hookId?: string; entryId?: string; attemptId?: string };
      trackingSuppressed?: boolean;
      journeyId?: string;
      transport?: V2AuthJourneyTransport;
      onJourneyStage?: (event: OidcJourneyStageEvent) => void;
      /** Server-chosen redirect URI for this transaction; the configured callback when omitted. */
      callbackUrl?: string;
    } = {},
  ): Promise<{
    authorizationUrl: string;
    state: string;
    txCookieValue: string;
    restartSecret?: string;
  }> {
    const doc = await this.discover();
    // An optional prefix lets the callback classify the attempt (e.g. silent sign-in) before reading any cookie.
    const state = `${options.statePrefix ?? ''}${randomBase64Url(24)}`;
    const nonce = randomBase64Url(24);
    const txCookieValue = randomBase64Url(24);
    const { codeVerifier, codeChallenge } = generatePkcePair();

    const txRecord: OidcTransactionRecord = {
      nonce,
      codeVerifier,
      returnTo: assertSafeReturnTo(returnTo),
      txSecretHash: sha256Hex(txCookieValue),
      ...(options.popup ? { popup: true } : {}),
      ...(options.previousUserId ? { previousUserId: options.previousUserId } : {}),
      ...(options.popup && options.popupAttemptId ? { popupAttemptId: options.popupAttemptId } : {}),
      journeyMetadata: options.journeyMetadata,
      attemptId: options.v2Handoff?.attempt_id,
      hookId: options.v2Handoff?.hook_id,
      entryId: options.v2Handoff?.entry_id,
      journeyId: options.journeyId,
      transport: options.transport ?? 'oidc_redirect',
      trackingSuppressed: options.trackingSuppressed,
      ...(options.callbackUrl && options.callbackUrl !== this.cfg.callbackUrl ? { callbackUrl: options.callbackUrl } : {}),
      createdAt: Date.now(),
    };
    await this.cache.set(oidcTxCacheKey(state), JSON.stringify(txRecord), OIDC_TX_TTL_SEC);
    if (!options.trackingSuppressed && options.journeyId) {
      const { hookId, entryId, attemptId } = txRecord.journeyMetadata ?? txRecord;
      options.onJourneyStage?.({
        journeyId: options.journeyId,
        stage: 'oidc_begin',
        transport: options.transport ?? 'oidc_redirect',
        ...(hookId ? { hookId } : {}),
        ...(entryId ? { entryId } : {}),
        ...(attemptId ? { attemptId } : {}),
      });
    }

    // A separate, browser-bound bookmark cannot be used for code exchange.
    // Losing this optional cache write only drops the destination on expiry.
    let restartSecret: string | undefined;
    if (!options.popup && options.prompt !== 'none' && this.cache.getdel) {
      const destination = studioDestination(txRecord.returnTo);
      if (destination !== '/') {
        const secret = randomBase64Url(24);
        const record = JSON.stringify({ destination, createdAt: txRecord.createdAt });
        restartSecret = await this.cache.set(restartKey(state, secret), record, OIDC_RESTART_TTL_SEC)
          .then(() => secret, () => undefined);
      }
    }

    const authUrl = new URL(doc.authorization_endpoint);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', this.cfg.clientId);
    authUrl.searchParams.set('redirect_uri', txRecord.callbackUrl ?? this.cfg.callbackUrl);
    authUrl.searchParams.set('scope', this.cfg.scopes);
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('nonce', nonce);
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    // `none` asks the identity provider to answer without any interaction: an existing OpenDesign session
    // signs the user in silently, otherwise it returns `login_required` (see OIDC_CANCELLED_ERRORS).
    if (options.prompt && ['none', 'login', 'select_account', 'consent'].includes(options.prompt)) {
      authUrl.searchParams.set('prompt', options.prompt);
    }
    if (options.v2Handoff) {
      for (const [key, val] of Object.entries(options.v2Handoff)) {
        if (val) authUrl.searchParams.set(key, val);
      }
    }

    return {
      authorizationUrl: authUrl.toString(),
      state,
      txCookieValue,
      restartSecret,
    };
  }

  // Consume on the first matching callback, including success or cancellation.
  // An early cache miss is not evidence that ten minutes have elapsed.
  async takeRestartDestination(state: string, secret: string, iss: string | null): Promise<string | undefined> {
    const raw = await this.cache.getdel?.(restartKey(state, secret));
    if (!raw || (iss && iss !== (this.cachedDiscovery?.doc.issuer ?? this.cfg.issuer))) return;
    const { destination, createdAt } = JSON.parse(raw);
    const age = Date.now() - createdAt;
    if (typeof destination === 'string' && age >= OIDC_TX_TTL_SEC * 1000 && age < OIDC_RESTART_TTL_SEC * 1000) {
      return studioDestination(destination);
    }
  }

  // The browser knows the OIDC transaction secret, but receives the session token
  // only after the verified callback. Keep the grant through the exchange so an
  // explicit action on any replica can cancel pending or just-committed issuance.
  async prepareSilentSession(txSecret: string, binding: string, ttlSec: number): Promise<void> {
    const grant = { salt: randomBase64Url(32), binding };
    await this.cache.set(`om:oidc:silent-session:${sha256Hex(txSecret)}`, JSON.stringify(grant), ttlSec);
  }

  async readSilentSession(txSecret: string, cancel = false): Promise<{ token: string; binding: string } | null> {
    const key = `om:oidc:silent-session:${sha256Hex(txSecret)}`;
    const raw = cancel && this.cache.getdel ? await this.cache.getdel(key) : await this.cache.get(key);
    if (cancel && !this.cache.getdel) await this.cache.del(key);
    if (!raw) return null;
    const { salt, binding } = JSON.parse(raw) as { salt: string; binding: string };
    // Neither the cached grant nor the pre-login browser cookie is a session credential.
    return { binding, token: `${binding}.${sha256Hex(`${salt}:${txSecret}`)}` };
  }

  private async consumeTransaction(input: CallbackContext): Promise<OidcTransactionRecord | null> {
    if (!input.state) return null;
    const key = oidcTxCacheKey(input.state);
    input.attempt.reason = 'transaction_store_failed';
    const raw = this.cache.getdel ? await this.cache.getdel(key) : await this.cache.get(key);
    if (!this.cache.getdel) await this.cache.del(key);

    input.attempt.reason = 'transaction_missing_or_expired';
    if (!raw) return null;
    let tx: OidcTransactionRecord;
    try {
      tx = JSON.parse(raw);
    } catch {
      input.attempt.reason = 'state_failed';
      return null;
    }
    if (!Number.isFinite(tx?.createdAt) || Date.now() - tx.createdAt >= OIDC_TX_TTL_SEC * 1000) return null;
    input.attempt.reason = 'binding_failed';
    if (!input.txCookieValue || typeof tx.txSecretHash !== 'string' ||
        !timingSafeStringEqual(sha256Hex(input.txCookieValue), tx.txSecretHash)) return null;

    if (input.expectedCallbackUrl !== undefined &&
        (tx.callbackUrl ?? this.cfg.callbackUrl) !== (input.expectedCallbackUrl ?? this.cfg.callbackUrl)) return null;

    // Only a bound server transaction can supply the random cross-service correlation id.
    if (isUuid(tx.attemptId)) input.attempt.id = tx.attemptId;
    tx.returnTo = assertSafeReturnTo(tx.returnTo);
    input.onTransactionVerified?.({
      popup: Boolean(tx.popup), popupAttemptId: tx.popupAttemptId, returnTo: tx.returnTo,
      hookId: tx.hookId, entryId: tx.entryId,
      journeyId: tx.journeyId, attemptId: tx.attemptId, journeyMetadata: tx.journeyMetadata,
      transport: tx.transport ?? (tx.popup ? 'oidc_popup' : 'oidc_redirect'),
      trackingSuppressed: tx.trackingSuppressed !== false,
    });
    return tx;
  }

  /** Only a verified cancellation can resume its destination or close a popup. */
  async resolveCancelledCallback(input: CallbackContext & { error: string }): Promise<{
    returnTo: string; verified: boolean; popup: boolean; popupAttemptId?: string;
  }> {
    const tx = await this.consumeTransaction(input);
    if (!OIDC_CANCELLED_ERRORS.has(input.error)) {
      if (tx) input.attempt.reason = 'authorization_failed';
      throw new CloudError('UNAUTHORIZED', 'OIDC authorization failed', { status: 401 });
    }
    if (input.iss && input.iss !== (this.cachedDiscovery?.doc.issuer ?? this.cfg.issuer)) {
      input.attempt.reason = 'state_failed';
      throw new CloudError('UNAUTHORIZED', 'OIDC callback issuer mismatch', { status: 401 });
    }
    if (!tx) return { returnTo: '/', verified: false, popup: false };
    return { returnTo: tx.returnTo, verified: true, popup: Boolean(tx.popup), popupAttemptId: tx.popupAttemptId };
  }

  async completeCallback(
    store: AuthStore,
    input: CallbackContext & {
      code: string;
      error?: string | null;
      amrIdentity?: AmrIdentityClient;
      amrPilotAuth?: AmrPilotAuthClient;
    },
  ): Promise<{
    membership: MembershipResolution;
    isNewUser: boolean;
    returnTo: string;
    popup: boolean;
    popupAttemptId?: string;
    sameAccount: boolean;
    oneTapVerified: boolean;
    idToken: string;
    motionSessionProof: string | null;
    amrPilotIdentity?: AmrPilotIdentity;
  }> {
    if (input.error) {
      if (input.state) await this.cache.del(oidcTxCacheKey(input.state));
      input.attempt.reason = 'authorization_failed';
      throw new CloudError('UNAUTHORIZED', 'OIDC authorization failed', { status: 401 });
    }
    if (!input.code || !input.state) {
      throw new CloudError('UNAUTHORIZED', 'Missing OIDC callback parameters', { status: 401 });
    }
    if (!input.txCookieValue) {
      // Without a browser binding, do not consume a still-live code transaction.
      input.attempt.reason = 'transaction_store_failed';
      input.attempt.reason = await this.cache.get(oidcTxCacheKey(input.state))
        ? 'binding_failed' : 'transaction_missing_or_expired';
      throw new CloudError('UNAUTHORIZED', 'Missing OIDC state cookie', { status: 401 });
    }
    const tx = await this.consumeTransaction(input);
    if (!tx) {
      throw new CloudError('UNAUTHORIZED', 'OIDC login session expired or invalid state', { status: 401 });
    }
    const popup = Boolean(tx.popup);
    const popupAttemptId = tx.popupAttemptId;
    const safeReturnTo = tx.returnTo;
    input.attempt.reason = 'discovery_failed';
    const doc = await this.discover();
    if (input.iss && input.iss !== doc.issuer) {
      input.attempt.reason = 'state_failed';
      throw new CloudError('UNAUTHORIZED', 'OIDC callback issuer mismatch', { status: 401 });
    }
    input.attempt.reason = 'exchange_failed';
    const form = new URLSearchParams();
    form.set('grant_type', 'authorization_code');
    form.set('code', input.code);
    // The code is bound to the redirect URI its own transaction sent.
    form.set('redirect_uri', tx.callbackUrl ?? this.cfg.callbackUrl);
    form.set('client_id', this.cfg.clientId);
    form.set('code_verifier', tx.codeVerifier);
    if (this.cfg.clientSecret) {
      form.set('client_secret', this.cfg.clientSecret);
    }

    const tokenRes = await this.fetcher(doc.token_endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(15_000),
    });

    if (!tokenRes.ok) {
      const unavailable = tokenRes.status >= 500;
      // fail-open: only the optional display hint is lost. Reject the exchange even for malformed error bodies.
      const failure = tokenRes.status === 400 ? await tokenRes.json().catch(() => null) : null;
      const ExchangeError = failure?.error === 'invalid_grant' && failure.signInHint === 'github_email_unverified'
        ? GithubEmailUnverifiedError : CloudError;
      throw new ExchangeError(
        unavailable ? 'SERVICE_UNAVAILABLE' : 'UNAUTHORIZED',
        `OIDC token exchange failed with HTTP ${tokenRes.status}`,
        { status: unavailable ? 502 : 401, cause: { upstreamStatus: tokenRes.status } },
      );
    }

    const tokenJson = (await tokenRes.json()) as { id_token?: string; access_token?: string };
    if (!tokenJson.id_token || typeof tokenJson.id_token !== 'string') {
      throw new CloudError('UNAUTHORIZED', 'OIDC token response did not include an id_token', {
        status: 401,
      });
    }

    input.attempt.reason = 'id_token_failed';
    let payload: JWTPayload;
    try {
      payload = await this.verifyIdToken(tokenJson.id_token, doc);
    } catch {
      throw new CloudError('UNAUTHORIZED', 'OIDC id_token verification failed', { status: 401 });
    }

    if (typeof payload.nonce !== 'string' || !timingSafeStringEqual(payload.nonce, tx.nonce)) {
      input.attempt.reason = 'binding_failed';
      throw new CloudError('UNAUTHORIZED', 'OIDC id_token nonce mismatch', { status: 401 });
    }

    const sub = readStringClaim(payload, this.cfg.claimSub);
    if (!sub) {
      throw new CloudError('UNAUTHORIZED', 'OIDC id_token missing subject claim', { status: 401 });
    }
    input.attempt.reason = 'identity_failed';
    const amrPilotIdentity = await input.amrPilotAuth?.resolveIdentity(sub);
    const email = readStringClaim(payload, this.cfg.claimEmail);
    const displayName =
      readStringClaim(payload, this.cfg.claimName) ?? email ?? `User ${sub.slice(0, 8)}`;
    const avatarUrl = readStringClaim(payload, 'picture');
    const externalWorkspaceId = this.cfg.claimWorkspace
      ? readStringClaim(payload, this.cfg.claimWorkspace)
      : null;

    const existedBefore = Boolean(await store.findUserByOidcSub(sub));
    const membership = input.amrIdentity
      ? (
          await input.amrIdentity.resolveAndProjectLogin(store, {
            authUserId: sub,
            email,
            displayName,
            avatarUrl,
            requestedExternalWorkspaceId: externalWorkspaceId,
          })
        ).membership
      : await store.upsertOidcUserAndWorkspace({
          oidcSub: sub,
          email,
          displayName,
          avatarUrl,
          externalWorkspaceId,
        });

    // Single authoritative AMR OIDC id_token claim proving interactive Google One Tap sign-in.
    const oneTapVerified = payload.auth_method === 'google_one_tap';
    const motionSessionProof =
      typeof payload.motion_session_proof === 'string' && payload.motion_session_proof.trim()
        ? payload.motion_session_proof.trim()
        : null;

    return { membership, sameAccount: tx.previousUserId === membership.user.id, isNewUser: !existedBefore, returnTo: safeReturnTo, popup, popupAttemptId, oneTapVerified, idToken: tokenJson.id_token, motionSessionProof, amrPilotIdentity };
  }

  /**
   * Revokes the upstream IdP session server-side using OIDC RP-Initiated Logout
   * (`end_session_endpoint` + `id_token_hint`) so the raw ID token is never exposed
   * to the browser and logout never strands the user on an IdP JSON/blank page.
   *
   * Best-effort: discovery or upstream errors return `{ ended: false }` without
   * blocking local browser session revocation.
   */
  async endSession(idToken: string): Promise<{ ended: boolean }> {
    if (!idToken) return { ended: false };
    try {
      const doc = await this.discover();
      if (!doc.end_session_endpoint) return { ended: false };
      const url = new URL(doc.end_session_endpoint);
      url.searchParams.set('id_token_hint', idToken);
      url.searchParams.set('client_id', this.cfg.clientId);
      const res = await this.fetcher(url.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(5_000),
      });
      await res.body?.cancel().catch(() => {});
      return { ended: res.status >= 200 && res.status < 400 };
    } catch {
      return { ended: false };
    }
  }

  /**
   * Verify a Bearer OIDC / delegated OAuth 2.1 JWT via JWKS (`jose`).
   */
  async verifyBearerJwt(
    store: AuthStore,
    token: string,
    options: { expectedAudience?: string | string[]; requestedWorkspaceId?: string | null } = {},
  ): Promise<AuthContext | null> {
    if (!token || token.split('.').length !== 3) return null;

    const doc = await this.discover();
    const jwks = await this.getJwks();
    if (!jwks) return null;
    const audience = options.expectedAudience ?? this.cfg.audience ?? this.cfg.clientId;

    let payload: JWTPayload;
    try {
      const verified = await jwtVerify(token, jwks, {
        issuer: doc.issuer,
        ...(audience ? { audience } : {}),
        algorithms: [...ASYMMETRIC_OIDC_ALGS],
      });
      payload = verified.payload;
    } catch {
      return null;
    }

    const sub = readStringClaim(payload, this.cfg.claimSub);
    if (!sub) return null;

    const email = readStringClaim(payload, this.cfg.claimEmail);
    const displayName =
      readStringClaim(payload, this.cfg.claimName) ?? email ?? `User ${sub.slice(0, 8)}`;
    const externalWorkspaceId = this.cfg.claimWorkspace
      ? readStringClaim(payload, this.cfg.claimWorkspace)
      : null;

    if (options.requestedWorkspaceId && !isUuid(options.requestedWorkspaceId)) {
      throw new CloudError('INVALID_ARGUMENT', 'Invalid workspace ID', { status: 400 });
    }

    let membership: MembershipResolution | null = null;
    const existingUser = await store.findUserByOidcSub(sub);
    if (options.requestedWorkspaceId) {
      membership = existingUser
        ? await store.findMembership(options.requestedWorkspaceId, existingUser.id)
        : null;
      if (!membership) {
        throw new CloudError(
          'WORKSPACE_FORBIDDEN',
          'You do not have access to the requested workspace.',
          { status: 403 },
        );
      }
    }
    if (!membership) {
      membership = await store.upsertOidcUserAndWorkspace({
        oidcSub: sub,
        email,
        displayName,
        externalWorkspaceId,
      });
    }

    // Parse optional explicit scope claim; intersect strictly with member role ceiling.
    const rawScope = typeof payload.scope === 'string' ? payload.scope : null;
    let scopes: PatScope[];
    if (rawScope !== null) {
      const parsed = rawScope
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(isValidPatScope);
      scopes = intersectScopesWithRole(parsed, membership.role);
    } else {
      scopes = [...roleAllowedScopes(membership.role)];
    }

    return {
      workspaceId: membership.workspace.id,
      userId: membership.user.id,
      role: membership.role,
      scopes,
      authMode: 'oidc',
      authMethod: 'oidc_jwt',
      externalWorkspaceId: membership.workspace.externalWorkspaceId,
      tokenId: typeof payload.jti === 'string' ? payload.jti : undefined,
      email: membership.user.email,
      displayName: membership.user.displayName,
    };
  }
}
