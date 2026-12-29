// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiUrl } from '../../../../shared/api-paths';
import type { GameCard } from '../../../../shared/game-contract';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import * as tracking from '../tracking';
import * as trackingV2 from '../trackingV2';
import { clearGamePreviewOriginCache, gameApi } from './gameCatalogRuntime';
import { prefetchGameEntry } from './gameEntryPrefetch';
import { GameMasonry } from './GameMasonry';

const game = (id: string, overrides: Partial<GameCard> = {}) => ({
  id, source: 'template', status: 'published', playUrl: apiUrl(`games/${id}/play/index.html`),
  updatedAt: '2026-12-01', ...overrides,
} as GameCard);
const links = () => [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="prefetch"]')];
const finish = (link: HTMLLinkElement, type = 'load') => link.dispatchEvent(new Event(type));
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const fetcher = vi.fn(async () => Response.json({ url: null }));
const open = vi.fn();
const preload = vi.fn();
let host: HTMLElement;
let root: Root;

function render(cards: GameCard[], active = true) {
  act(() => root.render(<GameMasonry games={cards} active={active} onPreloadGameFeed={preload}
    render={card => (
      <article key={card.id} data-game-preview-id={card.id} onClick={() => open(card)}>
        <span tabIndex={0}>{card.id}</span>
      </article>
    )}
  />));
  return host.querySelector('span')!;
}

function pointer(element: Element, type = 'pointerover', pointerType = 'mouse') {
  act(() => { element.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType })); });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', fetcher);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  act(() => root.unmount());
  host.remove();
  for (const link of links()) finish(link, 'error');
  await vi.advanceTimersByTimeAsync(0);
  clearGamePreviewOriginCache();
  setCachedCloudDisklessMode(null);
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('waits 120 ms on a card without a clip, prefetches once and leaves play and tracking to the click', async () => {
  const play = vi.spyOn(gameApi, 'play');
  const track = vi.spyOn(tracking, 'trackMotion');
  const load = vi.spyOn(trackingV2, 'trackV2WorkLoadFinished');
  const click = vi.spyOn(trackingV2, 'trackV2ElementClicked');
  const card = game('no-clip');
  const target = render([card]);
  pointer(target);
  await tick(119);
  expect(fetcher).not.toHaveBeenCalled();
  expect(preload).not.toHaveBeenCalled();
  expect(links()).toHaveLength(0);
  await tick(1);
  expect(fetcher).toHaveBeenCalledWith(expect.stringContaining('/games/no-clip/preview-url?warm=1'), expect.objectContaining({ priority: 'low' }));
  expect(links()).toHaveLength(1);
  expect(links()[0].href).toContain('/games/no-clip/play/index.html?rev=2026-12-01&r=0&gameStartup=1');
  expect(links()[0].fetchPriority).toBe('low');
  finish(links()[0]);
  pointer(target, 'pointerout');
  pointer(target);
  act(() => target.focus());
  await tick(150);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(preload).toHaveBeenCalledTimes(1);
  expect(links()).toHaveLength(0);
  expect(document.querySelector('iframe')).toBeNull();
  for (const spy of [open, play, track, load, click]) expect(spy).not.toHaveBeenCalled();
  act(() => target.click());
  expect(open).toHaveBeenCalledExactlyOnceWith(card);
});

it('cancels quick exits, pointer cancellation, blur, clicks, deactivation and unmount', async () => {
  const cards = [game('sweep')];
  const target = render(cards);
  pointer(target);
  await tick(119);
  pointer(target, 'pointerout');
  await tick(150);
  pointer(target);
  pointer(target, 'pointercancel');
  await tick(150);
  act(() => target.focus());
  await tick(119);
  act(() => target.blur());
  await tick(150);
  pointer(target);
  act(() => target.click());
  await tick(150);
  expect(open).toHaveBeenCalledTimes(1);
  pointer(target);
  render(cards, false);
  await tick(150);
  render(cards);
  pointer(target);
  act(() => root.render(null));
  await tick(150);
  expect(fetcher).not.toHaveBeenCalled();
  expect(preload).not.toHaveBeenCalled();
});

it('ignores touch and keeps keyboard focus intent when the pointer leaves', async () => {
  const target = render([game('keyboard')]);
  pointer(target, 'pointerover', 'touch');
  await tick(150);
  expect(fetcher).not.toHaveBeenCalled();
  act(() => target.focus());
  await tick(60);
  pointer(target);
  pointer(target, 'pointerout');
  await tick(59);
  expect(fetcher).not.toHaveBeenCalled();
  await tick(1);
  expect(links()).toHaveLength(1);
});

it.each([{ saveData: true }, { effectiveType: '2g' }, { effectiveType: 'slow-2g' }])(
  'skips the viewer and entry on restricted connections %j', async connection => {
    vi.stubGlobal('navigator', { connection });
    const target = render([game('metered')]);
    pointer(target);
    act(() => target.focus());
    await tick(150);
    expect(preload).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
    expect(links()).toHaveLength(0);
  },
);

it('bounds signing and document hints together across cards, dropping overflow and retrying failures', async () => {
  const a = game('first'), b = game('second'), c = game('third');
  const first = prefetchGameEntry(a);
  const second = prefetchGameEntry(b);
  await prefetchGameEntry({ ...a });
  await prefetchGameEntry(c);
  await tick(0);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(links()).toHaveLength(2);
  await prefetchGameEntry(c);
  expect(fetcher).toHaveBeenCalledTimes(2);
  finish(links()[0], 'error');
  await first;
  expect(links()).toHaveLength(1);
  const retry = prefetchGameEntry(a);
  await tick(0);
  expect(links()).toHaveLength(2);
  await tick(30_000);
  await Promise.all([second, retry]);
  expect(links()).toHaveLength(0);
  const third = prefetchGameEntry(c);
  await tick(0);
  expect(links()[0].href).toContain('/third/');
  finish(links()[0]);
  await third;
});

it('deduplicates completed entries globally, evicts the oldest of 32 and respects new publications', async () => {
  async function warm(card: GameCard) {
    const pending = prefetchGameEntry(card);
    await tick(0);
    expect(links()).toHaveLength(1);
    finish(links()[0]);
    await pending;
  }
  for (let i = 0; i < 33; i++) await warm(game(`bounded-${i}`));
  await prefetchGameEntry(game('bounded-1'));
  expect(links()).toHaveLength(0);
  await warm(game('bounded-0'));
  await warm(game('bounded-0', { templatePublicationId: 'published-v2' }));
});

it('waits for sustained focus before preconnecting to a third-party game without fetching its page', async () => {
  const origin = 'https://embed.example.org';
  const card = game('embed', {
    source: 'community',
    external: { url: `${origin}/play`, embeddable: true, author: '', model: '', postUrl: '' },
  });
  const target = render([card]);
  const hint = () => document.head.querySelector(`link[rel="preconnect"][href="${origin}"]`);
  act(() => target.focus());
  await tick(119);
  expect(hint()).toBeNull();
  await tick(1);
  expect(hint()).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
  expect(links()).toHaveLength(0);
  hint()?.remove();
});

it('does not sign private, multiplayer, unavailable or third-party play URLs', async () => {
  for (const card of [
    game('mine', { source: 'mine' }), game('room', { multiplayer: true }),
    game('broken', { status: 'failed' }), game('missing', { playUrl: '' }),
    game('external', { source: 'community', external: { url: 'https://example.org/play', embeddable: true, author: '', model: '', postUrl: '' } }),
  ]) await prefetchGameEntry(card);
  expect(fetcher).not.toHaveBeenCalled();
  expect(links()).toHaveLength(0);
});

it('skips bundled and third-party Studio entries with no reusable service path', async () => {
  for (const playUrl of ['bundled:offline', 'https://example.org/play/index.html']) {
    await prefetchGameEntry(game('local', { playUrl }), undefined, 'studio');
  }
  expect(fetcher).not.toHaveBeenCalled();
  expect(links()).toHaveLength(0);
});

it('discards a pending preview after cache invalidation and never guesses an entry on signing failure', async () => {
  setCachedCloudDisklessMode(true);
  const pending = prefetchGameEntry(game('old-account'));
  clearGamePreviewOriginCache();
  await pending;
  fetcher.mockRejectedValueOnce(new Error('offline'));
  await prefetchGameEntry(game('offline'));
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(links()).toHaveLength(0);
});
