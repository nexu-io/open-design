import type { GameAdsManifest } from '../../packages/opengame-sdk/src/modules/ads/types.ts';
import { hasScope, type AuthContext } from '../contracts/auth.ts';
import type { CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import type { GameGenre, GameStyle } from '../../shared/game-contract.ts';
import type {
  HostedTemplateLoadPhase,
  HostedTemplateLoadStatus,
} from '../../shared/hosted-game-templates.ts';

/**
 * Draft visibility policy for private game projects.
 * - `owner-only`: only the owning user may read or preview the draft.
 * - `resource-visibility`: owner may always read; in a `team` workspace, members may also read
 *   `visibility === 'team'` drafts, while `private` drafts and personal workspaces remain owner-only.
 * - `workspace-member`: any authenticated member of the owning workspace may read or preview the draft.
 */
export type GameDraftVisibilityPolicy = 'owner-only' | 'resource-visibility' | 'workspace-member';

export type GamePlayKind = 'template' | 'project' | 'share';

/**
 * Load progress reported by a content source. Re-exported from the hosted template loader so the
 * Studio and cloud game routes share one phase/status contract instead of parallel declarations.
 */
export type GameLoadPhase = HostedTemplateLoadPhase;
export type GameLoadStatusSnapshot = HostedTemplateLoadStatus;

export interface GamePlayEntryResolution {
  readonly id: string;
  readonly kind: GamePlayKind;
  readonly revision: string;
  readonly templatePublicationId?: string;
  readonly workspaceId?: string;
  readonly ownerUserId?: string;
  readonly title?: string;
  readonly multiplayer?: boolean;
  readonly playableAd?: boolean;
  readonly ads?: GameAdsManifest;
  readonly externalUrl?: string;
  readonly embeddable?: boolean;
  readonly shareStatus?: 'active' | 'revoked' | 'expired';
}

export interface GamePlayResolvedFile {
  readonly path: string;
  readonly data: Buffer;
  readonly mime: string;
  readonly etag?: string;
  readonly revision: string;
}

/**
 * Content source port consumed by `GamePlayService`.
 * Self-contained built-in/hosted templates provide a real implementation today;
 * Shelf-backed user drafts (NC-1) and S3 public share snapshots (NC-3) plug in
 * behind this same interface without modifying play routes or preview token verification.
 */
export interface GameSourceReadOptions {
  revision?: string;
  auth?: AuthContext | null;
  tokenOwner?: CloudDataOwner;
  previewOwner?: CloudDataOwner;
  templatePublicationId?: string;
  pinLatest?: boolean;
}

export interface GamePlayContentSource {
  readonly kind: GamePlayKind;
  resolveEntry(
    gameId: string,
    options?: GameSourceReadOptions,
  ): Promise<GamePlayEntryResolution | null>;
  readFile(
    gameId: string,
    relativePath: string,
    options?: GameSourceReadOptions,
  ): Promise<GamePlayResolvedFile | null>;
  loadStatus?(gameId: string): Promise<GameLoadStatusSnapshot | null>;
  resetLoad?(gameId: string): Promise<boolean>;
  prewarm?(gameId: string): void;
}

/**
 * Read-only Shelf file access port for hosted game preview.
 * Uses Service Token authorization (`getAuthorization: () => \`Bearer ${SHELF_SERVICE_TOKEN}\``)
 * while OpenGame Server remains the authority for user and workspace access checks.
 */
export interface ShelfGameFileStat {
  readonly path: string;
  readonly size: number;
  readonly etag?: string;
  readonly contentType?: string;
}

export interface ShelfGameLockState {
  readonly locked: boolean;
  readonly holder?: string;
  readonly acquiredAt?: string;
  readonly expiresAt?: string;
}

export interface ShelfGameFilePort {
  health(): Promise<{ ok: boolean }>;
  getRevision(projectId: string): Promise<{ revision: string; updatedAt?: string }>;
  getLockState(projectId: string): Promise<ShelfGameLockState>;
  read(projectId: string, filePath: string, options?: { revision?: string }): Promise<Buffer>;
  stat(projectId: string, filePath: string, options?: { revision?: string }): Promise<ShelfGameFileStat | null>;
  list(projectId: string, prefix?: string): Promise<readonly ShelfGameFileStat[]>;
}

export interface GameTemplateSearchExternal {
  readonly url: string;
  readonly author: string;
  readonly postUrl: string;
  readonly model: string;
  readonly embeddable: boolean;
}

export interface GameTemplateSearchRecord {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly genre: GameGenre;
  readonly style: GameStyle | null;
  readonly cover: string | null;
  readonly genreId?: string;
  readonly tagIds?: readonly string[];
  readonly badges?: readonly string[];
  readonly tags?: readonly string[];
  readonly listed: boolean;
  readonly source: 'template' | 'community';
  readonly templatePublicationId?: string;
  readonly external?: GameTemplateSearchExternal;
  readonly i18n?: Readonly<Record<string, { title?: string; description?: string }>>;
  readonly plays?: number;
  readonly likes?: number;
}

/**
 * Catalog read/search port for built-in templates and curated community entries.
 */
export interface GameTemplateCatalogPort {
  listTemplates(): Promise<readonly GameTemplateSearchRecord[]>;
  getTemplate(id: string): Promise<GameTemplateSearchRecord | null>;
  searchTemplates(query: string, limit: number): Promise<readonly GameTemplateSearchRecord[]>;
}

export interface GameProjectRecord {
  readonly playableAd?: boolean;
  readonly ads?: GameAdsManifest;
  readonly controls?: string;
  readonly id: string;
  readonly workspaceId: string;
  readonly ownerUserId: string;
  readonly visibility?: 'private' | 'team';
  readonly title: string;
  readonly description: string;
  readonly genre: GameGenre;
  readonly style: GameStyle | null;
  readonly status: 'draft' | 'building' | 'ready' | 'published' | 'failed';
  readonly cover: string | null;
  readonly revision: string;
  readonly updatedAt: string;
  readonly shelfProjectId?: string;
}

/**
 * User game project read/search port. Every method takes an authenticated `AuthContext`
 * and must enforce tenant/owner isolation.
 */
export interface GameProjectReadPort {
  getProject(auth: AuthContext, gameId: string): Promise<GameProjectRecord | null>;
  searchProjects(
    auth: AuthContext,
    query: string,
    limit: number,
  ): Promise<readonly GameProjectRecord[]>;
}

export interface GameShareSnapshotRecord {
  readonly slug: string;
  readonly gameId: string;
  readonly title: string;
  readonly description: string;
  readonly coverUrl: string | null;
  readonly revision: string;
  readonly status: 'active' | 'revoked' | 'expired';
  readonly updatedAt: string;
}

/**
 * Public share snapshot read port (plugged in by NC-3 share publication).
 */
export interface GameShareSnapshotPort {
  getShareSnapshot(slug: string): Promise<GameShareSnapshotRecord | null>;
}

/**
 * Single-point authorization check for reading or previewing a private game draft.
 */
export function canReadGameDraft(
  auth: AuthContext | null | undefined,
  project: Pick<GameProjectRecord, 'workspaceId' | 'ownerUserId' | 'visibility'>,
  policy: GameDraftVisibilityPolicy = 'workspace-member',
): boolean {
  if (!auth) return false;
  if (!hasScope(auth, 'projects:read')) return false;
  if (auth.workspaceId !== project.workspaceId) return false;
  if (policy === 'owner-only') {
    return auth.userId === project.ownerUserId;
  }
  if (policy === 'resource-visibility') {
    if (auth.userId === project.ownerUserId) return true;
    return auth.workspaceType === 'team' && project.visibility === 'team';
  }
  return true;
}
