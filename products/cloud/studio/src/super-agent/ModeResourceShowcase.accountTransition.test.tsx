// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { designRoutes } from '../../../shared/design-project';
import type { SuperAgentResourceCatalog } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { clearSuperAgentCache } from './superAgentClient';
import { clearDesignCatalogCache } from '../design/designClient';
import { setPrivateSwrIdentity } from '../motion/swrCache';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import {
  dispatchCloudSignOutAccountChanged,
  setCachedCloudDisklessMode,
  setCloudAuthHint,
} from '../utils/cloudRuntime';
import { ModeResourceShowcase, SUPER_AGENT_MODES } from './ModeResourceShowcase';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const DESIGN_TEMPLATE_TITLE = 'Signed-in Landing Template';
const WORKSPACE_BRAND_KIT_TITLE = 'Signed-in Brand Kit';

function resourceCatalog(items: SuperAgentResourceCatalog['items'], params: URLSearchParams): SuperAgentResourceCatalog {
  return {
    counts: {
      assets: items.filter(item => item.kind === 'asset').length,
      brandKits: 0,
      officialBrandKits: 0,
      motionTemplates: 0,
      designTemplates: items.filter(item => item.kind === 'design-template').length,
      skills: 0,
      designSkills: 0,
      designProjects: 0,
      motionProjects: 0,
      mediaProvidersAvailable: 0,
    },
    items,
    generatedAt: Date.now(),
    ...(params.get('kind') === 'asset' ? { assetPage: { total: items.length, nextOffset: null } } : {}),
  };
}

let container: HTMLDivElement;
let root: Root;
let originalFetch: typeof fetch;
let signedIn = false;
const resourceRequests: string[] = [];

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  originalFetch = globalThis.fetch;
  signedIn = false;
  resourceRequests.length = 0;
  clearSuperAgentCache();
  clearDesignCatalogCache();
  setPrivateSwrIdentity(null);
  setCloudFeatureOverridesForTest(null);
  setCachedCloudDisklessMode(true);
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), location.origin);
    if (url.pathname === '/motion-api/brand-kits/catalog') {
      return Response.json({ schemaVersion: 1, repository: '', revision: '', entries: [] }, { status: 404 });
    }
    if (!url.pathname.endsWith('/super-agent/resources')) return originalFetch(input, init);
    resourceRequests.push(url.pathname + url.search);
    if (!signedIn) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    const kind = url.searchParams.get('kind');
    const items: SuperAgentResourceCatalog['items'] = kind === 'brand-kit'
      ? [{ id: 'brand-kit-1', kind: 'brand-kit', title: WORKSPACE_BRAND_KIT_TITLE, subtitle: 'Developer Tools', swatches: ['#000000', '#ffffff'] }]
      : kind === 'design-template'
        ? [{ id: 'template-1', kind: 'design-template', title: DESIGN_TEMPLATE_TITLE, subtitle: 'prototype', scenario: 'prototype', previewUrl: '/media/template-1' }]
        : [];
    return Response.json(resourceCatalog(items, url.searchParams));
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.fetch = originalFetch;
  clearSuperAgentCache();
  clearDesignCatalogCache();
  setPrivateSwrIdentity(null);
  setCloudFeatureOverridesForTest(null);
  setCachedCloudDisklessMode(null);
  setCloudAuthHint(null);
  vi.restoreAllMocks();
});

async function flush(ms = 30) {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms));
  });
}

async function renderShowcase() {
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <ModeResourceShowcase
        mode={SUPER_AGENT_MODES.find(mode => mode.id === 'design')!}
        attachments={[]}
        composer={null}
        onToggleAttachment={vi.fn()}
        onApplyTemplate={vi.fn()}
        onPickPrompt={vi.fn()}
        onOpenAllResources={vi.fn()}
        onClose={vi.fn()}
      />
    </I18nProvider>,
  ));
  await flush();
}

function filterButton(label: string) {
  // Filter chips render as role="tab" with their item count inside the same button.
  return [...container.querySelectorAll<HTMLButtonElement>('button[role="tab"]')]
    .find(button => button.textContent?.trim().startsWith(label));
}

it('loads real design resources after in-place sign-in and clears them on sign-out', async () => {
  // Guest landing: the mounted workspace keeps an empty catalog without any auth-only request.
  setCloudAuthHint('guest');
  await renderShowcase();
  expect(resourceRequests).toEqual([]);
  expect(container.textContent).not.toContain(DESIGN_TEMPLATE_TITLE);

  // Popup or One Tap sign-in announces itself with motion:account-changed only.
  signedIn = true;
  await act(async () => {
    setCloudAuthHint('authenticated');
    window.dispatchEvent(new Event('motion:account-changed'));
  });
  await flush(80);
  expect(resourceRequests.some(url => url.includes('kind=design-template'))).toBe(true);
  expect(container.textContent).toContain(DESIGN_TEMPLATE_TITLE);

  // A confirmed sign-out must drop the previous account's private resources in place.
  signedIn = false;
  await act(async () => {
    dispatchCloudSignOutAccountChanged();
  });
  await flush(80);
  expect(container.textContent).not.toContain(DESIGN_TEMPLATE_TITLE);
});

it('replaces guest brand kits with the signed-in account brand kits and clears them on sign-out', async () => {
  setCloudAuthHint('guest');
  await renderShowcase();
  const brandKitFilter = filterButton('Brand Kits');
  expect(brandKitFilter).toBeTruthy();
  await act(async () => brandKitFilter!.click());
  await flush();
  expect(container.textContent).not.toContain(WORKSPACE_BRAND_KIT_TITLE);
  expect(resourceRequests.filter(url => url.includes('kind=brand-kit'))).toEqual([]);

  signedIn = true;
  await act(async () => {
    setCloudAuthHint('authenticated');
    window.dispatchEvent(new Event('motion:account-changed'));
  });
  await flush(80);
  expect(resourceRequests.some(url => url.includes('kind=brand-kit'))).toBe(true);
  expect(container.textContent).toContain(WORKSPACE_BRAND_KIT_TITLE);

  signedIn = false;
  await act(async () => {
    dispatchCloudSignOutAccountChanged();
  });
  await flush(80);
  expect(container.textContent).not.toContain(WORKSPACE_BRAND_KIT_TITLE);
});

it('loads paginated public design catalog and official brand kits in Cloud Design Studio without hitting private resource endpoints as guest', async () => {
  setCloudFeatureOverridesForTest({ designStudio: true });
  setCloudAuthHint('guest');
  const originalImpl = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), location.origin);
    if (url.pathname === '/motion-api/design/catalog/templates') {
      const cursor = url.searchParams.get('cursor');
      if (!cursor) {
        return Response.json({
          items: [
            {
              id: 'proto-1',
              title: 'Guest SaaS Prototype',
              description: 'Starter prototype',
              scenario: 'prototype',
              category: 'SaaS',
              tags: ['saas'],
              entry: 'index.html',
              previewUrl: '/motion-api/design/catalog/templates/proto-1/preview/index.html',
              examplePrompt: null,
              license: 'Apache-2.0',
              source: 'open-design',
            },
          ],
          nextCursor: 'page-2',
        });
      }
      return Response.json({
        items: [
          {
            id: 'deck-1',
            title: 'Guest Investor Deck',
            description: 'Starter slide deck',
            scenario: 'deck',
            category: 'Pitch',
            tags: ['deck'],
            entry: 'index.html',
            previewUrl: '/motion-api/design/catalog/templates/deck-1/preview/index.html',
            examplePrompt: null,
            license: 'Apache-2.0',
            source: 'open-design',
          },
        ],
        nextCursor: null,
      });
    }
    if (url.pathname === '/motion-api/design/catalog/skills') {
      return Response.json({
        skills: [
          {
            id: 'skill-ui-1',
            title: 'Guest Design Skill',
            description: 'UI craft skill',
            scenario: 'prototype',
            category: 'Craft',
            examplePrompt: null,
          },
        ],
      });
    }
    if (url.pathname === '/motion-api/brand-kits/catalog') {
      return Response.json({
        schemaVersion: 1,
        repository: 'open-design',
        revision: '1',
        entries: [
          {
            id: 'brand-official-1',
            name: 'Guest Official Brand',
            category: 'Technology',
            description: 'Official brand kit',
            appearance: 'Light',
            colors: ['#111111', '#ffffff'],
            tags: ['tech'],
            sourceUrl: 'https://example.com',
            sample: { name: 'Guest Official Brand', style: { primary: '#111111', background: '#ffffff', foreground: '#111111' }, colors: ['#111111', '#ffffff'] },
            files: [],
          },
        ],
      });
    }
    return originalImpl(input, init);
  });

  await renderShowcase();
  expect(resourceRequests).toEqual([]);
  expect(filterButton('All templates')?.textContent).toContain('2');
  expect(filterButton('Prototype')?.textContent).toContain('1');
  expect(filterButton('Slide deck')?.textContent).toContain('1');
  expect(filterButton('Brand Kits')?.textContent).toContain('1');
  expect(container.textContent).toContain('Guest SaaS Prototype');

  await act(async () => filterButton('Brand Kits')!.click());
  await flush();
  expect(container.textContent).toContain('Guest Official Brand');
  expect(resourceRequests).toEqual([]);

  await act(async () => filterButton('Design Skills')!.click());
  await flush();
  expect(container.textContent).toContain('Guest Design Skill');
  const expectedCoverUrl = designRoutes.catalogSkillCover('skill-ui-1');
  const skillCoverImg = container.querySelector<HTMLImageElement>(
    `.om-sa-showcase-thumb img[src="${expectedCoverUrl}"]`,
  );
  expect(skillCoverImg).toBeTruthy();
  expect(resourceRequests).toEqual([]);
});

it('recovers and displays templates when cold-start account summary hydrates cache owner mid-fetch', async () => {
  signedIn = true;
  setCloudFeatureOverridesForTest({ designStudio: true });
  setCloudAuthHint('unknown');

  let releaseFirstFetch!: () => void;
  const firstFetchGate = new Promise<void>(resolve => {
    releaseFirstFetch = resolve;
  });
  let templateCall = 0;
  const originalImpl = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), location.origin);
    if (url.pathname.endsWith('/super-agent/resources') && url.searchParams.get('kind') === 'design-template') {
      templateCall += 1;
      if (templateCall === 1) await firstFetchGate;
      return Response.json(resourceCatalog([{
        id: 'template-hydrated-1',
        kind: 'design-template',
        title: DESIGN_TEMPLATE_TITLE,
        subtitle: 'prototype',
        scenario: 'prototype',
        previewUrl: '/motion-api/design/catalog/templates/template-hydrated-1/preview/example.html',
      }], url.searchParams));
    }
    return originalImpl(input, init);
  });

  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <ModeResourceShowcase
        mode={SUPER_AGENT_MODES.find(mode => mode.id === 'design')!}
        modeOptions={{ designFormat: 'html', designScenario: 'prototype' }}
        attachments={[]}
        composer={null}
        onToggleAttachment={vi.fn()}
        onApplyTemplate={vi.fn()}
        onPickPrompt={vi.fn()}
        onOpenAllResources={vi.fn()}
        onClose={vi.fn()}
      />
    </I18nProvider>,
  ));
  await flush();

  // Simulate account/summary resolving while the initial request is still in flight.
  await act(async () => {
    setPrivateSwrIdentity({ userId: 'u-hydrated', workspaceId: 'ws-hydrated' });
  });
  releaseFirstFetch();
  await flush(80);

  expect(templateCall).toBeGreaterThanOrEqual(2);
  expect(filterButton('All templates')?.textContent).toContain('1');
  expect(container.textContent).toContain(DESIGN_TEMPLATE_TITLE);
});

it('shows the Design Skills tab count immediately on initial Design Studio load without requiring a click', async () => {
  signedIn = true;
  setCloudFeatureOverridesForTest({ designStudio: true });
  setCloudAuthHint('authenticated');
  const originalImpl = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), location.origin);
    if (url.pathname.endsWith('/super-agent/resources') && url.searchParams.get('kind') === 'design-skill') {
      return Response.json(resourceCatalog([
        { id: 'skill-1', kind: 'design-skill', title: 'Poster Grid', subtitle: 'layout' },
        { id: 'skill-2', kind: 'design-skill', title: 'Deck Motion', subtitle: 'slides' },
      ], url.searchParams));
    }
    return originalImpl(input, init);
  });

  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <ModeResourceShowcase
        mode={SUPER_AGENT_MODES.find(mode => mode.id === 'design')!}
        modeOptions={{ designFormat: 'html', designScenario: 'prototype' }}
        attachments={[]}
        composer={null}
        onToggleAttachment={vi.fn()}
        onApplyTemplate={vi.fn()}
        onPickPrompt={vi.fn()}
        onOpenAllResources={vi.fn()}
        onClose={vi.fn()}
      />
    </I18nProvider>,
  ));
  await flush(80);

  expect(filterButton('Design Skills')?.textContent).toContain('2');
});
