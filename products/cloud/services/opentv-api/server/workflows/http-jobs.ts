import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import { projectArchiveExtension } from '../../../../packages/opentv-shared/asset-drop.ts';
import { eventBus } from '../events.ts';
import { withJobSignal } from '../child-processes.ts';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, createWriteStream, type ReadStream } from 'node:fs';
import { mkdtemp, readdir, rm, rmdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Context } from 'hono';
import { AgentImportError } from '../agents/turn-policy.ts';
import { AgentTurnError } from '../agents/turn-error.ts';
import { AgentTurnNotSavedError, SessionCanvasMismatchError, SessionProviderMismatchError, StaleAgentSelectionError, TurnInProgressError } from '../agents/runtime.ts';
import { AgentSettingsConflict } from '../agents/turn-decisions.ts';
import { MissingArchiveAssetsError } from '../projects/archive.ts';
import { CanvasRevisionConflictError } from '../projects/store.ts';
import { assetResponse } from '../asset-response.ts';
import type { WorkflowJob } from '../../../../packages/opentv-shared/types.ts';
import { MissingArkCredentialsError, MissingProviderCredentialsError, ModelUnavailableError, NoAccountModelError } from '../providers/store.ts';
import { OpenDesignMediaError, WorkspaceUnavailableError } from '../providers/opendesign.ts';
import { VideoPendingError, VideoRecoveryAccessError } from '../providers/errors.ts';
import { LinkError } from '../providers/link.ts';
import { NodeValidationError, type JobRetention, type WorkflowExecutor } from './executor.ts';

// Keep the public error details identical for ?wait=1 and polled jobs.
export function operationFailure(error: unknown): ({ status: 400 | 401 | 402 | 403 | 409 | 429 } & Record<string, unknown>) | undefined {
  if (error instanceof VideoPendingError) {
    return {
      status: 409, code: 'video_pending', taskId: error.taskId, timedOut: error.timedOut,
      ...(error.inputsChanged ? { inputsChanged: true, orderId: error.orderId, nodeId: error.nodeId } : {}),
    };
  }
  if (error instanceof VideoRecoveryAccessError) return { status: error.status, code: 'video_recovery_access' };
  if (error instanceof AgentTurnNotSavedError) return { status: 409, code: 'agent_turn_not_saved' };
  if (error instanceof AgentSettingsConflict) return { status: 409, code: 'agent_settings_conflict' };
  if (error instanceof StaleAgentSelectionError) return { status: 409, code: 'stale_agent_selection' };
  if (error instanceof MissingArchiveAssetsError) {
    return { status: 409, code: 'missing_archive_assets', missingAssets: error.missingAssets };
  }
  if (error instanceof CanvasRevisionConflictError) {
    return {
      status: 409, code: error.code,
      expectedRevision: error.expectedRevision, currentRevision: error.currentRevision,
    };
  }
  if (error instanceof SessionCanvasMismatchError) {
    return {
      status: 409, code: error.code, sessionId: error.sessionId,
      sessionCanvasId: error.sessionCanvasId, requestedCanvasId: error.requestedCanvasId,
    };
  }
  if (error instanceof SessionProviderMismatchError) return { status: 409, code: 'session_provider_mismatch' };
  if (error instanceof TurnInProgressError) return { status: 409 };
  if (error instanceof AgentImportError) return { status: 400, code: 'invalid_agent_import' };
  if (error instanceof AgentTurnError && (error.billing || error.linkStatus)) {
    const status = error.billing?.code === 'insufficient_balance' ? 402 : error.linkStatus === 403 ? 403 : 400;
    if (status === 403 && !error.billing) return { status, code: 'link_forbidden' };
    return { status, billing: error.billing };
  }
  if (error instanceof NodeValidationError) {
    return { status: 400, code: 'node_validation_error', ...(error.code ? { reason: error.code } : {}) };
  }
  if (error instanceof WorkspaceUnavailableError) return { status: 409, code: error.code };
  if (error instanceof MissingProviderCredentialsError) {
    return { status: 400, code: 'missing_provider_credentials',
      ...(error instanceof MissingArkCredentialsError && { providerId: 'volcengine-ark' }) };
  }
  if (error instanceof ModelUnavailableError) {
    return { status: 400, code: 'model_unavailable', modelId: error.modelId };
  }
  if (error instanceof NoAccountModelError) {
    return {
      status: 400,
      code: 'no_account_model_for_modality',
      modality: error.modality,
      ...(error.providerId ? { providerId: error.providerId } : {}),
      ...(error.providerName ? { providerName: error.providerName } : {}),
      ...(error.providerDisabled ? { providerDisabled: true } : {}),
    };
  }
  if (error instanceof LinkError) {
    if (error.status === 403 && !error.billing) return { status: 403, code: 'link_forbidden' };
    const status = error.billing?.code === 'insufficient_balance' ? 402 : error.status === 403 ? 403 : 400;
    return { status, billing: error.billing };
  }
  if (error instanceof OpenDesignMediaError) {
    if (error.status === 429) return { status: 429, code: error.limitCode };
    if (error.billing) {
      return {
        status: error.billing.code === 'tier_limit_exceeded' ? 403 : 402,
        billing: error.billing,
        ...(error.requiredUsd !== undefined ? { requiredUsd: error.requiredUsd } : {}),
      };
    }
    if (error.authExpired) return { status: 401, authExpired: true };
  }
}

export interface JobLimits extends JobRetention {
  concurrency?: number;
  resultBytes?: number;
  archiveBytes?: number;
  archiveCount?: number;
  tempRoot?: string;
}

interface Operation {
  jobId?: string;
  signal: AbortSignal;
  progress: (percent: number, message: string, cancellable?: boolean) => void;
}

type Submission = Pick<WorkflowJob, 'kind' | 'message' | 'cancellable'> &
  Partial<Pick<WorkflowJob, 'projectId' | 'canvasId' | 'nodeId'>>;
type Archive = { projectId: string; directory: string; filename: string; size: number };
const filePath = (directory: string) => path.join(directory, 'bundle.zip');

async function discard(directory: string) {
  await rm(filePath(directory), { force: true });
  await rmdir(directory);
}

// Do not remove another running sidecar's exports. The old directory format
// had no process ID, so only reclaim those after the previous retention window.
export async function cleanAbandonedExports(root = tmpdir()) {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const match = /^opentv-export-(?:(\d+)-)?[A-Za-z0-9]{6}$/.exec(entry.name);
    if (!entry.isDirectory() || !match) continue;
    const directory = path.join(root, entry.name);
    try {
      if (match[1]) {
        try {
          process.kill(Number(match[1]), 0);
          continue;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') continue;
        }
      } else if (Date.now() - (await stat(directory)).mtimeMs < 900_000) continue;
      await discard(directory);
    } catch {
      // Another sidecar may already have reclaimed the same file.
    }
  }
}

export function archiveDisposition(filename: string, projectId: string) {
  const safeFilename = filename.toWellFormed();
  const suffix = projectArchiveExtension(safeFilename);
  const ext = suffix ?? BRAND.internal.primaryArchiveExt;
  const asciiStem =
    safeFilename
      .slice(0, safeFilename.length - (suffix?.length ?? 0))
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '') || projectId;
  const asciiFilename = `${asciiStem}${ext}`;
  const encodedFilename = encodeURIComponent(safeFilename).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodedFilename}`;
}

export function downloadUrl(prefix: string, projectId: string, id: string) {
  return `${prefix}/jobs/${encodeURIComponent(id)}/download?projectId=${encodeURIComponent(projectId)}`;
}

function byteRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (start <= end && start < size) return { start, end };
}

// Only an individual, project-scoped read exposes results. The executor owns
// terminal retention for every caller, including MCP, child jobs and wait=1.
export class HttpJobs {
  private executor: WorkflowExecutor;
  private limits: JobLimits;
  private results = new Map<string, { result: unknown; size: number }>();
  private archives = new Map<string, Archive>();
  private active = new Set<AbortController>();
  private activeNodes = new Set<AbortController>();
  private archiveBytes = 0;
  private downloads = new Set<ReadStream>();
  private deleting = new Set<Promise<void>>();
  private closed = false;

  constructor(executor: WorkflowExecutor, limits: JobLimits = {}) {
    this.executor = executor;
    this.limits = limits;
    executor.onForget = id => {
      this.results.delete(id);
      const archive = this.archives.get(id);
      if (!archive) return;
      this.archives.delete(id);
      this.archiveBytes -= archive.size;
      const deletion = discard(archive.directory).catch(() => {}).finally(() => this.deleting.delete(deletion));
      this.deleting.add(deletion);
    };
  }

  get idleForUpdate() {
    return this.active.size === 0 &&
      !this.executor.listJobs().some(job => job.status === 'queued' || job.status === 'running');
  }

  result(job: WorkflowJob, prefix: string) {
    // The same job can be polled through either public mount.
    const archive = this.archives.get(job.id);
    if (archive && job.status === 'completed') {
      return { filename: archive.filename, downloadUrl: downloadUrl(prefix, archive.projectId, job.id) };
    }
    return this.results.get(job.id)?.result;
  }

  private save(job: WorkflowJob, result: unknown, optional = false) {
    const limit = this.limits.resultBytes ?? 64 * 1024 * 1024;
    const size = Buffer.byteLength(JSON.stringify(result));
    if (size > limit) {
      if (optional) return;
      throw new Error('Job result exceeds storage limit');
    }
    let used = size;
    for (const entry of this.results.values()) used += entry.size;
    for (const [id, entry] of this.results) {
      if (used <= limit) break;
      used -= entry.size;
      this.executor.forgetJob(id);
    }
    this.results.set(job.id, { result, size });
  }

  private hasCapacityFor(kind: WorkflowJob['kind']): boolean {
    if (this.closed) return false;
    if (this.limits.concurrency !== undefined) {
      return this.active.size < this.limits.concurrency;
    }
    if (kind === 'node') {
      return this.activeNodes.size < 24 && this.active.size < 32;
    }
    const nonNodeActive = this.active.size - this.activeNodes.size;
    return nonNodeActive < 8 && this.active.size < 32;
  }

  async run(
    c: Context, { dispose, exportOptions, ...spec }: Submission & { exportOptions?: object; dispose?: () => Promise<void> }, work: (operation: Operation) => Promise<unknown>, status: 200 | 201 = 200,
    prepareReceipt?: (signal: AbortSignal) => Promise<{ sessionId: string; messageId?: string }>,
  ) {
    if (!this.hasCapacityFor(spec.kind)) {
      await dispose?.();
      return c.json({ error: 'Job capacity reached' }, 429, { 'Retry-After': '2' });
    }
    const controller = new AbortController();
    this.active.add(controller);
    if (spec.kind === 'node') this.activeNodes.add(controller);
    if (c.req.query('wait') === '1') {
      // Synchronous exports do not submit a polled job. Report their lifetime
      // privately, without changing SSE or the response seen by legacy clients.
      const id = eventBus.onJobProgress && (spec.kind === 'stitch' || spec.kind === 'export') ? randomUUID() : undefined;
      const report = (status: WorkflowJob['status'], progress = 0) => {
        if (id) eventBus.onJobProgress?.({
          type: 'job:progress', timestamp: new Date().toISOString(),
          payload: { job: { id, status, progress } },
        });
      };
      try {
        report('running');
        const result = await withJobSignal(controller.signal, () => work({
          signal: controller.signal, progress: percent => report('running', percent),
        }));
        const response = result instanceof Response ? result : assetResponse(c, result, status);
        report(response.ok ? 'completed' : 'error');
        return response;
      } catch (error) {
        report(controller.signal.aborted ? 'cancelled' : 'error');
        throw error;
      } finally {
        this.active.delete(controller);
        this.activeNodes.delete(controller);
        await dispose?.();
      }
    }

    // Reserve capacity before starting a turn that needs an immediate SSE correlation ID.
    let receipt;
    try {
      if (prepareReceipt) receipt = await prepareReceipt(controller.signal);
    } catch (error) {
      this.active.delete(controller);
      this.activeNodes.delete(controller);
      await dispose?.();
      throw error;
    }
    const id = randomUUID();
    const queued = this.executor.submitJob({
      // Imports have no project yet. Give them a private, unlisted scope.
      projectId: spec.projectId ?? randomUUID(), canvasId: '', cancellable: false, ...spec,
      id, startedAt: new Date().toISOString(), status: 'queued', progress: 0,
    }, controller);
    setImmediate(() => void this.execute(queued, controller, work, exportOptions).finally(() => dispose?.().catch(() => {})));
    return c.json({ jobId: id, job: queued, ...receipt }, 202, { 'Cache-Control': 'no-store' });
  }

  private async execute(queued: WorkflowJob, controller: AbortController, work: (operation: Operation) => Promise<unknown>, exportOptions?: object) {
    const { id } = queued;
    const progress: Operation['progress'] = (percent, message, cancellable = queued.cancellable) => {
      this.executor.reportProgress(id, percent, message, cancellable);
    };
    try {
      controller.signal.throwIfAborted();
      if (queued.kind !== 'node' && queued.kind !== 'workflow') {
        progress(1, queued.message ?? queued.kind);
      }
      const value = await withJobSignal(controller.signal, () => work({ jobId: id, signal: controller.signal, progress }));
      controller.signal.throwIfAborted();
      const job = this.executor.settledJob(id)!;
      const completed: WorkflowJob = {
        ...job, status: 'completed', progress: 100, message: '已完成', finishedAt: new Date().toISOString(),
      };
      if (value && typeof value === 'object' && 'job' in value) {
        const returned = value.job as WorkflowJob;
        completed.message = returned.message;
        completed.totalCostUsd = returned.totalCostUsd;
        value.job = completed;
      }
      this.save(job, value);
      this.executor.finishJob(completed);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const failure = operationFailure(error);
      if (failure || exportOptions) this.save(queued, { ...failure, ...(exportOptions && { exportOptions }) }, true);
      // Start from the executor's final state. A pending order ends the local job:
      // it no longer waits for a video slot, and nothing else is in progress.
      const pending = error instanceof VideoPendingError && !controller.signal.aborted;
      this.executor.finishJob({
        ...this.executor.settledJob(id)!, status: controller.signal.aborted ? 'cancelled' : pending ? 'waiting' : 'error',
        queueReason: undefined, queueAhead: undefined, ...(pending ? { progress: 100 } : {}),
        message, error: error instanceof VideoPendingError ? undefined : message, finishedAt: new Date().toISOString(),
      });
    } finally {
      this.active.delete(controller);
      this.activeNodes.delete(controller);
      if (this.closed) this.executor.forgetJob(id);
    }
  }

  async archive(id: string, projectId: string, filename: string, stream: NodeJS.ReadableStream, signal: AbortSignal) {
    const directory = await mkdtemp(path.join(this.limits.tempRoot ?? tmpdir(), `opentv-export-${process.pid}-`));
    const limit = this.limits.archiveBytes ?? 2 * 1024 ** 3;
    let size = 0;
    // Charge chunks before writing so concurrent exports also share the quota.
    const reserve = (bytes: number) => {
      for (const oldId of this.archives.keys()) {
        if (this.archiveBytes + bytes <= limit) break;
        this.executor.forgetJob(oldId);
      }
      if (this.archiveBytes + bytes > limit) return false;
      size += bytes;
      this.archiveBytes += bytes;
      return true;
    };
    try {
      await pipeline(stream, new Transform({
        transform(chunk, _encoding, done) {
          done(reserve(chunk.length) ? null : new Error('Archive exceeds storage limit'), chunk);
        },
      }), createWriteStream(filePath(directory), { flags: 'wx', mode: 0o600 }), { signal });
      signal.throwIfAborted();
      while (this.archives.size >= Math.max(1, this.limits.archiveCount ?? 8)) {
        this.executor.forgetJob(this.archives.keys().next().value!);
      }
      this.archives.set(id, { directory, filename, projectId, size });
      return { filename };
    } catch (error) {
      this.archiveBytes -= size;
      await discard(directory).catch(() => {});
      throw error;
    }
  }

  async download(job: WorkflowJob, request: Request) {
    const archive = this.archives.get(job.id);
    if (!archive || job.projectId !== archive.projectId || job.status !== 'completed') {
      return new Response('Archive not found', { status: 404 });
    }
    const { size, directory, filename } = archive;
    const range = request.headers.get('range');
    const part = range ? byteRange(range, size) : undefined;
    const headers = new Headers({
      'Accept-Ranges': 'bytes',
      'Content-Type': 'application/zip',
      'Content-Disposition': archiveDisposition(filename, archive.projectId),
      'Cache-Control': 'private, no-store',
    });
    if (range && !part) {
      headers.set('Content-Range', `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }
    if (part) headers.set('Content-Range', `bytes ${part.start}-${part.end}/${size}`);
    headers.set('Content-Length', String(part ? part.end - part.start + 1 : size));
    const status = part ? 206 : 200;
    if (request.method === 'HEAD') return new Response(null, { status, headers });

    // Track the stream before the asynchronous open, including client disconnects.
    const stream = createReadStream(filePath(directory), part);
    this.downloads.add(stream);
    stream.once('close', () => this.downloads.delete(stream));
    try {
      await once(stream, 'open');
    } catch {
      return new Response('Archive not found', { status: 404 });
    }
    return new Response(Readable.toWeb(stream, { strategy: { highWaterMark: 2 } }) as ReadableStream, { status, headers });
  }

  private async closeDownloads() {
    // Socket close can precede the file descriptor closing on cancellation.
    // Windows cannot remove the archive directory until the final handle closes.
    await Promise.all([...this.downloads].map(stream => new Promise<void>(resolve => {
      stream.once('close', resolve);
      stream.destroy();
    })));
  }

  async close(stopped = Promise.resolve()) {
    this.closed = true;
    for (const controller of this.active) controller.abort();
    try {
      // Abort work immediately, but keep completed jobs available to accepted GETs
      // until HTTP drains and the last archive reader releases its handle.
      await this.executor.close(stopped.finally(() => this.closeDownloads()));
    } finally {
      await Promise.all(this.deleting);
    }
  }
}
