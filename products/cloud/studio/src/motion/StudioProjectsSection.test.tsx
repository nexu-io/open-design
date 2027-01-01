// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesignProject } from '../../../shared/design-project';
import { designClient } from '../design/designClient';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { workspaceSelectedAgentMode } from '../utils/workspaceHistory';
import { clearPrivateSwrCache, setPrivateSwrIdentity } from './swrCache';
import {
  DesignProjectsGrid,
  MotionProjectsGrid,
  TvProjectsGrid,
  useMyDesignProjects,
  useMyMotionProjects,
  useMyTvProjects,
  type AssetVisibilityFilter,
  type MyDesignProjects,
  type MyMotionProjects,
  type MyTvProjects,
} from './StudioProjectsSection';
import { useTrashedDesignProjects } from './TrashedStudioProjectsSection';
import { GameAssetsGrid, useMyGames, type MyGames } from './game/GameAssetsSection';
import type { GameCard } from '../../../shared/game-contract';
import { gameApi } from './game/gameCatalogRuntime';

vi.mock('../i18n/I18n', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (text: string, values?: Record<string, string | number>) =>
      text.replace(/\{(\w+)\}/g, (match, key) => String(values?.[key] ?? match)),
  }),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function makeDesignProject(id: string, title: string, visibility?: 'private' | 'team'): DesignProject {
  return {
    id,
    title,
    scenario: 'prototype',
    entry: 'index.html',
    designSystemId: null,
    templateId: null,
    source: 'blank',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_001_000,
    trashedAt: null,
    ...(visibility ? { visibility } : {}),
    revision: 'rev-1',
    versionId: 'ver-1',
    versionLabel: 'V1',
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('StudioProjectsSection visibility filtering & workspace-switch cache clearing', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    clearPrivateSwrCache();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    setCachedCloudDisklessMode(null);
    setCloudFeatureOverridesForTest(null);
  });

  it('does not load TV projects in unconfigured cloud shells', async () => {
    setCachedCloudDisklessMode(true);
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    function Probe() {
      useMyTvProjects(true, 'workspace');
      return null;
    }
    await act(async () => root.render(<Probe />));
    expect(request).not.toHaveBeenCalled();
  });

  it('filters team-shared vs private Design projects accurately and shows Team badge in team workspaces', async () => {
    const teamProject = makeDesignProject('p-team', 'Team Landing Page', 'team');
    const privateProject = makeDesignProject('p-priv', 'Private Exploration', 'private');
    const data: MyDesignProjects = {
      projects: [teamProject, privateProject],
      error: false,
      retry: () => {},
      refresh: () => {},
    };

    const renderFilter = async (visibilityFilter: AssetVisibilityFilter) => {
      await act(async () => {
        root.render(
          <DesignProjectsGrid
            data={data}
            query=""
            scenarioFilter={null}
            visibilityFilter={visibilityFilter}
            isTeamWorkspace
            sort="newest"
            viewMode="list"
          />,
        );
      });
    };

    await renderFilter('all');
    expect(container.textContent).toContain('Team Landing Page');
    expect(container.textContent).toContain('Private Exploration');
    expect(container.textContent).toContain('Team');
    expect(container.textContent).toContain('Private');

    await renderFilter('team');
    expect(container.textContent).toContain('Team Landing Page');
    expect(container.textContent).not.toContain('Private Exploration');

    await renderFilter('private');
    expect(container.textContent).toContain('Private Exploration');
    expect(container.textContent).not.toContain('Team Landing Page');
  });

  it('keeps polling HEAD after 404 while an enqueued Motion thumbnail is still rendering', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    setCachedCloudDisklessMode(true);
    vi.stubGlobal('IntersectionObserver', undefined);
    let callIndex = 0;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      callIndex += 1;
      if (callIndex === 1) return new Response(null, { status: 202 });
      if (callIndex === 2) return new Response(null, { status: 404 });
      return new Response(null, { status: 200 });
    });
    const motionData: MyMotionProjects = {
      projects: [{
        id: 'm-thumb-retry',
        title: 'Render Pending',
        revision: 'rev-1',
        createdAt: 1_700_000_000_000,
      }],
      error: false,
      retry: () => {},
      refresh: () => {},
    };

    await act(async () => {
      root.render(<MotionProjectsGrid data={motionData} query="" sort="newest" viewMode="grid" />);
      await Promise.resolve();
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]?.[1]).toMatchObject({ method: 'GET' });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[1]?.[1]).toMatchObject({ method: 'HEAD' });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(container.querySelector('img.om-asset-motion-thumb')).not.toBeNull();
  });

  it('clears cached Design projects synchronously on workspace switch and ignores late responses from the previous workspace', async () => {
    const teamReq = deferred<{ projects: DesignProject[] }>();
    const personalReq = deferred<{ projects: DesignProject[] }>();
    const listSpy = vi.spyOn(designClient, 'listProjects')
      .mockReturnValueOnce(teamReq.promise)
      .mockReturnValueOnce(personalReq.promise);

    const snapshots: Array<string[] | null> = [];
    function Harness({ active, workspaceKey }: { active: boolean; workspaceKey: string }) {
      const res = useMyDesignProjects(active, workspaceKey);
      snapshots.push(res.projects ? res.projects.map(p => p.id) : null);
      return <div data-testid="ids">{res.projects ? res.projects.map(p => p.id).join(',') : 'loading'}</div>;
    }

    await act(async () => {
      root.render(<Harness active workspaceKey="ws-team" />);
    });
    expect(container.textContent).toBe('loading');

    await act(async () => {
      teamReq.resolve({ projects: [makeDesignProject('team-1', 'Team Project', 'team')] });
      await teamReq.promise;
    });
    expect(container.textContent).toBe('team-1');

    // Switch workspace while active: old team cards must disappear immediately on the very first render frame.
    snapshots.length = 0;
    await act(async () => {
      root.render(<Harness active workspaceKey="ws-personal" />);
    });
    expect(snapshots[0]).toBeNull();
    expect(container.textContent).toBe('loading');
    expect(listSpy).toHaveBeenCalledTimes(2);

    await act(async () => {
      personalReq.resolve({ projects: [makeDesignProject('personal-1', 'Personal Project', 'private')] });
      await personalReq.promise;
    });
    expect(container.textContent).toBe('personal-1');
  });

  it('clears cached Motion and trashed Design projects when hidden across a workspace switch or private cache invalidation', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({
          projects: [{ id: 'm-team', title: 'Team Film', createdAt: 1, openedAt: 2 }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({
          projects: [{ id: 'm-personal', title: 'Personal Film', createdAt: 1, openedAt: 3 }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      );

    const listTrashedSpy = vi.fn()
      .mockResolvedValueOnce([{ id: 'trash-team' }])
      .mockResolvedValueOnce([]);

    const motionSnapshots: Array<string[] | null> = [];
    function Harness({ active, workspaceKey }: { active: boolean; workspaceKey: string }) {
      const motion = useMyMotionProjects(active, workspaceKey);
      const trashed = useTrashedDesignProjects(active, workspaceKey, listTrashedSpy);
      motionSnapshots.push(motion.projects ? motion.projects.map(p => p.id) : null);
      return (
        <div>
          <span data-testid="motion">{motion.projects ? motion.projects.map(p => p.id).join(',') : 'loading'}</span>
          <span data-testid="trashed">{trashed.projects.map(p => p.id).join(',')}</span>
        </div>
      );
    }

    await act(async () => {
      root.render(<Harness active workspaceKey="ws-team" />);
    });
    expect(container.querySelector('[data-testid="motion"]')?.textContent).toBe('m-team');
    expect(container.querySelector('[data-testid="trashed"]')?.textContent).toBe('trash-team');

    // Hide page, switch workspace via invalidation + new workspaceKey, then re-show page: must never flash m-team.
    await act(async () => {
      root.render(<Harness active={false} workspaceKey="ws-team" />);
    });
    motionSnapshots.length = 0;
    await act(async () => {
      clearPrivateSwrCache();
      root.render(<Harness active workspaceKey="ws-personal" />);
    });
    expect(motionSnapshots[0]).toBeNull();
    expect(container.querySelector('[data-testid="motion"]')?.textContent).toBe('m-personal');
    expect(container.querySelector('[data-testid="trashed"]')?.textContent).toBe('');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(listTrashedSpy).toHaveBeenCalledTimes(2);
  });

  it('clears cached games synchronously when workspaceKey changes in useMyGames', async () => {
    const teamGames = deferred<{ games: Array<{ id: string; title: string; source: 'mine'; updatedAt: string; status: 'ready' }> }>();
    const personalGames = deferred<{ games: Array<{ id: string; title: string; source: 'mine'; updatedAt: string; status: 'ready' }> }>();
    vi.spyOn(gameApi, 'catalog')
      .mockReturnValueOnce(teamGames.promise as ReturnType<typeof gameApi.catalog>)
      .mockReturnValueOnce(personalGames.promise as ReturnType<typeof gameApi.catalog>);

    const seen: Array<MyGames['games']> = [];
    function Harness({ workspaceKey }: { workspaceKey: string }) {
      const res = useMyGames(true, workspaceKey);
      seen.push(res.games);
      return <div>{res.games ? res.games.map(g => g.id).join(',') : 'loading'}</div>;
    }

    await act(async () => {
      root.render(<Harness workspaceKey="ws-team" />);
    });
    await act(async () => {
      teamGames.resolve({ games: [{ id: 'g-team', title: 'Team Game', source: 'mine', updatedAt: '2026-12-22T10:00:00Z', status: 'ready' }] });
      await teamGames.promise;
    });
    expect(container.textContent).toBe('g-team');

    seen.length = 0;
    await act(async () => {
      root.render(<Harness workspaceKey="ws-personal" />);
    });
    expect(seen[0]).toBeNull();
    expect(container.textContent).toBe('loading');

    await act(async () => {
      personalGames.resolve({ games: [] });
      await personalGames.promise;
    });
    expect(container.textContent).toBe('');
  });

  it('does not loop on 401 responses that clear the private SWR scope', async () => {
    setPrivateSwrIdentity('user-1:ws-team');
    const motionFetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const trashListSpy = vi.fn(async () => {
      clearPrivateSwrCache();
      throw Object.assign(new Error('Unauthorized'), { status: 401 });
    });

    function Harness() {
      const motion = useMyMotionProjects(true, 'ws-team');
      const trashed = useTrashedDesignProjects(true, 'ws-team', trashListSpy);
      return (
        <div>
          <span data-testid="motion">{motion.projects ? motion.projects.length : 'loading'}</span>
          <span data-testid="trashed">{trashed.projects.length}</span>
        </div>
      );
    }

    await act(async () => {
      root.render(<Harness />);
    });
    // Flush extra microtasks to prove neither hook re-arms after clearPrivateSwrCache() clears identity.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(motionFetchSpy).toHaveBeenCalledTimes(1);
    expect(trashListSpy).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="motion"]')?.textContent).toBe('0');
    expect(container.querySelector('[data-testid="trashed"]')?.textContent).toBe('0');
  });

  it('adopts initial workspaceKey hydration from empty without clearing or refetching across Design, Motion, Trash, and Games', async () => {
    const designListSpy = vi.spyOn(designClient, 'listProjects').mockResolvedValue({
      projects: [makeDesignProject('d-1', 'Design Team', 'team')],
    });
    const trashListSpy = vi.fn().mockResolvedValue([{ id: 'trash-1' }]);
    const motionFetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({
        projects: [{ id: 'm-1', title: 'Motion Team', createdAt: 1, openedAt: 2 }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );
    const gameCatalogSpy = vi.spyOn(gameApi, 'catalog').mockResolvedValue({
      games: [{ id: 'g-1', title: 'Game Team', source: 'mine', updatedAt: '2026-12-22T10:00:00Z', status: 'ready' }],
    } as Awaited<ReturnType<typeof gameApi.catalog>>);

    const designSeen: Array<string[] | null> = [];
    const motionSeen: Array<string[] | null> = [];
    const gameSeen: Array<string[] | null> = [];

    function Harness({ workspaceKey }: { workspaceKey: string }) {
      const design = useMyDesignProjects(true, workspaceKey);
      const motion = useMyMotionProjects(true, workspaceKey);
      const trashed = useTrashedDesignProjects(true, workspaceKey, trashListSpy);
      const games = useMyGames(true, workspaceKey);
      designSeen.push(design.projects ? design.projects.map(p => p.id) : null);
      motionSeen.push(motion.projects ? motion.projects.map(p => p.id) : null);
      gameSeen.push(games.games ? games.games.map(g => g.id) : null);
      return (
        <div>
          <span data-testid="design">{design.projects ? design.projects.map(p => p.id).join(',') : 'loading'}</span>
          <span data-testid="motion">{motion.projects ? motion.projects.map(p => p.id).join(',') : 'loading'}</span>
          <span data-testid="trashed">{trashed.projects.map(p => p.id).join(',')}</span>
          <span data-testid="games">{games.games ? games.games.map(g => g.id).join(',') : 'loading'}</span>
        </div>
      );
    }

    await act(async () => {
      root.render(<Harness workspaceKey="" />);
    });
    expect(container.querySelector('[data-testid="design"]')?.textContent).toBe('d-1');
    expect(container.querySelector('[data-testid="motion"]')?.textContent).toBe('m-1');
    expect(container.querySelector('[data-testid="trashed"]')?.textContent).toBe('trash-1');
    expect(container.querySelector('[data-testid="games"]')?.textContent).toBe('g-1');
    expect(designListSpy).toHaveBeenCalledTimes(1);
    expect(trashListSpy).toHaveBeenCalledTimes(1);
    expect(motionFetchSpy).toHaveBeenCalledTimes(1);
    expect(gameCatalogSpy).toHaveBeenCalledTimes(1);

    // Cold account hydration: '' -> 'ws-team' must NOT clear lists or trigger duplicate refetches.
    designSeen.length = 0;
    motionSeen.length = 0;
    gameSeen.length = 0;
    await act(async () => {
      root.render(<Harness workspaceKey="ws-team" />);
    });
    expect(designSeen).not.toContain(null);
    expect(motionSeen).not.toContain(null);
    expect(gameSeen).not.toContain(null);
    expect(designListSpy).toHaveBeenCalledTimes(1);
    expect(trashListSpy).toHaveBeenCalledTimes(1);
    expect(motionFetchSpy).toHaveBeenCalledTimes(1);
    expect(gameCatalogSpy).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="design"]')?.textContent).toBe('d-1');

    // Subsequent real workspace switch ('ws-team' -> 'ws-personal') MUST clear synchronously and refetch.
    designSeen.length = 0;
    await act(async () => {
      root.render(<Harness workspaceKey="ws-personal" />);
    });
    expect(designSeen[0]).toBeNull();
    expect(designListSpy).toHaveBeenCalledTimes(2);
    expect(trashListSpy).toHaveBeenCalledTimes(2);
    expect(motionFetchSpy).toHaveBeenCalledTimes(2);
    expect(gameCatalogSpy).toHaveBeenCalledTimes(2);
  });

  it('renders creator avatar/name, cover visibility badge, and top-right action menu across Design, Motion, Games, and TV cards', async () => {
    const onDesignToggle = vi.fn();
    const onMotionToggle = vi.fn();
    const onGameToggle = vi.fn();
    const onTvToggle = vi.fn();
    const onTvRename = vi.fn();
    const onTvDelete = vi.fn();

    const designData: MyDesignProjects = {
      projects: [
        { ...makeDesignProject('d-own', 'Owned Deck', 'team'), ownerName: 'Alice', isOwner: true },
        { ...makeDesignProject('d-peer', 'Teammate Deck', 'team'), ownerName: 'Bob', isOwner: false },
      ],
      error: false,
      retry: () => {},
      refresh: () => {},
    };
    const motionData: MyMotionProjects = {
      projects: [
        { id: 'm-own', title: 'Launch Reel', visibility: 'private', ownerName: 'Alice', isOwner: true, createdAt: 1_700_000_000_000, openedAt: 1_700_000_001_000 },
        { id: 'm-team', title: 'Team Spot', visibility: 'team', ownerName: 'Carol', isOwner: false, createdAt: 1_700_000_000_000, openedAt: 1_700_000_001_000 },
      ],
      error: false,
      retry: () => {},
      refresh: () => {},
    };
    const gameCard = (id: string, title: string, visibility: 'private' | 'team', ownerName: string, isOwner: boolean): GameCard => ({
      id,
      title,
      description: '',
      genre: 'shooter',
      style: null,
      setting: null,
      multiplayer: false,
      maxPlayers: 1,
      status: 'ready',
      cover: null,
      playUrl: `/api/games/${id}/play/index.html`,
      plays: 0,
      likes: 0,
      dislikes: 0,
      reaction: 0,
      favorite: false,
      source: 'mine',
      visibility,
      ownerName,
      isOwner,
      remixOf: null,
      controls: '',
      createdAt: '2026-12-22T10:00:00Z',
      updatedAt: '2026-12-22T10:00:00Z',
    });
    const gamesData: MyGames = {
      games: [
        gameCard('g-own', 'Space Blaster', 'team', 'Alice', true),
        gameCard('g-priv', 'Secret Level', 'private', 'Alice', true),
      ],
      error: false,
      retry: () => {},
      refresh: () => {},
    };
    const tvData: MyTvProjects = {
      projects: [
        { id: 'tv-own', title: 'Short Drama Ep1', visibility: 'private', ownerName: 'Alice', isOwner: true, aspectRatio: '9:16', kind: 'short-drama', createdAt: '2026-12-22T10:00:00Z' },
        { id: 'tv-team', title: 'Shared Trailer', visibility: 'team', ownerName: 'Dave', isOwner: false, aspectRatio: '16:9', kind: 'commercial', createdAt: '2026-12-22T09:00:00Z' },
      ],
      error: false,
      retry: () => {},
      refresh: () => {},
    };

    await act(async () => {
      root.render(
        <div>
          <DesignProjectsGrid
            data={designData}
            query=""
            scenarioFilter={null}
            visibilityFilter="all"
            isTeamWorkspace
            sort="newest"
            viewMode="grid"
            actions={{ onToggleVisibility: onDesignToggle }}
          />
          <MotionProjectsGrid
            data={motionData}
            query=""
            visibilityFilter="private"
            isTeamWorkspace
            sort="newest"
            viewMode="grid"
            actions={{ onToggleVisibility: onMotionToggle }}
          />
          <GameAssetsGrid
            data={gamesData}
            query=""
            visibilityFilter="team"
            isTeamWorkspace
            actions={{ onToggleVisibility: onGameToggle }}
          />
          <TvProjectsGrid
            data={tvData}
            query=""
            visibilityFilter="all"
            isTeamWorkspace
            sort="newest"
            viewMode="grid"
            actions={{ onToggleVisibility: onTvToggle, onRename: onTvRename, onDelete: onTvDelete }}
          />
        </div>,
      );
    });

    // Creator attribution rendered across all 4 studios
    expect(container.textContent).toContain('Alice');
    expect(container.textContent).toContain('Bob');
    expect(container.textContent).toContain('Dave');
    // Visibility filters worked on Motion ('private') and Games ('team')
    expect(container.textContent).toContain('Launch Reel');
    expect(container.textContent).not.toContain('Team Spot');
    expect(container.textContent).toContain('Space Blaster');
    expect(container.textContent).not.toContain('Secret Level');
    // Non-owner cards (Bob's Design & Dave's TV) must NOT expose a More actions button
    const moreButtons = [...container.querySelectorAll<HTMLButtonElement>('button.om-project-card-more')];
    expect(moreButtons).toHaveLength(4); // d-own, m-own, g-own, tv-own

    // Open TV owned card menu and click Share with team
    await act(async () => moreButtons[3]!.click());
    const shareItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el => el.textContent?.includes('Share with team'));
    expect(shareItem).toBeDefined();
    await act(async () => shareItem!.click());
    expect(onTvToggle).toHaveBeenCalledWith(expect.objectContaining({ id: 'tv-own' }), 'team');
  });

  it('clears cached TV projects synchronously on workspace switch and avoids 401 loops', async () => {
    setPrivateSwrIdentity('u-1:ws-team');
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({
          projects: [{ id: 'tv-1', title: 'Team TV', visibility: 'team', ownerName: 'Alice', isOwner: true }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: { 'Content-Type': 'application/json' } }),
      );

    const seen: Array<string[] | null> = [];
    function Harness({ workspaceKey }: { workspaceKey: string }) {
      const tv = useMyTvProjects(true, workspaceKey, workspaceKey);
      seen.push(tv.projects ? tv.projects.map(p => p.id) : null);
      return <div data-testid="tv">{tv.projects ? tv.projects.map(p => p.id).join(',') : 'loading'}</div>;
    }

    await act(async () => { root.render(<Harness workspaceKey="ws-team" />); });
    expect(container.textContent).toBe('tv-1');

    seen.length = 0;
    await act(async () => { root.render(<Harness workspaceKey="ws-personal" />); });
    expect(seen[0]).toBeNull();
    expect(container.textContent).toBe('');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('routes empty-state Library CTAs to canonical /studios/* entries with selectedAgentMode and feature gates', async () => {
    const emptyMotion: MyMotionProjects = { projects: [], error: false, retry: () => {}, refresh: () => {} };
    const emptyDesign: MyDesignProjects = { projects: [], error: false, retry: () => {}, refresh: () => {} };
    const emptyTv: MyTvProjects = { projects: [], error: false, retry: () => {}, refresh: () => {} };

    // Motion empty-state CTA opens canonical /studios/motion with selectedAgentMode='motion'.
    history.replaceState(null, '', '/assets');
    await act(async () => {
      root.render(<MotionProjectsGrid data={emptyMotion} query="" sort="newest" viewMode="grid" />);
    });
    const motionCta = [...container.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.includes('Create in Motion Studio'));
    expect(motionCta).toBeTruthy();
    await act(async () => motionCta!.click());
    expect(location.pathname + location.search).toBe('/studios/motion');
    expect(workspaceSelectedAgentMode()).toBe('motion');

    // Design empty-state CTA in cloud mode with opendesignCloud=true opens /studios/design with selectedAgentMode='design'.
    setCachedCloudDisklessMode(true);
    setCloudFeatureOverridesForTest({ designStudio: true, opendesignCloud: true, opentvCloud: true });
    history.replaceState(null, '', '/assets');
    await act(async () => {
      root.render(<DesignProjectsGrid data={emptyDesign} query="" scenarioFilter={null} sort="newest" viewMode="grid" />);
    });
    const designCta = () => [...container.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.includes('Create in Design Studio'))!;
    await act(async () => designCta().click());
    expect(location.pathname + location.search).toBe('/studios/design');
    expect(workspaceSelectedAgentMode()).toBe('design');

    // Design empty-state CTA with opendesignCloud=false falls back to /agent?mode=design&scene=prototype.
    setCloudFeatureOverridesForTest({ designStudio: true, opendesignCloud: false, opentvCloud: true });
    history.replaceState(null, '', '/assets');
    await act(async () => {
      root.render(<DesignProjectsGrid key="fallback" data={emptyDesign} query="" scenarioFilter={null} sort="newest" viewMode="grid" />);
    });
    await act(async () => designCta().click());
    expect(location.pathname + location.search).toBe('/agent?mode=design&scene=prototype');
    expect(workspaceSelectedAgentMode()).toBe('design');

    // Design empty-state CTA with designStudio=false falls back to image generator instead of /studios/design.
    setCloudFeatureOverridesForTest({ designStudio: false, opendesignCloud: true, opentvCloud: true });
    history.replaceState(null, '', '/assets');
    await act(async () => {
      root.render(<DesignProjectsGrid key="disabled" data={emptyDesign} query="" scenarioFilter={null} sort="newest" viewMode="grid" />);
    });
    await act(async () => designCta().click());
    expect(location.pathname).toBe('/design/text-to-image');

    // TV empty-state CTA opens /studios/tv.
    history.replaceState(null, '', '/assets');
    await act(async () => {
      root.render(<TvProjectsGrid data={emptyTv} query="" sort="newest" viewMode="grid" />);
    });
    const tvCta = [...container.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.includes('Create in Short Drama Studio'))!;
    await act(async () => tvCta.click());
    expect(location.pathname + location.search).toBe('/studios/tv');
  });
});
