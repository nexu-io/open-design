// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeStudio } from '../../../tracking/v2/contract.ts';
import { V2_AREAS, V2_ELEMENTS } from '../../../tracking/v2/enums.ts';
import { I18nProvider } from '../i18n/I18n';
import * as assetClient from '../motion/assetClient';
import * as tracking from '../motion/tracking';
import * as trackingV2 from '../motion/trackingV2';
import {
  closeMonetizationGate,
  getMonetizationGateSnapshot,
  openMonetizationGate,
} from '../motion/monetization/monetizationGateBus';
import { MonetizationGateModal } from '../motion/monetization/MonetizationGateModal';
import {
  setCachedCloudDisklessMode,
  setCloudAuthHint,
} from '../utils/cloudRuntime';
import { WorkspaceChromeContext, type WorkspaceChrome } from '../motion/WorkspaceChromeContext';
import { findScenario } from '../../../shared/scenarios';
import { AdsCinemaLightbox } from './AdsCinemaLightbox';
import { AdsTemplateCollection } from './AdsTemplateCollection';
import { AdsTemplateRecreateDialog } from './AdsTemplateRecreateDialog';
import { resolveScenarioMonetizationStudioId } from './adsMonetization';
import { reportAdsClick, reportAdsWorkbenchSurfaceShown, resolveAdsV2WorkType } from './adsTracking';
import type { CuratedAdTemplate } from './curatedAdTemplates';
import { marketplaceImageTemplates } from './marketplaceImageTemplates';
import { ScenarioHub } from './ScenarioHub';
import { ScenarioStudioView } from './ScenarioStudioView';
import { ScenarioWorkspace } from './ScenarioWorkspace';
import { useScenarioBundleExport } from './useScenarioBundleExport';
import { clearScenarioListCache, scenarioClient } from './scenarioClient';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SAMPLE_TEMPLATE: CuratedAdTemplate = {
  id: 'curated-ambre-perfume',
  titleZh: '琥珀香水光影主图',
  titleEn: 'Amber Perfume Hero',
  subZh: '冰块折射高级感主视觉',
  subEn: 'Luxury refracted studio still',
  brand: 'AMBRE',
  poster: '/ad-templates/ambre.webp',
  aspect: '3:4',
  promptZh: '商业广告拍摄提示词',
  promptEn: 'Commercial hero shot prompt',
  scenarioId: 'black-friday',
  createModality: 'image',
};

describe('Marketing Studio monetization touchpoints and tracking', () => {
  let container: HTMLDivElement;
  let root: Root;
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    clearScenarioListCache();
    closeMonetizationGate();
    setCachedCloudDisklessMode(false);
    setCloudAuthHint(null);
    setCloudFeatureOverridesForTest({ workflows: true, openAds: true });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => String(input).includes('/settings/account')
      ? Response.json({ state: 'signed-in', plan: 'free' })
      : Response.json({ runs: [], nextOffset: null }));
  });

  afterEach(async () => {
    closeMonetizationGate();
    setCachedCloudDisklessMode(false);
    setCloudAuthHint(null);
    setCloudFeatureOverridesForTest(null);
    globalThis.fetch = originalFetch;
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it('normalizes ads/openads/marketing studio slugs to marketing and tv/short-drama/drama-ad to tv in tracking v2 contract', () => {
    expect(normalizeStudio('ads')).toBe('marketing');
    expect(normalizeStudio('openads')).toBe('marketing');
    expect(normalizeStudio('marketing')).toBe('marketing');
    expect(normalizeStudio('tv')).toBe('tv');
    expect(normalizeStudio('short-drama')).toBe('tv');
    expect(normalizeStudio('drama-ad')).toBe('tv');
  });

  it('opens MonetizationGateModal with studioId ads on 402/403 refusal, aborts launch, and does not double-count click on auto-retry', async () => {
    const v2ClickSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked').mockReturnValue('queued');
    const createSpy = vi
      .spyOn(scenarioClient, 'create')
      .mockRejectedValueOnce(Object.assign(new Error('Insufficient credits'), { status: 402 }))
      .mockResolvedValueOnce({
        run: {
          id: 'run-recovered',
          scenarioId: 'black-friday',
          title: 'Serum',
          revision: 1,
          brief: {},
          pool: [],
          steps: {},
        },
      } as never);
    const openInSuperAgent = vi.fn();
    const chrome = { openInSuperAgent } as unknown as WorkspaceChrome;

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <ScenarioHub active category={null} onCategory={vi.fn()} onOpenScenario={vi.fn()} />
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
    });

    const input = container.querySelector<HTMLTextAreaElement>('.om-sume-composer-input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'https://shop.example.com/product/serum');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const submitBtn = container.querySelector<HTMLButtonElement>('.om-fr-hero-command-cta')!;
    await act(async () => {
      submitBtn.click();
    });

    expect(createSpy).toHaveBeenCalledOnce();
    expect(openInSuperAgent).not.toHaveBeenCalled();
    const snapshot = getMonetizationGateSnapshot();
    expect(snapshot).toMatchObject({
      kind: 'balance',
      pageName: 'creative_studio',
      studioId: 'ads',
    });
    const tryPromptClicksBefore = v2ClickSpy.mock.calls.filter(([p]) => p.element === 'try_prompt');
    expect(tryPromptClicksBefore).toHaveLength(1);
    expect(tryPromptClicksBefore[0]?.[1]).toEqual(expect.objectContaining({ studio: 'marketing', workType: 'none' }));

    // Automatic monetization recovery retry must not emit a duplicate synthetic user click.
    await act(async () => {
      await snapshot?.onRecovered?.();
    });
    expect(createSpy).toHaveBeenCalledTimes(2);
    expect(openInSuperAgent).toHaveBeenCalledOnce();
    expect(v2ClickSpy.mock.calls.filter(([p]) => p.element === 'try_prompt')).toHaveLength(1);
  });

  it('tracks copy_prompt, single-asset recreate, showcase navigation, and dismiss with 2.0 schema fields in AdsTemplateRecreateDialog', async () => {
    const spy = vi.spyOn(tracking, 'trackMotion').mockResolvedValue('queued');
    const v2ViewSpy = vi.spyOn(trackingV2, 'trackV2ElementViewed').mockReturnValue('queued');
    const v2ClickSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked').mockReturnValue('queued');
    const { loadReportingTransport } = await import('../motion/reporting');
    await loadReportingTransport();

    const onStep = vi.fn();
    const onCreateSingle = vi.fn();
    const onClose = vi.fn();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <AdsTemplateRecreateDialog
            template={SAMPLE_TEMPLATE}
            currentIndex={0}
            totalCount={3}
            onStep={onStep}
            onClose={onClose}
            onCreateSingle={onCreateSingle}
            onUpgradeToKit={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const copyBtn = document.querySelector<HTMLButtonElement>('.om-hub-lightbox-copy')!;
    const createSingleBtn = document.querySelector<HTMLButtonElement>('.om-ads-recreate-primary')!;
    const nextBtn = document.querySelector<HTMLButtonElement>('button[aria-label="Next showcase"]')!;
    const closeBtn = document.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;

    await act(async () => {
      copyBtn.click();
      nextBtn.click();
      createSingleBtn.click();
      closeBtn.click();
    });

    expect(onStep).toHaveBeenCalledWith(1);
    expect(onCreateSingle).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(v2ViewSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 'template_detail',
        area: 'template_detail',
        element: 'detail',
        template_id: 'curated-ambre-perfume',
      }),
      expect.objectContaining({ studio: 'marketing', workType: 'design' }),
    );
    const v2ClickPayloads = v2ClickSpy.mock.calls.map(([payload]) => payload);
    expect(v2ClickPayloads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ page: 'template_detail', area: 'template_detail', element: 'copy_brief', template_id: 'curated-ambre-perfume' }),
        expect.objectContaining({ page: 'template_detail', area: 'template_detail', element: 'detail_next', template_id: 'curated-ambre-perfume', position: 1 }),
        expect.objectContaining({ page: 'template_detail', area: 'template_detail', element: 'recreate_template', template_id: 'curated-ambre-perfume', option_value: 'open_edit' }),
        expect.objectContaining({ page: 'template_detail', area: 'template_detail', element: 'dismiss', template_id: 'curated-ambre-perfume', option_value: 'close_button' }),
      ]),
    );
    for (const [payload, ctx] of v2ClickSpy.mock.calls) {
      expect(V2_AREAS).toContain(payload.area);
      expect(V2_ELEMENTS).toContain(payload.element);
      expect(payload).not.toHaveProperty('work_id');
      expect(ctx).toEqual(expect.objectContaining({ studio: 'marketing', workType: 'design' }));
    }
    const clickCalls = spy.mock.calls.filter(([event]) => event === 'ui_click').map(([, payload]) => payload);
    expect(clickCalls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ area: 'ads_recreate', element: 'copy_prompt', template_id: 'curated-ambre-perfume' }),
        expect.objectContaining({ area: 'ads_recreate', element: 'detail_next', template_id: 'curated-ambre-perfume' }),
        expect.objectContaining({ area: 'ads_recreate', element: 'start_use', template_action: 'open_edit', modality: 'image' }),
      ]),
    );
  });

  it('renders Marketing Studio copy (without game/3D wording) in MonetizationGateModal for studioId ads', async () => {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <MonetizationGateModal />
        </I18nProvider>,
      );
    });

    await act(async () => {
      openMonetizationGate({
        kind: 'balance',
        reason: 'insufficient_balance',
        pageName: 'creative_studio',
        studioId: 'ads',
      });
    });

    const balanceDialog = document.querySelector('[data-testid="balance-gate-dialog"]');
    expect(balanceDialog?.textContent).toContain('营销海报');
    expect(balanceDialog?.textContent).not.toContain('3D 模型');
    expect(balanceDialog?.textContent).not.toContain('游戏素材');

    await act(async () => {
      openMonetizationGate({
        kind: 'plan',
        reason: 'plan_not_included',
        pageName: 'creative_studio',
        studioId: 'ads',
      });
    });

    const planDialog = document.querySelector('[data-testid="plan-gate-dialog"]');
    expect(planDialog?.textContent).toContain('全渠道营销海报');
    expect(planDialog?.textContent).not.toContain('游戏美术');
    expect(planDialog?.textContent).not.toContain('游戏素材');
  });

  it('tracks debounced v2 search_finished once per settled query without refiring on tab changes, and uses workType none', async () => {
    vi.useFakeTimers();
    try {
      const searchSpy = vi.spyOn(trackingV2, 'trackV2SearchFinished').mockReturnValue('queued');
      const clickSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked').mockReturnValue('queued');

      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <AdsTemplateCollection active onSelectSkill={vi.fn()} />
          </I18nProvider>,
        );
      });

      const searchInput = container.querySelector<HTMLInputElement>('.om-ads-template-search input')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(searchInput, 'zzznomatch999');
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        vi.advanceTimersByTime(450);
      });

      expect(searchSpy).toHaveBeenCalledTimes(1);
      expect(searchSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          search_scope: 'template',
          query_text: 'zzznomatch999',
          result_count: 0,
          filter_category: 'marketing',
        }),
        expect.objectContaining({ studio: 'marketing', workType: 'none' }),
      );

      // Switching tabs after the query settled must not emit a duplicate search_finished.
      const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-ads-collection-tabs button.om-nav-item'));
      const secondTab = tabs[1];
      expect(secondTab).toBeTruthy();
      await act(async () => {
        secondTab!.click();
      });
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(searchSpy).toHaveBeenCalledTimes(1);

      const clearBtn = container.querySelector<HTMLButtonElement>('.om-ads-collection-empty button')!;
      await act(async () => {
        clearBtn.click();
      });
      expect(clickSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          page: 'studio',
          area: 'template_library',
          element: 'filter_clear',
        }),
        expect.objectContaining({ studio: 'marketing', workType: 'none' }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('derives work_type from modality and preserves slot id for workbench blueprint previews', () => {
    const clickSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked').mockReturnValue('queued');

    expect(resolveAdsV2WorkType({ modality: 'image' })).toBe('design');
    expect(resolveAdsV2WorkType({ modality: 'video' })).toBe('motion');
    expect(resolveAdsV2WorkType({ modality: 'landing' })).toBe('website');
    expect(resolveAdsV2WorkType({ sceneId: 'motion-full-chain' })).toBe('motion');
    expect(resolveAdsV2WorkType({ sceneId: 'gemini-4-neon' })).toBe('motion');
    expect(resolveAdsV2WorkType({ filterValue: 'zip', sceneId: 'motion-full-chain' })).toBe('motion');
    expect(resolveAdsV2WorkType({ filterValue: 'zip', sceneId: 'design-full-chain' })).toBe('design');
    expect(resolveAdsV2WorkType({ filterValue: 'launch-x', sceneId: 'design-full-chain' })).toBe('design');
    expect(resolveAdsV2WorkType({ filterValue: 'tiktok-reel', sceneId: 'design-full-chain' })).toBe('motion');
    expect(resolveAdsV2WorkType({ filterValue: 'landing', sceneId: 'motion-full-chain' })).toBe('website');
    expect(resolveAdsV2WorkType({ workTypeHint: 'image', filterValue: 'tiktok-reel', sceneId: 'motion-full-chain' })).toBe('design');
    expect(resolveAdsV2WorkType({ filterValue: 'all-channel', sceneId: 'black-friday' })).toBe('none');
    expect(resolveAdsV2WorkType({})).toBe('none');

    reportAdsClick('ads_workbench', 'expand_preview', {
      sceneId: 'design-full-chain',
      filterValue: 'cover-hero',
      modality: 'image',
    });
    reportAdsClick('ads_hero', 'expand_preview', { filterValue: 'coffee-mug' });
    reportAdsClick('ads_hero', 'restore_preview', { filterValue: 'coffee-mug' });

    expect(clickSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        area: 'studio_toolbar',
        element: 'open_detail',
        option_value: 'cover_hero',
      }),
      expect.objectContaining({ studio: 'marketing', workType: 'design' }),
    );
    expect(clickSpy).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        area: 'hero',
        element: 'fullscreen_toggle',
        option_value: 'on',
      }),
      expect.objectContaining({ studio: 'marketing', workType: 'none' }),
    );
    expect(clickSpy).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        area: 'hero',
        element: 'fullscreen_toggle',
        option_value: 'off',
      }),
      expect.objectContaining({ studio: 'marketing', workType: 'none' }),
    );
  });

  it('produces zero v2 egress when tracking is disabled or opted out without breaking dialog interaction', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(Response.json({ accepted: true }));
    globalThis.fetch = fetchSpy as typeof fetch;
    trackingV2.resetTrackingV2ForTests();
    trackingV2.setTrackingV2Enabled(false);

    const onClose = vi.fn();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <AdsTemplateRecreateDialog
            template={SAMPLE_TEMPLATE}
            onClose={onClose}
            onUpgradeToKit={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
    });
    await trackingV2.flushTrackingV2();

    expect(onClose).toHaveBeenCalledOnce();
    expect(trackingV2.trackingV2PendingCount()).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('threads landing template workType website through AdsTemplateRecreateDialog and AdsTemplateCollection', async () => {
    const v2ViewSpy = vi.spyOn(trackingV2, 'trackV2ElementViewed').mockReturnValue('queued');
    const v2ClickSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked').mockReturnValue('queued');
    const landingTemplate = marketplaceImageTemplates.find(item => item.formatTab === 'landing')!;
    expect(landingTemplate).toBeTruthy();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <AdsTemplateRecreateDialog
            template={landingTemplate}
            onClose={vi.fn()}
            onCreateSingle={vi.fn()}
            onUpgradeToKit={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const copyBtn = document.querySelector<HTMLButtonElement>('.om-hub-lightbox-copy')!;
    const closeBtn = document.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
    await act(async () => {
      copyBtn.click();
      closeBtn.click();
    });

    expect(v2ViewSpy).toHaveBeenCalledWith(
      expect.objectContaining({ area: 'template_detail', element: 'detail', template_id: landingTemplate.id }),
      expect.objectContaining({ studio: 'marketing', workType: 'website' }),
    );
    expect(v2ClickSpy).toHaveBeenCalledWith(
      expect.objectContaining({ area: 'template_detail', element: 'copy_brief', template_id: landingTemplate.id }),
      expect.objectContaining({ studio: 'marketing', workType: 'website' }),
    );
    expect(v2ClickSpy).toHaveBeenCalledWith(
      expect.objectContaining({ area: 'template_detail', element: 'dismiss', template_id: landingTemplate.id }),
      expect.objectContaining({ studio: 'marketing', workType: 'website' }),
    );
  });

  it('keeps AdsCinemaLightbox detail modality separate from filter_value and builds distinct viewKeys per scenario/item', async () => {
    const legacySpy = vi.spyOn(tracking, 'trackMotion').mockResolvedValue('queued');
    const v2ViewSpy = vi.spyOn(trackingV2, 'trackV2ElementViewed').mockReturnValue('queued');
    const { loadReportingTransport } = await import('../motion/reporting');
    await loadReportingTransport();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <AdsCinemaLightbox
            scenarioId="black-friday"
            productLabel="Coffee Mug"
            state={{
              index: 0,
              items: [{
                id: 'tiktok-reel-1',
                src: '/demo/reel.mp4',
                isVideo: true,
                title: 'TikTok Reel',
                channel: 'TikTok',
                size: '1080x1920',
              }],
            }}
            onChange={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    expect(v2ViewSpy).toHaveBeenCalledWith(
      expect.objectContaining({ page: 'studio', area: 'modal', element: 'detail' }),
      expect.objectContaining({
        viewKey: 'ads_workbench:detail:black_friday:tiktok_reel_1',
        studio: 'marketing',
        workType: 'motion',
      }),
    );
    const surfaceViews = legacySpy.mock.calls.filter(([event]) => event === 'surface_view').map(([, payload]) => payload);
    expect(surfaceViews.at(-1)).toEqual(expect.objectContaining({
      area: 'ads_workbench',
      element: 'detail',
      scene_id: 'black-friday',
      filter_value: 'tiktok-reel-1',
    }));

    reportAdsWorkbenchSurfaceShown('detail', undefined, 'design-full-chain', 'image');
    expect(v2ViewSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 'studio', area: 'modal', element: 'detail' }),
      expect.objectContaining({
        viewKey: 'ads_workbench:detail:design_full_chain:default',
        studio: 'marketing',
        workType: 'design',
      }),
    );
  });

  it.each([
    { scenarioId: 'design-full-chain' as const, designEntry: false, expectedStudio: 'ads' },
    { scenarioId: 'design-full-chain' as const, designEntry: true, expectedStudio: 'design' },
    { scenarioId: 'motion-full-chain' as const, designEntry: false, expectedStudio: 'motion' },
  ] as const)(
    'opens MonetizationGateModal with studioId $expectedStudio on ScenarioWorkspace background 403 ($scenarioId, designEntry=$designEntry)',
    async ({ scenarioId, designEntry, expectedStudio }) => {
      const scenario = findScenario(scenarioId)!;
      const steps: Record<string, unknown> = {};
      for (const step of scenario.steps) {
        steps[step.id] = {
          stepId: step.id,
          status: step.type === 'brief' ? 'in-progress' : 'todo',
          iterations: [],
          activeIterationId: null,
          bindings: {},
          draft: {},
          links: {},
        };
      }
      const run = {
        schemaVersion: 1,
        id: '11111111-1111-4111-8111-111111111111',
        scenarioId,
        title: 'Launch Campaign',
        locale: 'en',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        archivedAt: null,
        revision: 1,
        brief: { productName: 'Ceramic Mug', pageUrl: 'https://shop.example.com/mug', topic: 'Launch Film' },
        activeStepId: 'brief',
        steps,
        pool: [],
      };
      let chatCreateCalls = 0;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/settings/account')) return Response.json({ state: 'signed-in', plan: 'free' });
        if (url.includes('/integration')) {
          return Response.json({
            name: 'OpenDesign',
            previewUrl: 'http://127.0.0.1:4173',
            dataDirectory: '/fixture/data',
            deployment: { type: 'cloud' },
            tools: [],
            transport: {
              type: 'streamable-http',
              url: 'https://apps.open-design.ai/mcp',
              auth: { mode: 'oidc' },
            },
          });
        }
        if (url.includes('/super-agent/chats') && init?.method === 'POST') {
          chatCreateCalls += 1;
          return Response.json({ error: 'Plus plan required', code: 'plan_required' }, { status: 403 });
        }
        const parsed = init?.body ? JSON.parse(String(init.body)) as { arguments?: { scenario?: { command?: string } } } : null;
        const command = parsed?.arguments?.scenario?.command;
        if (command === 'get' || command === 'create' || command === 'update_step' || command === 'patch') {
          return Response.json({ run });
        }
        if (command === 'list') {
          return Response.json({ runs: [], nextOffset: null });
        }
        return Response.json({ items: [], runs: [], products: [] });
      }) as typeof fetch;

      const chrome = { openInSuperAgent: vi.fn(), openSuperAgentChat: vi.fn() } as unknown as WorkspaceChrome;

      await act(async () => {
        root.render(
          <I18nProvider initialLocale="zh-CN">
            <WorkspaceChromeContext.Provider value={chrome}>
              <ScenarioWorkspace
                scenarioId={scenarioId}
                runId={run.id}
                designEntry={designEntry}
                onBack={vi.fn()}
                onRoute={vi.fn()}
                onOpenDesignProject={vi.fn()}
                onOpenMotionProject={vi.fn().mockResolvedValue(true)}
                onOpenProviders={vi.fn()}
                onOpenMcp={vi.fn()}
              />
              <MonetizationGateModal />
            </WorkspaceChromeContext.Provider>
          </I18nProvider>,
        );
      });

      await vi.waitFor(() => {
        const btn = container.querySelector<HTMLButtonElement>('.om-ads-demo-link');
        expect(btn).toBeTruthy();
        expect(btn?.disabled).toBe(false);
      });

      const makeBtn = container.querySelector<HTMLButtonElement>('.om-ads-demo-link')!;
      await act(async () => {
        makeBtn.click();
      });

      await vi.waitFor(() => {
        expect(chatCreateCalls).toBe(1);
        expect(getMonetizationGateSnapshot()).toMatchObject({
          kind: 'plan',
          pageName: 'creative_studio',
          studioId: expectedStudio,
        });
      });

      const planDialog = document.querySelector('[data-testid="plan-gate-dialog"]');
      if (expectedStudio === 'ads') {
        expect(planDialog?.textContent).toContain('全渠道营销海报');
      } else {
        expect(planDialog?.textContent).not.toContain('全渠道营销海报');
      }
    },
  );

  it.each([
    { scenarioId: 'design-full-chain' as const, designEntry: false, expectedStudio: 'ads' as const, expectedWorkType: 'design' as const },
    { scenarioId: 'design-full-chain' as const, designEntry: true, expectedStudio: 'design' as const, expectedWorkType: 'design' as const },
    { scenarioId: 'motion-full-chain' as const, designEntry: false, expectedStudio: 'motion' as const, expectedWorkType: 'motion' as const },
  ])(
    'attributes bundle export 402/403 gate errors to $expectedStudio and preserves workType=$expectedWorkType ($scenarioId, designEntry=$designEntry)',
    async ({ scenarioId, designEntry, expectedStudio, expectedWorkType }) => {
      const scenario = findScenario(scenarioId)!;
      const v2ClickSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked').mockReturnValue('queued');
      const mutate = vi
        .fn()
        .mockRejectedValueOnce(Object.assign(new Error('Insufficient credits'), { status: 402 }))
        .mockResolvedValueOnce({
          bundle: {
            bundleId: 'bundle-recovered',
            filename: 'kit.zip',
            signedDownloadUrl: 'https://cdn.example.com/kit.zip',
            downloadExpiresAt: Date.now() + 60_000,
            issues: [],
            partial: false,
            missingCount: 0,
          },
        });
      const showToast = vi.fn();
      const run = {
        schemaVersion: 1,
        id: '22222222-2222-4222-8222-222222222222',
        scenarioId,
        title: 'Export Test',
        locale: 'en',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        archivedAt: null,
        revision: 1,
        brief: {},
        activeStepId: 'brief',
        steps: {},
        pool: [],
      } as never;

      let triggerExport: (() => Promise<unknown>) | null = null;
      function ExportHarness() {
        const { handleExportBundle } = useScenarioBundleExport({
          run,
          scenario,
          studioId: resolveScenarioMonetizationStudioId(scenario.id, designEntry),
          locale: 'en',
          mutate,
          toast: { showToast } as never,
        });
        triggerExport = () => handleExportBundle();
        return null;
      }

      await act(async () => {
        root.render(
          <I18nProvider initialLocale="zh-CN">
            <ExportHarness />
            <MonetizationGateModal />
          </I18nProvider>,
        );
      });

      await act(async () => {
        await triggerExport?.();
      });

      const snapshot = getMonetizationGateSnapshot();
      expect(snapshot).toMatchObject({
        kind: 'balance',
        pageName: 'creative_studio',
        studioId: expectedStudio,
      });
      expect(showToast).not.toHaveBeenCalledWith(expect.any(String), 'error', 'feedback');
      const balanceDialog = document.querySelector('[data-testid="balance-gate-dialog"]');
      if (expectedStudio === 'ads') {
        expect(balanceDialog?.textContent).toContain('营销海报');
      } else {
        expect(balanceDialog?.textContent).not.toContain('营销海报');
      }

      const downloadClicks = v2ClickSpy.mock.calls.filter(([p]) => p.element === 'download_package');
      expect(downloadClicks).toHaveLength(1);
      expect(downloadClicks[0]?.[1]).toEqual(expect.objectContaining({ studio: 'marketing', workType: expectedWorkType }));

      await act(async () => {
        await snapshot?.onRecovered?.();
      });
      expect(mutate).toHaveBeenCalledTimes(2);
      expect(v2ClickSpy.mock.calls.filter(([p]) => p.element === 'download_package')).toHaveLength(1);
    },
  );

  it.each([
    { scenarioId: 'design-full-chain' as const, designEntry: false, expectedStudio: 'ads' as const },
    { scenarioId: 'design-full-chain' as const, designEntry: true, expectedStudio: 'design' as const },
    { scenarioId: 'motion-full-chain' as const, designEntry: false, expectedStudio: 'motion' as const },
  ])(
    'attributes ScenarioStudioView reference upload 402/403 gate errors to $expectedStudio ($scenarioId, designEntry=$designEntry)',
    async ({ scenarioId, designEntry, expectedStudio }) => {
      const scenario = findScenario(scenarioId)!;
      const uploadSpy = vi
        .spyOn(assetClient, 'uploadLibraryAsset')
        .mockRejectedValueOnce(Object.assign(new Error('Plus plan required'), { status: 403, code: 'plan_required' }));
      const showToast = vi.fn();
      const run = {
        schemaVersion: 1,
        id: '33333333-3333-4333-8333-333333333333',
        scenarioId,
        title: 'Upload Test',
        locale: 'en',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        archivedAt: null,
        revision: 1,
        brief: {},
        activeStepId: 'brief',
        steps: {},
        pool: [],
      } as never;

      await act(async () => {
        root.render(
          <I18nProvider initialLocale="zh-CN">
            <ScenarioStudioView
              scenario={scenario}
              designEntry={designEntry}
              run={run}
              api={{
                ensureRun: vi.fn().mockResolvedValue(run),
                saveBrief: vi.fn().mockResolvedValue(run),
                saveStepDraft: vi.fn().mockResolvedValue(run),
                generate: vi.fn().mockResolvedValue(run),
                select: vi.fn().mockResolvedValue(run),
                link: vi.fn().mockResolvedValue(run),
                setActiveStep: vi.fn().mockResolvedValue(run),
                renameRun: vi.fn().mockResolvedValue(run),
                archiveRun: vi.fn().mockResolvedValue(run),
              } as never}
              toast={{ showToast }}
              poolItems={[]}
              onAddPoolItems={vi.fn().mockResolvedValue([])}
              onRemovePoolItem={vi.fn().mockResolvedValue(undefined)}
              onOpenDesignProject={vi.fn()}
              onOpenMotionProject={vi.fn().mockResolvedValue(true)}
              onCopyAgentPrompt={vi.fn().mockResolvedValue(true)}
              onExportBundle={vi.fn().mockResolvedValue(null)}
              exportingBundle={false}
              onOpenMcp={vi.fn()}
            />
            <MonetizationGateModal />
          </I18nProvider>,
        );
      });

      const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]');
      expect(fileInput).toBeTruthy();
      const file = new File(['img'], 'ref.png', { type: 'image/png' });
      Object.defineProperty(fileInput!, 'files', { value: [file], configurable: true });

      await act(async () => {
        fileInput!.dispatchEvent(new Event('change', { bubbles: true }));
      });

      await vi.waitFor(() => {
        expect(uploadSpy).toHaveBeenCalledOnce();
        expect(getMonetizationGateSnapshot()).toMatchObject({
          kind: 'plan',
          pageName: 'creative_studio',
          studioId: expectedStudio,
        });
      });

      const planDialog = document.querySelector('[data-testid="plan-gate-dialog"]');
      if (expectedStudio === 'ads') {
        expect(planDialog?.textContent).toContain('全渠道营销海报');
      } else {
        expect(planDialog?.textContent).not.toContain('全渠道营销海报');
      }
      expect(showToast).not.toHaveBeenCalledWith(expect.any(String), 'error', 'feedback');
    },
  );
});
