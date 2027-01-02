import { and, eq } from 'drizzle-orm';
import type { Hono, MiddlewareHandler } from 'hono';
import type { Model } from '../../shared/gateway.ts';
import type { AuthEnv } from '../auth/middleware.ts';
import type { AuthContext } from '../contracts/auth.ts';
import type { StoragePort } from '../contracts/storage.ts';
import type { Database } from '../db/client.ts';
import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import { WorkUsableMilestoneService } from './work-usable-milestones.ts';
import { assetVersions } from '../db/schema/blobs-assets.ts';
import type { AppConfig } from '../infra/config.ts';
import type { Logger } from '../infra/logger.ts';
import type { QueueService } from '../infra/queues.ts';
import type { RedisEventBus } from '../infra/redis.ts';
import type { ShutdownCoordinator } from '../infra/shutdown.ts';
import { workspaceBlobKey } from '../infra/storage.ts';
import type { MediaJobPort } from '../routes/models.ts';
import { mountWorkflowAppRoutes } from '../routes/workflow-apps.ts';
import type { WorkflowAppAssetStreamReader } from '../routes/workflow-apps-helpers.ts';
import { AssetLibraryService } from './asset-library-service.ts';
import type { LibraryQuotaGuard } from './library-quota-ledger.ts';
import type { LibraryFileStore } from './shelf-asset-store.ts';
import {
  WorkflowAppRunner,
  hasLocalFfmpegBinary,
  type WorkflowAppAssetByteReader,
} from './workflow-app-runner.ts';
import { createPilotWorkflowAppLlmPort, type PilotWorkflowAppLlmDeps } from './workflow-app-llm.ts';
import { createPgWorkflowAppsStore } from './workflow-apps-store.ts';

export function createWorkflowAppAssetByteReader(deps: {
  readonly assets: Pick<AssetLibraryService, 'openAssetVersionFile'>;
  readonly db: Database;
  readonly storage: Pick<StoragePort, 'getObjectBuffer'>;
  readonly logger: Logger;
  readonly componentLabel: string;
}): WorkflowAppAssetByteReader {
  return async ({ auth, workspaceId, assetId, versionId }) => {
    const readCtx: AuthContext = auth ?? {
      userId: 'system',
      workspaceId,
      workspaceType: 'personal',
      role: 'editor',
      authMode: 'oidc',
      scopes: ['assets:read'],
      authMethod: 'session_cookie',
      entry: 'web',
    };
    try {
      const opened = await deps.assets.openAssetVersionFile(
        readCtx,
        { assetId, versionId },
        { allowTrash: true, moveToShelf: false, maxBytes: 256 * 1024 * 1024 },
      );
      const chunks: Buffer[] = [];
      for await (const chunk of opened.body) {
        chunks.push(Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    } catch (error) {
      deps.logger.warn(`${deps.componentLabel} AssetLibraryService read failed; falling back to direct workspace blob lookup`, {
        workspaceId,
        assetId,
        versionId,
        error: error instanceof Error ? error.message : String(error),
      });
      const [row] = await deps.db
        .select({ sha256: assetVersions.sha256, sizeBytes: assetVersions.sizeBytes })
        .from(assetVersions)
        .where(
          and(
            eq(assetVersions.workspaceId, workspaceId),
            eq(assetVersions.assetId, assetId),
            eq(assetVersions.id, versionId),
          ),
        )
        .limit(1);
      if (!row?.sha256) return null;
      return deps.storage.getObjectBuffer(
        workspaceBlobKey(workspaceId, row.sha256),
        Math.max(64 * 1024 * 1024, Number(row.sizeBytes ?? 0)),
      );
    }
  };
}

function closeAssetBody(body: AsyncIterable<Uint8Array>): void {
  const maybeClosable = body as { destroy?: () => void; return?: () => Promise<unknown> };
  if (typeof maybeClosable.destroy === 'function') {
    maybeClosable.destroy();
    return;
  }
  if (typeof maybeClosable.return === 'function') {
    void maybeClosable.return().catch(() => {
      // fail-open: ignore asset stream teardown error after abort.
    });
  }
}

export function createWorkflowAppAssetStreamReader(deps: {
  readonly assets: Pick<AssetLibraryService, 'openAssetVersionFile'>;
  readonly db: Database;
  readonly storage: Pick<StoragePort, 'getObjectBuffer'> & Partial<Pick<StoragePort, 'getObjectStream'>>;
  readonly logger: Logger;
  readonly componentLabel: string;
}): WorkflowAppAssetStreamReader {
  return async ({ auth, workspaceId, assetId, versionId, signal }) => {
    if (signal?.aborted) return null;
    const readCtx: AuthContext = auth ?? {
      userId: 'system',
      workspaceId,
      workspaceType: 'personal',
      role: 'editor',
      authMode: 'oidc',
      scopes: ['assets:read'],
      authMethod: 'session_cookie',
      entry: 'web',
    };
    try {
      const opened = await deps.assets.openAssetVersionFile(
        readCtx,
        { assetId, versionId },
        { allowTrash: true, moveToShelf: false },
      );
      if (signal?.aborted) {
        closeAssetBody(opened.body);
        return null;
      }
      return opened.body;
    } catch (error) {
      if (signal?.aborted) return null;
      deps.logger.warn(`${deps.componentLabel} AssetLibraryService stream failed; falling back to direct workspace blob lookup`, {
        workspaceId,
        assetId,
        versionId,
        error: error instanceof Error ? error.message : String(error),
      });
      const [row] = await deps.db
        .select({ sha256: assetVersions.sha256, sizeBytes: assetVersions.sizeBytes })
        .from(assetVersions)
        .where(
          and(
            eq(assetVersions.workspaceId, workspaceId),
            eq(assetVersions.assetId, assetId),
            eq(assetVersions.id, versionId),
          ),
        )
        .limit(1);
      if (!row?.sha256 || signal?.aborted) return null;
      const key = workspaceBlobKey(workspaceId, row.sha256);
      if (deps.storage.getObjectStream) {
        const opened = await deps.storage.getObjectStream(key);
        if (signal?.aborted) {
          opened.stream.destroy();
          return null;
        }
        return opened.stream;
      }
      const buf = await deps.storage.getObjectBuffer(
        key,
        Math.max(64 * 1024 * 1024, Number(row.sizeBytes ?? 0)),
      );
      if (signal?.aborted) return null;
      return (async function* () {
        yield buf;
      })();
    }
  };
}

export function mountWorkflowAppsApi(
  app: Hono<AuthEnv>,
  deps: {
    readonly config?: PilotWorkflowAppLlmDeps['config'];
    readonly authenticate: MiddlewareHandler<AuthEnv>;
    readonly db: Database;
    readonly assets: Pick<AssetLibraryService, 'openAssetVersionFile' | 'resolveReferences' | 'createUploadTicket' | 'abortUploadTicket'>;
    readonly mediaJobs: Pick<MediaJobPort, 'submitGeneration' | 'getJob' | 'cancelJob'>;
    readonly listModels: (auth: AuthContext) => Promise<readonly Model[]>;
    readonly storage: Pick<StoragePort, 'putObject' | 'getObjectBuffer'> &
      Partial<Pick<StoragePort, 'getObjectStream' | 'headObject'>>;
    readonly logger: Logger;
    readonly cloudTracking?: CloudTrackingHandle;
    readonly workUsableMilestones?: WorkUsableMilestoneService;
    readonly startBackgroundLoop: boolean;
  },
) {
  const llm = deps.config
    ? createPilotWorkflowAppLlmPort({ config: deps.config, logger: deps.logger })
    : undefined;
  if (deps.startBackgroundLoop && deps.config && !llm) {
    deps.logger.warn(
      'Workflow apps Pilot LLM planner is not configured (missing PILOT_URLS or internal auth token); the director requires Pilot for all new drama scripts',
      { hasPilotUrls: Boolean(deps.config.PILOT_URLS?.trim()) },
    );
  }
  return mountWorkflowAppRoutes(app, {
    authenticate: deps.authenticate,
    db: deps.db,
    mediaJobs: deps.mediaJobs,
    listModels: deps.listModels,
    assets: deps.assets,
    resolveProducts: (actor, references) => deps.assets.resolveReferences(actor, references),
    storage: deps.storage,
    // Never send a mock storyboard to paid generation if the planner is offline.
    llm: llm ?? {
      commerceDirector: true,
      async planDramaAd() {
        throw new Error('The drama director requires AMR Pilot. No images or videos were submitted.');
      },
    },
    logger: deps.logger,
    cloudTracking: deps.cloudTracking,
    workUsableMilestones: deps.workUsableMilestones,
    startBackgroundLoop: deps.startBackgroundLoop,
    readAssetBytes: createWorkflowAppAssetByteReader({
      assets: deps.assets,
      db: deps.db,
      storage: deps.storage,
      logger: deps.logger,
      componentLabel: 'Workflow app',
    }),
    openAssetStream: createWorkflowAppAssetStreamReader({
      assets: deps.assets,
      db: deps.db,
      storage: deps.storage,
      logger: deps.logger,
      componentLabel: 'Workflow app',
    }),
  });
}

export function startWorkflowAppStitchRunner(deps: {
  readonly config: AppConfig;
  readonly db: Database;
  readonly storage: StoragePort;
  readonly queues: QueueService;
  readonly eventBus: RedisEventBus;
  readonly library?: LibraryFileStore;
  readonly libraryQuota?: LibraryQuotaGuard;
  readonly logger: Logger;
  readonly workerId: string;
  readonly cloudTracking?: CloudTrackingHandle;
  readonly workUsableMilestones?: WorkUsableMilestoneService;
  readonly shutdown: ShutdownCoordinator;
}): { readonly workflowStitchEnabled: boolean; readonly ffmpegAvailable: boolean } {
  const assets = new AssetLibraryService({
    db: deps.db,
    storage: deps.storage,
    queues: deps.queues,
    eventBus: deps.eventBus,
    library: deps.library,
    presignPutTtlSec: deps.config.S3_PRESIGN_PUT_TTL_SEC,
    libraryQuota: deps.libraryQuota,
  });
  const workflowStitchRunner = new WorkflowAppRunner({
    store: createPgWorkflowAppsStore(deps.db),
    mediaJobs: {
      async submitGeneration() {
        throw new Error('WorkflowAppStitchRunner does not submit new media jobs');
      },
      async getJob() {
        throw new Error('WorkflowAppStitchRunner does not poll media jobs');
      },
      async cancelJob() {
        return {};
      },
    },
    storage: deps.storage,
    readAssetBytes: createWorkflowAppAssetByteReader({
      assets,
      db: deps.db,
      storage: deps.storage,
      logger: deps.logger,
      componentLabel: 'Workflow stitch worker',
    }),
    logger: deps.logger.child({ component: 'workflow-app-stitch-runner' }),
    cloudTracking: deps.cloudTracking,
    workUsableMilestones: deps.workUsableMilestones ?? new WorkUsableMilestoneService(deps.db),
    workerId: `${deps.workerId}-wf-stitch`,
    onlySteps: ['stitch'],
    pollIntervalMs: 1_000,
    idleIntervalMs: 2_000,
    leaseMs: 180_000,
  });
  const stopWorkflowStitchRunner = workflowStitchRunner.startLoop();
  deps.shutdown.register('workflow-app-stitch-runner', () => stopWorkflowStitchRunner());
  return { workflowStitchEnabled: true, ffmpegAvailable: hasLocalFfmpegBinary() };
}
