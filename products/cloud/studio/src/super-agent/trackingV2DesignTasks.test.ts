// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config.ts';
import { resetMotionTrackingForTests } from '../motion/tracking';
import { configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests } from '../motion/trackingV2';
import { readWorkspacePage } from '../motion/workspacePageRouting';
import { V2RouteContext, type V2RouteContextValue } from '../router/V2RouteContext';
import { resolveV2PageArrival } from '../router/routeRegistry';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { DesignModuleDeck } from './DesignModuleDeck';
import { DEFAULT_MODE_COMPOSER_OPTIONS, ModeComposerTopBar } from './ModeComposerControls';

vi.mock('../i18n/I18n', async importOriginal => {
  const actual = await importOriginal<typeof import('../i18n/I18n')>();
  return {
    ...actual,
    useI18n: () => ({
      t: (text: string) => text,
      locale: 'en' as const,
      formatNumber: (value: number) => String(value),
    }),
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('OpenDesign Tracking v2 — Granular Design Studio scenes and composer task switching', () => {
  let root: Root | null = null;

  beforeEach(() => {
    resetMotionTrackingForTests();
    resetTrackingV2ForTests();
    safeLocalStorage()?.clear();
    safeSessionStorage()?.clear();
    Object.defineProperty(navigator, 'doNotTrack', { value: '0', configurable: true });
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => { root?.unmount(); });
      root = null;
    }
    resetMotionTrackingForTests();
    resetTrackingV2ForTests();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('resolves distinct V2 page_viewed scenes and arrivalKeys across all 9 Design Studio tasks', () => {
    const baseCtx = { activeProjectId: null, hasProject: false };
    const designModuleExpectations: ReadonlyArray<[string, string, string]> = [
      ['image', 'image', 'design'],
      ['prototype', 'prototype', 'prototype'],
      ['mobile-app', 'mobile_app', 'prototype'],
      ['deck', 'deck', 'ppt'],
      ['document', 'document', 'design'],
      ['poster', 'poster', 'design'],
      ['web-clone', 'web_clone', 'website'],
      ['live-artifact', 'live_artifact', 'prototype'],
      ['webgl', 'webgl', 'prototype'],
    ];
    for (const [designModule, expectedScene, expectedWorkType] of designModuleExpectations) {
      const arrival = resolveV2PageArrival(
        {
          ...readWorkspacePage('', '', '/agent'),
          superAgent: true,
          superAgentMode: 'design',
          superAgentDesignModule: designModule as never,
        },
        baseCtx,
      );
      expect(arrival).toMatchObject({
        page: 'studio',
        scene: expectedScene,
        studio: 'design',
        workType: expectedWorkType,
        arrivalKey: `studio:agent:design:${designModule}`,
      });
    }
  });

  it('tracks Design Studio task switching across DesignModuleDeck and ModeComposerTopBar while ignoring already-selected tasks and suppressed slots', async () => {
    const events: Array<{ event_name: string; studio: string; work_type: string; properties: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : String((input as Request)?.url ?? '');
        if (url.endsWith('/tracking') && init?.body && typeof init.body === 'string') {
          const parsed = JSON.parse(init.body) as { events?: typeof events };
          const list = Array.isArray(parsed.events) ? parsed.events : [];
          events.push(...list);
          return Response.json({ ok: true, acceptedCount: list.length });
        }
        return Response.json({ projects: [], sessions: [], activeId: null });
      }),
    );

    configureTrackingV2(
      buildBrowserTrackingRuntimeConfig({
        posthogEnabled: true,
        allowlistEnabled: true,
        protocol: 'v2',
        env: 'test',
        surface: 'cloud_web',
        appVersion: '2.0.0',
        appCommit: '1234567',
        testRunId: '55555555-5555-4555-8555-555555555555',
      }),
    );

    const designCtx: V2RouteContextValue = {
      arrival: { arrivalKey: 'studio:agent:design:prototype', page: 'studio', scene: 'prototype', studio: 'design', workType: 'prototype' },
      suppressed: false,
    };

    await act(async () => {
      root!.render(
        createElement(
          V2RouteContext.Provider,
          { value: designCtx },
          createElement(DesignModuleDeck, {
            isHtml: true,
            activeScenario: 'prototype',
            onSelectImage: () => {},
            onSelectScenario: () => {},
          }),
        ),
      );
    });

    const deckButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.om-sa-design-deck-card'));
    expect(deckButtons).toHaveLength(5);
    await act(async () => { deckButtons[0]!.click(); });
    await flushTrackingV2();
    expect(events.filter(e => e.event_name === 'element_clicked')).toHaveLength(0);

    await act(async () => {
      deckButtons[2]!.click();
      deckButtons[1]!.click();
      deckButtons[4]!.click();
    });
    await flushTrackingV2();

    const deckClicks = events.filter(e => e.event_name === 'element_clicked');
    expect(deckClicks.map(e => e.properties.option_value)).toEqual(['mobile_app', 'image', 'poster']);
    expect(deckClicks[0]).toMatchObject({
      studio: 'design',
      work_type: 'prototype',
      properties: { page: 'studio', area: 'design_studio', element: 'design_module_select', option_value: 'mobile_app', position: 3 },
    });
    expect(deckClicks[0]!.properties).not.toHaveProperty('scene');

    // Suppressed context emits zero clicks
    await act(async () => {
      root!.render(
        createElement(
          V2RouteContext.Provider,
          { value: { ...designCtx, suppressed: true } },
          createElement(DesignModuleDeck, {
            isHtml: true,
            activeScenario: 'prototype',
            onSelectImage: () => {},
            onSelectScenario: () => {},
          }),
        ),
      );
    });
    await act(async () => {
      document.querySelectorAll<HTMLButtonElement>('.om-sa-design-deck-card')[3]!.click();
    });
    await flushTrackingV2();
    expect(events.filter(e => e.event_name === 'element_clicked')).toHaveLength(3);

    // ModeComposerTopBar header module picker uses area='composer', element='design_module_select'
    await act(async () => {
      root!.render(
        createElement(
          V2RouteContext.Provider,
          { value: designCtx },
          createElement(ModeComposerTopBar, {
            modeId: 'design',
            designSlot: 'header',
            options: { ...DEFAULT_MODE_COMPOSER_OPTIONS, designFormat: 'html', designScenario: 'prototype' },
            onChange: () => {},
            onOpenResourcePicker: () => {},
            onOpenModelSettings: () => {},
          }),
        ),
      );
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('.om-sa-design-inner-pill')!.click();
    });
    const webCloneOption = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(btn =>
      btn.textContent?.includes('Website clone'),
    );
    expect(webCloneOption).toBeDefined();
    await act(async () => { webCloneOption!.click(); });
    await flushTrackingV2();

    // ModeComposerTopBar default slot separates design_format_select and image_scene_select cleanly
    await act(async () => {
      root!.render(
        createElement(
          V2RouteContext.Provider,
          { value: designCtx },
          createElement(ModeComposerTopBar, {
            modeId: 'design',
            designSlot: 'default',
            options: { ...DEFAULT_MODE_COMPOSER_OPTIONS, designFormat: 'image', imageScene: 'text-to-image' },
            onChange: () => {},
            onOpenResourcePicker: () => {},
            onOpenModelSettings: () => {},
          }),
        ),
      );
    });
    const pills = Array.from(document.querySelectorAll<HTMLButtonElement>('.om-sa-composer-top-pill'));
    const formatPill = pills.find(btn => btn.textContent?.includes('Image design'));
    expect(formatPill).toBeDefined();
    await act(async () => { formatPill!.click(); });
    const htmlFormatOption = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(btn =>
      btn.textContent?.includes('HTML Design'),
    );
    expect(htmlFormatOption).toBeDefined();
    await act(async () => { htmlFormatOption!.click(); });

    const imageScenePill = Array.from(document.querySelectorAll<HTMLButtonElement>('.om-sa-composer-top-pill')).find(btn =>
      btn.textContent?.includes('Text to image'),
    );
    expect(imageScenePill).toBeDefined();
    await act(async () => { imageScenePill!.click(); });
    const imageEditOption = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(btn =>
      btn.textContent?.includes('Image edit'),
    );
    expect(imageEditOption).toBeDefined();
    await act(async () => { imageEditOption!.click(); });
    await flushTrackingV2();

    const allClicks = events.filter(e => e.event_name === 'element_clicked');
    expect(allClicks).toHaveLength(6);
    expect(allClicks[3]!.properties).toMatchObject({
      page: 'studio',
      area: 'composer',
      element: 'design_module_select',
      option_value: 'web_clone',
      position: 6,
    });
    expect(allClicks[4]!.properties).toMatchObject({
      page: 'studio',
      area: 'composer',
      element: 'design_format_select',
      option_value: 'html',
    });
    expect(allClicks[5]!.properties).toMatchObject({
      page: 'studio',
      area: 'composer',
      element: 'image_scene_select',
      option_value: 'image_edit',
    });
    for (const click of allClicks) {
      expect(click.properties).not.toHaveProperty('scene');
    }
  });
});
