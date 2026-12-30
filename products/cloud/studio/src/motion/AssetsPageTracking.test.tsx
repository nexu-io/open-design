// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryAsset } from '../../../shared/asset-library';
import type { DesignProject } from '../../../shared/design-project';
import { AssetsPage } from './AssetsPage';
import { WorkspaceChromeContext, type WorkspaceChrome } from './WorkspaceChromeContext';
import { assetRequest } from './assetClient';
import { invalidateAssetListCache } from './assetCache';
import { designClient } from '../design/designClient';
import { motionApi, type SavedProject } from './useWorkspace';
import { gameApi } from './game/gameCatalogRuntime';
import * as trackingV2 from './trackingV2';

let mockAccountRole: 'owner' | 'viewer' = 'owner';

vi.mock('../i18n/I18n', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (text: string, values?: Record<string, string | number>) =>
      text.replace(/\{(\w+)\}/g, (match, key) => String(values?.[key] ?? match)),
    formatDate: () => 'Nov 15',
  }),
  ensureLocaleNamespaces: async () => {},
  ensureActiveLocaleNamespaces: async () => {},
}));
vi.mock('./ResizablePane', () => ({
  ResizablePane: ({ className, children }: { className?: string; children: ReactNode }) => (
    <div className={className}>{children}</div>
  ),
}));
vi.mock('./AssetComposer', () => ({ AssetComposer: () => null }));
vi.mock('./AssetTaskHistory', () => ({ AssetTaskMenu: () => null }));
vi.mock('../super-agent/GameBuildReadyNotice', () => ({ GameBuildReadyNotice: () => null }));
vi.mock('./AccountSettings', async original => ({
  ...await original<typeof import('./AccountSettings')>(),
  useAccountSummary: () => ({
    account: {
      state: 'signed-in',
      userId: 'u-1',
      activeWorkspace: { id: 'ws-1', role: mockAccountRole, workspaceType: 'personal' },
    },
    refresh: vi.fn(),
  }),
}));
vi.mock('./assetClient', () => ({ assetRequest: vi.fn(), uploadLibraryAsset: vi.fn() }));
vi.mock('./useWorkspace', async original => ({
  ...await original<typeof import('./useWorkspace')>(),
  motionApi: vi.fn(async () => ({ projects: [] })),
}));
vi.mock('./gatewayClient', () => ({ gatewayRequest: async () => ({ conversations: [] }) }));
vi.mock('./game/gameCatalogRuntime', async original => {
  const actual = await original<typeof import('./game/gameCatalogRuntime')>();
  return { ...actual, gameApi: { ...actual.gameApi, catalog: vi.fn(async () => ({ games: [] })) } };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeAsset(id: string, name: string, modality: LibraryAsset['modality'] = 'image'): LibraryAsset {
  return {
    id,
    name,
    modality,
    currentVersionId: `${id}-v1`,
    createdAt: 1000,
    updatedAt: 2000,
    versions: [{
      id: `${id}-v1`,
      source: 'generated',
      mimeType: modality === 'video' ? 'video/mp4' : 'image/png',
      bytes: 1024,
      createdAt: 2000,
      references: [],
    }],
  };
}

function makeDesignProject(id: string, title: string): DesignProject {
  return {
    id,
    title,
    scenario: 'web',
    source: 'blank',
    entry: 'index.html',
    revision: 'r1',
    designSystemId: null,
    templateId: null,
    versionId: null,
    versionLabel: null,
    createdAt: 1000,
    updatedAt: 2000,
  };
}

function makeMotionProject(id: string, title: string): SavedProject {
  return { id, title, createdAt: 1000, openedAt: 2000 };
}

describe('AssetsPage active-view search_finished and actionable element_viewed tracking', () => {
  let container: HTMLDivElement;
  let root: Root;
  let assets: LibraryAsset[];
  let designProjects: DesignProject[];
  let motionProjects: SavedProject[];
  let detailLookup: Map<string, LibraryAsset>;

  const chrome = { openInSuperAgent: vi.fn() } as unknown as WorkspaceChrome;

  async function flush(ms = 0) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
    await act(async () => {
      await Promise.resolve();
    });
  }

  function setSearchValue(value: string, submit = false) {
    const input = container.querySelector<HTMLInputElement>('input[type="search"]');
    expect(input).toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, value);
    input!.dispatchEvent(new Event('input', { bubbles: true }));
    if (submit) {
      input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    }
  }

  function tabButton(label: string): HTMLButtonElement {
    const btn = [...container.querySelectorAll<HTMLButtonElement>('.om-asset-tabs button')]
      .find(node => node.textContent?.trim().startsWith(label));
    expect(btn).toBeTruthy();
    return btn!;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    invalidateAssetListCache();
    trackingV2.resetTrackingV2ForTests();
    mockAccountRole = 'owner';
    assets = [];
    designProjects = [];
    motionProjects = [];
    detailLookup = new Map();

    vi.mocked(assetRequest).mockImplementation(async args => {
      if (args.action === 'jobs') return { jobs: [] };
      if (args.action === 'list') {
        const q = String(args.query ?? '').trim().toLowerCase();
        const filtered = assets.filter(asset =>
          Boolean(asset.trashedAt) === Boolean(args.trash)
          && (!args.modality || asset.modality === args.modality)
          && (!q || asset.name.toLowerCase().includes(q)),
        );
        return { assets: structuredClone(filtered), total: filtered.length, nextOffset: null };
      }
      if (args.action === 'get') {
        const found = detailLookup.get(String(args.assetId)) ?? assets.find(a => a.id === args.assetId);
        if (!found) throw new Error('Not found');
        return { asset: structuredClone(found) };
      }
      return { jobs: [] };
    });
    vi.spyOn(designClient, 'listProjects').mockImplementation(async () => ({ projects: structuredClone(designProjects) }));
    vi.mocked(motionApi).mockImplementation((async (path: string) => (
      path === '/projects' ? { projects: structuredClone(motionProjects) } : {}
    )) as unknown as typeof motionApi);
    vi.mocked(gameApi.catalog).mockResolvedValue({ games: [] });

    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
    history.replaceState(null, '', '/');
  });

  it('reports project-only Design tab search count and mixed All search count accurately once each', async () => {
    assets = [makeAsset('a-solar', 'Solar Frame', 'image')];
    designProjects = [
      makeDesignProject('d-1', 'Nebula Landing'),
      makeDesignProject('d-2', 'Solar Deck'),
    ];
    motionProjects = [makeMotionProject('m-1', 'Solar Reel')];

    const searchSpy = vi.spyOn(trackingV2, 'trackV2SearchFinished').mockReturnValue('queued');
    await act(async () => {
      root.render(
        <WorkspaceChromeContext.Provider value={chrome}>
          <AssetsPage active />
        </WorkspaceChromeContext.Provider>,
      );
    });
    await flush(50);

    // 1. Switch to Design tab and search for a project-only match ("Nebula": 1 Design project, 0 media).
    await act(async () => tabButton('Design').click());
    await flush(50);
    await act(async () => setSearchValue('Nebula', true));
    await flush(250);

    expect(searchSpy).toHaveBeenCalledTimes(1);
    expect(searchSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        search_scope: 'asset',
        query_text: 'Nebula',
        result_count: 1,
        filter_category: 'design',
      }),
      { studio: 'none', workType: 'none' },
    );

    // 2. Switch to All tab and search "Solar" (1 media asset + 1 Design project + 1 Motion project = 3).
    searchSpy.mockClear();
    await act(async () => setSearchValue(''));
    await flush(50);
    await act(async () => tabButton('All').click());
    await flush(50);
    await act(async () => setSearchValue('Solar', true));
    await flush(250);

    expect(searchSpy).toHaveBeenCalledTimes(1);
    expect(searchSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        search_scope: 'asset',
        query_text: 'Solar',
        result_count: 3,
        filter_category: 'all',
      }),
      { studio: 'none', workType: 'none' },
    );
  });

  it('re-reports after clearing and resubmitting the same query, ignores background refreshes, and survives missing crypto.randomUUID', async () => {
    assets = [makeAsset('a-1', 'Alpha Poster', 'image')];
    const searchSpy = vi.spyOn(trackingV2, 'trackV2SearchFinished').mockReturnValue('queued');
    const origCrypto = globalThis.crypto;
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: { ...origCrypto, randomUUID: () => { throw new Error('randomUUID unavailable'); } },
    });

    try {
      await act(async () => {
        root.render(
          <WorkspaceChromeContext.Provider value={chrome}>
            <AssetsPage active />
          </WorkspaceChromeContext.Provider>,
        );
      });
      await flush(50);

      await act(async () => setSearchValue('Alpha', true));
      await flush(250);
      expect(searchSpy).toHaveBeenCalledTimes(1);
      expect(container.textContent).toContain('Alpha Poster');

      // Re-rendering without changing query/submitSeq must not duplicate search_finished.
      await act(async () => {
        root.render(
          <WorkspaceChromeContext.Provider value={chrome}>
            <AssetsPage active />
          </WorkspaceChromeContext.Provider>,
        );
      });
      await flush(250);
      expect(searchSpy).toHaveBeenCalledTimes(1);

      // Clearing and searching the same query again emits a fresh report.
      await act(async () => setSearchValue(''));
      await flush(250);
      await act(async () => setSearchValue('Alpha', true));
      await flush(250);
      expect(searchSpy).toHaveBeenCalledTimes(2);
    } finally {
      Object.defineProperty(globalThis, 'crypto', { configurable: true, value: origCrypto });
    }
  });

  it('gates element_viewed impressions to rendered actionable items across project tabs, empty filters, bulk select, read-only, and video detail', async () => {
    assets = [makeAsset('vid-1', 'Hero Clip', 'video')];
    designProjects = [];
    const viewSpy = vi.spyOn(trackingV2, 'trackV2ElementViewed').mockReturnValue('queued');

    // A. Read-only workspace must not emit Create or Last frame impressions.
    mockAccountRole = 'viewer';
    await act(async () => {
      root.render(
        <WorkspaceChromeContext.Provider value={chrome}>
          <AssetsPage active />
        </WorkspaceChromeContext.Provider>,
      );
    });
    await flush(50);
    expect(viewSpy).not.toHaveBeenCalled();

    await act(async () => root.unmount());
    root = createRoot(container);

    // B. Owner starting on empty Design tab while background media holds a video:
    // neither Last frame nor Create is rendered, so neither impression fires.
    mockAccountRole = 'owner';
    history.replaceState(null, '', '/assets?tab=design');
    await act(async () => {
      root.render(
        <WorkspaceChromeContext.Provider value={chrome}>
          <AssetsPage active />
        </WorkspaceChromeContext.Provider>,
      );
    });
    await flush(50);
    expect(viewSpy).not.toHaveBeenCalled();

    // Switching to All reveals the video card -> both impressions fire.
    await act(async () => tabButton('All').click());
    await flush(50);
    expect(viewSpy).toHaveBeenCalledWith(
      { page: 'home', scene: 'my_works', area: 'assets_library', element: 'continue_in_agent' },
      { studio: 'none', workType: 'none', viewKey: 'assets_library_continue_in_agent' },
    );
    expect(viewSpy).toHaveBeenCalledWith(
      { page: 'home', scene: 'my_works', area: 'assets_library', element: 'use_as_reference' },
      { studio: 'none', workType: 'none', viewKey: 'assets_library_video_last_frame' },
    );

    // C. Filtered-out empty grid does not emit impressions; clearing filter reveals card and emits once.
    await act(async () => root.unmount());
    root = createRoot(container);
    viewSpy.mockClear();
    assets = [];
    designProjects = [makeDesignProject('d-only', 'Solar Studio')];
    history.replaceState(null, '', '/assets?tab=design');
    await act(async () => {
      root.render(
        <WorkspaceChromeContext.Provider value={chrome}>
          <AssetsPage active />
        </WorkspaceChromeContext.Provider>,
      );
    });
    await flush(50);
    expect(viewSpy).toHaveBeenCalledTimes(1);
    viewSpy.mockClear();
    await act(async () => setSearchValue('NoMatchFilter', true));
    await flush(250);
    expect(viewSpy).not.toHaveBeenCalled();

    // D. Entering bulk selection hides card quick actions even when a video is present;
    // exiting bulk selection restores actionable video card and emits use_as_reference.
    await act(async () => root.unmount());
    root = createRoot(container);
    viewSpy.mockClear();
    designProjects = [];
    assets = [makeAsset('img-1', 'Still Frame', 'image')];
    history.replaceState(null, '', '/assets');
    await act(async () => {
      root.render(
        <WorkspaceChromeContext.Provider value={chrome}>
          <AssetsPage active />
        </WorkspaceChromeContext.Provider>,
      );
    });
    await flush(50);
    expect(viewSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ element: 'use_as_reference' }),
      expect.anything(),
    );
    const selectBtn = [...container.querySelectorAll<HTMLButtonElement>('button')]
      .find(btn => btn.textContent?.trim() === 'Select');
    expect(selectBtn).toBeTruthy();
    await act(async () => selectBtn!.click());
    await flush(50);
    // Keep bulk selection active while a non-search sort refresh brings a video into the visible grid.
    assets = [makeAsset('img-1', 'Still Frame', 'image'), makeAsset('vid-2', 'Added Clip', 'video')];
    const sortBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Sort"]');
    expect(sortBtn).toBeTruthy();
    await act(async () => sortBtn!.click());
    await flush(50);
    const oldestItem = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"], [role="menuitem"]')]
      .find(node => node.textContent?.includes('Oldest'));
    expect(oldestItem).toBeTruthy();
    await act(async () => oldestItem!.click());
    await flush(250);
    expect(container.textContent).toContain('Added Clip');
    expect(viewSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ element: 'use_as_reference' }),
      expect.anything(),
    );
    const doneBtn = [...container.querySelectorAll<HTMLButtonElement>('button')]
      .find(btn => btn.textContent?.trim() === 'Cancel' || btn.textContent?.trim() === 'Done' || btn.textContent?.trim() === 'Select');
    expect(doneBtn).toBeTruthy();
    await act(async () => doneBtn!.click());
    await flush(50);
    expect(viewSpy).toHaveBeenCalledWith(
      { page: 'home', scene: 'my_works', area: 'assets_library', element: 'use_as_reference' },
      { studio: 'none', workType: 'none', viewKey: 'assets_library_video_last_frame' },
    );

    // E. Actionable video detail view emits use_as_reference even when the background media list contains no video.
    await act(async () => root.unmount());
    root = createRoot(container);
    viewSpy.mockClear();
    const detailVideo = makeAsset('vid-detail', 'Deep Linked Clip', 'video');
    assets = [];
    detailLookup = new Map([['vid-detail', detailVideo]]);
    await act(async () => {
      root.render(
        <WorkspaceChromeContext.Provider value={chrome}>
          <AssetsPage active routeId="vid-detail" onAssetRoute={vi.fn()} />
        </WorkspaceChromeContext.Provider>,
      );
    });
    await flush(100);
    expect(viewSpy).toHaveBeenCalledWith(
      { page: 'home', scene: 'my_works', area: 'assets_library', element: 'use_as_reference' },
      { studio: 'none', workType: 'none', viewKey: 'assets_library_video_last_frame' },
    );
    expect(viewSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ element: 'continue_in_agent' }),
      expect.anything(),
    );

    // F. Trashed video detail view hides Last frame action and must not emit use_as_reference.
    await act(async () => root.unmount());
    root = createRoot(container);
    viewSpy.mockClear();
    const trashedVideo = { ...makeAsset('vid-trashed', 'Trashed Clip', 'video'), trashedAt: 3000 };
    detailLookup = new Map([['vid-trashed', trashedVideo]]);
    await act(async () => {
      root.render(
        <WorkspaceChromeContext.Provider value={chrome}>
          <AssetsPage active routeId="vid-trashed" onAssetRoute={vi.fn()} />
        </WorkspaceChromeContext.Provider>,
      );
    });
    await flush(100);
    expect(viewSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ element: 'use_as_reference' }),
      expect.anything(),
    );
  });
});
