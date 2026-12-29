// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { resetAccountSummaryCacheForTest } from './AccountSettings';
import { BlackFridayTopBanner, resetBlackFridayImpression } from './BlackFridayTopBanner';
import { HomeModelGrid } from './HomeModelGrid';
import {
  configureTrackingV2,
  flushTrackingV2,
  resetTrackingV2ForTests,
} from './trackingV2';

const mediaCatalogState: { catalog: unknown; failed: boolean } = { catalog: null, failed: true };
vi.mock('./tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('./useMediaCatalog', () => ({
  useMediaCatalog: () => mediaCatalogState,
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface CapturedBatchEvent {
  event_name: string;
  properties: Record<string, unknown>;
}

let root: Root;
let container: HTMLDivElement;
let captured: CapturedBatchEvent[];

beforeEach(() => {
  mediaCatalogState.catalog = null;
  mediaCatalogState.failed = true;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse('2026-11-25T12:00:00+08:00'));
  resetTrackingV2ForTests();
  resetAccountSummaryCacheForTest();
  resetBlackFridayImpression();
  setCachedCloudDisklessMode(true);
  captured = [];

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/motion-api/tracking')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { events?: CapturedBatchEvent[] };
        captured.push(...(body.events ?? []));
        return Response.json({ accepted: body.events?.length ?? 0, enabled: true });
      }
      return Response.json({ state: 'signed-out' });
    }),
  );

  configureTrackingV2({
    enabled: true,
    protocol: 'v2',
    env: 'test',
    appVersion: '2.2.0',
    appCommit: 'abcdef12',
    surface: 'cloud_web',
    posthogEnabled: false,
    allowlistEnabled: true,
    tracert: null,
  });

  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  setCachedCloudDisklessMode(null);
  resetTrackingV2ForTests();
  resetAccountSummaryCacheForTest();
  resetBlackFridayImpression();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});

it('emits paired v2 element_viewed and element_clicked for the HomeModelGrid campaign card without colliding with BlackFridayTopBanner', async () => {
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <BlackFridayTopBanner trackingPage="explore" onClose={() => {}} />
        <HomeModelGrid
          active
          showCampaign
          onExpireCampaign={() => {}}
          onNavigate={() => {}}
        />
      </I18nProvider>,
    );
  });

  const gridCta = container.querySelector<HTMLAnchorElement>('.om-home-grid-campaign-cta')!;
  expect(gridCta).not.toBeNull();
  gridCta.addEventListener('click', (event) => event.preventDefault());

  await act(async () => {
    gridCta.click();
    await flushTrackingV2();
  });

  const bannerViews = captured.filter((e) => e.event_name === 'element_viewed');
  const topBannerView = bannerViews.find((e) => e.properties.area === 'campaign_banner');
  const gridCardView = bannerViews.find((e) => e.properties.area === 'card');
  const gridCardClick = captured.find(
    (e) => e.event_name === 'element_clicked' && e.properties.area === 'card',
  );

  expect(topBannerView?.properties).toMatchObject({
    page: 'explore',
    area: 'campaign_banner',
    element: 'banner',
    hook_id: 'campaign_cta',
  });
  expect(gridCardView?.properties).toMatchObject({
    page: 'explore',
    area: 'card',
    element: 'banner',
    hook_id: 'campaign_cta',
  });
  expect(gridCardClick?.properties).toMatchObject({
    page: 'explore',
    area: 'card',
    element: 'cta_primary',
    hook_id: 'campaign_cta',
    entry_id: gridCardView?.properties.entry_id,
  });
  expect(typeof gridCardView?.properties.entry_id).toBe('string');
});

it('omits empty model tile skeletons beside the Black Friday campaign card while cloud catalog is loading', () => {
  mediaCatalogState.catalog = undefined;
  mediaCatalogState.failed = false;

  act(() => {
    root.render(
      <I18nProvider initialLocale="en">
        <HomeModelGrid
          active
          showCampaign
          onExpireCampaign={() => {}}
          onNavigate={() => {}}
        />
      </I18nProvider>,
    );
  });

  expect(container.querySelector('.om-home-grid-campaign')).not.toBeNull();
  expect(container.querySelectorAll('.om-home-model-tile-skeleton').length).toBe(0);
});
