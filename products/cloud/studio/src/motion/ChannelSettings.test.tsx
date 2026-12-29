// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiUrl } from '../../../shared/api-paths';
import type { ChannelPairingRecord, ChannelSummary } from '../../../shared/channels';
import { I18nProvider } from '../i18n/I18n';
import { ChannelSettings } from './ChannelSettings';
import { resetChannelSetupGuideCacheForTests } from './channels/ChannelSetupGuide';
import { configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests } from './trackingV2';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const FEISHU_OPEN_ORIGIN = ['https://open', 'feishu', 'cn'].join('.');
const LARK_OPEN_ORIGIN = ['https://open', 'larksuite', 'com'].join('.');
type RecordedFetchCall = {
  url: string;
  method: string;
  body: unknown;
};
function makeChannel(overrides: Partial<ChannelSummary> = {}): ChannelSummary {
  return {
    id: 'ch_feishu_1',
    workspaceId: 'ws_1',
    ownerId: 'user_1',
    platform: 'feishu',
    name: 'Feishu Workspace Bot',
    enabled: true,
    transport: 'feishu_ws',
    config: {
      domain: 'feishu',
      accessPolicy: 'pairing',
      allowedSenders: [],
      groupRequireMention: true,
      paidGenerationPolicy: 'auto',
      allowWebDeploy: true,
      requireDeployApproval: false,
    },
    credentials: {
      configuredFields: ['appId', 'appSecret'],
      hints: { appId: 'cli_a1***99', appSecret: 'sec_***42' },
    },
    hasWebhookSecret: false,
    webhookUrl: '',
    botIdentity: {
      botId: 'bot_1',
      botName: 'Odi Feishu Bot',
      teamName: 'OpenDesign Cloud',
    },
    status: 'connected',
    lastError: null,
    lastConnectedAt: '2026-04-01T10:00:00.000Z',
    lastEventAt: '2026-04-01T10:05:00.000Z',
    createdAt: '2026-04-01T09:00:00.000Z',
    updatedAt: '2026-04-01T10:05:00.000Z',
    ...overrides,
  };
}
function makePairing(overrides: Partial<ChannelPairingRecord> = {}): ChannelPairingRecord {
  return {
    id: 'pair_1',
    channelId: 'ch_feishu_1',
    kind: 'pairing_request',
    code: 'PAIR-7788',
    externalSenderId: 'ou_sender_1',
    externalSenderName: 'Alice Chen',
    role: 'member',
    status: 'pending',
    expiresAt: '2026-04-02T10:00:00.000Z',
    createdAt: '2026-04-01T10:00:00.000Z',
    updatedAt: '2026-04-01T10:00:00.000Z',
    ...overrides,
  };
}
function setNativeInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  resetChannelSetupGuideCacheForTests();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  resetTrackingV2ForTests();
  vi.restoreAllMocks();
});
async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}
describe('ChannelSettings pure-cloud channel management', () => {
  it('pauses channel status polling when the browser tab is hidden and preserves single-flight and backoff via useVisibilityPolling', async () => {
    vi.useFakeTimers();
    let hiddenValue = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hiddenValue });
    const visibilityListeners = new Set<EventListener>();
    const origAdd = document.addEventListener.bind(document);
    const origRemove = document.removeEventListener.bind(document);
    const addSpy = vi.spyOn(document, 'addEventListener').mockImplementation((type, listener, options) => {
      if (type === 'visibilitychange' && typeof listener === 'function') {
        visibilityListeners.add(listener);
        return;
      }
      origAdd(type, listener as EventListenerOrEventListenerObject, options);
    });
    const removeSpy = vi.spyOn(document, 'removeEventListener').mockImplementation((type, listener, options) => {
      if (type === 'visibilitychange' && typeof listener === 'function') {
        visibilityListeners.delete(listener);
        return;
      }
      origRemove(type, listener as EventListenerOrEventListenerObject, options);
    });
    const setDocumentHidden = (hidden: boolean) => {
      hiddenValue = hidden;
      for (const listener of visibilityListeners) {
        listener(new Event('visibilitychange'));
      }
    };
    try {
      setDocumentHidden(false);
      const existing = makeChannel({ enabled: true });
      let getCount = 0;
      let nextMode: 'ok' | 'hang' | 'error' = 'ok';
      let releaseHangingFetch: (() => void) | null = null;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const method = (init?.method ?? 'GET').toUpperCase();
          if (url.endsWith(apiUrl('channels')) && method === 'GET') {
            getCount += 1;
            if (nextMode === 'hang') {
              await new Promise<void>((resolve) => {
                releaseHangingFetch = resolve;
              });
              return jsonResponse({ channels: [existing] });
            }
            if (nextMode === 'error') {
              return jsonResponse({ error: 'Temporary gateway error' }, 503);
            }
            return jsonResponse({ channels: [existing] });
          }
          return jsonResponse({});
        }),
      );
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <ChannelSettings />
          </I18nProvider>,
        );
      });
      await flushMicrotasks();
      expect(getCount).toBe(1);
      expect(visibilityListeners.size).toBeGreaterThan(0);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      expect(getCount).toBe(2);
      await act(async () => {
        setDocumentHidden(true);
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(getCount).toBe(2);
      nextMode = 'hang';
      await act(async () => {
        setDocumentHidden(false);
        await Promise.resolve();
      });
      expect(getCount).toBe(3);
      await act(async () => {
        setDocumentHidden(false);
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(getCount).toBe(3);
      nextMode = 'error';
      await act(async () => {
        releaseHangingFetch?.();
        await Promise.resolve();
        await Promise.resolve();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      expect(getCount).toBe(4);
      nextMode = 'ok';
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      expect(getCount).toBe(4);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      expect(getCount).toBe(5);
    } finally {
      addSpy.mockRestore();
      removeSpy.mockRestore();
      delete (document as { hidden?: boolean }).hidden;
      vi.useRealTimers();
    }
  });
  it('loads the Prism setup guide, switches to lark-cli commands with copy, and opens/closes the screenshot lightbox', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const screenshotUrl = 'https://r.open-design.ai/files/0bdf787f236410f4b0e6fb122f86f1e96632808797b44c9117726a35b11d1d67';
    const calls: RecordedFetchCall[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        calls.push({ url, method, body: undefined });
        if (url.endsWith(apiUrl('channels')) && method === 'GET') {
          return jsonResponse({ channels: [] });
        }
        if (url.includes(apiUrl('channels/setup-guide')) && method === 'GET') {
          return jsonResponse({
            platform: 'feishu',
            locale: 'en-US',
            resourceId: 'ada78771-216b-4f24-b793-d447137a382c',
            source: 'prism',
            publicationId: '11111111-2222-3333-4444-555555555555',
            guide: {
              title: 'Feishu / Lark Bot Setup Guide',
              summary: 'Connect over WebSocket long connection.',
              pitfallCallout: 'Critical handshake order: enable Bot capability first to avoid app do not have bot.',
              modes: [
                {
                  id: 'console',
                  label: 'Web Console (Visual)',
                  badge: 'Recommended',
                  steps: [
                    {
                      stepNumber: 1,
                      title: 'Create self-built app',
                      description: 'Copy App ID and App Secret.',
                      imageUrl: screenshotUrl,
                      imageAlt: 'Feishu credentials screen',
                    },
                  ],
                },
                {
                  id: 'cli',
                  label: 'lark-cli (CLI)',
                  badge: 'CLI',
                  steps: [
                    {
                      stepNumber: 1,
                      title: 'Init bot profile',
                      description: 'Run lark-cli init.',
                      commands: [
                        {
                          label: 'Init profile',
                          command: 'lark-cli config init --new --brand feishu --name odi-bot',
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          });
        }
        return jsonResponse({});
      }),
    );
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ChannelSettings />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();
    const feishuCard = container.querySelector('.om-channel-catalog-card[data-platform="feishu"]');
    expect(feishuCard).not.toBeNull();
    await act(async () => {
      (feishuCard!.querySelector('button') as HTMLButtonElement).click();
    });
    await flushMicrotasks();
    const manualToggle = container.querySelector<HTMLButtonElement>('.om-channel-disclosure-toggle');
    expect(manualToggle).not.toBeNull();
    await act(async () => {
      manualToggle!.click();
    });
    await flushMicrotasks();
    expect(calls.some((call) => call.url.includes(apiUrl('channels/setup-guide?platform=feishu')))).toBe(true);
    expect(container.textContent).not.toContain('Prism CMS');
    const guideToggle = container.querySelector<HTMLButtonElement>('.om-channel-guide-toggle');
    expect(guideToggle).not.toBeNull();
    expect(guideToggle!.getAttribute('aria-expanded')).toBe('false');
    await act(async () => {
      guideToggle!.click();
    });
    expect(guideToggle!.getAttribute('aria-expanded')).toBe('true');
    expect(container.textContent).toContain('Critical handshake order: enable Bot capability first');
    const thumbImg = container.querySelector<HTMLImageElement>('.om-channel-guide-thumb-img');
    expect(thumbImg).not.toBeNull();
    expect(thumbImg!.getAttribute('src')).toBe(screenshotUrl);
    expect(thumbImg!.getAttribute('loading')).toBe('lazy');
    const thumbBtn = container.querySelector<HTMLButtonElement>('.om-channel-guide-thumb');
    await act(async () => {
      thumbBtn!.click();
    });
    const dialog = container.querySelector('[role="dialog"].om-channel-lightbox');
    expect(dialog).not.toBeNull();
    const closeBtn = dialog!.querySelector<HTMLButtonElement>('button[aria-label="Close preview"]');
    expect(closeBtn).not.toBeNull();
    await act(async () => {
      closeBtn!.click();
    });
    expect(container.querySelector('[role="dialog"].om-channel-lightbox')).toBeNull();
    await act(async () => {
      thumbBtn!.click();
    });
    const reopenedDialog = container.querySelector('[role="dialog"].om-channel-lightbox');
    expect(reopenedDialog).not.toBeNull();
    await act(async () => {
      reopenedDialog!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(container.querySelector('[role="dialog"].om-channel-lightbox')).toBeNull();
    const cliTab = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find((btn) =>
      btn.textContent?.includes('lark-cli (CLI)'),
    );
    expect(cliTab).toBeDefined();
    await act(async () => {
      cliTab!.click();
    });
    expect(cliTab!.getAttribute('aria-selected')).toBe('true');
    expect(container.textContent).toContain('lark-cli config init --new --brand feishu --name odi-bot');
    const copyBtn = container.querySelector<HTMLButtonElement>('.om-channel-guide-copy-btn');
    expect(copyBtn).not.toBeNull();
    await act(async () => {
      copyBtn!.click();
    });
    await flushMicrotasks();
    expect(writeText).toHaveBeenCalledWith('lark-cli config init --new --brand feishu --name odi-bot');
  });
  it('renders rich ChannelErrorAlert for testDraft, save, and testSaved failures and opens the setup guide on click', async () => {
    const existing = makeChannel({
      id: 'ch_discord_1',
      platform: 'discord',
      name: 'Discord QA Bot',
      transport: 'discord_gateway',
      lastError: null,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.endsWith(apiUrl('channels')) && method === 'GET') {
          return jsonResponse({ channels: [existing] });
        }
        if (url.endsWith(apiUrl('channels/test')) && method === 'POST') {
          return jsonResponse({ ok: false, error: 'app do not have bot' });
        }
        if (url.endsWith(apiUrl('channels/ch_discord_1/test')) && method === 'POST') {
          return jsonResponse({ ok: false, error: 'Gateway closed with code 4014: Disallowed intent' });
        }
        if (url.endsWith(apiUrl('channels/ch_discord_1')) && method === 'PATCH') {
          return jsonResponse({ error: 'Daily limit exceeded' }, 422);
        }
        if (url.includes(apiUrl('channels/setup-guide')) && method === 'GET') {
          return jsonResponse({
            platform: 'feishu',
            locale: 'en-US',
            resourceId: 'ada78771-216b-4f24-b793-d447137a382c',
            source: 'seed-fallback',
            guide: {
              title: 'Feishu Guide',
              summary: 'Enable bot capability first.',
              modes: [
                {
                  id: 'console',
                  label: 'Console',
                  steps: [{ stepNumber: 1, title: 'Enable Bot', description: 'Turn on Bot.' }],
                },
              ],
            },
          });
        }
        return jsonResponse({});
      }),
    );
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ChannelSettings />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();
    const savedTestBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-saved-actions button')).find(
      (btn) => btn.textContent?.includes('Test connection'),
    );
    expect(savedTestBtn).toBeDefined();
    await act(async () => {
      savedTestBtn!.click();
    });
    await flushMicrotasks();
    const savedAlert = container.querySelector('.om-channel-saved-card .om-channel-error-alert');
    expect(savedAlert).not.toBeNull();
    expect(savedAlert!.getAttribute('data-error-code')).toBe('DISCORD_INTENTS_REQUIRED');
    expect(savedAlert!.getAttribute('data-compact')).toBe('true');
    const showDetailsBtn = Array.from(savedAlert!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Show details'),
    );
    expect(showDetailsBtn).toBeDefined();
    await act(async () => {
      showDetailsBtn!.click();
    });
    expect(savedAlert!.querySelectorAll('.om-channel-error-alert-bullets li').length).toBeGreaterThan(0);
    const feishuCard = container.querySelector('.om-channel-catalog-card[data-platform="feishu"]');
    await act(async () => {
      (feishuCard!.querySelector('button') as HTMLButtonElement).click();
    });
    await flushMicrotasks();
    const manualToggle = container.querySelector<HTMLButtonElement>('.om-channel-disclosure-toggle');
    expect(manualToggle).not.toBeNull();
    await act(async () => {
      manualToggle!.click();
    });
    await flushMicrotasks();
    const guideToggle = container.querySelector<HTMLButtonElement>('.om-channel-guide-toggle');
    expect(guideToggle).not.toBeNull();
    expect(guideToggle!.getAttribute('aria-expanded')).toBe('false');
    const draftTestBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-editor button')).find(
      (btn) => btn.textContent?.includes('Test connection'),
    );
    await act(async () => {
      draftTestBtn!.click();
    });
    await flushMicrotasks();
    const editorAlert = container.querySelector('.om-channel-editor .om-channel-error-alert');
    expect(editorAlert).not.toBeNull();
    expect(editorAlert!.getAttribute('data-error-code')).toBe('FEISHU_BOT_NOT_ENABLED');
    expect(editorAlert!.textContent).toContain('app do not have bot');
    expect(editorAlert!.querySelectorAll('.om-channel-error-alert-bullets li').length).toBeGreaterThan(0);
    const openGuideBtn = Array.from(editorAlert!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Open setup guide'),
    );
    expect(openGuideBtn).toBeDefined();
    await act(async () => {
      openGuideBtn!.click();
    });
    expect(guideToggle!.getAttribute('aria-expanded')).toBe('true');
    const editBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-saved-actions button')).find(
      (btn) => btn.textContent?.includes('Edit'),
    );
    await act(async () => {
      editBtn!.click();
    });
    await flushMicrotasks();
    const form = container.querySelector<HTMLFormElement>('.om-channel-form');
    await act(async () => {
      form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushMicrotasks();
    const saveAlert = container.querySelector('.om-channel-editor .om-channel-error-alert');
    expect(saveAlert).not.toBeNull();
    expect(saveAlert!.getAttribute('data-error-code')).toBe('BILLING_DAILY_LIMIT_EXCEEDED');
  });
  it('loads setup guides dynamically for Slack (with multiline App Manifest JSON copy) and Discord', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const manifestJson = JSON.stringify({
      settings: { socket_mode_enabled: true, interactivity: { is_enabled: true } },
    }, null, 2);
    const slackImg = 'https://r.open-design.ai/files/13dba9eba751923729aabfaabcb0ac42f62a3bb475fc8d5e5c49ca87ee3ae6e6';
    const requestedPlatforms: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.endsWith(apiUrl('channels')) && method === 'GET') {
          return jsonResponse({ channels: [] });
        }
        if (url.includes(apiUrl('channels/setup-guide')) && method === 'GET') {
          const parsedUrl = new URL(url, 'https://studio.example.test');
          const platform = parsedUrl.searchParams.get('platform') ?? '';
          requestedPlatforms.push(platform);
          if (platform === 'slack') {
            return jsonResponse({
              platform: 'slack',
              locale: 'en-US',
              resourceId: 'ada78771-216b-4f24-b793-d447137a382c',
              source: 'seed-fallback',
              guide: {
                title: 'Slack Bot Setup Guide',
                summary: 'Connect over Socket Mode.',
                modes: [
                  {
                    id: 'console',
                    label: 'Web Console (Visual)',
                    steps: [
                      {
                        stepNumber: 1,
                        title: 'Create app from manifest',
                        description: 'Paste the manifest JSON.',
                        imageUrl: slackImg,
                        imageAlt: 'Slack manifest step',
                      },
                    ],
                  },
                  {
                    id: 'manifest',
                    label: 'App Manifest JSON',
                    steps: [
                      {
                        stepNumber: 1,
                        title: 'Copy Manifest JSON',
                        description: 'One-paste Slack manifest.',
                        commands: [{ label: 'Manifest JSON', command: manifestJson }],
                      },
                    ],
                  },
                ],
              },
            });
          }
          if (platform === 'discord') {
            return jsonResponse({
              platform: 'discord',
              locale: 'en-US',
              resourceId: 'ada78771-216b-4f24-b793-d447137a382c',
              source: 'prism',
              guide: {
                title: 'Discord Bot Setup Guide',
                summary: 'Connect over Gateway.',
                modes: [
                  {
                    id: 'console',
                    label: 'Developer Portal',
                    steps: [
                      {
                        stepNumber: 1,
                        title: 'Enable Message Content Intent',
                        description: 'Toggle Privileged Gateway Intents.',
                      },
                    ],
                  },
                ],
              },
            });
          }
        }
        return jsonResponse({});
      }),
    );
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ChannelSettings />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();
    const slackCard = container.querySelector('.om-channel-catalog-card[data-platform="slack"]');
    expect(slackCard).not.toBeNull();
    await act(async () => {
      (slackCard!.querySelector('button') as HTMLButtonElement).click();
    });
    await flushMicrotasks();
    expect(requestedPlatforms).toContain('slack');
    expect(container.querySelector('.om-channel-guide')?.getAttribute('data-platform')).toBe('slack');
    expect(container.textContent).toContain('Slack Bot Setup Guide');
    const slackGuideToggle = container.querySelector<HTMLButtonElement>('.om-channel-guide-toggle');
    expect(slackGuideToggle?.getAttribute('aria-expanded')).toBe('false');
    await act(async () => {
      slackGuideToggle!.click();
    });
    expect(container.querySelector<HTMLImageElement>('.om-channel-guide-thumb-img')?.getAttribute('src')).toBe(slackImg);
    const manifestTab = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find((btn) =>
      btn.textContent?.includes('App Manifest JSON'),
    );
    expect(manifestTab).toBeDefined();
    await act(async () => {
      manifestTab!.click();
    });
    const codeEl = container.querySelector<HTMLElement>('.om-channel-guide-cmd-code');
    expect(codeEl?.getAttribute('data-multiline')).toBe('true');
    const copyBtn = container.querySelector<HTMLButtonElement>('.om-channel-guide-copy-btn');
    await act(async () => {
      copyBtn!.click();
    });
    await flushMicrotasks();
    expect(writeText).toHaveBeenCalledWith(manifestJson);
    const discordCard = container.querySelector('.om-channel-catalog-card[data-platform="discord"]');
    expect(discordCard).not.toBeNull();
    await act(async () => {
      (discordCard!.querySelector('button') as HTMLButtonElement).click();
    });
    await flushMicrotasks();
    expect(requestedPlatforms).toContain('discord');
    expect(container.querySelector('.om-channel-guide')?.getAttribute('data-platform')).toBe('discord');
    expect(container.textContent).toContain('Discord Bot Setup Guide');
    const discordGuideToggle = container.querySelector<HTMLButtonElement>('.om-channel-guide-toggle');
    expect(discordGuideToggle?.getAttribute('aria-expanded')).toBe('false');
    await act(async () => {
      discordGuideToggle!.click();
    });
    expect(container.textContent).toContain('Enable Message Content Intent');
  });
  it('loads Discord setup guide with all 4 Prism CDN images in both en-US and zh-CN', async () => {
    const expectedDiscordImages = [
      'https://r.open-design.ai/files/f9b4e03f353a906a507e2c13eeae77d34557882948e88c97c0a8c536c4398666',
      'https://r.open-design.ai/files/94d9e9ed0032c931627938d77dec1ba263279378a71a11db152e1150602fb7cc',
      'https://r.open-design.ai/files/d97fa39050366f58a4bea415f84171877a55eb90b15dde8c974fa56efc9ce8f7',
      'https://r.open-design.ai/files/8182770ade0f4043796902267f6fa4dd65bb50a03883ec94af1eb67f2148440f',
    ];
    const seedGuides = (await import('../../../shared/prism-channel-guides-seed.json')).default;
    for (const { uiLocale, guideLocale } of [
      { uiLocale: 'en' as const, guideLocale: 'en-US' as const },
      { uiLocale: 'zh-CN' as const, guideLocale: 'zh-CN' as const },
    ]) {
      resetChannelSetupGuideCacheForTests();
      const requestedLocales: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const method = (init?.method ?? 'GET').toUpperCase();
          if (url.endsWith(apiUrl('channels')) && method === 'GET') {
            return jsonResponse({ channels: [] });
          }
          if (url.includes(apiUrl('channels/setup-guide')) && method === 'GET') {
            const parsedUrl = new URL(url, 'https://studio.example.test');
            requestedLocales.push(parsedUrl.searchParams.get('locale') ?? '');
            return jsonResponse({
              platform: 'discord',
              locale: guideLocale,
              resourceId: 'ada78771-216b-4f24-b793-d447137a382c',
              source: 'seed-fallback',
              guide: seedGuides[guideLocale].discord,
            });
          }
          return jsonResponse({});
        }),
      );
      act(() => root.unmount());
      root = createRoot(container);
      await act(async () => {
        root.render(
          <I18nProvider initialLocale={uiLocale}>
            <ChannelSettings />
          </I18nProvider>,
        );
      });
      await flushMicrotasks();
      const discordCard = container.querySelector('.om-channel-catalog-card[data-platform="discord"]');
      expect(discordCard).not.toBeNull();
      await act(async () => {
        (discordCard!.querySelector('button') as HTMLButtonElement).click();
      });
      await flushMicrotasks();
      expect(requestedLocales).toContain(uiLocale);
      expect(container.querySelector('.om-channel-guide')?.getAttribute('data-platform')).toBe('discord');
      expect(container.textContent).toContain(seedGuides[guideLocale].discord.title);
      const guideToggle = container.querySelector<HTMLButtonElement>('.om-channel-guide-toggle');
      expect(guideToggle?.getAttribute('aria-expanded')).toBe('false');
      await act(async () => {
        guideToggle!.click();
      });
      expect(container.textContent).toContain('Message Content Intent');
      expect(container.textContent).toContain('4014');
      const renderedImgs = Array.from(
        container.querySelectorAll<HTMLImageElement>('.om-channel-guide-thumb-img'),
      ).map((img) => img.getAttribute('src'));
      expect(renderedImgs).toEqual(expectedDiscordImages);
    }
  });
  it('localizes Feishu/Lark console links, pairing statuses, and non-colliding Service region & Approve labels in zh-CN', async () => {
    const channel = makeChannel({ name: 'Feishu / Lark' });
    const pairingsList: ChannelPairingRecord[] = [
      makePairing({ id: 'p-1', code: 'CODE0001', externalSenderId: 'ou_alice', externalSenderName: 'Alice', role: 'collaborator', status: 'pending' }),
      makePairing({ id: 'p-2', code: 'CODE0002', externalSenderId: null, externalSenderName: null, role: 'collaborator', status: 'pending' }),
      makePairing({ id: 'p-3', code: 'CODE0003', status: 'approved' }),
      makePairing({ id: 'p-4', code: 'CODE0004', status: 'rejected' }),
      makePairing({ id: 'p-5', code: 'CODE0005', status: 'used' }),
      makePairing({ id: 'p-6', code: 'CODE0006', status: 'expired' }),
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.endsWith(apiUrl('channels'))) return jsonResponse({ channels: [channel] });
        if (url.includes('/pairings')) return jsonResponse({ pairings: pairingsList });
        return jsonResponse({});
      }),
    );
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <ChannelSettings />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();
    const savedCard = container.querySelector('.om-channel-saved-card');
    expect(savedCard).not.toBeNull();
    expect(savedCard!.textContent).toContain('飞书 / Lark');
    expect(savedCard!.textContent).toContain('App Secret');
    expect(savedCard!.textContent).not.toContain('appSecret');
    const feishuCard = container.querySelector('.om-channel-catalog-card[data-platform="feishu"]');
    await act(async () => {
      (feishuCard!.querySelector('button') as HTMLButtonElement).click();
    });
    await flushMicrotasks();
    const editor = container.querySelector('.om-channel-editor')!;
    expect(editor.querySelector('.om-channel-region-segmented')?.getAttribute('aria-label')).toBe('服务区域');
    expect(editor.textContent).not.toContain('框选');
    const visibilityTrigger = editor.querySelector<HTMLButtonElement>('.om-channel-quick-connect .om-channel-info-trigger');
    expect(visibilityTrigger?.textContent).toContain('仅本人可见');
    await act(async () => {
      visibilityTrigger!.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const visibilityLink = document.querySelector<HTMLAnchorElement>('.om-channel-info-popover .om-channel-info-link');
    expect(visibilityLink?.textContent).toBe('版本管理与发布');
    expect(visibilityLink?.getAttribute('href')).toBe(`${FEISHU_OPEN_ORIGIN}/app`);
    await act(async () => {
      visibilityTrigger!.click();
    });
    const manualToggle = editor.querySelector<HTMLButtonElement>('.om-channel-disclosure-toggle')!;
    await act(async () => {
      manualToggle.click();
    });
    await flushMicrotasks();
    const feishuConsoleLink = editor.querySelector<HTMLAnchorElement>('.om-channel-external-link');
    expect(feishuConsoleLink?.getAttribute('href')).toBe(`${FEISHU_OPEN_ORIGIN}/app`);
    expect(feishuConsoleLink?.textContent).toContain('飞书开放平台');
    const larkRadio = Array.from(editor.querySelectorAll<HTMLButtonElement>('.om-channel-region-segmented button')).find((btn) =>
      btn.textContent?.includes('Lark'),
    );
    expect(larkRadio).toBeDefined();
    await act(async () => {
      larkRadio!.click();
    });
    const larkConsoleLink = editor.querySelector<HTMLAnchorElement>('.om-channel-external-link');
    expect(larkConsoleLink?.getAttribute('href')).toBe(`${LARK_OPEN_ORIGIN}/app`);
    expect(larkConsoleLink?.textContent).toContain('Lark 开放平台');
    const pairingsBtn = Array.from(savedCard!.querySelectorAll<HTMLButtonElement>('.om-channel-saved-actions button')).find(
      (btn) => btn.textContent?.includes('配对与邀请'),
    );
    await act(async () => {
      pairingsBtn!.click();
    });
    await flushMicrotasks();
    expect(savedCard!.textContent).toContain('私聊或在群里 @此机器人');
    expect(savedCard!.querySelector('.om-channel-pairings-drawer .om-channel-info-trigger')?.textContent).toContain('同事搜不到？');
    expect(savedCard!.textContent).toContain('批准');
    expect(savedCard!.textContent).not.toContain('确认执行');
    expect(savedCard!.textContent).toContain('协作者');
    expect(savedCard!.textContent).toContain('待审批');
    expect(savedCard!.textContent).toContain('待使用');
    expect(savedCard!.textContent).toContain('已通过');
    expect(savedCard!.textContent).toContain('已拒绝');
    expect(savedCard!.textContent).toContain('已使用');
    expect(savedCard!.textContent).toContain('已过期');
    const rows = savedCard!.querySelectorAll('.om-channel-pairing-row');
    expect(rows[0]!.textContent).toContain('待审批');
    expect(rows[0]!.textContent).toContain('批准');
    expect(rows[1]!.textContent).toContain('待使用');
    expect(rows[1]!.textContent).toContain('复制');
    expect(rows[1]!.textContent).not.toContain('批准');
  });
  it('completes Feishu 1-click quick connect with inline QR, desktop open link, and automatic polling', async () => {
    vi.useFakeTimers();
    try {
      const savedChannels: ChannelSummary[] = [];
      let pollCount = 0;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const method = (init?.method ?? 'GET').toUpperCase();
          if (url.endsWith(apiUrl('channels')) && method === 'GET') {
            return jsonResponse({ channels: [...savedChannels] });
          }
          if (url.endsWith(apiUrl('channels/feishu/registration/begin')) && method === 'POST') {
            return jsonResponse({
              registrationId: '11111111-2222-4333-8444-555555555555',
              domain: 'feishu',
              verificationUrl: `${FEISHU_OPEN_ORIGIN}/page/launcher?user_code=FAST-9999`,
              userCode: 'FAST-9999',
              intervalSeconds: 2,
              expiresAt: new Date(Date.now() + 600_000).toISOString(),
            }, 201);
          }
          if (url.endsWith(apiUrl('channels/feishu/registration/11111111-2222-4333-8444-555555555555/poll')) && method === 'POST') {
            pollCount += 1;
            if (pollCount === 1) {
              return jsonResponse({ status: 'pending', intervalSeconds: 2 });
            }
            const created = makeChannel({
              id: 'ch_feishu_quick_1',
              name: 'Odi Quick Bot',
              config: {
                domain: 'feishu',
                accessPolicy: 'pairing',
                allowedSenders: ['ou_quick_owner'],
                groupRequireMention: true,
                paidGenerationPolicy: 'auto',
                allowWebDeploy: true,
                requireDeployApproval: false,
              },
            });
            savedChannels.push(created);
            return jsonResponse({
              status: 'completed',
              channel: created,
              autoBoundOwner: true,
            });
          }
          return jsonResponse({});
        }),
      );
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <ChannelSettings />
          </I18nProvider>,
        );
      });
      await flushMicrotasks();
      const feishuCard = container.querySelector('.om-channel-catalog-card[data-platform="feishu"]')!;
      await act(async () => {
        (feishuCard.querySelector('button') as HTMLButtonElement).click();
      });
      const startBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-quick-connect button')).find(
        (b) => b.textContent?.includes('Connect with Feishu'),
      );
      expect(startBtn).toBeDefined();
      await act(async () => {
        startBtn!.click();
      });
      await flushMicrotasks();
      const qrImg = container.querySelector<HTMLImageElement>('.om-channel-qr-img');
      expect(qrImg).not.toBeNull();
      expect(qrImg!.getAttribute('src')).toMatch(/^data:image\//);
      const openLink = container.querySelector<HTMLAnchorElement>('.om-channel-quick-qr-buttons a');
      expect(openLink?.getAttribute('href')).toBe(`${FEISHU_OPEN_ORIGIN}/page/launcher?user_code=FAST-9999`);
      expect(container.textContent).toContain('FAST-9999');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      await flushMicrotasks();
      expect(pollCount).toBe(1);
      expect(container.querySelector('.om-channel-editor')).not.toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      await flushMicrotasks();
      expect(pollCount).toBe(2);
      expect(container.querySelector('.om-channel-editor')).toBeNull();
      expect(container.textContent).toContain('Odi Quick Bot');
    } finally {
      vi.useRealTimers();
    }
  });
  it('renders Discord 1-click invite URL, Slack 1-click prefilled manifest URL, and saved card owner claim code with 1-click copy', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const discordSaved = makeChannel({
      id: 'ch_discord_saved',
      platform: 'discord',
      name: 'Discord Creator Bot',
      transport: 'discord_gateway',
      botIdentity: { botId: '123456789012345678', botName: 'OdiDiscord' },
      ownerClaimCode: { code: 'OWNER888', expiresAt: '2026-12-24T12:00:00.000Z' },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.endsWith(apiUrl('channels')) && method === 'GET') {
          return jsonResponse({ channels: [discordSaved] });
        }
        if (url.endsWith(apiUrl('channels/test')) && method === 'POST') {
          return jsonResponse({
            ok: true,
            message: 'Connected as @OdiNew',
            botIdentity: { botId: '987654321098765432', botName: 'OdiNew' },
          });
        }
        return jsonResponse({});
      }),
    );
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ChannelSettings />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();
    const savedCard = container.querySelector('.om-channel-saved-card')!;
    expect(savedCard.textContent).toContain('OWNER888');
    const copyClaimBtn = savedCard.querySelector<HTMLButtonElement>('.om-channel-owner-claim button')!;
    await act(async () => {
      copyClaimBtn.click();
    });
    expect(writeText).toHaveBeenCalledWith('OWNER888');
    const savedInviteLink = savedCard.querySelector<HTMLAnchorElement>('.om-channel-saved-actions a');
    expect(savedInviteLink?.getAttribute('href')).toBe(
      'https://discord.com/oauth2/authorize?client_id=123456789012345678&scope=bot&permissions=117824',
    );
    const discordCatalog = container.querySelector('.om-channel-catalog-card[data-platform="discord"]')!;
    await act(async () => {
      (discordCatalog.querySelector('button') as HTMLButtonElement).click();
    });
    const tokenInput = container.querySelector<HTMLInputElement>('#om-ch-discord-botToken')!;
    await act(async () => {
      setNativeInputValue(tokenInput, 'discord_tok_abc');
    });
    const testBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-editor button')).find((b) =>
      b.textContent?.includes('Test connection'),
    )!;
    await act(async () => {
      testBtn.click();
    });
    await flushMicrotasks();
      const editorInviteLinks = Array.from(container.querySelectorAll<HTMLAnchorElement>('.om-channel-editor a')).filter((a) =>
      a.getAttribute('href') === 'https://discord.com/oauth2/authorize?client_id=987654321098765432&scope=bot&permissions=117824',
    );
    expect(editorInviteLinks).toHaveLength(1);
    expect(editorInviteLinks[0]!.classList.contains('om-channels-primary-btn')).toBe(false);
    const slackCatalog = container.querySelector('.om-channel-catalog-card[data-platform="slack"]')!;
    await act(async () => {
      (slackCatalog.querySelector('button') as HTMLButtonElement).click();
    });
    const slackManifestLink = Array.from(container.querySelectorAll<HTMLAnchorElement>('.om-channel-editor a')).find((a) =>
      a.getAttribute('href')?.startsWith('https://api.slack.com/apps?new_app=1&manifest_json='),
    );
    expect(slackManifestLink).toBeDefined();
    const manifestParam = new URL(slackManifestLink!.getAttribute('href')!).searchParams.get('manifest_json');
    expect(JSON.parse(manifestParam!).settings.socket_mode_enabled).toBe(true);
  });
  it('refetches channels automatically after account change following a cold-start 401 (OPEND-8730)', async () => {
    const { dispatchPrivateAccountChanged } = await import('./swrCache');
    let authenticated = false;
    let channelGets = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.endsWith(apiUrl('channels')) && method === 'GET') {
          channelGets += 1;
          if (!authenticated) {
            return jsonResponse({ code: 'UNAUTHORIZED', errorCode: 'auth_required', error: 'Authentication required' }, 401);
          }
          return jsonResponse({ channels: [makeChannel({ name: 'Recovered Bot' })] });
        }
        return jsonResponse({});
      }),
    );
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <ChannelSettings />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();
    expect(channelGets).toBe(1);
    expect(container.textContent).toContain('请先登录 OpenDesign 后查看和管理已连接渠道。');
    expect(container.textContent).toContain('使用 OpenDesign 登录');
    expect(container.textContent).not.toContain('Authentication required');
    authenticated = true;
    await act(async () => {
      dispatchPrivateAccountChanged(false);
    });
    await flushMicrotasks();
    expect(channelGets).toBe(2);
    expect(container.textContent).toContain('Recovered Bot');
    expect(container.textContent).not.toContain('请先登录 OpenDesign 后查看和管理已连接渠道。');
  });
  it('hides broken guide screenshot thumbnails cleanly on image load error (OPEND-8733)', async () => {
    const brokenUrl = 'https://r.open-design.ai/files/broken-guide-shot';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.endsWith(apiUrl('channels')) && method === 'GET') {
          return jsonResponse({ channels: [] });
        }
        if (url.includes(apiUrl('channels/setup-guide')) && method === 'GET') {
          return jsonResponse({
            platform: 'slack',
            locale: 'zh-CN',
            resourceId: 'ada78771-216b-4f24-b793-d447137a382c',
            source: 'seed-fallback',
            guide: {
              title: 'Slack 接入指南',
              summary: 'Test broken image fallback',
              modes: [
                {
                  id: 'console',
                  label: 'Web',
                  steps: [
                    { stepNumber: 1, title: 'Step 1', description: 'Check fallback', imageUrl: brokenUrl, imageAlt: 'Broken shot' },
                  ],
                },
              ],
            },
          });
        }
        return jsonResponse({});
      }),
    );
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <ChannelSettings />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();
    const slackCard = container.querySelector('.om-channel-catalog-card[data-platform="slack"]');
    expect(slackCard).not.toBeNull();
    await act(async () => {
      (slackCard!.querySelector('button') as HTMLButtonElement).click();
    });
    await flushMicrotasks();
    const guideToggle = container.querySelector<HTMLButtonElement>('.om-channel-guide-toggle');
    expect(guideToggle).not.toBeNull();
    await act(async () => {
      guideToggle!.click();
    });
    const img = container.querySelector<HTMLImageElement>('.om-channel-guide-thumb-img');
    expect(img).not.toBeNull();
    await act(async () => {
      img!.dispatchEvent(new Event('error'));
    });
    expect(container.querySelector('.om-channel-guide-thumb')).toBeNull();
  });
  it('localizes Feishu editor Service region, saved default name, credential field labels, and pairing roles in zh-CN', async () => {
    const channel = makeChannel({ name: 'Feishu / Lark' });
    const pairing = makePairing({ externalSenderName: null, externalSenderId: null, role: 'collaborator' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.endsWith(apiUrl('channels'))) return jsonResponse({ channels: [channel] });
        if (url.includes('/pairings')) return jsonResponse({ pairings: [pairing] });
        return jsonResponse({});
      }),
    );
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <ChannelSettings />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();
    const savedCard = container.querySelector('.om-channel-saved-card');
    expect(savedCard).not.toBeNull();
    expect(savedCard!.textContent).toContain('飞书 / Lark');
    expect(savedCard!.textContent).toContain('App Secret');
    expect(savedCard!.textContent).not.toContain('appSecret');
    const feishuCard = container.querySelector('.om-channel-catalog-card[data-platform="feishu"]');
    await act(async () => {
      (feishuCard!.querySelector('button') as HTMLButtonElement).click();
    });
    await flushMicrotasks();
    const editor = container.querySelector('.om-channel-editor');
    expect(editor).not.toBeNull();
    expect(editor!.textContent).toContain('飞书（中国版）');
    expect(editor!.textContent).not.toContain('框选');
    expect(editor!.textContent).toContain('一键连接飞书');
    const pairingsBtn = Array.from(savedCard!.querySelectorAll<HTMLButtonElement>('.om-channel-saved-actions button'))[1];
    await act(async () => {
      pairingsBtn!.click();
    });
    await flushMicrotasks();
    expect(savedCard!.textContent).toContain('协作者');
    expect(savedCard!.textContent).toContain('待使用');
  });
  it('keeps active Feishu QR code scannable across transient 502 poll blips and completes on retry', async () => {
    vi.useFakeTimers();
    try {
      let pollCalls = 0;
      const savedChannels: ChannelSummary[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const method = (init?.method ?? 'GET').toUpperCase();
          if (url.endsWith(apiUrl('channels')) && method === 'GET') {
            return jsonResponse({ channels: [...savedChannels] });
          }
          if (url.endsWith(apiUrl('channels/feishu/registration/begin')) && method === 'POST') {
            return jsonResponse({
              registrationId: '22222222-3333-4444-8555-666666666666',
              domain: 'feishu',
              verificationUrl: `${FEISHU_OPEN_ORIGIN}/page/launcher?user_code=RETRY-42`,
              userCode: 'RETRY-42',
              intervalSeconds: 2,
              expiresAt: new Date(Date.now() + 600_000).toISOString(),
            }, 201);
          }
          if (url.endsWith(apiUrl('channels/feishu/registration/22222222-3333-4444-8555-666666666666/poll')) && method === 'POST') {
            pollCalls += 1;
            if (pollCalls === 1) {
              return jsonResponse({ error: 'Upstream timeout' }, 502);
            }
            const created = makeChannel({ id: 'ch_feishu_retry_ok', name: 'Recovered Feishu Bot' });
            savedChannels.push(created);
            return jsonResponse({ status: 'completed', channel: created, autoBoundOwner: true });
          }
          return jsonResponse({});
        }),
      );
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <ChannelSettings />
          </I18nProvider>,
        );
      });
      await flushMicrotasks();
      const feishuCard = container.querySelector('.om-channel-catalog-card[data-platform="feishu"]')!;
      await act(async () => {
        (feishuCard.querySelector('button') as HTMLButtonElement).click();
      });
      const startBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-quick-connect button')).find(
        (b) => b.textContent?.includes('Connect with Feishu'),
      )!;
      await act(async () => {
        startBtn.click();
      });
      await flushMicrotasks();
      expect(container.querySelector('.om-channel-qr-img')).not.toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      await flushMicrotasks();
      expect(pollCalls).toBe(1);
      expect(container.querySelector('.om-channel-qr-img')).not.toBeNull();
      expect(container.querySelector('.om-channel-quick-connect')?.getAttribute('data-phase')).toBe('pending');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6_000);
      });
      await flushMicrotasks();
      expect(pollCalls).toBe(2);
      expect(container.textContent).toContain('Recovered Feishu Bot');
    } finally {
      vi.useRealTimers();
    }
  });
  it('syncs Lark region selection from FeishuQuickConnectCard into manual fallback console link, CLI guide command, testDraft, and create payloads', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const calls: RecordedFetchCall[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
        calls.push({ url, method, body });
        if (url.endsWith(apiUrl('channels')) && method === 'GET') {
          return jsonResponse({ channels: [] });
        }
        if (url.includes(apiUrl('channels/setup-guide')) && method === 'GET') {
          return jsonResponse({
            platform: 'feishu',
            locale: 'zh-CN',
            resourceId: 'ada78771-216b-4f24-b793-d447137a382c',
            source: 'seed-fallback',
            guide: {
              title: '飞书 / Lark 机器人接入指南',
              summary: '通过云端 WebSocket 长连接接入。',
              modes: [
                {
                  id: 'console',
                  label: 'Web 控制台（图文）',
                  steps: [{ stepNumber: 1, title: '创建应用', description: '复制凭证。' }],
                },
                {
                  id: 'cli',
                  label: 'lark-cli 命令行',
                  badge: 'CLI',
                  steps: [
                    {
                      stepNumber: 1,
                      title: '初始化 odi-bot 应用配置',
                      description: '创建应用 profile。',
                      commands: [
                        {
                          label: '初始化飞书应用 profile',
                          command: 'lark-cli config init --new --brand feishu --name odi-bot',
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          });
        }
        if (url.endsWith(apiUrl('channels/test')) && method === 'POST') {
          return jsonResponse({ ok: true, message: 'Verified Lark', botIdentity: { botName: 'Odi Lark' } });
        }
        if (url.endsWith(apiUrl('channels')) && method === 'POST') {
          return jsonResponse({ channel: makeChannel({ id: 'ch_lark_1', name: 'Lark Manual Bot' }) }, 201);
        }
        return jsonResponse({});
      }),
    );
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <ChannelSettings />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();
    const feishuCard = container.querySelector('.om-channel-catalog-card[data-platform="feishu"]')!;
    await act(async () => {
      (feishuCard.querySelector('button') as HTMLButtonElement).click();
    });
    const editor = container.querySelector('.om-channel-editor')!;
    const larkRadio = Array.from(editor.querySelectorAll<HTMLButtonElement>('.om-channel-region-segmented button')).find((btn) =>
      btn.textContent?.includes('Lark'),
    );
    expect(larkRadio).toBeDefined();
    await act(async () => {
      larkRadio!.click();
    });
    const manualToggle = editor.querySelector<HTMLButtonElement>('.om-channel-disclosure-toggle')!;
    await act(async () => {
      manualToggle.click();
    });
    await flushMicrotasks();
    const consoleLink = editor.querySelector<HTMLAnchorElement>('.om-channel-external-link');
    expect(consoleLink?.getAttribute('href')).toBe(`${LARK_OPEN_ORIGIN}/app`);
    expect(consoleLink?.textContent).toContain('Lark 开放平台');
    const guideToggle = editor.querySelector<HTMLButtonElement>('.om-channel-guide-toggle')!;
    await act(async () => {
      guideToggle.click();
    });
    const cliTab = Array.from(editor.querySelectorAll<HTMLButtonElement>('.om-channel-guide-tab')).find((btn) =>
      btn.textContent?.includes('lark-cli'),
    )!;
    await act(async () => {
      cliTab.click();
    });
    expect(editor.querySelector('.om-channel-guide-cmd-label')?.textContent).toBe('Initialize Lark app profile');
    expect(editor.querySelector('.om-channel-guide-cmd-code')?.textContent).toBe(
      'lark-cli config init --new --brand lark --name odi-bot',
    );
    const copyCmdBtn = editor.querySelector<HTMLButtonElement>('.om-channel-guide-copy-btn')!;
    await act(async () => {
      copyCmdBtn.click();
    });
    expect(writeText).toHaveBeenCalledWith('lark-cli config init --new --brand lark --name odi-bot');
    await act(async () => {
      setNativeInputValue(editor.querySelector<HTMLInputElement>('#om-ch-feishu-appId')!, 'cli_lark_123456');
      setNativeInputValue(editor.querySelector<HTMLInputElement>('#om-ch-feishu-appSecret')!, 'sec_lark_123456');
    });
    const testBtn = Array.from(editor.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('测试连接'),
    )!;
    await act(async () => {
      testBtn.click();
    });
    await flushMicrotasks();
    expect(editor.querySelector('.om-channel-feedback[data-tone="success"]')).not.toBeNull();
    const feishuRadio = Array.from(editor.querySelectorAll<HTMLButtonElement>('.om-channel-region-segmented button')).find((btn) =>
      btn.textContent?.includes('飞书'),
    )!;
    await act(async () => {
      feishuRadio.click();
    });
    await flushMicrotasks();
    expect(editor.querySelector('.om-channel-feedback[data-tone="success"]')).not.toBeNull();
    expect(editor.querySelector<HTMLAnchorElement>('.om-channel-external-link')?.getAttribute('href')).toBe(
      `${FEISHU_OPEN_ORIGIN}/app`,
    );
    expect(editor.querySelector('.om-channel-guide-cmd-code')?.textContent).toBe(
      'lark-cli config init --new --brand feishu --name odi-bot',
    );
    await act(async () => {
      larkRadio!.click();
    });
    const form = editor.querySelector<HTMLFormElement>('.om-channel-form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushMicrotasks();
    const testCall = calls.find((c) => c.method === 'POST' && c.url.endsWith(apiUrl('channels/test')));
    const createCall = calls.find((c) => c.method === 'POST' && c.url.endsWith(apiUrl('channels')));
    expect((testCall?.body as { config?: { domain?: string } })?.config?.domain).toBe('lark');
    expect((createCall?.body as { config?: { domain?: string } })?.config?.domain).toBe('lark');
  });
  it('displays Lark-localized toast when 1-click quick connect completes on international domain', async () => {
    vi.useFakeTimers();
    try {
      const savedChannels: ChannelSummary[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const method = (init?.method ?? 'GET').toUpperCase();
          if (url.endsWith(apiUrl('channels')) && method === 'GET') {
            return jsonResponse({ channels: [...savedChannels] });
          }
          if (url.endsWith(apiUrl('channels/feishu/registration/begin')) && method === 'POST') {
            return jsonResponse({
              registrationId: '33333333-4444-4555-8666-777777777777',
              domain: 'lark',
              verificationUrl: `${LARK_OPEN_ORIGIN}/page/launcher?user_code=LARK-99`,
              userCode: 'LARK-99',
              intervalSeconds: 2,
              expiresAt: new Date(Date.now() + 600_000).toISOString(),
            }, 201);
          }
          if (url.endsWith(apiUrl('channels/feishu/registration/33333333-4444-4555-8666-777777777777/poll')) && method === 'POST') {
            const created = makeChannel({
              id: 'ch_lark_quick_1',
              name: 'Lark Bot',
              config: {
                domain: 'lark',
                accessPolicy: 'pairing',
                allowedSenders: ['ou_lark_owner'],
                groupRequireMention: true,
                paidGenerationPolicy: 'auto',
                allowWebDeploy: true,
                requireDeployApproval: false,
              },
            });
            savedChannels.push(created);
            return jsonResponse({ status: 'completed', channel: created, autoBoundOwner: true });
          }
          return jsonResponse({});
        }),
      );
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="zh-CN">
            <ChannelSettings />
          </I18nProvider>,
        );
      });
      await flushMicrotasks();
      const feishuCard = container.querySelector('.om-channel-catalog-card[data-platform="feishu"]')!;
      await act(async () => {
        (feishuCard.querySelector('button') as HTMLButtonElement).click();
      });
      const larkRadio = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-region-segmented button')).find((btn) =>
        btn.textContent?.includes('Lark'),
      )!;
      await act(async () => {
        larkRadio.click();
      });
      const startBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-quick-connect button')).find(
        (b) => b.textContent?.includes('一键连接 Lark'),
      )!;
      await act(async () => {
        startBtn.click();
      });
      await flushMicrotasks();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      await flushMicrotasks();
      expect(document.body.textContent).toContain('Lark 已连接，已自动绑定你的账号');
      expect(document.body.textContent).not.toContain('飞书已连接，已自动绑定你的账号');
    } finally {
      vi.useRealTimers();
    }
  });
  it('expands {{consoleUrl}} and adapts live CMS console links as clickable external links for Feishu and Lark', async () => {
    const seedGuides = (await import('../../../shared/prism-channel-guides-seed.json')).default;
    const seedGuide = seedGuides['zh-CN'].feishu;
    const liveCmsConsoleUrl = `${FEISHU_OPEN_ORIGIN}/app`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.endsWith(apiUrl('channels')) && method === 'GET') {
          return jsonResponse({ channels: [] });
        }
        if (url.includes(apiUrl('channels/setup-guide')) && method === 'GET') {
          return jsonResponse({
            platform: 'feishu',
            locale: 'zh-CN',
            resourceId: 'ada78771-216b-4f24-b793-d447137a382c',
            source: 'seed-fallback',
            guide: {
              ...seedGuide,
              summary: `${seedGuide.summary} 实时 CMS 控制台：${liveCmsConsoleUrl}`,
            },
          });
        }
        return jsonResponse({});
      }),
    );
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <ChannelSettings />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();
    const feishuCard = container.querySelector('.om-channel-catalog-card[data-platform="feishu"]');
    expect(feishuCard).not.toBeNull();
    await act(async () => {
      (feishuCard!.querySelector('button') as HTMLButtonElement).click();
    });
    const manualToggle = container.querySelector<HTMLButtonElement>('.om-channel-disclosure-toggle');
    expect(manualToggle).not.toBeNull();
    await act(async () => {
      manualToggle!.click();
    });
    await flushMicrotasks();
    const guideToggle = container.querySelector<HTMLButtonElement>('.om-channel-guide-toggle');
    expect(guideToggle).not.toBeNull();
    await act(async () => {
      guideToggle!.click();
    });
    await flushMicrotasks();
    const summaryLinks = () =>
      Array.from(container.querySelectorAll<HTMLAnchorElement>('.om-channel-guide-summary a.om-channel-external-link'));
    expect(summaryLinks().map((link) => link.getAttribute('href'))).toEqual([
      `${FEISHU_OPEN_ORIGIN}/app`,
      `${FEISHU_OPEN_ORIGIN}/app`,
    ]);
    for (const link of summaryLinks()) {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    }
    expect(container.querySelector('.om-channel-guide-summary')?.textContent).not.toContain('{{consoleUrl}}');
    const editor = container.querySelector('.om-channel-editor')!;
    const larkRadio = Array.from(editor.querySelectorAll<HTMLButtonElement>('.om-channel-region-segmented button')).find((btn) =>
      btn.textContent?.includes('Lark'),
    );
    expect(larkRadio).toBeDefined();
    await act(async () => {
      larkRadio!.click();
    });
    await flushMicrotasks();
    expect(summaryLinks().map((link) => link.getAttribute('href'))).toEqual([
      `${LARK_OPEN_ORIGIN}/app`,
      `${LARK_OPEN_ORIGIN}/app`,
    ]);
    for (const link of summaryLinks()) {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    }
    expect(container.querySelector('.om-channel-guide-callout a.om-channel-external-link')?.getAttribute('href')).toBe(
      `${LARK_OPEN_ORIGIN}/app`,
    );
  });

  it('tracks v2 setup and management funnel events for channels', async () => {
    const trackedEvents: Array<Record<string, unknown>> = [];
    const savedFeishu = makeChannel({ id: 'ch_feishu_1', platform: 'feishu' });
    const pendingPairing = makePairing({ id: 'pair_1', channelId: 'ch_feishu_1', status: 'pending' });
    configureTrackingV2({
      protocol: 'v2',
      enabled: true,
      env: 'test',
      appVersion: '1.0.0',
      appCommit: 'abcdef1',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.endsWith(apiUrl('tracking')) && method === 'POST') {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as { events?: Array<Record<string, unknown>> };
          trackedEvents.push(...(parsed.events ?? []));
          return jsonResponse({ ok: true });
        }
        if (url.endsWith(apiUrl('channels')) && method === 'GET') {
          return jsonResponse({ channels: [savedFeishu] });
        }
        if (url.endsWith(apiUrl('channels/test')) && method === 'POST') {
          return jsonResponse({ ok: true, botIdentity: { botName: 'Discord Bot' } });
        }
        if (url.endsWith(apiUrl('channels')) && method === 'POST') {
          return jsonResponse({ channel: makeChannel({ id: 'ch_discord_1', platform: 'discord', name: 'Discord' }) }, 201);
        }
        if (url.endsWith(apiUrl('channels/ch_feishu_1/test')) && method === 'POST') {
          return jsonResponse({ ok: true });
        }
        if (url.endsWith(apiUrl('channels/ch_feishu_1/pairings')) && method === 'GET') {
          return jsonResponse({ pairings: [pendingPairing] });
        }
        if (url.endsWith(apiUrl('channels/ch_feishu_1/pairings/pair_1/decide')) && method === 'POST') {
          return jsonResponse({ ...pendingPairing, status: 'approved' });
        }
        if (url.endsWith(apiUrl('channels/ch_feishu_1')) && method === 'DELETE') {
          return jsonResponse({ ok: true });
        }
        return jsonResponse({});
      }),
    );

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ChannelSettings />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();

    // 1. Connect Discord -> Test draft -> Save & connect
    const discordTile = container.querySelector<HTMLButtonElement>('.om-channel-catalog-card[data-platform="discord"] button')!;
    await act(async () => { discordTile.click(); });
    await flushMicrotasks();

    const tokenInput = container.querySelector<HTMLInputElement>('input[name="botToken"]')!;
    await act(async () => { setNativeInputValue(tokenInput, 'discord-token-123456'); });

    const draftTestBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-editor button')).find(
      (b) => b.textContent?.includes('Test connection'),
    )!;
    await act(async () => { draftTestBtn.click(); });
    await flushMicrotasks();

    const saveBtn = container.querySelector<HTMLButtonElement>('.om-channel-editor button[type="submit"]')!;
    await act(async () => { saveBtn.click(); });
    await flushMicrotasks();

    // 2. Saved Feishu card -> Test -> Approve pairing -> Confirm remove
    const savedCard = container.querySelector('.om-channel-saved-card[data-platform="feishu"]')!;
    const savedTestBtn = Array.from(savedCard.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes('Test connection'),
    )!;
    await act(async () => { savedTestBtn.click(); });
    await flushMicrotasks();

    const pairingsBtn = Array.from(savedCard.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes('Pairings & invites'),
    )!;
    await act(async () => { pairingsBtn.click(); });
    await flushMicrotasks();

    const approveBtn = Array.from(savedCard.querySelectorAll<HTMLButtonElement>('.om-channel-pairing-actions button')).find(
      (b) => b.textContent?.trim() === 'Approve',
    )!;
    await act(async () => { approveBtn.click(); });
    await flushMicrotasks();

    const removeBtn = Array.from(savedCard.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.trim() === 'Remove',
    )!;
    await act(async () => { removeBtn.click(); });
    const confirmRemoveBtn = Array.from(savedCard.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.trim() === 'Confirm remove',
    )!;
    await act(async () => { confirmRemoveBtn.click(); });
    await flushMicrotasks();

    await flushTrackingV2();
    const clicks = trackedEvents
      .filter((e) => e.event_name === 'element_clicked')
      .map((e) => ({ studio: e.studio, ...(e.properties as Record<string, unknown>) }));
    expect(clicks).toEqual([
      { studio: 'none', page: 'settings', scene: 'channels', area: 'channels_setup', element: 'channel_connect_cta', option_value: 'discord' },
      { studio: 'none', page: 'settings', scene: 'channels', area: 'channels_setup', element: 'channel_bot_test', option_value: 'discord' },
      { studio: 'none', page: 'settings', scene: 'channels', area: 'channels_setup', element: 'channel_bot_save', option_value: 'discord' },
      { studio: 'none', page: 'settings', scene: 'channels', area: 'channels_list', element: 'channel_bot_test', option_value: 'feishu' },
      { studio: 'none', page: 'settings', scene: 'channels', area: 'channels_list', element: 'channel_pair_confirm', option_value: 'feishu' },
      { studio: 'none', page: 'settings', scene: 'channels', area: 'channels_list', element: 'channel_unbind', option_value: 'feishu' },
    ]);
  });
});
