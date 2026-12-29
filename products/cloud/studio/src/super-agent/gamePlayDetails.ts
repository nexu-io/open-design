import type { GameCard } from '../../../shared/game-contract';
import { gameApi } from '../motion/game/gameCatalogRuntime';

// Keep lookup provenance on the card across feed copies, outside its serialized payload.
const playDetails = Symbol('playDetails');

export function hasPlayDetails(card: GameCard) {
  return playDetails in card;
}

export async function lookupGameForPlay(id: string, pin?: string) {
  const card = await gameApi.lookup(id, pin, true);
  // Older cloud servers may return a summary for an unpinned play request.
  if (!card || card.id !== id || (pin ? card.templatePublicationId !== pin : card.playDetails !== true)) return card;
  return { ...card, [playDetails]: true };
}
