// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { CloudDesignLanding } from '../../../packages/opendesign-studio/src/components/cloud/CloudDesignLanding';
import { OpenDesignLocaleProvider } from '../../../packages/opendesign-studio/src/i18n';
import type { DesignCloudClient } from '../../../packages/opendesign-studio/src/providers/design-cloud-client';
import { StudioFilterRail, studioFilterTabId } from './StudioFilterRail';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('StudioFilterRail accessibility, focus reveal, and layout guardrails', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('supports arrow-key navigation, roving tabindex, and tab/panel ARIA associations', () => {
    const items = [
      { id: 'all', label: 'All games' },
      { id: 'top-earning', label: 'Top earning' },
      { id: 'channel:news', label: 'Community' },
      { id: 'genre:puzzle', label: 'Puzzle' },
    ];
    const primaryIds = new Set(['all', 'top-earning', 'channel:news']);

    function Harness() {
      const [active, setActive] = useState('all');
      const activePanel = active.startsWith('channel:') ? active.slice('channel:'.length) : 'templates';
      return (
        <I18nProvider initialLocale="en">
          <StudioFilterRail
            items={items}
            activeId={active}
            scopeKey="game"
            onSelect={setActive}
            ariaLabel="Game Studio"
            idPrefix="game-sfr"
            getPanelId={id => `panel-${id.startsWith('channel:') ? id.slice('channel:'.length) : 'templates'}`}
            primaryIds={primaryIds}
            sticky={false}
          />
          <div
            role="tabpanel"
            id={`panel-${activePanel}`}
            aria-labelledby={studioFilterTabId('game-sfr', active)}
          >
            {active}
          </div>
        </I18nProvider>
      );
    }

    act(() => {
      root.render(<Harness />);
    });

    const primaryTabs = () => Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="tablist"] > [role="tab"]'),
    );
    expect(primaryTabs().map(tab => tab.tabIndex)).toEqual([0, -1, -1]);
    expect(primaryTabs()[0]!.getAttribute('aria-controls')).toBe('panel-templates');
    expect(primaryTabs()[2]!.getAttribute('aria-controls')).toBe('panel-news');

    const tabpanel = () => container.querySelector<HTMLElement>('[role="tabpanel"]')!;
    expect(tabpanel().getAttribute('aria-labelledby')).toBe(primaryTabs()[0]!.id);

    act(() => {
      primaryTabs()[0]!.focus();
      primaryTabs()[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(primaryTabs()[1]!.getAttribute('aria-selected')).toBe('true');
    expect(primaryTabs().map(tab => tab.tabIndex)).toEqual([-1, 0, -1]);
    expect(document.activeElement).toBe(primaryTabs()[1]);

    act(() => {
      primaryTabs()[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });
    expect(primaryTabs()[2]!.getAttribute('aria-selected')).toBe('true');
    expect(tabpanel().id).toBe('panel-news');
    expect(tabpanel().getAttribute('aria-labelledby')).toBe(primaryTabs()[2]!.id);

    act(() => {
      primaryTabs()[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    });
    expect(primaryTabs()[0]!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(primaryTabs()[0]);

    // Selecting an overflow category keeps a visible selected tab and tab stop on the More trigger.
    const overflowOption = container.querySelector<HTMLButtonElement>('.om-sfr-more-item')!;
    act(() => {
      overflowOption.click();
    });
    const moreTrigger = container.querySelector<HTMLButtonElement>('.om-sfr-more-trigger')!;
    expect(moreTrigger.getAttribute('role')).toBe('tab');
    expect(moreTrigger.getAttribute('aria-selected')).toBe('true');
    expect(moreTrigger.getAttribute('aria-controls')).toBe('panel-templates');
    expect(moreTrigger.id).toBe(studioFilterTabId('game-sfr', 'genre:puzzle'));
    expect(moreTrigger.tabIndex).toBe(0);
    expect(primaryTabs().map(tab => tab.tabIndex)).toEqual([-1, -1, -1]);
    expect(tabpanel().getAttribute('aria-labelledby')).toBe(moreTrigger.id);
    expect(overflowOption.getAttribute('aria-controls')).toBeNull();

    // Reopening the More popover keeps a single selected tab controlling the panel.
    act(() => {
      moreTrigger.click();
    });
    expect(moreTrigger.getAttribute('aria-expanded')).toBe('true');
    expect(moreTrigger.getAttribute('role')).toBeNull();
    expect(moreTrigger.getAttribute('aria-selected')).toBeNull();
    expect(moreTrigger.getAttribute('aria-controls')).toBeNull();
    const openSelectedTabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"][aria-selected="true"]');
    expect(openSelectedTabs).toHaveLength(1);
    expect(openSelectedTabs[0]).toBe(overflowOption);
    expect(openSelectedTabs[0]!.id).toBe(studioFilterTabId('game-sfr', 'genre:puzzle'));
    expect(openSelectedTabs[0]!.getAttribute('aria-controls')).toBe('panel-templates');
    expect(tabpanel().getAttribute('aria-labelledby')).toBe(openSelectedTabs[0]!.id);

    // Closing the More popover hands single-tab selection ownership back to the trigger.
    act(() => {
      moreTrigger.click();
    });
    expect(moreTrigger.getAttribute('role')).toBe('tab');
    expect(moreTrigger.getAttribute('aria-selected')).toBe('true');
    expect(moreTrigger.getAttribute('aria-controls')).toBe('panel-templates');
    expect(overflowOption.getAttribute('aria-controls')).toBeNull();

    // Arrow navigation from the active overflow trigger moves cleanly back onto primary tabs.
    act(() => {
      moreTrigger.focus();
      moreTrigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(primaryTabs()[0]!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(primaryTabs()[0]);
  });

  it('reveals a headroom-hidden sticky rail immediately when focus enters it', () => {
    const scroller = document.createElement('div');
    scroller.className = 'om-sa-messages';
    let scrollTop = 0;
    Object.defineProperty(scroller, 'scrollTop', {
      get: () => scrollTop,
      set: (v: number) => { scrollTop = v; },
      configurable: true,
    });
    scroller.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600);
    container.appendChild(scroller);

    const mountHost = document.createElement('div');
    scroller.appendChild(mountHost);
    const localRoot = createRoot(mountHost);

    try {
      act(() => {
        localRoot.render(
          <I18nProvider initialLocale="en">
            <StudioFilterRail
              items={[{ id: 'all', label: 'All games' }, { id: 'top-earning', label: 'Top earning' }]}
              activeId="all"
              scopeKey="game"
              onSelect={() => {}}
              ariaLabel="Game Studio"
              sticky
            />
          </I18nProvider>,
        );
      });

      const sentinel = mountHost.querySelector<HTMLElement>('.om-sfr-sentinel')!;
      sentinel.getBoundingClientRect = () => new DOMRect(0, -100, 800, 1);

      // Scroll down past the 28px headroom threshold to hide the sticky rail.
      act(() => {
        scrollTop = 430;
        scroller.dispatchEvent(new Event('scroll'));
      });
      const rail = mountHost.querySelector<HTMLElement>('[data-studio-filter-rail="true"]')!;
      expect(rail.getAttribute('data-stuck')).toBe('true');
      expect(rail.getAttribute('data-headroom-hidden')).toBe('true');

      // Focusing a tab inside the rail must immediately reveal it.
      const firstTab = rail.querySelector<HTMLButtonElement>('[role="tab"]')!;
      act(() => {
        firstTab.focus();
      });
      expect(rail.getAttribute('data-headroom-hidden')).toBeNull();
    } finally {
      act(() => localRoot.unmount());
    }
  });

  it('guards CSS rules for narrow-pane wrapping, reduced-motion visibility, overlay stacking, and legacy override removal', () => {
    const railCss = readFileSync(path.resolve(__dirname, './studioFilterRail.css'), 'utf8');
    const revealCss = readFileSync(path.resolve(__dirname, './studioTemplateReveal.css'), 'utf8');
    const gameCss = readFileSync(path.resolve(__dirname, '../super-agent/gameComposer.css'), 'utf8');
    const superAgentCss = readFileSync(path.resolve(__dirname, '../super-agent/superAgent.css'), 'utf8');
    const adsStageCss = readFileSync(path.resolve(__dirname, '../scenario/scenarioAdsKitStage.css'), 'utf8');
    const scenarioCss = readFileSync(path.resolve(__dirname, '../scenario/scenario.css'), 'utf8');
    const cloudLandingCss = readFileSync(
      path.resolve(__dirname, '../../../packages/opendesign-studio/src/components/cloud/CloudDesignLanding.module.css'),
      'utf8',
    );

    // Narrow-pane wrapping and bounded expanded search.
    expect(railCss).toMatch(/flex-wrap:\s*wrap;/);
    expect(railCss).toMatch(/width:\s*min\(184px,\s*100%\);/);
    // Tail controls stay intrinsic width so narrow screens keep Game/Video/Design Studio search inline when space permits.
    expect(railCss).toMatch(/:root \[data-studio-filter-rail="true"\] :is\(\.om-sa-design-bar-controls, \.om-sa-game-bar-controls, \.om-ads-collection-tools\)\s*\{[^}]*width:\s*auto;/);
    expect(superAgentCss).toContain('.om-sa-showcase-bar:not([data-studio-filter-rail="true"]) .om-sa-game-bar-controls');
    expect(superAgentCss).toContain('.om-sa-showcase-bar:not([data-studio-filter-rail="true"]) .om-sa-design-bar-controls');
    expect(gameCss).toContain('.om-sa-showcase-bar:not([data-studio-filter-rail="true"]):has(.om-sa-game-bar-controls)');
    // Selected capsule stays visible (transition: none, not display: none) under reduced motion,
    // and studio-specific sticky rail / search transition selectors are neutralized too.
    expect(railCss).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*\.om-sa-showcase-tab-glide\s*\{[^}]*display:\s*block;[^}]*transition:\s*none;/);
    expect(railCss).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*:root \.om-sa-stream\[data-mode='game'\] \.om-sa-showcase-bar\[data-studio-filter-rail="true"\][\s\S]*:root \.om-sume-templates-section \[data-studio-filter-rail="true"\] \.om-ads-template-search[\s\S]*transition:\s*none;/);
    expect(gameCss).not.toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*\.om-sa-showcase-tab-glide\s*\{[^}]*display:\s*none;/);
    // Standalone CloudDesignLanding button resets wrap rail exclusions in :where() to avoid specificity inflation.
    expect(cloudLandingCss).toContain(':where(:not([data-studio-filter-rail="true"] button))');
    expect(cloudLandingCss).not.toMatch(/\.landing button[^{]*:not\(\[data-studio-filter-rail="true"\] button\)(?!\))/);
    // Live preview artwork stays below annotation overlays and corner badges.
    expect(revealCss).toMatch(/\.om-design-card-thumb\s*>\s*\.om-design-thumb-art\s*\{[^}]*z-index:\s*1;/);
    expect(revealCss).toMatch(/\.om-design-card-thumb\s*>\s*:not\(\.om-design-thumb-skeleton-layer\):not\(\.om-design-thumb-art\)\s*\{[^}]*z-index:\s*2;/);
    // Legacy Game Studio & Marketing Studio selectors no longer defeat StudioFilterRail.
    expect(gameCss).not.toContain(".om-sa-mode-showcase[data-game-layout='tabs'] .om-sa-game-search");
    expect(gameCss).not.toContain(".om-sa-mode-showcase[data-game-layout='tabs'] .om-sa-game-showcase-tabs .om-sa-game-showcase-tab");
    expect(adsStageCss).not.toContain('.om-ads-template-search');
    expect(scenarioCss).not.toMatch(/\.om-ads-template-search[^{]*\{[^}]*!important/);
  });

  it('aligns CloudDesignLanding catalogOnly with StudioFilterRail and switches between templates and design systems', () => {
    const primaryIds = new Set(['all', 'prototype', 'mobile-app', 'deck', 'webgl']);
    act(() => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <OpenDesignLocaleProvider locale="zh-CN">
            <CloudDesignLanding
              catalogOnly
              hosted={false}
              pilotEnabled
              workspaceReadOnly={false}
              client={{ buildTemplatePreviewUrl: () => 'about:blank' } as DesignCloudClient}
              templates={[
                { templateId: 'mobile-app', title: 'Mobile demo', entryPath: 'index.html' },
                { templateId: 'blog-post', title: 'Doc demo', entryPath: 'index.html' },
              ]}
              systems={[
                { id: 'sample', name: 'Sample system', category: 'Brand', description: '', swatches: [], previewPages: [], readOnly: true },
              ]}
              projects={[]}
              create={async () => {}}
              renderProject={() => null}
              renderCatalogFilterRail={railProps => (
                <StudioFilterRail
                  items={railProps.items}
                  activeId={railProps.activeId}
                  scopeKey="cloud-design-catalog"
                  onSelect={railProps.onSelect}
                  ariaLabel="Template filters"
                  primaryIds={primaryIds}
                  sticky={false}
                />
              )}
            />
          </OpenDesignLocaleProvider>
        </I18nProvider>,
      );
    });

    const rail = container.querySelector<HTMLElement>('[data-studio-filter-rail="true"]');
    expect(rail).not.toBeNull();
    // Primary tabs stay on the main rail; Document + Design Systems move into More.
    const primaryLabels = Array.from(rail!.querySelectorAll<HTMLButtonElement>('[role="tablist"] > [role="tab"]'))
      .map(el => el.textContent);
    expect(primaryLabels.some(text => text?.includes('全部模板'))).toBe(true);
    expect(primaryLabels.some(text => text?.includes('移动应用'))).toBe(true);

    const systemsTab = Array.from(rail!.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
      .find(el => el.textContent?.includes('设计体系'));
    expect(systemsTab).toBeDefined();

    act(() => {
      systemsTab!.click();
    });
    expect(container.textContent).toContain('Sample system');
    expect(container.textContent).not.toContain('Mobile demo');

    const allTab = Array.from(rail!.querySelectorAll<HTMLButtonElement>('[role="tablist"] > [role="tab"]'))
      .find(el => el.textContent?.includes('全部模板'))!;
    act(() => {
      allTab.click();
    });
    expect(container.textContent).toContain('Mobile demo');
    expect(container.textContent).toContain('Doc demo');
  });
});
