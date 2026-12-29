import { useEffect, useEffectEvent, type RefObject } from 'react';
import type { GameCard } from '../../../shared/game-contract';
import { isCommunityGameId } from '../motion/game/bundledGameIds';
import { lookupGameForPlay } from './gamePlayDetails';
import { fetchExternalPlayableCatalog, getExternalPlayableGameById } from '../motion/game/externalPlayableGames';
import { getCachedCloudDisklessMode, getCloudAuthHint } from '../utils/cloudRuntime';

/** Upper bound for holding a cold-identity card read before falling back to the unknown owner. */
export const DEEP_LINK_OWNER_WAIT_MS = 4000;

export type RequestedGameHandled = { id: string; pin?: string } | null;

/**
 * Resolves the `?game=` deep link (optionally pinned to a template publication) once per request
 * and hands the result to `onResolve`.
 *
 * A signed-in cold tab has no private cache owner (`cloud:|…`) until the account summary returns,
 * and the owner change then closes any private preview. While the owner and auth state are both
 * unknown, the unpinned card read waits for the owner, which re-runs this effect. An owner reset
 * that clears `handled` also re-runs it, so a request is never left unopened.
 */
export function useRequestedGameDeepLink({ active, gameId, publicationId, owner, guest, handled, onClear, onResolve }: {
  active: boolean;
  gameId: string | null | undefined;
  publicationId: string | null | undefined;
  owner: string;
  guest: boolean;
  handled: RefObject<RequestedGameHandled>;
  onClear: () => void;
  onResolve: (game: GameCard | undefined, id: string, pin?: string) => void;
}): void {
  const clear = useEffectEvent(onClear);
  const resolve = useEffectEvent(onResolve);
  useEffect(() => {
    if (!active || !gameId) {
      if (!gameId) {
        handled.current = null;
        clear();
      }
      return;
    }
    const pin = publicationId ?? undefined;
    if (handled.current?.id === gameId && handled.current.pin === pin) return;
    let cancelled = false;
    const open = (game: GameCard | undefined) => {
      if (!cancelled) resolve(game, gameId, pin);
    };
    const local = !pin && (getExternalPlayableGameById(gameId));
    if (local) open(local);
    else if (!pin && isCommunityGameId(gameId)) {
      void import('../motion/game/gameCatalogRuntime').then(
        ({ communityGames }) => open(communityGames.find(item => item.id === gameId)),
        () => open(undefined),
      );
    } else if (!pin && gameId.startsWith('ext-')) {
      void fetchExternalPlayableCatalog().then(() => open(getExternalPlayableGameById(gameId)), () => open(undefined));
    } else {
      const resolveFallback = (): Promise<GameCard | undefined> =>
        !pin && !getCachedCloudDisklessMode()
          ? import('../motion/game/gameCatalogRuntime').then(runtime => runtime.loadBundledGames()).then(
              list => list.find(item => item.id === gameId),
              () => {
                // fail-open: offline bundled catalog chunk failure falls back to undefined.
                return undefined;
              },
            )
          : Promise.resolve(undefined);
      const lookup = () => void lookupGameForPlay(gameId, pin).then(
        found => {
          if (cancelled) return;
          if (found) open(found);
          else void resolveFallback().then(open);
        },
        () => {
          // fail-open: offline lookup error falls back to bundled catalog when not in cloud diskless mode.
          if (!cancelled) void resolveFallback().then(open);
        },
      );
      if (!pin && owner.startsWith('cloud:|') && !guest && getCloudAuthHint() === 'unknown') {
        const timer = window.setTimeout(lookup, DEEP_LINK_OWNER_WAIT_MS);
        return () => { cancelled = true; window.clearTimeout(timer); };
      }
      lookup();
    }
    return () => { cancelled = true; };
  }, [active, gameId, publicationId, owner, guest, handled]);
}
