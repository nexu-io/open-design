// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config';
import { configureTrackingV2, resetTrackingV2ForTests, setTrackingV2Enabled } from '../motion/trackingV2';
import { clearSuperAgentCache, createSuperAgentChat } from './superAgentClient';

afterEach(() => {
  vi.unstubAllGlobals();
  clearSuperAgentCache();
  document.cookie = 'od_last_touch=; Path=/; Max-Age=0';
  document.cookie = 'od_first_touch=; Path=/; Max-Age=0';
  resetTrackingV2ForTests();
});

describe('createSuperAgentChat share referral attribution (OPEND-9857)', () => {
  it('forwards od_ref_share query and od_last_touch cookie as refShareId when v2 tracking is active', async () => {
    const originalUrl = window.location.href;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      Response.json({
        conversation: {
          id: 'chat_1',
          title: 'New conversation',
          engine: 'codex',
          permissionMode: 'auto',
          createdAt: 1,
          updatedAt: 1,
          state: 'idle',
          messages: [],
          artifacts: [],
          approvals: [],
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    configureTrackingV2(
      buildBrowserTrackingRuntimeConfig({
        protocol: 'v2',
        posthogEnabled: true,
        allowlistEnabled: true,
        env: 'test',
      }),
    );
    try {
      // 1. Direct landing from share shell CTA (?mode=game&od_ref_share=...)
      window.history.replaceState(null, '', '/agent?mode=game&od_ref_share=share_from_cta');
      await createSuperAgentChat({ intent: 'game' });

      // 2. After login redirect (query cleared, 30-day od_last_touch cookie persists)
      window.history.replaceState(null, '', '/agent');
      document.cookie = `od_last_touch=${encodeURIComponent(JSON.stringify({ ref_share_id: 'share_from_cookie' }))}; Path=/`;
      await createSuperAgentChat({ intent: 'game' });

      // 3. Tracking disabled -> no refShareId injected
      setTrackingV2Enabled(false);
      await createSuperAgentChat({ intent: 'game' });

      const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
      expect(bodies).toEqual([
        { intent: 'game', refShareId: 'share_from_cta' },
        { intent: 'game', refShareId: 'share_from_cookie' },
        { intent: 'game' },
      ]);
    } finally {
      window.history.replaceState(null, '', originalUrl);
    }
  });
});
