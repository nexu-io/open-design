import type { GameCard } from '../../../shared/game-contract';

// Keep lookup provenance on the card across feed copies, outside its serialized payload.
const playDetails = Symbol('playDetails');

export function hasPlayDetails(card: GameCard) {
  return playDetails in card;
}

export async function lookupGameForPlay(id: string, pin?: string) {
  const { gameApi } = await import('../motion/game/gameCatalogRuntime');
  const card = await gameApi.lookup(id, pin, true);
  // Older cloud servers may return a summary for an unpinned play request.
  if (!card || card.id !== id || (pin ? card.templatePublicationId !== pin : card.playDetails !== true)) return card;
  return { ...card, [playDetails]: true };
}
