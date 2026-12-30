import type { Context } from 'hono';
import { communityGames } from '../../../shared/community-games.ts';
import { gameGalleryPage, slimGameCardsForLocale } from '../../../shared/game-gallery.ts';
import { GAME_TAG_EXTRA_LOCALES } from '../../../shared/game-tags.ts';
import type { BuiltinTemplateGameSource } from '../../services/game-play-service.ts';

const cardLocales = new Set(['en', 'zh-cn', ...GAME_TAG_EXTRA_LOCALES]);
// At most one retained projection per supported language, including its visibility key.
const maxEntryBytes = 512 * 1024;

/** Per-server public template projections. Workspace catalogs always bypass this handler. */
export class PublicGameCatalog {
  private readonly source: BuiltinTemplateGameSource;

  constructor(source: BuiltinTemplateGameSource) {
    this.source = source;
  }

  private readonly cardLists = new Map<string, { expires: number; visibility: string; body: string }>();

  /** Only reuse projections after this request has read the live publication and visible IDs. */
  async cardList(requested: string): Promise<string> {
    const normalized = requested.trim().toLowerCase();
    const locale = cardLocales.has(normalized) ? normalized : 'en';
    const { games, publicationId, templateSource, issues } = await this.source.catalog();
    const visibility = publicationId && !issues?.length
      ? JSON.stringify([publicationId, templateSource, games.map(game => game.id)])
      : undefined;
    const cached = this.cardLists.get(locale);
    if (cached && cached.visibility === visibility && cached.expires > Date.now()) return cached.body;

    const cards = slimGameCardsForLocale(games, locale).map(({ description: _description, controls: _controls, remix: _remix, i18n, ...card }) => ({
      ...card,
      i18n: i18n && Object.fromEntries(Object.entries(i18n).map(([key, value]) => [key, { title: value?.title }])),
    }));
    const body = JSON.stringify({ games: cards, templateSource, issues });
    this.cardLists.delete(locale);
    if (visibility && Buffer.byteLength(body) + Buffer.byteLength(visibility) <= maxEntryBytes) {
      this.cardLists.set(locale, { expires: Date.now() + 15_000, visibility, body });
    }
    return body;
  }

  /** Batch lookup of up to 24 public game cards by comma-separated IDs (avoids N+1 card fanout). */
  async cards(c: Context) {
    const params = new URL(c.req.url).searchParams;
    const rawIds = params.get('ids') ?? '';
    const ids = [...new Set(rawIds.split(',').map(id => id.trim()).filter(Boolean))].slice(0, 24);
    if (!ids.length) {
      c.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      return c.json({ games: [] });
    }
    const locale = params.get('locale')?.trim() || '';
    const { games } = await this.source.catalog();
    const byId = new Map(games.map(game => [game.id, game]));
    for (const game of communityGames) {
      if (!byId.has(game.id)) byId.set(game.id, game);
    }
    const picked = ids.flatMap(id => {
      const match = byId.get(id);
      return match ? [match] : [];
    });
    c.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    return c.json({ games: locale ? slimGameCardsForLocale(picked, locale) : picked });
  }

  async respond(c: Context) {
    c.header('Cache-Control', 'private, no-store');
    const params = new URL(c.req.url).searchParams;
    const locale = params.get('locale')?.trim() || '';
    if (locale && params.get('view') === 'cards' && !params.has('limit')) {
      return c.body(await this.cardList(locale), 200, { 'Content-Type': 'application/json' });
    }
    const { games, publicationId, templateSource, issues } = await this.source.catalog();
    if (!params.has('limit')) {
      return c.json({ games: locale ? slimGameCardsForLocale(games, locale) : games, templateSource, issues });
    }
    try {
      return c.json({ ...gameGalleryPage([...communityGames, ...games], params), publicationId, issues });
    } catch (error) {
      if (error instanceof RangeError) return c.json({ error: error.message }, 400);
      throw error;
    }
  }
}
