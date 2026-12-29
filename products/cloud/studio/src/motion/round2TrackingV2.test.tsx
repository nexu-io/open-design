// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config';
import {
  configureTrackingV2,
  flushTrackingV2,
  resetTrackingV2ForTests,
} from './trackingV2';
import {
  reportAdsClick,
  reportAdsRecreateModalShown,
} from '../scenario/adsTracking';

describe('Round-2 Tracking v2 coverage (Ads, onboarding, templates & navigation)', () => {
  const sentPackets: Array<{ event_name: string; studio: string; work_type: string; properties: Record<string, unknown> }> = [];

  beforeEach(() => {
    sentPackets.length = 0;
    resetTrackingV2ForTests();
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && init.body) {
        const parsed = JSON.parse(String(init.body)) as { events?: typeof sentPackets };
        if (Array.isArray(parsed.events)) sentPackets.push(...parsed.events);
      }
      return Response.json({ accepted: true });
    }));
    configureTrackingV2(buildBrowserTrackingRuntimeConfig({
      protocol: 'v2',
      posthogEnabled: true,
      allowlistEnabled: true,
      locked: false,
      reason: null,
      tracert: null,
      env: 'test',
      surface: 'cloud_web',
    }));
  });

  afterEach(() => {
    resetTrackingV2ForTests();
    vi.unstubAllGlobals();
  });

  it('bridges Ads Studio recreate modal view and template clicks to v2 events without duplicating page_viewed', async () => {
    reportAdsRecreateModalShown('ad_tpl_coffee_01', { modality: 'image' });
    reportAdsClick('ads_templates', 'open_template', {
      templateId: 'ad_tpl_coffee_01',
      filterValue: 'product-launch',
      modality: 'video',
      position: 2,
    });

    await flushTrackingV2();

    expect(sentPackets.some(p => p.event_name === 'page_viewed')).toBe(false);
    expect(sentPackets.some(p =>
      p.event_name === 'element_viewed'
      && p.studio === 'motion'
      && p.work_type === 'design'
      && p.properties.area === 'template_detail'
      && p.properties.element === 'detail'
      && p.properties.template_id === 'ad_tpl_coffee_01',
    )).toBe(true);
    expect(sentPackets.some(p =>
      p.event_name === 'element_clicked'
      && p.studio === 'motion'
      && p.work_type === 'motion'
      && p.properties.area === 'template_library'
      && p.properties.element === 'open_template'
      && p.properties.template_id === 'ad_tpl_coffee_01'
      && p.properties.option_value === 'product_launch'
      && p.properties.position === 3,
    )).toBe(true);
  });
});
