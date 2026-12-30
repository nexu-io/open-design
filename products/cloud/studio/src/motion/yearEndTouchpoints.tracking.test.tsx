// @vitest-environment happy-dom
import { act, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Model, ProviderState } from '../../../shared/gateway';
import type { LocalAgent } from '../../../shared/local-agents';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config.ts';
import { configureTrackingV2, resetTrackingV2ForTests } from './trackingV2';
import { studioEvents } from '../../../tracking/events.ts';
import { validProperties } from '../../../tracking/core.ts';
import { V2_AREAS, V2_ELEMENTS, V2_HOOK_IDS, V2_NAV_TARGETS, V2_PAGES } from '../../../tracking/v2/enums.ts';
import { I18nProvider } from '../i18n/I18n';
import { preloadAllLocales } from '../i18n/messages';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { V2RouteContext } from '../router/V2RouteContext';
import { AgentModelPicker } from '../super-agent/AgentModelPicker';
import { GameBuildWaitStage } from '../super-agent/GameBuildWait';
import { CreationModelPicker } from './GenerationModelPickers';
import { PricingEntry } from './PricingEntry';
import { SidebarUpgradeCard } from './SidebarUpgradeCard';
import { trackMotion } from './tracking';

// Only the transports are replaced, to read the payloads.
vi.mock('./tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
const v2 = vi.hoisted(() => ({ viewed: vi.fn(() => 'queued'), clicked: vi.fn(() => 'queued') }));
vi.mock('./trackingV2', async importOriginal => ({
  ...(await importOriginal<typeof import('./trackingV2')>()),
  trackV2ElementViewed: v2.viewed,
  trackV2ElementClicked: v2.clicked,
}));
const checkout = vi.hoisted(() => ({ external: vi.fn() }));
vi.mock('./entitlementModalBus', async importOriginal => {
  const actual = await importOriginal<typeof import('./entitlementModalBus')>();
  return { ...actual, markExternalCheckoutPending: vi.fn((...args: Parameters<typeof actual.markExternalCheckoutPending>) => { checkout.external(...args); actual.markExternalCheckoutPending(...args); }) };
});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;

beforeEach(async () => {
  localStorage.clear();
  await preloadAllLocales();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse('2026-12-15T12:00:00+08:00'));
  vi.mocked(trackMotion).mockClear();
  v2.viewed.mockClear();
  v2.clicked.mockClear();
  checkout.external.mockClear();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'signed-in', plan: 'free', user: { appUserId: 'usr_test' }, activeWorkspace: { externalWorkspaceId: 'ws_test' } })));
  // Cloud Web reports the click synchronously (Pricing opens in a new tab from the link itself).
  setCachedCloudDisklessMode(true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  resetTrackingV2ForTests();
  setCachedCloudDisklessMode(null);
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const render = async (node: ReactNode) => {
  await act(async () => { root.render(<I18nProvider initialLocale="en">{node}</I18nProvider>); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
};
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
const v1Calls = (event: 'surface_view' | 'ui_click') =>
  vi.mocked(trackMotion).mock.calls.filter(([name]) => name === event).map(([, props]) => props as Record<string, unknown>);
const v2Views = () => v2.viewed.mock.calls.map(call => call[0] as Record<string, unknown>);
const v2Clicks = () => v2.clicked.mock.calls.map(call => call[0] as Record<string, unknown>);
const clickLink = async (link: HTMLAnchorElement) => {
  link.addEventListener('click', event => event.preventDefault());
  await act(async () => { link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); });
  await settle();
};
const has = (list: readonly string[], value: unknown) => typeof value === 'string' && list.includes(value);
function expectInDictionary(props: Record<string, unknown>) {
  expect(has(V2_PAGES, props.page), `page ${String(props.page)}`).toBe(true);
  expect(has(V2_AREAS, props.area), `area ${String(props.area)}`).toBe(true);
  expect(has(V2_ELEMENTS, props.element), `element ${String(props.element)}`).toBe(true);
  expect(has(V2_HOOK_IDS, props.hook_id), `hook_id ${String(props.hook_id)}`).toBe(true);
  if (props.nav_target !== undefined) expect(has(V2_NAV_TARGETS, props.nav_target), `nav_target ${String(props.nav_target)}`).toBe(true);
}

/**
 * One exposure and one click of a touchpoint: v1 surface_view / ui_click and v2 element_viewed / element_clicked all
 * carry the same entry_id, and v1 payloads pass the closed schema.
 */
/** After a click rotates the entry, the new entry is shown: exactly one more v1 + v2 exposure, never a repeat. */
async function expectRotatedExposure(touchpoint: string) {
  await vi.waitFor(() => expect(v1Calls('surface_view').filter(props => props.touchpoint_id === touchpoint)).toHaveLength(2));
  await settle();
  const entries = v1Calls('surface_view').filter(props => props.touchpoint_id === touchpoint).map(props => props.entry_id);
  expect(entries).toHaveLength(2);
  expect(entries[1]).not.toBe(entries[0]);
  for (const entry of entries) expect(v2Views().filter(props => props.entry_id === entry)).toHaveLength(1);
  return entries as string[];
}

async function expectFunnel(touchpoint: string, v1Area: string, v2Expected: Record<string, unknown>) {
  // The first exposure is the clicked entry's; a click may rotate in a new entry with an exposure of its own.
  await vi.waitFor(() => expect(v1Calls('surface_view').filter(props => props.touchpoint_id === touchpoint).length).toBeGreaterThanOrEqual(1));
  await vi.waitFor(() => expect(v1Calls('ui_click').filter(props => props.touchpoint_id === touchpoint)).toHaveLength(1));
  const view = v1Calls('surface_view').find(props => props.touchpoint_id === touchpoint)!;
  const click = v1Calls('ui_click').find(props => props.touchpoint_id === touchpoint)!;
  expect(validProperties(studioEvents, 'surface_view', view)).toBe(true);
  expect(validProperties(studioEvents, 'ui_click', click)).toBe(true);
  expect(view).toMatchObject({ area: v1Area, campaign_id: 'year_end_2026', entry_id: expect.any(String) });
  expect(click).toMatchObject({ area: v1Area, campaign_id: 'year_end_2026', entry_id: view.entry_id, destination: 'landing_pricing' });
  const v2View = v2Views().filter(props => props.entry_id === view.entry_id);
  const v2Click = v2Clicks().filter(props => props.entry_id === view.entry_id);
  expect(v2View).toHaveLength(1);
  expect(v2Click).toHaveLength(1);
  const { nav_target: navTarget, ...viewExpected } = v2Expected;
  expect(v2View[0]).toMatchObject(viewExpected);
  expect(v2View[0]).not.toHaveProperty('campaign_id');
  expect(v2Click[0]).toMatchObject({ ...viewExpected, ...(navTarget ? { nav_target: navTarget } : {}) });
  [v2View[0]!, v2Click[0]!].forEach(expectInDictionary);
  return { view, click };
}

describe('Year-End touchpoints report v1 and v2 exposure and click under one entry_id', () => {
  it('02 header Pricing pill', async () => {
    await render(<PricingEntry trackingPage="explore" />);
    await clickLink(container.querySelector<HTMLAnchorElement>('a')!);
    const { view } = await expectFunnel('ye_02', 'header', { page: 'explore', area: 'header', element: 'pricing_entry', hook_id: 'pricing_cta', nav_target: 'pricing' });
    expect(view).toMatchObject({ element: 'pricing_entry', hook_id: 'header_pricing', plan_tier: 'free' });
    const [, next] = await expectRotatedExposure('ye_02');
    expect(container.querySelector<HTMLAnchorElement>('a')!.href).toContain(next);
  });

  it('04 sidebar upgrade card', async () => {
    await render(<SidebarUpgradeCard trackingPage="studio" />);
    await clickLink(container.querySelector<HTMLAnchorElement>('section a')!);
    const { view, click } = await expectFunnel('ye_04', 'sidebar', { page: 'studio', area: 'sidebar', element: 'pricing_entry', hook_id: 'pricing_cta', nav_target: 'pricing' });
    expect(view).toMatchObject({ element: 'upgrade', billing_cycle: 'yearly', offer_variant: 'non_annual_free' });
    expect(click).toMatchObject({ element: 'open_pricing', hook_id: 'header_pricing' });
    await expectRotatedExposure('ye_04');
  });

  it('04 sidebar card reports no exposure while the docked sidebar is collapsed, and one once it opens', async () => {
    await render(<SidebarUpgradeCard trackingPage="studio" visible={false} />);
    await settle();
    expect(v1Calls('surface_view')).toHaveLength(0);
    expect(v2Views()).toHaveLength(0);
    await render(<SidebarUpgradeCard trackingPage="studio" visible />);
    await vi.waitFor(() => expect(v1Calls('surface_view')).toHaveLength(1));
    expect(v2Views()).toHaveLength(1);
    expect(v2Views()[0]!.entry_id).toBe(v1Calls('surface_view')[0]!.entry_id);
    // Collapsing and opening again is a new showing of the same entry.
    await render(<SidebarUpgradeCard trackingPage="studio" visible={false} />);
    await render(<SidebarUpgradeCard trackingPage="studio" visible />);
    await vi.waitFor(() => expect(v1Calls('surface_view')).toHaveLength(2));
  });

  it('05 media model picker Year-End footer, with a fresh entry per opening', async () => {
    const model: Model = { id: 'account:seedance-2-5', provider: 'account', modelId: 'seedance-2-5', label: 'SeeDance 2.5', modality: 'video', mode: 'text-to-video', source: 'builtin' };
    const providers: ProviderState[] = [{ id: 'account', label: 'OpenDesign', available: true, configured: true, credentialSource: 'account', plan: 'free', entitledModelIds: [model.id] }];
    await render(<CreationModelPicker models={[model]} providers={providers} selected={model} modelHeading={<span>Model</span>} disabled={false} onChoose={() => {}} />);
    const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!;
    await act(async () => { trigger.click(); });
    await settle();
    await clickLink(document.querySelector<HTMLAnchorElement>('.om-sa-model-yearend-bar')!);
    const { view } = await expectFunnel('ye_05', 'model_picker', { page: 'studio', area: 'composer', element: 'upgrade', hook_id: 'pricing_cta', nav_target: 'pricing' });
    expect(view).toMatchObject({ element: 'upgrade', hook_id: 'header_pricing', modality: 'video' });
    // Cloud Web follows the hosted checkout instead of the local account refresh (no settings/account read).
    expect(checkout.external).toHaveBeenCalledExactlyOnceWith('header_pricing', view.entry_id, { studioId: 'model_picker', modality: 'video' });
    await settle();
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter(url => url.includes('refresh=true'))).toEqual([]);
    // Reopening the picker is a new exposure with a new entry.
    await act(async () => { trigger.click(); });
    await settle();
    await vi.waitFor(() => expect(v1Calls('surface_view').filter(props => props.touchpoint_id === 'ye_05')).toHaveLength(2));
    const [first, second] = v1Calls('surface_view').filter(props => props.touchpoint_id === 'ye_05');
    expect(second!.entry_id).not.toBe(first!.entry_id);
    expect(v2Views().map(props => props.entry_id)).toContain(second!.entry_id);
  });

  it.each(['super_agent', 'game', 'motion', 'design'] as const)('05 Agent model picker attributes the Year-End bar to %s', async studioId => {
    configureTrackingV2(buildBrowserTrackingRuntimeConfig({
      protocol: 'v2', env: 'test', surface: 'cloud_web', appVersion: '2.0.0', appCommit: '1234567',
      posthogEnabled: true, allowlistEnabled: true,
    }));
    const agent: LocalAgent = { id: 'pi', label: 'Pi', bin: 'pi', icon: 'pi', website: 'https://example.invalid', installed: true, auth: 'signed-in', checkedAt: 'now', models: [] };
    // The picker closes on the click, as in the composer, so the rotated entry is not shown again.
    function Host() {
      const [open, setOpen] = useState(true);
      return <AgentModelPicker studioId={studioId} open={open} onOpenChange={setOpen} selection={{ engine: 'pi', model: 'default', reasoning: 'default' } as never}
        activeAgent={agent} activeRuntime={undefined} runtimeOnline engineChoices={[{ id: 'pi', label: 'Pi', agent, ready: true }]}
        browsingEngine="pi" inspectingEngine={null} onBrowseEngine={() => {}} onChangeSelection={() => {}} onOpenAgentSettings={() => {}} />;
    }
    await render(<Host />);
    const link = document.querySelector<HTMLAnchorElement>('a.om-sa-model-yearend-bar')!;
    const renderedHref = link.href;
    await clickLink(link);
    for (const href of [renderedHref, link.href]) {
      const params = new URL(href).searchParams;
      expect(params.get('studio')).toBe(studioId);
      expect(params.get('studio_id')).toBe(studioId);
      expect(params.get('od_placement_id')).toBe(`gui__studio__${studioId}__all`);
    }
    const { view, click } = await expectFunnel('ye_05', 'model_picker', { page: 'chat', area: 'composer', element: 'upgrade', hook_id: 'pricing_cta', nav_target: 'pricing' });
    for (const event of [view, click]) expect(event).toMatchObject({ studio_id: studioId, hook_id: 'header_pricing' });
    for (const transport of [v2.viewed, v2.clicked]) {
      expect(transport).toHaveBeenCalledWith(expect.objectContaining({ entry_id: view.entry_id }), expect.objectContaining({ studio: studioId }));
    }
    expect(checkout.external).toHaveBeenCalledExactlyOnceWith('header_pricing', view.entry_id, { studioId });
  });

  it('05 Agent model picker gives each opening its own Year-End entry', async () => {
    const agent: LocalAgent = { id: 'pi', label: 'Pi', bin: 'pi', icon: 'pi', website: 'https://example.invalid', installed: true, auth: 'signed-in', checkedAt: 'now', models: [] };
    const picker = (open: boolean) => (
      <AgentModelPicker open={open} onOpenChange={() => {}} selection={{ engine: 'pi', model: 'default', reasoning: 'default' } as never}
        activeAgent={agent} activeRuntime={undefined} runtimeOnline engineChoices={[{ id: 'pi', label: 'Pi', agent, ready: true }]}
        browsingEngine="pi" inspectingEngine={null} onBrowseEngine={() => {}} onChangeSelection={() => {}} onOpenAgentSettings={() => {}} />
    );
    await render(picker(true));
    await render(picker(false));
    await render(picker(true));
    await vi.waitFor(() => expect(v1Calls('surface_view').filter(props => props.touchpoint_id === 'ye_05')).toHaveLength(2));
    const entries = v1Calls('surface_view').filter(props => props.touchpoint_id === 'ye_05').map(props => props.entry_id);
    expect(new Set(entries).size).toBe(2);
    expect(v2Views().filter(props => props.area === 'composer').map(props => props.entry_id)).toEqual(entries);
  });

  it('09 game build-wait strip, following the hosted checkout under Cloud Web', async () => {
    const onCheckout = vi.fn();
    await render(<GameBuildWaitStage startedAt={Date.now()} followKey={{ chatId: 'c1', artifactId: 'a1' }} onCheckout={onCheckout} />);
    await clickLink(container.querySelector<HTMLAnchorElement>('.om-sa-build-wait-yearend')!);
    const { view } = await expectFunnel('ye_09', 'game_build_wait', { page: 'studio', area: 'game_build_wait', element: 'upgrade', hook_id: 'pricing_cta', nav_target: 'pricing' });
    expect(view).toMatchObject({ element: 'upgrade', billing_cycle: 'yearly', studio_id: 'game' });
    expect(checkout.external).toHaveBeenCalledExactlyOnceWith('header_pricing', view.entry_id, { studioId: 'game' });
    expect(onCheckout).not.toHaveBeenCalled();
    await expectRotatedExposure('ye_09');
  });

  it('09 game build-wait strip hands the clicked entry to the parent checkout return outside Cloud Web', async () => {
    setCachedCloudDisklessMode(false);
    const onCheckout = vi.fn();
    await render(<GameBuildWaitStage startedAt={Date.now()} followKey={{ chatId: 'c1', artifactId: 'a1' }} onCheckout={onCheckout} />);
    await vi.waitFor(() => expect(v1Calls('surface_view')).toHaveLength(1));
    const entry = v1Calls('surface_view')[0]!.entry_id;
    await clickLink(container.querySelector<HTMLAnchorElement>('.om-sa-build-wait-yearend')!);
    expect(onCheckout).toHaveBeenCalledExactlyOnceWith(entry);
    expect(checkout.external).not.toHaveBeenCalled();
  });

  it('suppresses SidebarUpgradeCard and PricingEntry exposures when V2RouteContext is suppressed and uses canonical page on /studios/game', async () => {
    await render(
      <V2RouteContext.Provider value={{ arrival: null, suppressed: true }}>
        <PricingEntry trackingPage="skills" />
        <SidebarUpgradeCard trackingPage="skills" />
      </V2RouteContext.Provider>,
    );
    expect(v1Calls('surface_view')).toHaveLength(0);
    expect(v2Views()).toHaveLength(0);

    await render(
      <V2RouteContext.Provider
        value={{
          arrival: { arrivalKey: 'studio:game', page: 'studio', scene: 'game', studio: 'game', workType: 'game' },
          suppressed: false,
        }}
      >
        <PricingEntry trackingPage="skills" />
        <SidebarUpgradeCard trackingPage="skills" />
      </V2RouteContext.Provider>,
    );
    await vi.waitFor(() => expect(v2Views()).toHaveLength(2));
    expect(v2Views()).toEqual([
      expect.objectContaining({ page: 'studio', area: 'header', element: 'pricing_entry', hook_id: 'pricing_cta' }),
      expect.objectContaining({ page: 'studio', area: 'sidebar', element: 'pricing_entry', hook_id: 'pricing_cta' }),
    ]);
  });
});
