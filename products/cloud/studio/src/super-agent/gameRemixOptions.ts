import type { GameCard } from '../../../shared/game-contract';

export function gameOptionsDifferFrom(
  options: { gameGenre?: GameCard['genre'] | null; gameStyle?: GameCard['style'] | null; gameSetting?: GameCard['setting'] | null; gameOrientation?: GameCard['orientation'] | null },
  game: GameCard,
): boolean {
  return Boolean(
    (options.gameGenre && options.gameGenre !== game.genre)
    || (options.gameStyle && options.gameStyle !== game.style)
    || (options.gameSetting && options.gameSetting !== game.setting)
    || (options.gameOrientation && options.gameOrientation !== (game.orientation ?? 'landscape')),
  );
}
