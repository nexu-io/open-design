import { describe, expect, it, vi } from 'vitest';
import { entitlementHookIds } from '../../../tracking/events.ts';
import { V2_AREAS, V2_ELEMENTS, V2_HOOK_IDS, V2_NAV_TARGETS, V2_PAGES } from '../../../tracking/v2/enums.ts';

// Only the transport is replaced, to read the payloads; the v2 dictionary itself is the real one.
const v2 = vi.hoisted(() => ({ viewed: vi.fn(), clicked: vi.fn() }));
vi.mock('./trackingV2', async importOriginal => ({
  ...(await importOriginal<typeof import('./trackingV2')>()),
  trackV2ElementViewed: v2.viewed,
  trackV2ElementClicked: v2.clicked,
}));

import { reportAgentGateClickV2, reportAgentGateViewV2 } from './pageTracking';
import { reportHubClick, reportHubPromoPillViewV2 } from './exploreTracking';
import { YEAR_END_V2, reportYearEndClickV2, reportYearEndViewV2, type YearEndV2Entry } from './yearEndTracking';

const ENTRY = '11111111-2222-4333-8444-555555555555';
const has = (list: readonly string[], value: unknown) => typeof value === 'string' && list.includes(value);

function expectInDictionary(props: Record<string, unknown>) {
  expect(has(V2_PAGES, props.page), `page ${String(props.page)}`).toBe(true);
  expect(has(V2_AREAS, props.area), `area ${String(props.area)}`).toBe(true);
  expect(has(V2_ELEMENTS, props.element), `element ${String(props.element)}`).toBe(true);
  expect(has(V2_HOOK_IDS, props.hook_id), `hook_id ${String(props.hook_id)}`).toBe(true);
  if (props.nav_target !== undefined) expect(has(V2_NAV_TARGETS, props.nav_target), `nav_target ${String(props.nav_target)}`).toBe(true);
}

describe('Year-End commercialization v2 payloads use registered dictionary values', () => {
  it.each(entitlementHookIds)('Agent gate card view and every click for hook %s', hookId => {
    v2.viewed.mockClear(); v2.clicked.mockClear();
    reportAgentGateViewV2(hookId, ENTRY);
    for (const element of ['start_sign_in', 'open_pricing', 'view_running_tasks', 'view_billing'] as const) reportAgentGateClickV2(element, hookId, ENTRY);
    reportAgentGateClickV2('open_pricing', hookId, ENTRY, { recharge: true });
    const payloads = [...v2.viewed.mock.calls, ...v2.clicked.mock.calls].map(([props]) => props as Record<string, unknown>);
    expect(payloads).toHaveLength(6);
    payloads.forEach(expectInDictionary);
  });

  it('model hub campaign pill view and claim click', () => {
    v2.viewed.mockClear(); v2.clicked.mockClear();
    reportHubPromoPillViewV2('seedance-2-5', ENTRY);
    reportHubClick('seedance-2-5', 'hub_header', 'claim_offer', { hookId: 'model_hub_bf_pill', entryId: ENTRY });
    expectInDictionary(v2.viewed.mock.calls[0]![0] as Record<string, unknown>);
    const click = v2.clicked.mock.calls[0]![0] as Record<string, unknown>;
    expectInDictionary(click);
    expect(click).toMatchObject({ area: 'hub_header', element: 'cta_primary', hook_id: 'campaign_cta', entry_id: ENTRY });
  });

  // Touchpoints 02/04/05/06/08/09: every Year-End entry's v2 exposure and click on the pages it is shown on.
  const YEAR_END_PAGES: Record<YearEndV2Entry, readonly ('explore' | 'studio' | 'chat' | 'home' | 'settings')[]> = {
    pricing_entry: ['explore', 'studio', 'home', 'settings'],
    sidebar_card: ['explore', 'studio', 'home', 'settings'],
    account_menu: ['explore', 'studio', 'home', 'settings'],
    media_picker_footer: ['studio'],
    media_picker_locked: ['studio'],
    agent_picker_bar: ['home', 'chat', 'studio'],
    resolution_hint: ['studio'],
    build_wait_strip: ['studio'],
  };
  it.each(Object.keys(YEAR_END_V2) as YearEndV2Entry[])('Year-End %s view and click', entry => {
    for (const page of YEAR_END_PAGES[entry]) {
      v2.viewed.mockClear(); v2.clicked.mockClear();
      reportYearEndViewV2(entry, page, ENTRY);
      reportYearEndClickV2(entry, page, ENTRY);
      const view = v2.viewed.mock.calls[0]![0] as Record<string, unknown>;
      const click = v2.clicked.mock.calls[0]![0] as Record<string, unknown>;
      expectInDictionary(view);
      expectInDictionary(click);
      // Exposure and click pair on the same placement and entry; v2 carries no campaign_id.
      for (const key of ['page', 'area', 'element', 'hook_id', 'entry_id'] as const) expect(click[key]).toBe(view[key]);
      expect(view.entry_id).toBe(ENTRY);
      expect(view).not.toHaveProperty('campaign_id');
      expect(click).not.toHaveProperty('campaign_id');
      // Exposures are deduplicated per entry, so each shown entry is one element_viewed.
      expect(v2.viewed.mock.calls[0]![1]).toMatchObject({ viewKey: ENTRY });
    }
  });

  it('Year-End Pricing CTAs navigate to Pricing; the resolution hint opens its gate instead', () => {
    for (const [entry, spec] of Object.entries(YEAR_END_V2)) {
      expect((spec as { nav_target?: string }).nav_target, entry).toBe(entry === 'resolution_hint' ? undefined : 'pricing');
    }
    expect(YEAR_END_V2.media_picker_locked.hook_id).toBe('plan_tier_gate');
    expect(YEAR_END_V2.resolution_hint.hook_id).toBe('plan_tier_gate');
  });
});
