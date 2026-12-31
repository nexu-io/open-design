// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiUrl } from '../../../../shared/api-paths';
import type { ChannelPairingRecord, ChannelSummary } from '../../../../shared/channels';
import {
  setCachedCloudDisklessMode,
  setCloudAuthHint,
} from '../../utils/cloudRuntime';
import {
  resetAccountSummaryCacheForTest,
  syncHostedAccountAfterSignIn,
} from '../AccountSettings';
import {
  clearPrivateSwrCache,
  dispatchPrivateAccountChanged,
  setPrivateSwrIdentity,
} from '../swrCache';
import { I18nProvider } from '../../i18n/I18n';
import { ChannelSettings } from '../ChannelSettings';
import { resetChannelSetupGuideCacheForTests } from './ChannelSetupGuide';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const FEISHU_ACCOUNTS_ORIGIN = ['https://accounts', 'feishu', 'cn'].join('.');

function makeChannel(overrides: Partial<ChannelSummary> = {}): ChannelSummary {
  return {
    id: 'ch_feishu_1',
    workspaceId: 'ws_alpha',
    workspaceName: 'Team Basic',
    ownerId: 'user_1',
    platform: 'feishu',
    name: 'Alpha Feishu Bot',
    enabled: true,
    transport: 'feishu_ws',
    config: {
      domain: 'feishu',
      accessPolicy: 'pairing',
      allowedSenders: ['ou_owner'],
      collaboratorSenders: [],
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
    code: 'PAIR7788',
    role: 'collaborator',
    externalSenderId: 'ou_bob',
    externalSenderName: 'Bob',
    status: 'pending',
    expiresAt: '2026-12-30T12:00:00.000Z',
    createdAt: '2026-12-28T10:00:00.000Z',
    ...overrides,
  };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function setNativeValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  resetChannelSetupGuideCacheForTests();
  resetAccountSummaryCacheForTest();
  clearPrivateSwrCache();
  window.history.replaceState({}, '', '/settings/channels');
  setPrivateSwrIdentity(null);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.head.querySelectorAll('meta[name^="openmotion-"]').forEach((el) => el.remove());
  setCachedCloudDisklessMode(null);
  setCloudAuthHint(null);
  window.history.replaceState({}, '', '/settings/channels');
  setPrivateSwrIdentity(null);
  resetAccountSummaryCacheForTest();
  clearPrivateSwrCache();
  vi.restoreAllMocks();
});

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('ChannelSettings OPEND-9170, OPEND-9153, and OPEND-8931', () => {
  it('displays localized bound-workspace conflict alert on 409 CHANNEL_BOT_ALREADY_BOUND during manual save and Feishu quick-connect (OPEND-9170)', async () => {
    vi.useFakeTimers();
    try {
      let pollCount = 0;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const method = (init?.method ?? 'GET').toUpperCase();
          if (url.endsWith(apiUrl('channels')) && method === 'GET') {
            return jsonResponse({ channels: [] });
          }
          if (url.endsWith(apiUrl('channels')) && method === 'POST') {
            return jsonResponse(
              {
                code: 'CHANNEL_BOT_ALREADY_BOUND',
                error: 'This bot is already connected to workspace "Team Basic". Disconnect it there before connecting here.',
                details: {
                  errorCode: 'CHANNEL_BOT_ALREADY_BOUND',
                  workspaceName: 'Team Basic',
                  sameWorkspace: false,
                },
              },
              409,
            );
          }
          if (url.endsWith(apiUrl('channels/feishu/registration/begin')) && method === 'POST') {
            return jsonResponse({
              registrationId: '99999999-1111-4222-8333-444444444444',
              domain: 'feishu',
              verificationUrl: `${FEISHU_ACCOUNTS_ORIGIN}/page/launcher?user_code=DUP-1`,
              userCode: 'DUP-1',
              intervalSeconds: 2,
              expiresAt: new Date(Date.now() + 600_000).toISOString(),
            }, 201);
          }
          if (url.endsWith(apiUrl('channels/feishu/registration/99999999-1111-4222-8333-444444444444/poll')) && method === 'POST') {
            pollCount += 1;
            return jsonResponse(
              {
                code: 'CHANNEL_BOT_ALREADY_BOUND',
                error: 'This bot is already connected to workspace "Team Basic".',
                details: {
                  errorCode: 'CHANNEL_BOT_ALREADY_BOUND',
                  workspaceName: 'Team Basic',
                  sameWorkspace: false,
                },
              },
              409,
            );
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

      // 1. Open Feishu editor -> try 1-click quick connect -> 409 stops polling and shows bound workspace name
      const feishuCard = container.querySelector('.om-channel-catalog-card[data-platform="feishu"]')!;
      await act(async () => {
        (feishuCard.querySelector('button') as HTMLButtonElement).click();
      });
      const startBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-quick-connect button')).find(
        (b) => b.textContent?.includes('一键连接飞书'),
      )!;
      await act(async () => {
        startBtn.click();
      });
      await flushMicrotasks();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      await flushMicrotasks();
      expect(pollCount).toBe(1);
      expect(container.querySelector('.om-channel-error-alert')).not.toBeNull();
      expect(container.textContent).toContain('Team Basic');

      // Ensure polling stopped (no 2nd poll after another interval)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6_000);
      });
      expect(pollCount).toBe(1);

      // 2. Manual connect save -> 409 shows localized bound workspace conflict alert
      const manualToggle = container.querySelector<HTMLButtonElement>('.om-channel-disclosure-toggle')!;
      await act(async () => {
        manualToggle.click();
      });
      await flushMicrotasks();
      const inputs = Array.from(container.querySelectorAll<HTMLInputElement>('.om-channel-editor input'));
      const appIdInput = inputs.find((i) => i.placeholder?.includes('cli_')) ?? inputs[1];
      const appSecretInput = inputs.find((i) => i.type === 'password') ?? inputs[2];
      await act(async () => {
        setNativeValue(appIdInput!, 'cli_bound_1');
        setNativeValue(appSecretInput!, 'sec_bound_1');
      });
      const submitBtn = container.querySelector<HTMLButtonElement>('.om-channel-editor button[type="submit"]')!;
      await act(async () => {
        submitBtn.click();
      });
      await flushMicrotasks();
      expect(container.querySelectorAll('.om-channel-error-alert').length).toBeGreaterThanOrEqual(1);
      expect(container.textContent).toContain('该机器人已绑定到工作区“Team Basic”');
    } finally {
      vi.useRealTimers();
    }
  });

  it('displays workspace badges and clears stale channels/pairings immediately when switching workspaces (OPEND-9153)', async () => {
    document.head.append(
      Object.assign(document.createElement('meta'), { name: 'openmotion-runtime', content: 'cloud-diskless' }),
      Object.assign(document.createElement('meta'), { name: 'openmotion-auth', content: 'authenticated' }),
    );
    setCachedCloudDisklessMode(true);
    let activeWorkspace: { id: string; slug: string; name: string; role: 'owner' } = {
      id: 'ws_alpha',
      slug: 'team-basic',
      name: 'Team Basic',
      role: 'owner',
    };
    const channelsByWorkspace: Record<string, ChannelSummary[]> = {
      ws_alpha: [makeChannel({ id: 'ch_alpha', workspaceId: 'ws_alpha', workspaceName: 'Team Basic', name: 'Alpha Bot' })],
      ws_beta: [makeChannel({ id: 'ch_beta', workspaceId: 'ws_beta', workspaceName: 'Design Team', name: 'Beta Bot' })],
      ws_empty: [],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('account/summary')) {
          return jsonResponse({
            authenticated: true,
            authMode: 'oidc',
            user: { id: 'user_1', email: 'a@example.test', displayName: 'Alice' },
            activeWorkspace,
          });
        }
        if (url.endsWith(apiUrl('channels'))) {
          return jsonResponse({ channels: channelsByWorkspace[activeWorkspace.id] ?? [] });
        }
        if (url.includes('/pairings')) {
          return jsonResponse({ pairings: [makePairing({ channelId: 'ch_alpha', code: 'ALPHA111' })] });
        }
        return jsonResponse({});
      }),
    );

    await act(async () => {
      await syncHostedAccountAfterSignIn();
      setPrivateSwrIdentity({ userId: 'user_1', workspaceId: 'ws_alpha' });
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <ChannelSettings />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();

    // Header pill + connected card workspace badge both show Team Basic
    expect(container.querySelector('[data-active-workspace-pill="true"]')?.textContent).toContain('工作区：Team Basic');
    expect(container.querySelector('[data-workspace-label="true"]')?.textContent).toContain('工作区：Team Basic');
    expect(container.textContent).toContain('Alpha Bot');

    // Open pairings drawer in ws_alpha
    const pairingsBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-saved-actions button')).find(
      (b) => b.textContent?.includes('配对与邀请'),
    )!;
    await act(async () => {
      pairingsBtn.click();
    });
    await flushMicrotasks();
    expect(container.textContent).toContain('ALPHA111');

    // Switch to ws_beta -> stale Alpha Bot & ALPHA111 disappear, Beta Bot & Design Team load immediately
    activeWorkspace = { id: 'ws_beta', slug: 'design-team', name: 'Design Team', role: 'owner' };
    await act(async () => {
      await syncHostedAccountAfterSignIn();
      setPrivateSwrIdentity({ userId: 'user_1', workspaceId: 'ws_beta' });
      dispatchPrivateAccountChanged(false);
    });
    await flushMicrotasks();

    expect(container.querySelector('[data-active-workspace-pill="true"]')?.textContent).toContain('工作区：Design Team');
    expect(container.textContent).toContain('Beta Bot');
    expect(container.textContent).not.toContain('Alpha Bot');
    expect(container.textContent).not.toContain('ALPHA111');

    // Switch to ws_empty -> shows empty state with zero stale channels
    activeWorkspace = { id: 'ws_empty', slug: 'personal', name: 'Personal Space', role: 'owner' };
    await act(async () => {
      await syncHostedAccountAfterSignIn();
      setPrivateSwrIdentity({ userId: 'user_1', workspaceId: 'ws_empty' });
      dispatchPrivateAccountChanged(false);
    });
    await flushMicrotasks();

    expect(container.querySelector('[data-active-workspace-pill="true"]')?.textContent).toContain('工作区：Personal Space');
    expect(container.querySelectorAll('.om-channel-saved-card')).toHaveLength(0);
    expect(container.textContent).not.toContain('Beta Bot');
  });

  it('auto-opens Pairings drawer, highlights matched pairingCode from Web deep-link, and shows guidance when bot belongs to another workspace (OPEND-8931)', async () => {
    window.history.replaceState({}, '', '/settings/channels?channelId=ch_feishu_1&pairingCode=PAIR7788');
    const channel = makeChannel({ id: 'ch_feishu_1', name: 'Studio Bot' });
    channel.config.allowedSenders = [];
    channel.config.ownerSenderId = null;
    const claims: unknown[] = [];
    const pairings: ChannelPairingRecord[] = [
      makePairing({ id: 'pair_1', channelId: 'ch_feishu_1', code: 'PAIR7788', status: 'pending' }),
      makePairing({ id: 'pair_2', channelId: 'ch_feishu_1', code: 'OTHER999', status: 'pending' }),
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.endsWith(apiUrl('channels')) && method === 'GET') {
          return jsonResponse({ channels: [channel] });
        }
        if (url.includes('/pairings') && method === 'GET') {
          return jsonResponse({ pairings });
        }
        if (url.endsWith('/owner-claim') && method === 'POST') {
          claims.push(JSON.parse(String(init?.body)));
          return jsonResponse({});
        }
        if (url.includes('/pairings/pair_1/decide') && method === 'POST') {
          channel.config.allowedSenders = ['ou_bob'];
          channel.config.collaboratorSenders = ['ou_bob'];
          pairings[0] = { ...pairings[0]!, status: 'approved' };
          return jsonResponse({ ok: true, pairing: pairings[0] });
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

    // 1. Matched handoff banner + auto-opened drawer + highlighted row with Matched code pill
    const banner = container.querySelector('.om-channels-pairing-handoff[data-matched="true"]');
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain('PAIR7788');
    expect(banner?.textContent).toContain('Studio Bot');
    const highlightedRow = container.querySelector('.om-channel-pairing-row[data-highlighted="true"]');
    expect(highlightedRow).not.toBeNull();
    expect(highlightedRow?.textContent).toContain('PAIR7788');
    expect(highlightedRow?.textContent).toContain('Matched code');

    // Clicking Approve clears the handoff banner and strips URL query params
    const approveBtn = Array.from(highlightedRow!.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes('Approve'),
    )!;
    await act(async () => {
      approveBtn.click();
    });
    await flushMicrotasks();
    expect(container.querySelector('.om-channels-pairing-handoff')).toBeNull();
    expect(window.location.search).toBe('');

    expect(claims).toEqual([]);
    const recover = Array.from(container.querySelectorAll('button')).find(b => b.textContent === 'This is my Feishu account');
    expect(recover).toBeTruthy();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    await act(async () => { recover!.click(); });
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('ou_bob'));
    expect(claims).toEqual([]);
    await act(async () => { recover!.click(); });
    await flushMicrotasks();
    expect(claims).toEqual([{ ownerSenderId: null, ownerBindingId: null, recoveryPairingId: 'pair_1' }]);
    confirm.mockRestore();

    // 2. Non-owner / other-workspace deep-link shows guidance banner + Dismiss clears it
    act(() => root.unmount());
    window.history.replaceState({}, '', '/settings/channels?channelId=ch_other_ws&pairingCode=OTHER555');
    root = createRoot(container);
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <ChannelSettings />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();

    const unmatchedBanner = container.querySelector('.om-channels-pairing-handoff[data-matched="false"]');
    expect(unmatchedBanner).not.toBeNull();
    expect(unmatchedBanner?.textContent).toContain('OTHER555');
    expect(unmatchedBanner?.textContent).toContain('归属其他工作区或由管理员维护');

    const dismissBtn = unmatchedBanner!.querySelector<HTMLButtonElement>('button')!;
    await act(async () => {
      dismissBtn.click();
    });
    expect(container.querySelector('.om-channels-pairing-handoff')).toBeNull();
    expect(window.location.search).toBe('');
  });
});
