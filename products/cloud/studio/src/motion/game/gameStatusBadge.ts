import type { GameCard } from '../../../../shared/game-contract';

/** English i18n key of a status badge; pass it through t(). The badge tone is the game's own status. */
export type GameStatusBadge = 'Waiting for your Agent' | 'Agent is running' | 'Ready to publish' | 'Not finished';

type BadgeGame = Pick<GameCard, 'source' | 'status' | 'remixOf' | 'shareStats'>;
type RemixSource = Pick<GameCard, 'status'>;

const playableStatus = (status: GameCard['status']) => status === 'ready' || status === 'published';

/** The game a remix was copied from, when the loaded catalogue still has it. */
export function findRemixSource<T extends Pick<GameCard, 'id'>>(
  game: Pick<GameCard, 'remixOf'>,
  games: readonly T[],
): T | undefined {
  return game.remixOf ? games.find(candidate => candidate.id === game.remixOf) : undefined;
}

/**
 * True for a remix draft that already plays: remixing copies every file of the source game, so a draft
 * copied from a ready or published game is playable before any Agent turn touches it.
 */
export function isPlayableRemixDraft(game: BadgeGame, remixSource?: RemixSource | null): boolean {
  return game.source === 'mine' && game.status === 'draft' && Boolean(game.remixOf)
    && Boolean(remixSource) && playableStatus(remixSource!.status);
}

/**
 * The single status badge of a game card in "My games". Every surface that labels a workspace game
 * (showcase tile, Game Studio tile, sidebar row, detail header) resolves it here so the badge cannot
 * contradict the rest of the card:
 *
 * 1. Not a workspace game                    -> no badge
 * 2. `building`                              -> "Agent is running"
 * 3. `failed`                                -> "Not finished"
 * 4. Shared to the web (`shareStats.status === 'published'`) or `published` -> no badge; the card's
 *    live stats ("Live" / "N players · M plays") already say it is out there
 * 5. `ready`                                 -> "Ready to publish"
 * 6. `draft` remix of a ready/published game -> no badge; it is already playable
 * 7. any other `draft`                       -> "Waiting for your Agent"
 */
export function gameStatusBadge(game: BadgeGame, remixSource?: RemixSource | null): GameStatusBadge | null {
  if (game.source !== 'mine') return null;
  if (game.status === 'building') return 'Agent is running';
  if (game.status === 'failed') return 'Not finished';
  if (game.shareStats?.status === 'published' || game.status === 'published') return null;
  if (game.status === 'ready') return 'Ready to publish';
  if (isPlayableRemixDraft(game, remixSource)) return null;
  return 'Waiting for your Agent';
}
