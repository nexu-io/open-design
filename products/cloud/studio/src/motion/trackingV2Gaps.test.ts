// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config.ts';
import { resolveV2PageArrival } from '../router/routeRegistry';
import {
  reportCommandPaletteAskAgent,
  reportCommandPaletteOpened,
  reportCommandPaletteScope,
  reportCommandPaletteSearch,
  reportCommandPaletteSelect,
  reportCommandPaletteTopic,
} from './pageTracking';
import { reportCardShown, reportRelatedCardShown } from './templateLibraryTracking';
import { resetMotionTrackingForTests } from './tracking';
import { resetMotionTrackingIdentity, syncMotionTrackingIdentity } from './trackingIdentity';
import {
  clearV2ActivePageContext,
  configureTrackingV2,
  flushTrackingV2,
  resetTrackingV2ForTests,
  syncV2ActivePageContext,
  trackV2PageViewed,
  trackingV2PendingCount,
} from './trackingV2';
import { readWorkspacePage } from './workspacePageRouting';

function v2RuntimeConfig() {
  return buildBrowserTrackingRuntimeConfig({
    protocol: 'v2',
    posthogEnabled: true,
    env: 'test',
    appVersion: '2.0.0',
    appCommit: '1234567',
    testRunId: '55555555-5555-4555-8555-555555555555',
  });
}

describe('Tracking v2 Create home flush, route attribution, and Command Palette gaps', () => {
  beforeEach(() => {
    resetMotionTrackingIdentity();
    resetMotionTrackingForTests();
    resetTrackingV2ForTests();
  });

  afterEach(() => {
    clearV2ActivePageContext();
    resetTrackingV2ForTests();
    resetMotionTrackingIdentity();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('resolves /plugins to explore/plugins platform page', () => {
    expect(
      resolveV2PageArrival(readWorkspacePage('', '', '/plugins'), {
        templatesPage: false,
        standaloneMcp: false,
      }),
    ).toMatchObject({
      page: 'explore',
      scene: 'plugins',
      studio: 'none',
      workType: 'none',
      arrivalKey: 'explore:plugins',
    });
  });

  it('emits distinct Game Studio page_viewed arrivals when switching /agent?mode=game across base, news, and templates views', async () => {
    const events: Array<{ event_name: string; studio: string; work_type: string; properties: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { events?: typeof events };
        events.push(...(body.events ?? []));
        return new Response(JSON.stringify({ ok: true }), { status: 202 });
      }),
    );
    configureTrackingV2(v2RuntimeConfig(), { endpoint: '/tracking-test' });
    syncMotionTrackingIdentity({ signedIn: true, accountId: 'acct-1' });

    const ctx = { templatesPage: false, standaloneMcp: false };
    const urls = ['?mode=game', '?mode=game&view=news', '?mode=game&view=news', '?mode=game&view=templates'] as const;
    const statuses = urls.map(search => {
      const arrival = resolveV2PageArrival(readWorkspacePage(search, '', '/agent'), ctx)!;
      return trackV2PageViewed(
        { page: arrival.page, ...(arrival.scene ? { scene: arrival.scene } : {}) },
        { studio: arrival.studio, workType: arrival.workType, arrivalKey: arrival.arrivalKey },
      );
    });

    expect(statuses).toEqual(['queued', 'queued', 'duplicate', 'queued']);
    await flushTrackingV2();
    expect(events.map(e => ({ studio: e.studio, work_type: e.work_type, page: e.properties.page, scene: e.properties.scene }))).toEqual([
      { studio: 'game', work_type: 'game', page: 'studio', scene: 'game' },
      { studio: 'game', work_type: 'game', page: 'studio', scene: 'community' },
      { studio: 'game', work_type: 'game', page: 'studio', scene: 'templates' },
    ]);
  });

  it('flushes guest Create Home page_viewed arrivals immediately while keeping signed-in and non-home arrivals debounced', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    configureTrackingV2(v2RuntimeConfig(), { endpoint: '/tracking-test' });
    syncMotionTrackingIdentity({ signedIn: false });

    expect(
      trackV2PageViewed(
        { page: 'home', scene: 'composer' },
        { studio: 'super_agent', workType: 'none', arrivalKey: 'home:agent' },
      ),
    ).toBe('queued');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await flushTrackingV2();
    const body = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body)) as {
      events: Array<{ event_name: string; studio: string; properties: Record<string, unknown> }>;
    };
    expect(body.events).toHaveLength(1);
    expect(body.events[0]).toMatchObject({
      event_name: 'page_viewed',
      studio: 'super_agent',
      properties: { page: 'home', scene: 'composer' },
    });

    // Non-home guest arrivals remain debounced instead of flushing immediately.
    fetchMock.mockClear();
    expect(
      trackV2PageViewed(
        { page: 'studio', scene: 'game' },
        { studio: 'game', workType: 'game', arrivalKey: 'studio:agent:game' },
      ),
    ).toBe('queued');
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(trackingV2PendingCount()).toBe(1);

    // Signed-in Create Home arrivals also remain debounced.
    await flushTrackingV2();
    fetchMock.mockClear();
    syncMotionTrackingIdentity({ signedIn: true, accountId: 'acct-1' });
    clearV2ActivePageContext();
    expect(
      trackV2PageViewed(
        { page: 'home', scene: 'composer' },
        { studio: 'super_agent', workType: 'none', arrivalKey: 'home:agent' },
      ),
    ).toBe('queued');
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(trackingV2PendingCount()).toBe(1);
  });

  it('attributes Command Palette v2 events to the active page context and falls back to studio when unset', async () => {
    const events: Array<{ event_name: string; studio: string; properties: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { events?: typeof events };
        events.push(...(body.events ?? []));
        return new Response(JSON.stringify({ ok: true }), { status: 202 });
      }),
    );
    configureTrackingV2(v2RuntimeConfig(), { endpoint: '/tracking-test' });
    syncMotionTrackingIdentity({ signedIn: true, accountId: 'acct-1' });

    syncV2ActivePageContext({
      page: 'home',
      scene: 'composer',
      studio: 'super_agent',
      workType: 'none',
    });
    reportCommandPaletteOpened('keyboard');
    reportCommandPaletteSearch('11111111-2222-4333-8444-555555555555', 'arcade', 4, 'templates');
    reportCommandPaletteScope('templates', 4);
    reportCommandPaletteSelect(
      { kind: 'design-template', id: 'tpl-landing-1' },
      1,
      'templates',
      '11111111-2222-4333-8444-555555555555',
      'open',
      'pointer',
    );
    reportCommandPaletteTopic('11111111-2222-4333-8444-555555555555');
    reportCommandPaletteAskAgent('11111111-2222-4333-8444-555555555555');

    clearV2ActivePageContext();
    reportCommandPaletteOpened('pointer');

    await flushTrackingV2();
    const homeEvents = events.filter(
      e => e.properties.area === 'command_palette' && e.properties.page === 'home',
    );
    expect(homeEvents).toHaveLength(6);
    for (const ev of homeEvents) {
      expect(ev.studio).toBe('super_agent');
      expect(ev.properties.scene).toBe('composer');
    }
    expect(events.find(e => e.event_name === 'search_finished')).toMatchObject({
      studio: 'super_agent',
      properties: { search_scope: 'template', query_text: 'arcade', result_count: 4 },
    });
    expect(
      events.find(
        e => e.event_name === 'element_clicked' && e.properties.element === 'open_palette' && e.properties.option_value === 'pointer',
      ),
    ).toMatchObject({
      properties: { page: 'studio', area: 'command_palette', element: 'open_palette', option_value: 'pointer' },
    });
  });

  it('emits v2 card-level element_viewed with template_id and position for catalog and related template cards (deduped per visit)', async () => {
    const events: Array<{ event_name: string; studio: string; work_type: string; properties: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { events?: typeof events };
        events.push(...(body.events ?? []));
        return new Response(JSON.stringify({ ok: true }), { status: 202 });
      }),
    );
    configureTrackingV2(v2RuntimeConfig(), { endpoint: '/tracking-test' });
    syncMotionTrackingIdentity({ signedIn: true, accountId: 'acct-tpl-1' });

    const template = {
      id: 'kinetic-type-intro',
      title: 'Kinetic Intro',
      description: '',
      tags: [],
      previewUrl: '/preview.mp4',
    };
    const sourceTemplate = {
      id: 'product-launch-hero',
      title: 'Product Launch Hero',
      description: '',
      tags: [],
      previewUrl: '/source.mp4',
    };

    reportCardShown(template, 3, { sort: 'recommended', filterCount: 0 });
    reportCardShown(template, 3, { sort: 'recommended', filterCount: 0 }); // deduped within same visit
    reportRelatedCardShown(template, 2, sourceTemplate, undefined);
    reportRelatedCardShown(template, 2, sourceTemplate, undefined); // deduped within same visit

    await flushTrackingV2();
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      event_name: 'element_viewed',
      studio: 'motion',
      work_type: 'motion',
      properties: {
        page: 'explore',
        area: 'template_library',
        element: 'card',
        template_id: 'kinetic-type-intro',
        position: 3,
      },
    });
    expect(events[1]).toMatchObject({
      event_name: 'element_viewed',
      studio: 'motion',
      work_type: 'motion',
      properties: {
        page: 'template_detail',
        area: 'template_library',
        element: 'card',
        template_id: 'kinetic-type-intro',
        position: 2,
      },
    });
  });
});
