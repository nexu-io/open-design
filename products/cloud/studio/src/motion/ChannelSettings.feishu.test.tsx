// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiUrl } from '../../../shared/api-paths';
import type { ChannelSummary } from '../../../shared/channels';
import { I18nProvider } from '../i18n/I18n';
import { ChannelSettings } from './ChannelSettings';
import { resetChannelSetupGuideCacheForTests } from './channels/ChannelSetupGuide';
import { makeChannel } from './channelSettingsFixtures';
import { flushMicrotasks, jsonResponse } from './personalAgent.test-utils';
import { resetTrackingV2ForTests } from './trackingV2';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const FEISHU_OPEN_ORIGIN = ['https://open', 'feishu', 'cn'].join('.');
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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Feishu registration and onboarding', () => {
  it.each([
    { autoBoundOwner: true, name: 'Odi Feishu Bot', domain: 'feishu', appId: 'cli_a1234567890bcdef' },
    { autoBoundOwner: true, name: null, domain: 'lark', appId: 'cli_b1234567890bcdef' },
    { autoBoundOwner: true, name: 'Odi Feishu Bot', domain: 'feishu', appId: 'cli_a1***99' },
    { autoBoundOwner: false, name: 'Odi Feishu Bot', domain: 'feishu', appId: 'cli_a1234567890bcdef' },
  ] as const)('completes Feishu QR registration and guides the correct owner ($domain, bound=$autoBoundOwner)', async ({ autoBoundOwner, name, domain, appId }) => {
    const writeText = vi.fn(async () => {});
    vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(writeText);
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
              credentials: { configuredFields: ['appId'], hints: { appId } },
              botIdentity: name ? { botName: name, botId: 'bot_1' } : null,
              ownerClaimCode: autoBoundOwner ? null : { code: 'BIND123', expiresAt: '2030-01-01T00:00:00.000Z' },
              config: {
                domain,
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
              autoBoundOwner,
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
      expect(container.querySelector<HTMLButtonElement>('.om-channel-disclosure-toggle')?.disabled).toBe(true);
      expect(container.querySelector<HTMLButtonElement>('.om-channel-region-segmented button')?.disabled).toBe(true);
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
      const guide = container.querySelector('.om-channel-start-guide');
      if (!autoBoundOwner) {
        expect(guide).toBeNull();
        expect(container.textContent).toContain('BIND123');
        expect(container.textContent).toContain('Link your Feishu account as owner');
        expect(container.textContent).toContain('Do not share it.');
        return;
      }
      const link = guide?.querySelector('a');
      if (appId.includes('*')) {
        expect(link).toBeNull();
        expect(guide?.textContent).toContain('Search for “Odi Feishu Bot” in Feishu');
      } else {
        const host = domain === 'lark' ? 'applink.larksuite.com' : 'applink.feishu.cn';
        expect(link?.getAttribute('href')).toBe(`https://${host}/client/bot/open?appId=${appId}`);
        expect(link?.textContent).toContain(domain === 'lark' ? 'Open Lark' : 'Open Feishu');
        expect(guide?.textContent).toContain(name ? 'Send your first message to “Odi Feishu Bot”' : 'Open your new bot in Lark');
      }
      expect(guide?.textContent).not.toContain('Odi Quick Bot');
      expect(writeText).not.toHaveBeenCalled();
      await act(async () => guide!.querySelector<HTMLButtonElement>('button')!.click());
      expect(writeText).toHaveBeenCalledWith('Storyboard and create a 15-second product promo video');
      expect(guide?.querySelector('p')?.textContent).toBe(writeText.mock.calls[0]?.at(0));
      await act(async () => guide!.querySelector<HTMLButtonElement>('[aria-label="Dismiss card"]')!.click());
      expect(container.querySelector('.om-channel-start-guide')).toBeNull();
      expect(container.textContent).toContain('Odi Quick Bot');
    } finally {
      vi.useRealTimers();
    }
  });
});
