// @vitest-environment happy-dom
import { act, type RefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DesignTemplateSummary } from '../../../../shared/design-project';
import { I18nProvider } from '../../i18n/I18n';
import type { ExploreViewState } from '../../motion/exploreViewState';
import { clearDesignCatalogCache, designClient } from '../designClient';
import { HomeDesignShelf } from './HomeDesignShelf';

vi.mock('../ScaledPreviewThumb', () => ({ ScaledPreviewThumb: () => <div data-testid="thumb" /> }));

const sampleDeckTemplate: DesignTemplateSummary = {
  id: 'tpl-pitch-deck',
  title: 'Series A Pitch Deck',
  scenario: 'deck',
  category: 'Pitch',
  description: 'Investor deck template',
  entry: 'index.html',
  previewUrl: 'https://example.invalid/preview/index.html',
  examplePrompt: 'Create a Series A pitch deck',
  tags: ['pitch'],
  source: 'builtin',
  license: 'MIT',
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('IntersectionObserver', undefined);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearDesignCatalogCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('persists selected scenario in viewStateRef across unmount and remount', async () => {
  const listSpy = vi.spyOn(designClient, 'listTemplates').mockResolvedValue({
    items: [sampleDeckTemplate],
    nextCursor: null,
  });
  const viewStateRef: RefObject<ExploreViewState> = { current: {} };

  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <HomeDesignShelf active viewStateRef={viewStateRef} onSelectDesignScene={vi.fn()} onOpenProject={vi.fn()} />
    </I18nProvider>,
  ));

  const deckPill = [...host.querySelectorAll<HTMLButtonElement>('.om-filter-pill')]
    .find(pill => pill.getAttribute('aria-label') === 'Slide deck')!;
  expect(deckPill).toBeTruthy();
  await act(async () => deckPill.click());
  expect(viewStateRef.current.designScenario).toBe('deck');

  listSpy.mockClear();
  await act(async () => root.unmount());
  root = createRoot(host);
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <HomeDesignShelf active viewStateRef={viewStateRef} onSelectDesignScene={vi.fn()} onOpenProject={vi.fn()} />
    </I18nProvider>,
  ));

  const restoredDeckPill = [...host.querySelectorAll<HTMLButtonElement>('.om-filter-pill')]
    .find(pill => pill.getAttribute('aria-label') === 'Slide deck')!;
  expect(restoredDeckPill.getAttribute('aria-pressed')).toBe('true');
  expect(listSpy).toHaveBeenCalledWith(expect.objectContaining({ scenario: 'deck' }));
});
