import type { GameCard } from '../../../../shared/game-contract';
import { getPrivateCacheEpoch } from '../swrCache';
import { warmExternalGameOrigins } from './externalPlayableGames';
import { publicTrialFrameOptions, resolveTrialEntryForPrefetch, type TrialPlayer } from './gameCatalogRuntime';

const MAX_RECENT = 32;
const MAX_IN_FLIGHT = 2;
const recent = new Set<string>();
const inFlight = new Set<string>();

function canPrefetch() {
  if (typeof document === 'undefined' || document.hidden) return false;
  const { connection } = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  return !connection?.saveData && connection?.effectiveType !== '2g' && connection?.effectiveType !== 'slow-2g';
}

function prefetchDocument(url: string): Promise<boolean> {
  return new Promise(resolve => {
    const link = document.createElement('link');
    link.rel = 'prefetch';
    link.fetchPriority = 'low';
    link.href = url;
    const finish = (loaded: boolean) => {
      window.clearTimeout(timeout);
      link.remove();
      resolve(loaded);
    };
    // Browsers can silently ignore speculative hints.
    const timeout = window.setTimeout(() => finish(false), 30_000);
    link.onload = () => finish(true);
    link.onerror = () => finish(false);
    document.head.appendChild(link);
  });
}

/** Drop excess work instead of queueing requests for cards the user has already passed. */
export async function prefetchGameEntry(game: GameCard, preloadViewer?: () => void, player: TrialPlayer = 'feed') {
  if (!canPrefetch() || !game.id || !game.playUrl || game.source === 'mine' || game.multiplayer
    || (game.status !== 'ready' && game.status !== 'published')) return;
  if (!game.external?.embeddable && !publicTrialFrameOptions(game)) return;

  const key = JSON.stringify([getPrivateCacheEpoch(), game.external?.url ?? [player, game.id], game.templatePublicationId ?? game.updatedAt]);
  if (inFlight.size >= MAX_IN_FLIGHT || inFlight.has(key) || recent.has(key)) return;
  inFlight.add(key);
  try {
    preloadViewer?.();
    if (game.external) {
      // Contact third-party hosts only for the existing connection hint. Never request a play page on their behalf.
      warmExternalGameOrigins(game.external.url, { includeGameSubdomain: true });
    } else {
      const url = await resolveTrialEntryForPrefetch(game, player);
      if (!url || !canPrefetch() || !(await prefetchDocument(url))) return;
    }
    recent.add(key);
    if (recent.size > MAX_RECENT) recent.delete(recent.values().next().value!);
  } catch {
    // fail-open: a later click can still load the entry through the normal player path.
  } finally {
    inFlight.delete(key);
  }
}
