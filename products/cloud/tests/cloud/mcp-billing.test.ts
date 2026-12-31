import assert from 'node:assert/strict';
import test from 'node:test';
import type { Modality, Model } from '../../shared/gateway.ts';
import { createAuthRoutes } from '../../src/auth/routes.ts';
import { createPat } from '../../src/auth/pat.ts';
import { issueAuthorizationCode } from '../../src/auth/oauth21.ts';
import { InMemoryAuthCache, InMemoryAuthStore } from '../../src/auth/store.ts';
import type { CloudTrackingHandle, McpBillingTrackingEventName, McpBillingTrackingProps } from '../../src/cloud-tracking.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { quoteMediaGeneration, quoteUnavailable } from '../../src/services/media-quote.ts';
import { MockModelGateway } from '../../src/services/mock-model-adapter.ts';
import { McpBillingHandler } from '../../src/mcp/billing-handler.ts';
import { McpToolDispatcher } from '../../src/mcp/tool-dispatcher.ts';
import {
  buildMcpBillingGuidance,
  buildMcpBillingGuidanceAsync,
  mintMcpBillingShortlink,
  resolveMcpBillingDestination,
  resolveMcpBillingSecret,
  resolveMcpBillingToken,
  verifyMcpBillingToken,
} from '../../src/services/mcp-billing.ts';
import { createPerRequestMcpServer } from '../../src/mcp/server.ts';
import { GatewayError, type GatewayBillingSummary, type PlatformModelGateway } from '../../src/services/model-gateway.ts';

const TEST_CONFIG = parseConfig({
  DATABASE_URL: 'postgres://test:test@127.0.0.1:5432/openmotion_test',
  REDIS_URL: 'redis://127.0.0.1:6379/0',
  APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai',
  APP_PRODUCT: 'opengame',
  AUTH_MODE: 'dev',
  MODEL_GATEWAY_MODE: 'mock',
  SESSION_SECRET: 'test-session-secret-0123456789abcdef0123456789abcdef',
  OPENDESIGN_CONSOLE_URL: 'https://open-design.ai/cloud',
});

function makeMcpAuth(overrides: Partial<AuthContext> = {}): AuthContext {
  return {
    userId: '11111111-1111-4111-8111-111111111111',
    appUserId: 'app_user_mcp_1',
    workspaceId: '22222222-2222-4222-8222-222222222222',
    externalWorkspaceId: 'ws_ext_123',
    workspaceType: 'personal',
    role: 'owner',
    scopes: ['projects:read', 'projects:write', 'assets:read', 'assets:write', 'media:generate', 'mcp:tools'],
    authMode: 'oidc',
    authMethod: 'oauth_bearer',
    entry: 'mcp',
    clientId: 'client_claude_1',
    clientName: 'Claude Code (openmotion)',
    email: 'creator@example.com',
    displayName: 'Creator',
    ...overrides,
  };
}

function makeTrackingSpy() {
  const events: Array<{ eventName: McpBillingTrackingEventName; actor: unknown; props: McpBillingTrackingProps }> = [];
  const toolFinished: Array<{ toolName: string; outcome: string }> = [];
  const handle = {
    isEnabled: () => true,
    isPosthogEnabled: () => false,
    isTracertEnabled: () => true,
    lockReason: () => null,
    env: () => 'test' as const,
    isInternalActor: () => false,
    isExternalProductionAccount: () => true,
    browserConfig: () => ({}) as never,
    setInternalPrincipalsMatcher: () => {},
    flushUnknownHostSummary: () => ({}) as never,
    allowsBrowserOrigin: () => true,
    acceptBrowserBatch: () => 0,
    trackWorkCreated: () => true,
    trackAuthJourneyStage: () => true,
    trackWorkUsableReached: () => true,
    trackTurnFinished: () => true,
    trackToolCallFinished: (_actor: unknown, props: { tool_name: string; outcome: string }) => {
      toolFinished.push({ toolName: props.tool_name, outcome: props.outcome });
      return true;
    },
    trackGenerationFinished: () => true,
    trackExportFinished: () => true,
    trackShareCreated: () => true,
    trackFeedbackSubmitted: () => true,
    trackTurnLabeled: () => true,
    trackMcpBillingEvent: (eventName: McpBillingTrackingEventName, actor: unknown, props: McpBillingTrackingProps) => {
      events.push({ eventName, actor, props });
      return true;
    },
    flush: async () => null,
    shutdown: async () => {},
  } satisfies CloudTrackingHandle;
  return { events, toolFinished, handle };
}

function makeGatewayStub(billing: GatewayBillingSummary): PlatformModelGateway {
  return {
    providerId: 'opendesign',
    mode: 'mock',
    listMediaModels: async () => [],
    uploadReference: async () => ({ remoteAssetId: 'ref_1' }),
    submitTask: async () => ({ remoteTaskId: 'task_1' }),
    pollTask: async () => ({ remoteTaskId: 'task_1', status: 'succeeded', outputs: [] }),
    downloadOutput: async () => new ReadableStream(),
    getBillingSummary: async () => billing,
  };
}

test('mintMcpBillingShortlink + verifyMcpBillingToken + resolveMcpBillingDestination enforce HMAC, TTL, and AMR attribution', () => {
  const auth = makeMcpAuth();
  const nowSec = 1_800_000_000;
  const minted = mintMcpBillingShortlink(TEST_CONFIG, auth, {
    kind: 'topup',
    amountUsd: 10,
    modality: 'video',
    studioId: 'game',
    nowSeconds: nowSec,
  });

  assert.match(minted.url, /^https:\/\/apps\.open-design\.ai\/auth\/mcp-billing\?t=om_mb_/);
  assert.equal(minted.mcpClient, 'claude');
  assert.equal(minted.placementId, 'mcp_http__claude__game__video');

  const verified = verifyMcpBillingToken(minted.token, TEST_CONFIG, nowSec + 60);
  assert.ok(verified);
  assert.equal(verified.cl, 'claude');
  assert.equal(verified.amt, 10);
  assert.equal(verified.ewid, 'ws_ext_123');

  // Expired token is rejected
  assert.equal(verifyMcpBillingToken(minted.token, TEST_CONFIG, nowSec + 16 * 60), null);
  // Tampered token is rejected
  assert.equal(verifyMcpBillingToken(`${minted.token}x`, TEST_CONFIG, nowSec + 60), null);

  const dest = resolveMcpBillingDestination(verified, 'opengame');
  const parsed = new URL(dest.directUrl);
  assert.equal(parsed.pathname, '/cloud/dashboard');
  assert.equal(parsed.searchParams.get('billing'), 'recharge');
  assert.equal(parsed.searchParams.get('rechargeAmount'), '10');
  assert.equal(parsed.searchParams.get('workspaceId'), 'ws_ext_123');
  assert.equal(parsed.searchParams.get('od_origin'), 'opengame');
  assert.equal(parsed.searchParams.get('od_entry_source'), 'agent_media_balance_low');
  assert.ok(parsed.searchParams.get('od_entry_id'));
  assert.ok(parsed.searchParams.get('od_entry_at'));
  assert.equal(parsed.searchParams.get('od_placement_id'), 'mcp_http__claude__game__video');
  assert.equal(parsed.searchParams.get('od_mcp_client'), 'claude');
  assert.equal(parsed.searchParams.get('surface'), 'external_mcp');
});

test('buildMcpBillingGuidance computes USD shortfall and formats structured billing card without credits jargon', () => {
  const auth = makeMcpAuth({ clientName: 'Codex' });
  const guidance = buildMcpBillingGuidance({
    config: TEST_CONFIG,
    auth,
    reason: 'insufficient_balance',
    billing: {
      plan: 'plus',
      mediaEntitlement: 'included',
      hasBalance: false,
      balanceUsd: '0.12',
    },
    modality: 'video',
    estimatedCostUsd: 0.6123,
    studioId: 'motion',
  });

  assert.equal(guidance.currentBalanceUsd, 0.12);
  assert.equal(guidance.estimatedCostUsd, 0.6123);
  assert.equal(guidance.shortfallUsd, 0.4923);
  assert.equal(guidance.recommendedKind, 'upgrade');
  assert.equal(guidance.recommendedPlan, 'pro');
  assert.match(guidance.cardText, /\$0\.12/);
  assert.match(guidance.cardText, /\$0\.6123/);
  assert.match(guidance.cardText, /\$0\.4923/);
  assert.match(guidance.cardText, /\/auth\/mcp-billing\?t=om_mb_/);
  assert.doesNotMatch(guidance.cardText, /credit|积分|クレジット|크레딧/i);
});

function firstTextContent(res: { content: ReadonlyArray<{ type: string; text?: string }> }): string {
  const first = res.content[0];
  return first && first.type === 'text' && typeof first.text === 'string' ? first.text : '';
}

test('McpToolDispatcher exposes get_balance_and_plans and create_topup_checkout and emits wall telemetry', async () => {
  const { events, handle } = makeTrackingSpy();
  const dispatcher = new McpToolDispatcher(
    TEST_CONFIG,
    {
      gateway: makeGatewayStub({
        plan: 'plus',
        mediaEntitlement: 'included',
        hasBalance: false,
        balanceUsd: '0.05',
      }),
    },
    { cloudTracking: handle },
  );
  const auth = makeMcpAuth({ clientName: 'DeepSeek Harness' });

  const balRes = await dispatcher.dispatch(
    'get_balance_and_plans',
    { modality: 'video' },
    { auth, supportsMcpAppsUi: false },
  );
  assert.equal(balRes.isError, undefined);
  assert.equal((balRes.structuredContent as Record<string, unknown>).balanceUsd, 0.05);
  assert.equal((balRes.structuredContent as Record<string, unknown>).needsTopupOrUpgrade, true);
  assert.match(firstTextContent(balRes), /\$0\.05/);
  assert.doesNotMatch(firstTextContent(balRes), /credit|积分/i);

  assert.match(firstTextContent(balRes), /Subscriptions: .*Pay-as-you-go top-up: \$10/s);
  assert.doesNotMatch(firstTextContent(balRes), /\$20|\$50/);

  const checkoutRes = await dispatcher.dispatch(
    'create_topup_checkout',
    { kind: 'topup', amountUsd: 10, modality: 'video', studioId: 'game' },
    { auth, supportsMcpAppsUi: false },
  );
  assert.equal(checkoutRes.isError, undefined);
  const sc = checkoutRes.structuredContent as Record<string, unknown>;
  assert.equal(sc.mcpClient, 'deepseek_harness');
  assert.equal(sc.placementId, 'mcp_http__deepseek_harness__game__video');
  assert.match(String(sc.checkoutUrl), /\/auth\/mcp-billing\?t=om_mb_/);
  assert.match(firstTextContent(checkoutRes), /Top up \$10 Balance/);
  assert.doesNotMatch(firstTextContent(checkoutRes), /credit|积分/i);
  assert.equal(events.length, 1);
  assert.equal(events[0]?.eventName, 'mcp_billing_wall_shown');
  assert.equal(events[0]?.props.mcp_client, 'deepseek_harness');

  const maxRes = await dispatcher.dispatch(
    'create_topup_checkout',
    { kind: 'upgrade', plan: 'max', modality: 'video', studioId: 'assets' },
    { auth, supportsMcpAppsUi: false },
  );
  assert.match(firstTextContent(maxRes), /Max \(\$160\/mo\)/);
});

test('McpToolDispatcher enriches failed insufficient_balance job status once per jobId and handles sync 402 GatewayError', async () => {
  const { events, handle } = makeTrackingSpy();
  const dispatcher = new McpToolDispatcher(
    TEST_CONFIG,
    {
      gateway: makeGatewayStub({
        plan: 'plus',
        mediaEntitlement: 'included',
        hasBalance: false,
        balanceUsd: '0.00',
      }),
      assets: {
        handleAssetsUse: async (_auth, args) => {
          if (args.action === 'generate') {
            throw new GatewayError('insufficient_balance', 'Your OpenDesign balance is too low.', { status: 402 });
          }
          return {
            job: {
              id: '40200000-0000-4000-8000-000000000402',
              state: 'failed',
              modality: 'image',
              errorCode: 'insufficient_balance',
              error: 'Your OpenDesign balance is too low for this request.',
            },
          };
        },
      },
    },
    { cloudTracking: handle },
  );
  const auth = makeMcpAuth({ clientName: 'WorkBuddy Connector' });

  // 1. Polled failed job status gets enriched with billing card + upgrade shortlink
  const poll1 = await dispatcher.dispatch(
    'openmotion_assets_use',
    { action: 'status', jobId: '40200000-0000-4000-8000-000000000402' },
    { auth, supportsMcpAppsUi: false },
  );
  assert.partialDeepStrictEqual(poll1.structuredContent, {
    billing: { estimatedCostUsd: null, shortfallUsd: null, quoteExact: null },
  });
  assert.ok((poll1.structuredContent as Record<string, unknown>).upgrade);
  assert.match(firstTextContent(poll1), /Insufficient Balance/);
  assert.equal(firstTextContent(poll1), (poll1.structuredContent as { billing: { cardText: string } }).billing.cardText);
  assert.match(firstTextContent(poll1), /\/auth\/mcp-billing\?t=om_mb_/);
  assert.equal(events.length, 1);

  // 2. Repeated status poll for the same jobId reuses cached guidance without double-emitting telemetry
  const poll2 = await dispatcher.dispatch(
    'openmotion_assets_use',
    { action: 'status', jobId: '40200000-0000-4000-8000-000000000402' },
    { auth, supportsMcpAppsUi: false },
  );
  assert.equal(
    ((poll2.structuredContent as Record<string, unknown>).upgrade as { entryId: string }).entryId,
    ((poll1.structuredContent as Record<string, unknown>).upgrade as { entryId: string }).entryId,
  );
  assert.equal(events.length, 1);

  // 2b. A different user in the same workspace gets their own user-scoped token, not user 1's cached token
  const authOtherUser = makeMcpAuth({
    userId: '33333333-3333-4333-8333-333333333333',
    appUserId: 'app_user_mcp_2',
    clientName: 'WorkBuddy Connector',
  });
  const pollOther = await dispatcher.dispatch(
    'openmotion_assets_use',
    { action: 'status', jobId: '40200000-0000-4000-8000-000000000402' },
    { auth: authOtherUser, supportsMcpAppsUi: false },
  );
  assert.notEqual(
    ((pollOther.structuredContent as Record<string, unknown>).upgrade as { url: string }).url,
    ((poll1.structuredContent as Record<string, unknown>).upgrade as { url: string }).url,
  );

  // 3. Synchronous 402 GatewayError on generate returns actionable billing card instead of bare text
  const genErr = await dispatcher.dispatch(
    'openmotion_assets_use',
    { action: 'generate', requestId: 'req_1', model: 'opendesign:flux-3', modality: 'image', prompt: 'a red cat' },
    { auth, supportsMcpAppsUi: false },
  );
  assert.equal(genErr.isError, true);
  assert.match(firstTextContent(genErr), /\/auth\/mcp-billing\?t=om_mb_/);
  assert.ok((genErr.structuredContent as Record<string, unknown>).billing);
  assert.ok((genErr.structuredContent as Record<string, unknown>).upgrade);
  assert.equal(events.length, 3);
});

for (const code of ['insufficient_balance', 'tier_model_not_entitled'] as const) {
  test(`Replayed MCP generation jobs use the standard ${code} error`, async () => {
    const jobId = '40200000-0000-4000-8000-000000000402';
    const fields = { id: jobId, state: 'failed', errorCode: code, retryable: false };
    const job = {
      ...fields, error: 'Stored message', topupUrl: 'https://example.test/topup', topup: {}, guidance: 'Stored guidance',
      result: { error: { code, message: 'Stored result message', retryable: false } },
    };
    const original = structuredClone(job);
    const dispatcher = new McpToolDispatcher(TEST_CONFIG, {
      assets: { handleAssetsUse: async (_auth, args) => args.action === 'cancel' ? { job } : { job, replayed: true } },
    });
    const auth = makeMcpAuth({ scopes: ['mcp:tools', 'media:generate'] });
    const generate = {
      action: 'generate', requestId: 'replayed-request', model: 'opendesign:flux-3', modality: 'image', prompt: 'a cat',
    };
    const message = code === 'insufficient_balance'
      ? 'Insufficient balance for this generation. Stop submitting this batch and do not retry automatically. Tell the user to check available credits for this model in OpenDesign Console. Wait for their confirmation before resuming.'
      : 'The current plan does not include this request. Choose another model or check plan access.';
    for (const args of [generate, { action: 'cancel', jobId }]) {
      const response = await dispatcher.dispatch('openmotion_assets_use', args, { auth, supportsMcpAppsUi: false });
      assert.deepEqual(response.structuredContent, {
        job: { ...fields, error: message, result: { error: { code, message, retryable: false } } },
        ...(args.action === 'generate' ? { replayed: true } : {}),
        ...(args.action === 'generate' && code === 'insufficient_balance'
          ? { error: { code, status: 402, message, retryable: false, stopBatch: true } } : {}),
      });
      assert.deepEqual(response.content, [{ type: 'text', text: JSON.stringify(response.structuredContent) }]);
    }
    assert.deepEqual(job, original);
    const allowed = await dispatcher.dispatch('openmotion_assets_use', generate, { auth: makeMcpAuth(), supportsMcpAppsUi: false });
    assert.deepEqual(allowed.structuredContent?.job, original);
    assert.deepEqual(JSON.parse(firstTextContent(allowed)).job, original);
  });

  test(`MCP generation keeps ${code} generic without assets:read and preserves authorized cards`, async () => {
    const { events, handle } = makeTrackingSpy();
    let reads = 0;
    const summary: GatewayBillingSummary = {
      plan: 'plus', balanceUsd: '0.00', hasBalance: false,
      mediaEntitlement: code === 'insufficient_balance' ? 'included' : 'not-included',
    };
    const dispatcher = new McpToolDispatcher(TEST_CONFIG, {
      gateway: { ...makeGatewayStub(summary), getBillingSummary: async () => { reads++; return summary; } },
      assets: { handleAssetsUse: async () => { throw new GatewayError(code, 'PRIVATE', { status: 402 }); } },
    }, { cloudTracking: handle });
    const submit = (auth: AuthContext) => dispatcher.dispatch('openmotion_assets_use', {
      action: 'generate', requestId: 'scope-test', model: 'opendesign:flux-3', modality: 'image', prompt: 'a cat',
    }, { auth, supportsMcpAppsUi: false });

    const limited = await submit(makeMcpAuth({ scopes: ['mcp:tools', 'media:generate'] }));
    assert.equal(reads, 0);
    assert.equal(events.length, 0);
    assert.equal(limited.isError, true);
    assert.deepEqual(Object.keys(limited.structuredContent ?? {}), ['error']);
    assert.partialDeepStrictEqual(limited.structuredContent, {
      error: { code, status: 402, retryable: false, applied: false, outcomeUnknown: false,
        ...(code === 'insufficient_balance' ? { stopBatch: true } : {}) },
    });
    assert.doesNotMatch(JSON.stringify(limited), /PRIVATE|https?:|cardText|balanceUsd|checkoutUrl|\bplus\b|\$/i);

    const allowed = await submit(makeMcpAuth());
    assert.equal(reads, 1);
    assert.equal(events.length, 1);
    assert.ok(allowed.structuredContent?.billing);
    assert.match(firstTextContent(allowed), /\/auth\/mcp-billing/);
  });
}

test('MCP balance stops use the standard error without assets:read', async () => {
  const dispatcher = new McpToolDispatcher(TEST_CONFIG, {
    assets: {
      async handleAssetsUse() {
        throw new CloudError('FORBIDDEN', 'PRIVATE', {
          status: 402, applied: false, retryable: false,
          details: { reason: 'insufficient_balance', topupUrl: 'https://example.test/billing', balanceUsd: '0.00' },
        });
      },
    },
  });
  const auth = makeMcpAuth({ scopes: ['mcp:tools', 'media:generate'] });
  const result = await dispatcher.dispatch('openmotion_assets_use', {
    action: 'generate', requestId: 'cloud-stop', model: 'opendesign:flux-3', modality: 'image', prompt: 'a cat',
  }, { auth, supportsMcpAppsUi: false });
  assert.partialDeepStrictEqual(result.structuredContent, { error: { status: 402, stopBatch: true, retryable: false } });
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|https?:|balanceUsd|topupUrl|details/);
});

test('MCP job guidance checks the current grant before reading a cached card', async () => {
  const { events, handle } = makeTrackingSpy();
  const handler = new McpBillingHandler({
    config: TEST_CONFIG, cloudTracking: handle,
    gateway: makeGatewayStub({ plan: 'plus', mediaEntitlement: 'included', hasBalance: false, balanceUsd: '0.00' }),
  });
  const limited = makeMcpAuth({ scopes: ['mcp:tools', 'media:generate'] });
  for (const errorCode of ['insufficient_balance', 'tier_model_not_entitled']) {
    const job = { id: 'job-' + errorCode, state: 'failed', errorCode, error: 'Stored message', guidance: 'Stored guidance' };
    for (const action of ['status', 'wait_all']) {
      const result = action === 'status' ? { job } : { jobs: [job] };
      const enrich = (auth: AuthContext) => handler.maybeEnrichToolResult('openmotion_assets_use', { action }, { auth }, result);
      assert.ok((await enrich(makeMcpAuth())).billing);
      const standard = await enrich(limited);
      assert.doesNotMatch(JSON.stringify(standard), /Stored|guidance/);
      assert.match(JSON.stringify(standard), /Insufficient balance|current plan/);
    }
  }
  assert.equal(events.length, 2);
});

test('MCP read operations reject a generation-only grant before billing lookup', async () => {
  let reads = 0;
  const dispatcher = new McpToolDispatcher(TEST_CONFIG, {
    gateway: {
      ...makeGatewayStub({ plan: 'free', mediaEntitlement: 'not-included' }),
      getBillingSummary: async () => { reads++; throw new Error('Unexpected billing lookup'); },
    },
  });
  const auth = makeMcpAuth({ scopes: ['mcp:tools', 'media:generate'] });
  for (const [name, args] of [
    ['get_balance_and_plans', {}], ['create_topup_checkout', {}],
    ['openmotion_media_use', { action: 'inspect' }],
    ['openmotion_assets_use', { action: 'status', jobId: '40200000-0000-4000-8000-000000000402' }],
  ] as const) {
    const result = await dispatcher.dispatch(name, args, { auth, supportsMcpAppsUi: false });
    assert.partialDeepStrictEqual(result.structuredContent, { error: { status: 403 } });
  }
  assert.equal(reads, 0);
});

test('GET /auth/mcp-billing tracks click and redirects to attributed Console recharge page, rejecting expired tokens', async () => {
  const store = new InMemoryAuthStore();
  const { events, handle } = makeTrackingSpy();
  const app = createAuthRoutes({
    config: TEST_CONFIG,
    store,
    cloudTracking: handle,
  });
  const auth = makeMcpAuth();
  const minted = mintMcpBillingShortlink(TEST_CONFIG, auth, {
    kind: 'topup',
    amountUsd: 10,
    modality: 'image',
    studioId: 'game',
  });

  const res = await app.request(`/auth/mcp-billing?t=${encodeURIComponent(minted.token)}`);
  assert.equal(res.status, 302);
  const location = res.headers.get('location') ?? '';
  const dest = new URL(location);
  assert.equal(dest.origin, 'https://open-design.ai');
  assert.equal(dest.pathname, '/cloud/dashboard');
  assert.equal(dest.searchParams.get('billing'), 'recharge');
  assert.equal(dest.searchParams.get('rechargeAmount'), '10');
  assert.equal(dest.searchParams.get('od_placement_id'), 'mcp_http__claude__game__image');
  assert.equal(dest.searchParams.get('od_mcp_client'), 'claude');
  assert.equal(events.length, 1);
  assert.equal(events[0]?.eventName, 'mcp_billing_link_clicked');
  assert.equal(events[0]?.props.entry_id, minted.entryId);

  const badRes = await app.request('/auth/mcp-billing?t=om_mb_invalid.sig');
  assert.equal(badRes.status, 410);
});

test('Redis/cache-backed short codes produce compact <=64-char URLs, resolve via GET /auth/mcp-billing, and fall back gracefully on cache errors', async () => {
  const store = new InMemoryAuthStore();
  const cache = new InMemoryAuthCache();
  const { events, handle } = makeTrackingSpy();
  const auth = makeMcpAuth({ clientName: 'Claude Code' });

  const guidance = await buildMcpBillingGuidanceAsync({
    config: TEST_CONFIG,
    auth,
    reason: 'insufficient_balance',
    billing: {
      plan: 'plus',
      mediaEntitlement: 'included',
      hasBalance: false,
      balanceUsd: '0.00',
    },
    modality: 'image',
    studioId: 'game',
    cache,
  });

  // Compact single-line shortlink (`?t=s_...`, < 65 chars total)
  assert.match(guidance.checkoutUrl, /^https:\/\/apps\.open-design\.ai\/auth\/mcp-billing\?t=s_[A-Za-z0-9_-]{10,16}$/);
  assert.ok(guidance.checkoutUrl.length < 65, `expected compact URL < 65 chars, got ${guidance.checkoutUrl.length}`);
  assert.match(guidance.upgradeUrl!, /^https:\/\/apps\.open-design\.ai\/auth\/mcp-billing\?t=s_[A-Za-z0-9_-]{10,16}$/);
  assert.match(guidance.cardText, /\[View Pricing & Upgrade to Pro \(\$80\/mo\) →\]\(https:\/\/apps\.open-design\.ai\/auth\/mcp-billing\?t=s_/);

  // Resolve short code via HTTP route
  const app = createAuthRoutes({
    config: TEST_CONFIG,
    store,
    cache,
    cloudTracking: handle,
  });
  const shortPath = new URL(guidance.checkoutUrl);
  const res = await app.request(`${shortPath.pathname}${shortPath.search}`);
  assert.equal(res.status, 302);
  const dest = new URL(res.headers.get('location') ?? '');
  assert.equal(dest.pathname, '/cloud/dashboard');
  assert.equal(dest.searchParams.get('billing'), 'plan');
  assert.equal(dest.searchParams.get('plan'), 'pro');
  assert.equal(dest.searchParams.get('interval'), 'month');
  assert.equal(dest.searchParams.get('workspaceId'), 'ws_ext_123');
  assert.equal(dest.searchParams.get('od_mcp_client'), 'claude');
  assert.equal(events.length, 1);
  assert.equal(events[0]?.eventName, 'mcp_billing_link_clicked');

  // Unknown short code returns 410 dark branded HTML (localized via Accept-Language)
  const missingRes = await app.request('/auth/mcp-billing?t=s_00000000000');
  assert.equal(missingRes.status, 410);
  const html = await missingRes.text();
  assert.match(html, /#0a0c0e/);
  assert.match(html, /Checkout link expired/);

  const missingZhRes = await app.request('/auth/mcp-billing?t=s_00000000000', {
    headers: { 'Accept-Language': 'zh-CN,zh;q=0.9' },
  });
  assert.equal(missingZhRes.status, 410);
  assert.match(await missingZhRes.text(), /该 MCP 支付短链已失效/);

  // Cache write error falls back transparently to stateless HMAC token
  const brokenCache = {
    get: async () => null,
    set: async () => {
      throw new Error('redis down');
    },
    del: async () => {},
  };
  const fallbackGuidance = await buildMcpBillingGuidanceAsync({
    config: TEST_CONFIG,
    auth,
    reason: 'insufficient_balance',
    billing: { plan: 'plus', mediaEntitlement: 'included', hasBalance: false, balanceUsd: '0.00' },
    cache: brokenCache,
  });
  assert.match(fallbackGuidance.checkoutUrl, /\/auth\/mcp-billing\?t=om_mb_/);
  const verifiedFallback = await resolveMcpBillingToken(
    new URL(fallbackGuidance.checkoutUrl).searchParams.get('t'),
    TEST_CONFIG,
    cache,
  );
  assert.ok(verifiedFallback);
  assert.equal(verifiedFallback.cl, 'claude');
});

test('billing card enforces primary-vs-secondary hierarchy, tiered upgrade progression, and native multi-language rendering', async () => {
  const auth = makeMcpAuth({ clientName: 'Cursor' });
  const cache = new InMemoryAuthCache();

  // 1. Plus user with $0 balance in zh-CN: lead with Pro, then mention the $10 alternative
  const zhPlus = await buildMcpBillingGuidanceAsync({
    config: TEST_CONFIG,
    auth,
    reason: 'insufficient_balance',
    billing: { plan: 'plus', mediaEntitlement: 'included', hasBalance: false, balanceUsd: '0.00' },
    modality: 'image',
    locale: 'zh-CN',
    cache,
  });
  assert.match(zhPlus.cardText, /OpenDesign — 余额不足/);
  assert.match(zhPlus.cardText, /充值 \$10 按量余额/);
  assert.match(zhPlus.cardText, /Pro \(\$80\/mo\)/);
  assert.doesNotMatch(zhPlus.cardText, /Plus \(\$16\/mo\)/);
  assert.doesNotMatch(zhPlus.cardText, /credit|积分/i);
  assert.match(zhPlus.instruction, /Reply in the user's current conversation language/);

  // 2. Max user with $0 balance: no upgrade prompt at all
  const maxUser = await buildMcpBillingGuidanceAsync({
    config: TEST_CONFIG,
    auth,
    reason: 'insufficient_balance',
    billing: { plan: 'max', mediaEntitlement: 'included', hasBalance: false, balanceUsd: '0.00' },
    locale: 'en',
    cache,
  });
  assert.match(maxUser.cardText, /Top up \$10 Balance/);
  assert.doesNotMatch(maxUser.cardText, /upgrade to/i);
  assert.equal(maxUser.upgradeUrl, undefined);
  assert.doesNotMatch(maxUser.cardText, /credit|积分/i);

  // 3. Japanese locale renders native ja card
  const jaFree = await buildMcpBillingGuidanceAsync({
    config: TEST_CONFIG,
    auth,
    reason: 'tier_model_not_entitled',
    billing: { plan: 'free', mediaEntitlement: 'not-included', hasBalance: false, balanceUsd: '0.00' },
    locale: 'ja-JP',
    cache,
  });
  assert.match(jaFree.cardText, /プランのアップグレードが必要です/);
  assert.match(jaFree.cardText, /Plus \(\$16\/mo\)/);
});

test('OAuth authorization and PAT creation persist immutable first_mcp_client on user record', async () => {
  const store = new InMemoryAuthStore();
  const { user, workspace } = await store.upsertOidcUserAndWorkspace({
    oidcSub: 'sub_mcp_first_1',
    email: 'dev@example.com',
    displayName: 'Dev',
  });
  const client1 = await store.createOAuthClient({
    clientId: 'cid_1',
    clientSecretHash: null,
    clientName: 'Claude Code (openmotion)',
    redirectUris: ['http://127.0.0.1:9999/cb'],
    grantTypes: ['authorization_code'],
    tokenEndpointAuthMethod: 'none',
  });
  const client2 = await store.createOAuthClient({
    clientId: 'cid_2',
    clientSecretHash: null,
    clientName: 'Codex',
    redirectUris: ['http://127.0.0.1:9998/cb'],
    grantTypes: ['authorization_code'],
    tokenEndpointAuthMethod: 'none',
  });
  const auth = makeMcpAuth({ userId: user.id, workspaceId: workspace.id });

  await issueAuthorizationCode(store, auth, {
    client: client1,
    redirectUri: 'http://127.0.0.1:9999/cb',
    scope: 'mcp:tools assets:read',
    scopes: ['mcp:tools', 'assets:read'],
    codeChallenge: 'challenge_1234567890123456789012345678901234567890123',
    state: 's1',
    resource: null,
  });
  assert.equal((await store.findUserById(user.id))?.firstMcpClient, 'claude');

  // Second OAuth client must NOT overwrite first_mcp_client
  await issueAuthorizationCode(store, auth, {
    client: client2,
    redirectUri: 'http://127.0.0.1:9998/cb',
    scope: 'mcp:tools assets:read',
    scopes: ['mcp:tools', 'assets:read'],
    codeChallenge: 'challenge_1234567890123456789012345678901234567890123',
    state: 's2',
    resource: null,
  });
  assert.equal((await store.findUserById(user.id))?.firstMcpClient, 'claude');

  // PAT creation on a fresh user sets first_mcp_client
  const { user: patUser, workspace: patWs } = await store.upsertOidcUserAndWorkspace({
    oidcSub: 'sub_pat_first_2',
    email: 'pat@example.com',
    displayName: 'PAT Dev',
  });
  await createPat(store, makeMcpAuth({ userId: patUser.id, workspaceId: patWs.id }), {
    name: 'Cursor Local Token',
  });
  assert.equal((await store.findUserById(patUser.id))?.firstMcpClient, 'cursor');
});

test('default checkout uses the next monthly subscription in every language and never reverse-downgrades high-tier or unknown plans', async () => {
  for (const [plan, next, price] of [
    ['free', 'plus', 16],
    ['go', 'plus', 16],
    ['plus', 'pro', 80],
    ['pro', 'max', 160],
    ['max', null, 0],
    ['ultra_200', null, 0],
    ['ultra_300', null, 0],
    ['ultra_400', null, 0],
    ['team', null, 0],
    ['enterprise', null, 0],
    ['unknown', null, 0],
  ] as const) {
    for (const [locale, label] of [['zh', '当前余额'], ['en', 'Balance'], ['ja', '残高'], ['ko', '잔액']] as const) {
      const guidance = await buildMcpBillingGuidanceAsync({
        config: { ...TEST_CONFIG, APP_PUBLIC_ORIGIN: 'https://app.open-design.ai' },
        auth: makeMcpAuth(), reason: 'insufficient_balance', locale, estimatedCostUsd: 55,
        billing: { plan, mediaEntitlement: 'included', hasBalance: false, balanceUsd: '0' },
        cache: new InMemoryAuthCache(),
      });
      assert.equal(guidance.checkoutUrl.length, 59);
      assert.equal(guidance.recommendedKind, next ? 'upgrade' : 'topup');
      assert.equal(guidance.recommendedPlan, next ?? undefined);
      assert.ok(guidance.cardText.includes(label));
      assert.match(guidance.instruction, /user's current conversation language/);
      assert.doesNotMatch(JSON.stringify(guidance), /credits|积分|クレジット|크레딧/i);
      const primary = guidance.cardText.split('\n').find(line => line.includes('👉'))!;
      assert.ok(primary.includes(guidance.checkoutUrl));
      if (next) {
        assert.ok(primary.includes(`$${price}/mo`));
        assert.ok(guidance.cardText.split('\n').at(-1)?.includes(guidance.topupUrl));
        assert.match(guidance.cardText, /\$10/);
      } else {
        assert.equal(guidance.checkoutUrl, guidance.topupUrl);
        assert.equal(guidance.upgradeUrl, undefined);
        assert.doesNotMatch(guidance.cardText, /\/mo/);
        assert.doesNotMatch(guidance.cardText, /Plus/);
      }
    }
  }
});

test('yearly paid subscribers default to $10 top-up with yearly upgrade interval preserved (never monthly downgrade)', async () => {
  const cache = new InMemoryAuthCache();
  // Yearly Plus out of balance -> primary $10 top-up, subtle yearly Pro upgrade link with interval=year
  const yearlyPlus = await buildMcpBillingGuidanceAsync({
    config: { ...TEST_CONFIG, APP_PUBLIC_ORIGIN: 'https://app.open-design.ai' },
    auth: makeMcpAuth(),
    reason: 'insufficient_balance',
    locale: 'zh-CN',
    billing: { plan: 'plus', billingInterval: 'year', mediaEntitlement: 'included', hasBalance: false, balanceUsd: '0' },
    cache,
  });
  assert.equal(yearlyPlus.recommendedKind, 'topup');
  assert.equal(yearlyPlus.checkoutUrl, yearlyPlus.topupUrl);
  assert.ok(yearlyPlus.upgradeUrl);
  assert.match(yearlyPlus.cardText, /立即充值 \$10 余额/);
  assert.match(yearlyPlus.cardText, /Pro（年付）/);
  assert.doesNotMatch(yearlyPlus.cardText, /\$16\/mo|\$80\/mo/);

  const upgradeCode = new URL(yearlyPlus.upgradeUrl).searchParams.get('t');
  const upgradePayload = await resolveMcpBillingToken(upgradeCode, TEST_CONFIG, cache);
  assert.ok(upgradePayload);
  const upgradeDest = resolveMcpBillingDestination(upgradePayload, 'opengame', TEST_CONFIG.OPENDESIGN_CONSOLE_URL);
  assert.equal(new URL(upgradeDest.directUrl).searchParams.get('interval'), 'year');
  assert.equal(new URL(upgradeDest.directUrl).searchParams.get('plan'), 'pro');

  // Yearly Ultra out of balance -> $10 top-up only, zero upgrade link
  const yearlyUltra = await buildMcpBillingGuidanceAsync({
    config: { ...TEST_CONFIG, APP_PUBLIC_ORIGIN: 'https://app.open-design.ai' },
    auth: makeMcpAuth(),
    reason: 'insufficient_balance',
    locale: 'en',
    billing: { plan: 'ultra_200', billingInterval: 'year', mediaEntitlement: 'included', hasBalance: false, balanceUsd: '0' },
    cache,
  });
  assert.equal(yearlyUltra.recommendedKind, 'topup');
  assert.equal(yearlyUltra.upgradeUrl, undefined);
  assert.doesNotMatch(yearlyUltra.cardText, /Plus|Pro|Max|\/mo/);
});

const go = { plan: 'go', mediaEntitlement: 'not-included' } as const;
const image: Model = {
  provider: 'opendesign', source: 'live', modality: 'image', mode: 'text-to-image',
  id: 'opendesign:nano-banana-3-lite', modelId: 'nano-banana-3-lite', label: 'Lite',
};
const video: Model = { ...image, modality: 'video', mode: 'text-to-video', id: 'opendesign:video', modelId: 'video' };
const audio: Model = { ...image, modality: 'audio', mode: 'text-to-audio', id: 'opendesign:audio', modelId: 'audio' };

async function inspectMedia(billing: GatewayBillingSummary, models: Model[], modality?: Modality) {
  const dispatcher = new McpToolDispatcher(TEST_CONFIG, {
    gateway: { ...makeGatewayStub(billing), listMediaModels: async () => models },
  });
  const result = await dispatcher.dispatch('openmotion_media_use', { action: 'inspect', ...(modality && { modality }) }, {
    auth: makeMcpAuth(), supportsMcpAppsUi: false,
  });
  assert.equal(result.isError, undefined);
  assert.deepEqual(JSON.parse(firstTextContent(result)), result.structuredContent);
  const card = result.content[1];
  return { data: result.structuredContent, card: card?.type === 'text' ? card.text : '' };
}

test('MCP inspect omits the upgrade action and card for an authorized live model in the requested modality', async () => {
  for (const [billing, model] of [
    [go, video], [go, audio], [go, image],
    [{ ...go, plan: 'free' }, { ...image, imageAccess: 'catalog' }],
  ] as const) {
    const { data, card } = await inspectMedia(billing, [model], model.modality);
    assert.partialDeepStrictEqual(data, {
      providers: [{ mediaEntitlement: 'not-included', entitledModelIds: [model.id] }],
    });
    assert.equal(data?.upgrade, undefined);
    assert.equal(data?.billing, undefined);
    assert.equal(card, '');
  }
});

test('MCP inspect keeps Plus guidance for unavailable modalities and unscoped requests', async () => {
  for (const { data, card } of [
    await inspectMedia(go, [image], 'video'),
    await inspectMedia(go, [image], 'audio'),
    await inspectMedia(go, [image, { ...video, id: image.id, source: 'builtin' }], 'video'),
    await inspectMedia(go, [video]),
    await inspectMedia({ ...go, plan: 'free' }, [video], 'video'),
  ]) {
    assert.partialDeepStrictEqual(data, {
      billing: { reason: 'tier_model_not_entitled' }, upgrade: { plan: 'plus' },
    });
    assert.match(card, /Plan Upgrade Required/);
  }
});

test('MCP inspect preserves signed-in unknown and low balance guidance with a live video model', async () => {
  const unknown = await inspectMedia({ plan: 'unknown', mediaEntitlement: 'unknown' }, [video], 'video');
  assert.equal(unknown.data?.billing, undefined);
  assert.equal(unknown.data?.upgrade, undefined);
  const low = await inspectMedia({ plan: 'plus', mediaEntitlement: 'included', hasBalance: false }, [video], 'video');
  assert.partialDeepStrictEqual(low.data, {
    billing: { reason: 'insufficient_balance' }, upgrade: { plan: 'pro' },
  });
  assert.match(low.card, /Insufficient Balance/);
});

test('MCP inspect describes the same checkout as the primary action', async () => {
  for (const plan of ['plus', 'max']) {
    const dispatcher = new McpToolDispatcher(TEST_CONFIG, {
      gateway: makeGatewayStub({ plan, mediaEntitlement: 'included', hasBalance: false, balanceUsd: '0' }),
    });
    const result = await dispatcher.dispatch('openmotion_media_use', { action: 'inspect' }, {
      auth: makeMcpAuth(), supportsMcpAppsUi: false,
    });
    const data = result.structuredContent as Record<string, unknown>;
    assert.ok(data[plan === 'max' ? 'topup' : 'upgrade']);
    assert.equal(data[plan === 'max' ? 'upgrade' : 'topup'], undefined);
    assert.doesNotMatch(JSON.stringify(data), /Upgrade your plan|credits|积分|クレジット|크레딧/i);
    // Preserve machine-readable inspect payload in content[0] and append human billing card in content[1]
    const parsedFirst = JSON.parse(firstTextContent(result)) as Record<string, unknown>;
    assert.ok(Array.isArray(parsedFirst.providers));
    assert.equal(result.content.length, 2);
    assert.match(result.content[1]?.type === 'text' ? result.content[1].text : '', /OpenDesign —/);
  }
});

test('resolveMcpBillingSecret fails closed in non-dev mode without configured secrets', () => {
  assert.throws(
    () =>
      resolveMcpBillingSecret({
        AUTH_MODE: 'oidc',
        SESSION_SECRET: '',
        OIDC_CLIENT_SECRET: '',
        OPENDESIGN_S2S_API_KEY: '',
      }),
    /MCP billing signing secret is not configured/,
  );
  assert.equal(
    resolveMcpBillingSecret({
      AUTH_MODE: 'dev',
      SESSION_SECRET: '',
      OIDC_CLIENT_SECRET: '',
      OPENDESIGN_S2S_API_KEY: '',
    }),
    'dev-local-mcp-billing-secret-do-not-use-in-prod',
  );
});

test('Free/Go unentitled users are never pitched $10 pay-as-you-go top-up in billing cards or get_balance_and_plans', async () => {
  const { toolFinished, handle } = makeTrackingSpy();
  const auth = makeMcpAuth();
  const freeGuidance = await buildMcpBillingGuidanceAsync({
    config: TEST_CONFIG,
    auth,
    reason: 'tier_model_not_entitled',
    billing: { plan: 'free', mediaEntitlement: 'not-included', hasBalance: false, balanceUsd: '0.00' },
    locale: 'zh-CN',
    cache: new InMemoryAuthCache(),
  });
  assert.equal(freeGuidance.recommendedKind, 'upgrade');
  assert.equal(freeGuidance.recommendedPlan, 'plus');
  assert.doesNotMatch(freeGuidance.cardText, /按量余额|top up \$10|pay-as-you-go/i);

  const dispatcher = new McpToolDispatcher(
    TEST_CONFIG,
    { gateway: makeGatewayStub({ plan: 'free', mediaEntitlement: 'not-included', hasBalance: false, balanceUsd: '0.00' }) },
    { cloudTracking: handle },
  );
  const res = await dispatcher.dispatch('get_balance_and_plans', { locale: 'zh-CN' }, { auth, supportsMcpAppsUi: false });
  assert.doesNotMatch(firstTextContent(res), /按量充值/);
  assert.deepEqual((res.structuredContent as { topupPacks: unknown[] }).topupPacks, []);
  // get_balance_and_plans emits success telemetry (canonicalized via V2 tool_name dictionary)
  assert.ok(toolFinished.some((item) => item.outcome === 'success'));
});

test('Team non-owner cannot self-checkout and team workspaceType propagates to signed click telemetry', async () => {
  const teamMemberAuth = makeMcpAuth({ workspaceType: 'team', role: 'editor' });
  const guidance = await buildMcpBillingGuidanceAsync({
    config: TEST_CONFIG,
    auth: teamMemberAuth,
    reason: 'insufficient_balance',
    billing: { plan: 'plus', mediaEntitlement: 'included', hasBalance: false, balanceUsd: '0.00' },
    locale: 'zh-CN',
    cache: new InMemoryAuthCache(),
  });
  assert.equal(guidance.billingManagementBlocked, 'team_non_owner');
  assert.equal(guidance.checkoutUrl, '');
  assert.match(guidance.cardText, /团队工作空间所有者/);

  const teamOwnerAuth = makeMcpAuth({ workspaceType: 'team', role: 'owner' });
  const minted = mintMcpBillingShortlink(TEST_CONFIG, teamOwnerAuth, { kind: 'topup', amountUsd: 10 });
  assert.equal(minted.payload.wt, 'team');

  const { events, handle } = makeTrackingSpy();
  const app = createAuthRoutes({ config: TEST_CONFIG, store: new InMemoryAuthStore(), cloudTracking: handle });
  const res = await app.request(`/auth/mcp-billing?t=${encodeURIComponent(minted.token)}`);
  assert.equal(res.status, 302);
  assert.equal(events.length, 1);
  assert.equal((events[0]?.actor as { workspaceType?: string })?.workspaceType, 'team');
});

test('cross-pod failed job billing guidance deduplicates wall telemetry via shared authCache', async () => {
  const sharedCache = new InMemoryAuthCache();
  const { events, handle } = makeTrackingSpy();
  const failedStatus = {
    job: {
      id: '50200000-0000-4000-8000-000000000502',
      state: 'failed',
      modality: 'image',
      errorCode: 'insufficient_balance',
      error: 'Balance too low.',
    },
  };
  const ports = {
    gateway: makeGatewayStub({ plan: 'plus', mediaEntitlement: 'included', hasBalance: false, balanceUsd: '0.00' }),
    assets: { handleAssetsUse: async () => failedStatus },
  };
  const podA = new McpToolDispatcher(TEST_CONFIG, ports, { cloudTracking: handle, authCache: sharedCache });
  const podB = new McpToolDispatcher(TEST_CONFIG, ports, { cloudTracking: handle, authCache: sharedCache });
  const auth = makeMcpAuth();

  const resA = await podA.dispatch('openmotion_assets_use', { action: 'status', jobId: failedStatus.job.id }, { auth, supportsMcpAppsUi: false });
  const resB = await podB.dispatch('openmotion_assets_use', { action: 'status', jobId: failedStatus.job.id }, { auth, supportsMcpAppsUi: false });
  assert.equal(
    ((resB.structuredContent as { upgrade?: { entryId: string } }).upgrade)?.entryId,
    ((resA.structuredContent as { upgrade?: { entryId: string } }).upgrade)?.entryId,
  );
  assert.equal(events.length, 1);
});

test('arbitrary PAT names do not pollute first_mcp_client before a real OAuth MCP client connects', async () => {
  const store = new InMemoryAuthStore();
  const { user, workspace } = await store.upsertOidcUserAndWorkspace({
    oidcSub: 'sub_pat_clean_1',
    email: 'clean@example.com',
    displayName: 'Clean',
  });
  const auth = makeMcpAuth({ userId: user.id, workspaceId: workspace.id });
  await createPat(store, auth, { name: 'my-laptop-debug-token' });
  assert.equal((await store.findUserById(user.id))?.firstMcpClient ?? null, null);

  const client = await store.createOAuthClient({
    clientId: 'cid_claude_after_pat',
    clientSecretHash: null,
    clientName: 'Claude Code',
    redirectUris: ['http://127.0.0.1:9997/cb'],
    grantTypes: ['authorization_code'],
    tokenEndpointAuthMethod: 'none',
  });
  await issueAuthorizationCode(store, auth, {
    client,
    redirectUri: 'http://127.0.0.1:9997/cb',
    scope: 'mcp:tools assets:read',
    scopes: ['mcp:tools', 'assets:read'],
    codeChallenge: 'challenge_1234567890123456789012345678901234567890123',
    state: 's_after_pat',
    resource: null,
  });
  assert.equal((await store.findUserById(user.id))?.firstMcpClient, 'claude');
});

test('non-hosted MCP server gates billing tools behind assets:read scope', async () => {
  const dispatcher = new McpToolDispatcher(TEST_CONFIG, {});
  const noAssetsAuth = makeMcpAuth({ scopes: ['projects:read', 'mcp:tools'] });
  const server = createPerRequestMcpServer({
    publicOrigin: TEST_CONFIG.APP_PUBLIC_ORIGIN,
    auth: noAssetsAuth,
    sessionState: null,
    dispatcher,
  });
  const handler = (server as unknown as { _requestHandlers: Map<string, (req: unknown) => Promise<{ tools: Array<{ name: string }> }>> })
    ._requestHandlers.get('tools/list');
  assert.ok(handler);
  const listed = await handler({ method: 'tools/list', params: {} });
  const names = new Set(listed.tools.map((t) => t.name));
  assert.equal(names.has('get_balance_and_plans'), false);
  assert.equal(names.has('create_topup_checkout'), false);
});

test('get_balance_and_plans and inspect respect walletBalanceUsd and surface unavailable billing instead of false ready', async () => {
  const auth = makeMcpAuth();

  // 1. Depleted wallet with active signup-grant total balance still flags needsTopupOrUpgrade & enriches inspect
  const grantOnlyDispatcher = new McpToolDispatcher(TEST_CONFIG, {
    gateway: makeGatewayStub({
      plan: 'plus',
      mediaEntitlement: 'included',
      hasBalance: true,
      balanceUsd: '5.00',
      hasWalletBalance: false,
      walletBalanceUsd: '0.00',
    }),
  });
  const balGrant = await grantOnlyDispatcher.dispatch('get_balance_and_plans', { modality: 'video' }, { auth, supportsMcpAppsUi: false });
  const scGrant = balGrant.structuredContent as Record<string, unknown>;
  assert.equal(scGrant.balanceUsd, 0);
  assert.equal(scGrant.needsTopupOrUpgrade, true);
  assert.equal(scGrant.hasBalance, false);

  const inspectGrant = await grantOnlyDispatcher.dispatch('openmotion_media_use', { action: 'inspect' }, { auth, supportsMcpAppsUi: false });
  assert.ok((inspectGrant.structuredContent as Record<string, unknown>).billing);

  // 2. Unavailable billing summary never falsely claims "Account is ready for generation." or fabricates shortfall
  const unavailableDispatcher = new McpToolDispatcher(TEST_CONFIG, {
    gateway: makeGatewayStub({
      plan: 'unknown',
      mediaEntitlement: 'unknown',
      unavailable: true,
    }),
  });
  const balUnavailable = await unavailableDispatcher.dispatch('get_balance_and_plans', { locale: 'en' }, { auth, supportsMcpAppsUi: false });
  const scUnavailable = balUnavailable.structuredContent as Record<string, unknown>;
  assert.equal(scUnavailable.billingUnavailable, true);
  assert.equal(scUnavailable.needsTopupOrUpgrade, false);
  assert.doesNotMatch(String(scUnavailable.nextStep), /ready for generation/i);
  assert.match(firstTextContent(balUnavailable), /temporarily unavailable/i);

  const inspectUnavailable = await unavailableDispatcher.dispatch('openmotion_media_use', { action: 'inspect' }, { auth, supportsMcpAppsUi: false });
  assert.equal((inspectUnavailable.structuredContent as Record<string, unknown>).billing, undefined);
});

for (const [locale, unknown] of [
  ['en', 'Unknown'], ['zh', '未知'], ['ja', '不明'], ['ko', '알 수 없음'],
] as const) {
  test('MCP billing without a request shows unknown amounts in ' + locale, async () => {
    const auth = makeMcpAuth();
    const billing = { plan: 'plus', mediaEntitlement: 'included', hasBalance: true, balanceUsd: '0.05' } as const;
    const dispatcher = new McpToolDispatcher(TEST_CONFIG, { gateway: makeGatewayStub(billing) });
    const result = await dispatcher.dispatch('get_balance_and_plans', { modality: 'video', locale }, { auth, supportsMcpAppsUi: false });
    assert.ok(firstTextContent(result).includes(unknown));
    assert.match(firstTextContent(result), /action=estimate/);
    assert.deepEqual(result.structuredContent?.estimatedTaskCost, { modality: 'video', costUsd: null, shortfallUsd: null });
    assert.equal(result.structuredContent?.needsTopupOrUpgrade, false);
    const guidance = buildMcpBillingGuidance({ config: TEST_CONFIG, auth, billing, reason: 'insufficient_balance', modality: 'video', locale });
    assert.equal(guidance.cardText.split(unknown).length, 3);
    assert.equal(guidance.estimatedCostUsd, null);
    assert.equal(guidance.shortfallUsd, null);
    assert.match(guidance.instruction, /unknown/i);
  });
}

for (const [product, authMethod, advertised] of [
  ['opengame', 'oauth_bearer', true],
  ['openmotion', 'oauth_bearer', false],
  ['opengame', 'pilot_turn', false],
] as const) {
  test(`billing guidance follows estimate discovery for ${product} ${authMethod}`, async () => {
    const config = { ...TEST_CONFIG, APP_PRODUCT: product };
    const auth = makeMcpAuth({ authMethod });
    const billing = { plan: 'plus', mediaEntitlement: 'included', hasBalance: false, balanceUsd: '0.05' } as const;
    const dispatcher = new McpToolDispatcher(config, { gateway: makeGatewayStub(billing) });
    const result = await dispatcher.dispatch('get_balance_and_plans', {}, { auth, supportsMcpAppsUi: false });
    const guidance = buildMcpBillingGuidance({ config, auth, billing, reason: 'insufficient_balance' });
    for (const instruction of [String(result.structuredContent?.nextStep), guidance.instruction]) {
      assert.match(instruction, /unknown/i);
      assert.equal(instruction.includes('openmotion_media_use(action=estimate)'), advertised);
    }
  });
}

const generation = {
  model: 'opendesign:mock-image-1', modality: 'image', prompt: 'A flower',
  parameters: { aspect_ratio: '1:1', resolution: '1K', n: 1 },
  references: [{ assetId: 'aaaaaaaa-1111-4222-8333-123456789abc', versionId: 'bbbbbbbb-1111-4222-8333-123456789abc' }],
};

for (const exact of [true, false]) {
  test(`blocked generation matches the same MCP estimate (exact=${exact})`, async () => {
    const auth = makeMcpAuth();
    const models = await new MockModelGateway().listMediaModels(auth);
    const tracking = makeTrackingSpy();
    const requests: unknown[] = [];
    const dispatcher = new McpToolDispatcher(TEST_CONFIG, {
      gateway: makeGatewayStub({ plan: 'plus', mediaEntitlement: 'included', hasBalance: true, balanceUsd: '0.05' }),
      assets: { handleAssetsUse: async () => {
        throw new GatewayError(exact ? 'insufficient_balance' : 'tier_model_not_entitled', 'blocked', { status: 402 });
      } },
      mediaJobs: { handleMediaAction: async (ctx, args) => {
        requests.push(args);
        const model = models.find(item => item.id === args.model)!;
        return quoteMediaGeneration({ estimateMedia: async () => ({ exact, is_estimate: true, credits: 1234 }) }, ctx, {
          model, mode: model.mode, prompt: String(args.prompt), parameters: args.parameters as Record<string, unknown>,
          references: (args.references as unknown[]).map(() => ({ modality: 'image' })),
        });
      } },
    }, { cloudTracking: tracking.handle });
    const ctx = { auth, supportsMcpAppsUi: false };
    const estimate = await dispatcher.dispatch('openmotion_media_use', { action: 'estimate', ...generation }, ctx);
    assert.equal(estimate.structuredContent?.inputImages, 1);
    const blocked = await dispatcher.dispatch('openmotion_assets_use', { action: 'generate', requestId: 'blocked', ...generation }, ctx);
    const card = blocked.structuredContent?.billing as Record<string, unknown>;
    assert.equal(card.estimatedCostUsd, estimate.structuredContent?.[exact ? 'totalUsd' : 'estimatedUsd']);
    assert.equal(card.quoteExact, exact);
    assert.equal(card.shortfallUsd, 0.0734);
    assert.ok(firstTextContent(blocked).includes('$0.1234'));
    assert.ok(firstTextContent(blocked).includes('$0.0734'));
    assert.equal(firstTextContent(blocked).includes('~$0.1234'), !exact);
    assert.match(firstTextContent(blocked), exact ? /Quoted cost/ : /Est\. cost/);
    assert.doesNotMatch(String(card.instruction), /general example/i);
    assert.deepEqual(requests, [requests[0], requests[0]]);
    assert.equal(tracking.events[0].props.estimated_cost_usd, 0.1234);
  });
}

for (const failure of ['unavailable', 'timeout', 'balance']) {
  test(`MCP billing preserves checkout when lookup fails (${failure})`, { timeout: 5000 }, async () => {
    const tracking = makeTrackingSpy();
    const gateway = makeGatewayStub({ plan: 'plus', mediaEntitlement: 'included', hasBalance: false, balanceUsd: '0' });
    const dispatcher = new McpToolDispatcher(TEST_CONFIG, {
      gateway: failure === 'balance' ? { ...gateway, getBillingSummary: async () => { throw new Error('offline'); } } : gateway,
      assets: { handleAssetsUse: async () => { throw new GatewayError('insufficient_balance', 'blocked', { status: 402 }); } },
      mediaJobs: { handleMediaAction: async () => {
        if (failure === 'unavailable') throw quoteUnavailable();
        if (failure === 'timeout') return new Promise(() => {});
        return { exact: true, totalUsd: 1.25 };
      } },
    }, { cloudTracking: tracking.handle });
    const result = await dispatcher.dispatch('openmotion_assets_use', { action: 'generate', requestId: 'blocked', ...generation },
      { auth: makeMcpAuth(), supportsMcpAppsUi: false });
    const card = result.structuredContent?.billing as Record<string, unknown>;
    assert.equal(card.estimatedCostUsd, failure === 'balance' ? 1.25 : null);
    assert.equal(card.shortfallUsd, null);
    assert.match(firstTextContent(result), /Shortfall\*\*: Unknown/);
    assert.match(String(card.checkoutUrl), /mcp-billing/);
    assert.equal(tracking.events[0].props.estimated_cost_usd, failure === 'balance' ? 1.25 : undefined);
  });
}

test('failed job pricing uses pinned inputs and keeps Team members out of checkout', async () => {
  const { model, references, ...spec } = generation;
  const jobId = '40200000-0000-4000-8000-000000000402';
  const requests: unknown[] = [];
  const dispatcher = new McpToolDispatcher(TEST_CONFIG, {
    gateway: makeGatewayStub({ plan: 'plus', mediaEntitlement: 'included', hasBalance: false, balanceUsd: '0' }),
    assets: { handleAssetsUse: async () => ({
      job: { ...spec, id: jobId, state: 'failed', errorCode: 'tier_model_not_entitled',
        model: { id: model }, modelId: 'mock-image-1', imageReferences: references },
    }) },
    mediaJobs: { handleMediaAction: async (_auth, args) => {
      requests.push(args);
      return { exact: false, estimatedUsd: 0.345 };
    } },
  });
  const auth = makeMcpAuth({ workspaceType: 'team', role: 'editor' });
  const result = await dispatcher.dispatch('openmotion_assets_use', { action: 'status', jobId }, { auth, supportsMcpAppsUi: false });
  assert.deepEqual(requests, [{ ...generation, action: 'estimate', model: 'mock-image-1' }]);
  const card = result.structuredContent?.billing as Record<string, unknown>;
  assert.equal(card.billingManagementBlocked, 'team_non_owner');
  assert.equal(card.checkoutUrl, '');
  assert.equal(card.shortfallUsd, 0.345);
  assert.match(String(card.cardText), /~\$0\.345/);

  const readOnly = await dispatcher.dispatch('openmotion_assets_use', { action: 'status', jobId }, {
    auth: { ...auth, scopes: ['mcp:tools', 'assets:read'] }, supportsMcpAppsUi: false,
  });
  assert.partialDeepStrictEqual(readOnly.structuredContent, {
    billing: { estimatedCostUsd: null, shortfallUsd: null, billingManagementBlocked: 'team_non_owner' },
  });
  assert.equal(requests.length, 1);
});

test('read-only clients see their balance without an estimate action', async () => {
  const auth = makeMcpAuth({ scopes: ['mcp:tools', 'assets:read'] });
  const dispatcher = new McpToolDispatcher(TEST_CONFIG, {
    gateway: makeGatewayStub({ plan: 'plus', mediaEntitlement: 'included', hasBalance: true, balanceUsd: '1.25' }),
  });
  const result = await dispatcher.dispatch('get_balance_and_plans', {}, { auth, supportsMcpAppsUi: false });
  assert.equal(result.structuredContent?.balanceUsd, 1.25);
  assert.match(firstTextContent(result), /\$1\.25/);
  assert.doesNotMatch(firstTextContent(result), /action=estimate/);
  assert.doesNotMatch(String(result.structuredContent?.nextStep), /action=estimate/);
});

for (const initial of ['expired', 'unavailable', 'timeout']) {
  test(`failed job refreshes pricing after the quote lookup (${initial}) without repeating checkout or telemetry`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const jobId = '40200000-0000-4000-8000-000000000402';
    const tracking = makeTrackingSpy();
    const authCache = new InMemoryAuthCache();
    let calls = 0;
    const makeDispatcher = () => new McpToolDispatcher(TEST_CONFIG, {
      gateway: makeGatewayStub({ plan: 'plus', mediaEntitlement: 'included', hasBalance: false, balanceUsd: '0.05' }),
      assets: { handleAssetsUse: async () => ({
        job: { ...generation, id: jobId, state: 'failed', errorCode: 'insufficient_balance' },
      }) },
      mediaJobs: { handleMediaAction: async () => {
        if (++calls === 1) {
          if (initial === 'unavailable') throw quoteUnavailable();
          if (initial === 'timeout') return new Promise(() => {});
          return { exact: true, totalUsd: 0.125, expiresAt: new Date(Date.now() + 1000).toISOString() };
        }
        return { exact: true, totalUsd: 0.99, expiresAt: new Date(Date.now() + 60000).toISOString() };
      } },
    }, { cloudTracking: tracking.handle, authCache });
    const dispatcher = makeDispatcher();
    const ctx = { auth: makeMcpAuth(), supportsMcpAppsUi: false };
    const poll = async (pod = dispatcher) => {
      const result = await pod.dispatch('openmotion_assets_use', { action: 'status', jobId }, ctx);
      return result.structuredContent?.billing as Record<string, unknown>;
    };
    const first = await poll();
    assert.equal(first.estimatedCostUsd, initial === 'expired' ? 0.125 : null);
    t.mock.timers.tick(1000);
    const refreshed = await poll();
    assert.equal(refreshed.estimatedCostUsd, 0.99);
    assert.equal(refreshed.shortfallUsd, 0.94);
    assert.equal(refreshed.quoteExact, true);
    assert.match(String(refreshed.cardText), /Quoted cost.*\$0\.99/);
    assert.equal(refreshed.checkoutUrl, first.checkoutUrl);
    assert.equal(refreshed.entryId, first.entryId);
    assert.deepEqual(await poll(makeDispatcher()), refreshed);
    assert.equal(calls, 2);
    assert.equal(tracking.events.length, 1);
  });
}
