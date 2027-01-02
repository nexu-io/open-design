import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  CHANNEL_ERROR_CODES,
  classifyChannelError,
  getSeedChannelErrorCatalog,
  interpolateTemplate,
  listMissingCatalogCodes,
  loadChannelErrorCatalog,
  normalizeErrorLocale,
  renderDiscordErrorEmbed,
  renderFeishuErrorCard,
  renderSlackErrorBlocks,
  renderWebError,
  resetChannelErrorCatalogCacheForTests,
  resolveChannelErrorEntry,
  resolveLocaleChain,
  sanitizeActionUrl,
  sanitizeCatalogDocument,
} from '../../shared/channel-error-catalog/index.ts';
import { buildFeishuCardPayload } from '../../src/channels/adapters/feishu-cards.ts';
import { buildDiscordMessagePayload } from '../../src/channels/adapters/discord.ts';
import { buildSlackBlocks, slackAdapter } from '../../src/channels/adapters/slack.ts';
import { maskChannelCredentials } from '../../src/channels/crypto.ts';
import { buildChannelErrorOutbound, enrichChannelTestFailure } from '../../src/channels/error-presenter.ts';
import { createChannelRouter } from '../../src/channels/router.ts';
import { createChannelService } from '../../src/channels/service.ts';
import { createLocalChannelCoordinator } from '../../src/channels/stores/redis-coord.ts';
import type { DecryptedChannel } from '../../src/channels/types.ts';
import { CloudError } from '../../src/contracts/errors.ts';

const VALID_PUB_ID = '11111111-2222-3333-4444-555555558148';

afterEach(() => {
  resetChannelErrorCatalogCacheForTests();
});

test('seed catalog defines all 23 canonical error codes with full zh-CN and en-US content', () => {
  const catalog = getSeedChannelErrorCatalog();
  assert.ok(CHANNEL_ERROR_CODES.length >= 18);
  assert.deepEqual(listMissingCatalogCodes(catalog), []);

  for (const code of CHANNEL_ERROR_CODES) {
    const entry = catalog.entries[code];
    assert.ok(entry, `Missing entry for ${code}`);
    assert.ok(entry.locales['zh-CN']?.title, `Missing zh-CN title for ${code}`);
    assert.ok(entry.locales['zh-CN']?.summary, `Missing zh-CN summary for ${code}`);
    assert.ok(entry.locales['en-US']?.title, `Missing en-US title for ${code}`);
    assert.ok(entry.locales['en-US']?.summary, `Missing en-US summary for ${code}`);
  }
});

test('classifyChannelError maps explicit codes, platform patterns, HTTP statuses, and fallback deterministically', () => {
  assert.equal(classifyChannelError({ code: 'BILLING_DAILY_LIMIT_EXCEEDED' }).code, 'BILLING_DAILY_LIMIT_EXCEEDED');
  assert.equal(classifyChannelError({ code: 'daily_limit_exceeded' }).code, 'BILLING_DAILY_LIMIT_EXCEEDED');
  assert.equal(classifyChannelError({ code: 'FEISHU_BOT_NOT_ENABLED' }).confidence, 'explicit');

  assert.equal(
    classifyChannelError({ platform: 'feishu', httpStatus: 400, rawMessage: 'app do not have bot' }).code,
    'FEISHU_BOT_NOT_ENABLED',
  );
  assert.equal(
    classifyChannelError({ platform: 'feishu', rawMessage: 'tenant_access_token failed (10014)' }).code,
    'FEISHU_INVALID_CREDENTIALS',
  );
  assert.equal(
    classifyChannelError({ platform: 'feishu', rawMessage: 'invalid param' }).code,
    'FEISHU_INVALID_CREDENTIALS',
  );
  assert.equal(
    classifyChannelError({ platform: 'slack', rawMessage: 'invalid param' }).code,
    'TURN_EXECUTION_FAILED',
  );
  assert.equal(
    classifyChannelError({ platform: 'feishu', rawMessage: 'code 99991672 missing scope im:message' }).code,
    'FEISHU_SCOPE_MISSING',
  );
  assert.equal(
    classifyChannelError({ platform: 'discord', rawMessage: 'Gateway closed with code 4014: Disallowed intent' }).code,
    'DISCORD_INTENTS_REQUIRED',
  );
  assert.equal(
    classifyChannelError({ platform: 'discord', httpStatus: 401, rawMessage: 'Unauthorized' }).code,
    'DISCORD_INVALID_TOKEN',
  );
  assert.equal(
    classifyChannelError({ platform: 'slack', rawMessage: 'invalid_app_token (xapp-)' }).code,
    'SLACK_APP_TOKEN_INVALID',
  );
  assert.equal(
    classifyChannelError({ platform: 'slack', rawMessage: 'invalid_auth on auth.test' }).code,
    'SLACK_BOT_TOKEN_INVALID',
  );
  assert.equal(
    classifyChannelError({ platform: 'slack', rawMessage: 'cannot_dm_bot' }).code,
    'SLACK_DM_DISABLED',
  );

  assert.equal(classifyChannelError({ httpStatus: 422 }).code, 'BILLING_DAILY_LIMIT_EXCEEDED');
  assert.equal(classifyChannelError({ httpStatus: 402 }).code, 'BILLING_INSUFFICIENT_CREDITS');
  assert.equal(classifyChannelError({ httpStatus: 429 }).code, 'RATE_LIMITED');
  assert.equal(classifyChannelError({ httpStatus: 504 }).code, 'TURN_TIMEOUT');
  assert.equal(
    classifyChannelError({ httpStatus: 503, rawMessage: 'channel credential encryption unavailable' }).code,
    'CHANNEL_ENCRYPTION_UNAVAILABLE',
  );
  assert.equal(
    classifyChannelError({ httpStatus: 503, rawMessage: 'billing preflight unavailable' }).code,
    'BILLING_SERVICE_UNAVAILABLE',
  );
  assert.equal(
    classifyChannelError({ httpStatus: 403, rawMessage: 'Write scope is required' }).code,
    'WORKSPACE_WRITE_FORBIDDEN',
  );
  assert.equal(
    classifyChannelError({ rawMessage: 'Only workspace owner can deploy' }).code,
    'DEPLOY_OWNER_ONLY',
  );
  assert.equal(
    classifyChannelError({ rawMessage: 'Pairing code expired' }).code,
    'PAIRING_EXPIRED',
  );
  assert.equal(
    classifyChannelError({ rawMessage: 'First DM requires pairing' }).code,
    'PAIRING_REQUIRED',
  );
  assert.equal(
    classifyChannelError({ rawMessage: 'Unsupported attachment format' }).code,
    'ATTACHMENT_UNSUPPORTED_IN_PHASE1',
  );
  assert.equal(
    classifyChannelError({ rawMessage: 'Attachment too large' }).code,
    'ATTACHMENT_BLOCKED_OR_TOO_LARGE',
  );
  assert.equal(
    classifyChannelError({ rawMessage: 'Too many concurrent turns running' }).code,
    'CONCURRENCY_LIMITED',
  );
  assert.equal(classifyChannelError({ rawMessage: 'maximum context length exceeded' }).code, 'CONTEXT_OVERFLOW');
  const overflow = getSeedChannelErrorCatalog();
  assert.match(resolveChannelErrorEntry(overflow, 'CONTEXT_OVERFLOW', { locale: 'zh-CN' }).summary, /\/new/);
  assert.match(resolveChannelErrorEntry(overflow, 'CONTEXT_OVERFLOW', { locale: 'en-US' }).summary, /\/new/);

  const fallback = classifyChannelError({ rawMessage: 'completely unknown glitch' });
  assert.equal(fallback.code, 'TURN_EXECUTION_FAILED');
  assert.equal(fallback.confidence, 'fallback');

  // Non-bot HTTP 409 conflicts (stale approvals, pairing revision conflicts) must not
  // misclassify as CHANNEL_BOT_ALREADY_BOUND, while explicit code and bot-conflict messages do.
  assert.equal(
    classifyChannelError({ httpStatus: 409, code: 'APPROVAL_NOT_PENDING', rawMessage: 'Approval already resolved' }).code,
    'TURN_EXECUTION_FAILED',
  );
  assert.equal(
    classifyChannelError({ httpStatus: 409, code: 'REVISION_CONFLICT', rawMessage: 'Pairing request has already been rejected.' }).code,
    'TURN_EXECUTION_FAILED',
  );
  assert.equal(
    classifyChannelError({ httpStatus: 409, code: 'CHANNEL_BOT_ALREADY_BOUND' }).code,
    'CHANNEL_BOT_ALREADY_BOUND',
  );
  assert.equal(
    classifyChannelError({ httpStatus: 409, rawMessage: 'This bot is already connected to workspace Team Alpha.' }).code,
    'CHANNEL_BOT_ALREADY_BOUND',
  );
});

test('10-locale deterministic fallback chain and template interpolation work end-to-end', () => {
  assert.equal(normalizeErrorLocale('zh-Hant'), 'zh-TW');
  assert.equal(normalizeErrorLocale('pt-BR'), 'pt');
  assert.equal(normalizeErrorLocale('ja-JP'), 'ja');
  assert.deepEqual(resolveLocaleChain('zh-TW'), ['zh-TW', 'zh-CN', 'en-US']);
  assert.deepEqual(resolveLocaleChain('zh-CN'), ['zh-CN', 'en-US']);
  assert.deepEqual(resolveLocaleChain('ja'), ['ja', 'en-US']);
  assert.deepEqual(resolveLocaleChain('unknown-XX'), ['en-US']);

  const catalog = getSeedChannelErrorCatalog();
  const twResolved = resolveChannelErrorEntry(catalog, 'BILLING_DAILY_LIMIT_EXCEEDED', {
    locale: 'zh-TW',
    vars: { publicOrigin: 'https://app.example.test' },
  });
  assert.equal(twResolved.resolvedLocale, 'zh-TW');
  assert.equal(twResolved.title, '已達今日額度上限');
  // Falls back from zh-TW -> zh-CN for fields omitted in zh-TW.
  assert.ok(twResolved.summary.includes('工作区'));
  assert.equal(twResolved.actions[0]?.url, 'https://app.example.test/settings/subscription');

  const jaResolved = resolveChannelErrorEntry(catalog, 'BILLING_DAILY_LIMIT_EXCEEDED', {
    locale: 'ja',
    vars: {
      publicOrigin: 'https://app.example.test',
      billingUrl: 'https://app.example.test/custom-billing',
    },
  });
  assert.equal(jaResolved.resolvedLocale, 'ja');
  assert.equal(jaResolved.title, '本日の利用上限に達しました');
  // Falls back from ja -> en-US for fields omitted in ja.
  assert.ok(jaResolved.summary.includes('workspace'));
  assert.equal(jaResolved.actions[0]?.url, 'https://app.example.test/custom-billing');

  const rateLimitedFeishu = resolveChannelErrorEntry(catalog, 'RATE_LIMITED', {
    locale: 'zh-CN',
    platform: 'feishu',
  });
  assert.ok(rateLimitedFeishu.hint?.includes('飞书'));

  assert.equal(interpolateTemplate('Open {{channelsUrl}} or {{odiUrl}}', {
    channelsUrl: 'https://x.test/c',
    odiUrl: 'https://x.test/s',
  }), 'Open https://x.test/c or https://x.test/s');
  assert.equal(sanitizeActionUrl('javascript:alert(1)'), undefined);
  assert.equal(sanitizeActionUrl('https://user:pass@example.test/a'), undefined);
  assert.equal(sanitizeActionUrl('//evil.test/x'), undefined);
  assert.equal(sanitizeActionUrl('/settings/channels'), '/settings/channels');
  assert.equal(sanitizeActionUrl('https://example.test/docs'), 'https://example.test/docs');
});

test('multi-platform renderers emit valid Feishu Card 2.0, Discord Embed, Slack Block Kit, and Web alert payloads', () => {
  const catalog = getSeedChannelErrorCatalog();
  const resolved = resolveChannelErrorEntry(catalog, 'DISCORD_INTENTS_REQUIRED', {
    locale: 'en-US',
    platform: 'discord',
    vars: { publicOrigin: 'https://app.example.test' },
    rawMessage: 'Close code 4014',
  });

  const feishu = renderFeishuErrorCard(resolved);
  assert.equal(feishu.schema, '2.0');
  assert.equal(feishu.header.template, 'red');
  assert.equal(feishu.body.elements[0]?.tag, 'markdown');

  const discord = renderDiscordErrorEmbed(resolved);
  assert.ok(discord.title.includes('Discord Message Content Intent required'));
  assert.equal(discord.color, 0xef4444);
  assert.equal(discord.footer.text, 'Code: DISCORD_INTENTS_REQUIRED');
  assert.ok(discord.fields.some((field) => field.value.includes('https://discord.com/developers/applications')));

  const slack = renderSlackErrorBlocks(resolved);
  assert.ok(slack.text.includes('DISCORD_INTENTS_REQUIRED') || slack.text.includes('Message Content Intent'));
  assert.equal(slack.blocks[0]?.type, 'header');
  assert.equal(slack.blocks[1]?.type, 'section');
  assert.ok(slack.blocks.some((block) => block.type === 'actions'));
  assert.ok(slack.blocks.some((block) => block.type === 'context'));

  const web = renderWebError({
    catalog,
    locale: 'zh-CN',
    platform: 'feishu',
    rawMessage: 'app do not have bot',
    vars: { publicOrigin: 'https://app.example.test' },
  });
  assert.equal(web.code, 'FEISHU_BOT_NOT_ENABLED');
  assert.equal(web.tone, 'error');
  assert.equal(web.guideStepHint, 'console:step-2');
  assert.ok(web.bullets.length >= 2);
});

test('loadChannelErrorCatalog fetches Prism publication, caches within 5m TTL, and falls back to seed', async () => {
  let fetchCount = 0;
  let nowMs = 1_000_000;
  const resourceId = '22222222-3333-4444-5555-666666668148';

  const mockFetch: typeof fetch = async (input, init) => {
    fetchCount += 1;
    assert.equal(init?.redirect, 'error');
    assert.ok(String(input).includes(resourceId));
    return Response.json({
      resourceId,
      environment: 'prod',
      channel: 'default',
      publicationId: VALID_PUB_ID,
      content: {
        schemaVersion: 2,
        defaultLocale: 'en-US',
        entries: {
          FEISHU_BOT_NOT_ENABLED: {
            code: 'FEISHU_BOT_NOT_ENABLED',
            severity: 'error',
            locales: {
              'en-US': {
                title: 'Prism Override Feishu Title',
                summary: 'Served live from Prism CMS.',
              },
            },
          },
        },
      },
    });
  };

  const first = await loadChannelErrorCatalog({
    environment: 'prod',
    resourceId,
    fetchImpl: mockFetch,
    now: () => nowMs,
  });
  assert.equal(first.source, 'prism');
  assert.equal(first.publicationId, VALID_PUB_ID);
  assert.equal(first.catalog.entries.FEISHU_BOT_NOT_ENABLED?.locales['en-US']?.title, 'Prism Override Feishu Title');
  // Unoverridden codes remain merged from seed.
  assert.ok(first.catalog.entries.DISCORD_INTENTS_REQUIRED);

  nowMs += 4 * 60_000;
  const second = await loadChannelErrorCatalog({
    environment: 'prod',
    resourceId,
    fetchImpl: mockFetch,
    now: () => nowMs,
  });
  assert.equal(second.source, 'prism');
  assert.equal(fetchCount, 1);

  nowMs += 2 * 60_000;
  await loadChannelErrorCatalog({
    environment: 'prod',
    resourceId,
    fetchImpl: mockFetch,
    now: () => nowMs,
  });
  assert.equal(fetchCount, 2);

  // Wrong publication identity falls back to seed cleanly.
  resetChannelErrorCatalogCacheForTests();
  const mismatch = await loadChannelErrorCatalog({
    environment: 'prod',
    resourceId,
    fetchImpl: async () => Response.json({
      resourceId: 'wrong-id',
      environment: 'prod',
      channel: 'default',
      publicationId: VALID_PUB_ID,
      content: {},
    }),
  });
  assert.equal(mismatch.source, 'seed-fallback');
  assert.ok(mismatch.catalog.entries.FEISHU_BOT_NOT_ENABLED?.locales['en-US']?.title?.includes('Feishu bot capability'));

  // sanitizeCatalogDocument drops unknown codes and unsafe URLs.
  const sanitized = sanitizeCatalogDocument({
    schemaVersion: 1,
    entries: {
      UNKNOWN_CODE: { severity: 'error', locales: { 'en-US': { title: 'Nope' } } },
      TURN_TIMEOUT: {
        severity: 'warning',
        locales: {
          'en-US': {
            title: 'Timeout',
            summary: 'Timed out.',
            actions: [{ id: 'bad', label: 'Bad', kind: 'link', url: 'javascript:void(0)' }],
          },
        },
      },
    },
  });
  assert.ok(sanitized);
  assert.equal(Object.keys(sanitized.entries).length, 1);
  assert.equal(sanitized.entries.TURN_TIMEOUT?.locales['en-US']?.actions?.[0]?.url, undefined);
});

test('error-presenter renders localized 422 BILLING_DAILY_LIMIT_EXCEEDED cards with CTA links and strips raw debug text', () => {
  const rawDebug = 'Workspace daily usage limit exceeded (internal-quota-bucket:ws_secret_123)';
  const billingErr = new CloudError('QUOTA_EXCEEDED', rawDebug, {
    status: 422,
    retryable: false,
    details: {
      billingGate: 'amr_preflight',
      billingCode: 'usage_limit_exceeded',
      errorCode: 'BILLING_DAILY_LIMIT_EXCEEDED',
      httpStatus: 422,
    },
  });

  const localeCases = [
    { isZh: true, expectedTitle: '已达到今日额度上限', expectedReset: 'UTC 00:00' },
    { isZh: false, expectedTitle: 'Daily workspace limit reached', expectedReset: '00:00 UTC' },
  ] as const;

  for (const platform of ['feishu', 'discord', 'slack'] as const) {
    for (const localeCase of localeCases) {
      const outbound = buildChannelErrorOutbound({
        platform,
        chatId: 'chat-1',
        isZh: localeCase.isZh,
        publicOrigin: 'https://cloud.example.test',
        error: billingErr,
      });

      assert.equal(outbound.contextMeta?.errorCode, 'BILLING_DAILY_LIMIT_EXCEEDED');
      assert.equal(outbound.cardTone, 'approval');
      assert.equal(outbound.forceCard, true);
      assert.equal(outbound.footer, 'Code: BILLING_DAILY_LIMIT_EXCEEDED');
      assert.ok(outbound.title?.includes(localeCase.expectedTitle));
      assert.ok(outbound.text.includes(localeCase.expectedReset));
      assert.equal(outbound.text.includes(rawDebug), false);
      assert.equal(outbound.text.includes('ws_secret_123'), false);
      assert.ok(outbound.links?.some((link) => link.url === 'https://cloud.example.test/settings/subscription'));
      assert.ok(outbound.links?.some((link) => link.url === 'https://cloud.example.test/studio'));

      if (platform === 'feishu') {
        const card = buildFeishuCardPayload(outbound);
        assert.equal(card.schema, '2.0');
        assert.ok(JSON.stringify(card).includes('https://cloud.example.test/settings/subscription'));
        assert.equal(JSON.stringify(card).includes(rawDebug), false);
      } else if (platform === 'discord') {
        const payload = buildDiscordMessagePayload(outbound);
        assert.ok(payload.embeds?.[0]);
        assert.ok(JSON.stringify(payload.components).includes('https://cloud.example.test/settings/subscription'));
        assert.equal(JSON.stringify(payload).includes(rawDebug), false);
      } else {
        const blocks = buildSlackBlocks(outbound);
        assert.ok(blocks.some((block) => block.type === 'header'));
        assert.ok(blocks.some((block) => block.type === 'actions'));
        assert.ok(JSON.stringify(blocks).includes('https://cloud.example.test/settings/subscription'));
        assert.equal(JSON.stringify(blocks).includes(rawDebug), false);
      }
    }
  }
});

test('service.testDraft enriches Feishu "app do not have bot" with FEISHU_BOT_NOT_ENABLED while preserving ok/error fields', async () => {
  const enriched = enrichChannelTestFailure('feishu', { ok: false, error: 'app do not have bot' });
  assert.equal(enriched.ok, false);
  assert.equal(enriched.error, 'app do not have bot');
  assert.equal(enriched.errorCode, 'FEISHU_BOT_NOT_ENABLED');

  const coordinator = createLocalChannelCoordinator();
  const mockStore = {} as never;
  const mockRouter = {
    handleInbound: async () => ({ handled: false, replies: [] }),
    handleConcurrencyLimited: async () => {},
    abortChannelTurns: () => 0,
  };
  const service = createChannelService({
    store: mockStore,
    coordinator,
    router: mockRouter,
    publicOrigin: 'https://cloud.example.test',
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes('tenant_access_token')) {
        return Response.json({ code: 0, tenant_access_token: 'tok-test', expire: 7200 });
      }
      if (url.includes('/bot/v3/info')) {
        return Response.json({ code: 100028, msg: 'app do not have bot' }, { status: 400 });
      }
      return Response.json({ code: 0 });
    },
  });

  const result = await service.testDraft(
    { workspaceId: 'ws-1', ownerId: 'owner-1' },
    {
      platform: 'feishu',
      name: 'My Feishu Bot',
      config: { domain: 'feishu' },
      credentials: { appId: 'cli_test', appSecret: 'sec_test' },
    },
  );
  assert.equal(result.ok, false);
  assert.equal(result.error, 'app do not have bot');
  assert.equal(result.errorCode, 'FEISHU_BOT_NOT_ENABLED');
});

test('router emits 0-token ATTACHMENT_UNSUPPORTED_IN_PHASE1 rich card for Feishu inbound image', async () => {
  let turnCalls = 0;
  let sentPayload: Record<string, unknown> | null = null;
  const channel: DecryptedChannel = {
    id: 'ch-feishu-err-1',
    workspaceId: 'ws-1',
    ownerId: 'owner-1',
    platform: 'feishu',
    name: 'Feishu Bot',
    enabled: true,
    transport: 'feishu_ws',
    config: {
      domain: 'feishu',
      accessPolicy: 'allowlist',
      allowedSenders: ['ou_allowed'],
      collaboratorSenders: [],
      groupRequireMention: true,
      paidGenerationPolicy: 'ask',
      allowWebDeploy: false,
      requireDeployApproval: true,
    },
    credentialsKeyVersion: 1,
    credentialsEncrypted: '',
    webhookSecretHash: null,
    botIdentity: { botId: 'bot_1', botName: 'Odi' },
    status: 'connected',
    lastError: null,
    lastConnectedAt: null,
    lastEventAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    credentials: { appId: 'cli_1', appSecret: 'sec_1' },
  };
  const router = createChannelRouter({
    store: {
      getSession: async () => null,
      upsertSession: async () => ({}) as never,
      recordMessage: async () => ({}) as never,
      updateRuntimeState: async () => {},
    } as never,
    coordinator: createLocalChannelCoordinator(),
    runner: {
      runTurn: async () => {
        turnCalls += 1;
        return { chatId: 'c1', state: 'idle', assistantText: '', artifacts: [], approvals: [] };
      },
      stopTurn: async () => {},
      answerApproval: async () => ({ chatId: 'c1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
      getChat: async () => null,
    },
    personalAgent: {
      handleChannelTurn: async () => {
        turnCalls += 1;
        return { replies: [] } as never;
      },
    } as never,
    publicOrigin: 'https://cloud.example.test',
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.includes('tenant_access_token')) {
        return Response.json({ code: 0, tenant_access_token: 'tok-1', expire: 7200 });
      }
      if (url.includes('/im/v1/messages')) {
        sentPayload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return Response.json({ code: 0, data: { message_id: 'om_reply_1' } });
      }
      return Response.json({ code: 0 });
    },
  });

  const sim = await router.handleInbound(channel, {
    channelId: channel.id,
    platform: 'feishu',
    eventId: 'ev-img-phase1',
    chatId: 'oc_dm_1',
    threadKey: 'oc_dm_1',
    messageId: 'om_in_1',
    senderId: 'ou_allowed',
    chatType: 'dm',
    isMentioned: true,
    text: '该类型消息暂不支持处理。',
    contextMeta: { nonTextAttachment: true, feishuMessageType: 'image' },
  }, { dryRun: false });

  assert.equal(sim.handled, true);
  assert.equal(turnCalls, 0);
  assert.equal(sim.replies[0]?.title, '暂不支持该类型附件');
  assert.ok(sim.replies[0]?.links?.some((link) => link.url === 'https://cloud.example.test/studio'));
  assert.ok(sentPayload);
  assert.equal((sentPayload as { msg_type?: string }).msg_type, 'interactive');
  const cardJson = JSON.parse(String((sentPayload as { content?: string }).content ?? '{}')) as { schema?: string };
  assert.equal(cardJson.schema, '2.0');
});

test('cloud S2S/Pilot/billing 401 errors never misclassify as bot token errors or BILLING_DAILY_LIMIT_EXCEEDED', () => {
  const platforms = ['discord', 'slack', 'feishu'] as const;
  for (const platform of platforms) {
    assert.equal(
      classifyChannelError({ platform, httpStatus: 401, rawMessage: 'Sign in again to use cloud models.' }).code,
      'AMR_SESSION_REQUIRED',
    );
    assert.equal(
      classifyChannelError({ platform, httpStatus: 401, code: 'AMR_SESSION_REQUIRED', rawMessage: 'Unauthorized' }).code,
      'AMR_SESSION_REQUIRED',
    );
    assert.equal(
      classifyChannelError({ platform, httpStatus: 401, rawMessage: 'missing_workspace_context' }).code,
      'CLOUD_MODEL_AUTH_FAILED',
    );
    assert.equal(
      classifyChannelError({ platform, httpStatus: 401, rawMessage: 'invalid_internal_token' }).code,
      'CLOUD_MODEL_AUTH_FAILED',
    );
    assert.equal(
      classifyChannelError({ platform, httpStatus: 401, rawMessage: 'unauthenticated' }).code,
      'BILLING_SERVICE_UNAUTHENTICATED',
    );
    assert.equal(
      classifyChannelError({ platform, httpStatus: 401, code: 'QUOTA_EXCEEDED', rawMessage: 'unauthenticated' }).code,
      'BILLING_SERVICE_UNAUTHENTICATED',
    );
    assert.equal(
      classifyChannelError({ platform, httpStatus: 503, code: 'PILOT_AUTH_UNAVAILABLE' }).code,
      'PILOT_AUTH_UNAVAILABLE',
    );
    assert.equal(
      classifyChannelError({ platform, httpStatus: 403, code: 'tier_model_not_entitled' }).code,
      'MODEL_NOT_ENTITLED',
    );
  }

  // Error presenter receiving legacy QUOTA_EXCEEDED + status 401 presents BILLING_SERVICE_UNAUTHENTICATED
  const outbound = buildChannelErrorOutbound({
    platform: 'discord',
    chatId: 'ch-1',
    isZh: true,
    error: new CloudError('QUOTA_EXCEEDED', 'unauthenticated', { status: 401 }),
  });
  assert.equal(outbound.contextMeta?.errorCode, 'BILLING_SERVICE_UNAUTHENTICATED');
  assert.notEqual(outbound.contextMeta?.errorCode, 'DISCORD_INVALID_TOKEN');
  assert.notEqual(outbound.contextMeta?.errorCode, 'BILLING_DAILY_LIMIT_EXCEEDED');
});

test('seed error catalog avoids /claim slash commands across all codes and locales while classifier stays backward-compatible', () => {
  const catalog = getSeedChannelErrorCatalog();
  for (const [code, entry] of Object.entries(catalog.entries)) {
    const locales = new Set(['zh-CN', 'en-US', ...Object.keys(entry.locales)]);
    for (const locale of locales) {
      const resolved = resolveChannelErrorEntry(catalog, code as Parameters<typeof resolveChannelErrorEntry>[1], {
        locale,
        vars: { publicOrigin: 'https://app.example.test' },
      });
      const combined = [resolved.title, resolved.summary, ...resolved.bullets, resolved.hint ?? ''].join('\n');
      assert.equal(
        combined.includes('/claim'),
        false,
        `Error catalog ${code}/${locale} must not instruct users to send /claim`,
      );
    }
  }

  // Backward compatibility: legacy /claim raw error messages still classify as PAIRING_REQUIRED.
  assert.equal(
    classifyChannelError({ rawMessage: 'First DM requires /claim pairing' }).code,
    'PAIRING_REQUIRED',
  );
  assert.equal(
    classifyChannelError({ rawMessage: 'Send /claim first to link this DM' }).code,
    'PAIRING_REQUIRED',
  );
});

test('Slack token_expired errors classify as Slack token errors instead of TURN_EXECUTION_FAILED (OPEND-9120)', async () => {
  const baseChannel: DecryptedChannel = {
    id: 'ch-slack-exp',
    workspaceId: 'ws-1',
    ownerId: 'owner-1',
    platform: 'slack',
    name: 'Slack Bot',
    enabled: true,
    transport: 'slack_socket_mode',
    config: {
      accessPolicy: 'pairing',
      allowedSenders: [],
      collaboratorSenders: [],
      groupRequireMention: true,
      paidGenerationPolicy: 'auto',
      allowWebDeploy: true,
      requireDeployApproval: false,
    },
    credentialsKeyVersion: 1,
    credentialsEncrypted: '',
    webhookSecretHash: null,
    botIdentity: null,
    status: 'error',
    lastError: null,
    lastConnectedAt: null,
    lastEventAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    credentials: {
      botToken: ['xoxb', 'fixture', 'bot', 'GgrT'].join('-'),
      appToken: ['xapp', '1', 'fixture', 'app', 'YwYg'].join('-'),
    },
  };

  // apps.connections.open token_expired -> SLACK_APP_TOKEN_INVALID
  const appExpired = await slackAdapter.testConnection(baseChannel, async (input) => {
    const url = String(input);
    if (url.endsWith('/auth.test')) {
      return Response.json({ ok: true, user_id: 'U1', user: 'odi_bot', team: 'Powerformer' });
    }
    return Response.json({ ok: false, error: 'token_expired' });
  });
  const appEnriched = enrichChannelTestFailure('slack', appExpired);
  assert.equal(appEnriched.ok, false);
  assert.equal(appEnriched.errorCode, 'SLACK_APP_TOKEN_INVALID');

  // auth.test token_expired -> SLACK_BOT_TOKEN_INVALID
  const botExpired = await slackAdapter.testConnection(baseChannel, async () =>
    Response.json({ ok: false, error: 'token_expired' }),
  );
  const botEnriched = enrichChannelTestFailure('slack', botExpired);
  assert.equal(botEnriched.ok, false);
  assert.equal(botEnriched.errorCode, 'SLACK_BOT_TOKEN_INVALID');

  // Legacy bare token_expired stored on Slack still classifies cleanly instead of TURN_EXECUTION_FAILED.
  assert.equal(
    classifyChannelError({ platform: 'slack', rawMessage: 'token_expired' }).code,
    'SLACK_BOT_TOKEN_INVALID',
  );

  // Transient Slack 429/timeout failures stay RATE_LIMITED / TURN_TIMEOUT rather than misclassifying as invalid tokens.
  const rateLimited = await slackAdapter.testConnection(baseChannel, async (input) => {
    if (String(input).endsWith('/auth.test')) {
      return Response.json({ ok: true, user_id: 'U1', user: 'odi_bot', team: 'Powerformer' });
    }
    return Response.json({ ok: false, error: 'ratelimited' }, { status: 429 });
  });
  assert.equal(enrichChannelTestFailure('slack', rateLimited).errorCode, 'RATE_LIMITED');

  const timedOut = await slackAdapter.testConnection(baseChannel, async (input) => {
    if (String(input).endsWith('/auth.test')) {
      return Response.json({ ok: true, user_id: 'U1', user: 'odi_bot', team: 'Powerformer' });
    }
    return Response.json({ ok: false, error: 'request_timeout' }, { status: 504 });
  });
  assert.equal(enrichChannelTestFailure('slack', timedOut).errorCode, 'TURN_TIMEOUT');
});

test('service.update clears stale DB lastError when updating credentials or toggling enabled (OPEND-9123)', async () => {
  const recordedPatches: Array<Record<string, unknown>> = [];
  const existing: DecryptedChannel = {
    id: 'ch-slack-stale',
    workspaceId: 'ws-1',
    ownerId: 'owner-1',
    platform: 'slack',
    name: 'Slack Bot',
    enabled: true,
    transport: 'slack_socket_mode',
    config: {
      accessPolicy: 'pairing',
      allowedSenders: [],
      collaboratorSenders: [],
      groupRequireMention: true,
      paidGenerationPolicy: 'auto',
      allowWebDeploy: true,
      requireDeployApproval: false,
    },
    credentialsKeyVersion: 1,
    credentialsEncrypted: '',
    webhookSecretHash: null,
    botIdentity: null,
    status: 'error',
    lastError: 'token_expired',
    lastConnectedAt: null,
    lastEventAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    credentials: {
      botToken: ['xoxb', 'old', '1111'].join('-'),
      appToken: ['xapp', 'old', '2222'].join('-'),
    },
  };
  const service = createChannelService({
    store: {
      getByOwner: async () => existing,
      update: async (_owner: unknown, _id: string, patch: Partial<DecryptedChannel>) => {
        recordedPatches.push(patch as unknown as Record<string, unknown>);
        return {
          ...existing,
          ...patch,
          credentials: patch.credentials ?? existing.credentials,
          config: patch.config ?? existing.config,
        };
      },
      listPairings: async () => [],
      expireOwnerClaimCodes: async () => 0,
    } as never,
    coordinator: createLocalChannelCoordinator(),
    router: {
      handleInbound: async () => ({ handled: false, replies: [] }),
      handleConcurrencyLimited: async () => {},
      abortChannelTurns: () => 0,
    },
    publicOrigin: 'https://cloud.example.test',
  });

  const credUpdate = await service.update(
    { workspaceId: 'ws-1', ownerId: 'owner-1' },
    existing.id,
    { credentials: { appToken: ['xapp', 'new', '3333'].join('-') } },
  );
  assert.equal(credUpdate.channel.lastError, null);
  assert.equal(credUpdate.channel.status, 'connecting');
  assert.equal(recordedPatches[0]?.lastError, null);
  assert.equal(recordedPatches[0]?.status, 'connecting');

  const disabledUpdate = await service.update(
    { workspaceId: 'ws-1', ownerId: 'owner-1' },
    existing.id,
    { enabled: false },
  );
  assert.equal(disabledUpdate.channel.lastError, null);
  assert.equal(disabledUpdate.channel.status, 'disconnected');
});

test('maskChannelCredentials preserves safe Slack xoxb-/xapp- prefixes without leaking secret body (OPEND-9122)', () => {
  const masked = maskChannelCredentials({
    botToken: ['xoxb', 'fixture', 'secret', 'GgrT'].join('-'),
    appToken: ['xapp', '1', 'fixture', 'secret', 'YwYg'].join('-'),
    appId: 'cli_a1b2c3d4',
    appSecret: ['fixture', 'secret', '9876'].join('-'),
  });
  assert.equal(masked.hints.botToken, 'xoxb-••••GgrT');
  assert.equal(masked.hints.appToken, 'xapp-••••YwYg');
  assert.equal(masked.hints.appId, 'cli_a1b2c3d4');
  assert.equal(masked.hints.appSecret, '••••9876');

  const shortSlack = maskChannelCredentials({
    botToken: ['xoxb', '123456'].join('-'),
    appToken: ['xapp', 'abc'].join('-'),
  });
  assert.equal(shortSlack.hints.botToken, 'xoxb-••••');
  assert.equal(shortSlack.hints.appToken, 'xapp-••••');
});

test('402 BILLING_INSUFFICIENT_CREDITS Feishu card links directly to /settings/subscription (OPEND-9125)', () => {
  const outbound = buildChannelErrorOutbound({
    platform: 'feishu',
    chatId: 'oc_dm_billing',
    isZh: true,
    publicOrigin: 'https://cloud.example.test',
    httpStatus: 402,
    code: 'BILLING_INSUFFICIENT_CREDITS',
  });
  assert.ok(outbound.links?.some((link) => link.url === 'https://cloud.example.test/settings/subscription'));
  assert.equal(outbound.links?.some((link) => link.url.includes('/settings/billing')), false);
});

test('classifyChannelError recognizes Feishu "app_id is invalid" and missing-credential messages without matching transient errors', () => {
  for (const rawMessage of [
    'app_id is invalid',
    'app_secret is invalid',
    'AppID is invalid (code 10003)',
    'app id or app secret is invalid',
    'Feishu App ID and App Secret are required.',
  ]) {
    assert.equal(
      classifyChannelError({ platform: 'feishu', rawMessage }).code,
      'FEISHU_INVALID_CREDENTIALS',
      `expected FEISHU_INVALID_CREDENTIALS for "${rawMessage}"`,
    );
  }

  for (const rawMessage of [
    '401: Unauthorized',
    'Discord Bot Token is required for Gateway mode.',
  ]) {
    assert.equal(
      classifyChannelError({ platform: 'discord', rawMessage }).code,
      'DISCORD_INVALID_TOKEN',
      `expected DISCORD_INVALID_TOKEN for "${rawMessage}"`,
    );
  }

  assert.equal(
    classifyChannelError({ platform: 'feishu', httpStatus: 503, rawMessage: 'Feishu WS endpoint failed (503)' }).code,
    'TURN_EXECUTION_FAILED',
  );
  assert.equal(
    classifyChannelError({ platform: 'discord', httpStatus: 503, rawMessage: 'Discord gateway lookup failed (503)' }).code,
    'TURN_EXECUTION_FAILED',
  );
  assert.equal(
    classifyChannelError({ platform: 'discord', rawMessage: 'Gateway closed with code 4401 (ray 10401)' }).code,
    'TURN_EXECUTION_FAILED',
  );
});
