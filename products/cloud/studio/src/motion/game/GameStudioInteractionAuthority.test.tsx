// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameCard } from '../../../../shared/game-contract';
import { I18nProvider } from '../../i18n/I18n';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { setPrivateSwrIdentity } from '../swrCache';
import { GameStudio } from './GameStudio';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TRAILER_GAME_ID = 'trailer-authority-fixture';
const OTHER_GAME_ID = 'plain-authority-fixture';
const HYDRATION_GAME_ID = 'hydration-race-fixture';
const UPDATED_AT = '2026-11-20T00:00:00.000Z';

/** A published community card whose interaction state the server hydrates on demand. */
function hydrationRaceGame(): GameCard {
  return { ...trailerGame(), id: HYDRATION_GAME_ID, title: 'Hydration Race Fixture', trailer: undefined };
}

/** A catalogue card with a trailer job still running, so the studio polls it in the background. */
function trailerGame(): GameCard {
  return {
    id: TRAILER_GAME_ID,
    title: 'Trailer Authority Fixture',
    description: 'A card whose trailer job is still recording.',
    genre: 'shooter',
    style: 'pixel',
    setting: 'space',
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'landscape',
    status: 'published',
    cover: null,
    // Resolving the playable page fails, so the project view mounts without an iframe.
    playUrl: 'bundled:trailer-authority-fixture',
    plays: 3,
    likes: 0,
    dislikes: 0,
    reaction: 1,
    favorite: true,
    source: 'community',
    remixOf: null,
    controls: '',
    trailer: { status: 'recording', progress: 0, updatedAt: UPDATED_AT },
    createdAt: UPDATED_AT,
    updatedAt: UPDATED_AT,
  };
}

function otherGame(): GameCard {
  return { ...trailerGame(), id: OTHER_GAME_ID, title: 'Plain Authority Fixture', trailer: undefined };
}

const viewerSummary = (overrides: Record<string, unknown> = {}) => ({
  id: TRAILER_GAME_ID,
  gameId: TRAILER_GAME_ID,
  source: 'community',
  reaction: 0,
  favorite: false,
  likes: 0,
  dislikes: 0,
  favorites: 0,
  plays: 3,
  ...overrides,
});

const interactionsRequests = (requests: readonly string[]) =>
  requests.filter((url) => url.includes('/games/interactions'));

const favoriteButton = () =>
  document.querySelector<HTMLButtonElement>(
    '[aria-label="Add to favorites"], [aria-label="Remove from favorites"]',
  );

const flush = async () => {
  for (let step = 0; step < 24; step += 1) await Promise.resolve();
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  setCachedCloudDisklessMode(true);
  setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'ws-a' });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  history.replaceState(history.state, '', '/');
  vi.useRealTimers();
  setCachedCloudDisklessMode(null);
  setPrivateSwrIdentity(null);
  vi.unstubAllGlobals();
});

describe('GameStudio cloud interaction authority', () => {
  it('keeps a trailer update out of the viewer overlay after an account switch', async () => {
    vi.useFakeTimers();
    const requests: string[] = [];
    // Account A liked and favorited the game; account B has no interaction state at all, and its
    // hydration attempt fails, so nothing about this game is settled for B.
    let accountSwitched = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requests.push(url);
        const json = (body: unknown, status = 200) =>
          new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          });
        if (url.includes('/games/interactions')) {
          if (!url.includes(encodeURIComponent(TRAILER_GAME_ID))) return json({ items: {} });
          return accountSwitched
            ? json({ error: 'unavailable' }, 500)
            : json({
                items: {
                  [TRAILER_GAME_ID]: viewerSummary({ reaction: 1, favorite: true, favorites: 1 }),
                },
              });
        }
        if (/\/games\/[^/]+\/play$/.test(url)) {
          // A play ping answers with the current account's viewer state.
          return url.includes(TRAILER_GAME_ID)
            ? json(viewerSummary({ reaction: 1, favorite: true, favorites: 1, plays: 4 }))
            : json({ ...viewerSummary({ plays: 4 }), id: OTHER_GAME_ID, gameId: OTHER_GAME_ID });
        }
        if (/\/games\/[^/]+\/trailer$/.test(url)) {
          return json({ status: 'recording', progress: 0.5, updatedAt: UPDATED_AT });
        }
        if (/\/games$/.test(url.split('?')[0])) return json({ games: [trailerGame(), otherGame()] });
        return json({});
      }),
    );

    const openGame = async (id: string) => {
      history.replaceState(history.state, '', `/?game=${encodeURIComponent(id)}`);
      await act(async () => {
        window.dispatchEvent(new PopStateEvent('popstate'));
        await flush();
      });
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={TRAILER_GAME_ID} />
        </I18nProvider>,
      );
      await flush();
    });
    // Account A sees its own like and favorite.
    expect(favoriteButton()?.getAttribute('aria-pressed')).toBe('true');

    // Re-open the game after hydration, so the trailer poll captures the hydrated card — the state a
    // long-running job really holds when the account changes underneath it.
    await openGame(OTHER_GAME_ID);
    await openGame(TRAILER_GAME_ID);
    expect(favoriteButton()?.getAttribute('aria-pressed')).toBe('true');

    // Account switches to B: the overlay is cleared and B's hydration fails.
    accountSwitched = true;
    await act(async () => {
      window.dispatchEvent(new Event('motion:account-changed'));
      await flush();
    });
    expect(favoriteButton()?.getAttribute('aria-pressed')).toBe('false');
    const afterSwitch = interactionsRequests(requests).length;

    // The trailer poll runs from a closure captured before the switch.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(favoriteButton()?.getAttribute('aria-pressed')).toBe('false');
    // A trailer job is not an interaction answer, so it must not settle the game as hydrated either.
    expect(interactionsRequests(requests).length).toBe(afterSwitch);

    // The next catalogue refresh still sees the game as unhydrated and retries it.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(interactionsRequests(requests).length).toBe(afterSwitch + 1);
    expect(interactionsRequests(requests).at(-1)).toContain(encodeURIComponent(TRAILER_GAME_ID));
    expect(favoriteButton()?.getAttribute('aria-pressed')).toBe('false');
  });

  it('never lets an in-flight hydration snapshot overwrite a newer interaction write', async () => {
    const requests: string[] = [];
    // Hydration answers are held open, so the reaction and favorite writes can settle first.
    const pendingHydration: Array<() => void> = [];
    const authoritative = (overrides: Record<string, unknown> = {}) => ({
      id: HYDRATION_GAME_ID,
      gameId: HYDRATION_GAME_ID,
      source: 'community',
      reaction: 0,
      favorite: false,
      likes: 0,
      dislikes: 0,
      favorites: 0,
      plays: 3,
      ...overrides,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requests.push(url);
        const json = (body: unknown, status = 200) =>
          new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          });
        if (url.includes('/games/interactions')) {
          // The snapshot the server computed before the user's writes reached it.
          return new Promise<Response>(resolve => {
            pendingHydration.push(() => resolve(json({ items: { [HYDRATION_GAME_ID]: authoritative() } })));
          });
        }
        if (/\/games\/[^/]+\/(reaction|favorite)$/.test(url)) {
          return json(authoritative({ reaction: 1, favorite: true, likes: 1, favorites: 1, plays: 4 }));
        }
        if (/\/games\/[^/]+\/play$/.test(url)) {
          return json(authoritative({ plays: 4 }));
        }
        if (/\/games$/.test(url.split('?')[0])) return json({ games: [hydrationRaceGame()] });
        return json({});
      }),
    );

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={HYDRATION_GAME_ID} />
        </I18nProvider>,
      );
      await flush();
    });
    // Nothing is hydrated yet, so the viewer fields stay neutral.
    expect(favoriteButton()?.getAttribute('aria-pressed')).toBe('false');
    expect(interactionsRequests(requests).length).toBeGreaterThan(0);
    expect(pendingHydration.length).toBeGreaterThan(0);

    const click = async (label: string) => {
      const button = document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
      expect(button).not.toBeNull();
      await act(async () => {
        button!.click();
        await flush();
      });
    };
    await click('Add to favorites');
    await click('Like');
    // The writes are authoritative for this account.
    expect(favoriteButton()?.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector<HTMLButtonElement>('[aria-label="Like"]')?.getAttribute('aria-pressed')).toBe('true');

    // The hydration snapshot that started before those writes now arrives with the old state.
    await act(async () => {
      for (const resolve of pendingHydration.splice(0)) resolve();
      await flush();
    });
    expect(favoriteButton()?.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector<HTMLButtonElement>('[aria-label="Like"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps concurrent reaction and favorite writes independent without dropping or reverting either field', async () => {
    let resolveLike: (() => void) | null = null;
    const summary = (overrides: Record<string, unknown> = {}) => ({
      id: HYDRATION_GAME_ID,
      gameId: HYDRATION_GAME_ID,
      source: 'community',
      reaction: 0,
      favorite: false,
      likes: 0,
      dislikes: 0,
      favorites: 0,
      plays: 3,
      ...overrides,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const json = (body: unknown, status = 200) =>
          new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          });
        if (url.includes('/games/interactions')) {
          return json({ items: { [HYDRATION_GAME_ID]: summary() } });
        }
        if (/\/games\/[^/]+\/reaction$/.test(url)) {
          // Held open until after the favorite write has already returned; carries stale favorite: false.
          return new Promise<Response>(resolve => {
            resolveLike = () => resolve(json(summary({ reaction: 1, likes: 1, favorite: false })));
          });
        }
        if (/\/games\/[^/]+\/favorite$/.test(url)) {
          // Resolves first while the reaction request is still in flight; carries stale reaction: 0.
          return json(summary({ reaction: 0, likes: 0, favorite: true, favorites: 1 }));
        }
        if (/\/games\/[^/]+\/play$/.test(url)) {
          return json(summary({ plays: 4 }));
        }
        if (/\/games$/.test(url.split('?')[0])) return json({ games: [hydrationRaceGame()] });
        return json({});
      }),
    );

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={HYDRATION_GAME_ID} />
        </I18nProvider>,
      );
      await flush();
    });

    const likeBtn = () => document.querySelector<HTMLButtonElement>('[aria-label="Like"]');
    expect(likeBtn()?.getAttribute('aria-pressed')).toBe('false');
    expect(favoriteButton()?.getAttribute('aria-pressed')).toBe('false');

    // Click Like (stays in flight), then immediately click Favorite (settles first).
    await act(async () => {
      likeBtn()!.click();
      await flush();
    });
    expect(resolveLike).not.toBeNull();

    await act(async () => {
      favoriteButton()!.click();
      await flush();
    });
    expect(favoriteButton()?.getAttribute('aria-pressed')).toBe('true');

    // Now the earlier Like response settles with stale favorite: false — both Like and Favorite must stay true.
    await act(async () => {
      resolveLike?.();
      await flush();
    });
    expect(likeBtn()?.getAttribute('aria-pressed')).toBe('true');
    expect(favoriteButton()?.getAttribute('aria-pressed')).toBe('true');
  });

  it('syncs the embedded GameFeedStage rail button and count when liking from the detail footer in cloud mode', async () => {
    const FEED_SYNC_GAME_ID = 'feed-sync-fixture';
    const playableCard: GameCard = {
      ...hydrationRaceGame(),
      id: FEED_SYNC_GAME_ID,
      title: 'Feed Sync Fixture',
      source: 'template',
      playUrl: `/api/games/${FEED_SYNC_GAME_ID}/play/index.html`,
      likes: 10,
      reaction: 0,
      favorite: false,
    };
    let currentReaction: -1 | 0 | 1 = 0;
    let currentLikes = 10;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const json = (body: unknown, status = 200) =>
          new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          });
        const snap = () => ({
          id: FEED_SYNC_GAME_ID,
          gameId: FEED_SYNC_GAME_ID,
          source: 'template',
          reaction: currentReaction,
          favorite: false,
          likes: currentLikes,
          dislikes: 0,
          favorites: 0,
          plays: 3,
        });
        if (url.includes('/games/interactions')) {
          return json({ items: { [FEED_SYNC_GAME_ID]: snap() } });
        }
        if (/\/games\/[^/]+\/reaction$/.test(url)) {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as { value?: -1 | 0 | 1 };
          const next = parsed.value ?? 0;
          currentLikes += (next === 1 ? 1 : 0) - (currentReaction === 1 ? 1 : 0);
          currentReaction = next;
          return json(snap());
        }
        if (/\/games\/[^/]+\/play$/.test(url)) return json(snap());
        if (/\/games\/[^/]+\/preview-origin/.test(url)) return json({ origin: null });
        if (/\/games$/.test(url.split('?')[0])) return json({ games: [playableCard] });
        return json({});
      }),
    );

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={FEED_SYNC_GAME_ID} />
        </I18nProvider>,
      );
      await flush();
    });

    const footerLike = () =>
      document.querySelector<HTMLButtonElement>('.om-game-actions [aria-label="Like"]');
    const railLike = () =>
      document.querySelector<HTMLButtonElement>('.om-gf-rail button[data-variant="like"]');
    const railCount = () =>
      Number(document.querySelector('[data-action="like"] .om-gf-rail-label')?.textContent?.trim());

    expect(footerLike()).not.toBeNull();
    expect(railLike()).not.toBeNull();
    const initialCount = railCount();
    expect(railLike()?.getAttribute('aria-pressed')).toBe('false');

    // Click Like in the detail footer: the rail button must light up and display initialCount + 1.
    await act(async () => {
      footerLike()!.click();
      await flush();
    });
    expect(footerLike()?.getAttribute('aria-pressed')).toBe('true');
    expect(railLike()?.getAttribute('aria-pressed')).toBe('true');
    expect(railCount()).toBe(initialCount + 1);

    // Clicking Like again in the detail footer clears both surfaces back to the baseline count.
    await act(async () => {
      footerLike()!.click();
      await flush();
    });
    expect(footerLike()?.getAttribute('aria-pressed')).toBe('false');
    expect(railLike()?.getAttribute('aria-pressed')).toBe('false');
    expect(railCount()).toBe(initialCount);
  });

  it('orders cross-surface reaction responses across the detail footer and embedded feed rail', async () => {
    const CROSS_SURFACE_GAME_ID = 'cross-surface-order-fixture';
    const playableCard: GameCard = {
      ...hydrationRaceGame(),
      id: CROSS_SURFACE_GAME_ID,
      title: 'Cross Surface Order Fixture',
      source: 'template',
      playUrl: `/api/games/${CROSS_SURFACE_GAME_ID}/play/index.html`,
      likes: 10,
      dislikes: 0,
      reaction: 0,
      favorite: false,
    };
    const pendingByValue: Record<string, Array<() => void>> = { '1': [], '-1': [] };
    let holdLike = true;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const json = (body: unknown, status = 200) =>
          new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          });
        const snap = (overrides: Record<string, unknown> = {}) => ({
          id: CROSS_SURFACE_GAME_ID,
          gameId: CROSS_SURFACE_GAME_ID,
          source: 'template',
          reaction: 0,
          favorite: false,
          likes: 10,
          dislikes: 0,
          favorites: 0,
          plays: 3,
          ...overrides,
        });
        if (url.includes('/games/interactions')) {
          return json({ items: { [CROSS_SURFACE_GAME_ID]: snap() } });
        }
        if (/\/games\/[^/]+\/reaction$/.test(url)) {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as { value?: -1 | 0 | 1 };
          const value = parsed.value ?? 0;
          if (value === 1 && holdLike) {
            return new Promise<Response>(resolve => {
              pendingByValue['1']!.push(() => resolve(json(snap({ reaction: 1, likes: 11, dislikes: 0 }))));
            });
          }
          if (value === -1) {
            return json(snap({ reaction: -1, likes: 10, dislikes: 1 }));
          }
          return json(snap({ reaction: value }));
        }
        if (/\/games\/[^/]+\/play$/.test(url)) return json(snap());
        if (/\/games\/[^/]+\/preview-origin/.test(url)) return json({ origin: null });
        if (/\/games$/.test(url.split('?')[0])) return json({ games: [playableCard] });
        return json({});
      }),
    );

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={CROSS_SURFACE_GAME_ID} />
        </I18nProvider>,
      );
      await flush();
    });

    const footerLike = () =>
      document.querySelector<HTMLButtonElement>('.om-game-actions [aria-label="Like"]');
    const footerDislike = () =>
      document.querySelector<HTMLButtonElement>('.om-game-actions [aria-label="Dislike"]');
    const railLike = () =>
      document.querySelector<HTMLButtonElement>('.om-gf-rail button[data-variant="like"]');
    const clickFeedDislike = async () => {
      const moreBtn = document.querySelector<HTMLButtonElement>('.om-gf-rail [data-action="more"] button');
      expect(moreBtn).not.toBeNull();
      await act(async () => {
        moreBtn!.click();
        await flush();
      });
      const dislikeItem = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(el =>
        /Dislike/i.test(el.textContent ?? ''),
      );
      expect(dislikeItem).not.toBeNull();
      await act(async () => {
        dislikeItem!.click();
        await flush();
      });
    };

    // Direction 1: footer Like is slow while a later feed Dislike settles first.
    await act(async () => {
      footerLike()!.click();
      await flush();
    });
    expect(pendingByValue['1']).toHaveLength(1);

    await clickFeedDislike();
    expect(footerDislike()?.getAttribute('aria-pressed')).toBe('true');
    expect(footerLike()?.getAttribute('aria-pressed')).toBe('false');

    // Now the older footer Like arrives late — it must be dropped so Dislike stays settled.
    await act(async () => {
      pendingByValue['1']!.shift()?.();
      await flush();
    });
    expect(footerDislike()?.getAttribute('aria-pressed')).toBe('true');
    expect(footerLike()?.getAttribute('aria-pressed')).toBe('false');
    expect(railLike()?.getAttribute('aria-pressed')).toBe('false');

    // Reset back to neutral before testing the reverse direction.
    await act(async () => {
      footerDislike()!.click();
      await flush();
    });
    expect(footerDislike()?.getAttribute('aria-pressed')).toBe('false');

    // Direction 2: rail Like is slow while a later footer Dislike settles first.
    holdLike = true;
    await act(async () => {
      railLike()!.click();
      await flush();
    });
    expect(pendingByValue['1']).toHaveLength(1);

    await act(async () => {
      footerDislike()!.click();
      await flush();
    });
    expect(footerDislike()?.getAttribute('aria-pressed')).toBe('true');

    // Now the older rail Like arrives late — it must not flip the rail or studio back to Like.
    await act(async () => {
      pendingByValue['1']!.shift()?.();
      await flush();
    });
    expect(footerDislike()?.getAttribute('aria-pressed')).toBe('true');
    expect(footerLike()?.getAttribute('aria-pressed')).toBe('false');
    expect(railLike()?.getAttribute('aria-pressed')).toBe('false');
  });

  it('recovers a committed superseded reaction when the newer cross-surface request fails', async () => {
    const RECOVERY_GAME_ID = 'cross-surface-recovery-fixture';
    const playableCard: GameCard = {
      ...hydrationRaceGame(),
      id: RECOVERY_GAME_ID,
      title: 'Cross Surface Recovery Fixture',
      source: 'template',
      playUrl: `/api/games/${RECOVERY_GAME_ID}/play/index.html`,
      likes: 10,
      dislikes: 0,
      reaction: 0,
      favorite: false,
    };
    let serverReaction: -1 | 0 | 1 = 0;
    let serverLikes = 10;
    const pendingLikes: Array<() => void> = [];
    const pendingDislikes: Array<() => void> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const json = (body: unknown, status = 200) =>
          new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          });
        const snap = () => ({
          id: RECOVERY_GAME_ID,
          gameId: RECOVERY_GAME_ID,
          source: 'template',
          reaction: serverReaction,
          favorite: false,
          likes: serverLikes,
          dislikes: 0,
          favorites: 0,
          plays: 3,
        });
        if (url.includes('/games/interactions')) {
          return json({ items: { [RECOVERY_GAME_ID]: snap() } });
        }
        if (/\/games\/[^/]+\/reaction$/.test(url)) {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as { value?: -1 | 0 | 1 };
          if (parsed.value === 1) {
            return new Promise<Response>(resolve => {
              pendingLikes.push(() => {
                serverReaction = 1;
                serverLikes = 11;
                resolve(json(snap()));
              });
            });
          }
          if (parsed.value === -1) {
            return new Promise<Response>(resolve => {
              pendingDislikes.push(() => resolve(json({ code: 'INTERNAL_ERROR', error: 'fail' }, 500)));
            });
          }
          serverReaction = 0;
          serverLikes = 10;
          return json(snap());
        }
        if (/\/games\/[^/]+\/play$/.test(url)) return json(snap());
        if (/\/games\/[^/]+\/preview-origin/.test(url)) return json({ origin: null });
        if (/\/games$/.test(url.split('?')[0])) return json({ games: [playableCard] });
        return json({});
      }),
    );

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={RECOVERY_GAME_ID} />
        </I18nProvider>,
      );
      await flush();
    });

    const footerLike = () =>
      document.querySelector<HTMLButtonElement>('.om-game-actions [aria-label="Like"]');
    const railLike = () =>
      document.querySelector<HTMLButtonElement>('.om-gf-rail button[data-variant="like"]');
    const clickFeedDislike = async () => {
      const moreBtn = document.querySelector<HTMLButtonElement>('.om-gf-rail [data-action="more"] button');
      expect(moreBtn).not.toBeNull();
      await act(async () => {
        moreBtn!.click();
        await flush();
      });
      const dislikeItem = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(el =>
        /Dislike/i.test(el.textContent ?? ''),
      );
      expect(dislikeItem).not.toBeNull();
      await act(async () => {
        dislikeItem!.click();
        await flush();
      });
    };

    // Case A: footer Like (token 1) commits while rail Dislike (token 2) is in flight, then Dislike fails.
    await act(async () => {
      footerLike()!.click();
      await flush();
    });
    await clickFeedDislike();
    expect(pendingLikes).toHaveLength(1);
    expect(pendingDislikes).toHaveLength(1);

    // Token 1 commits first and is dropped as superseded by token 2.
    await act(async () => {
      pendingLikes.shift()?.();
      await flush();
    });
    expect(footerLike()?.getAttribute('aria-pressed')).toBe('false');

    // Token 2 then fails: recovery must re-read PostgreSQL and restore the committed Like on both surfaces.
    await act(async () => {
      pendingDislikes.shift()?.();
      await flush();
    });
    expect(footerLike()?.getAttribute('aria-pressed')).toBe('true');
    expect(railLike()?.getAttribute('aria-pressed')).toBe('true');

    // Reset back to neutral to test Case B (Dislike fails BEFORE the superseded Like commits).
    await act(async () => {
      footerLike()!.click();
      await flush();
    });
    expect(footerLike()?.getAttribute('aria-pressed')).toBe('false');

    await act(async () => {
      footerLike()!.click();
      await flush();
    });
    await clickFeedDislike();
    expect(pendingLikes).toHaveLength(1);
    expect(pendingDislikes).toHaveLength(1);

    // Token 2 fails first while token 1 has not committed yet.
    await act(async () => {
      pendingDislikes.shift()?.();
      await flush();
    });
    expect(footerLike()?.getAttribute('aria-pressed')).toBe('false');

    // Token 1 commits afterwards: onSupersededResult detects the failed superseding token and recovers Like.
    await act(async () => {
      pendingLikes.shift()?.();
      await flush();
    });
    expect(footerLike()?.getAttribute('aria-pressed')).toBe('true');
    expect(railLike()?.getAttribute('aria-pressed')).toBe('true');
  });
});
