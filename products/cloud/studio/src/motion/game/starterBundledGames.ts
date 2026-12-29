import type { GameCard } from '../../../../shared/game-contract';
import apexDriftMeta from '../../../../templates/games/apex-drift-3d/game.json';
import archeroBowMeta from '../../../../templates/games/archero-bow-legend/game.json';
import classicHitBrickMeta from '../../../../templates/games/classic-hit-brick/game.json';
import goldMinerMeta from '../../../../templates/games/gold-miner/game.json';
import kittyFishingBayMeta from '../../../../templates/games/kitty-fishing-bay/game.json';
import ninjaParkourMeta from '../../../../templates/games/ninja-parkour-run/game.json';
import rogueHordeVanguardMeta from '../../../../templates/games/rogue-horde-vanguard/game.json';
import watermelonMergeMeta from '../../../../templates/games/watermelon-merge-3d/game.json';
import { genreCovers } from './gameCatalogRuntime';

type BundledMeta = Omit<GameCard, 'playUrl' | 'cover' | 'reaction' | 'favorite' | 'source' | 'remixOf'> & { cover: string };

const toStarterCard = (id: string, meta: BundledMeta): GameCard => ({
  ...meta,
  id,
  cover: genreCovers[meta.genre] ?? null,
  playUrl: `bundled:${id}`,
  reaction: 0,
  favorite: false,
  source: 'template',
  remixOf: null,
});

const starterGamesById = new Map<string, GameCard>([
  ['apex-drift-3d', toStarterCard('apex-drift-3d', apexDriftMeta as BundledMeta)],
  ['archero-bow-legend', toStarterCard('archero-bow-legend', archeroBowMeta as BundledMeta)],
  ['watermelon-merge-3d', toStarterCard('watermelon-merge-3d', watermelonMergeMeta as BundledMeta)],
  ['ninja-parkour-run', toStarterCard('ninja-parkour-run', ninjaParkourMeta as BundledMeta)],
]);

const goldMinerCard = toStarterCard('gold-miner', goldMinerMeta as BundledMeta);

const allBundledStarterGamesById = new Map<string, GameCard>([
  ...starterGamesById,
  ['gold-miner', goldMinerCard],
  ['rogue-horde-vanguard', toStarterCard('rogue-horde-vanguard', rogueHordeVanguardMeta as BundledMeta)],
  ['classic-hit-brick', toStarterCard('classic-hit-brick', classicHitBrickMeta as BundledMeta)],
  ['kitty-fishing-bay', toStarterCard('kitty-fishing-bay', kittyFishingBayMeta as BundledMeta)],
]);

export const starterBundledGames: readonly GameCard[] = [...starterGamesById.values()];

export const initialLocalFeedTemplates: readonly GameCard[] = [
  ...starterBundledGames,
  goldMinerCard,
];

export function findStarterBundledGame(id: string): GameCard | undefined {
  const game = allBundledStarterGamesById.get(id);
  return game && !game.multiplayer ? game : undefined;
}
