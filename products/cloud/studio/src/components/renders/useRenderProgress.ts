import { useCallback, useEffect, useRef } from "react";
import { apiUrl } from "../../../../shared/api-paths";
import { getCachedCloudDisklessMode } from "../../utils/cloudRuntime";
import { buildProjectApiPath } from "../../utils/projectRouting";
import { studioApiFetch, studioProjectUrl } from "../../utils/studioApiFetch";
import type { RenderJob } from "./useRenderQueue";
import { isPendingRender, readRenderArchive, readRenderStatus } from "./renderQueueState";

type UpdateJobs = (update: (jobs: RenderJob[]) => RenderJob[]) => void;
type Snapshot = Partial<RenderJob> & { message?: string };
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000];

// One default server keepalive interval distinguishes a stable stream from a replay followed by a drop.
const STABLE_STREAM_MS = 20_000;

function sameProgress(previous: Snapshot, next: Snapshot) {
  return previous.status === next.status && previous.progress === next.progress
    && (previous.stage ?? previous.message) === (next.stage ?? next.message);
}

function watching(job: RenderJob) {
  return job.status === "rendering" || job.status === "cancelling";
}

function mergeProgress(old: RenderJob, data: Snapshot): RenderJob {
  const status = readRenderStatus(data.status, data.errorCode);
  return {
    ...old,
    filename: typeof data.filename === "string" && data.filename ? data.filename : old.filename,
    status: old.status === "cancelling" && status === "rendering" ? "cancelling" : status ?? old.status,
    progress: typeof data.progress === "number" ? data.progress : old.progress,
    stage: data.stage ?? data.message ?? old.stage,
    errorCode: data.errorCode,
    error: data.error,
    lastCheckedAt: Date.now(),
    durationMs: status === "complete" ? data.durationMs ?? Date.now() - old.createdAt : old.durationMs,
    fileAvailable: typeof data.fileAvailable === "boolean" ? data.fileAvailable : old.fileAvailable,
    workerActive: typeof data.workerActive === "boolean" ? data.workerActive : old.workerActive,
    ...("archive" in data ? { archive: readRenderArchive(data.archive) ?? null } : {}),
  };
}

// EventSource hides the HTTP status. Local hosts expose attempts through project history only.
async function checkProgress(projectId: string, nativeId: string, signal: AbortSignal): Promise<Snapshot | number | undefined> {
  const cloud = getCachedCloudDisklessMode();
  const url = cloud ? apiUrl(`exports/${encodeURIComponent(nativeId)}`) : buildProjectApiPath(projectId, "/renders");
  const response = await studioApiFetch(url, { signal, cache: "no-store" });
  if ([401, 403, 404].includes(response.status)) return response.status;
  if (!response.ok) return;
  const data = await response.json();
  if (!cloud) {
    const jobs: Snapshot[] = Array.isArray(data.renders) ? data.renders : [];
    return jobs.find(job => job.nativeJobId === nativeId || job.id === nativeId);
  }

  const job = data.job;
  if (job?.id !== nativeId) return;
  const status = readRenderStatus(job.state === "completed" ? "complete" : job.state, job.errorCode);
  if (!status || isPendingRender({ status })) return;
  return {
    status, filename: job.outputName, progress: job.progress, stage: job.stage,
    durationMs: job.durationMs, errorCode: job.errorCode, error: job.errorMessage ?? undefined, workerActive: false,
    fileAvailable: status === "complete" && Boolean(job.s3Key), archive: job.archive ?? null,
  };
}

function watchProgress(projectId: string, id: string, nativeId: string, updateJobs: UpdateJobs) {
  const url = studioProjectUrl(`/api/render/${encodeURIComponent(nativeId)}/progress`, projectId);
  let stream: EventSource | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let probe: AbortController | undefined;
  let retries = 0;
  let baseline: Snapshot | undefined;

  function stop() {
    stream?.close();
    stream = undefined;
    clearTimeout(timer);
    probe?.abort();
  }

  function update(change: (job: RenderJob) => RenderJob) {
    updateJobs(previous => previous.map(job =>
      job.id === id && job.nativeJobId === nativeId && watching(job) ? change(job) : job));
  }

  function manualCheck(missing = false) {
    stop();
    update(job => ({
      ...job, status: "unknown", progressPaused: true, workerActive: missing ? false : undefined, requestNotFound: missing,
      lastCheckedAt: Date.now(), error: "Progress connection lost. Check the original export.",
    }));
  }

  function apply(data: Snapshot) {
    const status = readRenderStatus(data.status, data.errorCode);
    if (status && status !== "rendering" && status !== "cancelling") stop();
    update(job => mergeProgress(job, data));
  }

  async function recover() {
    const controller = new AbortController();
    probe = controller;
    const delay = RETRY_DELAYS_MS[retries++];
    // A stalled status lookup must not block reconnection or the final manual check.
    timer = delay === undefined
      ? setTimeout(() => manualCheck(), 5_000)
      : setTimeout(connect, delay + Math.floor(Math.random() * 250));
    // fail-open: a failed status lookup leaves the scheduled retry or manual check in place.
    const result = await checkProgress(projectId, nativeId, controller.signal).catch(() => undefined);
    if (controller.signal.aborted) return;
    if (typeof result === "number") return manualCheck(result === 404);
    if (result?.status === "complete" || result?.status === "failed" || result?.status === "cancelled") return apply(result);
    if (delay === undefined) manualCheck();
  }

  function connect() {
    probe?.abort();
    const source = new EventSource(url);
    stream = source;
    let firstProgressAt: number | undefined;
    source.addEventListener("progress", event => {
      if (stream !== source) return;
      try {
        const data = JSON.parse(event.data);
        if (!data || typeof data !== "object") return;
        // Local Studio repeats the same snapshot every 500 ms, even when the render stalls.
        firstProgressAt ??= Date.now();
        if (!baseline || !sameProgress(baseline, data)) {
          baseline = data;
          retries = 0;
        }
        apply(data);
      } catch { /* A malformed progress event is not an execution result. */ }
    });
    source.onerror = () => {
      if (stream !== source) return;
      source.close();
      stream = undefined;
      if (firstProgressAt !== undefined && Date.now() - firstProgressAt >= STABLE_STREAM_MS) retries = 0;
      void recover();
    };
  }

  connect();
  return stop;
}

export function useRenderProgress(projectId: string | null, jobs: RenderJob[], updateJobs: UpdateJobs) {
  const watchers = useRef(new Map<string, () => void>());
  const closeProgress = useCallback((id?: string) => {
    if (id) {
      watchers.current.get(id)?.();
      watchers.current.delete(id);
    } else {
      for (const stop of watchers.current.values()) stop();
      watchers.current.clear();
    }
  }, []);

  useEffect(() => () => closeProgress(), [projectId, closeProgress]);

  useEffect(() => {
    const active = new Set(jobs.filter(watching).map(job => job.id));
    for (const id of watchers.current.keys()) if (!active.has(id)) closeProgress(id);
    if (!projectId) return;
    for (const job of jobs) {
      if (!active.has(job.id) || !job.nativeJobId || watchers.current.has(job.id)) continue;
      watchers.current.set(job.id, watchProgress(projectId, job.id, job.nativeJobId, updateJobs));
    }
  }, [projectId, jobs, updateJobs, closeProgress]);

  return closeProgress;
}
