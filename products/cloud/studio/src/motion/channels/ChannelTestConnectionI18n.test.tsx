// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiUrl } from '../../../../shared/api-paths';
import type { ChannelSummary } from '../../../../shared/channels';
import { I18nProvider } from '../../i18n/I18n';
import { ChannelSettings } from '../ChannelSettings';
import { ChannelErrorAlert } from './ChannelErrorAlert';
import { resetChannelSetupGuideCacheForTests } from './ChannelSetupGuide';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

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
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('ChannelSettings test connection i18n (OPEND-8975)', () => {
  it('localizes Test Connection success toasts and draft modal status for Slack, Feishu, and Discord in zh-CN', async () => {
    const slackSaved = makeChannel({
      id: 'ch_slack_1',
      platform: 'slack',
      name: 'Slack Bot',
      transport: 'slack_socket_mode',
      botIdentity: { botId: 'U1', botUsername: 'odi_bot', botName: 'odi_bot', teamName: 'Acme Workspace' },
    });
    const feishuSaved = makeChannel({
      id: 'ch_feishu_i18n',
      platform: 'feishu',
      name: 'Feishu Bot',
      transport: 'feishu_ws',
      botIdentity: { botId: 'ou_bot', botName: 'Odi 飞书助手' },
    });
    const discordSaved = makeChannel({
      id: 'ch_discord_i18n',
      platform: 'discord',
      name: 'Discord Bot',
      transport: 'discord_gateway',
      botIdentity: { botId: '999', botUsername: 'odi_dc', botName: 'Odi DC' },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.endsWith(apiUrl('channels')) && method === 'GET') {
          return jsonResponse({ channels: [slackSaved, feishuSaved, discordSaved] });
        }
        if (url.endsWith(apiUrl('channels/ch_slack_1/test')) && method === 'POST') {
          return jsonResponse({
            ok: true,
            message: 'Connected to Acme Workspace as @odi_bot',
            botIdentity: { botId: 'U1', botUsername: 'odi_bot', botName: 'odi_bot', teamName: 'Acme Workspace' },
          });
        }
        if (url.endsWith(apiUrl('channels/ch_feishu_i18n/test')) && method === 'POST') {
          return jsonResponse({
            ok: true,
            message: 'Connected to Odi 飞书助手',
            botIdentity: { botId: 'ou_bot', botName: 'Odi 飞书助手' },
          });
        }
        if (url.endsWith(apiUrl('channels/ch_discord_i18n/test')) && method === 'POST') {
          return jsonResponse({
            ok: true,
            message: 'Connected as @odi_dc',
            botIdentity: { botId: '999', botUsername: 'odi_dc', botName: 'Odi DC' },
          });
        }
        if (url.endsWith(apiUrl('channels/test')) && method === 'POST') {
          return jsonResponse({
            ok: true,
            message: 'Connected to Acme Workspace as @odi_bot',
            botIdentity: { botId: 'U1', botUsername: 'odi_bot', botName: 'odi_bot', teamName: 'Acme Workspace' },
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

    const cards = Array.from(container.querySelectorAll('.om-channel-saved-card'));
    expect(cards).toHaveLength(3);

    const clickCardTest = async (cardIndex: number) => {
      const btn = Array.from(cards[cardIndex]!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        b.textContent?.includes('测试连接'),
      )!;
      expect(btn).toBeDefined();
      await act(async () => {
        btn.click();
      });
      await flushMicrotasks();
    };

    await clickCardTest(0);
    expect(document.body.textContent).toContain('已连接到 Acme Workspace（@odi_bot）');
    expect(document.body.textContent).not.toContain('Connected to Acme Workspace as @odi_bot');

    await clickCardTest(1);
    expect(document.body.textContent).toContain('已连接到 Odi 飞书助手');
    expect(document.body.textContent).not.toContain('Connected to Odi 飞书助手');

    await clickCardTest(2);
    expect(document.body.textContent).toContain('已连接（@odi_dc）');
    expect(document.body.textContent).not.toContain('Connected as @odi_dc');

    const slackCatalog = container.querySelector('.om-channel-catalog-card[data-platform="slack"]')!;
    await act(async () => {
      (slackCatalog.querySelector('button') as HTMLButtonElement).click();
    });
    const draftTestBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-editor button')).find(
      (b) => b.textContent?.includes('测试连接'),
    )!;
    await act(async () => {
      draftTestBtn.click();
    });
    await flushMicrotasks();
    const feedbackBox = container.querySelector('.om-channel-feedback[data-tone="success"]');
    expect(feedbackBox?.textContent).toContain('已连接到 Acme Workspace（@odi_bot）');
    expect(feedbackBox?.textContent).not.toContain('Connected to Acme Workspace as @odi_bot');
  });

  it('shows localized Slack token_expired toast, clears stale test error on save or recovery, scrolls editor into view, and preserves xoxb-/xapp- edit hints (OPEND-9120..9124)', async () => {
    window.history.replaceState(null, '', '/settings/channels');
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });

    let slackState = makeChannel({
      id: 'ch_slack_qa',
      platform: 'slack',
      name: 'Slack Bot',
      transport: 'slack_socket_mode',
      status: 'error',
      lastError: null,
      credentials: {
        configuredFields: ['botToken', 'appToken'],
        hints: { botToken: 'xoxb-••••GgrT', appToken: 'xapp-••••YwYg' },
      },
      botIdentity: { botId: 'U1', botUsername: 'odi_bot', botName: 'odi_bot', teamName: 'Powerformer' },
    });
    const discordConnecting = makeChannel({
      id: 'ch_discord_qa',
      platform: 'discord',
      name: 'Discord Bot',
      transport: 'discord_gateway',
      status: 'connecting',
      lastError: 'Discord Gateway closed (1006: Going away); reconnecting...',
      credentials: { configuredFields: ['botToken'], hints: { botToken: '••••10oc' } },
      botIdentity: { botId: '999', botUsername: 'NEXU1', botName: 'NEXU1' },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.endsWith(apiUrl('channels')) && method === 'GET') {
          return jsonResponse({ channels: [slackState, discordConnecting] });
        }
        if (url.endsWith(apiUrl('channels/ch_slack_qa/test')) && method === 'POST') {
          return jsonResponse({
            ok: false,
            error: 'Slack App Token error (apps.connections.open): token_expired',
            errorCode: 'SLACK_APP_TOKEN_INVALID',
          });
        }
        if (url.endsWith(apiUrl('channels/ch_slack_qa')) && method === 'PATCH') {
          slackState = {
            ...slackState,
            status: 'connected',
            lastError: null,
            credentials: {
              configuredFields: ['botToken', 'appToken'],
              hints: { botToken: 'xoxb-••••GgrT', appToken: 'xapp-••••QxMQ' },
            },
          };
          return jsonResponse({ channel: slackState });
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

    const slackCard = container.querySelector('.om-channel-saved-card[data-platform="slack"]')!;
    const discordCard = container.querySelector('.om-channel-saved-card[data-platform="discord"]')!;

    // OPEND-9124: connecting Discord card renders calm reconnect detail, not a red TURN_EXECUTION_FAILED alert.
    const discordDetail = discordCard.querySelector('[data-status-detail="connecting"]');
    expect(discordDetail?.textContent).toContain('Discord Gateway closed (1006: Going away); reconnecting...');
    expect(discordCard.querySelector('.om-channel-error-alert')).toBeNull();

    // OPEND-9120: Slack test failure shows localized error toast (never generic fallback) and SLACK_APP_TOKEN_INVALID card.
    const testBtn = Array.from(slackCard.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('测试连接'),
    )!;
    await act(async () => {
      testBtn.click();
    });
    await flushMicrotasks();

    const alertToast = document.querySelector('[data-toast-tone="error"]');
    expect(alertToast?.textContent).toContain('Slack App Token 无效或缺少权限');
    expect(alertToast?.textContent).not.toContain('操作未完成，请重试');
    expect(slackCard.querySelector('.om-channel-error-alert')?.getAttribute('data-error-code')).toBe('SLACK_APP_TOKEN_INVALID');

    // OPEND-9121 & OPEND-9122: clicking Edit scrolls editor into view and retains xoxb-/xapp- hints in placeholders.
    const editBtn = Array.from(slackCard.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('修改'),
    )!;
    await act(async () => {
      editBtn.click();
    });
    await flushMicrotasks();

    expect(scrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    const botInput = container.querySelector<HTMLInputElement>('#om-ch-slack-botToken')!;
    const appInput = container.querySelector<HTMLInputElement>('#om-ch-slack-appToken')!;
    expect(botInput.placeholder).toContain('xoxb-...');
    expect(appInput.placeholder).toContain('xapp-...');

    // OPEND-9123: saving updated Slack credentials immediately clears stale savedTestErrors card.
    const form = container.querySelector<HTMLFormElement>('.om-channel-form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushMicrotasks();

    const updatedSlackCard = container.querySelector('.om-channel-saved-card[data-platform="slack"]')!;
    expect(updatedSlackCard.querySelector('.om-channel-error-alert')).toBeNull();
    expect(updatedSlackCard.textContent).toContain('xapp-••••QxMQ');
  });

  it('hides redundant back-to-channels link on /settings/channels and points billing alert CTA to /settings/subscription (OPEND-9120, OPEND-9125)', async () => {
    window.history.replaceState(null, '', '/settings/channels');
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <div>
            <ChannelErrorAlert platform="slack" code="TURN_EXECUTION_FAILED" rawMessage="unknown" />
            <ChannelErrorAlert platform="feishu" code="BILLING_INSUFFICIENT_CREDITS" httpStatus={402} />
          </div>
        </I18nProvider>,
      );
    });
    const linksOnChannels = Array.from(container.querySelectorAll<HTMLAnchorElement>('.om-channel-error-alert-link'));
    expect(linksOnChannels.some((a) => a.href.includes('/settings/channels'))).toBe(false);
    expect(linksOnChannels.some((a) => a.href.includes('/settings/subscription'))).toBe(true);
    expect(linksOnChannels.some((a) => a.href.includes('/settings/billing'))).toBe(false);

    // Outside /settings/channels (e.g. /odi), the channels link still renders.
    window.history.replaceState(null, '', '/odi');
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <ChannelErrorAlert platform="slack" code="TURN_EXECUTION_FAILED" rawMessage="unknown" />
        </I18nProvider>,
      );
    });
    const linksOnOdi = Array.from(container.querySelectorAll<HTMLAnchorElement>('.om-channel-error-alert-link'));
    expect(linksOnOdi.some((a) => a.href.includes('/settings/channels'))).toBe(true);
  });

  it('clears stale savedTestErrors when channel refreshes to connected with no lastError (OPEND-9123)', async () => {
    let recovered = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.endsWith(apiUrl('channels')) && method === 'GET') {
          return jsonResponse({
            channels: [
              makeChannel({
                id: 'ch_slack_poll',
                platform: 'slack',
                name: 'Slack Poll Bot',
                transport: 'slack_socket_mode',
                status: recovered ? 'connected' : 'error',
                lastError: null,
              }),
            ],
          });
        }
        if (url.endsWith(apiUrl('channels/ch_slack_poll/test')) && method === 'POST') {
          return jsonResponse({ ok: false, error: 'token_expired' });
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

    const testBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-saved-card button')).find((b) =>
      b.textContent?.includes('测试连接'),
    )!;
    await act(async () => {
      testBtn.click();
    });
    await flushMicrotasks();
    expect(container.querySelector('.om-channel-error-alert')?.getAttribute('data-error-code')).toBe('SLACK_BOT_TOKEN_INVALID');

    recovered = true;
    const refreshBtn = container.querySelector<HTMLButtonElement>('button[aria-label="刷新"]')!;
    await act(async () => {
      refreshBtn.click();
    });
    await flushMicrotasks();
    expect(container.querySelector('.om-channel-error-alert')).toBeNull();
  });

  it('clears stale savedTestErrors when re-enabling a channel whose PATCH response clears lastError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.endsWith(apiUrl('channels')) && method === 'GET') {
          return jsonResponse({
            channels: [
              makeChannel({
                id: 'ch_disabled_err',
                platform: 'slack',
                name: 'Disabled Slack Bot',
                enabled: false,
                status: 'disconnected',
                lastError: null,
              }),
            ],
          });
        }
        if (url.endsWith(apiUrl('channels/ch_disabled_err/test')) && method === 'POST') {
          return jsonResponse({ ok: false, error: 'token_expired' });
        }
        if (url.endsWith(apiUrl('channels/ch_disabled_err')) && method === 'PATCH') {
          return jsonResponse({
            channel: makeChannel({
              id: 'ch_disabled_err',
              platform: 'slack',
              name: 'Disabled Slack Bot',
              enabled: true,
              status: 'connecting',
              lastError: null,
            }),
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

    // 1. Failing test while disabled surfaces savedTestError alert.
    const testBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-saved-card button')).find((b) =>
      b.textContent?.includes('测试连接'),
    )!;
    await act(async () => {
      testBtn.click();
    });
    await flushMicrotasks();
    expect(container.querySelector('.om-channel-error-alert')).not.toBeNull();

    // 2. Re-enabling the channel via switch clears stale savedTestError immediately when PATCH returns lastError: null.
    const enableSwitch = container.querySelector<HTMLButtonElement>('.om-channel-saved-card [role="switch"]')!;
    expect(enableSwitch).not.toBeNull();
    await act(async () => {
      enableSwitch.click();
    });
    await flushMicrotasks();
    expect(container.querySelector('.om-channel-error-alert')).toBeNull();
  });
});
