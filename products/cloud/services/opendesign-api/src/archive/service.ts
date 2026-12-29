import { stopPublicationOnProjectMove } from '../share/publication.js';
import { createHash, randomUUID } from 'node:crypto';
import { computeProjectCapabilities, normalizeVisibility, type AuthorizeDesign, type DesignAuthContext } from '../contracts/auth.js';
import { CloudError } from '../contracts/errors.js';
import type { DesignProjectRecord, ManifestFileEntry, Queryable, TransactionalDb } from '../db/types.js';
import { mapShelfErrorToCloudError, ShelfError, type ShelfClient } from '../shelf/client.js';
import {
  ARCHIVE_QUOTAS, checkFileSize, invalid, validateArchiveManifest, validateArchivePath,
  validateContentType, validateDigest, type ArchiveQuotas,
} from './policy.js';
import type { createS3Client } from '../storage/s3.js';
import type { ArchiveUploadTokenStore } from './tokens.js';

export interface ArchiveDependencies {
  authorize: AuthorizeDesign;
  db: TransactionalDb;
  shelf: Pick<ShelfClient, 'headBlob' | 'uploadBlob' | 'createProject' | 'listFiles'>;
  storage?: Pick<ReturnType<typeof createS3Client>, 'presignPutObject' | 'headObject' | 'getObject'>;
  quotas?: Partial<ArchiveQuotas>;
  tokenStore?: ArchiveUploadTokenStore;
  requireUploadToken?: boolean;
}

interface ArchiveAccess {
  workspaceId: string;
  uploadToken?: string;
}

export interface ArchiveManifestInput extends ArchiveAccess {
  sourceProjectId: string;
  files: readonly ManifestFileEntry[];
}

export interface FinalizeArchiveInput extends ArchiveManifestInput {
  title: string;
  entryPath?: string;
  projectMode?: 'editable' | 'archived';
  visibility?: 'private' | 'team' | 'workspace';
}

export interface ArchiveBlobInput extends ArchiveAccess {
  sha256: string;
  body: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array> | Uint8Array;
  contentType?: string;
}

function canonicalFiles(files: readonly ManifestFileEntry[]) {
  return [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

export function computeArchiveManifestHash(files: readonly ManifestFileEntry[]) {
  const canonical = canonicalFiles(files)
    .map(f => [f.path, validateDigest(f.blobSha256), f.sizeBytes, f.contentType ?? null]);
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export function buildSourceArchiveKey(sourceProjectId: string, manifestSha256: string) {
  if (typeof sourceProjectId !== 'string' || !sourceProjectId.trim() || /\p{Cc}/u.test(sourceProjectId)) {
    invalid('Invalid source project ID');
  }
  return sourceProjectId + ':' + validateDigest(manifestSha256);
}

async function access(deps: ArchiveDependencies, { workspaceId, uploadToken }: ArchiveAccess) {
  const { context } = await deps.authorize({ operation: 'project.create', workspaceId });
  async function checkToken(tx?: Queryable) {
    if (uploadToken !== undefined || (deps.requireUploadToken ?? !!deps.tokenStore)) {
      if (!deps.tokenStore || !uploadToken) throw new CloudError('UNAUTHORIZED', 'Archive upload token required');
      await deps.tokenStore.verifyToken(uploadToken, context, tx);
    }
  }
  await checkToken();
  return { context, checkToken, quotas: { ...ARCHIVE_QUOTAS, ...deps.quotas } };
}

async function existing(db: TransactionalDb, ctx: DesignAuthContext, key: string) {
  const result = await db.query<DesignProjectRecord>(
    `SELECT * FROM design_projects WHERE workspace_id = $1 AND owner_member_id = $2
     AND source_archive_key = $3 AND deleted_at IS NULL`,
    [ctx.workspaceId, ctx.workspaceMemberId, key],
  );
  return result.rows[0];
}

async function prepare(deps: ArchiveDependencies, input: ArchiveManifestInput) {
  const auth = await access(deps, input);
  const files = validateArchiveManifest(input.files, auth.quotas);
  const sourceArchiveKey = buildSourceArchiveKey(input.sourceProjectId, computeArchiveManifestHash(files));
  return { ...auth, sourceArchiveKey, files };
}

function replay(sourceArchiveKey: string, project: DesignProjectRecord) {
  return { status: 'already_imported' as const, sourceArchiveKey, project, missingBlobSha256s: [] };
}

// Staging is scoped to the importing member. Shelf remains the authoritative CAS.
function stagingKey(context: DesignAuthContext, sha256: string) {
  const scope = [context.workspaceId, context.workspaceMemberId, context.appUserId];
  return 'archives/' + createHash('sha256').update(JSON.stringify(scope)).digest('hex') + '/' + sha256;
}

export async function negotiateArchiveImport(deps: ArchiveDependencies, input: ArchiveManifestInput) {
  const { context, files, sourceArchiveKey } = await prepare(deps, input);
  const project = await existing(deps.db, context, sourceArchiveKey);
  if (project) return replay(sourceArchiveKey, project);
  const hashes = [...new Set(files.map(f => f.blobSha256))];
  const missingBlobSha256s: string[] = [];
  // Bound concurrent requests even for a full 2,000-file manifest.
  for (let i = 0; i < hashes.length; i += 16) {
    const batch = hashes.slice(i, i + 16);
    const found = await Promise.all(batch.map(sha256 => deps.shelf.headBlob({ sha256 })))
      .catch(error => { throw mapShelfErrorToCloudError(error); });
    missingBlobSha256s.push(...batch.filter((_, index) => !found[index]));
  }
  const status = missingBlobSha256s.length ? 'upload_required' as const : 'ready_to_finalize' as const;
  const storage = deps.storage;
  const uploadUrls = storage && Object.fromEntries(await Promise.all(missingBlobSha256s.map(async sha =>
    [sha, await storage.presignPutObject(stagingKey(context, sha))] as const)));
  return { status, sourceArchiveKey, missingBlobSha256s, ...(uploadUrls && { uploadUrls }) };
}

export async function uploadArchiveBlob(deps: ArchiveDependencies, input: ArchiveBlobInput) {
  const { quotas, checkToken } = await access(deps, input);
  const sha256 = validateDigest(input.sha256);
  return storeBlob(deps, sha256, input, quotas, checkToken);
}

async function storeBlob(
  deps: ArchiveDependencies, sha256: string, { body, contentType }: Pick<ArchiveBlobInput, 'body' | 'contentType'>,
  quotas: ArchiveQuotas, checkToken: () => Promise<void>, expectedSize?: number,
) {
  validateContentType(contentType);
  const hash = createHash('sha256');
  const chunks: Buffer[] = [];
  let sizeBytes = 0;
  for await (const chunk of body instanceof Uint8Array ? [body] : body) {
    sizeBytes += chunk.byteLength;
    checkFileSize(sizeBytes, quotas);
    if (expectedSize !== undefined && sizeBytes > expectedSize) invalid('Archive blob size mismatch');
    if (!chunk.byteLength) continue;
    hash.update(chunk);
    chunks.push(Buffer.from(chunk));
  }
  await checkToken();
  if (expectedSize !== undefined && sizeBytes !== expectedSize) invalid('Archive blob size mismatch');
  if (hash.digest('hex') !== sha256) invalid('Archive blob SHA-256 mismatch');
  try {
    await deps.shelf.uploadBlob({ sha256, body: Buffer.concat(chunks, sizeBytes), ...(contentType && { contentType }) });
  } catch (error) {
    throw mapShelfErrorToCloudError(error);
  }
  return { sha256, sizeBytes };
}

export async function finalizeArchiveImport(deps: ArchiveDependencies, input: FinalizeArchiveInput) {
  const { context, files, sourceArchiveKey, quotas, checkToken } = await prepare(deps, input);
  let entryPath = input.entryPath;
  if (entryPath === undefined) {
    entryPath = 'index.html';
    if (input.projectMode === 'archived' && !files.some(file => file.path === entryPath)) {
      const sorted = canonicalFiles(files);
      entryPath = sorted.find(file => file.path.toLowerCase() === 'readme.md')?.path
        ?? sorted.find(file => file.path === 'package.json')?.path ?? sorted[0]!.path;
    }
  }
  validateArchivePath(entryPath);
  if (!files.some(file => file.path === entryPath)) invalid('Entry path missing from archive');
  const projectMode = input.projectMode ?? 'editable';
  const visibility = normalizeVisibility(input.visibility ?? 'private');
  const { title } = input;
  if (typeof title !== 'string' || !title.trim() || title.includes('\0') ||
      (projectMode !== 'editable' && projectMode !== 'archived') ||
      (visibility !== 'private' && visibility !== 'team')) invalid('Invalid project metadata');

  const { db, shelf } = deps;
  const previous = await existing(db, context, sourceArchiveKey);
  if (previous) return replay(sourceArchiveKey, previous);
  const { workspaceId, workspaceMemberId, appUserId } = context;
  const projectId = randomUUID();
  const versionId = randomUUID();
  const requestId = randomUUID();
  // Legacy metadata column is non-null. Shelf must allocate an unscoped project.
  const scopePath = '';
  const wireFiles = files.map(({ path, blobSha256, contentType }) =>
    ({ path, blobSha256, ...(contentType && { contentType }) }));
  await checkToken();
  let created;
  try {
    if (deps.storage) {
      const seen = new Set<string>();
      for (const { blobSha256: sha256, sizeBytes, contentType } of files) {
        if (seen.has(sha256)) continue;
        seen.add(sha256);
        await checkToken();
        if (await shelf.headBlob({ sha256 })) continue;
        const key = stagingKey(context, sha256);
        const metadata = await deps.storage.headObject(key);
        if (!metadata) throw new CloudError('CONFLICT', 'Missing uploaded archive blobs');
        if (metadata.sizeBytes !== sizeBytes) invalid('Archive blob size mismatch');
        const body = await deps.storage.getObject(key);
        await storeBlob(deps, sha256, { body, ...(contentType && { contentType }) }, quotas, checkToken, sizeBytes);
      }
    }
    created = await shelf.createProject({ requestId, title, wireFiles });
    // HEAD only indicates presence. Verify actual CAS sizes before recording the import.
    const stored: ManifestFileEntry[] = [];
    let cursor: string | undefined;
    do {
      const page = await shelf.listFiles({ ...created, recursive: true, ...(cursor && { cursor }) });
      stored.push(...page.files);
      cursor = page.nextCursor;
    } while (cursor);
    validateArchiveManifest(stored, quotas);
    const sizes = new Map(stored.map(file => [file.blobSha256, file.sizeBytes]));
    if (files.some(file => sizes.get(file.blobSha256) !== file.sizeBytes)) invalid('Archive blob size mismatch');
  } catch (error) {
    if (error instanceof ShelfError && error.status === 404) {
      throw new CloudError('CONFLICT', 'Missing uploaded archive blobs');
    }
    throw mapShelfErrorToCloudError(error);
  }

const LOCAL_IMPORT_SUFFIX = '（本地导入）';

function disambiguateImportTitle(rawTitle: string, existingTitles: ReadonlySet<string>): string {
  const base = rawTitle.trim().slice(0, 200);
  if (!existingTitles.has(base)) return base;
  const withSuffix = (suffix: string) => base.slice(0, Math.max(1, 200 - suffix.length)) + suffix;
  const first = withSuffix(LOCAL_IMPORT_SUFFIX);
  if (!existingTitles.has(first)) return first;
  for (let index = 2; index < 1000; index++) {
    const candidate = withSuffix(`（本地导入 ${index}）`);
    if (!existingTitles.has(candidate)) return candidate;
  }
  return withSuffix(`（本地导入 ${Date.now()}）`);
}

  const { projectId: shelfId, revision } = created;
  try {
    const project = await db.withTransaction(async tx => {
      await checkToken(tx);
      await deps.authorize({ operation: 'project.create', workspaceId, expectedMemberId: workspaceMemberId, db: tx });
      const existingRows = await tx.query<{ title: string }>(
        'SELECT title FROM design_projects WHERE workspace_id = $1 AND deleted_at IS NULL',
        [workspaceId],
      );
      const existingTitles = new Set(existingRows.rows.map(row => row.title.trim()));
      const finalTitle = disambiguateImportTitle(title, existingTitles);
      const result = await tx.query<DesignProjectRecord>(
        `INSERT INTO design_projects
         (project_id, workspace_id, owner_app_user_id, owner_member_id, visibility, project_mode,
          title, entry_path, shelf_project_id, shelf_scope_path, head_revision, current_version_id, source_archive_key)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [projectId, workspaceId, appUserId, workspaceMemberId, visibility, projectMode, finalTitle,
          entryPath, shelfId, scopePath, revision, versionId, sourceArchiveKey],
      );
      await tx.query(
        `INSERT INTO design_project_versions
         (version_id, project_id, shelf_revision, source, request_id, created_by_app_user_id,
          created_by_member_id, files_manifest) VALUES ($1,$2,$3,'import',$4,$5,$6,$7::jsonb)`,
        [versionId, projectId, revision, requestId, appUserId, workspaceMemberId, JSON.stringify(files)],
      );
      await checkToken(tx);
      return result.rows[0]!;
    });
    return { status: 'imported' as const, sourceArchiveKey, project };
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
      const winner = await existing(db, context, sourceArchiveKey);
      if (winner) return replay(sourceArchiveKey, winner);
    }
    throw error;
  }
}

export async function deleteImportedCloudProject(deps: ArchiveDependencies, input: ArchiveAccess & { projectId: string }) {
  const { workspaceId, projectId } = input;
  const { context } = await deps.authorize({ operation: 'workspace.read', workspaceId });
  if (input.uploadToken !== undefined) {
    if (!deps.tokenStore) throw new CloudError('UNAUTHORIZED', 'Invalid archive upload token');
    await deps.tokenStore.verifyToken(input.uploadToken, context);
  }
  const ids = [workspaceId, projectId];
  const where = 'workspace_id = $1 AND project_id = $2 AND source_archive_key IS NOT NULL AND deleted_at IS NULL';
  return deps.db.withTransaction(async tx => {
    const { rows: [project] } = await tx.query<DesignProjectRecord>(
      'SELECT * FROM design_projects WHERE ' + where + ' FOR UPDATE', ids);
    if (!project) throw new CloudError('PROJECT_NOT_FOUND', 'Imported project not found');
    const { context: live } = await deps.authorize({
      operation: 'workspace.read', workspaceId, expectedMemberId: context.workspaceMemberId, db: tx,
    });
    if (live.appUserId !== context.appUserId || live.appUserId !== project.owner_app_user_id ||
        live.workspaceMemberId !== context.workspaceMemberId || !computeProjectCapabilities(live, {
          ownerMemberId: project.owner_member_id, visibility: project.visibility, projectMode: project.project_mode,
        }).canManageProject) throw new CloudError('FORBIDDEN', 'Cannot delete imported project');
    await stopPublicationOnProjectMove(tx, projectId);
    const result = await tx.query(
      'UPDATE design_projects SET deleted_at = NOW() WHERE ' + where + ' AND owner_member_id = $3',
      [...ids, live.workspaceMemberId],
    );
    if (!result.rowCount) throw new CloudError('PROJECT_NOT_FOUND', 'Imported project not found');
    return { deleted: true, projectId };
  });
}
