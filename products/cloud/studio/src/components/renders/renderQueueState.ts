import type { RenderJob } from "./useRenderQueue";

export function isPendingRender(job: Pick<RenderJob, "status">): boolean {
  return job.status === "rendering" || job.status === "cancelling" || job.status === "unknown";
}

/**
 * Only confirmed active renders (`rendering` / `cancelling`) block editor work.
 * Disconnected, 404, or unconfirmed (`unknown`) attempts release the global
 * editor lock immediately; starting another export still rechecks server state first.
 */
export function blocksProjectWork(job: Pick<RenderJob, "status" | "workerActive">): boolean {
  return job.status === "rendering" || job.status === "cancelling";
}

/**
 * Whether an active job stops another export from starting. Cloud exports are
 * independent server tasks that queue on the render workers, so only an in-tab
 * browser render blocks a new one there; local hosts render one export at a time.
 */
export function blocksNewExport(
  job: Pick<RenderJob, "status" | "workerActive" | "browserLocal">,
  parallelServerExports: boolean,
): boolean {
  return blocksProjectWork(job) && (!parallelServerExports || job.browserLocal === true);
}

export function isInvalidProject(code: unknown): boolean {
  return code === "INVALID_PROJECT" || code === "invalid_project";
}

export function readRenderStatus(value: unknown, errorCode?: unknown): RenderJob["status"] | undefined {
  if (isInvalidProject(errorCode)) return "failed";
  return ["rendering", "cancelling", "unknown", "complete", "failed", "cancelled"].includes(String(value))
    ? value as RenderJob["status"] : undefined;
}

/** The asset library save of a cloud export, as `/api/projects/:id/renders` and `/motion-api/exports` report it. */
export interface RenderArchive {
  state: "queued" | "running" | "completed" | "failed";
  assetId?: string;
  versionId?: string;
  errorCode?: string;
  updatedAt: number;
}

export function readRenderArchive(value: unknown): RenderArchive | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const state = record.state;
  if (state !== "queued" && state !== "running" && state !== "completed" && state !== "failed") return undefined;
  return {
    state,
    ...(typeof record.assetId === "string" ? { assetId: record.assetId } : {}),
    ...(typeof record.versionId === "string" ? { versionId: record.versionId } : {}),
    ...(typeof record.errorCode === "string" ? { errorCode: record.errorCode } : {}),
    updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : Date.now(),
  };
}

export function serverRenderJobs(value: unknown): RenderJob[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(record => {
    if (!record || typeof record.id !== "string" || typeof record.filename !== "string") return [];
    // Old hosts only list finished files. New hosts provide their actual state.
    const status = readRenderStatus(record.status === undefined ? "complete" : record.status, record.errorCode) ?? "unknown";
    return [{
      id: record.id,
      nativeJobId: typeof record.nativeJobId === "string" ? record.nativeJobId : undefined,
      requestId: typeof record.requestId === "string" ? record.requestId : undefined,
      workerActive: typeof record.workerActive === "boolean" ? record.workerActive : undefined,
      filename: record.filename,
      createdAt: typeof record.createdAt === "number" ? record.createdAt : Date.now(),
      status,
      progress: typeof record.progress === "number" ? record.progress : status === "complete" ? 100 : 0,
      stage: typeof record.stage === "string" ? record.stage : undefined,
      errorCode: typeof record.errorCode === "string" ? record.errorCode : undefined,
      error: typeof record.error === "string" ? record.error : undefined,
      durationMs: typeof record.durationMs === "number" ? record.durationMs : undefined,
      lastCheckedAt: typeof record.lastCheckedAt === "number" ? record.lastCheckedAt : undefined,
      fileAvailable: typeof record.fileAvailable === "boolean" ? record.fileAvailable : undefined,
      settings: record.settings && typeof record.settings === "object" ? record.settings : undefined,
      // `archive: null` from the server means checked and never saved; an absent key means not reported.
      ...(record.archive === null ? { archive: null } : readRenderArchive(record.archive) ? { archive: readRenderArchive(record.archive) } : {}),
    }];
  });
}

/** Never associate attempts by their display name or output filename. */
export function mergeRenderJobs(previous: RenderJob[], incoming: RenderJob[]): RenderJob[] {
  const remaining = [...previous];
  const merged = incoming.map(job => {
    const index = remaining.findIndex(old => old.id === job.id || Boolean(old.requestId && old.requestId === job.requestId));
    if (index < 0) return job;
    const old = remaining.splice(index, 1)[0];
    // An older history response must not undo a terminal event received via SSE.
    if (!isPendingRender(old) && isPendingRender(job)) return old;
    return { ...old, ...job };
  });
  return [...remaining, ...merged];
}

export function mergeRenderHistory(previous: RenderJob[], incoming: RenderJob[], silent: boolean): RenderJob[] {
  // Archive polling may discover a result, but must not restart a paused progress subscription.
  const paused = new Set(previous.filter(job => job.progressPaused).map(job => job.id));
  if (!paused.size) return mergeRenderJobs(previous, incoming);
  const refreshed = incoming
    .filter(job => !silent || !paused.has(job.id) || !isPendingRender(job))
    .map(job => paused.has(job.id) ? { ...job, progressPaused: false, requestNotFound: false } : job);
  return mergeRenderJobs(previous, refreshed);
}
