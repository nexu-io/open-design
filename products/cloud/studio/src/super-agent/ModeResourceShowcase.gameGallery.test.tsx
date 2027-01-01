// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import rawExternalFeed from '../../../shared/external-playable-games.json';
import { I18nProvider } from '../i18n/I18n';
import { EXTERNAL_PLAYABLE_FEED_ENDPOINT, seedExternalPlayableCatalogForTest } from '../motion/game/externalPlayableGames';
import { bundledGames } from '../motion/game/gameCatalog';
import { clearCommunityTabRequest, requestCommunityFeed } from '../motion/game/gameCommunityFeedData';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { ModeResourceShowcase, SUPER_AGENT_MODES } from './ModeResourceShowcase';

it('loads external games only when the cloud game leaderboard opens', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const fetchFeed = vi.fn(async () => Response.json(rawExternalFeed));
  vi.stubGlobal('fetch', async (url: string) => url === EXTERNAL_PLAYABLE_FEED_ENDPOINT
    ? fetchFeed() : Response.json({ games: [], items: [] }));
  setCachedCloudDisklessMode(true);
  seedExternalPlayableCatalogForTest(null);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <ModeResourceShowcase mode={SUPER_AGENT_MODES.find(mode => mode.id === 'game')!}
          attachments={[]} composer={null} onToggleAttachment={vi.fn()} onApplyTemplate={vi.fn()}
          onPickPrompt={vi.fn()} onOpenAllResources={vi.fn()} onClose={vi.fn()} />
      </I18nProvider>,
    ));
    expect(fetchFeed).not.toHaveBeenCalled();
    const tab = [...host.querySelectorAll<HTMLButtonElement>('.om-sa-game-showcase-tabs button')]
      .find(button => button.textContent === 'Leaderboards')!;
    await act(async () => tab.click());
    expect(fetchFeed).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-game-id^="ext-"]')).toBeTruthy();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    seedExternalPlayableCatalogForTest(null);
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
  }
});

it('isolates a leaderboard crash from the game composer and tabs', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ games: [], items: [] })));
  const board = vi.spyOn(await import('../motion/game/GameLeaderboards'), 'GameLeaderboards')
    .mockImplementation(() => { throw new Error('board'); });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host, { onCaughtError: vi.fn() });
  try {
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <ModeResourceShowcase mode={SUPER_AGENT_MODES.find(mode => mode.id === 'game')!}
          attachments={[]} composer={<textarea />} onToggleAttachment={vi.fn()} onApplyTemplate={vi.fn()}
          onPickPrompt={vi.fn()} onOpenAllResources={vi.fn()} onClose={vi.fn()} />
      </I18nProvider>,
    ));
    const tabs = host.querySelector('.om-sa-game-showcase-tabs')!;
    const composer = host.querySelector('textarea')!;
    const tab = [...tabs.querySelectorAll('button')].find(button => button.textContent === 'Leaderboards')!;
    await act(async () => tab.click());
    board.mockImplementation(() => <div>Recovered board</div>);
    await act(async () => host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
    expect(host.textContent).toContain('Recovered board');
    expect(composer.isConnected && tabs.isConnected).toBe(true);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    board.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('retains loaded and failed game covers while appending a delayed hosted page', async () => {
  const games = bundledGames.slice(0, 3).map(game => ({ ...game, cover: `/covers/${game.id}.webp` }));
  const nextPage = Promise.withResolvers<Response>();
  const page = (offset: number) => Response.json({
    games: offset ? games.slice(2) : games.slice(0, 2), total: 3, counts: { all: 3, 'genre:puzzle': 2 },
    nextOffset: offset ? null : 2, publicationId: 'release-1',
  });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('IntersectionObserver', undefined);
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = new URL(input, location.origin);
    if (url.pathname !== '/cloud-api/games') return Response.json({ items: [] });
    return url.searchParams.get('offset') === '2' ? nextPage.promise : page(0);
  }));
  vi.useFakeTimers();
  setCachedCloudDisklessMode(true);
  const host = document.createElement('div');
  host.className = 'om-sa-messages';
  document.body.append(host);
  const root = createRoot(host);
  const onPlayGame = vi.fn();
  const cardFor = (id: string) => host.querySelector<HTMLElement>(`[data-game-preview-id="${id}"]`)!;
  const coverFor = (card: HTMLElement) => card.querySelector<HTMLButtonElement>('.om-sa-game-tile-cover')!;
  try {
    await act(async () => root.render(
      <I18nProvider initialLocale="fr">
        <ModeResourceShowcase mode={SUPER_AGENT_MODES.find(mode => mode.id === 'game')!}
          attachments={[]} composer={null} onToggleAttachment={vi.fn()} onApplyTemplate={vi.fn()}
          onPickPrompt={vi.fn()} onOpenAllResources={vi.fn()} onClose={vi.fn()} onPlayGame={onPlayGame} />
      </I18nProvider>,
    ));
    await act(async () => vi.advanceTimersByTimeAsync(1));
    const first = cardFor(games[0].id);
    const second = cardFor(games[1].id);
    expect(coverFor(first).querySelector('.om-gallery-poster-skeleton')).toBeTruthy();
    expect(coverFor(first).querySelector('img')?.getAttribute('loading')).toBe('lazy');
    await act(async () => {
      coverFor(first).querySelector('img')!.dispatchEvent(new Event('load'));
      coverFor(second).querySelector('img')!.dispatchEvent(new Event('error'));
      host.querySelector<HTMLButtonElement>('.om-sa-load-more-btn')!.click();
    });
    expect(coverFor(first).querySelector('.om-gallery-poster-skeleton')).toBeNull();
    expect(coverFor(first).querySelector('img')?.getAttribute('src')).toBe(games[0].cover);
    expect(coverFor(second).querySelector('.om-sa-game-tile-placeholder')?.textContent).toContain(second.querySelector('strong')?.textContent);
    expect(coverFor(second).querySelector('img, .om-gallery-poster-skeleton')).toBeNull();
    expect(host.querySelector<HTMLButtonElement>('.om-sa-load-more-btn')?.disabled).toBe(true);
    await act(async () => nextPage.resolve(page(2)));
    expect(cardFor(games[0].id)).toBe(first);
    expect(cardFor(games[1].id)).toBe(second);
    expect(coverFor(cardFor(games[2].id)).querySelector('.om-gallery-poster-skeleton')).toBeTruthy();
    await act(async () => coverFor(second).click());
    expect(onPlayGame).toHaveBeenCalledWith(expect.objectContaining({ id: games[1].id }));
    const puzzle = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(tab => tab.textContent === 'Réflexion2');
    expect(puzzle).toBeTruthy();
    const rail = puzzle!.closest<HTMLElement>('.om-sfr-tabs')!;
    expect(rail).toBeTruthy();
    await act(async () => puzzle!.click());
    expect(cardFor(games[0].id)).toBe(first);
    expect(first.closest('[aria-busy="true"][inert]')).toBeTruthy();
    expect(host.querySelector('.om-sa-showcase-skeleton')).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(cardFor(games[0].id).closest('[inert]')).toBeNull();
    expect(host.querySelector('.om-sfr-tabs')).toBe(rail);
    const requests = vi.mocked(fetch).mock.calls.map(([url]) => new URL(String(url), location.origin));
    expect(requests.some(url => url.searchParams.get('category') === 'genre:puzzle'
      && url.searchParams.get('locale') === 'fr' && url.searchParams.get('offset') === '0')).toBe(true);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    setCachedCloudDisklessMode(null);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it.each([
  { browseGameNews: true, gameStudio: true, expectedTab: 'Community' },
  { browseGameNews: false, gameStudio: true, expectedTab: 'Community' },
  { browseGameNews: true, gameStudio: false, expectedTab: 'Community' },
])('opens $expectedTab and scrolls to the requested game news', async ({ browseGameNews, gameStudio, expectedTab }) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: [], games: [] })));
  const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {});
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  setCloudFeatureOverridesForTest({ gameStudio });
  if (!browseGameNews) requestCommunityFeed();
  try {
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <ModeResourceShowcase mode={SUPER_AGENT_MODES.find(mode => mode.id === 'game')!}
          browseGameNews={browseGameNews} attachments={[]} composer={null} onToggleAttachment={vi.fn()}
          onApplyTemplate={vi.fn()} onPickPrompt={vi.fn()} onOpenAllResources={vi.fn()} onClose={vi.fn()} />
      </I18nProvider>,
    ));
    expect(host.querySelector('.om-sa-game-showcase-tabs [aria-selected="true"]')?.textContent).toBe(expectedTab);
    expect(host.querySelector('[data-game-community]')).not.toBeNull();
    await vi.waitFor(() => expect(scroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' }));
  } finally {
    await act(async () => root.unmount());
    host.remove();
    clearCommunityTabRequest();
    setCloudFeatureOverridesForTest(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('virtualizes paginated cloud game templates with bounded DOM, preserves settled cover state across scroll cycles, and resets cleanly on filter', async () => {
  const baseGame = bundledGames[0];
  const allGames = Array.from({ length: 120 }, (_, index) => ({
    ...baseGame,
    id: `cloud-tpl-${index + 1}`,
    title: `Cloud Template ${index + 1}`,
    genre: 'casual',
    genreId: index % 2 === 0 ? 'puzzle' : 'arcade',
    orientation: (index % 3 === 2 ? 'portrait' : 'landscape') as 'portrait' | 'landscape',
    cover: `/covers/cloud-tpl-${index + 1}.webp`,
    playUrl: `/play/cloud-tpl-${index + 1}/index.html`,
    source: 'template' as const,
    status: 'published' as const,
  }));

  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('IntersectionObserver', undefined);
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = new URL(input, location.origin);
    if (url.pathname !== '/cloud-api/games') return Response.json({ items: [] });
    const category = url.searchParams.get('category') || 'all';
    const offset = Number(url.searchParams.get('offset') || 0);
    const limit = Number(url.searchParams.get('limit') || 24);
    const filtered = category === 'genre:puzzle'
      ? allGames.filter(g => g.genreId === 'puzzle')
      : allGames;
    return Response.json({
      games: filtered.slice(offset, offset + limit),
      total: filtered.length,
      counts: { all: allGames.length, 'genre:puzzle': allGames.filter(g => g.genreId === 'puzzle').length },
      nextOffset: offset + limit < filtered.length ? offset + limit : null,
      publicationId: 'pub-virtual-1',
    });
  }));
  vi.useFakeTimers();
  setCachedCloudDisklessMode(true);

  const host = document.createElement('div');
  host.className = 'om-sa-messages';
  host.style.overflowY = 'auto';
  Object.defineProperty(host, 'clientHeight', { configurable: true, get: () => 800 });
  document.body.append(host);

  const originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      return (this as HTMLElement).classList.contains('om-sa-game-masonry') ? 1120 : 0;
    },
  });

  const root = createRoot(host);
  const gameMode = SUPER_AGENT_MODES.find(mode => mode.id === 'game')!;
  const renderShowcase = (composerText = '') => act(async () => root.render(
    <I18nProvider initialLocale="en">
      <ModeResourceShowcase
        mode={gameMode}
        attachments={[]}
        composerText={composerText}
        composer={null}
        onToggleAttachment={vi.fn()}
        onApplyTemplate={vi.fn()}
        onPickPrompt={vi.fn()}
        onOpenAllResources={vi.fn()}
        onClose={vi.fn()}
        onPlayGame={vi.fn()}
      />
    </I18nProvider>,
  ));

  try {
    await renderShowcase();
    await act(async () => vi.advanceTimersByTimeAsync(1));

    const masonry = host.querySelector<HTMLElement>('.om-sa-game-masonry')!;
    expect(masonry.getAttribute('data-virtualized')).toBe('true');

    const firstCard = host.querySelector<HTMLElement>('[data-game-preview-id="cloud-tpl-1"]')!;
    expect(firstCard).toBeTruthy();
    await act(async () => {
      firstCard.querySelector('.om-sa-game-tile-cover img')!.dispatchEvent(new Event('load'));
    });
    expect(firstCard.querySelector('.om-gallery-poster-skeleton')).toBeNull();

    // Load all 5 pages (24 -> 48 -> 72 -> 96 -> 120): DOM node count stays bounded and visible cards do not remount.
    for (let page = 2; page <= 5; page += 1) {
      const btn = host.querySelector<HTMLButtonElement>('.om-sa-load-more-btn')!;
      expect(btn).toBeTruthy();
      await act(async () => {
        btn.click();
        await vi.advanceTimersByTimeAsync(1);
      });
    }
    expect(host.querySelector('.om-sa-load-more-btn')).toBeNull();
    expect(host.querySelectorAll('.om-sa-game-tile').length).toBeLessThan(48);
    expect(host.querySelector('[data-game-preview-id="cloud-tpl-1"]')).toBe(firstCard);

    // Unrelated parent updates (composer typing) must not remount visible tiles.
    await renderShowcase('make a puzzle shooter');
    expect(host.querySelector('[data-game-preview-id="cloud-tpl-1"]')).toBe(firstCard);

    // Scrolling deep unmounts top tiles; scrolling back up restores card #1 without flashing its loading skeleton.
    await act(async () => {
      host.scrollTop = 4500;
      host.dispatchEvent(new Event('scroll'));
    });
    expect(host.querySelector('[data-game-preview-id="cloud-tpl-1"]')).toBeNull();
    expect(host.querySelectorAll('.om-sa-game-tile').length).toBeGreaterThan(0);
    expect(host.querySelectorAll('.om-sa-game-tile').length).toBeLessThan(48);

    await act(async () => {
      host.scrollTop = 0;
      host.dispatchEvent(new Event('scroll'));
    });
    const restoredFirst = host.querySelector<HTMLElement>('[data-game-preview-id="cloud-tpl-1"]')!;
    expect(restoredFirst).toBeTruthy();
    expect(restoredFirst.querySelector('.om-gallery-poster-skeleton')).toBeNull();

    // Switching category directly while scrolled deep must clamp and render visible filtered cards (never a blank frame).
    await act(async () => {
      host.scrollTop = 4500;
      host.dispatchEvent(new Event('scroll'));
    });
    const puzzleTab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(tab => tab.textContent?.includes('Puzzle'));
    expect(puzzleTab).toBeTruthy();
    await act(async () => {
      puzzleTab!.click();
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(host.querySelector('.om-sa-load-more-btn .om-sa-tab-count')?.textContent).toBe('36');
    const puzzleTiles = host.querySelectorAll('.om-sa-game-tile').length;
    expect(puzzleTiles).toBeGreaterThan(0);
    expect(puzzleTiles).toBeLessThan(48);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    if (originalClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
    else delete (HTMLElement.prototype as { clientWidth?: unknown }).clientWidth;
    setCachedCloudDisklessMode(null);
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('hides shared game play stats on My Games tiles in cloud mode while keeping them in local mode', async () => {
  const baseGame = bundledGames[0];
  const mineSharedGame = {
    ...baseGame,
    id: 'mine-shared-1',
    title: 'My Shared Arcade',
    source: 'mine' as const,
    status: 'ready' as const,
    plays: 0,
    shareStats: { status: 'published' as const, plays: 18, uniquePlayers: 7 },
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('IntersectionObserver', undefined);
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = new URL(input, location.origin);
    if (url.pathname === '/cloud-api/games' || url.pathname === '/motion-api/games') {
      return Response.json({
        games: [mineSharedGame],
        total: 1,
        counts: { all: 1, mine: 1 },
        nextOffset: null,
      });
    }
    return Response.json({ items: [] });
  }));

  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    setCachedCloudDisklessMode(true);
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <ModeResourceShowcase
          mode={SUPER_AGENT_MODES.find(mode => mode.id === 'game')!}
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
    await vi.waitFor(() => expect(host.textContent).toContain('My Shared Arcade'));
    expect(host.querySelector('[data-testid="sa-game-tile-live-stats"]')).toBeNull();
    expect(host.textContent).not.toContain('7 players · 18 plays');

    setCloudFeatureOverridesForTest({ sharePlayStats: true });
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <ModeResourceShowcase
          mode={SUPER_AGENT_MODES.find(mode => mode.id === 'game')!}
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
    await vi.waitFor(() => expect(host.querySelector('[data-testid="sa-game-tile-live-stats"]')).toBeTruthy());
    expect(host.querySelector('[data-testid="sa-game-tile-live-stats"]')?.textContent).toContain('7 players · 18 plays');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    setCloudFeatureOverridesForTest(null);
    setCachedCloudDisklessMode(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
