/**
 * Moves library asset files between the S3 blob store and Shelf (OPEND-6234).
 *
 * Forward (default): every asset version without a Shelf location has its S3 blob committed to the workspace's
 * library project, its location recorded, and its blob reference released. The S3 object itself is not deleted;
 * blob GC removes it after its grace period once nothing else references it. Deployments do not need it: the
 * service moves old versions lazily when their file is read or attached to an Agent turn. Run it only to move the
 * versions nobody opens, for example before retiring the S3 read path.
 *
 * Reverse (`--reverse`): before rolling back to a build that only reads S3, every version with a Shelf location
 * gets its bytes written back to its S3 blob, the blob reference restored and the location cleared. Shelf files
 * are kept, so running forward again later is safe.
 *
 * Both directions are idempotent: a version is updated only if it is still in the state the run read, and Shelf
 * commits reuse the version's request ID.
 *
 *   node --experimental-strip-types scripts/migrate-library-to-shelf.ts [--reverse] [--workspace <id>] [--dry-run] [--limit <n>]
 */
import { createHash } from 'node:crypto';
import { and, asc, eq, gt, isNotNull, isNull, type SQL } from 'drizzle-orm';
import { gameShelf } from '../gateway/cloud/shelf/client.ts';
import { isMain } from '../shared/entry.ts';
import type { StoragePort } from '../src/contracts/storage.ts';
import { applyWorkspaceBlobRefDeltas } from '../src/db/cas.ts';
import { createDbHandle, type Database } from '../src/db/client.ts';
import { asUpdate } from '../src/db/helpers.ts';
import { assetVersions } from '../src/db/schema/blobs-assets.ts';
import { parseConfig } from '../src/infra/config.ts';
import { createLogger } from '../src/infra/logger.ts';
import { StorageService, workspaceBlobKey } from '../src/infra/storage.ts';
import {
  isShelfFileBytesLimit,
  moveVersionToShelf,
  readLibraryBuffer,
  SHELF_MAX_FILE_BYTES,
  ShelfLibraryFileStore,
  versionLocation,
  type LibraryFileStore,
} from '../src/services/shelf-asset-store.ts';

export type LibraryMigrationOptions = {
  reverse?: boolean;
  workspaceId?: string;
  dryRun?: boolean;
  /** Stop after this many versions. */
  limit?: number;
  batchSize?: number;
};

export type LibraryMigrationResult = { moved: number; skipped: number; failed: Array<{ versionId: string; error: string }> };

type MigrationDeps = {
  db: Database;
  storage: Pick<StoragePort, 'getObjectBuffer' | 'putBlobIfAbsent'>;
  library: LibraryFileStore;
  log?: (message: string, detail?: Record<string, unknown>) => void;
};

const NULL_LOCATION = { shelfProjectId: null, shelfPath: null, shelfRevision: null, shelfEtag: null };

function sha256Hex(body: Uint8Array): string {
  return createHash('sha256').update(body).digest('hex');
}

export async function migrateLibraryFiles(deps: MigrationDeps, options: LibraryMigrationOptions = {}): Promise<LibraryMigrationResult> {
  const { db, storage, library } = deps;
  const log = deps.log ?? (() => {});
  const batchSize = options.batchSize ?? 100;
  const result: LibraryMigrationResult = { moved: 0, skipped: 0, failed: [] };
  let after: string | undefined;

  while (options.limit === undefined || result.moved + result.skipped + result.failed.length < options.limit) {
    const filters: SQL[] = [options.reverse ? isNotNull(assetVersions.shelfProjectId) : isNull(assetVersions.shelfProjectId)];
    if (options.workspaceId) filters.push(eq(assetVersions.workspaceId, options.workspaceId));
    if (after) filters.push(gt(assetVersions.id, after));
    const rows = await db
      .select({
        id: assetVersions.id,
        workspaceId: assetVersions.workspaceId,
        assetId: assetVersions.assetId,
        filename: assetVersions.filename,
        mimeType: assetVersions.mimeType,
        sizeBytes: assetVersions.sizeBytes,
        sha256: assetVersions.sha256,
        shelfProjectId: assetVersions.shelfProjectId,
        shelfPath: assetVersions.shelfPath,
        shelfRevision: assetVersions.shelfRevision,
        shelfEtag: assetVersions.shelfEtag,
      })
      .from(assetVersions)
      .where(and(...filters))
      .orderBy(asc(assetVersions.id))
      .limit(batchSize);
    if (rows.length === 0) break;
    after = rows[rows.length - 1].id;

    for (const row of rows) {
      if (options.limit !== undefined && result.moved + result.skipped + result.failed.length >= options.limit) break;
      try {
        if (options.dryRun) {
          log(options.reverse ? 'Would write back to S3' : 'Would move to Shelf', { versionId: row.id, bytes: Number(row.sizeBytes) });
          result.skipped += 1;
          continue;
        }
        const s3Key = workspaceBlobKey(row.workspaceId, row.sha256);
        if (!options.reverse) {
          if (Number(row.sizeBytes) > SHELF_MAX_FILE_BYTES) {
            log('Skipping oversized S3-backed version exceeding Shelf per-file cap', { versionId: row.id, bytes: Number(row.sizeBytes) });
            result.skipped += 1;
            continue;
          }
          try {
            const moved = await moveVersionToShelf({ db, storage, library }, row);
            if (moved.status === 'moved') result.moved += 1;
            else result.skipped += 1;
          } catch (moveError) {
            if (isShelfFileBytesLimit(moveError)) {
              log('Skipping version rejected by Shelf per-file cap', { versionId: row.id, bytes: Number(row.sizeBytes) });
              result.skipped += 1;
              continue;
            }
            throw moveError;
          }
        } else {
          const location = versionLocation(row);
          if (!location) {
            result.skipped += 1;
            continue;
          }
          const body = await readLibraryBuffer(library, location);
          if (sha256Hex(body) !== row.sha256) throw new Error('Shelf file does not match the recorded SHA-256');
          await storage.putBlobIfAbsent(s3Key, body, row.mimeType);
          const restored = await db.transaction(async (tx) => {
            const updated = await tx
              .update(assetVersions)
              .set(asUpdate(assetVersions, NULL_LOCATION))
              .where(and(eq(assetVersions.id, row.id), eq(assetVersions.shelfProjectId, location.projectId)))
              .returning({ id: assetVersions.id });
            if (updated.length === 0) return false;
            await applyWorkspaceBlobRefDeltas(tx, row.workspaceId, [
              { sha256: row.sha256, delta: 1, sizeBytes: Number(row.sizeBytes), mimeType: row.mimeType, s3Key },
            ]);
            return true;
          });
          if (restored) result.moved += 1;
          else result.skipped += 1;
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log('Version not moved', { versionId: row.id, error: message });
        result.failed.push({ versionId: row.id, error: message });
      }
    }
  }
  return result;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Parses the command line; a missing or malformed value fails instead of widening the run to every workspace. */
export function parseArgs(argv: readonly string[]): LibraryMigrationOptions {
  const options: LibraryMigrationOptions = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--reverse') options.reverse = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--workspace') {
      const value = argv[++i];
      if (!value || !UUID.test(value)) throw new Error('--workspace needs a workspace UUID');
      options.workspaceId = value;
    } else if (arg === '--limit') options.limit = Number(argv[++i]);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (options.limit !== undefined && !(Number.isInteger(options.limit) && options.limit > 0)) {
    throw new Error('--limit must be a positive integer');
  }
  return options;
}

async function main(): Promise<void> {
  const logger = createLogger({ bindings: { service: 'library-shelf-migration' } });
  const options = parseArgs(process.argv.slice(2));
  const config = parseConfig();
  if (!gameShelf()) throw new Error('Shelf is not configured (SHELF_BASE_URL and its token are required)');
  const dbHandle = createDbHandle({
    connectionString: config.DATABASE_URL,
    max: 2,
    statementTimeoutMs: process.env.PG_STATEMENT_TIMEOUT_MS?.trim() ? config.PG_STATEMENT_TIMEOUT_MS : 0,
  });
  const storage = new StorageService({
    bucket: config.S3_BUCKET,
    region: config.S3_REGION,
    endpoint: config.S3_ENDPOINT,
    publicEndpoint: config.S3_PUBLIC_ENDPOINT,
    accessKeyId: config.S3_ACCESS_KEY_ID,
    secretAccessKey: config.S3_SECRET_ACCESS_KEY,
    forcePathStyle: config.S3_FORCE_PATH_STYLE,
  });
  try {
    const result = await migrateLibraryFiles(
      {
        db: dbHandle.db,
        storage,
        library: new ShelfLibraryFileStore({ db: dbHandle.db, client: gameShelf }),
        log: (message, detail) => logger.info(message, detail),
      },
      options,
    );
    logger.info('Library migration finished', { direction: options.reverse ? 'reverse' : 'forward', ...result, failed: result.failed.length });
    if (result.failed.length) process.exitCode = 1;
  } finally {
    storage.close();
    await dbHandle.close();
  }
}

if (isMain(import.meta.url)) {
  main().catch((error) => {
    createLogger({ bindings: { service: 'library-shelf-migration' } }).error('Library migration failed', { error });
    process.exitCode = 1;
  });
}
