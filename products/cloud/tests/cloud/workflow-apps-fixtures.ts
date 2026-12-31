import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { workflowAppsApiPath } from '../../shared/workflow-apps.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import type { StoragePort } from '../../src/contracts/storage.ts';
import type { MediaJobPort } from '../../src/routes/models.ts';
import { createWorkflowAppRoutes } from '../../src/routes/workflow-apps.ts';
import { WorkflowAppRunner, type WorkflowAppRunnerDeps } from '../../src/services/workflow-app-runner.ts';
import { createMemoryWorkflowAppsStore } from '../../src/services/workflow-apps-store.ts';

export function makeAuth(overrides: Partial<AuthContext> = {}): AuthContext {
  return {
    userId: overrides.userId ?? '11111111-1111-4111-8111-111111111111',
    workspaceId: overrides.workspaceId ?? '22222222-2222-4222-8222-222222222222',
    workspaceType: 'personal',
    role: 'owner',
    authMode: 'dev',
    scopes: ['assets:read', 'assets:write', 'media:generate'],
    authMethod: 'session_cookie',
    entry: 'web',
    ...overrides,
  };
}

interface FakeMediaJobRecord {
  id: string;
  requestId: string;
  modality: string;
  model: string;
  prompt: string;
  references: unknown[];
  state: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  pollsRemaining: number;
  assetId: string;
  versionId: string;
}

export function createFakeMediaJobs(pollsBeforeComplete = 1): {
  port: Pick<MediaJobPort, 'submitGeneration' | 'getJob' | 'cancelJob'>;
  jobsById: Map<string, FakeMediaJobRecord>;
  submittedRequestIds: string[];
  cancelledJobIds: string[];
} {
  const jobsById = new Map<string, FakeMediaJobRecord>();
  const jobsByRequestId = new Map<string, FakeMediaJobRecord>();
  const submittedRequestIds: string[] = [];
  const cancelledJobIds: string[] = [];

  const serialize = (job: FakeMediaJobRecord) => ({
    job: {
      id: job.id,
      jobId: job.id,
      state: job.state,
      ...(job.state === 'running'
        ? {
            stage: 'generating',
            progress: 55,
          }
        : {}),
      ...(job.state === 'completed'
        ? {
            stage: 'completed',
            progress: 100,
            assetId: job.assetId,
            versionId: job.versionId,
            libraryAssets: [{ assetId: job.assetId, versionId: job.versionId }],
          }
        : {}),
    },
  });

  const port: Pick<MediaJobPort, 'submitGeneration' | 'getJob' | 'cancelJob'> = {
    async submitGeneration(_auth, input) {
      const requestId = String(input.requestId ?? randomUUID());
      submittedRequestIds.push(requestId);
      const existing = jobsByRequestId.get(requestId);
      if (existing) return serialize(existing);
      const id = `job_${jobsById.size + 1}`;
      const record: FakeMediaJobRecord = {
        id,
        requestId,
        modality: String(input.modality),
        model: String(input.model),
        prompt: String(input.prompt),
        references: Array.isArray(input.references) ? input.references : [],
        state: pollsBeforeComplete === 0 ? 'completed' : 'running',
        pollsRemaining: pollsBeforeComplete,
        assetId: `asset_${id}`,
        versionId: `ver_${id}`,
      };
      jobsById.set(id, record);
      jobsByRequestId.set(requestId, record);
      return serialize(record);
    },

    async getJob(_auth, jobId) {
      const job = jobsById.get(jobId);
      if (!job) throw new Error(`Unknown job ${jobId}`);
      if (job.state === 'running') {
        job.pollsRemaining -= 1;
        if (job.pollsRemaining <= 0) {
          job.state = 'completed';
        }
      }
      return serialize(job);
    },

    async cancelJob(_auth, jobId) {
      const job = jobsById.get(jobId);
      if (job) {
        job.state = 'cancelled';
        cancelledJobIds.push(jobId);
      }
      return { job: { id: jobId, state: 'cancelled' } };
    },
  };

  return { port, jobsById, submittedRequestIds, cancelledJobIds };
}

export function createMemoryStorage(): {
  storage: Pick<StoragePort, 'putObject' | 'getObjectBuffer'>;
  objects: Map<string, Buffer>;
} {
  const objects = new Map<string, Buffer>();
  return {
    objects,
    storage: {
      async putObject(key, body) {
        objects.set(key, Buffer.isBuffer(body) ? body : Buffer.from(String(body)));
      },
      async getObjectBuffer(key) {
        const found = objects.get(key);
        if (!found) throw new Error(`Missing storage key ${key}`);
        return found;
      },
    },
  };
}

export function mountTestApp(options: {
  authByHeader?: Record<string, AuthContext>;
  defaultAuth: AuthContext;
  pollsBeforeComplete?: number;
  listModels?: WorkflowAppRunnerDeps['listModels'];
  resolveProducts?: WorkflowAppRunnerDeps['resolveProducts'];
  concurrencyLimit?: number;
  readAssetBytes?: (input: { assetId: string; versionId: string }) => Promise<Buffer | null>;
}) {
  const store = createMemoryWorkflowAppsStore();
  const media = createFakeMediaJobs(options.pollsBeforeComplete ?? 1);
  const memStorage = createMemoryStorage();
  const concurrencyLimit = options.concurrencyLimit ?? 3;
  const readAssetBytes =
    options.readAssetBytes ?? (async ({ assetId }: { assetId: string }) => Buffer.from(`mp4-bytes-${assetId}`));

  const runner = new WorkflowAppRunner({
    store,
    mediaJobs: media.port,
    listModels: options.listModels,
    resolveProducts: options.resolveProducts,
    storage: memStorage.storage,
    readAssetBytes,
    concurrencyLimit,
    stitcher: {
      async stitchDramaAd({ workspaceId, runId, clips }) {
        const cleanStorageKey = `workspaces/${workspaceId}/workflow-apps/${runId}/clean.mp4`;
        const finalStorageKey = `workspaces/${workspaceId}/workflow-apps/${runId}/final.mp4`;
        const cleanBuf = Buffer.concat(clips.map((c) => c.buffer));
        const finalBuf = Buffer.concat([Buffer.from('SUBTITLED:'), cleanBuf]);
        await memStorage.storage.putObject(cleanStorageKey, cleanBuf, 'video/mp4', cleanBuf.byteLength);
        await memStorage.storage.putObject(finalStorageKey, finalBuf, 'video/mp4', finalBuf.byteLength);
        return {
          cleanStorageKey,
          cleanBytes: cleanBuf.byteLength,
          finalStorageKey,
          finalBytes: finalBuf.byteLength,
          usedFfmpeg: true,
        };
      },
    },
  });

  const app = new Hono();
  app.route(
    workflowAppsApiPath(),
    createWorkflowAppRoutes({
      store,
      runner,
      storage: memStorage.storage,
      readAssetBytes,
      concurrencyLimit,
      getAuth: (c) => {
        const key = c.req.header('x-test-actor');
        if (key && options.authByHeader?.[key]) return options.authByHeader[key];
        return options.defaultAuth;
      },
    }),
  );

  return { app, store, runner, media, memStorage };
}
