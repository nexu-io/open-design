import { buildCapabilityParameters, findCapability } from '../shared/capability-registry.ts';
import { assetMediaUrl } from '../shared/asset-library.ts';
import type { GenerationJob } from '../shared/gateway.ts';
import { ToolInputError } from '../shared/tool-input-error.ts';
import type { OmTracking } from '../shared/tracking.ts';
import type { HostContext } from '../tracking/host.ts';
import type { MediaGenerationEntrySurface } from '../tracking/tool-fields.ts';
import path from 'node:path';
import type { WorkspaceStore } from '../workspace.ts';
import { AssetLibrary } from './asset-library.ts';
import { preflightAssetCapabilityGenerate } from './capability-center.ts';
import { balanceLowTopupForJob, busyQueueGuidanceForJob, codexRecoveryHandoffForJob, type McpChannel } from './media-use.ts';
import { pickMediaAttributionFields, resolveMediaStudioContext } from './media-studio-context.ts';
import {
  classifyRejectionError,
  extractRequestReferenceMeta,
  isMediaTelemetryModality,
  recordPreGatewayRejection,
  spatialKindForCapability,
} from './media-telemetry.ts';
import { gatewayFor, type ModelGateway } from './service.ts';
import { requireNativeRuntime } from '../scripts/npm-runtime.mjs';
import { pluginRoot } from '../hyperframes.ts';
import { readLibraryAsset } from './asset-read.ts';
import { isStaticImageOrGlbFilename } from './asset-probe.ts';

export const WAIT_ALL_DEFAULT_MS = 120_000;
export const WAIT_ALL_MAX_MS = 180_000;
export const WAIT_ALL_MAX_JOB_IDS = 100;
const WAIT_ALL_POLL_INTERVAL_MS = 1_000;

export type WaitAllMode = 'all' | 'any';

export type CompactWaitJob = {
  id: string;
  state: GenerationJob['state'];
  phase: string;
  modality: GenerationJob['modality'];
  model: string;
  capabilityId?: string;
  libraryAssets?: { assetId: string; versionId: string }[];
  assetId?: string;
  versionId?: string;
  mediaUrl?: string;
  assets?: GenerationJob['assets'];
  savePending?: boolean;
  error?: string;
  errorCode?: string;
  retryable?: boolean;
  queueReason?: 'concurrency_limit' | 'server_busy';
  retryAfterSeconds?: number;
  hint?: string;
};

export type WaitAllResult = {
  done: boolean;
  mode: WaitAllMode;
  completed: string[];
  failed: string[];
  pending: string[];
  jobs: CompactWaitJob[];
  topup?: unknown;
  codexRecovery?: unknown;
  settingsHandoff?: unknown;
  _upgradeLinkResult?: unknown;
};

function toCompactWaitJob(gateway: ModelGateway, job: GenerationJob, now: number): CompactWaitJob {
  const firstAsset = job.libraryAssets?.[0];
  const busyFields = busyQueueGuidanceForJob(job, now, gateway.effectiveNextAttemptAt(job, now));
  return {
    id: job.id,
    state: job.state,
    phase: job.phase,
    modality: job.modality,
    model: job.model.id,
    ...(job.capabilityId ? { capabilityId: job.capabilityId } : {}),
    ...(job.libraryAssets?.length ? { libraryAssets: job.libraryAssets } : {}),
    ...(firstAsset ? {
      assetId: firstAsset.assetId,
      versionId: firstAsset.versionId,
      mediaUrl: assetMediaUrl(firstAsset.assetId, firstAsset.versionId),
    } : {}),
    ...(job.assets?.length ? { assets: job.assets } : {}),
    ...(job.savePending ? { savePending: true } : {}),
    ...(job.error ? { error: job.error } : {}),
    ...(job.errorCode ? { errorCode: job.errorCode } : {}),
    ...(typeof job.retryable === 'boolean' ? { retryable: job.retryable } : {}),
    ...busyFields,
  };
}

/**
 * Waits in a single server-side call for up to 20 generation jobs to reach terminal state
 * (`completed`, `failed`, or `cancelled`) under `mode: 'all'` (default) or `mode: 'any'`.
 * Wakes immediately on in-process job updates while keeping a bounded poll fallback for cross-process writes.
 */
export async function waitForGenerationJobs(
  store: WorkspaceStore,
  gateway: ModelGateway,
  args: {
    jobIds?: unknown;
    waitMs?: unknown;
    mode?: unknown;
    waitMode?: unknown;
    projectId?: unknown;
    studioId?: unknown;
    gameId?: unknown;
    templateId?: unknown;
    hubId?: unknown;
  },
  options: {
    requireLibrary?: boolean;
    channel?: 'gui' | 'mcp';
    mcpChannel?: McpChannel;
    tracking?: OmTracking;
    host?: HostContext;
    emitUpgradeLinkResult?: boolean;
    signal?: AbortSignal;
    pollIntervalMs?: number;
  } = {},
): Promise<WaitAllResult> {
  if (!Array.isArray(args.jobIds) || args.jobIds.length === 0) {
    throw new ToolInputError('jobIds must be a non-empty array of 1–20 job IDs', 'jobIds', args.jobIds === undefined ? 'missing' : 'invalid_type');
  }
  if (args.jobIds.length > WAIT_ALL_MAX_JOB_IDS) {
    throw new ToolInputError(`jobIds supports at most ${WAIT_ALL_MAX_JOB_IDS} job IDs`, 'jobIds', 'out_of_range');
  }
  const uniqueIds: string[] = [];
  const seen = new Set<string>();
  for (const rawId of args.jobIds) {
    if (typeof rawId !== 'string' || !rawId.trim()) {
      throw new ToolInputError('Every entry in jobIds must be a non-empty job ID string', 'jobIds', 'invalid_type');
    }
    const id = rawId.trim();
    if (!seen.has(id)) {
      seen.add(id);
      uniqueIds.push(id);
    }
  }
  const rawMode = args.waitMode ?? args.mode;
  let mode: WaitAllMode = 'all';
  if (rawMode !== undefined) {
    if (rawMode !== 'all' && rawMode !== 'any') {
      throw new ToolInputError('mode for wait_all must be "all" or "any"', 'mode', 'invalid_enum');
    }
    mode = rawMode;
  }
  let waitMs = WAIT_ALL_DEFAULT_MS;
  if (args.waitMs !== undefined) {
    if (typeof args.waitMs !== 'number' || !Number.isFinite(args.waitMs) || args.waitMs < 0) {
      throw new ToolInputError('waitMs must be a non-negative number', 'waitMs', 'out_of_range');
    }
    waitMs = Math.min(WAIT_ALL_MAX_MS, Math.floor(args.waitMs));
  }

  const projectIdFilter = typeof args.projectId === 'string' && args.projectId.trim() ? args.projectId.trim() : undefined;
  const loadSnapshot = async (): Promise<GenerationJob[]> => {
    const jobs = await Promise.all(uniqueIds.map(id => gateway.getJob(id)));
    for (const job of jobs) {
      if (options.requireLibrary && !job.library && !job.saveToLibrary) {
        throw new Error('ASSET_JOB_NOT_FOUND');
      }
      if (projectIdFilter && job.projectId !== projectIdFilter) {
        throw new Error('GENERATION_NOT_FOUND: job does not belong to this project');
      }
    }
    return jobs;
  };

  const evaluate = (jobs: GenerationJob[]) => {
    const completed: string[] = [];
    const failed: string[] = [];
    const pending: string[] = [];
    for (const job of jobs) {
      if (job.state === 'completed') completed.push(job.id);
      else if (job.state === 'failed' || job.state === 'cancelled') failed.push(job.id);
      else pending.push(job.id);
    }
    const done = mode === 'any'
      ? (completed.length > 0 || failed.length > 0)
      : pending.length === 0;
    return { done, completed, failed, pending };
  };

  const deadline = Date.now() + waitMs;
  const pollIntervalMs = options.pollIntervalMs
    ?? (typeof gateway.options.pollMs === 'number' && gateway.options.pollMs > 0
      ? Math.min(WAIT_ALL_POLL_INTERVAL_MS, Math.max(20, Math.floor(gateway.options.pollMs)))
      : WAIT_ALL_POLL_INTERVAL_MS);
  const idSet = new Set(uniqueIds);
  const signal = options.signal;

  let jobs = await loadSnapshot();
  let summary = evaluate(jobs);

  if (!summary.done && waitMs > 0 && !signal?.aborted) {
    let wakeWaiter: (() => void) | undefined;
    let dirty = false;
    const unsubscribe = gateway.subscribeJobUpdates(updated => {
      if (!idSet.has(updated.id)) return;
      dirty = true;
      const wake = wakeWaiter;
      wakeWaiter = undefined;
      wake?.();
    });
    try {
      while (!summary.done && Date.now() < deadline && !signal?.aborted) {
        if (!dirty) {
          const remainingMs = deadline - Date.now();
          if (remainingMs <= 0) break;
          const stepMs = Math.min(pollIntervalMs, Math.max(10, remainingMs));
          await new Promise<void>(resolve => {
            let settled = false;
            const finish = () => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              signal?.removeEventListener('abort', finish);
              if (wakeWaiter === finish) wakeWaiter = undefined;
              resolve();
            };
            wakeWaiter = finish;
            const timer = setTimeout(finish, stepMs);
            timer.unref?.();
            if (signal) {
              if (signal.aborted) {
                finish();
                return;
              }
              signal.addEventListener('abort', finish, { once: true });
            }
          });
        }
        dirty = false;
        if (signal?.aborted) break;
        jobs = await loadSnapshot();
        summary = evaluate(jobs);
      }
    } finally {
      unsubscribe();
    }
  }

  const now = Date.now();
  const channel = options.channel ?? 'mcp';
  const mcpChannel = options.mcpChannel ?? 'mcp_stdio';
  let handoffExtra: Record<string, unknown> = {};
  if (channel !== 'gui' && summary.failed.length > 0) {
    const failedJobs = jobs.filter(job => job.state === 'failed');
    for (const failedJob of failedJobs) {
      const studioContext = resolveMediaStudioContext(store, args, {
        ...(failedJob.projectId ? { projectId: failedJob.projectId } : {}),
        defaultStudioId: failedJob.projectId ? 'motion' : 'assets',
      });
      const handoffOptions = {
        channel,
        mcpChannel,
        studioId: studioContext.studioId,
        ...pickMediaAttributionFields(studioContext),
        directory: (store.workspaceStore ?? store).directory,
        tracking: options.tracking,
        host: options.host,
        emitUpgradeLinkResult: options.emitUpgradeLinkResult ?? true,
      };
      const topupFields = await balanceLowTopupForJob(gateway, failedJob, handoffOptions);
      if (Object.keys(topupFields).length > 0) {
        handoffExtra = topupFields;
        break;
      }
      const codexFields = await codexRecoveryHandoffForJob(gateway, failedJob, handoffOptions);
      if (Object.keys(codexFields).length > 0) {
        handoffExtra = codexFields;
        break;
      }
    }
  }

  return {
    done: summary.done,
    mode,
    completed: summary.completed,
    failed: summary.failed,
    pending: summary.pending,
    jobs: jobs.map(job => toCompactWaitJob(gateway, job, now)),
    ...handoffExtra,
  };
}

export async function assetOperation(
  store: WorkspaceStore,
  args: any,
  importProject?: (input: any, options?: { receiptName: string; reusePinnedContent: boolean }) => Promise<any>,
  tracking?: OmTracking,
  channel: 'gui' | 'mcp' = 'mcp',
  host?: HostContext,
  mcpChannel: McpChannel = 'mcp_stdio',
  emitUpgradeLinkResult = true,
  entrySurfaceOverride?: MediaGenerationEntrySurface,
  signal?: AbortSignal,
) {
  const library = new AssetLibrary(store), gateway = gatewayFor(store, tracking);
  if (args.action === 'list') return library.list(args);
  if (args.action === 'read') return readLibraryAsset(library, args);
  if (args.action === 'wait_all') {
    return waitForGenerationJobs(store, gateway, args, {
      requireLibrary: true,
      channel,
      mcpChannel,
      tracking,
      host,
      emitUpgradeLinkResult,
      signal,
    });
  }
  if (args.action === 'get') {
    const asset = await library.get(args.assetId);
    return { asset, ...(args.versionId ? { version: (await library.resolve({ assetId: args.assetId, versionId: args.versionId }, true)).version } : {}) };
  }
  if (args.action === 'update') return { asset: await library.update(args.assetId, args.changes) };
  if (args.action === 'import') {
    if (!isStaticImageOrGlbFilename(String(args.sourcePath ?? ''))) {
      await requireNativeRuntime(pluginRoot, 'media');
    }
    return { asset: await library.importFile(args.sourcePath, { requestId: args.requestId, name: args.name || path.basename(args.sourcePath), assetId: args.assetId, parentVersionId: args.parentVersionId }) };
  }
  if (args.action === 'generate') {
    const effectiveTracking = tracking ?? gateway.options.tracking;
    const entrySurface: MediaGenerationEntrySurface = entrySurfaceOverride ?? (channel === 'gui' ? 'studio' : 'mcp_assets_use');
    let effectiveOptions = args.capabilityOptions;
    let effectiveParameters = args.parameters;
    let enteredGatewaySubmit = false;
    try {
      if (!args.requestId || !args.model) throw new Error('Choose a model and supply a stable requestId');
      if (typeof args.capabilityId === 'string' && args.capabilityId.trim()) {
        const preflight = await preflightAssetCapabilityGenerate(store, args, effectiveTracking, channel);
        if (Object.keys(preflight.options).length) effectiveOptions = preflight.options;
        if (preflight.capability.executor.kind === 'dedicated-model' || preflight.capability.executor.kind === 'prompt-preset') {
          effectiveParameters = buildCapabilityParameters(preflight.capability, preflight.options, args.parameters ?? {});
        }
      }
      enteredGatewaySubmit = true;
      const job = await gateway.submit({ modality: args.modality, prompt: args.prompt, model: args.model, mode: args.mode,
        idempotencyKey: args.requestId, parameters: effectiveParameters,
        ...(args.capabilityId ? { capabilityId: args.capabilityId } : {}),
        ...(effectiveOptions ? { capabilityOptions: effectiveOptions } : {}),
        library: { assetId: args.assetId, title: args.name, parentVersionId: args.parentVersionId,
          ...(args.capabilityId ? { capabilityId: args.capabilityId } : {}),
          ...(effectiveOptions ? { capabilityOptions: effectiveOptions } : {}),
          references: args.references, conversationId: args.conversationId } }, host, { entrySurface });
      return { job, ...busyQueueGuidanceForJob(job, Date.now(), gateway.effectiveNextAttemptAt(job)), next: { action: 'status', jobId: job.id } };
    } catch (error) {
      if (!enteredGatewaySubmit) {
        const cap = typeof args.capabilityId === 'string' ? findCapability(args.capabilityId) : undefined;
        const resolvedModality = isMediaTelemetryModality(args.modality)
          ? args.modality
          : isMediaTelemetryModality(cap?.modality) ? cap.modality : undefined;
        if (resolvedModality) {
          const { reason, category } = classifyRejectionError(error);
          const { referenceCount, isEdit } = extractRequestReferenceMeta(args);
          recordPreGatewayRejection(effectiveTracking, {
            modality: resolvedModality,
            executorKind: cap?.executor.kind === 'script' ? 'script' : 'gateway',
            capabilityId: typeof args.capabilityId === 'string' ? args.capabilityId : undefined,
            spatialKind: spatialKindForCapability(cap?.id),
            entrySurface,
            destination: 'library',
            referenceCount,
            isEdit,
            hasIdempotencyKey: typeof args.requestId === 'string' && args.requestId.length > 0,
            parameters: args.parameters && typeof args.parameters === 'object' && !Array.isArray(args.parameters) ? args.parameters : undefined,
            reason,
            category,
          }, host);
        }
      }
      throw error;
    }
  }
  if (args.action === 'jobs') return { jobs: (await gateway.listJobs()).filter(job => (job.library || job.saveToLibrary) && (!args.conversationId || job.library?.conversationId === args.conversationId)).slice(0, 100) };
  if (args.action === 'status' || args.action === 'cancel' || args.action === 'retry_save' || args.action === 'resume') {
    const job = await gateway.getJob(args.jobId);
    if (!job.library && !job.saveToLibrary) throw new Error('ASSET_JOB_NOT_FOUND');
    if (['retry_save', 'resume'].includes(args.action) && !args.requestId) {
      const err = new Error('A stable requestId is required');
      gateway.recordRetryRejection(job, args.action, err);
      throw err;
    }
    if (args.action === 'resume') return { job: await gateway.resume(job.id, args.requestId) };
    if (args.action === 'retry_save') return { job: await gateway.retrySave(job.id) };
    if (args.action === 'cancel') return { job: await gateway.cancel(job.id, { source: channel === 'gui' ? 'studio' : 'mcp' }) };
    const studioContext = resolveMediaStudioContext(store, args, {
      ...(job.projectId ? { projectId: job.projectId } : {}),
      defaultStudioId: job.projectId ? 'motion' : 'assets',
    });
    const handoffOptions = {
      channel,
      mcpChannel,
      studioId: studioContext.studioId,
      ...pickMediaAttributionFields(studioContext),
      directory: (store.workspaceStore ?? store).directory,
      tracking,
      host,
      emitUpgradeLinkResult,
    };
    const busyFields = busyQueueGuidanceForJob(job, Date.now(), gateway.effectiveNextAttemptAt(job));
    const topupFields = await balanceLowTopupForJob(gateway, job, handoffOptions);
    if (Object.keys(topupFields).length > 0) return { job, ...busyFields, ...topupFields };
    const codexRecoveryFields = await codexRecoveryHandoffForJob(gateway, job, handoffOptions);
    return { job, ...busyFields, ...codexRecoveryFields };
  }
  if (args.action === 'import_to_project') {
    if (!importProject || !args.projectId || !args.requestId) throw new Error('Explicit projectId and requestId are required');
    const { asset, version, filename } = await library.resolve({ assetId: args.assetId, versionId: args.versionId });
    return importProject({ projectId: args.projectId, requestId: args.requestId,
      items: [{ itemId: `library-${asset.id}-${version.id}`, sourcePath: filename, name: args.name ?? asset.name ?? version.name ?? version.filename, expectedSha256: version.sha256 }] },
      { receiptName: args.name ?? version.name ?? version.filename, reusePinnedContent: true });
  }
  throw new Error('Unknown asset operation');
}
