/**
 * Dedicated Pilot-only endpoint serving OpenDesign's immutable code-bundled Skills package
 * at `GET /mcp/skill-bundles/:sha256` (OPEND-6926).
 *
 * Security boundaries (never shares `createMcpBearerAuthMiddleware`):
 * - Validates the `Host` header against `buildAllowedHostnames(APP_PUBLIC_ORIGIN)`.
 * - Rejects browser session cookies, PATs, OAuth 2.1 user access tokens, OIDC JWTs, and `AUTH_MODE=dev` bypasses.
 * - Primary auth: Pilot's confidential OAuth client (`Authorization: Basic ...` verified via `authenticatePilotOAuthClient`).
 * - Fallback auth (PR lanes / local dev without host OAuth): HMAC-verified `og_ptt_...` turn token whose grant is live
 *   in `authStore` (`isPilotTurnGrantLive`), intentionally skipping mutable per-turn `isPilotTurnActive` (`!stopRequested`)
 *   and `amrIdentity.lookupIdentity` so cold-cache crash recovery + Stop can never deadlock on a static content-addressed bundle.
 */
import { validateHostHeader } from '@modelcontextprotocol/server';
import { Hono } from 'hono';
import {
  authenticatePilotOAuthClient,
  isPilotOAuthClient,
  isPilotTurnGrantLive,
  parseBasicClientAuth,
} from '../auth/pilot-turn-grants.ts';
import { isPilotTurnToken, verifyPilotTurnToken } from '../auth/pilot-turn-token.ts';
import { resolvePreviewTokenSecret } from '../auth/preview-token.ts';
import type { AuthStore } from '../auth/store.ts';
import type { AppConfig } from '../infra/config.ts';
import type { RateLimiter } from '../infra/redis.ts';
import { PilotSkillBundleStoreError, type PilotSkillBundleStore } from '../services/pilot-skill-bundle-store.ts';
import { buildAllowedHostnames } from './http-transport.ts';

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const RATE_LIMIT_MAX = 240;
const RATE_LIMIT_WINDOW_MS = 60_000;
const STORE_UNAVAILABLE_RETRY_AFTER_SEC = 5;

export interface PilotSkillBundleRouteDeps {
  readonly config: Pick<
    AppConfig,
    'APP_PUBLIC_ORIGIN' | 'PILOT_OAUTH_CLIENT_ID' | 'PILOT_OAUTH_CLIENT_SECRET' | 'SESSION_SECRET' | 'DEV_PAT' | 'AUTH_MODE'
  >;
  readonly store: Pick<PilotSkillBundleStore, 'get'>;
  readonly authStore: AuthStore;
  readonly rateLimiter?: Pick<RateLimiter, 'consume'>;
  readonly extraAllowedHosts?: readonly string[];
}

async function authenticatePilotBundleCaller(
  deps: PilotSkillBundleRouteDeps,
  authHeader: string | undefined,
): Promise<{ readonly rateKey: string } | null> {
  if (!authHeader) return null;

  // Primary: confidential Pilot OAuth client (`Authorization: Basic ...`).
  if (authHeader.startsWith('Basic ')) {
    const basic = parseBasicClientAuth(authHeader);
    if (!basic || !isPilotOAuthClient(deps.config, basic.clientId)) {
      return null;
    }
    try {
      authenticatePilotOAuthClient(deps.config, basic.clientSecret);
    } catch {
      // fail-open: invalid Pilot OAuth client secret rejects the request with 401
      return null;
    }
    return { rateKey: `oauth:${basic.clientId}` };
  }

  // Fallback (PR lanes / local dev): HMAC-signed `og_ptt_...` turn token with live grant row.
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (!isPilotTurnToken(token)) return null;
    let secret: string;
    try {
      secret = resolvePreviewTokenSecret(deps.config);
    } catch {
      // fail-open: unconfigured preview token secret rejects turn-token auth with 401
      return null;
    }
    const claims = verifyPilotTurnToken(token, secret);
    if (!claims) return null;
    if (!(await isPilotTurnGrantLive(deps.authStore, claims))) return null;
    return { rateKey: `turn:${claims.workspaceId}` };
  }

  return null;
}

export function createPilotSkillBundleRoute(deps: PilotSkillBundleRouteDeps): Hono {
  const app = new Hono();
  const allowedHosts = buildAllowedHostnames(deps.config.APP_PUBLIC_ORIGIN, deps.extraAllowedHosts);

  app.get('/mcp/skill-bundles/:sha256', async (c) => {
    const hostHeader = c.req.header('host');
    if (hostHeader !== undefined) {
      const hostResult = validateHostHeader(hostHeader, allowedHosts);
      if (hostResult.ok === false) {
        return c.json({ error: 'FORBIDDEN_HOST', message: 'Forbidden Host header' }, 403);
      }
    }

    const caller = await authenticatePilotBundleCaller(deps, c.req.header('authorization'));
    if (!caller) {
      c.header('WWW-Authenticate', 'Basic realm="pilot-skill-bundles", Bearer realm="pilot-skill-bundles"');
      return c.json({ error: 'UNAUTHORIZED', message: 'Pilot authentication required' }, 401);
    }

    if (deps.rateLimiter) {
      const rl = await deps.rateLimiter.consume(
        `pilot-skill-bundle:${caller.rateKey}`,
        RATE_LIMIT_MAX,
        RATE_LIMIT_WINDOW_MS,
      );
      if (!rl.allowed) {
        c.header('Retry-After', String(rl.retryAfterSec));
        return c.json({ error: 'RATE_LIMITED', message: 'Skill bundle rate limit exceeded' }, 429);
      }
    }

    const sha256 = c.req.param('sha256');
    if (!SHA256_HEX_RE.test(sha256)) {
      return c.json({ error: 'INVALID_DIGEST', message: 'Skill bundle digest must be 64 lowercase hex characters' }, 400);
    }

    let payloadJson: string | undefined;
    try {
      payloadJson = await deps.store.get(sha256);
    } catch (error) {
      if (error instanceof PilotSkillBundleStoreError) {
        c.header('Retry-After', String(STORE_UNAVAILABLE_RETRY_AFTER_SEC));
        return c.json({ error: 'STORE_UNAVAILABLE', message: 'Skill bundle store temporarily unavailable' }, 503);
      }
      throw error;
    }
    if (!payloadJson) {
      return c.json({ error: 'NOT_FOUND', message: 'Skill bundle not found' }, 404);
    }

    return new Response(payloadJson, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  return app;
}
