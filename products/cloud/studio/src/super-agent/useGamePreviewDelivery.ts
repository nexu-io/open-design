import { useEffect, useState } from 'react';
import type { GameCard } from '../../../shared/game-contract';
import { gameApi } from '../motion/game/gameCatalog';

const POLL_INTERVAL_MS = 5000;

export function readyShelfRevision(game?: GameCard) {
  return game && (game.status === 'ready' || game.status === 'published') ? game.deliveredShelfRevision : undefined;
}

export function useGamePreviewDelivery(opened: GameCard | undefined, enabled: boolean) {
  const [delivery, setDelivery] = useState<{ opened: GameCard; game: GameCard }>();

  useEffect(() => {
    if (!opened || !enabled) return;
    let pending: AbortController | undefined;
    let timer: number | undefined;

    const stop = () => {
      window.clearTimeout(timer);
      pending?.abort();
      pending = undefined;
    };
    const check = async () => {
      if (document.hidden || pending) return;
      window.clearTimeout(timer);
      const request = new AbortController();
      pending = request;
      try {
        const game = await gameApi.cloudCard(opened.id, request.signal);
        if (request.signal.aborted || document.hidden || game.id !== opened.id || game.source !== 'mine') return;
        const revision = readyShelfRevision(game);
        if (revision) setDelivery(previous => {
          const current = previous?.opened === opened ? previous.game : opened;
          return readyShelfRevision(current) === revision ? previous : { opened, game };
        });
      } catch { /* Keep playing during a transient outage. */ }
      finally {
        if (!request.signal.aborted) {
          pending = undefined;
          timer = window.setTimeout(check, POLL_INTERVAL_MS);
        }
      }
    };
    const onVisibility = () => document.hidden ? stop() : void check();
    void check();
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [opened, enabled]);

  return delivery && delivery.opened === opened ? delivery.game : opened;
}
