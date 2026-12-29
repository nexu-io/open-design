import type { AssetVersion, LibraryAsset } from '../../shared/asset-library.ts';
import type { AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import type { ScenarioStoresByOwner } from '../contracts/scenario-store.ts';
import type { AssetLibraryService } from './asset-library-service.ts';

type CloudLibraryIndexInput = Omit<Parameters<AssetLibraryService['indexShelfFiles']>[0], 'workspaceId'>;

type CloudLibraryVersionFile = {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  shelf: { projectId: string; path: string; revision: string; etag?: string };
};

export type CloudLibraryBridge = {
  index(workspaceId: string, input: CloudLibraryIndexInput, ownerUserId?: string): Promise<unknown>;
  queueCancelledOutputs(workspaceId: string, projectId: string, ownerUserId?: string): Promise<void>;
  versionFile(
    workspaceId: string,
    assetId: string,
    versionId: string,
    userId?: string,
  ): Promise<CloudLibraryVersionFile | null>;
  resolveAsset(
    workspaceId: string,
    ref: { assetId: string; versionId?: string },
    userId?: string,
  ): Promise<{
    asset: LibraryAsset;
    version: AssetVersion;
  } | null>;
};

export function createDelegatedScenarioStores(
  getStores: () => ScenarioStoresByOwner | undefined,
): ScenarioStoresByOwner {
  return {
    forOwner(owner) {
      const requireStore = () => {
        const stores = getStores();
        if (!stores) throw new Error('Cloud scenario stores are not available before the api app is created');
        return stores.forOwner(owner);
      };
      return {
        list: () => requireStore().list(),
        read: runId => requireStore().read(runId),
        save: run => requireStore().save(run),
        readReceipt: (scope, requestId) => requireStore().readReceipt(scope, requestId),
        writeReceipt: (scope, requestId, receipt) => requireStore().writeReceipt(scope, requestId, receipt),
        withLock: work => requireStore().withLock(work),
        get bundles() { return requireStore().bundles; },
      };
    },
  };
}

export function createCloudLibraryBridge(
  getIndexer: () => AssetLibraryService | undefined,
  authMode: AuthContext['authMode'],
): CloudLibraryBridge {
  return {
    index: async (workspaceId, input, ownerUserId) =>
      getIndexer()?.indexShelfFiles({
        workspaceId,
        ...(ownerUserId ? { ownerUserId } : {}),
        ...input,
      }),
    queueCancelledOutputs: async (workspaceId, projectId, ownerUserId) =>
      getIndexer()?.queueCancelledOutputs(workspaceId, projectId, ownerUserId),
    versionFile: async (workspaceId, assetId, versionId, userId) => {
      const indexer = getIndexer();
      if (!indexer || !userId) return null;
      // A version still in S3 is moved to Shelf here, since Pilot reads attachments from Shelf only.
      const file = await indexer
        .getAssetVersionShelfFile({ workspaceId, userId }, { assetId, versionId })
        .catch((error: unknown) => {
          if (error instanceof CloudError && error.status === 404) return null;
          throw error;
        });
      if (!file) return null;
      const { projectId, path, revision, etag } = file.location;
      return {
        filename: file.filename,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        shelf: { projectId, path, revision, ...(etag ? { etag } : {}) },
      };
    },
    resolveAsset: async (workspaceId, ref, userId) => {
      const indexer = getIndexer();
      if (!indexer || !userId) return null;
      const readCtx: AuthContext = {
        workspaceId,
        userId,
        role: 'editor',
        scopes: ['assets:read'],
        authMode,
        authMethod: 'pilot_turn',
        entry: 'mcp',
      };
      const found = await indexer
        .getAsset(readCtx, ref.assetId, ref.versionId)
        .catch((error: unknown) => {
          if (error instanceof CloudError && error.status === 404) return null;
          throw error;
        });
      if (!found) return null;
      const version = found.version
        ?? found.asset.versions.find(item => item.id === found.asset.currentVersionId)
        ?? found.asset.versions[0];
      if (!version) return null;
      return { asset: found.asset, version };
    },
  };
}
