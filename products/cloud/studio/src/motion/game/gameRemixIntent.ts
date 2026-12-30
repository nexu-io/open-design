import type { GameCard, GameCreated, GameRemixOptions } from '../../../../shared/game-contract';
import { getCachedCloudDisklessMode } from '../../utils/cloudRuntime';

/** Keep the selected publication and retry key together for the lifetime of one copy action. */
export function gameRemixIntent(game: Pick<GameCard, 'id' | 'templatePublicationId'> & { source?: GameCard['source'] }) {
  const { id } = game;
  let resolvedPublicationId = game.templatePublicationId;
  let requestId: string | undefined;
  let previousOptions: string | undefined;
  let result: Promise<GameCreated> | undefined;
  return {
    game,
    get requestId() { return requestId; },
    copy(options: GameRemixOptions = {}) {
      const signature = JSON.stringify(options);
      if (signature !== previousOptions) {
        previousOptions = signature;
        result = undefined;
        requestId = options.requestId ?? (resolvedPublicationId ? crypto.randomUUID() : undefined);
      }
      if (!result) {
        const callSignature = signature;
        const pending = (async () => {
          let publicationId = resolvedPublicationId;
          let callRequestId = requestId;
          const { gameApi } = await import('./gameCatalogRuntime');
          if (!publicationId && getCachedCloudDisklessMode() && game.source !== 'mine') {
            // Only a successful lookup can confirm that a bundled starter has no publication to pin.
            const card = await gameApi.cloudCard(id);
            if (typeof card?.templatePublicationId === 'string' && card.templatePublicationId) {
              publicationId = card.templatePublicationId;
              resolvedPublicationId = publicationId;
              if (!callRequestId) {
                callRequestId = options.requestId ?? crypto.randomUUID();
                if (previousOptions === callSignature) requestId = callRequestId;
              }
            }
          }
          return gameApi.remix(
            id,
            publicationId ? { ...options, templatePublicationId: publicationId, requestId: callRequestId } : options,
          );
        })();
        result = pending;
        void pending.catch(() => { if (result === pending) result = undefined; });
      }
      return result;
    },
  };
}
