import {
  compareGameCatalogOrder,
  gameGenres,
  isListedGameTemplate,
  type GameCard,
  type GameGenre,
} from '../../../../shared/game-contract';

// Bundled templates keep Explore usable while the local service is starting or older than this Studio.
// Kept in its own module so routes that only need `gameApi` / `coverUrl` / `genreLabels` (such as
// AssetsPage, ModelHub, and ScenarioWorkspace) do not pull all ~375 bundled `game.json` manifests.
const bundledMeta = import.meta.glob('../../../../templates/games/*/game.json', { eager: true, import: 'default' }) as Record<
  string,
  Omit<GameCard, 'playUrl' | 'cover' | 'reaction' | 'favorite' | 'source' | 'remixOf'> & { cover: string }
>;
const bundledPages = import.meta.glob('../../../../templates/games/*/index.html', { query: '?raw', import: 'default' }) as Record<
  string,
  () => Promise<string>
>;
const optionArt = import.meta.glob('./art/genre-*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const genreCoverById = Object.fromEntries(
  gameGenres.map(genre => [genre, optionArt[`./art/genre-${genre}.webp`] ?? null]),
) as Record<GameGenre, string | null>;

const folder = (filePath: string) => filePath.split('/').slice(-2, -1)[0];

function buildBundledGames(): GameCard[] {
  return Object.entries(bundledMeta)
    .map(([filePath, meta]): GameCard => {
      const id = folder(filePath);
      return {
        ...meta,
        id,
        cover: genreCoverById[meta.genre] ?? null,
        playUrl: `bundled:${id}`,
        reaction: 0,
        favorite: false,
        source: 'template',
        remixOf: null,
      };
    })
    .filter(game => isListedGameTemplate(game.id))
    .sort(compareGameCatalogOrder);
}

// Template covers and assets stay in the template folder and are served by the local game service, so they
// are not bundled twice. Without the service (the only time this list is shown), a card uses its genre artwork.
export const bundledGames: GameCard[] = /* @__PURE__ */ buildBundledGames();

export async function loadBundledGameHtml(gameId: string): Promise<string | null> {
  const load = Object.entries(bundledPages).find(([filePath]) => folder(filePath) === gameId)?.[1];
  return load ? load() : null;
}
