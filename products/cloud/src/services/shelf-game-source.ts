/** Workspace game metadata is scoped to the creator. File contents come from Shelf or the owner's data disk. */
import { createHash } from 'node:crypto';
import { readGameAdsManifest } from '../../shared/game-sdk/schema.ts';
import type { GameBundleFiles } from './game-bundle-files.ts';
import { CloudError } from '../contracts/errors.ts';
import type { AuthContext } from '../contracts/auth.ts';
import type { GameReadersByOwner } from '../contracts/game-store.ts';
import { gameMimeForPath } from './game-play-service.ts';
import type {
  GamePlayContentSource,
  GameSourceReadOptions,
  GamePlayEntryResolution,
  GamePlayResolvedFile,
  GameProjectReadPort,
  GameProjectRecord,
} from './game-ports.ts';
import { verifyShelfRevision, type ShelfClient } from '../../gateway/cloud/shelf/client.ts';
import { isCloudDataOwner, type CloudDataOwner } from '../../shared/cloud-data-dir.ts';

/** The game metadata fields play needs; the rest of `game.json` is not read here. */
type StoredGameMeta = {
  id?: string;
  title?: string;
  description?: string;
  controls?: string;
  genre?: GameProjectRecord['genre'];
  style?: GameProjectRecord['style'];
  status?: GameProjectRecord['status'];
  updatedAt?: string;
  multiplayer?: boolean;
  playableAd?: boolean;
  source?: string;
  shelfProjectId?: string;
  ownerUserId?: string;
  visibility?: 'private' | 'team';
};

function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

type LocatedGame = { owner: CloudDataOwner; meta: StoredGameMeta };

const GAME_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/;

function revisionOf(meta: StoredGameMeta): string {
  return (meta.updatedAt ?? 'v1').replace(/[^a-zA-Z0-9_.:-]/g, '-');
}

export class ShelfGameSource implements GamePlayContentSource, GameProjectReadPort {
  readonly kind = 'project' as const;
  private readonly games: GameReadersByOwner;
  private readonly shelf: Pick<ShelfClient, 'read'> | null;
  private readonly files?: GameBundleFiles;
  private readonly getShelfBinding: (owner: CloudDataOwner, gameId: string) => Promise<string | undefined>;
  /** Who created a game, with the IDs as the signed-in user's session spells them. */
  private readonly owners = new Map<string, CloudDataOwner>();

  constructor(options: { games: GameReadersByOwner; shelf: Pick<ShelfClient, 'read'> | null; files?: GameBundleFiles; getShelfBinding: ShelfGameSource['getShelfBinding'] }) {
    this.games = options.games;
    this.shelf = options.shelf;
    this.getShelfBinding = options.getShelfBinding;
    this.files = options.files;
  }

  /** A workspace game readable by the caller, preserving its true creator metadata. */
  private async ownedBy(owner: { workspaceId: string; userId: string }, gameId: string): Promise<LocatedGame | null> {
    if (!GAME_ID.test(gameId) || !isCloudDataOwner(owner)) return null;
    const meta = await this.games.forOwner(owner).read(gameId) as StoredGameMeta | null;
    if (!meta || (!this.files && !meta.shelfProjectId) || (meta.source && meta.source !== 'mine')) return null;
    const trueOwnerUserId =
      typeof meta.ownerUserId === 'string' && meta.ownerUserId.trim() ? meta.ownerUserId.trim() : owner.userId;
    const trueOwner: CloudDataOwner = { workspaceId: owner.workspaceId, userId: trueOwnerUserId };
    if (meta.shelfProjectId && await this.getShelfBinding(trueOwner, gameId) !== meta.shelfProjectId) return null;
    this.owners.set(gameId, trueOwner);
    return { owner: trueOwner, meta };
  }

  private async locate(gameId: string, options?: GameSourceReadOptions): Promise<LocatedGame | null> {
    const owner = options?.previewOwner ?? options?.auth ?? options?.tokenOwner;
    if (owner) return this.ownedBy(owner, gameId);
    if (!GAME_ID.test(gameId)) return null;
    const known = this.owners.get(gameId);
    if (known) return this.ownedBy(known, gameId);
    for (const owner of await this.games.ownersOf(gameId)) {
      const found = await this.ownedBy(owner, gameId);
      if (found) return found;
    }
    return null;
  }

  private record(located: LocatedGame, gameId: string): GameProjectRecord {
    const { meta } = located;
    return {
      id: gameId,
      workspaceId: located.owner.workspaceId,
      ownerUserId: located.owner.userId,
      ...(meta.visibility === 'private' || meta.visibility === 'team' ? { visibility: meta.visibility } : {}),
      title: meta.title ?? '',
      description: meta.description ?? '',
      controls: meta.controls ?? '',
      genre: meta.genre ?? 'casual',
      style: meta.style ?? null,
      status: meta.status ?? 'draft',
      cover: null,
      playableAd: Boolean(meta.playableAd),
      ...(readGameAdsManifest(meta) ? { ads: readGameAdsManifest(meta)! } : {}),
      revision: revisionOf(meta),
      updatedAt: meta.updatedAt ?? '',
      shelfProjectId: this.shelf ? meta.shelfProjectId : undefined,
    };
  }

  async getProject(auth: AuthContext, gameId: string): Promise<GameProjectRecord | null> {
    const located = await this.ownedBy(auth, gameId);
    return located ? this.record(located, gameId) : null;
  }

  async searchProjects(): Promise<readonly GameProjectRecord[]> {
    // Searching games is outside this change (OPEND-6094); the play engine only needs single lookups.
    return [];
  }

  async resolveEntry(gameId: string, options?: GameSourceReadOptions): Promise<GamePlayEntryResolution | null> {
    const owner = options?.previewOwner ?? options?.auth ?? options?.tokenOwner;
    const located = await this.locate(gameId, options);
    if (!located) return null;
    return {
      id: gameId,
      kind: 'project',
      revision: options?.revision ?? (options?.pinLatest && owner && this.files?.shelf && located.meta.shelfProjectId
        ? (await this.files.shelf.getRevision({ projectId: located.meta.shelfProjectId })).revision
        : revisionOf(located.meta)),
      workspaceId: located.owner.workspaceId,
      ownerUserId: located.owner.userId,
      ...(located.meta.title ? { title: located.meta.title } : {}),
      multiplayer: Boolean(located.meta.multiplayer),
      playableAd: Boolean(located.meta.playableAd),
      ads: readGameAdsManifest(located.meta) ?? undefined,
    };
  }

  async readFile(gameId: string, relativePath: string, options?: GameSourceReadOptions): Promise<GamePlayResolvedFile | null> {
    const located = await this.locate(gameId, options);
    if (!located) return null;
    try {
      if (!this.shelf || !located.meta.shelfProjectId) {
        if (!this.files) return null;
        const revision = options?.revision;
        const data = await this.files.read(this.record(located, gameId), relativePath,
          options?.tokenOwner && revision === revisionOf(located.meta) ? undefined : revision);
        return { path: relativePath, data, mime: gameMimeForPath(relativePath),
          revision: revision ?? revisionOf(located.meta), etag: '"' + createHash('sha256').update(data).digest('hex') + '"' };
      }
      const result = await this.shelf.read({ projectId: located.meta.shelfProjectId, path: relativePath,
        ...(options?.revision ? { revision: options.revision } : {}) });
      if (result.status !== 'ok') return null;
      verifyShelfRevision(options?.revision, result.revision);
      return {
        path: relativePath,
        data: Buffer.from(result.body),
        mime: gameMimeForPath(relativePath) === 'application/octet-stream' && result.contentType
          ? result.contentType
          : gameMimeForPath(relativePath),
        etag: result.etag,
        revision: result.revision,
      };
    } catch (error) {
      if (error instanceof CloudError && error.status === 404) return null;
      const code = errorCode(error);
      if (code === 'not_found' || code === 'invalid_path') return null;
      if (code === 'invalid_request' || code === 'invalid_argument' || code === 'invalid_revision') {
        throw new CloudError('INVALID_ARGUMENT', 'Invalid game file revision or path.', {
          status: 400,
          applied: false,
          cause: error,
        });
      }
      throw error;
    }
  }
}
