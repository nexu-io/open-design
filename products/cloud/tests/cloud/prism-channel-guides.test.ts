import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { Hono } from 'hono';
import { apiUrl } from '../../shared/api-paths.ts';
import {
  CHANNEL_SETUP_GUIDES_RESOURCE_ID,
  loadPrismChannelSetupGuide,
  resetPrismChannelGuidesCacheForTests,
} from '../../shared/prism-channel-guides.ts';
import { prismPublicOrigin } from '../../shared/prism-publication.ts';
import type { AuthEnv } from '../../src/auth/middleware.ts';
import { createChannelRoutes } from '../../src/channels/routes.ts';

const VALID_PUB_ID = '11111111-2222-3333-4444-555555555555';
const TRUSTED_IMG_PROD = `${prismPublicOrigin('prod')}/files/0bdf787f236410f4b0e6fb122f86f1e96632808797b44c9117726a35b11d1d67`;
const TRUSTED_IMG_DEV = `${prismPublicOrigin('dev')}/files/fe36de0febd2c8a78422a72eba56f52b440ed491ae0ea82817c3f6ca10601a69`;

afterEach(() => {
  resetPrismChannelGuidesCacheForTests();
});

function makeLivePublication(overrides: Record<string, unknown> = {}) {
  return {
    resourceId: CHANNEL_SETUP_GUIDES_RESOURCE_ID,
    environment: 'prod',
    channel: 'default',
    publicationId: VALID_PUB_ID,
    defaultLocale: 'en-US',
    content: {
      'en-US': {
        platforms: {
          feishu: {
            title: 'Live Prism Feishu Guide',
            summary: 'Served from live Prism CMS publication.',
            pitfallCallout: 'Enable Bot capability first.',
            modes: [
              {
                id: 'console',
                label: 'Web Console',
                steps: [
                  {
                    stepNumber: 1,
                    title: 'Step with trusted prod image',
                    description: 'Prod CDN screenshot should be retained.',
                    imageUrl: TRUSTED_IMG_PROD,
                    imageAlt: 'Trusted prod screenshot',
                  },
                  {
                    stepNumber: 2,
                    title: 'Step with trusted dev image',
                    description: 'Dev CDN screenshot should be retained.',
                    imageUrl: TRUSTED_IMG_DEV,
                    imageAlt: 'Trusted dev screenshot',
                  },
                  {
                    stepNumber: 3,
                    title: 'Step with untrusted image',
                    description: 'Untrusted screenshot URL must be stripped.',
                    imageUrl: 'https://evil.example.test/files/pwn.png',
                    imageAlt: 'Should be stripped',
                  },
                  {
                    stepNumber: 4,
                    title: 'Step with http downgrade',
                    description: 'Non-HTTPS screenshot URL must be stripped.',
                    imageUrl: 'http://r.open-design.ai/files/downgrade.png',
                  },
                  {
                    stepNumber: 5,
                    title: 'Step with non-files path',
                    description: 'Path outside /files/ must be stripped.',
                    imageUrl: 'https://r.open-design.ai/resources/other.json',
                  },
                ],
              },
              {
                id: 'cli',
                label: 'CLI',
                steps: [
                  {
                    stepNumber: 1,
                    title: 'Run CLI init',
                    description: 'Initialize bot profile.',
                    commands: [{ label: 'Init', command: 'lark-cli config init --new --brand feishu --name odi-bot' }],
                  },
                ],
              },
            ],
          },
        },
      },
    },
    ...overrides,
  };
}

test('loadPrismChannelSetupGuide parses live Prism publication, caches within TTL, and allowlists image URLs', async () => {
  let fetchCount = 0;
  const mockFetch: typeof fetch = async (input, init) => {
    fetchCount += 1;
    assert.equal(init?.redirect, 'error');
    assert.ok(String(input).includes(CHANNEL_SETUP_GUIDES_RESOURCE_ID));
    return Response.json(makeLivePublication());
  };

  const first = await loadPrismChannelSetupGuide({
    platform: 'feishu',
    locale: 'en-US',
    environment: 'prod',
    fetchImpl: mockFetch,
  });

  assert.equal(first.source, 'prism');
  assert.equal(first.publicationId, VALID_PUB_ID);
  assert.equal(first.resourceId, CHANNEL_SETUP_GUIDES_RESOURCE_ID);
  assert.ok(first.guide);
  assert.equal(first.guide.title, 'Live Prism Feishu Guide');

  const steps = first.guide.modes[0].steps;
  assert.equal(steps[0].imageUrl, TRUSTED_IMG_PROD);
  assert.equal(steps[0].imageAlt, 'Trusted prod screenshot');
  assert.equal(steps[1].imageUrl, TRUSTED_IMG_DEV);
  assert.equal(steps[2].imageUrl, undefined);
  assert.equal(steps[2].imageAlt, undefined);
  assert.equal(steps[3].imageUrl, undefined);
  assert.equal(steps[4].imageUrl, undefined);

  // Second call within 5-minute TTL must reuse cache without another fetch.
  const second = await loadPrismChannelSetupGuide({
    platform: 'feishu',
    locale: 'en',
    environment: 'prod',
    fetchImpl: mockFetch,
  });
  assert.equal(second.source, 'prism');
  assert.equal(second.publicationId, VALID_PUB_ID);
  assert.equal(fetchCount, 1);

  // Missing platform inside a valid live publication falls back to bundled seed guide.
  const discord = await loadPrismChannelSetupGuide({
    platform: 'discord',
    locale: 'en-US',
    environment: 'prod',
    fetchImpl: mockFetch,
  });
  assert.equal(discord.source, 'seed-fallback');
  assert.ok(discord.guide);
  assert.equal(discord.guide.modes[0].steps.filter((s) => Boolean(s.imageUrl)).length, 4);
  assert.equal(fetchCount, 1);
});

test('loadPrismChannelSetupGuide fills omitted zh-CN step images from defaultLocale or seed fallback', async () => {
  const partialPub = {
    resourceId: CHANNEL_SETUP_GUIDES_RESOURCE_ID,
    environment: 'prod',
    channel: 'default',
    publicationId: VALID_PUB_ID,
    defaultLocale: 'en-US',
    content: {
      'zh-CN': {
        platforms: {
          discord: {
            title: 'Discord 指南',
            summary: '中文步骤缺图回退测试',
            modes: [
              {
                id: 'console',
                label: 'Web 控制台',
                steps: [
                  { stepNumber: 1, title: '第一步', description: '无图，回退 en-US' },
                  { stepNumber: 2, title: '第二步', description: '无图，回退 seed' },
                ],
              },
            ],
          },
        },
      },
      'en-US': {
        platforms: {
          discord: {
            title: 'Discord Guide',
            summary: 'English fallback guide',
            modes: [
              {
                id: 'console',
                label: 'Web Console',
                steps: [
                  {
                    stepNumber: 1,
                    title: 'Step 1',
                    description: 'Has en-US image',
                    imageUrl: TRUSTED_IMG_PROD,
                    imageAlt: 'English step 1 screenshot',
                  },
                ],
              },
            ],
          },
        },
      },
    },
  };
  const result = await loadPrismChannelSetupGuide({
    platform: 'discord',
    locale: 'zh-CN',
    environment: 'prod',
    fetchImpl: async () => Response.json(partialPub),
  });
  assert.equal(result.source, 'prism');
  assert.ok(result.guide);
  const steps = result.guide.modes[0].steps;
  assert.equal(steps[0].imageUrl, TRUSTED_IMG_PROD);
  assert.equal(steps[0].imageAlt, 'English step 1 screenshot');
  assert.ok(steps[1].imageUrl?.startsWith('https://r.open-design.ai/files/'));
});

test('loadPrismChannelSetupGuide falls back to seed guides on 404 or network errors', async () => {
  const notFoundFetch: typeof fetch = async () => new Response('Not Found', { status: 404 });

  const zhFeishu = await loadPrismChannelSetupGuide({
    platform: 'feishu',
    locale: 'zh-CN',
    environment: 'prod',
    fetchImpl: notFoundFetch,
  });
  assert.equal(zhFeishu.source, 'seed-fallback');
  assert.equal(zhFeishu.locale, 'zh-CN');
  assert.equal(zhFeishu.publicationId, undefined);
  assert.ok(zhFeishu.guide);
  assert.deepEqual(zhFeishu.guide.modes.map((m) => m.id), ['console', 'cli']);
  assert.equal(zhFeishu.guide.modes[0].steps.length, 5);
  assert.equal(zhFeishu.guide.modes[1].steps.length, 4);
  assert.match(zhFeishu.guide.summary, /\{\{consoleUrl\}\}/);
  assert.match(zhFeishu.guide.summary, /企业自建应用/);
  assert.match(zhFeishu.guide.pitfallCallout ?? '', /\{\{consoleUrl\}\}/);
  assert.match(zhFeishu.guide.modes[0].steps[0].description, /\{\{consoleUrl\}\}/);
  assert.match(zhFeishu.guide.modes[0].steps[0].note ?? '', /客服邮箱/);
  assert.match(zhFeishu.guide.modes[0].steps[4].note ?? '', /im\.message\.receive_v1/);
  assert.match(zhFeishu.guide.modes[0].steps[4].note ?? '', /card\.action\.trigger/);
  for (const step of zhFeishu.guide.modes[0].steps) {
    assert.ok(step.imageUrl?.startsWith('https://r.open-design.ai/files/'), `Expected Prism CDN URL on step ${step.stepNumber}`);
  }

  resetPrismChannelGuidesCacheForTests();
  const networkErrorFetch: typeof fetch = async () => {
    throw new TypeError('fetch failed');
  };

  const enFeishu = await loadPrismChannelSetupGuide({
    platform: 'feishu',
    locale: 'en-GB',
    environment: 'prod',
    fetchImpl: networkErrorFetch,
  });
  assert.equal(enFeishu.source, 'seed-fallback');
  assert.equal(enFeishu.locale, 'en-US');
  assert.ok(enFeishu.guide);
  assert.deepEqual(enFeishu.guide.modes.map((m) => m.id), ['console', 'cli']);
  assert.match(enFeishu.guide.summary, /\{\{consoleUrl\}\}/);
  assert.match(enFeishu.guide.modes[0].steps[0].description, /\{\{consoleUrl\}\}/);
  assert.match(enFeishu.guide.modes[0].steps[0].description, /Enterprise Self-Built App/);
  assert.match(enFeishu.guide.modes[0].steps[0].note ?? '', /privacy policy/i);
  assert.match(enFeishu.guide.modes[0].steps[4].note ?? '', /empty event list/i);

  const expectedDiscordImages = [
    'https://r.open-design.ai/files/f9b4e03f353a906a507e2c13eeae77d34557882948e88c97c0a8c536c4398666',
    'https://r.open-design.ai/files/94d9e9ed0032c931627938d77dec1ba263279378a71a11db152e1150602fb7cc',
    'https://r.open-design.ai/files/d97fa39050366f58a4bea415f84171877a55eb90b15dde8c974fa56efc9ce8f7',
    'https://r.open-design.ai/files/8182770ade0f4043796902267f6fa4dd65bb50a03883ec94af1eb67f2148440f',
  ];
  for (const locale of ['zh-CN', 'en-US'] as const) {
    resetPrismChannelGuidesCacheForTests();
    const discordGuide = await loadPrismChannelSetupGuide({
      platform: 'discord',
      locale,
      environment: 'prod',
      fetchImpl: networkErrorFetch,
    });
    assert.equal(discordGuide.source, 'seed-fallback');
    assert.equal(discordGuide.locale, locale);
    assert.ok(discordGuide.guide);
    assert.deepEqual(discordGuide.guide.modes.map((m) => m.id), ['console']);
    assert.deepEqual(
      discordGuide.guide.modes[0].steps.map((s) => s.imageUrl),
      expectedDiscordImages,
    );
    assert.ok(discordGuide.guide.pitfallCallout?.includes('Message Content Intent'));
    assert.ok(discordGuide.guide.pitfallCallout?.includes('4014'));
  }

  const expectedSlackImages = [
    'https://r.open-design.ai/files/13dba9eba751923729aabfaabcb0ac42f62a3bb475fc8d5e5c49ca87ee3ae6e6',
    'https://r.open-design.ai/files/b64c1e82dbd093524ba9903756d3bc3a4ca5eb7f10033d92678de29b050aabb6',
    'https://r.open-design.ai/files/8ddd5c835bef0ff9b300987ab734251e708476c0693dc5d0b4d1eeb90a349fc8',
    'https://r.open-design.ai/files/ac716b66abb1a2d5a65a10b80b5eee0a744c6f5eb689ce2a21596e9ec226eddd',
    'https://r.open-design.ai/files/fabead037aaa291f3df3e03c3ca9938e40a55bdc7dd19c41438681e9681cd9ab',
  ];
  const expectedScopes = [
    'app_mentions:read',
    'chat:write',
    'im:history',
    'im:read',
    'im:write',
    'files:write',
    'reactions:write',
  ];
  for (const locale of ['zh-CN', 'en-US'] as const) {
    resetPrismChannelGuidesCacheForTests();
    const slackGuide = await loadPrismChannelSetupGuide({
      platform: 'slack',
      locale,
      environment: 'prod',
      fetchImpl: notFoundFetch,
    });
    assert.equal(slackGuide.source, 'seed-fallback');
    assert.equal(slackGuide.locale, locale);
    assert.ok(slackGuide.guide);
    assert.deepEqual(slackGuide.guide.modes.map((m) => m.id), ['console', 'manifest']);
    assert.deepEqual(
      slackGuide.guide.modes[0].steps.map((s) => s.imageUrl),
      expectedSlackImages,
    );
    const manifestCmd = slackGuide.guide.modes[1].steps[0].commands?.[0]?.command;
    assert.ok(manifestCmd, `Expected Slack manifest command for ${locale}`);
    const parsed = JSON.parse(manifestCmd) as {
      features: { app_home: { messages_tab_enabled: boolean; messages_tab_read_only_enabled: boolean } };
      oauth_config: { scopes: { bot: string[] } };
      settings: {
        socket_mode_enabled: boolean;
        interactivity: { is_enabled: boolean };
        event_subscriptions: { bot_events: string[] };
      };
    };
    assert.equal(parsed.settings.socket_mode_enabled, true);
    assert.equal(parsed.settings.interactivity.is_enabled, true);
    assert.deepEqual(parsed.settings.event_subscriptions.bot_events, ['app_mention', 'message.im']);
    assert.equal(parsed.features.app_home.messages_tab_enabled, true);
    assert.equal(parsed.features.app_home.messages_tab_read_only_enabled, false);
    assert.deepEqual(parsed.oauth_config.scopes.bot, expectedScopes);
  }
});

test('GET /setup-guide works without deps.service and validates platform', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('Not Found', { status: 404 });
  try {
    const app = new Hono<AuthEnv>();
    const channelRoutes = createChannelRoutes({
      service: undefined,
      auth: async (c, next) => {
        c.set('auth', {
          userId: 'user-1',
          workspaceId: 'ws-1',
          role: 'owner',
          scopes: ['projects:read', 'projects:write'],
          authType: 'session',
        } as never);
        await next();
      },
    });
    app.route(apiUrl('channels'), channelRoutes);

    const okRes = await app.request(apiUrl('channels/setup-guide?platform=feishu&locale=zh-CN'));
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('cache-control'), 'private, max-age=300');
    const body = await okRes.json() as { platform: string; locale: string; source: string; guide: { modes: unknown[] } | null };
    assert.equal(body.platform, 'feishu');
    assert.equal(body.locale, 'zh-CN');
    assert.equal(body.source, 'seed-fallback');
    assert.equal(body.guide?.modes.length, 2);

    const slackRes = await app.request(apiUrl('channels/setup-guide?platform=slack&locale=zh-CN'));
    assert.equal(slackRes.status, 200);
    const slackBody = await slackRes.json() as { platform: string; locale: string; source: string; guide: { modes: unknown[] } | null };
    assert.equal(slackBody.platform, 'slack');
    assert.equal(slackBody.locale, 'zh-CN');
    assert.equal(slackBody.source, 'seed-fallback');
    assert.equal(slackBody.guide?.modes.length, 2);

    const discordRes = await app.request(apiUrl('channels/setup-guide?platform=discord&locale=en-US'));
    assert.equal(discordRes.status, 200);
    const discordBody = await discordRes.json() as { platform: string; locale: string; source: string; guide: { modes: Array<{ id: string; steps: Array<{ imageUrl?: string }> }> } | null };
    assert.equal(discordBody.platform, 'discord');
    assert.equal(discordBody.locale, 'en-US');
    assert.equal(discordBody.source, 'seed-fallback');
    assert.equal(discordBody.guide?.modes.length, 1);
    assert.equal(discordBody.guide?.modes[0].id, 'console');
    assert.equal(discordBody.guide?.modes[0].steps.length, 4);

    const badRes = await app.request(apiUrl('channels/setup-guide?platform=wechat&locale=en-US'));
    assert.equal(badRes.status, 400);

    // Other management routes still fail closed with 503 when deps.service is missing.
    const listRes = await app.request(apiUrl('channels'));
    assert.equal(listRes.status, 503);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
