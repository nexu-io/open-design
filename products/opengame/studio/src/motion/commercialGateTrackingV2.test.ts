import { beforeEach, describe, expect, it, vi } from 'vitest';

const v2 = vi.hoisted(() => ({ viewed: vi.fn(), clicked: vi.fn() }));
vi.mock('./trackingV2', async importOriginal => ({
  ...(await importOriginal<typeof import('./trackingV2')>()),
  trackV2ElementViewed: v2.viewed,
  trackV2ElementClicked: v2.clicked,
}));

import { reportAgentGateClickV2, reportAgentGateViewV2 } from './pageTracking';
import { reportHubPromoPillViewV2 } from './exploreTracking';

const ENTRY = '11111111-2222-4333-8444-555555555555';

describe('commercialization gate tracking v2', () => {
  beforeEach(() => { v2.viewed.mockClear(); v2.clicked.mockClear(); });

  it('reports an Agent gate card exposure under its normalized hook with the card entry_id', () => {
    reportAgentGateViewV2('failure_card_concurrency', ENTRY);
    expect(v2.viewed).toHaveBeenCalledExactlyOnceWith(
      { page: 'chat', area: 'entitlement_gate', element: 'gate', hook_id: 'plan_tier_gate', entry_id: ENTRY },
      { studio: 'game', viewKey: ENTRY },
    );
  });

  it.each([
    ['start_sign_in', 'studio_generate', {}, { element: 'sign_in', hook_id: 'onboarding_signin' }],
    ['open_pricing', 'studio_free_gate', {}, { element: 'upgrade', nav_target: 'pricing', hook_id: 'free_limit_gate' }],
    ['open_pricing', 'failure_card_topup', { recharge: true }, { element: 'recharge', hook_id: 'insufficient_balance_gate' }],
    ['view_running_tasks', 'failure_card_concurrency', {}, { element: 'cta_secondary', option_value: 'view_running_tasks', hook_id: 'plan_tier_gate' }],
    ['view_billing', 'failure_card_billing_attention', {}, { element: 'manage_subscription', hook_id: 'insufficient_balance_gate' }],
  ] as const)('maps a %s click on %s to its v2 element', (element, hookId, options, expected) => {
    reportAgentGateClickV2(element, hookId, ENTRY, options);
    expect(v2.clicked).toHaveBeenCalledExactlyOnceWith(
      { page: 'chat', area: 'entitlement_gate', entry_id: ENTRY, ...expected },
      { studio: 'game' },
    );
  });

  it('reports the model hub campaign pill exposure as a campaign_cta banner', () => {
    reportHubPromoPillViewV2('nano-banana', ENTRY);
    expect(v2.viewed).toHaveBeenCalledExactlyOnceWith(
      { page: 'explore', area: 'hub_header', element: 'banner', hook_id: 'campaign_cta', entry_id: ENTRY },
      { viewKey: 'nano_banana_11111111_2222_4333_8444_555555555555' },
    );
  });
});
