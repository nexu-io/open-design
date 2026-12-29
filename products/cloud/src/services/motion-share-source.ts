import { readFile, stat } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import { AssetLibrary } from '../../gateway/asset-library.ts';
import { buildPublishBundle, MAX_PUBLISH_BYTES, MAX_PUBLISH_FILES } from '../../gateway/web-publish-bundle.ts';
import { cloudDataDir, cloudDataKey, listCloudDataOwners } from '../../shared/cloud-data-dir.ts';
import { isUuid } from '../../shared/project-validation.ts';
import { WorkspaceStore } from '../../workspace.ts';
import { canManageWorkspaceResourceShare, type ResourceVisibility } from '../auth/resource-visibility.ts';
import { hasScope, type AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import type { Database } from '../db/client.ts';
import { projects } from '../db/schema/projects.ts';
import { motionPlaybackReferences } from '../studio/engine/composition-filmstrip-sprite.ts';
import type { AssetLibraryService } from './asset-library-service.ts';
import { resolveSafeDiskFile } from './game-play-service.ts';
import type { ProjectFilesService } from './project-files-service.ts';

type MotionAsset = { data: Buffer; filename: string; mimeType: string };
type MotionFile = { path: string; size: number; read(): Promise<Buffer> };
export interface MotionShareSource {
  title: string;
  ownerUserId?: string | null;
  visibility?: ResourceVisibility | null;
  appOrigin?: string;
  files(): Promise<MotionFile[]>;
  resolveAsset(assetId: string, versionId: string): Promise<MotionAsset>;
}

const missing = () => new CloudError('PROJECT_NOT_FOUND', 'Motion project was not found.');
const forbidden = () => new CloudError('FORBIDDEN', 'Only the project owner can manage this preview.');
const tooLarge = () => new CloudError('INVALID_ARGUMENT', 'The Motion preview exceeds the publication size limit.');

export function createMotionSourceLoader(deps: {
  db: Database; files: ProjectFilesService; assets: AssetLibraryService; dataDir?: string; appOrigin: string;
}) {
  return async (auth: AuthContext, id: string): Promise<MotionShareSource> => {
    if (id !== 'project' && !isUuid(id)) throw missing();
    const [project] = id === 'project' ? [] : await deps.db.select({
      owner: projects.ownerUserId,
      workspace: projects.workspaceId,
      visibility: projects.visibility,
      title: projects.title,
      trashed: projects.trashed,
    }).from(projects).where(eq(projects.id, id)).limit(1);
    if (project) {
      const visibility: ResourceVisibility | null =
        project.visibility === 'private' || project.visibility === 'team' ? project.visibility : null;
      if (
        !canManageWorkspaceResourceShare(auth, {
          workspaceId: project.workspace,
          ownerUserId: project.owner,
          visibility,
        })
      ) {
        throw forbidden();
      }
      if (project.trashed) throw missing();
      return {
        title: project.title,
        ownerUserId: project.owner,
        visibility,
        appOrigin: deps.appOrigin,
        files: async () => (await deps.files.listFiles(auth, id, { allowTrashed: false })).map(file => ({
          path: file.path, size: file.sizeBytes,
          read: () => deps.files.readBinaryBlob(auth.workspaceId, file.blobScope, file.sha256, MAX_PUBLISH_BYTES),
        })),
        resolveAsset: async (assetId, versionId) => {
          if (!hasScope(auth, 'assets:read')) throw forbidden();
          const { metadata, body } = await deps.assets.openAssetVersionFile(auth, { assetId, versionId }, {
            allowTrash: false, moveToShelf: false,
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
    if (!deps.dataDir) throw missing();
    const entry = id === 'project' ? 'project/index.html' : 'projects/' + id + '/index.html';
    const ownerDir = cloudDataDir(deps.dataDir, auth);
    const store = new WorkspaceStore(ownerDir, id);
    const catalog = await resolveSafeDiskFile(deps.dataDir, cloudDataKey(auth) + '/projects.json');
    const index = await resolveSafeDiskFile(deps.dataDir, cloudDataKey(auth) + '/' + entry);
    const local = (catalog || index) && store.projectCatalog().projects.find(item => item.id === id);
    if (!local) {
      for (const owner of await listCloudDataOwners(deps.dataDir)) {
        if (owner.userId === auth.userId && owner.workspaceId === auth.workspaceId) continue;
        if (await resolveSafeDiskFile(deps.dataDir, cloudDataKey(owner) + '/' + entry)) throw forbidden();
      }
      throw missing();
    }
    if (local.trashedAt) throw missing();
    const library = new AssetLibrary(store);
    return {
      title: local.title, appOrigin: deps.appOrigin,
      files: async () => (await store.files(store.projectDirectory, true)).map(file => ({
        ...file, read: async () => readFile(await store.safePath(file.path, store.projectDirectory, true)),
      })),
      resolveAsset: async (assetId, versionId) => {
        if (!hasScope(auth, 'assets:read')) throw forbidden();
        const asset = await library.resolve({ assetId, versionId }).catch(() => {
          throw new CloudError('ASSET_VERSION_UNAVAILABLE', 'A referenced Motion asset is unavailable.');
        });
        if ((await stat(asset.filename)).size > MAX_PUBLISH_BYTES) throw tooLarge();
        return { data: await readFile(asset.filename), filename: asset.version.filename, mimeType: asset.version.mimeType };
      },
    };
  };
}

export async function buildMotionSnapshot(id: string, source: MotionShareSource) {
  const manifest = new Map((await source.files()).filter(file => file.path.split('/').every(segment =>
    segment && !segment.startsWith('.') && !segment.includes('\\') && !segment.includes(':'),
  )).map(file => [file.path, file]));
  if (!manifest.has('index.html')) throw new CloudError('INVALID_ARGUMENT', 'Motion preview requires index.html.');
  const paths = new Set(manifest.keys());
  const pending = new Set(['index.html']);
  const files = [];
  let size = 0;
  for (const name of pending) {
    const file = manifest.get(name)!;
    if (pending.size > MAX_PUBLISH_FILES || size + file.size > MAX_PUBLISH_BYTES) throw tooLarge();
    const data = await file.read();
    size += data.length;
    if (size > MAX_PUBLISH_BYTES) throw tooLarge();
    files.push({ path: name, data });
    if (/\.(?:html?|css|m?js|json|svg|gltf)$/i.test(name)) {
      for (const ref of motionPlaybackReferences(name, data.toString('utf8'), paths)) pending.add(ref);
    }
  }
  try {
    return await buildPublishBundle({
      kind: 'motion', targetId: id, title: source.title, entryPath: 'index.html',
      motionSource: { files, appOrigin: source.appOrigin, resolveAsset: source.resolveAsset },
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('INVALID_ARGUMENT: ')) {
      throw new CloudError('INVALID_ARGUMENT', error.message.slice('INVALID_ARGUMENT: '.length));
    }
    throw error;
  }
}
