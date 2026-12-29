import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { InMemoryAuthStore, createAuthRoutes } from '../../src/auth/index.ts';
import { REFRESH_REUSE_GRACE_SEC } from '../../src/auth/oauth21.ts';
import {
  createPilotTurnTokenIssuer,
  isPilotTurnGrantLive,
  issuePilotTurnTokens,
  pilotTurnGrantTtlSec,
  refreshPilotTurnTokens,
} from '../../src/auth/pilot-turn-grants.ts';
import { DEFAULT_PILOT_TURN_TIMEOUT_MINUTES } from '../../src/infra/config.ts';
import {
  signPilotTurnRefreshToken,
  verifyPilotTurnRefreshToken,
  verifyPilotTurnToken,
  type PilotTurnClaims,
} from '../../src/auth/pilot-turn-token.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { parseConfig } from '../../src/infra/config.ts';

const SECRET = '0'.repeat(32);
const PILOT_CLIENT_ID = 'amr-pilot';
const PILOT_CLIENT_SECRET = 'p'.repeat(40);
const CLAIMS: PilotTurnClaims = {
  workspaceId: '0f0c3b8e-1d2a-4c5b-9e7f-1234567890ab',
  userId: '7a6b5c4d-3e2f-4a1b-8c9d-abcdef012345',
  chatId: 'chat-1',
  turnId: 'og-turn:chat-1:req-1',
};

const active = async () => true;

async function invalidGrant(promise: Promise<unknown>, reason: RegExp): Promise<void> {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof CloudError);
    assert.equal(error.status, 400);
    assert.match(error.message, /^invalid_grant: /);
    assert.match(error.message, reason);
    return true;
  });
}

/** Moves the last rotation of the turn's grant back in time, past the reuse grace window. */
function ageRotation(store: InMemoryAuthStore, seconds: number): void {
  const grant = store.pilotTurnGrants.get(CLAIMS.turnId)!;
  grant.rotatedAt = new Date(Date.now() - seconds * 1000);
}

describe('Pilot turn token refresh (OPEND-6188)', () => {
  it('keeps the tokens of a turn refreshable 30 minutes past the configured turn limit (OPEND-6261)', async () => {
    const store = new InMemoryAuthStore();
    const issuer = createPilotTurnTokenIssuer(store, { SESSION_SECRET: SECRET, DEV_PAT: 'unused-dev-pat-0000', AUTH_MODE: 'oidc', PILOT_TURN_TIMEOUT_MINUTES: 120 });
    await issuer!.issue(CLAIMS);
    const grant = store.pilotTurnGrants.get(CLAIMS.turnId)!;
    assert.ok(Math.abs(grant.expiresAt.getTime() - (Date.now() + 150 * 60 * 1000)) < 5_000);
  });

  it('reads the turn limit from PILOT_TURN_TIMEOUT_MINUTES, 60 minutes by default', () => {
    const base = { DATABASE_URL: 'postgres://localhost/test', REDIS_URL: 'redis://localhost', AUTH_MODE: 'dev', MODEL_GATEWAY_MODE: 'mock' };
    assert.equal(parseConfig(base).PILOT_TURN_TIMEOUT_MINUTES, 60);
    assert.equal(parseConfig({ ...base, PILOT_TURN_TIMEOUT_MINUTES: '45' }).PILOT_TURN_TIMEOUT_MINUTES, 45);
    assert.throws(() => parseConfig({ ...base, PILOT_TURN_TIMEOUT_MINUTES: '0' }));
  });

  it('issues an access token that lasts as long as the grant, and a refresh token of the first generation (OPEND-6432)', async () => {
    const store = new InMemoryAuthStore();
    const nowMs = Date.now();
    const tokens = await issuePilotTurnTokens(store, SECRET, CLAIMS, undefined, nowMs);
    assert.equal(tokens.expiresIn, 90 * 60);
    assert.deepEqual(verifyPilotTurnToken(tokens.accessToken, SECRET, { nowMs }), CLAIMS);
    assert.deepEqual(verifyPilotTurnToken(tokens.accessToken, SECRET, { nowMs: nowMs + 89 * 60_000 }), CLAIMS);
    assert.equal(verifyPilotTurnToken(tokens.accessToken, SECRET, { nowMs: nowMs + 90 * 60_000 }), null);
    const refresh = verifyPilotTurnRefreshToken(tokens.refreshToken, SECRET);
    assert.equal(refresh?.generation, 0);
    const grant = store.pilotTurnGrants.get(CLAIMS.turnId)!;
    assert.notEqual(grant.refreshNonceHash, refresh?.nonce, 'only a hash of the nonce is stored');
    assert.equal(pilotTurnGrantTtlSec(DEFAULT_PILOT_TURN_TIMEOUT_MINUTES), 90 * 60);
    assert.ok(Math.abs(grant.expiresAt.getTime() - (Date.now() + 90 * 60 * 1000)) < 5_000);
    assert.equal(await isPilotTurnGrantLive(store, CLAIMS), true);
    assert.equal(await isPilotTurnGrantLive(store, { ...CLAIMS, chatId: 'chat-2' }), false);
  });

  it('keeps the original grant expiry when a running turn is issued tokens again (OPEND-6432)', async () => {
    const store = new InMemoryAuthStore();
    const startMs = Date.now() - 40 * 60_000;
    await issuePilotTurnTokens(store, SECRET, CLAIMS, undefined, startMs);
    const reissued = await issuePilotTurnTokens(store, SECRET, CLAIMS);
    assert.ok(Math.abs(reissued.expiresIn - 50 * 60) <= 2, `expiresIn ${reissued.expiresIn}`);
    assert.equal(store.pilotTurnGrants.get(CLAIMS.turnId)!.expiresAt.getTime(), startMs + 90 * 60_000);
  });

  it('caps the access token at the 24 hours Pilot accepts, even with the longest turn limit', async () => {
    const store = new InMemoryAuthStore();
    const nowMs = Date.now();
    const tokens = await issuePilotTurnTokens(store, SECRET, CLAIMS, pilotTurnGrantTtlSec(24 * 60), nowMs);
    assert.equal(tokens.expiresIn, 24 * 60 * 60);
    assert.equal(verifyPilotTurnToken(tokens.accessToken, SECRET, { nowMs: nowMs + 24 * 60 * 60_000 }), null);
    assert.equal(store.pilotTurnGrants.get(CLAIMS.turnId)!.expiresAt.getTime(), nowMs + (24 * 60 + 30) * 60_000);
  });

  it('refuses to issue tokens for a grant that has already expired', async () => {
    const store = new InMemoryAuthStore();
    await issuePilotTurnTokens(store, SECRET, CLAIMS, undefined, Date.now() - 91 * 60_000);
    await invalidGrant(issuePilotTurnTokens(store, SECRET, CLAIMS), /grant has expired/);
  });

  it('gives a refreshed access token, including one for a 15-minute token issued before OPEND-6432, the rest of the grant', async () => {
    const store = new InMemoryAuthStore();
    const first = await issuePilotTurnTokens(store, SECRET, CLAIMS);
    store.pilotTurnGrants.get(CLAIMS.turnId)!.expiresAt = new Date(Date.now() + 10 * 60_000);
    const second = await refreshPilotTurnTokens(store, SECRET, first.refreshToken, active);
    assert.ok(Math.abs(second.expiresIn - 10 * 60) <= 2, `expiresIn ${second.expiresIn}`);
    assert.deepEqual(verifyPilotTurnToken(second.accessToken, SECRET, { nowMs: Date.now() + 9 * 60_000 }), CLAIMS);
    assert.equal(verifyPilotTurnToken(second.accessToken, SECRET, { nowMs: Date.now() + 11 * 60_000 }), null);
  });

  it('passes a 503 from the turn check through and keeps the grant (OPEND-6432)', async () => {
    const store = new InMemoryAuthStore();
    const tokens = await issuePilotTurnTokens(store, SECRET, CLAIMS);
    const shuttingDown = async (): Promise<boolean> => {
      throw new CloudError('SERVICE_UNAVAILABLE', 'The server is shutting down');
    };
    await assert.rejects(refreshPilotTurnTokens(store, SECRET, tokens.refreshToken, shuttingDown), (error: unknown) => {
      assert.ok(error instanceof CloudError);
      assert.equal(error.status, 503);
      return true;
    });
    assert.equal(await isPilotTurnGrantLive(store, CLAIMS), true);
    const next = await refreshPilotTurnTokens(store, SECRET, tokens.refreshToken, active);
    assert.equal(verifyPilotTurnRefreshToken(next.refreshToken, SECRET)?.generation, 1, 'the same refresh token still works');
  });

  it('rotates the refresh token on every refresh while the turn runs', async () => {
    const store = new InMemoryAuthStore();
    const first = await issuePilotTurnTokens(store, SECRET, CLAIMS);
    const second = await refreshPilotTurnTokens(store, SECRET, first.refreshToken, active);
    assert.deepEqual(verifyPilotTurnToken(second.accessToken, SECRET), CLAIMS);
    assert.equal(verifyPilotTurnRefreshToken(second.refreshToken, SECRET)?.generation, 1);
    const third = await refreshPilotTurnTokens(store, SECRET, second.refreshToken, active);
    assert.equal(verifyPilotTurnRefreshToken(third.refreshToken, SECRET)?.generation, 2);
    assert.equal(await isPilotTurnGrantLive(store, CLAIMS), true);
  });

  it('names no game in the tokens or the grant: the conversation projects decide which games a turn may touch (OPEND-6489)', async () => {
    const store = new InMemoryAuthStore();
    const first = await issuePilotTurnTokens(store, SECRET, CLAIMS);
    assert.equal('gameId' in store.pilotTurnGrants.get(CLAIMS.turnId)!, false);
    assert.deepEqual(verifyPilotTurnToken(first.accessToken, SECRET), CLAIMS);
    const second = await refreshPilotTurnTokens(store, SECRET, first.refreshToken, active);
    assert.deepEqual(verifyPilotTurnToken(second.accessToken, SECRET), CLAIMS);
  });

  it('refuses an earlier refresh token right after a rotation without revoking the turn', async () => {
    const store = new InMemoryAuthStore();
    const first = await issuePilotTurnTokens(store, SECRET, CLAIMS);
    const second = await refreshPilotTurnTokens(store, SECRET, first.refreshToken, active);
    await invalidGrant(refreshPilotTurnTokens(store, SECRET, first.refreshToken, active), /already used/);
    assert.equal(await isPilotTurnGrantLive(store, CLAIMS), true, 'a concurrent refresh is not theft');
    await refreshPilotTurnTokens(store, SECRET, second.refreshToken, active);
  });

  it('revokes the whole turn when an earlier refresh token comes back after the grace window', async () => {
    const store = new InMemoryAuthStore();
    const first = await issuePilotTurnTokens(store, SECRET, CLAIMS);
    const second = await refreshPilotTurnTokens(store, SECRET, first.refreshToken, active);
    ageRotation(store, REFRESH_REUSE_GRACE_SEC + 1);
    await invalidGrant(refreshPilotTurnTokens(store, SECRET, first.refreshToken, active), /already used/);
    assert.equal(await isPilotTurnGrantLive(store, CLAIMS), false);
    await invalidGrant(refreshPilotTurnTokens(store, SECRET, second.refreshToken, active), /invalid or expired/);
  });

  it('revokes the turn when a token two generations old comes back, even inside the grace window', async () => {
    const store = new InMemoryAuthStore();
    const first = await issuePilotTurnTokens(store, SECRET, CLAIMS);
    const second = await refreshPilotTurnTokens(store, SECRET, first.refreshToken, active);
    await refreshPilotTurnTokens(store, SECRET, second.refreshToken, active);
    await invalidGrant(refreshPilotTurnTokens(store, SECRET, first.refreshToken, active), /already used/);
    assert.equal(await isPilotTurnGrantLive(store, CLAIMS), false);
  });

  it('refuses to refresh and revokes the grant once the turn is no longer running', async () => {
    const store = new InMemoryAuthStore();
    const tokens = await issuePilotTurnTokens(store, SECRET, CLAIMS);
    const checked: PilotTurnClaims[] = [];
    await invalidGrant(
      refreshPilotTurnTokens(store, SECRET, tokens.refreshToken, async claims => {
        checked.push(claims);
        return false;
      }),
      /turn has ended/,
    );
    assert.deepEqual(checked, [CLAIMS]);
    assert.equal(await isPilotTurnGrantLive(store, CLAIMS), false);
  });

  it('refuses forged, foreign, expired and revoked refresh tokens', async () => {
    const store = new InMemoryAuthStore();
    const tokens = await issuePilotTurnTokens(store, SECRET, CLAIMS);
    const refresh = verifyPilotTurnRefreshToken(tokens.refreshToken, SECRET)!;
    const forged = signPilotTurnRefreshToken(refresh, '1'.repeat(32));
    const unknownTurn = signPilotTurnRefreshToken({ ...refresh, turnId: 'og-turn:chat-1:req-2' }, SECRET);
    const otherChat = signPilotTurnRefreshToken({ ...refresh, chatId: 'chat-2' }, SECRET);
    await invalidGrant(refreshPilotTurnTokens(store, SECRET, forged, active), /invalid/);
    await invalidGrant(refreshPilotTurnTokens(store, SECRET, 'og_ptr_garbage', active), /invalid/);
    await invalidGrant(refreshPilotTurnTokens(store, SECRET, unknownTurn, active), /invalid or expired/);
    await invalidGrant(refreshPilotTurnTokens(store, SECRET, otherChat, active), /invalid or expired/);
    assert.equal(await isPilotTurnGrantLive(store, CLAIMS), true);

    store.pilotTurnGrants.get(CLAIMS.turnId)!.expiresAt = new Date(Date.now() - 1000);
    await invalidGrant(refreshPilotTurnTokens(store, SECRET, tokens.refreshToken, active), /invalid or expired/);
    assert.equal(await isPilotTurnGrantLive(store, CLAIMS), false);

    const revoked = new InMemoryAuthStore();
    const issued = await issuePilotTurnTokens(revoked, SECRET, CLAIMS);
    await revoked.revokePilotTurnGrant(CLAIMS.turnId);
    await invalidGrant(refreshPilotTurnTokens(revoked, SECRET, issued.refreshToken, active), /invalid or expired/);
    await assert.rejects(issuePilotTurnTokens(revoked, SECRET, CLAIMS), /revoked/);
  });
});

function routeConfig(overrides: Record<string, string> = {}) {
  return parseConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgres://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379',
    APP_PUBLIC_ORIGIN: 'https://game.example.test',
    AUTH_MODE: 'oidc',
    SESSION_SECRET: SECRET,
    OIDC_ISSUER: 'https://amr-api.example.test/api/auth',
    OIDC_CLIENT_ID: 'opengame-cloud',
    MODEL_GATEWAY_MODE: 'mock',
    // External Agent OAuth is off; Pilot's client still refreshes.
    MCP_OAUTH_MODE: 'delegated',
    PILOT_OAUTH_CLIENT_ID: PILOT_CLIENT_ID,
    PILOT_OAUTH_CLIENT_SECRET: PILOT_CLIENT_SECRET,
    ...overrides,
  });
}

function basic(id: string, secret: string): string {
  return `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`;
}

describe('POST /oauth/token for the Pilot client (OPEND-6188)', () => {
  async function setup(isPilotTurnActive: (claims: PilotTurnClaims) => Promise<boolean> = active) {
    const store = new InMemoryAuthStore();
    const app = createAuthRoutes({ config: routeConfig(), store, isPilotTurnActive });
    const tokens = await issuePilotTurnTokens(store, SECRET, CLAIMS);
    const post = (body: Record<string, string>, headers: Record<string, string> = {}) =>
      app.request('https://game.example.test/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
        body: new URLSearchParams(body).toString(),
      });
    return { store, tokens, post };
  }

  it('returns a new token pair to Pilot authenticated with HTTP Basic', async () => {
    const { tokens, post } = await setup();
    const res = await post(
      { grant_type: 'refresh_token', refresh_token: tokens.refreshToken },
      { Authorization: basic(PILOT_CLIENT_ID, PILOT_CLIENT_SECRET) },
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.token_type, 'Bearer');
    assert.ok(Math.abs((body.expires_in as number) - 90 * 60) <= 2, `expires_in ${String(body.expires_in)}`);
    assert.deepEqual(verifyPilotTurnToken(body.access_token as string, SECRET), CLAIMS);
    assert.equal(verifyPilotTurnRefreshToken(body.refresh_token as string, SECRET)?.generation, 1);
  });

  it('accepts client credentials in the form body', async () => {
    const { tokens, post } = await setup();
    const res = await post({
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
      client_id: PILOT_CLIENT_ID,
      client_secret: PILOT_CLIENT_SECRET,
    });
    assert.equal(res.status, 200);
  });

  it('rejects a wrong client secret, another grant type and a used refresh token', async () => {
    const { tokens, post } = await setup();
    let res = await post(
      { grant_type: 'refresh_token', refresh_token: tokens.refreshToken },
      { Authorization: basic(PILOT_CLIENT_ID, 'q'.repeat(40)) },
    );
    assert.equal(res.status, 401);
    assert.equal(((await res.json()) as { error: string }).error, 'invalid_client');

    res = await post(
      { grant_type: 'authorization_code', code: 'x' },
      { Authorization: basic(PILOT_CLIENT_ID, PILOT_CLIENT_SECRET) },
    );
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { error: string }).error, 'unsupported_grant_type');

    const auth = { Authorization: basic(PILOT_CLIENT_ID, PILOT_CLIENT_SECRET) };
    assert.equal((await post({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken }, auth)).status, 200);
    res = await post({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken }, auth);
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { error: string }).error, 'invalid_grant');
  });

  it('answers temporarily_unavailable while the instance shuts down, and keeps the grant (OPEND-6432)', async () => {
    const { store, tokens, post } = await setup(async () => {
      throw new CloudError('SERVICE_UNAVAILABLE', 'The server is shutting down');
    });
    const res = await post(
      { grant_type: 'refresh_token', refresh_token: tokens.refreshToken },
      { Authorization: basic(PILOT_CLIENT_ID, PILOT_CLIENT_SECRET) },
    );
    assert.equal(res.status, 503);
    assert.equal(((await res.json()) as { error: string }).error, 'temporarily_unavailable');
    assert.equal(await isPilotTurnGrantLive(store, CLAIMS), true);
  });

  it('leaves other clients to the external Agent OAuth mode', async () => {
    const { tokens, post } = await setup();
    const res = await post({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken, client_id: 'someone-else' });
    assert.equal(res.status, 404);
  });

  it('requires the Pilot client ID and secret together', () => {
    assert.throws(() => routeConfig({ PILOT_OAUTH_CLIENT_SECRET: '' }), /PILOT_OAUTH_CLIENT_ID and PILOT_OAUTH_CLIENT_SECRET/);
    assert.throws(() => routeConfig({ PILOT_OAUTH_CLIENT_SECRET: 'too-short' }), /PILOT_OAUTH_CLIENT_SECRET/);
  });
});
