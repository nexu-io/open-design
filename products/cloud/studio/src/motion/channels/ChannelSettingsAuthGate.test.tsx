// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiUrl } from '../../../../shared/api-paths';
import type { ChannelSummary } from '../../../../shared/channels';
import { I18nProvider } from '../../i18n/I18n';
import { ChannelSettings } from '../ChannelSettings';
import { configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests } from '../trackingV2';
import { resetChannelSetupGuideCacheForTests } from './ChannelSetupGuide';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const FEISHU_ACCOUNTS_ORIGIN = ['https://accounts', 'feishu', 'cn'].join('.');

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
  resetTrackingV2ForTests();
  vi.restoreAllMocks();
});

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('ChannelSettings signed-out auth gate and Feishu QR recovery (OPEND-8954)', () => {
  it('guides signed-out users to sign in when clicking + Connect on Feishu without issuing 401 begin calls', async () => {
    const onSignIn = vi.fn();
    let beginCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.endsWith(apiUrl('channels')) && method === 'GET') {
          return jsonResponse({ code: 'UNAUTHORIZED', errorCode: 'auth_required', error: 'Authentication required' }, 401);
        }
        if (url.endsWith(apiUrl('channels/feishu/registration/begin')) && method === 'POST') {
          beginCalls += 1;
          return jsonResponse({ code: 'UNAUTHORIZED', errorCode: 'auth_required', error: 'Authentication required' }, 401);
        }
        return jsonResponse({});
      }),
    );
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <ChannelSettings onSignIn={onSignIn} />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();
    expect(container.textContent).not.toContain('Authentication required');
    expect(container.textContent).toContain('请先登录 OpenDesign 后查看和管理已连接渠道。');
    expect(container.textContent).toContain('使用 OpenDesign 登录');

    const feishuCard = container.querySelector('.om-channel-catalog-card[data-platform="feishu"]')!;
    await act(async () => {
      (feishuCard.querySelector('button') as HTMLButtonElement).click();
    });
    await flushMicrotasks();

    expect(onSignIn).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.om-channel-editor')).toBeNull();
    expect(beginCalls).toBe(0);
    expect(container.textContent).not.toContain('Authentication required');
  });

  it('localizes 401 in FeishuQuickConnectCard with a sign-in CTA and auto-recovers after sign-in', async () => {
    const { dispatchPrivateAccountChanged } = await import('../swrCache');
    const onSignIn = vi.fn();
    let authenticated = true;
    let beginCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.endsWith(apiUrl('channels')) && method === 'GET') {
          if (!authenticated) {
            return jsonResponse({ code: 'UNAUTHORIZED', errorCode: 'auth_required', error: 'Authentication required' }, 401);
          }
          return jsonResponse({ channels: [] });
        }
        if (url.endsWith(apiUrl('channels/feishu/registration/begin')) && method === 'POST') {
          beginCalls += 1;
          if (!authenticated) {
            return jsonResponse({ code: 'UNAUTHORIZED', errorCode: 'auth_required', error: 'Authentication required' }, 401);
          }
          return jsonResponse({
            registrationId: '44444444-5555-6666-7777-888888888888',
            domain: 'feishu',
            verificationUrl: `${FEISHU_ACCOUNTS_ORIGIN}/oauth/device?user_code=RECOVERED`,
            userCode: 'RECOVERED',
            intervalSeconds: 30,
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
          }, 201);
        }
        return jsonResponse({});
      }),
    );
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <ChannelSettings onSignIn={onSignIn} />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();

    const feishuCard = container.querySelector('.om-channel-catalog-card[data-platform="feishu"]')!;
    await act(async () => {
      (feishuCard.querySelector('button') as HTMLButtonElement).click();
    });
    await flushMicrotasks();
    authenticated = false;

    const startBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-quick-connect button')).find(
      (b) => b.textContent?.includes('一键连接飞书'),
    )!;
    await act(async () => {
      startBtn.click();
    });
    await flushMicrotasks();

    const quickCard = container.querySelector('.om-channel-quick-connect')!;
    expect(beginCalls).toBe(1);
    expect(quickCard.getAttribute('data-phase')).toBe('auth-required');
    expect(quickCard.textContent).not.toContain('Authentication required');
    expect(quickCard.textContent).not.toContain('重试');
    expect(quickCard.textContent).toContain('请先登录后再配置消息渠道。');
    const signInBtn = Array.from(quickCard.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes('使用 OpenDesign 登录'),
    );
    expect(signInBtn).toBeDefined();
    await act(async () => {
      signInBtn!.click();
    });
    expect(onSignIn).toHaveBeenCalledTimes(1);

    authenticated = true;
    await act(async () => {
      dispatchPrivateAccountChanged(false);
    });
    await flushMicrotasks();

    expect(quickCard.getAttribute('data-phase')).toBe('idle');
    expect(quickCard.textContent).not.toContain('请先登录后再配置消息渠道。');
    const recoveredStartBtn = Array.from(quickCard.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes('一键连接飞书'),
    )!;
    await act(async () => {
      recoveredStartBtn.click();
    });
    await flushMicrotasks();
    expect(beginCalls).toBe(2);
    expect(quickCard.getAttribute('data-phase')).toBe('pending');
    expect(quickCard.textContent).toContain('RECOVERED');
  });

  it('stops Feishu QR polling on mid-poll 401 and closes editor without extra 401s on explicit sign-out', async () => {
    vi.useFakeTimers();
    try {
      const { dispatchPrivateAccountChanged } = await import('../swrCache');
      let channelGets = 0;
      let pollCalls = 0;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const method = (init?.method ?? 'GET').toUpperCase();
          if (url.endsWith(apiUrl('channels')) && method === 'GET') {
            channelGets += 1;
            return jsonResponse({ channels: [makeChannel({ name: 'Active Feishu Bot' })] });
          }
          if (url.endsWith(apiUrl('channels/feishu/registration/begin')) && method === 'POST') {
            return jsonResponse({
              registrationId: '55555555-6666-7777-8888-999999999999',
              domain: 'feishu',
              verificationUrl: `${FEISHU_ACCOUNTS_ORIGIN}/oauth/device?user_code=POLL401`,
              userCode: 'POLL401',
              intervalSeconds: 2,
              expiresAt: new Date(Date.now() + 600_000).toISOString(),
            }, 201);
          }
          if (url.endsWith(apiUrl('channels/feishu/registration/55555555-6666-7777-8888-999999999999/poll')) && method === 'POST') {
            pollCalls += 1;
            return jsonResponse({ code: 'UNAUTHORIZED', errorCode: 'auth_required', error: 'Authentication required' }, 401);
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

      const feishuCard = container.querySelector('.om-channel-catalog-card[data-platform="feishu"]')!;
      await act(async () => {
        (feishuCard.querySelector('button') as HTMLButtonElement).click();
      });
      await flushMicrotasks();

      const startBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-quick-connect button')).find(
        (b) => b.textContent?.includes('一键连接飞书'),
      )!;
      await act(async () => {
        startBtn.click();
      });
      await flushMicrotasks();

      const quickCard = container.querySelector('.om-channel-quick-connect')!;
      expect(quickCard.getAttribute('data-phase')).toBe('pending');
      expect(quickCard.textContent).toContain('POLL401');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      await flushMicrotasks();
      expect(pollCalls).toBe(1);
      expect(quickCard.getAttribute('data-phase')).toBe('auth-required');
      expect(quickCard.textContent).not.toContain('Authentication required');
      expect(quickCard.textContent).not.toContain('POLL401');
      expect(quickCard.textContent).toContain('请先登录后再配置消息渠道。');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(pollCalls).toBe(1);

      await act(async () => {
        dispatchPrivateAccountChanged(true);
      });
      await flushMicrotasks();
      expect(channelGets).toBe(1);
      expect(container.querySelector('.om-channel-editor')).toBeNull();
      expect(container.textContent).not.toContain('Active Feishu Bot');
      expect(container.textContent).toContain('请先登录 OpenDesign 后查看和管理已连接渠道。');
    } finally {
      vi.useRealTimers();
    }
  });

  it('tracks channels_signin element_viewed and paired element_clicked for guest auth gate', async () => {
    const trackedEvents: Array<Record<string, unknown>> = [];
    const onSignIn = vi.fn();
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
          return jsonResponse({ code: 'UNAUTHORIZED', errorCode: 'auth_required', error: 'Authentication required' }, 401);
        }
        return jsonResponse({});
      }),
    );

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ChannelSettings onSignIn={onSignIn} />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();

    const signInButton = container.querySelector<HTMLButtonElement>('.om-channel-auth-card button');
    expect(signInButton).not.toBeNull();
    await act(async () => {
      signInButton!.click();
    });
    await flushTrackingV2();

    expect(onSignIn).toHaveBeenCalledTimes(1);
    const viewed = trackedEvents.filter(
      (e) => e.event_name === 'element_viewed' && (e.properties as Record<string, unknown>)?.hook_id === 'channels_signin',
    );
    const clicked = trackedEvents.filter(
      (e) => e.event_name === 'element_clicked' && (e.properties as Record<string, unknown>)?.hook_id === 'channels_signin',
    );
    expect(viewed).toHaveLength(1);
    expect(clicked).toHaveLength(1);
    const viewedProps = viewed[0]!.properties as Record<string, unknown>;
    const clickedProps = clicked[0]!.properties as Record<string, unknown>;
    expect(viewed[0]).toMatchObject({
      studio: 'none',
      work_type: 'none',
      properties: {
        page: 'settings',
        scene: 'channels',
        area: 'channels_setup',
        element: 'sign_in',
        hook_id: 'channels_signin',
      },
    });
    expect(typeof viewedProps.entry_id).toBe('string');
    expect(clickedProps).toMatchObject({
      page: 'settings',
      scene: 'channels',
      area: 'channels_setup',
      element: 'sign_in',
      hook_id: 'channels_signin',
      entry_id: viewedProps.entry_id,
    });
  });
});
