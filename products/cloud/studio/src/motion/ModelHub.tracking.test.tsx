// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { validProperties } from '../../../tracking/core.ts';
import { studioEvents } from '../../../tracking/events.ts';

const sent: { event: string; properties: Record<string, unknown> }[] = [];
let accountSummaryMock: { account: { state: string } | null; error: boolean } = { account: { state: 'signed-out' }, error: false };
vi.mock('./tracking', () => ({ trackMotion: vi.fn(async (event: string, properties: Record<string, unknown>) => { sent.push({ event, properties }); return 'queued'; }) }));
vi.mock('./AccountSettings', () => ({ useAccountSummary: () => accountSummaryMock }));
vi.mock('./useMediaCatalog', () => ({ useMediaCatalog: () => ({ catalog: { models: [], status: { providers: [{ id: 'gemini', label: 'Gemini', available: false }] } }, failed: false, retry: () => {} }) }));
const { ModelHub, resetModelHubCaseImpressions } = await import('./ModelHub');
const { I18nProvider } = await import('../i18n/I18n');
const { findModelHub } = await import('./modelHubs');
const { attributedEntryId, buildPlacementId } = await import('../../../shared/product-identity');
await (await import('./reporting')).loadReportingTransport();

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, container: HTMLDivElement;
const of = (event: string) => sent.filter(row => row.event === event);
const cardViews = () => of('surface_view').filter(row => row.properties.element === 'card');
const clicks = () => of('ui_click').map(row => row.properties);
const button = (label: string, scope: ParentNode = document) => [...scope.querySelectorAll<HTMLButtonElement>('button')]
  .find(node => node.getAttribute('aria-label') === label || node.textContent?.trim() === label)!;
beforeEach(() => {
  sent.length = 0;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ state: 'signed-in', plan: 'pro', connections: [] }));
  accountSummaryMock = { account: { state: 'signed-out' }, error: false };
  resetModelHubCaseImpressions();
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute('open'); };
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => {}) } });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.restoreAllMocks(); });

it('reports one hub view and its hero, filter, video and detail actions by id only', async () => {
  const hub = findModelHub('gemini-4')!;
  await act(async () => root.render(<I18nProvider initialLocale="en"><ModelHub id="gemini-4" hasProject onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onSettings={() => {}} /></I18nProvider>));
  expect(of('page_view').map(row => row.properties)).toEqual([expect.objectContaining({ page_name: 'model_hub', hub_id: 'gemini-4', signed_in: false, has_project: true })]);

  await act(async () => button('Connect MCP', container.querySelector('.om-model-hub-hero')!).click());
  expect(clicks().at(-1)).toMatchObject({ page_name: 'model_hub', area: 'hub_hero', element: 'manage_connection', hub_id: 'gemini-4', signed_in: false });

  const filters = container.querySelectorAll<HTMLButtonElement>('.om-hub-video-filters button');
  await act(async () => filters[1].click());
  expect(clicks().at(-1)).toMatchObject({ area: 'hub_videos', element: 'filter_option', filter_value: expect.stringMatching(/^[a-z0-9-]+$/) });

  const cover = container.querySelector<HTMLButtonElement>('.om-hub-video .om-gallery-cover')!;
  await act(async () => cover.click());
  expect(clicks().at(-1)).toMatchObject({ area: 'hub_videos', element: 'open_detail', hub_video_id: expect.stringMatching(/^[a-z0-9-]+$/i), position: 1, signed_in: false });
  const dialog = document.querySelector<HTMLElement>('.om-hub-video-detail')!;
  await act(async () => button('Recreate this template', dialog).click());
  expect(clicks().at(-1)).toMatchObject({ area: 'hub_video_detail', element: 'start_use', template_action: 'recreate' });
  await act(async () => button('Next template', dialog).click());
  expect(clicks().at(-1)).toMatchObject({ area: 'hub_video_detail', element: 'detail_next' });
  await act(async () => button('Close template preview', dialog).click());
  expect(clicks().at(-1)).toMatchObject({ area: 'hub_video_detail', element: 'close_detail' });

  await act(async () => root.render(<I18nProvider initialLocale="en"><ModelHub id="seedance-2-5" hasProject onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onSettings={() => {}} /></I18nProvider>));
  expect(of('page_view').map(row => row.properties.hub_id)).toEqual(['gemini-4', 'seedance-2-5']);

  for (const row of sent) expect(validProperties(studioEvents, row.event, row.properties), JSON.stringify(row)).toBe(true);
  // Video titles, creators and post links never leave the browser.
  const text = JSON.stringify(sent);
  for (const video of hub.videos.slice(0, 5)) {
    expect(text).not.toContain(video.title);
    expect(text).not.toContain(video.post);
  }
});

it('keeps the Seedance 2.6 gallery origin on both start_use and the Studio draft', async () => {
  const id = 'seedance-2-6';
  // The campaign catalog ships independently. Use a single existing video case on older branches.
  if (!findModelHub(id)) {
    const existing = findModelHub('seedance-2-5')!;
    const fixture = { ...existing, id, cases: [{ ...existing.cases![0], id: 'sd26-example' }] };
    vi.spyOn(await import('./modelHubs'), 'findModelHub').mockImplementation(key => key === id ? fixture : findModelHub(key));
  }
  const onScene = vi.fn();
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <ModelHub id={id} hasProject onExplore={vi.fn()} onProvider={vi.fn()} onModel={vi.fn()} onUse={vi.fn()} onScene={onScene} onSettings={vi.fn()} />
    </I18nProvider>,
  ));
  const card = container.querySelector<HTMLElement>('.om-hub-showcase-card[data-template-id]')!;
  const templateId = card.dataset.templateId;
  const checkOrigin = (origin: 'card' | 'detail') => {
    expect(clicks().at(-1)).toMatchObject({ element: 'start_use', hub_id: id, template_id: templateId, remix_source: origin });
    expect(onScene.mock.calls.at(-1)?.[1].source).toMatchObject({ hubId: id, templateId, remixSource: origin });
  };
  await act(async () => card.querySelector<HTMLButtonElement>('.om-hub-showcase-cta')!.click());
  checkOrigin('card');
  await act(async () => card.querySelector<HTMLButtonElement>('.om-hub-showcase-open')!.click());
  await act(async () => document.querySelector<HTMLButtonElement>('.om-hub-lightbox-cta')!.click());
  checkOrigin('detail');
  expect(clicks().filter(event => event.element === 'start_use')).toHaveLength(2);
});

it('reports showcase card impressions, promo pill attribution, category filter, open_detail, copy_prompt status, and start_use with template source handoff', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(Date.parse('2026-12-15T12:00:00+08:00'));

  type ObserverCallback = (entries: IntersectionObserverEntry[]) => void;
  let observerCb: ObserverCallback | undefined;
  const observed: Element[] = [];
  class MockIntersectionObserver {
    constructor(cb: ObserverCallback) { observerCb = cb; }
    observe(el: Element) { observed.push(el); }
    disconnect() {}
  }
  const origIO = globalThis.IntersectionObserver;
  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);

  const onScene = vi.fn();
  const hub = findModelHub('seedance-2-5')!;
  const firstCase = hub.cases![0];
  try {
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <ModelHub id="seedance-2-5" hasProject onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onScene={onScene} onSettings={() => {}} />
      </I18nProvider>,
    ));

    // 1. Qualified card impression (>= 50% visible for 1 unbroken second, once per result set)
    const firstCard = container.querySelector<HTMLElement>(`.om-hub-showcase-card[data-template-id="${firstCase.id}"]`)!;
    expect(firstCard).not.toBeNull();
    expect(observed).toContain(firstCard);
    act(() => {
      observerCb?.([{ target: firstCard, isIntersecting: true, intersectionRatio: 0.6 } as IntersectionObserverEntry]);
    });
    act(() => { vi.advanceTimersByTime(999); });
    expect(cardViews()).toHaveLength(0);
    act(() => { vi.advanceTimersByTime(1); });
    expect(cardViews()).toEqual([
      {
        event: 'surface_view',
        properties: {
          page_name: 'model_hub',
          area: 'hub_videos',
          element: 'card',
          hub_id: 'seedance-2-5',
          template_id: firstCase.id,
          position: 1,
          signed_in: false,
          filter_value: 'all',
        },
      },
    ]);
    // Re-entering viewport in the same result set does not double-count
    act(() => {
      observerCb?.([{ target: firstCard, isIntersecting: false, intersectionRatio: 0 } as IntersectionObserverEntry]);
      observerCb?.([{ target: firstCard, isIntersecting: true, intersectionRatio: 0.8 } as IntersectionObserverEntry]);
      vi.advanceTimersByTime(1500);
    });
    expect(cardViews()).toHaveLength(1);

    // The pricing visit joins to the same hub impression and click, including on product-prefixed links.
    const promoPill = container.querySelector<HTMLAnchorElement>('.om-hub-promo-pill')!;
    promoPill.addEventListener('click', event => event.preventDefault());
    const pillUrl = new URL(promoPill.href);
    const banners = of('surface_view').filter(row => row.properties.element === 'banner');
    expect(banners).toHaveLength(1);
    const pillEntryId = String(banners[0].properties.entry_id);
    expect(pillUrl.searchParams.get('od_entry_id')).toBe(attributedEntryId(pillEntryId));
    expect(pillUrl.searchParams.get('od_entry_source')).toBe('model_hub_bf_pill');
    expect(pillUrl.searchParams.get('od_placement_id')).toBe(buildPlacementId('gui', 'studio', 'model_hub', 'all'));
    expect(pillUrl.searchParams.has('utm_medium')).toBe(false);
    await act(async () => { promoPill.click(); });
    expect(clicks().at(-1)).toMatchObject({
      page_name: 'model_hub',
      area: 'hub_header',
      element: 'claim_offer',
      hub_id: 'seedance-2-5',
      campaign_id: 'year_end_2026',
      hook_id: 'model_hub_bf_pill',
      entry_id: pillEntryId,
    });
    await act(async () => window.dispatchEvent(new Event('focus')));
    expect(of('entitlement_refresh_result').at(-1)?.properties).toMatchObject({ hook_id: 'model_hub_bf_pill', entry_id: pillEntryId });

    // 3. Top-right Start Creating stays hub_hero / open_in_studio without template_id
    await act(async () => container.querySelector<HTMLButtonElement>('.om-hub-editorial-cta')!.click());
    expect(clicks().at(-1)).toMatchObject({ page_name: 'model_hub', area: 'hub_hero', element: 'open_in_studio', hub_id: 'seedance-2-5' });
    expect(clicks().at(-1)).not.toHaveProperty('template_id');

    // 4. Card Remix button reports hub_videos / start_use with prompt_edited=false and hands template source to Studio draft
    await act(async () => firstCard.querySelector<HTMLButtonElement>('.om-hub-showcase-cta')!.click());
    expect(clicks().at(-1)).toMatchObject({
      page_name: 'model_hub',
      area: 'hub_videos',
      element: 'start_use',
      hub_id: 'seedance-2-5',
      template_id: firstCase.id,
      position: 1,
      prompt_edited: false,
    });
    expect(onScene.mock.calls.at(-1)?.[1]).toMatchObject({
      source: { hubId: 'seedance-2-5', templateId: firstCase.id, promptEdited: false },
    });

    // 5. Card open_detail + Lightbox copy_prompt (success & failure) + edited start_use
    await act(async () => firstCard.querySelector<HTMLButtonElement>('.om-hub-showcase-open')!.click());
    expect(clicks().at(-1)).toMatchObject({
      page_name: 'model_hub',
      area: 'hub_videos',
      element: 'open_detail',
      hub_id: 'seedance-2-5',
      template_id: firstCase.id,
      position: 1,
      filter_value: 'all',
    });

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    await act(async () => dialog.querySelector<HTMLButtonElement>('.om-hub-lightbox-copy')!.click());
    expect(clicks().at(-1)).toMatchObject({
      page_name: 'model_hub',
      area: 'hub_video_detail',
      element: 'copy_prompt',
      hub_id: 'seedance-2-5',
      template_id: firstCase.id,
      copy_status: 'clipboard_written',
    });

    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'));
    await act(async () => dialog.querySelector<HTMLButtonElement>('.om-hub-lightbox-copy')!.click());
    expect(clicks().at(-1)).toMatchObject({
      page_name: 'model_hub',
      area: 'hub_video_detail',
      element: 'copy_prompt',
      hub_id: 'seedance-2-5',
      template_id: firstCase.id,
      copy_status: 'failed',
    });

    const textarea = dialog.querySelector<HTMLTextAreaElement>('textarea')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(textarea, `${firstCase.prompt} — custom lighting`);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => dialog.querySelector<HTMLButtonElement>('.om-hub-lightbox-cta')!.click());
    expect(clicks().at(-1)).toMatchObject({
      page_name: 'model_hub',
      area: 'hub_video_detail',
      element: 'start_use',
      hub_id: 'seedance-2-5',
      template_id: firstCase.id,
      position: 1,
      prompt_edited: true,
    });
    expect(onScene.mock.calls.at(-1)?.[1]).toMatchObject({
      source: { hubId: 'seedance-2-5', templateId: firstCase.id, promptEdited: true },
    });

    // 6. Category filter tab click reports hub_videos / category_select (ignoring no-op clicks on active tab)
    const tabs = container.querySelectorAll<HTMLButtonElement>('.om-hub-editorial-tab');
    const clicksBeforeTab = clicks().length;
    await act(async () => tabs[0].click());
    expect(clicks().length).toBe(clicksBeforeTab);
    await act(async () => tabs[1].click());
    expect(clicks().at(-1)).toMatchObject({
      page_name: 'model_hub',
      area: 'hub_videos',
      element: 'category_select',
      hub_id: 'seedance-2-5',
      filter_value: expect.stringMatching(/^[a-z0-9-]+$/),
    });

    // Every emitted event passes the closed tracking schema and never leaks titles or prompt text
    for (const row of sent) {
      expect(validProperties(studioEvents, row.event, row.properties), JSON.stringify(row)).toBe(true);
    }
    const serialized = JSON.stringify(sent);
    expect(serialized).not.toContain(firstCase.title);
    expect(serialized).not.toContain(firstCase.prompt);
    expect(serialized).not.toContain('custom lighting');
  } finally {
    vi.stubGlobal('IntersectionObserver', origIO);
    vi.useRealTimers();
  }
});

it('pauses showcase card impression observers while the lightbox is open and deduplicates across remounts', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(Date.parse('2026-12-15T12:00:00+08:00'));

  type ObserverCallback = (entries: IntersectionObserverEntry[]) => void;
  let observerCb: ObserverCallback | undefined;
  let disconnectCount = 0;
  class MockIntersectionObserver {
    constructor(cb: ObserverCallback) { observerCb = cb; }
    observe() {}
    disconnect() { disconnectCount++; }
  }
  const origIO = globalThis.IntersectionObserver;
  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);

  const hub = findModelHub('gpt-image-2-6')!;
  const firstCase = hub.cases![0];
  const secondCase = hub.cases![1];
  try {
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <ModelHub id="gpt-image-2-6" hasProject onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onScene={() => {}} onSettings={() => {}} />
      </I18nProvider>,
    ));

    const firstCard = container.querySelector<HTMLElement>(`.om-hub-showcase-card[data-template-id="${firstCase.id}"]`)!;
    const secondCard = container.querySelector<HTMLElement>(`.om-hub-showcase-card[data-template-id="${secondCase.id}"]`)!;

    // First card completes its 1s impression.
    act(() => {
      observerCb?.([{ target: firstCard, isIntersecting: true, intersectionRatio: 0.7 } as IntersectionObserverEntry]);
      vi.advanceTimersByTime(1000);
    });
    expect(cardViews()).toHaveLength(1);

    // Second card enters view, then lightbox opens before 1s elapses: observer disconnects and timer is cancelled.
    const disconnectsBeforeLightbox = disconnectCount;
    act(() => {
      observerCb?.([{ target: secondCard, isIntersecting: true, intersectionRatio: 0.7 } as IntersectionObserverEntry]);
      vi.advanceTimersByTime(500);
    });
    await act(async () => firstCard.querySelector<HTMLButtonElement>('.om-hub-showcase-open')!.click());
    expect(disconnectCount).toBeGreaterThan(disconnectsBeforeLightbox);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(cardViews()).toHaveLength(1);

    // Unmount and remount (simulating navigating to Studio and pressing Back): first card is not re-reported.
    await act(async () => root.render(null));
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <ModelHub id="gpt-image-2-6" hasProject onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onScene={() => {}} onSettings={() => {}} />
      </I18nProvider>,
    ));
    const remountedFirst = container.querySelector<HTMLElement>(`.om-hub-showcase-card[data-template-id="${firstCase.id}"]`)!;
    act(() => {
      observerCb?.([{ target: remountedFirst, isIntersecting: true, intersectionRatio: 0.9 } as IntersectionObserverEntry]);
      vi.advanceTimersByTime(2000);
    });
    expect(cardViews()).toHaveLength(1);
  } finally {
    vi.stubGlobal('IntersectionObserver', origIO);
    vi.useRealTimers();
  }
});

it('re-subscribes showcase card impressions after a masonry column re-pack and waits until account state is known', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(Date.parse('2026-12-15T12:00:00+08:00'));

  type ObserverCallback = (entries: IntersectionObserverEntry[]) => void;
  let observerCb: ObserverCallback | undefined;
  let observed = new Set<Element>();
  let observerCount = 0;
  class MockIntersectionObserver {
    constructor(cb: ObserverCallback) {
      observerCount++;
      observerCb = cb;
      observed = new Set<Element>();
    }
    observe(el: Element) { observed.add(el); }
    disconnect() {}
  }
  const origIO = globalThis.IntersectionObserver;
  const origInnerWidth = window.innerWidth;
  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);

  const hub = findModelHub('seedance-2-5')!;
  const firstCase = hub.cases![0];
  const secondCase = hub.cases![1];
  try {
    // 1. Account state still loading: observer does not start and no false signed_in:false impression fires.
    accountSummaryMock = { account: null, error: false };
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <ModelHub id="seedance-2-5" hasProject onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onScene={() => {}} onSettings={() => {}} />
      </I18nProvider>,
    ));
    expect(observerCount).toBe(0);
    act(() => { vi.advanceTimersByTime(1500); });
    expect(cardViews()).toHaveLength(0);

    // 2. Account resolves as signed-in: observer attaches and reports signed_in:true.
    accountSummaryMock = { account: { state: 'signed-in' }, error: false };
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <ModelHub id="seedance-2-5" hasProject onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onScene={() => {}} onSettings={() => {}} />
      </I18nProvider>,
    ));
    expect(observerCount).toBe(1);
    const firstCardBefore = container.querySelector<HTMLElement>(`.om-hub-showcase-card[data-template-id="${firstCase.id}"]`)!;
    expect(observed.has(firstCardBefore)).toBe(true);
    act(() => {
      observerCb?.([{ target: firstCardBefore, isIntersecting: true, intersectionRatio: 0.7 } as IntersectionObserverEntry]);
      vi.advanceTimersByTime(1000);
    });
    expect(cardViews()).toEqual([
      expect.objectContaining({
        event: 'surface_view',
        properties: expect.objectContaining({ template_id: firstCase.id, signed_in: true }),
      }),
    ]);

    // 3. Window resizes across masonry breakpoint (4 cols -> 2 cols): DOM card nodes re-mount,
    // observer re-subscribes to the fresh nodes, new card reports, and already-seen card does not double-count.
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 640 });
    await act(async () => { window.dispatchEvent(new Event('resize')); });
    expect(observerCount).toBe(2);
    const firstCardAfter = container.querySelector<HTMLElement>(`.om-hub-showcase-card[data-template-id="${firstCase.id}"]`)!;
    const secondCardAfter = container.querySelector<HTMLElement>(`.om-hub-showcase-card[data-template-id="${secondCase.id}"]`)!;
    expect(observed.has(secondCardAfter)).toBe(true);
    act(() => {
      observerCb?.([
        { target: firstCardAfter, isIntersecting: true, intersectionRatio: 0.8 } as IntersectionObserverEntry,
        { target: secondCardAfter, isIntersecting: true, intersectionRatio: 0.8 } as IntersectionObserverEntry,
      ]);
      vi.advanceTimersByTime(1000);
    });
    expect(cardViews()).toHaveLength(2);
    expect(cardViews()[1]).toMatchObject({
      event: 'surface_view',
      properties: expect.objectContaining({ template_id: secondCase.id, signed_in: true }),
    });
  } finally {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: origInnerWidth });
    vi.stubGlobal('IntersectionObserver', origIO);
    vi.useRealTimers();
  }
});

it('resolves the nearest scrollable ancestor for non-scrolling containers and preserves 1-based position on v2 card impressions and clicks', async () => {
  const { configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests } = await import('./trackingV2');
  const { buildBrowserTrackingRuntimeConfig } = await import('../../../shared/tracking-runtime-config');
  const { useTemplateImpressions } = await import('./useTemplateImpressions');

  const v2Events: Array<{ event_name: string; properties: Record<string, unknown> }> = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { events?: Array<{ event_name: string; properties: Record<string, unknown> }> };
    if (Array.isArray(body.events)) v2Events.push(...body.events);
    return Response.json({ ok: true, accepted: true });
  });
  configureTrackingV2(buildBrowserTrackingRuntimeConfig({
    protocol: 'v2',
    env: 'test',
    surface: 'cloud_web',
    posthogEnabled: true,
    allowlistEnabled: true,
    appVersion: '2.0.0',
    appCommit: '1234567',
    testRunId: '55555555-5555-4555-8555-555555555555',
  }));

  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  const observedRoots: Array<Element | Document | null | undefined> = [];
  type ObserverCallback = (entries: IntersectionObserverEntry[]) => void;
  let observerCb: ObserverCallback | undefined;
  class CapturingIntersectionObserver {
    constructor(cb: ObserverCallback, init?: IntersectionObserverInit) {
      observerCb = cb;
      observedRoots.push(init?.root);
    }
    observe() {}
    disconnect() {}
  }
  const origIO = globalThis.IntersectionObserver;
  vi.stubGlobal('IntersectionObserver', CapturingIntersectionObserver);
  const { useRef } = await import('react');
  function NonScrollingGalleryHarness() {
    const ref = useRef<HTMLElement>(null);
    useTemplateImpressions(ref, 'harness', true, 'harness', () => true, 'data-template-id');
    return (
      <main className="om-explore" style={{ overflowY: 'auto' }}>
        <section ref={ref} style={{ overflowY: 'visible' }}>
          <div data-template-id="card-1" />
        </section>
      </main>
    );
  }

  const hub = findModelHub('seedance-2-5')!;
  const firstCase = hub.cases![0];
  try {
    await act(async () => root.render(<NonScrollingGalleryHarness />));
    const scrollMain = container.querySelector('main.om-explore');
    expect(scrollMain).not.toBeNull();
    expect(observedRoots.at(-1)).toBe(scrollMain);

    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <ModelHub id="seedance-2-5" hasProject onExplore={() => {}} onProvider={() => {}} onModel={() => {}} onUse={() => {}} onScene={() => {}} onSettings={() => {}} />
      </I18nProvider>,
    ));
    const firstCard = container.querySelector<HTMLElement>(`.om-hub-showcase-card[data-template-id="${firstCase.id}"]`)!;
    expect(firstCard).not.toBeNull();
    act(() => {
      observerCb?.([{ target: firstCard, isIntersecting: true, intersectionRatio: 0.7 } as IntersectionObserverEntry]);
      vi.advanceTimersByTime(1000);
    });
    await act(async () => firstCard.querySelector<HTMLButtonElement>('.om-hub-showcase-open')!.click());
    await flushTrackingV2();

    const cardView = v2Events.find(e => e.event_name === 'element_viewed' && e.properties.area === 'hub_videos' && e.properties.element === 'card');
    const cardClick = v2Events.find(e => e.event_name === 'element_clicked' && e.properties.area === 'hub_videos' && e.properties.element === 'open_detail');
    expect(cardView?.properties.position).toBe(1);
    expect(cardClick?.properties.position).toBe(1);
  } finally {
    resetTrackingV2ForTests();
    vi.stubGlobal('IntersectionObserver', origIO);
    vi.useRealTimers();
  }
});
