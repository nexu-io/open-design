// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiUrl } from '../../../shared/api-paths';
import type { ChannelPairingRecord, ChannelSummary } from '../../../shared/channels';
import { I18nProvider } from '../i18n/I18n';
import { ChannelSettings } from './ChannelSettings';
import { resetChannelSetupGuideCacheForTests } from './channels/ChannelSetupGuide';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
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
  vi.restoreAllMocks();
});
async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}
describe('ChannelSettings pure-cloud channel management', () => {
  it('loads channels from backend API, displays masked credentials, omits noisy /claim banner and transport pills, and excludes legacy platforms/webhooks', async () => {
    const calls: RecordedFetchCall[] = [];
    const existing = makeChannel();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
        calls.push({ url, method, body });
        if (url.endsWith(apiUrl('channels')) && method === 'GET') {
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
    expect(calls.some((call) => call.method === 'GET' && call.url.endsWith(apiUrl('channels')))).toBe(true);
    const text = container.textContent ?? '';
    expect(text).toContain('Feishu Workspace Bot');
    expect(text).toContain('cli_a1***99');
    expect(text).toContain('sec_***42');
    expect(text).toContain('@Bot');
    expect(container.querySelector('.om-channels-guide-banner')).toBeNull();
    expect(container.querySelector('.om-channel-transport-pill')).toBeNull();
    expect(text).not.toContain('First DM pairing (/claim)');
    const catalogPlatforms = Array.from(container.querySelectorAll('.om-channel-catalog-card')).map((node) =>
      node.getAttribute('data-platform'),
    );
    expect(catalogPlatforms).toEqual(['feishu', 'discord', 'slack']);
    const imgs = Array.from(container.querySelectorAll('img.om-channel-brand-img')).map((img) =>
      img.getAttribute('src') ?? '',
    );
    expect(imgs.length).toBeGreaterThanOrEqual(4);
    expect(container.querySelector('.om-channels-hub-badge img')).not.toBeNull();
    expect(text.toLowerCase()).not.toContain('wechat');
    expect(text.toLowerCase()).not.toContain('wecom');
    expect(text.toLowerCase()).not.toContain('ilink');
    expect(text.toLowerCase()).not.toContain('telegram');
    expect(text).not.toMatch(/\bQQ\b/i);
    expect(container.querySelector('input[name*="webhook" i]')).toBeNull();
    expect(container.querySelector('input[name*="signingSecret" i]')).toBeNull();
    expect(container.querySelector('input[name*="verificationToken" i]')).toBeNull();
  });
  it('supports testDraft and creation for all three cloud platforms (feishu, discord, slack) via real HTTP requests', async () => {
    const calls: RecordedFetchCall[] = [];
    const storedChannels: ChannelSummary[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
        calls.push({ url, method, body });
        if (url.endsWith(apiUrl('channels')) && method === 'GET') {
          return jsonResponse({ channels: [...storedChannels] });
        }
        if (url.endsWith(apiUrl('channels/test')) && method === 'POST') {
          const platform = (body as { platform: string }).platform;
          return jsonResponse({
            ok: true,
            message: `Verified ${platform}`,
            botIdentity: { botName: `Bot-${platform}` },
          });
        }
        if (url.endsWith(apiUrl('channels')) && method === 'POST') {
          const payload = body as {
            platform: 'feishu' | 'discord' | 'slack';
            name: string;
            transport: 'feishu_ws' | 'discord_gateway' | 'slack_socket_mode';
            credentials: Record<string, string>;
          };
          const created = makeChannel({
            id: `ch_${payload.platform}_${storedChannels.length + 1}`,
            platform: payload.platform,
            name: payload.name,
            transport: payload.transport,
            credentials: {
              configuredFields: Object.keys(payload.credentials) as ChannelSummary['credentials']['configuredFields'],
              hints: Object.fromEntries(
                Object.keys(payload.credentials).map((key) => [key, '***masked']),
              ),
            },
          });
          storedChannels.push(created);
          return jsonResponse({ channel: created }, 201);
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
    const specs: Array<{
      platform: 'feishu' | 'discord' | 'slack';
      transport: string;
      fields: Record<string, string>;
    }> = [
      {
        platform: 'feishu',
        transport: 'feishu_ws',
        fields: { appId: 'cli_test_feishu_1', appSecret: 'secret_feishu_1' },
      },
      {
        platform: 'discord',
        transport: 'discord_gateway',
        fields: { botToken: 'discord_bot_token_1' },
      },
      {
        platform: 'slack',
        transport: 'slack_socket_mode',
        fields: { botToken: 'slack_bot_fixture_1', appToken: 'slack_app_fixture_1' },
      },
    ];
    for (const spec of specs) {
      const card = container.querySelector(`.om-channel-catalog-card[data-platform="${spec.platform}"]`);
      expect(card).not.toBeNull();
      const connectBtn = card!.querySelector('button') as HTMLButtonElement;
      await act(async () => {
        connectBtn.click();
      });
      if (spec.platform === 'feishu') {
        expect(container.querySelector('.om-channel-quick-connect')).not.toBeNull();
        expect(container.querySelector(`#om-ch-feishu-appId`)).toBeNull();
        const manualToggle = container.querySelector<HTMLButtonElement>('.om-channel-disclosure-toggle');
        expect(manualToggle).not.toBeNull();
        await act(async () => {
          manualToggle!.click();
        });
      }
      expect(container.querySelector('.om-channel-editor input[name*="webhook" i]')).toBeNull();
      for (const [key, value] of Object.entries(spec.fields)) {
        const input = container.querySelector<HTMLInputElement>(`#om-ch-${spec.platform}-${key}`);
        expect(input).not.toBeNull();
        await act(async () => {
          setNativeInputValue(input!, value);
        });
      }
      const testBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-editor button')).find((btn) =>
        btn.textContent?.includes('Test connection'),
      );
      expect(testBtn).toBeDefined();
      await act(async () => {
        testBtn!.click();
      });
      await flushMicrotasks();
      expect(container.textContent).toContain(`Bot-${spec.platform}`);
      const form = container.querySelector<HTMLFormElement>('.om-channel-form');
      expect(form).not.toBeNull();
      await act(async () => {
        form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      await flushMicrotasks();
    }
    const testCalls = calls.filter((c) => c.method === 'POST' && c.url.endsWith(apiUrl('channels/test')));
    expect(testCalls).toHaveLength(3);
    expect(testCalls.map((c) => (c.body as { platform: string }).platform)).toEqual(['feishu', 'discord', 'slack']);
    expect(testCalls[0].body).toMatchObject({
      platform: 'feishu',
      transport: 'feishu_ws',
      credentials: { appId: 'cli_test_feishu_1', appSecret: 'secret_feishu_1' },
    });
    expect(testCalls[1].body).toMatchObject({
      platform: 'discord',
      transport: 'discord_gateway',
      credentials: { botToken: 'discord_bot_token_1' },
    });
    expect(testCalls[2].body).toMatchObject({
      platform: 'slack',
      transport: 'slack_socket_mode',
      credentials: { botToken: 'slack_bot_fixture_1', appToken: 'slack_app_fixture_1' },
    });
    const createCalls = calls.filter((c) => c.method === 'POST' && c.url.endsWith(apiUrl('channels')));
    expect(createCalls).toHaveLength(3);
    expect(createCalls.map((c) => (c.body as { transport: string }).transport)).toEqual([
      'feishu_ws',
      'discord_gateway',
      'slack_socket_mode',
    ]);
  });
  it('lists, approves, rejects pairings, creates invites, and requires two-step confirmation before deleting a channel', async () => {
    const calls: RecordedFetchCall[] = [];
    const existing = makeChannel();
    let pairingList: ChannelPairingRecord[] = [
      makePairing({ id: 'pair_approve', code: 'PAIR-1111', externalSenderName: 'Alice' }),
      makePairing({ id: 'pair_reject', code: 'PAIR-2222', externalSenderName: 'Bob' }),
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
        calls.push({ url, method, body });
        if (url.endsWith(apiUrl('channels')) && method === 'GET') {
          return jsonResponse({ channels: [existing] });
        }
        if (url.endsWith(apiUrl('channels/ch_feishu_1/pairings')) && method === 'GET') {
          return jsonResponse({ pairings: pairingList });
        }
        if (url.endsWith(apiUrl('channels/ch_feishu_1/pairings/invite')) && method === 'POST') {
          return jsonResponse({
            pairing: makePairing({ id: 'pair_inv', kind: 'collaborator_invite', code: 'INV-9999' }),
            joinCommand: '/claim INV-9999',
          });
        }
        if (url.endsWith(apiUrl('channels/ch_feishu_1/pairings/pair_approve/decide')) && method === 'POST') {
          pairingList = pairingList.map((p) => (p.id === 'pair_approve' ? { ...p, status: 'approved' } : p));
          return jsonResponse({ ok: true });
        }
        if (url.endsWith(apiUrl('channels/ch_feishu_1/pairings/pair_reject/decide')) && method === 'POST') {
          pairingList = pairingList.map((p) => (p.id === 'pair_reject' ? { ...p, status: 'rejected' } : p));
          return jsonResponse({ ok: true });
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
    const pairingsBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-saved-actions button')).find(
      (btn) => btn.textContent?.includes('Pairings'),
    );
    expect(pairingsBtn).toBeDefined();
    await act(async () => {
      pairingsBtn!.click();
    });
    await flushMicrotasks();
    expect(container.textContent).toContain('PAIR-1111');
    expect(container.textContent).toContain('PAIR-2222');
    expect(container.textContent).toContain('send it to this bot in DM or @mention it in a group');
    const firstRow = container.querySelectorAll('.om-channel-pairing-row')[0]!;
    const approveBtn = Array.from(firstRow.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Approve'),
    );
    await act(async () => {
      approveBtn!.click();
    });
    await flushMicrotasks();
    const secondRow = container.querySelectorAll('.om-channel-pairing-row')[1]!;
    const rejectBtn = Array.from(secondRow.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Reject'),
    );
    await act(async () => {
      rejectBtn!.click();
    });
    await flushMicrotasks();
    const inviteBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-pairings-drawer button')).find(
      (b) => b.textContent?.includes('New invite code'),
    );
    await act(async () => {
      inviteBtn!.click();
    });
    await flushMicrotasks();
    expect(container.querySelector('.om-channel-invite-banner')).toBeNull();
    const freshRow = container.querySelector('.om-channel-pairing-row[data-fresh="true"]');
    expect(freshRow?.textContent).toContain('INV-9999');
    expect(freshRow?.textContent).not.toContain('/claim');
    expect(freshRow?.textContent).not.toContain('/join');
    expect(calls).toContainEqual(
      expect.objectContaining({
        method: 'POST',
        url: expect.stringContaining(apiUrl('channels/ch_feishu_1/pairings/pair_approve/decide')),
        body: { approved: true },
      }),
    );
    expect(calls).toContainEqual(
      expect.objectContaining({
        method: 'POST',
        url: expect.stringContaining(apiUrl('channels/ch_feishu_1/pairings/pair_reject/decide')),
        body: { approved: false },
      }),
    );
    const revokeBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-saved-actions button')).find(
      (b) => b.textContent?.includes('Remove'),
    );
    expect(revokeBtn).toBeDefined();
    await act(async () => {
      revokeBtn!.click();
    });
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    const confirmBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-channel-revoke-confirm button')).find(
      (b) => b.textContent?.includes('Confirm remove'),
    );
    expect(confirmBtn).toBeDefined();
    await act(async () => {
      confirmBtn!.click();
    });
    await flushMicrotasks();
    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith(apiUrl('channels/ch_feishu_1')))).toBe(true);
    expect(container.querySelectorAll('.om-channel-saved-card')).toHaveLength(0);
  });
});
