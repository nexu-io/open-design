// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import feed from '../../../../shared/game-community-feed.json';
import { GameCommunityFeed } from './GameCommunityFeed';
import { resetCommunityServerForTests } from './gameCommunityServer';

const loadFallback = vi.hoisted(() => vi.fn());

vi.mock('../tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('./gameCommunitySource', async () => {
  const { default: rows } = await import('../../../../shared/game-community-feed.json');
  return { feedData: rows.slice(0, 3), pagedCommunity: true, loaderFor: (locale: string) => locale === 'ja' ? loadFallback : undefined };
});
vi.mock('../../i18n/I18n', () => ({ useI18n: () => ({ t: (key: string) => key, locale: 'ja' }) }));

afterEach(() => {
  loadFallback.mockReset();
  vi.unstubAllGlobals();
  resetCommunityServerForTests();
});

it('retains offline cards, retries and requests only the missing filtered posts in the current locale', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const rows = feed.slice(0, 14).map((item, i) => ({ ...item, type: i < 10 ? 'earnings' : 'platform' }));
  const board = { posts: [], topics: [] };
  const requests: URLSearchParams[] = [];
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input, 'https://game.invalid');
    if (!url.pathname.endsWith('/community-feed')) return Response.json({});
    const params = url.searchParams;
    requests.push(params);
    if (requests.length === 1) return new Response(null, { status: 503 });
    const ids = params.getAll('id');
    const items = ids.length ? rows.filter(row => ids.includes(row.id)) : rows.slice(0, 10);
    return Response.json({
      items, authenticated: false,
      translations: { locale: 'ja', topics: {}, items: Object.fromEntries(items.map(row => [row.id, { title: 'Translated ' + row.id }])) },
      overview: ids.length ? undefined : { index: rows, boards: { 7: board, 30: board } },
    });
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const cards = () => container.querySelectorAll('[data-community-item]');
  const click = async (label: string) => act(async () => {
    const button = [...container.querySelectorAll('button')].find(node => node.textContent?.includes(label))!;
    button.focus();
    button.click();
  });
  try {
    await act(async () => root.render(<GameCommunityFeed />));
    expect(cards()).toHaveLength(3);
    expect(loadFallback).not.toHaveBeenCalled();
    await click('Retry');
    expect(cards()).toHaveLength(10);
    expect(loadFallback).not.toHaveBeenCalled();
    expect(requests.map(params => params.toString())).toEqual(['limit=10&locale=ja', 'limit=10&locale=ja']);
    await click('Platform programs');
    expect(cards()).toHaveLength(4);
    expect(cards()[0].textContent).toContain('Translated ' + rows[10].id);
    expect(requests[2].getAll('id')).toEqual(rows.slice(10).map(row => row.id));
    expect(requests.every(params => params.get('locale') === 'ja')).toBe(true);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('loads the active translation pack only after a paged request receives a legacy snapshot', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const rows = feed.slice(0, 6);
  const requests: string[] = [];
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input, 'https://game.invalid');
    if (!url.pathname.endsWith('/community-feed')) return Response.json({});
    requests.push(url.search);
    return Response.json({ items: rows, authenticated: false });
  });
  loadFallback.mockResolvedValue({
    locale: 'ja', topics: {}, items: Object.fromEntries(rows.map(row => [row.id, { title: 'Legacy ' + row.id }])),
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<GameCommunityFeed />));
    expect(requests).toEqual(['?limit=10&locale=ja']);
    expect(loadFallback).toHaveBeenCalledTimes(1);
    const cards = container.querySelectorAll('[data-community-item]');
    expect(cards).toHaveLength(rows.length);
    expect(cards[0].textContent).toContain('Legacy ' + rows[0].id);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
