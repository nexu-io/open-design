// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { validProperties } from '../../../tracking/core.ts';
import { studioEvents } from '../../../tracking/events.ts';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config.ts';
import { I18nProvider } from '../i18n/I18n';
import * as tracking from '../motion/tracking';
import { configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests } from '../motion/trackingV2';
import { AdsHeroComposer } from './AdsHeroComposer';
import { HERO_CHANNEL_OPTIONS, HERO_STYLE_OPTIONS } from './adsHubOptions';
import { AdsTemplateRecreateDialog, type AdsTemplateDraft } from './AdsTemplateRecreateDialog';
import {
  reportAdsClick,
  reportAdsComposerV2Click,
  reportAdsHubPageView,
  reportAdsRecreateModalShown,
  reportAdsReferenceUpload,
  reportAdsWorkbenchPageView,
  reportAdsWorkbenchSurfaceShown,
} from './adsTracking';
import type { CuratedAdTemplate } from './curatedAdTemplates';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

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

let root: Root | undefined;
let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container.remove();
  vi.restoreAllMocks();
});

it('validates every Ads Studio event against the closed studioEvents schema and cloud allowlist', () => {
  const validClicks = [
    { page_name: 'creative_studio', area: 'ads_hero', element: 'start_use', studio_id: 'ads', scene_id: 'black-friday' },
    { page_name: 'creative_studio', area: 'ads_hero', element: 'try_prompt', studio_id: 'ads', scene_id: 'black-friday', prompt_edited: true },
    { page_name: 'creative_studio', area: 'ads_kits', element: 'open_scene', studio_id: 'ads', scene_id: 'ai-influencer', position: 1 },
    { page_name: 'creative_studio', area: 'ads_templates', element: 'open_template', studio_id: 'ads', template_id: 'curated-ambre-perfume', position: 0, modality: 'image' },
    { page_name: 'creative_studio', area: 'ads_recreate', element: 'start_use', studio_id: 'ads', template_id: 'curated-ambre-perfume', template_action: 'recreate_submit', modality: 'image', prompt_edited: false },
    { page_name: 'creative_studio', area: 'ads_workbench', element: 'select_chapter', studio_id: 'ads', scene_id: 'black-friday', chapter_index: 2 },
    { page_name: 'creative_studio', area: 'ads_workbench', element: 'reference_source_select', studio_id: 'ads', scene_id: 'design-full-chain', filter_value: 'opengame' },
    { page_name: 'creative_studio', area: 'ads_workbench', element: 'expand_preview', studio_id: 'ads', scene_id: 'design-full-chain', filter_value: 'cover-hero' },
    { page_name: 'creative_studio', area: 'ads_workbench', element: 'mode_switch', studio_id: 'ads', scene_id: 'design-full-chain', filter_value: 'steam' },
    { page_name: 'creative_studio', area: 'ads_workbench', element: 'download_package', studio_id: 'ads', scene_id: 'design-full-chain', filter_value: 'manifest', position: 4 },
    { page_name: 'creative_studio', area: 'ads_workbench', element: 'ask_agent_element', studio_id: 'ads', scene_id: 'design-full-chain', filter_value: 'cover-banner' },
    { page_name: 'creative_studio', area: 'ads_workbench', element: 'copy', studio_id: 'ads', scene_id: 'design-full-chain', filter_value: 'xiaohongshu' },
  ] as const;

  for (const props of validClicks) {
    expect(validProperties(studioEvents, 'ui_click', props)).toBe(true);
  }

  const surfaceViews = [
    {
      page_name: 'creative_studio',
      area: 'ads_recreate',
      element: 'modal',
      studio_id: 'ads',
      template_id: 'curated-ambre-perfume',
    },
    {
      page_name: 'creative_studio',
      area: 'ads_workbench',
      element: 'detail',
      studio_id: 'ads',
      scene_id: 'design-full-chain',
      filter_value: 'steam',
    },
    {
      page_name: 'creative_studio',
      area: 'ads_workbench',
      element: 'modal',
      studio_id: 'ads',
      scene_id: 'design-full-chain',
      filter_value: 'channel-export',
    },
  ] as const;
  for (const view of surfaceViews) {
    expect(validProperties(studioEvents, 'surface_view', view)).toBe(true);
  }

  // Private/free-text fields must be rejected by the closed schema.
  expect(
    validProperties(studioEvents, 'ui_click', {
      ...validClicks[0],
      prompt: 'secret product copy',
    }),
  ).toBe(false);
  expect(
    validProperties(studioEvents, 'ui_click', {
      ...validClicks[0],
      url: 'https://private.shop/item',
    }),
  ).toBe(false);
});

it('reports Ads Studio hub/workbench page views, clicks and upload outcomes without leaking free text', async () => {
  const spy = vi.spyOn(tracking, 'trackMotion').mockResolvedValue('queued');
  const { loadReportingTransport } = await import('../motion/reporting');
  await loadReportingTransport();

  reportAdsHubPageView(true);
  reportAdsWorkbenchPageView('black-friday', false);
  reportAdsRecreateModalShown('curated-ambre-perfume');
  reportAdsWorkbenchSurfaceShown('detail', 'steam', 'design-full-chain');
  reportAdsClick('ads_templates', 'category_select', { filter: 'acquire' });
  reportAdsReferenceUpload(2, 1);
  reportAdsReferenceUpload(1, 0);
  reportAdsReferenceUpload(0, 0); // no-op

  expect(spy).toHaveBeenCalledTimes(7);
  expect(spy).toHaveBeenNthCalledWith(
    1,
    'page_view',
    expect.objectContaining({ page_name: 'creative_studio', studio_id: 'ads', has_project: true }),
  );
  expect(spy).toHaveBeenNthCalledWith(
    2,
    'page_view',
    expect.objectContaining({ page_name: 'creative_studio', studio_id: 'ads', scene_id: 'black-friday', has_project: false }),
  );
  expect(spy).toHaveBeenNthCalledWith(
    3,
    'surface_view',
    expect.objectContaining({ page_name: 'creative_studio', studio_id: 'ads', area: 'ads_recreate', element: 'modal', template_id: 'curated-ambre-perfume' }),
  );
  expect(spy).toHaveBeenNthCalledWith(
    4,
    'surface_view',
    expect.objectContaining({ page_name: 'creative_studio', studio_id: 'ads', area: 'ads_workbench', element: 'detail', scene_id: 'design-full-chain', filter_value: 'steam' }),
  );
  expect(spy).toHaveBeenNthCalledWith(
    5,
    'ui_click',
    expect.objectContaining({ page_name: 'creative_studio', studio_id: 'ads', area: 'ads_templates', element: 'category_select', filter_value: 'acquire' }),
  );
  expect(spy).toHaveBeenNthCalledWith(
    6,
    'studio_asset_import_result',
    expect.objectContaining({ entry_point: 'template_reference', outcome: 'partial', requested_count: 2, added_count: 1, failed_count: 1 }),
  );
  expect(spy).toHaveBeenNthCalledWith(
    7,
    'studio_asset_import_result',
    expect.objectContaining({ entry_point: 'template_reference', outcome: 'failure', requested_count: 1, added_count: 0, failed_count: 1 }),
  );
});

it('clears any stale template draft when launching the studio with a visual style reference', async () => {
  vi.spyOn(tracking, 'trackMotion').mockResolvedValue('queued');
  const uploadedReference = { reference: { assetId: 'product', versionId: 'v1' }, name: 'Bottle' };
  const draft: { current: AdsTemplateDraft | null } = { current: {
    templateId: SAMPLE_TEMPLATE.id, brand: 'Amber', priceTag: '10', sellingPoint: 'Fresh',
    sizePack: 'single', selectedSpecId: 'product-square', uploadedReference,
  } };
  const upgrade = vi.fn();
  await act(async () => root!.render(
    <I18nProvider initialLocale="en">
      <AdsTemplateRecreateDialog draft={draft} template={SAMPLE_TEMPLATE} onClose={vi.fn()} onUpgradeToKit={upgrade} />
    </I18nProvider>,
  ));
  await act(async () => document.querySelector<HTMLButtonElement>('.om-ads-recreate-primary')!.click());
  expect(upgrade).toHaveBeenCalledWith(
    SAMPLE_TEMPLATE.scenarioId ?? 'black-friday',
    expect.objectContaining({ template: SAMPLE_TEMPLATE, brand: '', sellingPoint: '' }),
  );
  expect(draft.current).toBeNull();
});

it('deduplicates recreate modal surface_view across rerenders and tracks CTA clicks without leaking input values', async () => {
  const spy = vi.spyOn(tracking, 'trackMotion').mockResolvedValue('queued');
  const { loadReportingTransport } = await import('../motion/reporting');
  await loadReportingTransport();

  const onCreateSingle = vi.fn();
  const onUpgradeToKit = vi.fn();
  const renderDialog = () => (
    <I18nProvider initialLocale="en">
      <AdsTemplateRecreateDialog
        template={SAMPLE_TEMPLATE}
        onClose={vi.fn()}
        onCreateSingle={onCreateSingle}
        onUpgradeToKit={onUpgradeToKit}
      />
    </I18nProvider>
  );

  await act(async () => root!.render(renderDialog()));
  // Rerender with the same template must not double-count modal impression.
  await act(async () => root!.render(renderDialog()));

  const surfaceCalls = spy.mock.calls.filter(([event]) => event === 'surface_view');
  expect(surfaceCalls).toHaveLength(1);
  expect(surfaceCalls[0][1]).toEqual(
    expect.objectContaining({
      page_name: 'creative_studio',
      studio_id: 'ads',
      area: 'ads_recreate',
      element: 'modal',
      template_id: 'curated-ambre-perfume',
    }),
  );

  const primaryBtn = document.querySelector<HTMLButtonElement>('.om-ads-recreate-primary')!;
  await act(async () => primaryBtn.click());
  expect(onCreateSingle).toHaveBeenCalledOnce();
  expect(onUpgradeToKit).not.toHaveBeenCalled();

  const secondaryBtn = document.querySelector<HTMLButtonElement>('.om-ads-lightbox-secondary')!;
  await act(async () => secondaryBtn.click());
  expect(onUpgradeToKit).toHaveBeenCalledOnce();

  const serialized = JSON.stringify(spy.mock.calls);
  expect(serialized).not.toContain('AMBRE');
  expect(serialized).not.toContain('Commercial hero shot prompt');
});

it('emits v2 Ads Studio events with template_id, 1-based position, composer area, recreate_template element, and dialog/composer controls', async () => {
  const sent: Array<{ event_name: string; studio: string; properties: Record<string, unknown> }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { events?: typeof sent };
      if (Array.isArray(parsed.events)) sent.push(...parsed.events);
      return Response.json({ ok: true });
    }),
  );
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
  configureTrackingV2(
    buildBrowserTrackingRuntimeConfig({
      protocol: 'v2',
      env: 'test',
      surface: 'cloud_web',
      posthogEnabled: true,
      allowlistEnabled: true,
      appVersion: '2.0.0',
      appCommit: '1234567',
      testRunId: '55555555-5555-4555-8555-555555555555',
    }),
  );

  try {
    reportAdsRecreateModalShown('curated-ambre-perfume');
    reportAdsClick('ads_hero', 'try_prompt', { sceneId: 'black-friday', filterValue: 'quick-hero', promptEdited: true });
    reportAdsClick('ads_templates', 'open_template', { templateId: 'curated-ambre-perfume', position: 0 });
    reportAdsClick('ads_recreate', 'open_studio', { templateId: 'curated-ambre-perfume', templateAction: 'open_edit' });
    reportAdsClick('ads_workbench', 'select_chapter', { sceneId: 'black-friday' });
    await flushTrackingV2();

    expect(sent.find(e => e.event_name === 'element_viewed')).toMatchObject({
      studio: 'marketing',
      properties: {
        page: 'template_detail',
        area: 'template_detail',
        element: 'detail',
        template_id: 'curated-ambre-perfume',
      },
    });
    expect(sent.find(e => e.event_name === 'element_viewed')?.properties).not.toHaveProperty('work_id');

    const clicks = sent.filter(e => e.event_name === 'element_clicked').map(e => e.properties);
    expect(clicks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ page: 'studio', area: 'composer', element: 'try_prompt', option_value: 'quick_hero' }),
        expect.objectContaining({ page: 'studio', area: 'template_library', element: 'open_template', template_id: 'curated-ambre-perfume', position: 1 }),
        expect.objectContaining({ page: 'template_detail', area: 'template_detail', element: 'recreate_template', template_id: 'curated-ambre-perfume', option_value: 'open_edit' }),
        expect.objectContaining({ page: 'studio', area: 'studio_toolbar', element: 'select_chapter', option_value: 'marketing_campaign' }),
      ]),
    );
    expect(clicks[1]).not.toHaveProperty('work_id');

    // Recreate dialog controls: upload, prompt toggle, copy, prev/next, close/backdrop/escape.
    sent.length = 0;
    const onClose = vi.fn();
    const onStep = vi.fn();
    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <AdsTemplateRecreateDialog
            template={SAMPLE_TEMPLATE}
            currentIndex={0}
            totalCount={3}
            onStep={onStep}
            onClose={onClose}
            onUpgradeToKit={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    await act(async () => document.querySelector<HTMLButtonElement>('.om-ads-lightbox-upload-trigger')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('.om-ads-lightbox-prompt-toggle')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('.om-ads-lightbox-prompt-toggle')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('.om-hub-lightbox-copy')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Next showcase"]')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Previous showcase"]')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
    await act(async () => {
      document.querySelector<HTMLDivElement>('.om-ads-lightbox-backdrop')!.click();
    });
    await act(async () => {
      document.querySelector<HTMLDivElement>('.om-ads-lightbox-backdrop')!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });
    await flushTrackingV2();

    const dialogClicks = sent.filter(e => e.event_name === 'element_clicked').map(e => e.properties);
    expect(dialogClicks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ page: 'template_detail', area: 'template_detail', element: 'upload_asset', template_id: SAMPLE_TEMPLATE.id }),
        expect.objectContaining({ page: 'template_detail', area: 'template_detail', element: 'toggle_instruction', option_value: 'on', template_id: SAMPLE_TEMPLATE.id }),
        expect.objectContaining({ page: 'template_detail', area: 'template_detail', element: 'toggle_instruction', option_value: 'off', template_id: SAMPLE_TEMPLATE.id }),
        expect.objectContaining({ page: 'template_detail', area: 'template_detail', element: 'copy_brief', template_id: SAMPLE_TEMPLATE.id }),
        expect.objectContaining({ page: 'template_detail', area: 'template_detail', element: 'detail_next', position: 1, template_id: SAMPLE_TEMPLATE.id }),
        expect.objectContaining({ page: 'template_detail', area: 'template_detail', element: 'detail_previous', position: 1, template_id: SAMPLE_TEMPLATE.id }),
        expect.objectContaining({ page: 'template_detail', area: 'template_detail', element: 'dismiss', option_value: 'close_button', template_id: SAMPLE_TEMPLATE.id }),
        expect.objectContaining({ page: 'template_detail', area: 'template_detail', element: 'dismiss', option_value: 'backdrop', template_id: SAMPLE_TEMPLATE.id }),
        expect.objectContaining({ page: 'template_detail', area: 'template_detail', element: 'dismiss', option_value: 'escape_key', template_id: SAMPLE_TEMPLATE.id }),
      ]),
    );

    // AdsHeroComposer controls: remove product photo, remove style chip, product upload trigger.
    sent.length = 0;
    const onRemoveHeroPhoto = vi.fn();
    const onRemoveStyleTemplate = vi.fn();
    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <AdsHeroComposer
            active
            heroUrl=""
            onHeroUrlChange={vi.fn()}
            heroPhoto={{ previewUrl: '/p.png', uploaded: null, uploading: false, name: 'bottle.png' }}
            onRemoveHeroPhoto={onRemoveHeroPhoto}
            heroStyleTemplate={SAMPLE_TEMPLATE}
            styleAppliedSeq={1}
            styleJustApplied={false}
            onRemoveStyleTemplate={onRemoveStyleTemplate}
            heroDragOver={false}
            onDragOver={vi.fn()}
            onDragLeave={vi.fn()}
            onDrop={vi.fn()}
            onPaste={vi.fn()}
            onPhotoInputChange={vi.fn()}
            heroInputRef={{ current: null }}
            heroPhotoInputRef={{ current: null }}
            heroChannelIdx={0}
            activeHeroChannel={HERO_CHANNEL_OPTIONS[0]!}
            onSelectChannelIdx={vi.fn()}
            heroStyleIdx={0}
            activeHeroStyle={HERO_STYLE_OPTIONS[0]!}
            onSelectStyleIdx={vi.fn()}
            onAgentSelectionChange={vi.fn()}
            onGuestModelPick={vi.fn()}
            heroSubmitting={false}
            submitLabel="Generate hero visual"
            onSubmit={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Remove product photo"]')!.click());
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Remove style reference"]')!.click());
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Product"]')!.click());
    reportAdsComposerV2Click('filter', 'bf-studio');
    reportAdsComposerV2Click('filter', 'bf-luxury');
    reportAdsComposerV2Click('filter', 'bf-bold');
    reportAdsComposerV2Click('filter', 'bf-lifestyle');
    await flushTrackingV2();

    expect(onRemoveHeroPhoto).toHaveBeenCalledOnce();
    expect(onRemoveStyleTemplate).toHaveBeenCalledOnce();
    expect(sent.filter(e => e.event_name === 'element_clicked').map(e => e.properties)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ page: 'studio', area: 'composer', element: 'dismiss', option_value: 'product_photo' }),
        expect.objectContaining({ page: 'studio', area: 'composer', element: 'dismiss', option_value: 'style_template' }),
        expect.objectContaining({ page: 'studio', area: 'composer', element: 'upload_asset' }),
        expect.objectContaining({ page: 'studio', area: 'composer', element: 'filter', option_value: 'style_studio' }),
        expect.objectContaining({ page: 'studio', area: 'composer', element: 'filter', option_value: 'style_luxury' }),
        expect.objectContaining({ page: 'studio', area: 'composer', element: 'filter', option_value: 'style_bold' }),
        expect.objectContaining({ page: 'studio', area: 'composer', element: 'filter', option_value: 'style_lifestyle' }),
      ]),
    );
  } finally {
    resetTrackingV2ForTests();
    vi.unstubAllGlobals();
  }
});
