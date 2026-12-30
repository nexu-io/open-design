// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { constants, createDecipheriv, generateKeyPairSync, privateDecrypt } from 'node:crypto';
import {
  buildStudioPrismVisualConfig,
  encryptStudioVisualEnvelope,
  EXPLORE_PAGE_VISUAL_RESOURCE_ID,
  resolveDevServerPrismVisualConfig,
} from '../../../shared/prism-visual-manifest';
import { I18nProvider, type Locale } from '../i18n/I18n';
import { safeLocalStorage } from '../utils/safeStorage';
import {
  EXPLORE_PAGE_RESOURCE_ID,
  isExploreSectionActive,
  isValidExplorePageEnvelope,
  loadExplorePageConfig,
  readCachedExplorePage,
  resetExplorePageCacheForTests,
  resolveExplorePageLocaleUrl,
  resolveExplorePageSections,
  resolveExploreVisualAttrs,
  safePrismMediaUrl,
  seedExplorePageCacheForTests,
  type ExploreFeaturedModelItem,
  type ExplorePageContent,
} from './explorePageClient';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { FeaturedModelRail } from './FeaturedModelRail';
import { HomeLanding } from './HomeLanding';
import { HomeModelGrid } from './HomeModelGrid';
import { readBlackFridayCountdown } from './campaignAttribution';
import * as trackingModule from './tracking';
import * as upgradeRoutingModule from './upgradeRouting';

const originalFetch = globalThis.fetch;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('explorePageClient', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    resetExplorePageCacheForTests();
    safeLocalStorage()?.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    container.remove();
    globalThis.fetch = originalFetch;
    resetExplorePageCacheForTests();
    safeLocalStorage()?.clear();
  });

  async function mount(node: React.ReactNode, initialLocale?: Locale) {
    root = createRoot(container);
    await act(async () => {
      root?.render(<I18nProvider initialLocale={initialLocale}>{node}</I18nProvider>);
    });
  }

  it('resolves locale URLs using canonical 11-locale normalization', () => {
    expect(resolveExplorePageLocaleUrl('prod', 'zh-CN')).toBe(
      `https://r.open-design.ai/resources/${EXPLORE_PAGE_RESOURCE_ID}/channels/default/zh.json`,
    );
    expect(resolveExplorePageLocaleUrl('prod', 'pt-BR')).toBe(
      `https://r.open-design.ai/resources/${EXPLORE_PAGE_RESOURCE_ID}/channels/default/pt-br.json`,
    );
    expect(resolveExplorePageLocaleUrl('dev', 'en', 'default', 'https://example.test')).toBe(
      `https://example.test/resources/${EXPLORE_PAGE_RESOURCE_ID}/channels/default/en.json`,
    );
  });

  it('accepts valid payloads and rejects malformed nested section envelopes', () => {
    expect(isValidExplorePageEnvelope({ content: {} })).toBe(true);
    expect(isValidExplorePageEnvelope({ content: { modelGrid: { items: [] } } })).toBe(true);
    expect(isValidExplorePageEnvelope({ content: null })).toBe(false);
    expect(isValidExplorePageEnvelope({ content: { promoCard: 'bad' } })).toBe(false);
    expect(isValidExplorePageEnvelope({ content: { editorialPicks: {} } })).toBe(false);
    expect(isValidExplorePageEnvelope({ content: { featureBanners: { seedance: {} } } })).toBe(false);
    expect(isValidExplorePageEnvelope({ content: { featuredModels: { items: 'bad' } } })).toBe(false);
    expect(
      isValidExplorePageEnvelope({
        content: {
          featuredModels: {
            items: [{ id: 'seedance-2-6', title: 'Seedance', vendor: 'ByteDance', posterUrl: 123 }],
          },
        },
      }),
    ).toBe(false);
    expect(
      isValidExplorePageEnvelope({
        content: {
          editorialPicks: {
            heading: 'Hot',
            segments: [
              {
                key: 'seg-1',
                featured: { id: 'g1', title: 'T', meta: 'M', genreLabel: 'Action', genre: 'action', cover: { bad: 1 } },
                quad: [
                  { id: 'q1', title: 'Q1', meta: 'M', genreLabel: 'Action', genre: 'action' },
                  { id: 'q2', title: 'Q2', meta: 'M', genreLabel: 'Action', genre: 'action' },
                  { id: 'q3', title: 'Q3', meta: 'M', genreLabel: 'Action', genre: 'action' },
                  { id: 'q4', title: 'Q4', meta: 'M', genreLabel: 'Action', genre: 'action' },
                ],
              },
            ],
          },
        },
      }),
    ).toBe(false);
    expect(safePrismMediaUrl(123)).toBeUndefined();
    expect(safePrismMediaUrl({ href: 'https://example.test/a.png' })).toBeUndefined();
    expect(safePrismMediaUrl('https://example.test/a.png')).toBe('https://example.test/a.png');
    expect(isValidExplorePageEnvelope({ content: { gameLeaderboard: { excludedGameIds: 'bad' } } })).toBe(false);
    expect(
      isValidExplorePageEnvelope({
        content: {
          editorialPicks: {
            heading: 'Hot',
            segments: [
              {
                key: 'seg-1',
                featured: { id: 'g1', title: 'T', meta: 'M', genreLabel: 'Action', genre: 'action' },
                quad: [],
              },
            ],
          },
        },
      }),
    ).toBe(false);
    expect(
      isValidExplorePageEnvelope({
        content: {
          featureBanners: {
            seedance: {
              hubId: 'seedance-2-5',
              heading: 'Seedance',
              emblemMain: 'SEEDANCE',
              emblemVersion: '2.5',
              subtitle: 'Sub',
              ctaLabel: 'CTA',
              actionLabel: 'Use',
              clips: [
                {
                  id: 'c1',
                  title: 'Clip',
                  category: 'Cinema',
                  sceneId: 'invalid-scene',
                  prompt: 'p',
                  posterUrl: 'https://example.test/p.jpg',
                  videoUrl: 'https://example.test/v.mp4',
                },
              ],
            },
          },
        },
      }),
    ).toBe(false);
    expect(isValidExplorePageEnvelope(null)).toBe(false);

    // Defensive check: resolveExplorePageSections never throws even on malformed partial objects.
    const sections = resolveExplorePageSections(
      { editorialPicks: {} as never, featureBanners: { seedance: {} as never } },
      { showHotGames: true, gamesEnabled: true },
    );
    expect(sections.showEditorialPicks).toBe(false);
    expect(sections.showSeedanceBanner).toBe(false);
  });

  it('evaluates optional section enabled flags and schedule windows accurately', () => {
    const now = Date.parse('2026-12-23T12:00:00Z');
    expect(isExploreSectionActive(undefined, now)).toBe(false);
    expect(isExploreSectionActive({ enabled: false }, now)).toBe(false);
    expect(isExploreSectionActive({}, now)).toBe(true);
    expect(isExploreSectionActive({ startsAt: '2026-12-24T00:00:00Z' }, now)).toBe(false);
    expect(isExploreSectionActive({ endsAt: '2026-12-23T00:00:00Z' }, now)).toBe(false);
    expect(
      isExploreSectionActive({ startsAt: '2026-12-01T00:00:00Z', endsAt: '2027-01-01T00:00:00Z' }, now),
    ).toBe(true);
  });

  it('loads locale payload, caches in localStorage, and falls back to en on 404', async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/fr.json')) {
        return new Response('Not Found', { status: 404 });
      }
      return new Response(
        JSON.stringify({
          locale: 'en',
          defaultLocale: 'en',
          generation: 1,
          version: '0.1.0',
          content: {
            promoCard: {
              campaignId: 'spring_2027',
              sectionLabel: 'Spring Promo',
              titleLead: 'SPRING',
              titleHighlight: '50% OFF',
              headline: 'Spring campaign copy',
              primaryCta: 'Claim Spring Offer',
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const loaded = await loadExplorePageConfig('fr', 'dev', 'default', 'https://example.test');
    expect(loaded?.content.promoCard?.primaryCta).toBe('Claim Spring Offer');
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatch(/\/fr\.json$/);
    expect(calls[1]).toMatch(/\/en\.json$/);

    const cached = readCachedExplorePage('fr', 'dev', 'default');
    expect(cached?.content.promoCard?.campaignId).toBe('spring_2027');
  });

  it('hides unconfigured Explore sections when Prism config omits them', async () => {
    const emptyConfig: ExplorePageContent = {};
    await mount(
      <HomeLanding
        showCampaignHero
        modelsFirst
        exploreConfig={emptyConfig}
        active
        onExpireCampaign={vi.fn()}
        onOpenModelHub={vi.fn()}
        onOpenAgent={vi.fn()}
        onOpenModel={vi.fn()}
      />,
    );

    expect(container.querySelector('.om-home-row-studios-section')).toBeNull();
    expect(container.querySelector('.om-home-model-grid')).toBeNull();
    expect(container.querySelector('.om-home-grid-campaign')).toBeNull();
  });

  it('renders only configured sections and exact Prism copy/order in HomeModelGrid', async () => {
    const partialConfig: ExplorePageContent = {
      promoCard: {
        campaignId: 'custom_prism_promo',
        sectionLabel: 'Prism Promo',
        titleLead: 'PRISM',
        titleHighlight: 'LIVE DEAL',
        headline: 'Configured directly from OD Cloud Prism',
        primaryCta: 'Get Prism Deal',
      },
      modelGrid: {
        sectionLabel: 'Prism Models',
        items: [
          { modelId: 'seedream-5.5', medium: 'image', note: 'Prism custom image note', badge: { label: 'HOT', tone: 'new' } },
        ],
      },
    };

    await mount(
      <HomeModelGrid
        active
        showCampaign={false}
        exploreConfig={partialConfig}
        onExpireCampaign={vi.fn()}
        onNavigate={vi.fn()}
      />,
    );

    expect(container.textContent).toContain('Configured directly from OD Cloud Prism');
    expect(container.textContent).toContain('Get Prism Deal');
    expect(container.textContent).toContain('Prism custom image note');
    expect(container.querySelectorAll('.om-home-model-tile')).toHaveLength(1);
    expect(container.querySelector('.om-home-model-tile')?.getAttribute('data-model')).toBe('seedream-5.5');
  });

  it('supports synchronous cache seeding for deterministic test hydration', () => {
    seedExplorePageCacheForTests('zh-CN', {
      modelGrid: {
        items: [{ modelId: 'magi-2', medium: 'video', note: '测试缓存文案' }],
      },
    });
    const cached = readCachedExplorePage('zh-CN');
    expect(cached?.content.modelGrid?.items[0]?.note).toBe('测试缓存文案');
  });

  it('sets data-prism-locale on documentElement and renders Prism Visual anchors on Explore sections', async () => {
    const content: ExplorePageContent = {
      promoCard: {
        campaignId: 'year_end_2026',
        sectionLabel: '年终促销',
        titleLead: 'YEAR END',
        titleHighlight: '60% OFF',
        headline: '限时特惠',
        primaryCta: '立即领取',
      },
      modelGrid: {
        items: [
          { modelId: 'nano-banana-3', medium: 'image', label: 'Nano Banana 3', note: '高速生图', badge: { label: '新', tone: 'new' } },
        ],
      },
    };
    await mount(
      <HomeModelGrid
        active
        showCampaign={false}
        exploreConfig={content}
        onExpireCampaign={vi.fn()}
        onNavigate={vi.fn()}
      />,
      'zh-CN',
    );

    expect(document.documentElement.lang).toBe('zh-CN');
    expect(document.documentElement.getAttribute('data-prism-locale')).toBe('zh');
    expect(container.querySelector("[data-prism-scope='promoCard'] [data-prism-field='headline']")?.textContent).toBe('限时特惠');
    expect(container.querySelector(".om-home-model-grid-tiles [data-model='nano-banana-3'] [data-prism-field='note']")?.textContent).toBe('高速生图');
    expect(container.querySelector(".om-home-model-grid-tiles [data-model='nano-banana-3'] [data-prism-field='badge.label']")?.textContent).toBe('新');
  });

  it('builds a document-locale Prism Visual manifest and encrypts a decryptable VisualEnvelope', () => {
    const manifest = buildStudioPrismVisualConfig({ environment: 'prod', buildRef: 'sha-explore' });
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.routes.map(r => r.pattern)).toEqual(['/explore/', '/studio/explore/', '/agent/', '/studio/agent/']);
    for (const route of manifest.routes) {
      expect(route.localeSource).toBe('document');
      expect(route.bindings[0]?.resourceId).toBe(EXPLORE_PAGE_VISUAL_RESOURCE_ID);
      expect(route.listPolicies['/featuredModels/items']).toEqual({ allowReorder: true, allowAdd: true, allowRemove: true });
      if (route.pattern.endsWith('/agent/')) {
        expect(Object.keys(route.listPolicies)).toEqual(['/featuredModels/items']);
        expect(route.overrides.map(rule => rule.pointer)).toEqual([
          '/featuredModels/items[id=:id]/title', '/featuredModels/items[id=:id]/vendor',
        ]);
        continue;
      }
      expect(route.overrides.length).toBeGreaterThan(10);
      expect(route.overrides.some(rule => rule.pointer.startsWith('/campaignHero'))).toBe(false);
      expect('/campaignHero/channels' in route.listPolicies).toBe(false);
      expect(route.listPolicies['/editorialPicks/segments/0/quad']).toEqual({
        allowReorder: true,
        allowAdd: false,
        allowRemove: false,
      });
    }

    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const envelope = encryptStudioVisualEnvelope(manifest, pubPem, 'k-test');
    expect(envelope.v).toBe(1);
    expect(envelope.alg).toBe('RSA-OAEP-256+A256GCM');
    expect(envelope.kid).toBe('k-test');

    const dek = privateDecrypt(
      { key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
      Buffer.from(envelope.ek, 'base64'),
    );
    const iv = Buffer.from(envelope.iv, 'base64');
    const ctWithTag = Buffer.from(envelope.ct, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', dek, iv);
    decipher.setAuthTag(ctWithTag.subarray(ctWithTag.length - 16));
    const decrypted = JSON.parse(
      Buffer.concat([decipher.update(ctWithTag.subarray(0, ctWithTag.length - 16)), decipher.final()]).toString('utf8'),
    ) as typeof manifest;
    expect(decrypted).toEqual(manifest);
  });

  it('disables Visual readiness when dev origin is missing or channel is non-default', () => {
    const missingDevOrigin = resolveExploreVisualAttrs(true, true, 'zh-CN', {
      env: 'dev',
      channel: 'default',
    });
    expect(missingDevOrigin['data-prism-visual-ready']).toBe('0');
    expect(missingDevOrigin['data-prism-visual-disabled-reason']).toBe('missing-dev-origin');

    const previewChannel = resolveExploreVisualAttrs(true, true, 'en', {
      env: 'prod',
      channel: 'preview',
    });
    expect(previewChannel['data-prism-visual-ready']).toBe('0');
    expect(previewChannel['data-prism-visual-disabled-reason']).toBe('non-default-channel');

    const matchedDev = resolveExploreVisualAttrs(true, true, 'zh-CN', {
      env: 'dev',
      channel: 'default',
      originOverride: 'https://dev-prism.example.test',
    });
    expect(matchedDev['data-prism-visual-ready']).toBe('1');
    expect('data-prism-visual-disabled-reason' in matchedDev).toBe(false);

    // Vite dev server fails closed (null -> 404) when dev mode lacks a non-prod dev delivery origin,
    // so Prism Visual 0.1.3 stops before PRISM_FETCH_SLICE instead of editing a mismatched environment.
    expect(resolveDevServerPrismVisualConfig({ VITE_PRISM_CONTENT_ENV: 'dev' })).toBeNull();
    expect(resolveDevServerPrismVisualConfig({})).toBeNull();
    expect(
      resolveDevServerPrismVisualConfig({
        VITE_PRISM_CONTENT_ENV: 'dev',
        VITE_PRISM_DELIVERY_ORIGIN: 'https://r.open-design.ai',
      }),
    ).toBeNull();
    expect(
      resolveDevServerPrismVisualConfig({
        VITE_PRISM_CONTENT_ENV: 'dev',
        VITE_PRISM_DELIVERY_ORIGIN: 'https://dev-prism.example.test',
      })?.environment,
    ).toBe('dev');
    expect(resolveDevServerPrismVisualConfig({ VITE_PRISM_CONTENT_ENV: 'prod' })?.environment).toBe('prod');
  });

  it('moves the full configured rail to Create in cloud mode, including links beyond the third card', async () => {
    const items = ['seedance-2-6', 'nano-banana-3', 'happywan', 'seedance-2-5', 'gemini-4'] as const;
    const content: ExplorePageContent = { featuredModels: { items: items.map(id => ({ id, title: id, vendor: 'Test' })) } };
    const open = vi.fn();
    setCachedCloudDisklessMode(true);
    try {
      await mount(<>
        <HomeLanding active modelsFirst showCampaignHero={false} exploreConfig={content}
          onExpireCampaign={vi.fn()} onOpenModelHub={open} onOpenAgent={vi.fn()} onOpenModel={vi.fn()} />
        <FeaturedModelRail active updatesTitle="Latest updates" exploreConfig={content} onOpenModelHub={open} />
      </>);
      expect(container.querySelector('.om-home-landing [data-hub]')).toBeNull();
      const cards = [...container.querySelectorAll<HTMLElement>('.om-home-updates [data-hub]')];
      expect(cards.map(card => card.dataset.hub)).toEqual(items);
      await act(async () => cards.at(-1)!.click());
      expect(open).toHaveBeenCalledWith('gemini-4');
    } finally {
      setCachedCloudDisklessMode(null);
    }
  });

  it('exposes selectable Create cards on both Visual routes and renders the saved model order', async () => {
    const hosted = buildStudioPrismVisualConfig({ environment: 'prod', includeStandaloneRoute: false });
    expect(hosted.routes.map(route => route.pattern)).toEqual(['/studio/explore/', '/studio/agent/']);
    const manifest = buildStudioPrismVisualConfig({ environment: 'prod' });
    const rail = (ids: readonly ExploreFeaturedModelItem['id'][], active = true) => (
      <FeaturedModelRail active={active} updatesTitle="Latest updates" onOpenModelHub={vi.fn()}
        exploreConfig={{ featuredModels: { items: ids.map(id => ({ id, title: id, vendor: 'Test' })) } }} />
    );
    const ids = ['nano-banana-3', 'seedance-2-6', 'gemini-4', 'happywan', 'seedance-2-5', 'gpt-image-2-6'] as const;
    const origin = document.createElement('meta');
    origin.name = 'od-prism-origin';
    origin.content = 'https://dev-prism.example.test';
    document.head.append(origin);
    setCachedCloudDisklessMode(true);
    try {
      await mount(rail(ids), 'zh-CN');
      const ready = '[data-prism-visual-ready="1"][data-prism-visual-locale="zh"]';
      expect(container.querySelector(ready)?.getAttribute('data-prism-visual-page')).toBe('explore');
      for (const path of ['/agent/', '/studio/agent/']) {
        const route = manifest.routes.find(item => item.pattern === path)!;
        const rule = route.overrides.find(item => item.pointer === '/featuredModels/items[id=:id]/title')!;
        expect(route.listPolicies['/featuredModels/items'].allowReorder).toBe(true);
        for (const id of ids) {
          expect(container.querySelector(`${rule.scope!.replace(':id', id)} ${rule.match}`)?.closest(ready), id).toBeTruthy();
        }
      }
      for (const order of [[...ids].reverse(), ['gemini-4']] as const) {
        await act(async () => root?.render(<I18nProvider initialLocale="zh-CN">{rail(order)}</I18nProvider>));
        expect([...container.querySelectorAll<HTMLElement>(`${ready} [data-hub]`)].map(card => card.dataset.hub)).toEqual(order);
      }
      await act(async () => root?.render(<I18nProvider initialLocale="zh-CN">{rail(ids, false)}</I18nProvider>));
      expect(container.querySelector(ready)).toBeNull();
    } finally {
      origin.remove();
      setCachedCloudDisklessMode(null);
    }
  });

  it('renders [data-prism-field="title"] anchors on every featured model card so /featuredModels/items is reorderable', async () => {
    const content: ExplorePageContent = {
      featuredModels: {
        items: [
          { id: 'seedance-2-6', title: 'Seedance 2.6', vendor: 'ByteDance', kind: 'showcase' },
          { id: 'nano-banana-3', title: 'Nano Banana 3', vendor: 'Google', kind: 'nano-banana-3' },
          { id: 'happywan', title: 'Happy Wan', vendor: 'Alibaba', kind: 'showcase' },
          { id: 'seedance-2-5', title: 'Seedance 2.5', vendor: 'ByteDance', kind: 'showcase' },
          { id: 'gpt-image-2-6', title: 'GPT Image 2.6', vendor: 'OpenAI', kind: 'showcase' },
          { id: 'gemini-4', title: 'Gemini 4', vendor: 'Google', kind: 'showcase' },
          { id: 'fable-5-2', title: 'Fable 5.2', vendor: 'Anthropic', kind: 'game' },
        ],
      },
    };
    await mount(
      <HomeLanding
        showCampaignHero={false}
        modelsFirst
        exploreConfig={content}
        active
        onExpireCampaign={vi.fn()}
        onOpenModelHub={vi.fn()}
        onOpenAgent={vi.fn()}
        onOpenModel={vi.fn()}
      />,
    );
    const cards = Array.from(container.querySelectorAll('.om-home-row-studios-section [data-hub]'));
    expect(cards.length).toBeGreaterThanOrEqual(6);
    for (const card of cards) {
      expect(card.querySelector("[data-prism-field='title']")?.textContent?.trim()).toBeTruthy();
    }
  });

  it('auto-shows and auto-hides promoCard across startsAt/endsAt boundaries and hides countdown without endsAt', async () => {
    vi.useFakeTimers();
    try {
      const baseMs = Date.parse('2027-03-01T12:00:00Z');
      vi.setSystemTime(baseMs);

      const scheduledConfig: ExplorePageContent = {
        promoCard: {
          campaignId: 'year_end_2026',
          startsAt: new Date(baseMs + 2000).toISOString(),
          endsAt: new Date(baseMs + 6000).toISOString(),
          sectionLabel: 'Scheduled Promo',
          titleLead: 'FLASH',
          titleHighlight: 'DEAL',
          headline: 'Auto-scheduled promo',
          primaryCta: 'Claim Now',
        },
        modelGrid: { items: [{ modelId: 'magi-2', medium: 'video', note: 'Video' }] },
      };

      const onExpireCampaign = vi.fn();
      await mount(
        <HomeModelGrid
          active
          showCampaign={false}
          exploreConfig={scheduledConfig}
          onExpireCampaign={onExpireCampaign}
          onNavigate={vi.fn()}
        />,
      );
      expect(container.querySelector('.om-home-grid-campaign')).toBeNull();

      await act(async () => {
        vi.advanceTimersByTime(2500);
      });
      expect(container.querySelector('.om-home-grid-campaign')).not.toBeNull();
      expect(container.querySelector('.om-home-grid-countdown')).not.toBeNull();

      await act(async () => {
        vi.advanceTimersByTime(4500);
      });
      expect(container.querySelector('.om-home-grid-campaign')).toBeNull();
      // CMS promoCard expiration must only update HomeModelGrid locally without flipping parent hero state.
      expect(onExpireCampaign).not.toHaveBeenCalled();

      // Without endsAt, promoCard stays visible and hides the countdown widget.
      const evergreenConfig: ExplorePageContent = {
        promoCard: {
          campaignId: 'spring_2027',
          sectionLabel: 'Evergreen Promo',
          titleLead: 'SPRING',
          titleHighlight: 'OFFER',
          headline: 'Always-on offer',
          primaryCta: 'View Plans',
        },
        modelGrid: { items: [{ modelId: 'magi-2', medium: 'video', note: 'Video' }] },
      };
      await act(async () => {
        root?.render(
          <I18nProvider>
            <HomeModelGrid
              active
              showCampaign={false}
              exploreConfig={evergreenConfig}
              onExpireCampaign={vi.fn()}
              onNavigate={vi.fn()}
            />
          </I18nProvider>,
        );
      });
      expect(container.querySelector('.om-home-grid-campaign')).not.toBeNull();
      expect(container.querySelector('.om-home-grid-countdown')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps pricing link od_campaign_id and ui_click campaign_id consistent for registered vs custom campaigns', async () => {
    const trackSpy = vi.spyOn(trackingModule, 'trackMotion').mockResolvedValue(undefined);
    const routeSpy = vi.spyOn(upgradeRoutingModule, 'routeUpgradeClick').mockImplementation((event, _source, _id, opts) => {
      event.preventDefault();
      opts?.report?.('landing_pricing');
    });
    try {
      const customConfig: ExplorePageContent = {
        promoCard: {
          campaignId: 'spring_2027',
          sectionLabel: 'Spring Promo',
          titleLead: 'SPRING',
          titleHighlight: 'DEAL',
          headline: 'Custom campaign',
          primaryCta: 'Claim Spring',
        },
      };
      await mount(
        <HomeModelGrid
          active
          showCampaign={false}
          exploreConfig={customConfig}
          onExpireCampaign={vi.fn()}
          onNavigate={vi.fn()}
        />,
      );
      const customLink = container.querySelector<HTMLAnchorElement>('.om-home-grid-campaign-cta');
      expect(customLink).not.toBeNull();
      await act(async () => {
        customLink!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      });
      const customUrl = new URL(customLink!.href);
      expect(customUrl.searchParams.get('od_campaign_id')).toBeNull();
      const customCall = trackSpy.mock.calls.find(call => call[0] === 'ui_click');
      expect(customCall).toBeTruthy();
      expect((customCall?.[1] as Record<string, unknown>)?.campaign_id).toBeUndefined();

      trackSpy.mockClear();
      const registeredConfig: ExplorePageContent = {
        promoCard: {
          campaignId: 'year_end_2026',
          sectionLabel: 'Year End',
          titleLead: 'YEAR-END',
          titleHighlight: '60% OFF',
          headline: 'Year end campaign',
          primaryCta: 'Claim Year End',
        },
      };
      await act(async () => {
        root?.render(
          <I18nProvider>
            <HomeModelGrid
              active
              showCampaign={false}
              exploreConfig={registeredConfig}
              onExpireCampaign={vi.fn()}
              onNavigate={vi.fn()}
            />
          </I18nProvider>,
        );
      });
      const regLink = container.querySelector<HTMLAnchorElement>('.om-home-grid-campaign-cta');
      await act(async () => {
        regLink!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      });
      const regUrl = new URL(regLink!.href);
      expect(regUrl.searchParams.get('od_campaign_id')).toBe('year_end_2026');
      const regCall = trackSpy.mock.calls.find(call => call[0] === 'ui_click');
      expect((regCall?.[1] as Record<string, unknown>)?.campaign_id).toBe('year_end_2026');
    } finally {
      routeSpy.mockRestore();
      trackSpy.mockRestore();
    }
  });

  it('keeps Prism promoCard 12h rolling countdown synchronized with the top campaign banner', async () => {
    vi.useFakeTimers();
    try {
      const nowMs = Date.parse('2026-12-24T16:50:20+08:00');
      vi.setSystemTime(nowMs);
      const expected = readBlackFridayCountdown(nowMs);

      const yearEndConfig: ExplorePageContent = {
        promoCard: {
          campaignId: 'year_end_2026',
          startsAt: '2026-12-10T17:00:00+08:00',
          endsAt: '2027-01-01T00:00:00+08:00',
          sectionLabel: 'Year End',
          titleLead: 'YEAR-END',
          titleHighlight: 'UP TO 60% OFF',
          headline: 'Sync test',
          primaryCta: 'Claim',
        },
      };
      await mount(
        <HomeModelGrid
          active
          showCampaign={false}
          exploreConfig={yearEndConfig}
          onExpireCampaign={vi.fn()}
          onNavigate={vi.fn()}
        />,
      );

      const timeEl = container.querySelector<HTMLTimeElement>('.om-home-grid-countdown');
      expect(timeEl?.getAttribute('dateTime')).toBe(expected.datetime);
      expect(timeEl?.textContent).toBe(`${expected.hours}h${expected.minutes}m${expected.seconds}s`);
    } finally {
      vi.useRealTimers();
    }
  });
});
