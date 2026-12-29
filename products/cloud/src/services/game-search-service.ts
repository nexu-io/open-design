import { hasScope, type AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import { isCloudDataOwner, type CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import type { GameReadersByOwner } from '../contracts/game-store.ts';
import { communityGames } from '../../shared/community-games.ts';
import { taxonomySearchTerms, versionedPlayAssetUrl } from '../../shared/game-gallery.ts';
import { rankSearchResults, type SearchDocumentInput } from '../../shared/fuzzy-search.ts';
import { readGameAdsManifest } from '../../shared/game-sdk/schema.ts';
import {
  gameGenreLabels,
  gameGenres,
  gameStyles,
  isListedGameTemplate,
  type GameCard,
  type GameGenre,
  type GameStyle,
} from '../../shared/game-contract.ts';
import { normalizeGamePlayAssetPath } from './game-play-service.ts';
import {
  canReadGameDraft,
  type GameDraftVisibilityPolicy,
  type GameProjectReadPort,
  type GameProjectRecord,
  type GameTemplateCatalogPort,
  type GameTemplateSearchExternal,
  type GameTemplateSearchRecord,
} from './game-ports.ts';

export type GameSearchScope = 'all' | 'templates' | 'projects';

export interface GameSearchTemplateResult {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly genre: GameGenre;
  readonly style: GameStyle | null;
  readonly cover: string | null;
  readonly source: 'template' | 'community';
  readonly templatePublicationId?: string;
  readonly external?: GameTemplateSearchExternal;
  readonly genreId?: string;
  readonly tagIds?: readonly string[];
  readonly badges?: readonly string[];
  readonly tags?: readonly string[];
  readonly i18n?: Readonly<Record<string, { title?: string; description?: string }>>;
}

export interface GameSearchProjectResult {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly genre: GameGenre;
  readonly style: GameStyle | null;
  readonly status: GameProjectRecord['status'];
  readonly cover: string | null;
  readonly revision: string;
  readonly updatedAt: string;
}

export interface GameSearchResult {
  readonly query: string;
  readonly templates: readonly GameSearchTemplateResult[];
  readonly projects: readonly GameSearchProjectResult[];
}

const GAME_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/;
const MAX_SEARCH_LIMIT = 50;
const DEFAULT_SEARCH_LIMIT = 12;
const VALID_GENRES = new Set<string>(gameGenres);
const VALID_STYLES = new Set<string>(gameStyles);
const VALID_PROJECT_STATUSES = new Set<GameProjectRecord['status']>([
  'draft',
  'building',
  'ready',
  'published',
  'failed',
]);

function collectI18nStrings(
  i18n?: Readonly<Record<string, { title?: string; description?: string }>>,
): string[] {
  if (!i18n) return [];
  const values: string[] = [];
  for (const entry of Object.values(i18n)) {
    if (entry?.title) values.push(entry.title);
    if (entry?.description) values.push(entry.description);
  }
  return values;
}

function buildTemplateSearchDoc(item: GameTemplateSearchRecord): SearchDocumentInput {
  return {
    id: item.id,
    title: item.title,
    subtitle: gameGenreLabels[item.genre],
    description: item.description,
    author: item.external?.author ?? null,
    tags: [
      item.genre,
      gameGenreLabels[item.genre],
      ...(item.style ? [item.style] : []),
      ...(item.tags ?? []),
      ...taxonomySearchTerms(item),
      item.source,
      ...(item.external?.model ? [item.external.model] : []),
    ],
    aliases: collectI18nStrings(item.i18n),
  };
}

function buildProjectSearchDoc(item: GameProjectRecord): SearchDocumentInput {
  return {
    id: item.id,
    title: item.title,
    subtitle: gameGenreLabels[item.genre],
    description: item.description,
    tags: [item.genre, gameGenreLabels[item.genre], ...(item.style ? [item.style] : []), item.status],
  };
}

function isSafeHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function sanitizeSearchExternal(
  external: GameTemplateSearchExternal | undefined,
): GameTemplateSearchExternal | undefined {
  if (!external || !isSafeHttpUrl(external.url)) return undefined;
  return {
    url: external.url.trim(),
    author: external.author,
    postUrl: isSafeHttpUrl(external.postUrl) ? external.postUrl.trim() : '',
    model: external.model,
    embeddable: Boolean(external.embeddable),
  };
}

function cardToSearchRecord(game: GameCard): GameTemplateSearchRecord {
  const source: 'template' | 'community' = game.source === 'community' ? 'community' : 'template';
  const sanitizedExternal = sanitizeSearchExternal(game.external);
  const listed =
    game.status === 'published' &&
    (source === 'community'
      ? Boolean(sanitizedExternal?.embeddable)
      : isListedGameTemplate(game.id));

  const i18n = game.i18n
    ? Object.fromEntries(
        Object.entries(game.i18n).map(([locale, entry]) => [
          locale,
          {
            ...(typeof entry?.title === 'string' ? { title: entry.title } : {}),
            ...(typeof entry?.description === 'string' ? { description: entry.description } : {}),
          },
        ]),
      )
    : undefined;

  return {
    id: game.id,
    title: game.title,
    description: game.description,
    genre: game.genre,
    style: game.style ?? null,
    cover: game.cover ?? null,
    listed,
    source,
    ...(game.templatePublicationId ? { templatePublicationId: game.templatePublicationId } : {}),
    ...(sanitizedExternal ? { external: sanitizedExternal } : {}),
    genreId: game.genreId,
    tagIds: game.tagIds,
    badges: game.badges,
    ...(game.tags?.length ? { tags: game.tags } : {}),
    ...(i18n && Object.keys(i18n).length > 0 ? { i18n } : {}),
    ...(typeof game.plays === 'number' ? { plays: game.plays } : {}),
    ...(typeof game.likes === 'number' ? { likes: game.likes } : {}),
  };
}

export interface CatalogGameTemplateSearchPortOptions {
  /** Reads the live official template catalog (Prism publication or fallback templates dir). */
  readonly loadCatalog: () => Promise<{ readonly games: readonly GameCard[] }>;
  /** Include embeddable external community showcase games alongside official templates (default: true). */
  readonly includeCommunity?: boolean;
  /** Optional community cards override (defaults to `shared/community-games.ts` embeddable showcase). */
  readonly communityCards?: readonly GameCard[];
}

/**
 * Template and community-showcase search port backed by the same catalog source as cloud game
 * browsing (`BuiltinTemplateGameSource.catalog()` + `communityGames`), so Prism releases,
 * active-game withdrawals, and external community entries stay strictly aligned.
 */
export class CatalogGameTemplateSearchPort implements GameTemplateCatalogPort {
  private readonly loadCatalog: CatalogGameTemplateSearchPortOptions['loadCatalog'];
  private readonly includeCommunity: boolean;
  private readonly communityRecords: readonly GameTemplateSearchRecord[];

  constructor(options: CatalogGameTemplateSearchPortOptions) {
    this.loadCatalog = options.loadCatalog;
    this.includeCommunity = options.includeCommunity ?? true;
    const rawCommunity = options.communityCards ?? communityGames;
    this.communityRecords = rawCommunity.map(cardToSearchRecord).filter((item) => item.listed);
  }

  async listTemplates(): Promise<readonly GameTemplateSearchRecord[]> {
    const { games } = await this.loadCatalog();
    const records: GameTemplateSearchRecord[] = [];
    const seen = new Set<string>();

    for (const game of games) {
      if (game.source === 'mine') continue;
      const record = cardToSearchRecord(game);
      if (!record.listed || seen.has(record.id)) continue;
      seen.add(record.id);
      records.push(record);
    }

    if (this.includeCommunity) {
      for (const community of this.communityRecords) {
        if (seen.has(community.id)) continue;
        seen.add(community.id);
        records.push(community);
      }
    }

    return records;
  }

  async getTemplate(id: string): Promise<GameTemplateSearchRecord | null> {
    const list = await this.listTemplates();
    return list.find((item) => item.id === id) ?? null;
  }

  async searchTemplates(query: string, limit: number): Promise<readonly GameTemplateSearchRecord[]> {
    const all = await this.listTemplates();
    const trimmed = query.trim();
    if (!trimmed) {
      return all.slice(0, limit);
    }
    return rankSearchResults(all, trimmed, buildTemplateSearchDoc)
      .slice(0, limit)
      .map((hit) => hit.item);
  }
}

type StoredUserGameMeta = {
  id?: string;
  title?: string;
  description?: string;
  genre?: string;
  style?: string | null;
  status?: string;
  cover?: string | null;
  updatedAt?: string;
  source?: string;
  shelfProjectId?: string;
  ownerUserId?: string;
  visibility?: 'private' | 'team';
};

function normalizeStoredGenre(raw: unknown): GameGenre {
  return typeof raw === 'string' && VALID_GENRES.has(raw) ? (raw as GameGenre) : 'casual';
}

function normalizeStoredStyle(raw: unknown): GameStyle | null {
  return typeof raw === 'string' && VALID_STYLES.has(raw) ? (raw as GameStyle) : null;
}

function normalizeStoredStatus(raw: unknown): GameProjectRecord['status'] {
  return typeof raw === 'string' && VALID_PROJECT_STATUSES.has(raw as GameProjectRecord['status'])
    ? (raw as GameProjectRecord['status'])
    : 'draft';
}

function normalizeUserCover(gameId: string, cover: unknown, updatedAt: string): string | null {
  if (typeof cover !== 'string') return null;
  const trimmed = cover.trim();
  if (!trimmed || /^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('\\')) {
    return null;
  }
  try {
    const normalized = normalizeGamePlayAssetPath(trimmed);
    if (!normalized) return null;
    return versionedPlayAssetUrl(`/motion-api/games/${encodeURIComponent(gameId)}/play/${normalized}`, updatedAt || undefined);
  } catch {
    return null;
  }
}

function revisionFromUpdatedAt(updatedAt: string): string {
  return (updatedAt || 'v1').replace(/[^a-zA-Z0-9_.:-]/g, '-');
}

export interface CloudUserGameProjectReadPortOptions {
  /** Where people's games are kept: PostgreSQL with Shelf, otherwise the cloud data directory. */
  readonly games: GameReadersByOwner;
  /** Optional Shelf binding verifier matching `ShelfGameSource.ownedBy` integrity checks. */
  readonly getShelfBinding?: (owner: CloudDataOwner, gameId: string) => Promise<string | undefined>;
}

/**
 * Per-user cloud game project read/search port (OPEND-6094).
 * Reads only the authenticated person's own games and verifies Shelf bindings when present.
 */
export class CloudUserGameProjectReadPort implements GameProjectReadPort {
  private readonly games: GameReadersByOwner;
  private readonly getShelfBinding?: CloudUserGameProjectReadPortOptions['getShelfBinding'];

  constructor(options: CloudUserGameProjectReadPortOptions) {
    this.games = options.games;
    this.getShelfBinding = options.getShelfBinding;
  }

  private async readOwnedProject(owner: CloudDataOwner, gameId: string): Promise<GameProjectRecord | null> {
    if (!GAME_ID_RE.test(gameId)) return null;
    try {
      const parsed = await this.games.forOwner(owner).read(gameId) as StoredUserGameMeta | null;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      if (parsed.source && parsed.source !== 'mine') return null;

      const trueOwnerUserId =
        typeof parsed.ownerUserId === 'string' && parsed.ownerUserId.trim()
          ? parsed.ownerUserId.trim()
          : owner.userId;
      const trueOwner: CloudDataOwner = { workspaceId: owner.workspaceId, userId: trueOwnerUserId };

      let verifiedShelfProjectId: string | undefined;
      if (typeof parsed.shelfProjectId === 'string' && parsed.shelfProjectId) {
        if (this.getShelfBinding) {
          const bound = await this.getShelfBinding(trueOwner, gameId);
          if (bound !== parsed.shelfProjectId) return null;
          verifiedShelfProjectId = bound;
        } else {
          verifiedShelfProjectId = parsed.shelfProjectId;
        }
      }

      const updatedAt = typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '';
      const ads = readGameAdsManifest(parsed);
      return {
        id: gameId,
        workspaceId: owner.workspaceId,
        ownerUserId: trueOwnerUserId,
        ...(parsed.visibility === 'private' || parsed.visibility === 'team' ? { visibility: parsed.visibility } : {}),
        title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : gameId,
        description: typeof parsed.description === 'string' ? parsed.description : '',
        genre: normalizeStoredGenre(parsed.genre),
        style: normalizeStoredStyle(parsed.style),
        status: normalizeStoredStatus(parsed.status),
        cover: normalizeUserCover(gameId, parsed.cover, updatedAt),
        ...(ads ? { ads } : {}),
        revision: revisionFromUpdatedAt(updatedAt),
        updatedAt,
        ...(verifiedShelfProjectId ? { shelfProjectId: verifiedShelfProjectId } : {}),
      };
    } catch {
      return null;
    }
  }

  private async listOwnedProjects(auth: AuthContext): Promise<GameProjectRecord[]> {
    const owner = { workspaceId: auth.workspaceId, userId: auth.userId };
    if (!isCloudDataOwner(owner)) return [];
    const ids = await this.games.forOwner(owner).ids().catch(() => []);
    const records = await Promise.all(ids.map((gameId) => this.readOwnedProject(owner, gameId)));
    return records
      .filter((item): item is GameProjectRecord => item !== null)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  }

  async getProject(auth: AuthContext, gameId: string): Promise<GameProjectRecord | null> {
    const owner = { workspaceId: auth.workspaceId, userId: auth.userId };
    if (!isCloudDataOwner(owner)) return null;
    return this.readOwnedProject(owner, gameId);
  }

  async searchProjects(
    auth: AuthContext,
    query: string,
    limit: number,
  ): Promise<readonly GameProjectRecord[]> {
    const owned = await this.listOwnedProjects(auth);
    const trimmed = query.trim();
    if (!trimmed) {
      return owned.slice(0, limit);
    }
    return rankSearchResults(owned, trimmed, buildProjectSearchDoc)
      .slice(0, limit)
      .map((hit) => hit.item);
  }
}

export class EmptyGameProjectReadPort implements GameProjectReadPort {
  async getProject(): Promise<GameProjectRecord | null> {
    return null;
  }

  async searchProjects(): Promise<readonly GameProjectRecord[]> {
    return [];
  }
}

export class InMemoryGameProjectReadPort implements GameProjectReadPort {
  private readonly records: readonly GameProjectRecord[];
  private readonly policy: GameDraftVisibilityPolicy;

  constructor(
    records: readonly GameProjectRecord[],
    policy: GameDraftVisibilityPolicy = 'owner-only',
  ) {
    this.records = records;
    this.policy = policy;
  }

  async getProject(auth: AuthContext, gameId: string): Promise<GameProjectRecord | null> {
    const found = this.records.find((item) => item.id === gameId);
    if (!found || !canReadGameDraft(auth, found, this.policy)) return null;
    return found;
  }

  async searchProjects(
    auth: AuthContext,
    query: string,
    limit: number,
  ): Promise<readonly GameProjectRecord[]> {
    const visible = this.records
      .filter((item) => canReadGameDraft(auth, item, this.policy))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
    const trimmed = query.trim();
    if (!trimmed) return visible.slice(0, limit);
    return rankSearchResults(visible, trimmed, buildProjectSearchDoc)
      .slice(0, limit)
      .map((hit) => hit.item);
  }
}

export interface GameSearchServiceOptions {
  readonly templates: GameTemplateCatalogPort;
  readonly projects?: GameProjectReadPort;
  readonly draftPolicy?: GameDraftVisibilityPolicy;
}

export class GameSearchService {
  private readonly templates: GameTemplateCatalogPort;
  private readonly projects: GameProjectReadPort;
  private readonly draftPolicy: GameDraftVisibilityPolicy;

  constructor(options: GameSearchServiceOptions) {
    this.templates = options.templates;
    this.projects = options.projects ?? new EmptyGameProjectReadPort();
    // Cloud games are isolated per user even within shared workspaces (OPEND-6094).
    this.draftPolicy = options.draftPolicy ?? 'owner-only';
  }

  async search(input: {
    auth: AuthContext | null;
    query: string;
    scope?: string;
    limit?: number;
  }): Promise<GameSearchResult> {
    const query = input.query.trim().slice(0, 180);
    const scope = parseSearchScope(input.scope);
    const limit = clampSearchLimit(input.limit);

    const canReadProjects = Boolean(input.auth && hasScope(input.auth, 'projects:read'));
    if (scope === 'projects' && input.auth && !canReadProjects) {
      throw new CloudError('INSUFFICIENT_SCOPE', "Missing required scope 'projects:read'", {
        status: 403,
        applied: false,
        details: { requiredScope: 'projects:read' },
      });
    }

    const [rawTemplates, rawProjects] = await Promise.all([
      scope === 'projects'
        ? Promise.resolve<readonly GameTemplateSearchRecord[]>([])
        : this.templates.searchTemplates(query, limit),
      scope === 'templates' || !input.auth || !canReadProjects
        ? Promise.resolve<readonly GameProjectRecord[]>([])
        : this.projects.searchProjects(input.auth, query, limit),
    ]);

    const templates: GameSearchTemplateResult[] = [];
    for (const item of rawTemplates) {
      if (!item.listed) continue;
      const external = item.external ? sanitizeSearchExternal(item.external) : undefined;
      if (item.source === 'community' && !external?.embeddable) continue;
      templates.push({
        id: item.id,
        title: item.title,
        description: item.description,
        genre: item.genre,
        style: item.style,
        cover: item.cover,
        source: item.source,
        ...(item.templatePublicationId ? { templatePublicationId: item.templatePublicationId } : {}),
        ...(external ? { external } : {}),
        genreId: item.genreId,
        tagIds: item.tagIds,
        badges: item.badges,
        ...(item.tags?.length ? { tags: item.tags } : {}),
        ...(item.i18n ? { i18n: item.i18n } : {}),
      });
      if (templates.length >= limit) break;
    }

    // Defense-in-depth: re-verify tenant/owner visibility even if a custom port forgot to filter.
    const projects: GameSearchProjectResult[] = input.auth
      ? rawProjects
          .filter((item) => canReadGameDraft(input.auth, item, this.draftPolicy))
          .slice(0, limit)
          .map((item) => ({
            id: item.id,
            title: item.title,
            description: item.description,
            genre: item.genre,
            style: item.style,
            status: item.status,
            cover: item.cover,
            revision: item.revision,
            updatedAt: item.updatedAt,
          }))
      : [];

    return { query, templates, projects };
  }
}

export function parseSearchScope(raw: string | undefined): GameSearchScope {
  if (!raw || raw === 'all') return 'all';
  if (raw === 'templates' || raw === 'projects') return raw;
  throw new CloudError('INVALID_ARGUMENT', `Invalid game search scope '${raw}'`, {
    status: 400,
    applied: false,
  });
}

function clampSearchLimit(raw: number | undefined): number {
  if (raw === undefined || !Number.isFinite(raw)) return DEFAULT_SEARCH_LIMIT;
  const intVal = Math.trunc(raw);
  if (intVal < 1) return 1;
  return Math.min(intVal, MAX_SEARCH_LIMIT);
}
