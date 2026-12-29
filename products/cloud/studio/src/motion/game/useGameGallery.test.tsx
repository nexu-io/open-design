// @vitest-environment happy-dom
import { languages } from '../../i18n/manifest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameGallery } from './useGameGallery';
import { clearPrivateSwrCache, setPrivateSwrIdentity } from '../swrCache';
import { gameApi } from './gameCatalog';
import { buildGameLeaderboards } from './gameLeaderboardData';
import { localizedGameControls, localizedGameDescription, localizedGameTitle } from './gameSuperAgent';
import { DEFAULT_READ_TIMEOUT_MS } from '../requestTimeout';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let originalFetch: typeof fetch;

function sampleGalleryPage(id = 'game-1') {
  return {
    games: [
      {
        id,
        title: 'Sky Drift',
        genre: 'racing',
        status: 'published',
        playUrl: '/play/game',
        summary: 'Fast neon drift.',
        source: 'template',
        updatedAt: '2026-12-09T00:00:00.000Z',
        cover: '/cover.png',
      },
    ],
    counts: { all: 1 },
    total: 1,
    nextOffset: null,
  };
}

beforeEach(() => {
  originalFetch = globalThis.fetch;
  setCachedCloudDisklessMode(true);
});

afterEach(async () => {
  if (root) {
    await act(async () => root!.unmount());
    root = undefined;
  }
  document.body.innerHTML = '';
  globalThis.fetch = originalFetch;
  setCachedCloudDisklessMode(null);
  vi.useRealTimers();
});

describe('Game Studio gallery ownership', () => {
  afterEach(() => { setPrivateSwrIdentity(null); });

  it.each([
    { userId: 'other', workspaceId: 'a' },
    { userId: 'user', workspaceId: 'b' },
  ])('drops cached and pending categories on a switch to $userId/$workspaceId', async identity => {
    vi.useFakeTimers();
    setPrivateSwrIdentity({ userId: 'user', workspaceId: 'a' });
    const late = Promise.withResolvers<Response>();
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce(Response.json(sampleGalleryPage('private')))
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce(Response.json(sampleGalleryPage('new')));
    let gallery: ReturnType<typeof useGameGallery>;
    function Probe({ category }: { category: string }) {
      gallery = useGameGallery(true, category, '', 'relevance', 'en');
      return null;
    }
    root = createRoot(document.createElement('div'));
    const render = (category: string) => act(async () => root!.render(<Probe category={category} />));
    await render('mine');
    await act(async () => vi.advanceTimersByTimeAsync(1));
    await render('all');
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(gallery!.previousGames?.[0].id).toBe('private');
    expect(gallery!).toMatchObject({ pending: true, settled: false, page: { games: [] } });
    await act(async () => { setPrivateSwrIdentity(identity); });
    await render('mine');
    await act(async () => late.resolve(Response.json(sampleGalleryPage('late'))));
    expect(gallery!).toMatchObject({ previousGames: null, page: { games: [] }, counts: {}, pending: true });
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(gallery!.page.games[0].id).toBe('new');
  });

  it('restores a category cursor and discards previous results on failure or a new search', async () => {
    vi.useFakeTimers();
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ ...sampleGalleryPage('one'), nextOffset: 1 }))
      .mockResolvedValueOnce(Response.json(sampleGalleryPage('racing')))
      .mockResolvedValueOnce(Response.json(sampleGalleryPage('two')))
      .mockResolvedValueOnce(Response.json({ games: null }));
    let gallery: ReturnType<typeof useGameGallery>;
    function Probe({ category, query }: { category: string; query: string }) {
      gallery = useGameGallery(true, category, query, 'relevance', 'en');
      return null;
    }
    root = createRoot(document.createElement('div'));
    const render = (category: string, query = '') => act(async () => root!.render(<Probe category={category} query={query} />));
    const tick = () => act(async () => vi.advanceTimersByTimeAsync(1));
    await render('all');
    await tick();
    await render('genre:racing');
    await tick();
    await render('all');
    await tick();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(gallery!).toMatchObject({ previousGames: null, pending: false, page: { nextOffset: 1 } });
    await act(async () => gallery.fetchPage());
    expect(gallery!.page.games.map(game => game.id)).toEqual(['one', 'two']);
    await render('genre:story');
    expect(gallery!.previousGames).toHaveLength(2);
    await tick();
    expect(gallery!).toMatchObject({ previousGames: null, error: true, page: { games: [] } });
    await render('all');
    expect(gallery!.page.games[0].id).toBe('one');
    await render('all', 'drift');
    expect(gallery!).toMatchObject({ previousGames: null, pending: true, page: { games: [] } });
  });

  it.each(['anonymous', 'first binding', 'workspace switch'])('loads the first page during %s', async transition => {
    vi.useFakeTimers();
    setPrivateSwrIdentity(transition === 'workspace switch' ? { userId: 'user', workspaceId: 'a' } : null);
    const first = Promise.withResolvers<Response>();
    const fetchPage = vi.fn().mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(Response.json(sampleGalleryPage('current')));
    globalThis.fetch = fetchPage;
    function Probe() {
      const gallery = useGameGallery(true, 'all', '', 'relevance', 'en');
      return <div>{gallery.error ? 'error' : gallery.page.games[0]?.id}</div>;
    }
    const host = document.createElement('div');
    root = createRoot(host);
    await act(async () => root!.render(<Probe />));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(fetchPage).toHaveBeenCalledTimes(1);
    const changed = transition !== 'anonymous';
    if (changed) {
      await act(async () => { setPrivateSwrIdentity({ userId: 'user', workspaceId: 'b' }); });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    }
    await act(async () => { first.resolve(Response.json(sampleGalleryPage('first'))); });
    expect(host.textContent).toBe(changed ? 'current' : 'first');
    expect(fetchPage).toHaveBeenCalledTimes(changed ? 2 : 1);
  });
});

describe('Explore and Game Studio catalog timeouts (OPEND-6700)', () => {
  it('retries a stalled /games gallery request once and recovers instead of spinning forever', async () => {
    vi.useFakeTimers();
    let calls = 0;
    globalThis.fetch = vi.fn(() => {
      calls++;
      if (calls === 1) return new Promise(() => {});
      return Promise.resolve(Response.json(sampleGalleryPage()));
    });

    function Probe() {
      const gallery = useGameGallery(true, 'all', '', 'relevance', 'en');
      return (
        <div
          data-pending={String(gallery.pending)}
          data-error={String(gallery.error)}
          data-settled={String(gallery.settled)}
          data-count={String(gallery.page.games.length)}
        />
      );
    }

    const host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(<Probe />));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(calls).toBe(1);
    expect(host.firstElementChild?.getAttribute('data-pending')).toBe('true');

    await act(async () => { await vi.advanceTimersByTimeAsync(DEFAULT_READ_TIMEOUT_MS); });
    expect(calls).toBe(2);
    expect(host.firstElementChild?.getAttribute('data-pending')).toBe('false');
    expect(host.firstElementChild?.getAttribute('data-error')).toBe('false');
    expect(host.firstElementChild?.getAttribute('data-settled')).toBe('true');
    expect(host.firstElementChild?.getAttribute('data-count')).toBe('1');
  });

  it('exits loading with error=true after two stalled /games attempts and recovers on manual retry', async () => {
    vi.useFakeTimers();
    let calls = 0;
    globalThis.fetch = vi.fn(() => {
      calls++;
      if (calls <= 2) return new Promise(() => {});
      return Promise.resolve(Response.json(sampleGalleryPage('game-recovered')));
    });

    let triggerRetry: (() => Promise<void>) | undefined;
    function Probe() {
      const gallery = useGameGallery(true, 'all', '', 'relevance', 'en');
      triggerRetry = gallery.fetchPage;
      return (
        <div
          data-pending={String(gallery.pending)}
          data-error={String(gallery.error)}
          data-settled={String(gallery.settled)}
          data-count={String(gallery.page.games.length)}
        />
      );
    }

    const host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(<Probe />));
    await act(async () => { await vi.advanceTimersByTimeAsync(DEFAULT_READ_TIMEOUT_MS * 2); });

    expect(calls).toBe(2);
    expect(host.firstElementChild?.getAttribute('data-pending')).toBe('false');
    expect(host.firstElementChild?.getAttribute('data-error')).toBe('true');
    expect(host.firstElementChild?.getAttribute('data-settled')).toBe('true');

    await act(async () => { await triggerRetry?.(); });
    expect(calls).toBe(3);
    expect(host.firstElementChild?.getAttribute('data-pending')).toBe('false');
    expect(host.firstElementChild?.getAttribute('data-error')).toBe('false');
    expect(host.firstElementChild?.getAttribute('data-count')).toBe('1');
  });

  it('bounds gameApi.catalog() with a timeout and retries once on stall', async () => {
    vi.useFakeTimers();
    let calls = 0;
    globalThis.fetch = vi.fn(() => {
      calls++;
      if (calls === 1) return new Promise(() => {});
      return Promise.resolve(Response.json({
        games: [
          {
            id: 'community-1',
            title: 'Neon Racer',
            genre: 'racing',
            status: 'published',
            playUrl: '/play/community-1',
            summary: 'Arcade drift.',
            source: 'community',
            updatedAt: '2026-12-09T00:00:00.000Z',
          },
        ],
      }));
    });

    const pending = gameApi.catalog('en');
    await vi.advanceTimersByTimeAsync(DEFAULT_READ_TIMEOUT_MS);
    const catalog = await pending;
    expect(calls).toBe(2);
    expect(catalog.games.map(game => game.id)).toEqual(['community-1']);
  });

  it('does not reuse a superseded epoch in-flight gameApi.catalog() promise after private cache invalidation', async () => {
    setCachedCloudDisklessMode(false);
    let resolveFirst!: (value: Response) => void;
    let calls = 0;
    globalThis.fetch = vi.fn(() => {
      calls++;
      if (calls === 1) {
        return new Promise<Response>(resolve => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve(Response.json({
        games: [
          {
            id: 'fresh-template',
            title: 'Fresh Template',
            genre: 'casual',
            status: 'published',
            playUrl: '/play/fresh-template',
            source: 'template',
            createdAt: '2026-12-09T00:00:00.000Z',
            updatedAt: '2026-12-09T00:00:00.000Z',
          },
        ],
      }));
    });

    const first = gameApi.catalog('en');
    clearPrivateSwrCache();
    const second = gameApi.catalog('en');

    resolveFirst(Response.json({
      games: [
        {
          id: 'stale-template',
          title: 'Stale Template',
          genre: 'casual',
          status: 'published',
          playUrl: '/play/stale-template',
          source: 'template',
          createdAt: '2026-12-09T00:00:00.000Z',
          updatedAt: '2026-12-09T00:00:00.000Z',
        },
      ],
    }));

    await expect(first).rejects.toThrow('The active workspace changed.');
    const fresh = await second;
    expect(calls).toBe(2);
    expect(fresh.games.map(game => game.id)).toEqual(['fresh-template']);
  });
});

it.each([null, {}, { games: null }, { games: {} }])('settles an invalid game response and permits manual recovery for %j', async response => {
  vi.useFakeTimers();
  globalThis.fetch = vi.fn(async () => Response.json(response));
  await expect(gameApi.catalog()).rejects.toThrow();
  let gallery: ReturnType<typeof useGameGallery>;
  function Probe() {
    gallery = useGameGallery(true, 'all', '', 'relevance', 'en');
    return <div>{Object.keys(gallery.counts).length}</div>;
  }
  root = createRoot(document.createElement('div'));
  await act(async () => root!.render(<Probe />));
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(gallery!).toMatchObject({ pending: false, error: true, settled: true, page: { games: [] } });
  const page = sampleGalleryPage();
  globalThis.fetch = vi.fn(async () => Response.json({
    games: [null, {}, { ...page.games[0], status: null }, { ...page.games[0], genre: 'unknown' }, ...page.games], counts: null, hero: [null], nextOffset: 0,
  }));
  await act(async () => gallery.fetchPage());
  expect(gallery!).toMatchObject({ pending: false, error: false, counts: {}, hero: [], page: { games: page.games, total: 1, nextOffset: null } });
});

it('normalizes partial summaries and rejects unsafe display fields in both catalog and gallery', async () => {
  vi.useFakeTimers();
  const summary = { id: 'one', title: 'One', source: 'mine', cover: 'cover.webp', status: 'ready', genre: 'casual', playUrl: '/play/one' };
  const invalid = [
    { status: undefined }, { status: 'unknown' }, { genre: undefined }, { genre: 'constructor' },
    { playUrl: undefined }, { playUrl: {} }, { description: {} }, { controls: [] },
    { i18n: { en: null } }, { i18n: { en: { title: {} } } }, { i18n: { en: { description: 1 } } },
    { i18n: { en: { controls: [] } } }, { external: { url: '/game', author: {} } },
    { plays: {} }, { likes: [] }, { genreId: {} }, { templatePublicationId: [] },
  ].map(fields => ({ ...summary, ...fields }));
  const translated = { ...summary, id: 'two', description: 'Two', controls: 'Tap', i18n: { en: { title: 'Two' } } };
  const games = [null, {}, ...invalid, summary, { ...translated, createdAt: {}, updatedAt: 1, style: 'illustrated', setting: 'constructor' }];
  globalThis.fetch = vi.fn(async () => Response.json({ games }));
  const expected = [
    { ...summary, createdAt: '', updatedAt: '', description: '', controls: '' },
    { ...translated, createdAt: '', updatedAt: '', style: null, setting: null },
  ];
  expect((await gameApi.catalog()).games).toEqual(expected);

  let gallery: ReturnType<typeof useGameGallery>;
  function Probe() {
    gallery = useGameGallery(true, 'all', '', 'relevance', 'en');
    return null;
  }
  root = createRoot(document.createElement('div'));
  await act(async () => root!.render(<Probe />));
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(gallery!.page.games).toEqual(expected);
});

it('sorts undated games last and falls back per field when a translation is incomplete', async () => {
  const card = { ...sampleGalleryPage('undated').games[0], source: 'community', description: 'Race', controls: 'Steer' };
  const dated = { ...card, id: 'dated', createdAt: card.updatedAt, i18n: { fr: { title: 'Course' } } };
  globalThis.fetch = vi.fn(async () => Response.json({ games: [card, dated] }));

  const { games } = await gameApi.catalog();
  const newest = buildGameLeaderboards(games).find(board => board.id === 'new')!;
  expect(newest.entries.map(entry => entry.game.id)).toEqual(['dated', 'undated']);
  const first = newest.entries[0].game;
  expect(localizedGameTitle(first, 'fr')).toBe('Course');
  expect(localizedGameDescription(first, 'fr')).toBe(card.description);
  expect(localizedGameControls(first, 'fr')).toBe(card.controls);
  expect(localizedGameTitle(first, 'en')).toBe(card.title);
});

it('filters withdrawn templates without hiding community games with the same ID', async () => {
  const template = sampleGalleryPage('school-tycoon-3d').games[0];
  const community = { ...template, source: 'community', createdAt: template.updatedAt, description: 'Drift', controls: 'Tap' };
  globalThis.fetch = vi.fn(async () => Response.json({ games: [template, community] }));
  expect((await gameApi.catalog()).games).toEqual([community]);
});

it.each([
  ['all', 'newest', 'createdAt'],
  ['mine', 'relevance', 'updatedAt'],
] as const)('keeps valid %s games ahead of undated games across pages sorted by %s', async (category, sort, field) => {
  vi.useFakeTimers();
  const source = category === 'mine' ? 'mine' : 'community';
  const card = { ...sampleGalleryPage().games[0], source, description: 'Race', controls: 'Steer' };
  const invalid = { ...card, id: 'bad', createdAt: 'not-a-date', updatedAt: 'invalid-date' };
  const empty = { ...card, id: 'empty', createdAt: '', updatedAt: '' };
  const dated = { ...empty, id: 'dated', [field]: card.updatedAt };
  const pages = [
    { games: [invalid, empty], nextOffset: 2 },
    { games: [dated], nextOffset: null },
  ];
  globalThis.fetch = vi.fn(async () => Response.json(pages.shift()));
  let gallery: ReturnType<typeof useGameGallery>;
  function Probe() {
    gallery = useGameGallery(true, category, '', sort, 'en');
    return null;
  }
  root = createRoot(document.createElement('div'));
  await act(async () => root!.render(<Probe />));
  await act(async () => vi.advanceTimersByTimeAsync(1));
  await act(async () => gallery.fetchPage());
  expect(gallery!.page.games).toMatchObject([
    { id: 'dated', createdAt: dated.createdAt, updatedAt: dated.updatedAt },
    { id: 'bad', createdAt: '', updatedAt: '' },
    { id: 'empty', createdAt: '', updatedAt: '' },
  ]);
});

it('requests localized cloud cards without changing local catalog requests', async () => {
  const paths: string[] = [];
  globalThis.fetch = vi.fn(async input => {
    paths.push(String(input));
    return Response.json({ games: [] });
  });
  for (const { locale } of languages) {
    await gameApi.catalog(locale);
    expect(paths.at(-1)).toMatch(new RegExp('/games\\?locale=' + locale + '&view=cards$'));
  }
  await gameApi.catalog();
  expect(paths.at(-1)).toMatch(/\/games\?locale=[\w-]+&view=cards$/);
  await gameApi.lookup('sample');
  expect(paths.at(-1)).toMatch(/\/games\/sample\/card$/);
  setCachedCloudDisklessMode(false);
  await gameApi.catalog();
  expect(paths.at(-1)).toMatch(/\/games$/);
});
