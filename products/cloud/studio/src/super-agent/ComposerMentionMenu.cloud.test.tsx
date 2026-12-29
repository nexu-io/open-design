// @vitest-environment happy-dom
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPENTV_API_PREFIX } from '../../../packages/opentv-contracts';
import type { SuperAgentArtifact, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { resourceAttachmentKey } from '../../../shared/super-agent';
import { clearDesignCatalogCache } from '../design/designClient';
import { I18nProvider } from '../i18n/I18n';
import { invalidateAssetListCache } from '../motion/assetClient';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { ComposerMentionMenu } from './ComposerMentionMenu';
import { clearSuperAgentCache } from './superAgentClient';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function flush(ticks = 6) {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

let container: HTMLDivElement | null = null;
let anchor: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  clearSuperAgentCache();
  invalidateAssetListCache();
  clearDesignCatalogCache();
  container = document.body.appendChild(document.createElement('div'));
  anchor = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  setCloudFeatureOverridesForTest(null);
  if (root) act(() => { root!.unmount(); });
  root = null;
  container?.remove();
  anchor?.remove();
  container = null;
  anchor = null;
  clearSuperAgentCache();
  invalidateAssetListCache();
  clearDesignCatalogCache();
  setCachedCloudDisklessMode(null);
  setCloudAuthHint(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const MOTION_PROJECT_ID = '8bc46b25-cc73-497c-9284-db902dc6b67c';
const MOTION_TEMPLATE_PROJECT_ID = '9c2f5b41-7e31-4a82-9a14-31bc9c7420aa';
const MOTION_TRASHED_PROJECT_ID = '7a1e4c20-1b22-4c33-8d44-5566778899aa';

function createCloudFetchStub(
  requestedUrls: string[],
  options: {
    extraResources?: SuperAgentResourceAttachment[];
    games?: SuperAgentResourceAttachment[];
  } = {},
) {
  const games = options.games ?? [
    {
      id: 'g1',
      kind: 'game-project',
      title: 'Neon Hopper',
      subtitle: 'platformer · Single player',
    },
  ];
  const resourceItems = [...games, ...(options.extraResources ?? [])];
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    requestedUrls.push(url);
    if (url.includes('/super-agent/files')) {
      return jsonResponse({
        items: [
          {
            id: 'game:g1:a/x.json',
            kind: 'file',
            title: 'x.json',
            subtitle: 'a',
            filePath: 'a/x.json',
            rootKey: 'game:g1',
            mimeType: 'application/json',
          },
          {
            id: 'game:g1:b/x.json',
            kind: 'file',
            title: 'x.json',
            subtitle: 'b',
            filePath: 'b/x.json',
            rootKey: 'game:g1',
            mimeType: 'application/json',
          },
        ],
      });
    }
    if (url.includes('/super-agent/resources')) {
      const parsed = new URL(url, 'https://studio.invalid');
      const query = (parsed.searchParams.get('query') ?? '').trim().toLowerCase();
      const filtered = query
        ? resourceItems.filter(item =>
            `${item.title} ${item.subtitle ?? ''} ${item.id}`.toLowerCase().includes(query),
          )
        : resourceItems;
      return jsonResponse({
        items: filtered,
        counts: {
          assets: 0,
          brandKits: 0,
          officialBrandKits: 0,
          motionTemplates: 0,
          designTemplates: 0,
          skills: 0,
          designSkills: 0,
          designProjects: 0,
          motionProjects: resourceItems.filter(item => item.kind === 'motion-project').length,
          mediaProvidersAvailable: 0,
          workflows: 0,
          models: 0,
          games: games.length,
        },
      });
    }
    if (new URL(url, 'https://studio.invalid').pathname === '/motion-api/projects') {
      return jsonResponse({
        activeId: MOTION_PROJECT_ID,
        projects: [
          {
            id: MOTION_PROJECT_ID,
            title: '晨光',
            createdAt: 100,
            openedAt: 200,
          },
          {
            id: MOTION_TEMPLATE_PROJECT_ID,
            title: 'Product Teaser',
            templateId: 'kinetic-launch',
            createdAt: 90,
            openedAt: 150,
          },
          {
            id: MOTION_TRASHED_PROJECT_ID,
            title: 'Trashed Cut',
            trashedAt: 1700000000000,
            createdAt: 50,
            openedAt: 60,
          },
        ],
      });
    }
    if (url.includes('/phase1/call') && init?.method === 'POST') {
      return jsonResponse({
        assets: [
          {
            id: 'asset-hero-1',
            name: 'Hero Sprite Sheet',
            modality: 'image',
            currentVersionId: 'ver-1',
            versions: [{ id: 'ver-1', model: 'gpt-image-1', source: 'generated' }],
          },
        ],
        total: 1,
      });
    }
    if (url.includes('/template-catalog')) {
      return jsonResponse({
        items: [
          {
            id: 'kinetic-launch',
            title: 'Kinetic Launch Reel',
            subtitle: 'Product launch',
            collection: 'launch',
            posterUrl: '/motion-api/templates/kinetic-launch/poster.webp',
            tags: ['launch'],
          },
        ],
        total: 1,
        next: null,
      });
    }
    if (url.includes('/design/catalog/templates')) {
      return jsonResponse({
        items: [
          {
            id: 'saas-landing-01',
            title: 'SaaS Hero Landing',
            description: 'Clean landing page',
            scenario: 'website',
            category: 'marketing',
            tags: ['saas'],
            entry: 'index.html',
            previewUrl: '/motion-api/design/catalog/templates/saas-landing-01/preview/',
            examplePrompt: null,
            license: 'MIT',
            source: 'builtin',
          },
        ],
        nextCursor: null,
      });
    }
    if (url.includes('/design/projects')) {
      return jsonResponse({
        projects: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            title: 'Launch Microsite',
            scenario: 'website',
            entry: 'index.html',
            designSystemId: null,
            templateId: null,
            source: 'blank',
            createdAt: 1,
            updatedAt: 2,
            trashedAt: null,
            revision: 'r1',
            versionId: null,
            versionLabel: null,
          },
        ],
      });
    }
    return jsonResponse({});
  });
}

describe('ComposerMentionMenu in cloud diskless mode (CTX-05, CTX-08, CTX-09)', () => {
  it('shows disambiguated workspace file paths, cloud library assets, cloud templates, and cloud projects', async () => {
    setCachedCloudDisklessMode(true);
    setCloudAuthHint('authenticated');

    const requestedUrls: string[] = [];
    vi.stubGlobal('fetch', createCloudFetchStub(requestedUrls));

    const selectedItems: SuperAgentResourceAttachment[] = [];
    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ComposerMentionMenu
            open
            source="plus"
            anchorRef={{ current: anchor }}
            query=""
            category="all"
            selected={[]}
            activeArtifacts={[]}
            conversations={[]}
            currentChatId="chat-ctx"
            onQueryChange={vi.fn()}
            onSelectItem={item => { selectedItems.push(item); }}
            onUploadFiles={vi.fn()}
            onUploadFolder={vi.fn()}
            onClose={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush(8);

    const text = document.body.textContent ?? '';
    // CTX-05: disambiguated relative file paths
    expect(text).toContain('a/x.json');
    expect(text).toContain('b/x.json');
    // CTX-08: cloud library asset
    expect(text).toContain('Hero Sprite Sheet');
    // CTX-09: cloud Motion and Design templates
    expect(text).toContain('Kinetic Launch Reel');
    expect(text).toContain('SaaS Hero Landing');
    // Cloud Game, Design, and Motion projects
    expect(text).toContain('Neon Hopper');
    expect(text).toContain('Launch Microsite');
    expect(text).toContain('晨光');
    expect(text).not.toContain('Trashed Cut');

    // Selecting each duplicate-basename file emits its distinct relative filePath
    const buttons = [...document.body.querySelectorAll<HTMLButtonElement>('button.om-sa-mention-row')];
    const btnA = buttons.find(btn => btn.textContent?.includes('a/x.json'))!;
    const btnB = buttons.find(btn => btn.textContent?.includes('b/x.json'))!;
    const btnAsset = buttons.find(btn => btn.textContent?.includes('Hero Sprite Sheet'))!;
    const btnTpl = buttons.find(btn => btn.textContent?.includes('Kinetic Launch Reel'))!;
    const btnDesignTpl = buttons.find(btn => btn.textContent?.includes('SaaS Hero Landing'))!;
    const btnMotion = buttons.find(btn => btn.textContent?.includes('晨光'))!;
    expect(btnA).toBeTruthy();
    expect(btnB).toBeTruthy();
    expect(btnAsset).toBeTruthy();
    expect(btnTpl).toBeTruthy();
    expect(btnDesignTpl).toBeTruthy();
    expect(btnMotion).toBeTruthy();

    await act(async () => {
      btnA.click();
      btnB.click();
      btnAsset.click();
      btnTpl.click();
      btnDesignTpl.click();
      btnMotion.click();
    });

    expect(selectedItems.map(item => [item.kind, item.filePath ?? item.id])).toEqual([
      ['file', 'a/x.json'],
      ['file', 'b/x.json'],
      ['asset', 'asset-hero-1'],
      ['motion-template', 'kinetic-launch'],
      ['design-template', 'saas-landing-01'],
      ['motion-project', MOTION_PROJECT_ID],
    ]);
    expect(selectedItems[2]?.versionId).toBe('ver-1');
    expect(selectedItems[5]).toEqual({
      id: MOTION_PROJECT_ID,
      kind: 'motion-project',
      title: '晨光',
      subtitle: 'Motion project',
    });
  });

  it('lists and searches cloud Motion projects without an open Motion tab even when many games exist (OPEND-6781)', async () => {
    setCachedCloudDisklessMode(true);
    setCloudAuthHint('authenticated');

    const requestedUrls: string[] = [];
    const manyGames: SuperAgentResourceAttachment[] = Array.from({ length: 7 }, (_, i) => ({
      id: `game-${i + 1}`,
      kind: 'game-project',
      title: `Arcade Game ${i + 1}`,
      subtitle: 'arcade · Single player',
    }));
    vi.stubGlobal('fetch', createCloudFetchStub(requestedUrls, { games: manyGames }));

    const selectedItems: SuperAgentResourceAttachment[] = [];
    const renderMenu = (props: { source: 'plus' | 'at' | 'motion-workspace'; query: string }) => act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ComposerMentionMenu
            open
            source={props.source}
            anchorRef={{ current: anchor }}
            query={props.query}
            category="all"
            selected={[]}
            activeArtifacts={[]}
            conversations={[]}
            currentChatId="chat-motion-search"
            onQueryChange={vi.fn()}
            onSelectItem={item => { selectedItems.push(item); }}
            onUploadFiles={vi.fn()}
            onUploadFolder={vi.fn()}
            onClose={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    // Browsing with empty query still surfaces Motion projects alongside games in Assets & Projects.
    await renderMenu({ source: 'plus', query: '' });
    await flush(8);
    const browseText = document.body.textContent ?? '';
    expect(browseText).toContain('Assets & Projects');
    expect(browseText).toContain('晨光');
    expect(browseText).toContain('Arcade Game 1');
    expect(browseText).not.toContain('Trashed Cut');

    await renderMenu({ source: 'motion-workspace', query: '' });
    await flush(8);
    const motionText = document.body.textContent ?? '';
    expect(motionText).toContain('Hero Sprite Sheet');
    expect(motionText).toContain('晨光');
    expect(motionText).not.toContain('Arcade Game 1');
    expect(motionText).not.toContain('Launch Microsite');

    // Searching by Chinese title via @ mention finds the Motion project without an open editor tab.
    vi.useFakeTimers();
    try {
      await renderMenu({ source: 'at', query: '晨光' });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120);
      });
      await flush(8);
    } finally {
      vi.useRealTimers();
    }

    const searchText = document.body.textContent ?? '';
    expect(searchText).toContain('晨光');
    expect(searchText).not.toContain('No matching files, conversations, or resources.');
    expect(searchText).not.toContain('Product Teaser');

    const rows = [...document.body.querySelectorAll<HTMLButtonElement>('button.om-sa-mention-row')];
    const motionRows = rows.filter(btn => btn.textContent?.includes('晨光'));
    expect(motionRows).toHaveLength(1);

    await act(async () => {
      motionRows[0]!.click();
    });
    expect(selectedItems).toEqual([
      {
        id: MOTION_PROJECT_ID,
        kind: 'motion-project',
        title: '晨光',
        subtitle: 'Motion project',
      },
    ]);
    expect(resourceAttachmentKey(selectedItems[0]!)).toBe(`motion-project:${MOTION_PROJECT_ID}:`);
  });

  it('deduplicates a Motion project already shown in Open tabs and across backend/cloud sources (OPEND-6781)', async () => {
    setCachedCloudDisklessMode(true);
    setCloudAuthHint('authenticated');

    const requestedUrls: string[] = [];
    vi.stubGlobal('fetch', createCloudFetchStub(requestedUrls, {
      extraResources: [
        {
          id: MOTION_PROJECT_ID,
          kind: 'motion-project',
          title: '晨光',
          subtitle: 'Motion project',
        },
      ],
    }));

    const openMotionTab: SuperAgentArtifact = {
      id: `motion:${MOTION_PROJECT_ID}`,
      kind: 'motion-project',
      projectId: MOTION_PROJECT_ID,
      title: '晨光',
      subtitle: 'Motion Studio',
      createdAt: 1,
      updatedAt: 1,
    };

    const selectedItems: SuperAgentResourceAttachment[] = [];
    const renderWithTabs = (query: string) => act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ComposerMentionMenu
            open
            source="plus"
            anchorRef={{ current: anchor }}
            query={query}
            category="all"
            selected={[]}
            activeArtifacts={[openMotionTab]}
            conversations={[]}
            currentChatId="chat-motion-dedup"
            onQueryChange={vi.fn()}
            onSelectItem={item => { selectedItems.push(item); }}
            onUploadFiles={vi.fn()}
            onUploadFolder={vi.fn()}
            onClose={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    await renderWithTabs('');
    await flush(8);

    const sections = [...document.body.querySelectorAll('.om-sa-mention-section')];
    const openTabsSection = sections.find(sec => sec.querySelector('.om-sa-mention-section-label')?.textContent === 'Open tabs');
    const assetsProjectsSection = sections.find(sec => sec.querySelector('.om-sa-mention-section-label')?.textContent === 'Assets & Projects');
    expect(openTabsSection?.textContent).toContain('晨光');
    expect(assetsProjectsSection?.textContent).not.toContain('晨光');
    expect(assetsProjectsSection?.textContent).toContain('Product Teaser');

    // Searching by title still renders only a single entry (from Open tabs) and emits a matching attachment key.
    vi.useFakeTimers();
    try {
      await renderWithTabs('晨光');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120);
      });
      await flush(8);
    } finally {
      vi.useRealTimers();
    }

    const matchingRows = [...document.body.querySelectorAll<HTMLButtonElement>('button.om-sa-mention-row')]
      .filter(btn => btn.textContent?.includes('晨光'));
    expect(matchingRows).toHaveLength(1);
    await act(async () => {
      matchingRows[0]!.click();
    });
    expect(selectedItems).toEqual([
      {
        id: MOTION_PROJECT_ID,
        kind: 'motion-project',
        title: '晨光',
        subtitle: 'Motion Studio',
      },
    ]);
    expect(resourceAttachmentKey(selectedItems[0]!)).toBe(`motion-project:${MOTION_PROJECT_ID}:`);
  });

  it.each(['authenticated', 'guest'] as const)('loads the Design attachment submenus for a cloud %s', async auth => {
    setCachedCloudDisklessMode(true);
    setCloudAuthHint(auth);
    const requestedUrls: string[] = [];
    vi.stubGlobal('fetch', createCloudFetchStub(requestedUrls));
    const onSelect = vi.fn();
    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ComposerMentionMenu
            open source="design-attachments" anchorRef={{ current: anchor }} query="" selected={[]}
            onQueryChange={vi.fn()} onSelectItem={onSelect}
            onUploadFiles={vi.fn()} onUploadFolder={vi.fn()} onClose={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    const open = async (label: string) => {
      const row = [...document.querySelectorAll<HTMLButtonElement>('[data-source="design-attachments"] [role="option"]')]
        .find(button => button.textContent === label)!;
      await act(async () => row.click());
      await flush(8);
      return document.querySelector<HTMLElement>('[data-composer-submenu]')!;
    };
    const templates = await open('Templates');
    expect(templates.textContent).toContain('Kinetic Launch Reel');
    expect(templates.textContent).toContain('SaaS Hero Landing');
    if (auth === 'guest') {
      const projects = await open('Reference other projects');
      expect(projects.textContent).toContain('No projects to reference yet.');
    }
    const assets = await open('From asset library');
    if (auth === 'guest') {
      expect(assets.textContent).not.toContain('Hero Sprite Sheet');
      expect(requestedUrls.some(url => /phase1\/call|\/projects|\/games|super-agent\/resources/.test(url))).toBe(false);
    } else {
      expect(assets.textContent).toContain('Hero Sprite Sheet');
      await act(async () => assets.querySelector<HTMLButtonElement>('[role="option"]')!.click());
      expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({
        kind: 'asset', id: 'asset-hero-1', versionId: 'ver-1', modality: 'image',
      }));
    }
  });

  it('skips private cloud assets, design projects, and motion projects for guests while keeping public templates available', async () => {
    setCachedCloudDisklessMode(true);
    setCloudAuthHint('guest');

    const requestedUrls: string[] = [];
    vi.stubGlobal('fetch', createCloudFetchStub(requestedUrls));

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ComposerMentionMenu
            open
            source="plus"
            anchorRef={{ current: anchor }}
            query=""
            category="all"
            selected={[]}
            activeArtifacts={[]}
            conversations={[]}
            currentChatId="chat-guest"
            onQueryChange={vi.fn()}
            onSelectItem={vi.fn()}
            onUploadFiles={vi.fn()}
            onUploadFolder={vi.fn()}
            onClose={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush(8);

    const text = document.body.textContent ?? '';
    expect(text).toContain('Kinetic Launch Reel');
    expect(text).toContain('SaaS Hero Landing');
    expect(text).not.toContain('Hero Sprite Sheet');
    expect(text).not.toContain('Launch Microsite');
    expect(text).not.toContain('晨光');
    expect(requestedUrls.some(url => url.includes('/phase1/call'))).toBe(false);
    expect(requestedUrls.some(url => url.includes('/design/projects'))).toBe(false);
    expect(requestedUrls.some(url => url.includes('/projects'))).toBe(false);
  });

  it.each([false, true])('gates OpenTV references in @ mentions and the project picker (enabled: %s)', async enabled => {
    setCloudFeatureOverridesForTest({ opentvCloud: enabled });
    setCachedCloudDisklessMode(true);
    setCloudAuthHint('authenticated');

    const requestedUrls: string[] = [];
    const baseFetch = createCloudFetchStub(requestedUrls);
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes(`${OPENTV_API_PREFIX}/projects`)) {
        requestedUrls.push(url);
        return jsonResponse({
          projects: [
            { id: 'tv-proj-changan', title: "赛博长安 / Cyber Chang'an", updatedAt: '2026-12-21T10:00:00.000Z' },
          ],
        });
      }
      return baseFetch(input, init);
    }));

    // 1. `@` mention search finds TV projects by Chinese title
    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="zh-CN">
          <ComposerMentionMenu
            open
            source="at"
            anchorRef={{ current: anchor }}
            query="赛博"
            category="all"
            selected={[]}
            activeArtifacts={[]}
            conversations={[]}
            currentChatId="chat-tv-mention"
            onQueryChange={vi.fn()}
            onSelectItem={vi.fn()}
            onUploadFiles={vi.fn()}
            onUploadFolder={vi.fn()}
            onClose={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 120));
    });
    await flush(8);
    expect(requestedUrls.some(url => url.includes(OPENTV_API_PREFIX))).toBe(enabled);
    expect(document.body.textContent?.includes("赛博长安 / Cyber Chang'an")).toBe(enabled);

    // 2. `motion-workspace` (`assets-projects` category) also includes TV projects
    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ComposerMentionMenu
            open
            source="motion-workspace"
            anchorRef={{ current: anchor }}
            query=""
            category="all"
            selected={[]}
            activeArtifacts={[]}
            conversations={[]}
            currentChatId="chat-tv-mention"
            onQueryChange={vi.fn()}
            onSelectItem={vi.fn()}
            onUploadFiles={vi.fn()}
            onUploadFolder={vi.fn()}
            onClose={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flush(8);
    expect(requestedUrls.some(url => url.includes(OPENTV_API_PREFIX))).toBe(enabled);
    expect(document.body.textContent?.includes("赛博长安 / Cyber Chang'an")).toBe(enabled);
  });
});
