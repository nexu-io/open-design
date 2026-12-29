// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config.ts';
import {
  clearV2ActivePageContext,
  configureTrackingV2,
  flushTrackingV2,
  resetTrackingV2ForTests,
  syncV2ActivePageContext,
  trackV2ElementClicked,
  trackV2ElementViewed,
  trackV2SearchFinished,
} from './trackingV2';

type SentEvent = { event_name: string; studio: string; work_type: string; properties: Record<string, unknown> };

function runtimeConfig() {
  return buildBrowserTrackingRuntimeConfig({
    posthogEnabled: true,
    allowlistEnabled: true,
    protocol: 'v2',
    env: 'test',
    surface: 'cloud_web',
    appVersion: '2.0.0',
    appCommit: '1234567',
    testRunId: '55555555-5555-4555-8555-555555555555',
  });
}

describe('Tracking v2 client studio attribution', () => {
  let sent: SentEvent[];

  beforeEach(() => {
    resetTrackingV2ForTests();
    Object.defineProperty(navigator, 'doNotTrack', { value: '0', configurable: true });
    sent = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { events?: SentEvent[] };
        sent.push(...(body.events ?? []));
        return Response.json({ ok: true });
      }),
    );
    configureTrackingV2(runtimeConfig());
  });

  afterEach(() => {
    resetTrackingV2ForTests();
    vi.unstubAllGlobals();
  });

  it('inherits missing studio and work type only for events on the active page', async () => {
    syncV2ActivePageContext({ page: 'studio', scene: 'game', studio: 'game', workType: 'game' });
    expect(trackV2ElementClicked({ page: 'studio', area: 'studio_toolbar', element: 'export' })).toBe('queued');
    expect(trackV2ElementViewed({ page: 'studio', area: 'studio_toolbar', element: 'publish' })).toBe('queued');
    // An explicit studio, including `none`, always wins.
    expect(
      trackV2ElementClicked({ page: 'studio', area: 'studio_toolbar', element: 'share' }, { studio: 'none' }),
    ).toBe('queued');
    // Events that name another page keep their own (missing) studio.
    expect(trackV2ElementClicked({ page: 'explore', area: 'header', element: 'pricing_entry' })).toBe('queued');
    await flushTrackingV2();

    const byElement = new Map(sent.map(event => [event.properties.element, event]));
    expect(byElement.get('export')).toMatchObject({ studio: 'game', work_type: 'game' });
    expect(byElement.get('publish')).toMatchObject({ studio: 'game', work_type: 'game' });
    expect(byElement.get('share')).toMatchObject({ studio: 'none', work_type: 'game' });
    expect(byElement.get('pricing_entry')).toMatchObject({ studio: 'none', work_type: 'none' });
  });

  it('uses the current work type for searches across studio switches and clears it on exit', async () => {
    const search = () => trackV2SearchFinished({
      search_id: crypto.randomUUID(),
      search_scope: 'work',
      query_text: 'puzzle',
      result_count: 3,
      duration_ms: 45,
    });
    syncV2ActivePageContext({ page: 'studio', studio: 'super_agent', workType: 'website' });
    search();
    syncV2ActivePageContext({ page: 'studio', studio: 'design', workType: 'design' });
    search();
    clearV2ActivePageContext();
    search();
    await flushTrackingV2();

    expect(sent.map(event => event.work_type)).toEqual(['website', 'design', 'none']);
  });

  it('preserves explicit work types including none', async () => {
    syncV2ActivePageContext({ page: 'studio', studio: 'game', workType: 'game' });
    const element = { page: 'studio', area: 'studio_toolbar', element: 'export' } as const;
    trackV2ElementClicked(element, { workType: 'prototype' });
    trackV2ElementClicked(element, { workType: 'none' });
    await flushTrackingV2();

    expect(sent.map(event => event.work_type)).toEqual(['prototype', 'none']);
  });

  it('keeps platform routes on studio=none', async () => {
    syncV2ActivePageContext({ page: 'explore', scene: 'gallery', studio: 'none', workType: 'none' });
    expect(trackV2ElementClicked({ page: 'explore', area: 'header', element: 'pricing_entry' })).toBe('queued');
    await flushTrackingV2();
    expect(sent[0]?.studio).toBe('none');
  });
});
