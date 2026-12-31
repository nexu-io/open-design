// @vitest-environment jsdom
import { act, createRef, type RefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { GalleryTemplate } from '../../../shared/catalog';
import { I18nProvider } from '../i18n/I18n';
import { MotionTemplateShelf } from './MotionTemplateShelf';
import type { ExploreViewState } from './exploreViewState';
import { send } from './reporting';
import { reportCreativeClick } from './exploreTracking';

const template = (id: string, brand?: string, uses = ['Product launch']) =>
  ({ id, title: id, description: '', tags: [], brand, uses, industries: [] }) as unknown as GalleryTemplate;
const catalog = [template('a1', 'Acme'), template('a2', 'Acme'), template('b1', 'Beta'), template('plain')];

vi.mock('./useCoveredTemplates', () => ({ useCoveredTemplates: () => ({ catalog, firstPage: null, failed: false, retry: vi.fn() }) }));
vi.mock('./useTemplatePlayback', () => ({ useTemplatePlayback: () => new Set<string>() }));
const openLibrary = vi.fn();
vi.mock('./WorkspaceChromeContext', () => ({ useWorkspaceChrome: () => ({ openLibrary, workspace: { create: vi.fn() }, switchingDisabled: false }) }));
vi.mock('./reporting', () => ({ send: vi.fn(), optionId: (value: string) => ({ option_id: value }) }));
vi.mock('./exploreTracking', () => ({ reportCreativeClick: vi.fn() }));
vi.mock('./tracking', () => ({ trackMotion: vi.fn() }));

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  HTMLDialogElement.prototype.close ??= function () { this.open = false; };
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

test('Motion templates offer a TOP 100 brands series grid that opens BrandStoriesDialog', async () => {
  await act(async () => root.render(<I18nProvider initialLocale="en"><MotionTemplateShelf root={createRef()} active /></I18nProvider>));
  expect(host.querySelector('header button')?.textContent).toBe('Template library');
  const pills = [...host.querySelectorAll<HTMLButtonElement>('.om-filter-pill')];
  expect(pills.map(pill => pill.getAttribute('aria-label')).slice(0, 2)).toEqual(['All', 'TOP 100 brands']);
  expect(pills[0].querySelector('.om-filter-pill-count')?.textContent).toBe('4');
  expect(host.querySelector('.sr-only[role=status]')?.textContent).toBe('4 templates');

  await act(async () => pills[1]!.click());
  expect(pills[1]!.getAttribute('aria-pressed')).toBe('true');
  expect(send).toHaveBeenCalledWith('ui_click', expect.objectContaining({ element: 'category_select', filter_group: 'brand', option_id: 'top-100-brands' }));
  expect(pills[0].querySelector('.om-filter-pill-count')?.textContent).toBe('4');
  expect(host.querySelector('.sr-only[role=status]')?.textContent).toBe('2 brands · 3 works');
  const seriesCards = [...host.querySelectorAll<HTMLButtonElement>('[data-series-id]')];
  expect(seriesCards).toHaveLength(2);
  expect(seriesCards.map(card => card.textContent).join(' ')).toContain('Acme');
  expect(seriesCards.map(card => card.textContent).join(' ')).toContain('Beta');
  expect(seriesCards.map(card => card.textContent).join(' ')).not.toContain('plain');

  await act(async () => seriesCards[0]!.querySelector('button')!.click());
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog).not.toBeNull();
  const compareBtn = [...dialog!.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.includes('Compare'));
  expect(compareBtn).toBeDefined();
  await act(async () => compareBtn!.click());
  const comparedIds = [...host.querySelectorAll('[data-template-id]')].map(node => node.getAttribute('data-template-id'));
  expect(comparedIds).not.toContain('a1');
  expect(comparedIds).not.toContain('a2');
  expect(comparedIds).toContain('b1');
});

test('Motion templates expand filtered results in place on Show more when maxItems is set', async () => {
  const original = [...catalog];
  try {
    catalog.splice(0, catalog.length, ...Array.from({ length: 12 }, (_, index) => template(`match-${index}`, 'Acme')));
    await act(async () => root.render(<I18nProvider initialLocale="en"><MotionTemplateShelf root={createRef()} active maxItems={4} /></I18nProvider>));
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Acme');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelectorAll('[data-template-id]')).toHaveLength(4);
    const showMore = host.querySelector<HTMLButtonElement>('.om-home-more')!;
    expect(showMore.textContent).toBe('Show more');
    await act(async () => showMore.click());
    expect(host.querySelectorAll('[data-template-id]')).toHaveLength(12);
  } finally {
    catalog.splice(0, catalog.length, ...original);
  }
});

test('Motion templates expand compared results in place on Show more without restoring the excluded brand', async () => {
  const original = [...catalog];
  try {
    catalog.splice(
      0,
      catalog.length,
      template('acme-1', 'Acme'),
      ...Array.from({ length: 6 }, (_, index) => template(`other-${index}`, `Brand ${index}`)),
    );
    await act(async () => root.render(<I18nProvider initialLocale="en"><MotionTemplateShelf root={createRef()} active maxItems={4} /></I18nProvider>));
    const pills = [...host.querySelectorAll<HTMLButtonElement>('.om-filter-pill')];
    await act(async () => pills[1]!.click());
    const acmeCard = [...host.querySelectorAll<HTMLElement>('[data-series-id]')].find(card => card.textContent?.includes('Acme'))!;
    await act(async () => acmeCard.querySelector('button')!.click());
    const dialog = document.querySelector('[role="dialog"]')!;
    const compareBtn = [...dialog.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.includes('Compare'))!;
    await act(async () => compareBtn.click());
    expect(host.querySelectorAll('[data-template-id]')).toHaveLength(4);
    openLibrary.mockClear();
    const showMore = [...host.querySelectorAll<HTMLButtonElement>('button')].filter(btn => btn.textContent === 'Show more');
    expect(showMore).toHaveLength(1);
    await act(async () => showMore[0]!.click());
    expect(openLibrary).not.toHaveBeenCalled();
    const ids = [...host.querySelectorAll('[data-template-id]')].map(node => node.getAttribute('data-template-id'));
    expect(ids).toHaveLength(6);
    expect(ids).not.toContain('acme-1');
  } finally {
    catalog.splice(0, catalog.length, ...original);
  }
});

test('Motion templates support live search, sort, and zero-result recovery', async () => {
  await act(async () => root.render(<I18nProvider initialLocale="en"><MotionTemplateShelf root={createRef()} active /></I18nProvider>));
  const input = host.querySelector<HTMLInputElement>('input[type="search"]');
  expect(input).not.toBeNull();

  const setInput = async (value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input!.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  await setInput('Acme');
  expect(host.textContent).toContain('2 templates');
  const matchedIds = [...host.querySelectorAll('[data-template-id]')].map(node => node.getAttribute('data-template-id'));
  expect(matchedIds).toEqual(['a1', 'a2']);

  await setInput('zzznomatch999');
  expect(host.querySelector('[data-search-recovery]')).not.toBeNull();
  const clearBtn = [...host.querySelectorAll<HTMLButtonElement>('[data-search-recovery] button')].find(btn => btn.textContent?.includes('Clear search'));
  expect(clearBtn).toBeDefined();
  await act(async () => clearBtn!.click());
  expect(input!.value).toBe('');
  expect(host.querySelector('.sr-only[role=status]')?.textContent).toBe('4 templates');
});

test('the Explore preview omits the total while retaining the accessible card count and View all', async () => {
  openLibrary.mockClear();
  vi.mocked(reportCreativeClick).mockClear();
  await act(async () => root.render(<I18nProvider initialLocale="en">
    <MotionTemplateShelf root={createRef()} active maxItems={2} tracking={{ page: 'explore', area: 'explore_feed' }} />
  </I18nProvider>));
  expect(host.querySelector('.om-muted[role="status"]')).toBeNull();
  expect(host.querySelector('.sr-only[aria-live="polite"]')?.textContent).toBe('2 templates');
  const viewAll = host.querySelector<HTMLButtonElement>('header button')!;
  expect(viewAll.textContent).toBe('View all');
  expect([...host.querySelectorAll('button')].filter(button => button.textContent === 'View all')).toEqual([viewAll]);
  expect(host.querySelector('.om-home-more')).toBeNull();
  await act(async () => viewAll.click());
  expect(openLibrary).toHaveBeenCalledExactlyOnceWith(viewAll, undefined, undefined);
  expect(reportCreativeClick).toHaveBeenCalledExactlyOnceWith('explore', 'explore_feed', 'view_all_templates', { studio: 'motion' });
});

test('Motion templates load the next batch when the shelf end scrolls into view, without a More button', async () => {
  const many = Array.from({ length: 40 }, (_, index) => template(`t${index}`));
  catalog.splice(0, catalog.length, ...many);
  const observers: { callback: IntersectionObserverCallback; node?: Element }[] = [];
  vi.stubGlobal('IntersectionObserver', class {
    entry: { callback: IntersectionObserverCallback; node?: Element };
    constructor(callback: IntersectionObserverCallback) { this.entry = { callback }; observers.push(this.entry); }
    observe(node: Element) { this.entry.node = node; }
    disconnect() {}
    unobserve() {}
  });
  const cards = () => host.querySelectorAll('.om-gallery-card:not([data-new-project])').length;
  await act(async () => root.render(<I18nProvider initialLocale="en"><MotionTemplateShelf root={createRef()} active /></I18nProvider>));
  expect(cards()).toBe(16);
  expect(host.textContent).not.toContain('More templates');
  const scrollToEnd = async () => {
    const last = observers.at(-1)!;
    await act(async () => last.callback([{ isIntersecting: true, target: last.node! } as IntersectionObserverEntry], {} as IntersectionObserver));
  };
  await scrollToEnd();
  expect(cards()).toBe(32);
  await scrollToEnd();
  expect(cards()).toBe(40);
  expect(host.querySelector('.om-shelf-sentinel')).toBeNull();
});

test('MotionTemplateShelf restores collection and search query from viewStateRef across remount', async () => {
  const viewStateRef: RefObject<ExploreViewState> = { current: {} };
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <MotionTemplateShelf root={createRef()} active maxItems={8} viewStateRef={viewStateRef} />
    </I18nProvider>,
  ));

  const topBrandsPill = [...host.querySelectorAll<HTMLButtonElement>('.om-filter-pill')]
    .find(pill => pill.getAttribute('aria-label') === 'TOP 100 brands')!;
  await act(async () => topBrandsPill.click());
  const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Acme');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(viewStateRef.current.motionCollection).toBe('top-100-brands');
  expect(viewStateRef.current.motionQuery).toBe('Acme');

  await act(async () => root.unmount());
  root = createRoot(host);
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <MotionTemplateShelf root={createRef()} active maxItems={8} viewStateRef={viewStateRef} />
    </I18nProvider>,
  ));

  const restoredPill = [...host.querySelectorAll<HTMLButtonElement>('.om-filter-pill')]
    .find(pill => pill.getAttribute('aria-label') === 'TOP 100 brands')!;
  expect(restoredPill.getAttribute('aria-pressed')).toBe('true');
  expect(host.querySelector<HTMLInputElement>('input[type="search"]')?.value).toBe('Acme');
});
