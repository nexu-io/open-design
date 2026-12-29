import { buildProjectApiPath } from "../../utils/projectRouting";
import { resolvePreviewRelative } from "../../utils/previewRelativePath";
import { authoredSrcPath, resolveMediaPreviewUrl } from "./thumbnailUtils";
import type { TimelineElement } from "../store/timelineElement";
import { parseAutomation, VOLUME_TARGET } from "@hyperframes/core/audio-automation";
import type { TimelineEditOutcome } from "../../hooks/timelineEditPermission";
import { mediaJobProgressUrl } from "../../components/studioMediaJobs";
import { studioApiFetch } from "../../utils/studioApiFetch";

export interface NormalizePlan {
  targetLufs: number;
  projectedLufs: number;
  volume: number;
  changeDb: number;
  limitedBy: "gain-ceiling" | "true-peak" | null;
}

export function clipHasSound(el: TimelineElement): boolean {
  if (el.tag === "audio") return true;
  return el.tag === "video" && el.hasAudio === true && el.muted !== true;
}

export const VOLUME_LANE_REFUSAL =
  "This clip's volume is automated. Remove its volume automation to normalize it.";

export function volumeLaneOwnsGain(el: TimelineElement): boolean {
  if (!el.automation) return false;
  try {
    return parseAutomation(el.automation).lanes.some(
      (lane) => lane.target === VOLUME_TARGET && lane.points.length > 0,
    );
  } catch {
    return false;
  }
}

export class TimelineSaveError extends Error {}

export function throwUnlessSaved(outcome: TimelineEditOutcome | void): void {
  if (outcome && outcome.status !== "saved") throw new TimelineSaveError(outcome.reason);
}

export function normalizeRequestBody(el: TimelineElement, projectRelativeSrc: string) {
  return {
    id: el.domId ?? el.id,
    src: projectRelativeSrc,
    mediaStart: el.playbackStart ?? 0,
    duration: el.duration > 0 ? el.duration : undefined,
    playbackRate: el.playbackRate ?? 1,
    volume: el.volume ?? 1,
  };
}

const signedDb = (db: number) => `${db >= 0 ? "+" : "−"}${Math.abs(db).toFixed(1)} dB`;
const lufsText = (lufs: number) => `${lufs < 0 ? "−" : ""}${Math.abs(lufs).toFixed(1).replace(/\.0$/, "")} LUFS`;

/** Compare the plan, not its rounded display value. Allow only floating-point noise. */
export const reachesLoudnessTarget = (plan: NormalizePlan): boolean =>
  Math.abs(plan.projectedLufs - plan.targetLufs) < 1e-6;

export function normalizeToastText(plan: NormalizePlan): string {
  const result = `Estimated loudness: ${lufsText(plan.projectedLufs)} (${signedDb(plan.changeDb)})`;
  if (reachesLoudnessTarget(plan)) return `${result}.`;
  if (plan.limitedBy === "gain-ceiling") return `${result}; gain limit prevents reaching target.`;
  if (plan.limitedBy === "true-peak") return `${result}; peak protection prevents reaching target.`;
  return `${result}; target not reached.`;
}

type ClipWindow = { mediaStart: number; duration: number | null; playbackRate: number; volume: number };

function isNormalizePlan(value: unknown, expected?: ClipWindow): value is NormalizePlan {
  if (typeof value !== "object" || value === null) return false;
  const measured = Reflect.get(value, "clip");
  if (expected && !Object.entries(expected).every(([key, v]) => measured?.[key] === v)) return false;
  return ["targetLufs", "projectedLufs", "volume", "changeDb"].every(
    (key) => typeof Reflect.get(value, key) === "number" && Number.isFinite(Reflect.get(value, key)),
  ) && [null, "gain-ceiling", "true-peak"].includes(Reflect.get(value, "limitedBy"));
}

function waitForPlan(projectId: string, jobId: string, signal: AbortSignal, clip: ClipWindow, started: number): Promise<NormalizePlan> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const url = mediaJobProgressUrl(jobId, projectId);
    let events: EventSource | undefined;
    let refresh: ReturnType<typeof setTimeout> | undefined;
    const disconnect = () => {
      clearTimeout(refresh);
      if (!events) return;
      events.onerror = null;
      events.removeEventListener("progress", progress);
      events.close();
      events = undefined;
    };
    // Re-read the persisted snapshot even if a missed terminal event leaves a healthy stream.
    const reconnect = () => {
      disconnect();
      if (document.hidden) return;
      events = new EventSource(url);
      events.onerror = () => { if (events?.readyState === EventSource.CLOSED) finish(); };
      events.addEventListener("progress", progress);
      // Leave three seconds for the final snapshot before the dialog's 120s timeout.
      const remaining = Math.ceil(117_000 - (performance.now() - started));
      if (remaining > 0) refresh = setTimeout(reconnect, Math.min(15_000, remaining));
    };
    const finish = (plan?: NormalizePlan, reason?: unknown) => {
      document.removeEventListener("visibilitychange", reconnect);
      disconnect();
      signal.removeEventListener("abort", abort);
      if (plan) resolve(plan);
      else {
        // Never expose arbitrary worker output, which can include file paths or FFmpeg stderr.
        const safeReasons = new Set(["FFmpeg did not report integrated loudness for this audio stream"]);
        reject(new Error(typeof reason === "string" && safeReasons.has(reason) ? reason : "Could not measure this clip"));
      }
    };
    const abort = () => finish();
    reconnect();
    document.addEventListener("visibilitychange", reconnect);
    signal.addEventListener("abort", abort, { once: true });
    function progress(event: Event) {
      try {
        const { state, result, error } = JSON.parse((event as MessageEvent).data);
        if (state === "completed") finish(isNormalizePlan(result, clip) ? result : undefined);
        else if (state === "failed") finish(undefined, error);
        else if (state === "cancelled") finish();
      } catch {
        finish();
      }
    }
  });
}

export async function requestNormalizePlan(
  projectId: string,
  el: TimelineElement,
  fetchImpl: typeof studioApiFetch = studioApiFetch,
  cloudSignal?: AbortSignal,
): Promise<NormalizePlan> {
  const origin = window.location.origin;
  const relative = resolvePreviewRelative(
    resolveMediaPreviewUrl(authoredSrcPath(el.src ?? ""), projectId, origin),
    projectId,
    origin,
  );
  if (!relative) throw new Error("Only project media can be normalized");
  const request = normalizeRequestBody(el, relative);
  const { mediaStart, duration, playbackRate, volume } = request;
  const clip = cloudSignal ? { mediaStart, duration: duration ?? null, playbackRate, volume } : undefined;
  const started = performance.now();
  const res = await fetchImpl(buildProjectApiPath(projectId, "/loudness/normalize"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: cloudSignal,
    body: JSON.stringify(clip ? { sourcePath: relative, clip } : request),
  });
  const body: unknown = await res.json().catch(() => null);
  if (cloudSignal && clip && res.status === 202 && body && typeof body === "object") {
    const jobId = Reflect.get(body, "jobId");
    if (typeof jobId === "string" && jobId) return waitForPlan(projectId, jobId, cloudSignal, clip, started);
  }
  const plan = typeof body === "object" && body !== null ? Reflect.get(body, "plan") : null;
  if (res.ok && isNormalizePlan(plan, clip)) return plan;
  const error = typeof body === "object" && body !== null ? Reflect.get(body, "error") : null;
  throw new Error(typeof error === "string" ? error : "Could not measure this clip");
}
