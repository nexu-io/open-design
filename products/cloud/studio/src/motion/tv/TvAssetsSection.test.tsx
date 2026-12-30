// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPENTV_API_PREFIX, OPENTV_WORKSPACE_HEADER } from '../../../../packages/opentv-contracts';
import { setCloudFeatureOverridesForTest } from '../../utils/cloudFeatures';
import { browserRequest } from '../diagnosticRequests';
import { TvAssetsGrid, TvProjectsRow, useMyTvWorkspace, type MyTvWorkspace } from './TvAssetsSection';

vi.mock('../../i18n/I18n', () => ({
  ensureLocaleNamespaces: vi.fn(async () => {}),
  useI18n: () => ({
    locale: 'en-US',
    t: (text: string, values?: Record<string, string | number>) =>
      text.replace(/\{(\w+)\}/g, (match, key) => String(values?.[key] ?? match)),
  }),
}));

vi.mock('../diagnosticRequests', () => ({
  browserRequest: vi.fn(),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('TvAssetsSection (OPEND-8412)', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.mocked(browserRequest).mockReset();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    setCloudFeatureOverridesForTest(null);
    vi.restoreAllMocks();
  });

  const sampleData: MyTvWorkspace = {
    projects: [
      {
        id: 'proj-drama-1',
        title: 'Cyber Neon Drama',
        visibility: 'team',
        createdAt: '2026-12-23T04:00:00.000Z',
        activeCanvasId: 'canvas-2',
        kind: 'short-drama',
      },
      {
        id: 'proj-private-2',
        title: 'Private Comic Draft',
        visibility: 'private',
        createdAt: '2026-12-22T04:00:00.000Z',
        activeCanvasId: 'canvas-1',
        kind: 'comic-drama',
      },
    ],
    assets: [
      {
        assetId: 'img-1',
        projectId: 'proj-drama-1',
        projectName: 'Cyber Neon Drama',
        name: 'hero-shot.png',
        kind: 'image',
        url: 'https://cdn.example.test/hero-shot.png',
        canvasId: 'canvas-2',
        createdAt: '2026-12-23T04:05:00.000Z',
      },
      {
        assetId: 'vid-1',
        projectId: 'proj-drama-1',
        projectName: 'Cyber Neon Drama',
        name: 'opening-cut.mp4',
        kind: 'video',
        url: 'https://cdn.example.test/opening-cut.mp4',
        canvasId: 'canvas-2',
        createdAt: '2026-12-23T04:10:00.000Z',
      },
      {
        assetId: 'script-1',
        projectId: 'proj-private-2',
        name: 'pilot.fountain',
        kind: 'script',
        canvasId: 'canvas-1',
      },
      {
        assetId: 'aud-1',
        projectId: 'proj-private-2',
        projectName: 'Private Comic Draft',
        name: 'voiceover.mp3',
        kind: 'audio',
        url: 'https://cdn.example.test/voiceover.mp3',
        canvasId: 'canvas-1',
        createdAt: '2026-12-22T05:00:00.000Z',
      },
    ],
    error: false,
    retry: vi.fn(),
  };

  it('renders flat TV projects grid/list without nested media sub-tabs and filters by visibility and search query', async () => {
    await act(async () => {
      root.render(
        <TvAssetsGrid
          data={sampleData}
          query=""
          visibilityFilter="all"
          isTeamWorkspace
          sort="newest"
          viewMode="grid"
        />,
      );
    });

    expect(container.querySelector('.om-tv-asset-subtabs')).toBeNull();
    expect(container.textContent).toContain('Cyber Neon Drama');
    expect(container.textContent).toContain('Private Comic Draft');
    expect(container.textContent).not.toContain('hero-shot.png');
    expect(container.textContent).not.toContain('opening-cut.mp4');
    expect(container.textContent).not.toContain('pilot.fountain');
    expect(container.textContent).not.toContain('voiceover.mp3');
    const coverImg = container.querySelector<HTMLImageElement>('img.om-asset-tv-thumb');
    expect(coverImg?.getAttribute('src')).toBe('https://cdn.example.test/hero-shot.png');

    // Visibility filter: team only hides private project
    await act(async () => {
      root.render(
        <TvAssetsGrid
          data={sampleData}
          query=""
          visibilityFilter="team"
          isTeamWorkspace
          sort="newest"
          viewMode="list"
        />,
      );
    });
    expect(container.textContent).toContain('Cyber Neon Drama');
    expect(container.textContent).not.toContain('Private Comic Draft');

    // Search query filters projects
    await act(async () => {
      root.render(
        <TvAssetsGrid
          data={sampleData}
          query="Private"
          visibilityFilter="all"
          isTeamWorkspace
          sort="newest"
          viewMode="grid"
        />,
      );
    });
    expect(container.textContent).toContain('Private Comic Draft');
    expect(container.textContent).not.toContain('Cyber Neon Drama');
  });

  it('supports bulk selection in TvProjectsRow without navigating away and keeps non-owner team cards selectable', async () => {
    const toggled: string[] = [];
    const selected = new Set<string>(['proj-drama-1']);
    const dataWithNonOwner: MyTvWorkspace = {
      ...sampleData,
      projects: [
        sampleData.projects![0],
        { ...sampleData.projects![1], isOwner: false },
      ],
    };

    await act(async () => {
      root.render(
        <TvProjectsRow
          data={dataWithNonOwner}
          isTeamWorkspace
          selection={{
            active: true,
            isSelected: id => selected.has(id),
            onToggle: id => toggled.push(id),
          }}
          onViewAll={vi.fn()}
        />,
      );
    });

    const tiles = [...container.querySelectorAll<HTMLElement>('.om-asset-tile[data-project-card]')];
    expect(tiles).toHaveLength(2);
    const ownedTile = tiles.find(tile => tile.textContent?.includes('Cyber Neon Drama'))!;
    const nonOwnerTile = tiles.find(tile => tile.textContent?.includes('Private Comic Draft'))!;
    expect(ownedTile.getAttribute('data-selectable')).toBe('true');
    expect(ownedTile.getAttribute('data-selected')).toBe('true');
    expect(ownedTile.querySelector('.om-asset-hover-check[data-checked="true"]')).not.toBeNull();

    // Shared team projects stay selectable (e.g. for bulk Super Agent handoff) while deletion excludes non-owned items.
    expect(nonOwnerTile.getAttribute('data-selectable')).toBe('true');
    expect(nonOwnerTile.getAttribute('data-select-disabled')).toBeNull();
    expect(nonOwnerTile.querySelector<HTMLButtonElement>('button.om-asset-open')?.disabled).toBe(false);
    expect(nonOwnerTile.querySelector('.om-asset-hover-check')).not.toBeNull();
    expect(nonOwnerTile.querySelector('.om-asset-hover-check[data-checked="true"]')).toBeNull();

    await act(async () => {
      ownedTile.querySelector<HTMLButtonElement>('button.om-asset-open')?.click();
      nonOwnerTile.querySelector<HTMLButtonElement>('button.om-asset-open')?.click();
    });
    expect(toggled).toEqual(['proj-drama-1', 'proj-private-2']);
  });

  it('renders TvProjectsRow shelf with cover thumbnails and triggers onViewAll', async () => {
    const onViewAll = vi.fn();
    await act(async () => {
      root.render(<TvProjectsRow data={sampleData} isTeamWorkspace onViewAll={onViewAll} />);
    });

    expect(container.textContent).toContain('Short Drama projects');
    expect(container.textContent).toContain('Cyber Neon Drama');
    const coverImg = container.querySelector<HTMLImageElement>('img.om-asset-tv-thumb');
    expect(coverImg?.getAttribute('src')).toBe('https://cdn.example.test/hero-shot.png');

    const viewAllBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(btn =>
      btn.textContent?.includes('View all'),
    )!;
    await act(async () => viewAllBtn.click());
    expect(onViewAll).toHaveBeenCalledTimes(1);
  });

  it('loads TV projects and assets via OPENTV_API_PREFIX with workspace header in useMyTvWorkspace', async () => {
    vi.mocked(browserRequest).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === `${OPENTV_API_PREFIX}/projects`) {
        return new Response(
          JSON.stringify({ projects: [
            { id: 'p-1', title: 'Test Drama', visibility: 'team', createdAt: '2026-12-23T04:00:00Z' },
            { id: 'p-2', title: 'Test Drama', creationSource: 'home' },
          ] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          assets: [
            {
              assetId: 'a-1',
              projectId: 'p-1',
              projectName: 'Test Drama',
              name: 'frame.png',
              kind: 'image',
              url: 'https://s3.example.test/frame.png',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    let captured: MyTvWorkspace | undefined;
    function Probe({ workspace, scope }: { workspace?: string; scope?: 'tv' | 'all' }) {
      captured = useMyTvWorkspace(true, 'ws-internal-1', workspace, scope);
      return null;
    }

    await act(async () => {
      root.render(<Probe />);
    });
    expect(browserRequest).not.toHaveBeenCalled();
    await act(async () => {
      root.render(<Probe workspace="ws_ext_123" />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(vi.mocked(browserRequest)).toHaveBeenCalledTimes(2);
    const [, firstInit] = vi.mocked(browserRequest).mock.calls[0] as [string, RequestInit];
    expect((firstInit.headers as Record<string, string>)[OPENTV_WORKSPACE_HEADER]).toBe('ws_ext_123');
    expect(captured?.projects?.map(p => p.id)).toEqual(['p-1']);
    expect(captured?.assets?.map(a => a.assetId)).toEqual(['a-1']);
    await act(async () => root.render(<Probe workspace="ws_ext_123" scope="all" />));
    expect(captured?.projects?.map(p => p.id)).toEqual(['p-1', 'p-2']);
    expect(browserRequest).toHaveBeenCalledTimes(2);
  });

  it('routes TvAssetsGrid empty-state CTA to /studios/tv only when opentvCloud is enabled', async () => {
    const emptyData: MyTvWorkspace = { projects: [], assets: [], error: false, retry: vi.fn() };
    setCloudFeatureOverridesForTest({ opentvCloud: false });
    history.replaceState(null, '', '/assets');
    await act(async () => {
      root.render(<TvAssetsGrid data={emptyData} query="" sort="newest" viewMode="grid" />);
    });
    const cta = () => [...container.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.includes('Create in Short Drama Studio'))!;
    await act(async () => cta().click());
    expect(location.pathname).toBe('/assets');

    setCloudFeatureOverridesForTest({ opentvCloud: true });
    await act(async () => {
      root.render(<TvAssetsGrid key="enabled" data={emptyData} query="" sort="newest" viewMode="grid" />);
    });
    await act(async () => cta().click());
    expect(location.pathname + location.search).toBe('/studios/tv');
  });
});
