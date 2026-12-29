// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DesignTemplateSummary } from '../../../../shared/design-project';
import * as exploreTracking from '../../motion/exploreTracking';
import { I18nProvider } from '../../i18n/I18n';
import { subscribeEntitlementModal, type EntitlementModalRequest } from '../../motion/entitlementModalBus';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../../utils/cloudRuntime';
import { clearDesignCatalogCache, designClient } from '../designClient';
import { ExploreDesignSection } from './ExploreDesignSection';
import { HomeDesignShelf } from './HomeDesignShelf';

vi.mock('../ScaledPreviewThumb', () => ({ ScaledPreviewThumb: () => <div data-testid="thumb" /> }));

const sampleTemplate: DesignTemplateSummary = {
  id: 'tpl-saas-hero',
  title: 'SaaS Landing Hero',
  scenario: 'prototype',
  category: 'SaaS',
  description: 'Clean SaaS hero layout',
  entry: 'index.html',
  previewUrl: '/motion-api/design/catalog/tpl-saas-hero/preview/index.html',
  examplePrompt: 'Build a SaaS landing page',
  tags: ['saas', 'landing'],
  source: 'builtin',
  license: 'MIT',
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('IntersectionObserver', undefined);
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('guest');
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearDesignCatalogCache();
  setCloudAuthHint(null);
  setCachedCloudDisklessMode(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('opens the Design library from a single View all header action on a full shelf', async () => {
  const items = Array.from({ length: 8 }, (_, index) => ({ ...sampleTemplate, id: 'design-' + index }));
  vi.spyOn(designClient, 'listTemplates').mockResolvedValue({ items, nextCursor: null });
  const track = vi.spyOn(exploreTracking, 'reportCreativeClick').mockImplementation(() => {});
  const select = vi.fn();
  await act(async () => root.render(<I18nProvider initialLocale="en">
    <HomeDesignShelf active onSelectDesignScene={select} onOpenProject={vi.fn()} />
  </I18nProvider>));
  expect(host.querySelectorAll('[data-design-template]')).toHaveLength(items.length);
  const viewAll = host.querySelector<HTMLButtonElement>('header button')!;
  expect(viewAll.textContent).toBe('View all');
  expect([...host.querySelectorAll('button')].filter(button => button.textContent === 'View all')).toEqual([viewAll]);
  await act(async () => viewAll.click());
  expect(select).toHaveBeenCalledExactlyOnceWith('prototype');
  expect(track).toHaveBeenCalledExactlyOnceWith('explore', 'explore_feed', 'view_all_templates', { studio: 'design' });
});

it('renders HomeDesignShelf templates for signed-out cloud guests and prompts sign-in on Use', async () => {
  const listSpy = vi.spyOn(designClient, 'listTemplates').mockResolvedValue({ items: [sampleTemplate], nextCursor: null });
  const createSpy = vi.spyOn(designClient, 'createProject').mockRejectedValue(new Error('should not be called'));
  const modals: EntitlementModalRequest[] = [];
  const unsub = subscribeEntitlementModal(req => { if (req) modals.push(req); });
  try {
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <HomeDesignShelf active onSelectDesignScene={vi.fn()} onOpenProject={vi.fn()} />
      </I18nProvider>,
    ));

    expect(listSpy).toHaveBeenCalled();
    expect(host.textContent).toContain('Design templates');
    expect(host.textContent).toContain('SaaS Landing Hero');

    // Open template detail modal and click Remix -> triggers guest sign-in modal without calling createProject.
    const cardBtn = host.querySelector<HTMLButtonElement>('.om-home-design-open')!;
    expect(cardBtn).toBeTruthy();
    await act(async () => cardBtn.click());
    const remixBtn = [...document.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.trim() === 'Remix')!;
    expect(remixBtn).toBeTruthy();
    await act(async () => remixBtn.click());

    expect(createSpy).not.toHaveBeenCalled();
    expect(modals).toContainEqual(expect.objectContaining({
      mode: 'guest',
      hookId: 'template_use',
      attribution: expect.objectContaining({ studioId: 'design', templateId: 'tpl-saas-hero', gateReason: 'guest_signin' }),
    }));
  } finally {
    unsub();
  }
});

it('renders ExploreDesignSection templates for signed-out cloud guests and prompts sign-in on Use', async () => {
  const listSpy = vi.spyOn(designClient, 'listTemplates').mockResolvedValue({ items: [sampleTemplate], nextCursor: null });
  const createSpy = vi.spyOn(designClient, 'createProject').mockRejectedValue(new Error('should not be called'));
  const modals: EntitlementModalRequest[] = [];
  const unsub = subscribeEntitlementModal(req => { if (req) modals.push(req); });
  try {
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <ExploreDesignSection active onSelectDesignScene={vi.fn()} onOpenProject={vi.fn()} />
      </I18nProvider>,
    ));

    expect(listSpy).toHaveBeenCalled();
    expect(host.textContent).toContain('SaaS Landing Hero');

    const cardBtn = host.querySelector<HTMLButtonElement>('.om-design-card')!;
    expect(cardBtn).toBeTruthy();
    await act(async () => cardBtn.click());
    const useBtn = [...document.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.trim() === 'Use')!;
    expect(useBtn).toBeTruthy();
    await act(async () => useBtn.click());

    expect(createSpy).not.toHaveBeenCalled();
    expect(modals).toContainEqual(expect.objectContaining({
      mode: 'guest',
      hookId: 'template_use',
      attribution: expect.objectContaining({ studioId: 'design', templateId: 'tpl-saas-hero', gateReason: 'guest_signin' }),
    }));
  } finally {
    unsub();
  }
});
