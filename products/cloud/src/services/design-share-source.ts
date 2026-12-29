import { createHash } from 'node:crypto';
import { lstat, readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { AssetLibrary } from '../../gateway/asset-library.ts';
import { listShelfFilesAt, loadShelfSdk, type ShelfClient } from '../../gateway/cloud/shelf/client.ts';
import {
  buildPublishBundle,
  isDesignPublishFilePath,
  MAX_PUBLISH_BYTES,
  MAX_PUBLISH_FILES,
} from '../../gateway/web-publish-bundle.ts';
import { cloudDataDir, cloudDataKey, listCloudDataOwners } from '../../shared/cloud-data-dir.ts';
import { designScenarioToV2WorkType } from '../../shared/cloud-tracking-bridge.ts';
import { isUuid } from '../../shared/project-validation.ts';
import type { V2WorkType } from '../../tracking/v2/enums.ts';
import { WorkspaceStore } from '../../workspace.ts';
import { hasScope, type AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import type { Database } from '../db/client.ts';
import { designProjects } from '../db/schema/design-projects.ts';
import type { AssetLibraryService } from './asset-library-service.ts';
import type { OpenDesignHttpClient } from './opendesign-http-client.ts';
import { resolveSafeDiskFile } from './game-play-service.ts';

export { isDesignPublishFilePath as isDesignShareFilePath };

type DesignAsset = { data: Buffer; filename: string; mimeType: string };
type DesignFileEntry = { path: string; size: number; read(): Promise<Buffer> };

export interface DesignShareSource {
  title: string;
  entryPath: string;
  workType: V2WorkType;
  appOrigin?: string;
  files(): Promise<DesignFileEntry[]>;
  resolveAsset(assetId: string, versionId: string): Promise<DesignAsset>;
}

const missing = () => new CloudError('PROJECT_NOT_FOUND', 'Design project was not found.');
const forbidden = () => new CloudError('FORBIDDEN', 'Only the project owner can manage this preview.');
const tooLarge = () => new CloudError('INVALID_ARGUMENT', 'The Design preview exceeds the publication size limit.');
const storageUnavailable = () => new CloudError('SERVICE_UNAVAILABLE', 'Design project storage is unavailable.');

function normalizeEntryPath(rawEntry: unknown): string {
  if (typeof rawEntry !== 'string') return 'index.html';
  const trimmed = rawEntry.trim().replace(/^\/+/, '');
  if (!trimmed || !isDesignPublishFilePath(trimmed) || !/\.html?$/i.test(trimmed)) return 'index.html';
  return trimmed;
}

function isShelfNotFound(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  try {
    const { ShelfError } = loadShelfSdk();
    if (error instanceof ShelfError) {
      return error.code === 'not_found' || error.code === 'invalid_path';
    }
  } catch {
    // Standalone runs without @powerformer-internal/shelf-sdk fall back to structural check.
  }
  const { name, code } = error as { name?: unknown; code?: unknown };
  return name === 'ShelfError' && (code === 'not_found' || code === 'invalid_path');
}

type DiskDesignCatalog = {
  projects?: Array<Record<string, unknown>>;
};

async function readDiskDesignCatalog(dataDir: string, ownerKey: string): Promise<Array<Record<string, unknown>>> {
  const catalogFile = await resolveSafeDiskFile(dataDir, `${ownerKey}/design/projects.json`);
  if (!catalogFile) return [];
  let raw: string;
  try {
    raw = await readFile(catalogFile, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return [];
    throw new CloudError('STORAGE_ERROR', 'Could not read local Design project catalog.');
  }
  try {
    const parsed = JSON.parse(raw) as DiskDesignCatalog;
    return Array.isArray(parsed?.projects) ? parsed.projects : [];
  } catch {
    throw new CloudError('STORAGE_ERROR', 'Local Design project catalog is corrupted.');
  }
}

async function listDiskDesignFiles(projectDir: string): Promise<DesignFileEntry[]> {
  const rootStat = await lstat(projectDir).catch(() => null);
  if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw missing();

  const entries: DesignFileEntry[] = [];
  async function walk(relDir: string): Promise<void> {
    const absDir = relDir ? path.join(projectDir, relDir) : projectDir;
    const children = (await readdir(absDir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const child of children) {
      if (child.isSymbolicLink()) continue;
      const relPosix = relDir ? `${relDir}/${child.name}` : child.name;
      if (!isDesignPublishFilePath(relPosix)) continue;
      const absPath = path.join(projectDir, relPosix);
      if (child.isDirectory()) {
        await walk(relPosix);
      } else if (child.isFile()) {
        if (entries.length >= MAX_PUBLISH_FILES) throw tooLarge();
        const fileStat = await lstat(absPath);
        if (fileStat.isSymbolicLink() || !fileStat.isFile()) continue;
        entries.push({
          path: relPosix,
          size: fileStat.size,
          read: async () => {
            try {
              return await readFile(absPath);
            } catch (error) {
              if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
                throw new CloudError('NOT_FOUND', 'Design project file was not found.');
              }
              throw error;
            }
          },
        });
      }
    }
  }
  await walk('');
  return entries;
}

export function createDesignSourceLoader(deps: {
  db: Database;
  shelf: ShelfClient | null;
  assets: AssetLibraryService;
  dataDir?: string;
  appOrigin: string;
  remoteDesignClient?: OpenDesignHttpClient;
}) {
  return async (auth: AuthContext, id: string): Promise<DesignShareSource> => {
    if (!isUuid(id)) throw missing();
    const projectId = id.toLowerCase();

    if (deps.remoteDesignClient) {
      return deps.remoteDesignClient.loadShareSource(auth, projectId, {
        assets: deps.assets,
        appOrigin: deps.appOrigin,
        maxBytes: MAX_PUBLISH_BYTES,
      });
    }

    const rows = await deps.db
      .select({
        workspaceId: designProjects.workspaceId,
        userId: designProjects.userId,
        data: designProjects.data,
      })
      .from(designProjects)
      .where(eq(designProjects.projectId, projectId));

    const ownedRow = rows.find(row => row.workspaceId === auth.workspaceId && row.userId === auth.userId);
    if (!ownedRow && rows.length > 0) throw forbidden();

    if (ownedRow) {
      const data = ownedRow.data ?? {};
      if (data.trashedAt) throw missing();
      const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim() : projectId;
      const entryPath = normalizeEntryPath(data.entry);
      const workType = designScenarioToV2WorkType(typeof data.scenario === 'string' ? data.scenario : undefined);
      const shelfProjectId =
        typeof data.shelfProjectId === 'string' && data.shelfProjectId.trim()
          ? data.shelfProjectId.trim()
          : undefined;

      if (shelfProjectId) {
        const shelf = deps.shelf;
        if (!shelf) throw storageUnavailable();
        return {
          title,
          entryPath,
          workType,
          appOrigin: deps.appOrigin,
          files: async () => {
            let listed: Awaited<ReturnType<typeof listShelfFilesAt>>;
            try {
              listed = await listShelfFilesAt(shelf, shelfProjectId);
            } catch (error) {
              if (isShelfNotFound(error)) throw missing();
              throw storageUnavailable();
            }
            const pinnedRevision = listed.revision;
            return listed.files
              .filter(file => isDesignPublishFilePath(file.path))
              .map(file => ({
                path: file.path,
                size: file.size,
                read: async () => {
                  let readResult: Awaited<ReturnType<ShelfClient['read']>>;
                  try {
                    readResult = await shelf.read({
                      projectId: shelfProjectId,
                      path: file.path,
                      revision: pinnedRevision,
                    });
                  } catch (error) {
                    if (isShelfNotFound(error)) throw new CloudError('NOT_FOUND', 'Design project file was not found.');
                    throw storageUnavailable();
                  }
                  if (readResult.status !== 'ok') {
                    throw new CloudError('NOT_FOUND', 'Design project file was not found.');
                  }
                  if (readResult.body.byteLength > MAX_PUBLISH_BYTES) throw tooLarge();
                  return Buffer.from(readResult.body);
                },
              }));
          },
          resolveAsset: async (assetId, versionId) => {
            if (!hasScope(auth, 'assets:read')) throw forbidden();
            const { metadata, body } = await deps.assets.openAssetVersionFile(auth, { assetId, versionId }, {
              allowTrash: false,
              moveToShelf: false,
            });
            const chunks: Uint8Array[] = [];
            let length = 0;
            for await (const chunk of body) {
              length += chunk.length;
              if (length > MAX_PUBLISH_BYTES) throw tooLarge();
              chunks.push(chunk);
            }
            return { data: Buffer.concat(chunks), filename: metadata.filename, mimeType: metadata.mimeType };
          },
        };
      }
    }

    if (!deps.dataDir) throw missing();
    const ownerKey = cloudDataKey(auth);
    const ownerDir = cloudDataDir(deps.dataDir, auth);
    const ownerProjects = await readDiskDesignCatalog(deps.dataDir, ownerKey);
    const localRecord =
      ownedRow?.data
      ?? ownerProjects.find(item => typeof item?.id === 'string' && item.id.toLowerCase() === projectId);

    if (!localRecord) {
      for (const otherOwner of await listCloudDataOwners(deps.dataDir)) {
        if (otherOwner.userId === auth.userId && otherOwner.workspaceId === auth.workspaceId) continue;
        const otherKey = cloudDataKey(otherOwner);
        const otherProjects = await readDiskDesignCatalog(deps.dataDir, otherKey);
        if (otherProjects.some(item => typeof item?.id === 'string' && item.id.toLowerCase() === projectId)) {
          throw forbidden();
        }
      }
      throw missing();
    }

    if (localRecord.trashedAt) throw missing();
    const diskProjectId = typeof localRecord.id === 'string' && isUuid(localRecord.id) ? localRecord.id : projectId;
    const projectDir = path.join(ownerDir, 'design', 'projects', diskProjectId);
    const rootInfo = await lstat(projectDir).catch(() => null);
    if (!rootInfo || rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw missing();

    const title = typeof localRecord.title === 'string' && localRecord.title.trim() ? localRecord.title.trim() : projectId;
    const entryPath = normalizeEntryPath(localRecord.entry);
    const workType = designScenarioToV2WorkType(typeof localRecord.scenario === 'string' ? localRecord.scenario : undefined);
    const store = new WorkspaceStore(ownerDir);
    const library = new AssetLibrary(store);

    return {
      title,
      entryPath,
      workType,
      appOrigin: deps.appOrigin,
      files: () => listDiskDesignFiles(projectDir),
      resolveAsset: async (assetId, versionId) => {
        if (!hasScope(auth, 'assets:read')) throw forbidden();
        const asset = await library.resolve({ assetId, versionId }).catch(() => {
          throw new CloudError('ASSET_VERSION_UNAVAILABLE', 'A referenced Design asset is unavailable.');
        });
        if ((await stat(asset.filename)).size > MAX_PUBLISH_BYTES) throw tooLarge();
        return { data: await readFile(asset.filename), filename: asset.version.filename, mimeType: asset.version.mimeType };
      },
    };
  };
}

function escapeHtmlText(value: string): string {
  return value.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
}

function buildEntryRedirectHtml(entryPath: string, title: string): string {
  const encodedHref = `./${entryPath.split('/').map(encodeURIComponent).join('/')}`;
  const inlineHrefJson = JSON.stringify(encodedHref).replaceAll('<', '\\u003c');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="refresh" content="0; url=${escapeHtmlText(encodedHref)}">
  <title>${escapeHtmlText(title)}</title>
  <script>location.replace(${inlineHrefJson} + location.search + location.hash);</script>
</head>
<body></body>
</html>`;
}

export async function buildDesignSnapshot(id: string, source: DesignShareSource) {
  const entryPath = source.entryPath || 'index.html';
  const manifest = new Map(
    (await source.files())
      .filter(file => isDesignPublishFilePath(file.path))
      .sort((a, b) => a.path.localeCompare(b.path))
      .map(file => [file.path, file]),
  );
  if (!manifest.has(entryPath)) {
    throw new CloudError('INVALID_ARGUMENT', `Design preview requires ${entryPath}.`);
  }
  const needsRootRedirect = entryPath !== 'index.html' && !manifest.has('index.html');
  if (manifest.size + (needsRootRedirect ? 1 : 0) > MAX_PUBLISH_FILES) throw tooLarge();

  const files: Array<{ path: string; data: Buffer }> = [];
  let size = 0;
  for (const [name, file] of manifest) {
    if (size + file.size > MAX_PUBLISH_BYTES) throw tooLarge();
    const data = await file.read();
    size += data.length;
    if (size > MAX_PUBLISH_BYTES) throw tooLarge();
    files.push({ path: name, data });
  }
  if (needsRootRedirect) {
    const redirectBuf = Buffer.from(buildEntryRedirectHtml(entryPath, source.title), 'utf8');
    size += redirectBuf.length;
    if (size > MAX_PUBLISH_BYTES) throw tooLarge();
    files.push({ path: 'index.html', data: redirectBuf });
  }

  try {
    const bundle = await buildPublishBundle({
      kind: 'design',
      targetId: id,
      title: source.title,
      entryPath,
      motionSource: { files, appOrigin: source.appOrigin, resolveAsset: source.resolveAsset },
    });
    // Include entryPath and workType in the content-addressed snapshot digest so changing project.entry
    // (when multiple HTML files exist) or scenario marks freshness outdated and avoids snapshot collisions.
    const contentFingerprint =
      entryPath === 'index.html' && source.workType === 'design'
        ? bundle.contentFingerprint
        : createHash('sha256')
            .update(`${bundle.contentFingerprint}\nentry:${entryPath}\nworkType:${source.workType}`)
            .digest('hex');
    return contentFingerprint === bundle.contentFingerprint
      ? bundle
      : { ...bundle, contentFingerprint };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('INVALID_ARGUMENT: ')) {
      throw new CloudError('INVALID_ARGUMENT', error.message.slice('INVALID_ARGUMENT: '.length));
    }
    throw error;
  }
}
