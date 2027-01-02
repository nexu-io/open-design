import { chatHeaders, type ChatSubmission } from '../../../shared/chat-submission';
import { getPrivateStorageEpoch, isCurrentPrivateStorageEpoch } from "../motion/swrCache";
import { MAX_ASSET_BYTES } from "../../../shared/asset-limits";
import { computeFileSha256 } from "../utils/streamingSha256";
import { studioApiFetch, studioProjectUrl } from "../utils/studioApiFetch";
import {
  MULTIPART_DEFAULT_PART_BYTES,
  MULTIPART_STORAGE_PREFIX,
  MULTIPART_THRESHOLD_BYTES,
  UPLOAD_COMMIT_MAX_WAIT_MS,
  abortUploadTicket,
  clearSavedMultipartSession,
  confirmUploadTicket,
  inferUploadMimeType,
  pollUploadConfirmation,
  probeMultipartResumeSession,
  readSavedMultipartSession,
  requestUploadTicket,
  uploadMultipartPartsResumable,
  uploadSingleToTicket,
  writeSavedMultipartSession,
  type CloudFileUploadProgress,
  type ConfirmUploadPayload,
  type MultipartPartsPayload,
  type PresignedTicketPayload,
} from "./cloudDirectUpload";

export {
  MULTIPART_DEFAULT_PART_BYTES,
  MULTIPART_THRESHOLD_BYTES,
  inferUploadMimeType,
  type CloudFileUploadProgress,
} from "./cloudDirectUpload";

/** Binary media & font extensions that MUST use S3 Presigned PUT / Multipart direct upload in cloud-diskless mode. */
const CLOUD_DIRECT_UPLOAD_EXT =
  /\.(?:mp4|mov|webm|m4v|mkv|avi|mp3|wav|m4a|aac|ogg|flac|png|jpe?g|webp|gif|avif|woff2|woff|ttf|otf|ttc)$/i;

export function isCloudDirectUploadFile(file: File): boolean {
  if (CLOUD_DIRECT_UPLOAD_EXT.test(file.name)) return true;
  const mime = (file.type || "").toLowerCase();
  if (mime === "image/svg+xml") return false;
  return mime.startsWith("video/") || mime.startsWith("audio/") || mime.startsWith("image/") || mime.startsWith("font/");
}

export function buildProjectUploadTargetPath(
  fileName: string,
  dir: string | undefined,
  existingPaths: ReadonlySet<string>,
): string {
  const baseName = (fileName.split(/[\\/]/).pop() || "asset.bin").replace(/[\x00-\x1f/\\]/g, "_").trim() || "asset.bin";
  const cleanedDir = (dir ?? "").replace(/^\/+|\/+$/g, "");
  const initial = cleanedDir ? `${cleanedDir}/${baseName}` : baseName;
  if (!existingPaths.has(initial)) return initial;

  const dotIndex = baseName.lastIndexOf(".");
  const stem = dotIndex > 0 ? baseName.slice(0, dotIndex) : baseName;
  const ext = dotIndex > 0 ? baseName.slice(dotIndex) : "";
  for (let n = 2; n < 1000; n += 1) {
    const candidateName = `${stem} (${n})${ext}`;
    const candidate = cleanedDir ? `${cleanedDir}/${candidateName}` : candidateName;
    if (!existingPaths.has(candidate)) return candidate;
  }
  return cleanedDir ? `${cleanedDir}/${stem}-${Date.now()}${ext}` : `${stem}-${Date.now()}${ext}`;
}

export interface CloudFileUploadResult {
  status: "imported" | "failed" | "unknown";
  path?: string;
  sha256?: string;
  instant?: boolean;
  resumed?: boolean;
  reason?: string;
  diagnostic?: string;
  category?: "too_large" | "unreadable" | "other";
}

export function projectUploadRejection(file: File): CloudFileUploadResult | undefined {
  if (file.size === 0) {
    return {
      status: "failed",
      reason: "This file is empty. Choose a file with content.",
      category: "unreadable",
    };
  }
  if (file.size > MAX_ASSET_BYTES) {
    return {
      status: "failed",
      reason: "Upload rejected: payload too large. Choose smaller files.",
      category: "too_large",
    };
  }
}

function multipartStorageKey(projectId: string, targetPath: string, file: File): string {
  return `${MULTIPART_STORAGE_PREFIX}${projectId}:${targetPath}:${file.name}:${file.size}:${file.lastModified}`;
}

async function waitForMediaCommitJob(
  projectId: string,
  uploadId: string,
  jobId: string | null | undefined,
  requestId: string,
  fileName: string,
  onProgress?: (update: CloudFileUploadProgress) => void,
  signal?: AbortSignal,
  ownerHeaders?: Record<string, string>,
): Promise<{ state: "completed" | "failed" | "timeout"; projectPath?: string; sha256?: string; error?: string }> {
  if (signal?.aborted) {
    return { state: "failed", error: "Upload cancelled" };
  }
  const maxWaitMs = UPLOAD_COMMIT_MAX_WAIT_MS;
  const deadline = Date.now() + maxWaitMs;

  if (jobId && typeof EventSource !== "undefined") {
    const sseOutcome = await new Promise<
      | { done: true; state: "completed" | "failed"; projectPath?: string; sha256?: string; error?: string }
      | { done: false }
    >((resolve) => {
      let settled = false;
      const es = new EventSource(studioProjectUrl(`/api/media-jobs/${encodeURIComponent(jobId)}/progress`, projectId));
      const cleanup = () => {
        window.clearTimeout(timeoutId);
        signal?.removeEventListener("abort", onAbort);
        es.close();
      };
      const finish = (
        res:
          | { done: true; state: "completed" | "failed"; projectPath?: string; sha256?: string; error?: string }
          | { done: false },
      ) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(res);
      };
      const onAbort = () => finish({ done: false });
      const timeoutId = window.setTimeout(() => finish({ done: false }), maxWaitMs);
      signal?.addEventListener("abort", onAbort, { once: true });

      es.addEventListener("progress", (evt) => {
        try {
          const data = JSON.parse((evt as MessageEvent).data) as {
            state?: string;
            stage?: string;
            progress?: number;
            result?: { projectPath?: string; sha256?: string } | null;
            error?: string | null;
          };
          if (typeof data.progress === "number") {
            onProgress?.({ phase: "processing", progress: data.progress, stage: data.stage });
          }
          if (data.state === "completed") {
            finish({
              done: true,
              state: "completed",
              projectPath: data.result?.projectPath,
              sha256: data.result?.sha256,
            });
          } else if (data.state === "failed" || data.state === "cancelled") {
            finish({
              done: true,
              state: "failed",
              error: data.error || "Media processing failed",
            });
          }
        } catch {
          // Ignore malformed SSE event.
        }
      });

      es.onerror = () => {
        finish({ done: false });
      };
    });

    if (sseOutcome.done) {
      return {
        state: sseOutcome.state,
        projectPath: sseOutcome.projectPath,
        sha256: sseOutcome.sha256,
        error: sseOutcome.error,
      };
    }
  }

  const poll = await pollUploadConfirmation({
    ownerHeaders,
    uploadId,
    body: { name: fileName, requestId },
    deadline,
    signal,
  });
  switch (poll.state) {
    case "cancelled":
      return { state: "failed", error: "Upload cancelled" };
    case "error":
      return {
        state: "failed",
        error: typeof poll.data.error === "string" ? poll.data.error : `Confirm failed (${poll.status})`,
      };
    case "committed":
      return {
        state: "completed",
        projectPath: poll.data.result?.projectPath,
        sha256: poll.data.result?.sha256,
      };
    case "failed":
      return {
        state: "failed",
        error: poll.data.result?.error || poll.data.error || "Upload processing failed",
      };
    default:
      return { state: "timeout" };
  }
}

/**
 * Upload one binary media/font file directly to S3:
 * 1. Computes constant-memory streaming SHA-256 to attempt same-workspace CAS instant commit ("秒传").
 * 2. Files < 50 MiB use single Presigned PUT with real-time XHR byte progress.
 * 3. Files >= 50 MiB use resumable S3 Multipart Upload (8 MiB parts, 3-way concurrency, localStorage resume).
 * Never falls back to `/api/projects/:id/upload` (K8s Ingress caps body size at 16m).
 */
export async function uploadCloudProjectFile(params: {
  submission?: ChatSubmission;
  projectId: string;
  file: File;
  targetPath: string;
  multipartThresholdBytes?: number;
  onProgress?: (update: CloudFileUploadProgress) => void;
  signal?: AbortSignal;
}): Promise<CloudFileUploadResult> {
  const {
    projectId,
    file,
    targetPath,
    multipartThresholdBytes = MULTIPART_THRESHOLD_BYTES,
    onProgress,
    signal,
  } = params;

  const rejection = projectUploadRejection(file);
  if (rejection) return rejection;
  const ownerHeaders = await chatHeaders(params.submission).catch(() => null);
  if (!ownerHeaders) return { status: "failed", reason: "Could not update account", category: "other" };
  if (signal?.aborted) return { status: "failed", reason: "Upload cancelled." };

  const requestId = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const mimeType = inferUploadMimeType(file);
  const shouldUseMultipart = file.size >= multipartThresholdBytes;
  const storageKey = multipartStorageKey(projectId, targetPath, file);
  const storageEpoch = getPrivateStorageEpoch();
  const currentStorageOwner = () => isCurrentPrivateStorageEpoch(storageEpoch);
  const clearResume = () => { if (currentStorageOwner()) clearSavedMultipartSession(storageKey); };

  // Step 0: Constant-memory streaming SHA-256 for same-workspace CAS instant dedupe ("秒传").
  let expectedSha256: string | undefined;
  try {
    expectedSha256 = await computeFileSha256(file, { signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return { status: "failed", reason: "Upload cancelled.", diagnostic: "Aborted during hashing" };
    }
    // Non-fatal: continue normal upload without instant dedupe if hashing fails.
  }

  // Step 1a: If multipart, try resuming an existing active session from localStorage first.
  let uploadId: string | undefined;
  let effectiveTargetPath = targetPath;
  let resumedSessionParts: MultipartPartsPayload | undefined;
  let multipartPartSize = MULTIPART_DEFAULT_PART_BYTES;
  let multipartTotalParts = Math.max(1, Math.ceil(file.size / multipartPartSize));
  let isMultipartMode = false;

  if (shouldUseMultipart) {
    const saved = currentStorageOwner() ? readSavedMultipartSession(storageKey) : null;
    if (saved && saved.targetPath) {
      const probe = await probeMultipartResumeSession(saved.uploadId, signal, ownerHeaders);
      if (probe.status === "aborted") {
        return { status: "failed", reason: "Upload cancelled.", diagnostic: "Aborted during multipart resume" };
      }
      if (probe.status === "resumable") {
        resumedSessionParts = probe.payload;
        uploadId = saved.uploadId;
        effectiveTargetPath = saved.targetPath;
        multipartPartSize = probe.payload.partSize ?? saved.partSize;
        multipartTotalParts = probe.payload.totalParts ?? saved.totalParts;
        isMultipartMode = true;
      } else if (probe.status === "invalid") {
        clearResume();
      }
    }
  }

  let ticketData: PresignedTicketPayload = {};
  if (!uploadId) {
    // Step 1b: Mint upload ticket (with same-workspace instant commit & optional multipart mode).
    let ticketRes: Awaited<ReturnType<typeof requestUploadTicket>>;
    try {
      ticketRes = await requestUploadTicket(
        {
          purpose: "project_asset",
          targetProjectId: projectId,
          targetPath,
          filename: file.name,
          mimeType,
          sizeBytes: file.size,
          ...(expectedSha256 ? { expectedSha256, allowInstantCommit: true } : {}),
          ...(shouldUseMultipart ? { multipart: true, partSize: MULTIPART_DEFAULT_PART_BYTES } : {}),
          requestId,
        },
        signal, ownerHeaders,
      );
    } catch (error) {
      return {
        status: "failed",
        reason: "Could not start upload. Check your connection and try again.",
        diagnostic: error instanceof Error ? `${error.name}: ${error.message}` : "Ticket request failed",
        category: "other",
      };
    }

    ticketData = ticketRes.data;
    if (!ticketRes.ok) {
      if (ticketRes.status === 413) {
        return {
          status: "failed",
          reason: "Upload rejected: payload too large. Choose smaller files.",
          diagnostic: `Ticket HTTP 413${ticketData.error ? `: ${ticketData.error}` : ""}`,
          category: "too_large",
        };
      }
      return {
        status: "failed",
        reason: ticketData.error || "The server rejected this upload before adding files. Choose the files again.",
        diagnostic: `Ticket HTTP ${ticketRes.status}${ticketData.error ? `: ${ticketData.error}` : ""}`,
        category: "other",
      };
    }

    // Instant same-workspace CAS commit hit ("秒传"): 0 bytes uploaded!
    if (ticketData.instantCommitted) {
      onProgress?.({ phase: "uploading", progress: 100 });
      onProgress?.({ phase: "processing", progress: 100, stage: "completed" });
      return {
        status: "imported",
        path: ticketData.projectPath || targetPath,
        sha256: ticketData.sha256 ?? expectedSha256,
        instant: true,
      };
    }

    uploadId = ticketData.uploadId ?? ticketData.ticketId;
    if (ticketData.mode === "multipart" && uploadId && ticketData.partSize && ticketData.totalParts) {
      isMultipartMode = true;
      multipartPartSize = ticketData.partSize;
      multipartTotalParts = ticketData.totalParts;
      if (currentStorageOwner()) writeSavedMultipartSession(storageKey, {
        uploadId,
        targetPath,
        partSize: multipartPartSize,
        totalParts: multipartTotalParts,
        expiresAt: ticketData.expiresAt ?? new Date(Date.now() + 900_000).toISOString(),
      });
    } else if (!uploadId || !ticketData.uploadUrl) {
      return {
        status: "failed",
        reason: "The server did not return an upload destination. Try again.",
        diagnostic: "Missing uploadId or uploadUrl from ticket response",
        category: "other",
      };
    }
  }

  // Step 2: Upload bytes directly to S3 (Multipart resumable OR single Presigned PUT).
  let resumed = false;
  if (isMultipartMode && uploadId) {
    onProgress?.({ phase: "uploading", progress: 0, stage: "uploading_parts" });
    const mpOutcome = await uploadMultipartPartsResumable({
      ownerHeaders,
      uploadId,
      file,
      partSize: multipartPartSize,
      totalParts: multipartTotalParts,
      initialPartsPayload: resumedSessionParts,
      onProgress,
      signal,
    });
    if (!mpOutcome.ok) {
      if (signal?.aborted) {
        clearResume();
        abortUploadTicket(uploadId);
      }
      return {
        status: "failed",
        reason: mpOutcome.reason,
        diagnostic: mpOutcome.diagnostic,
        category: mpOutcome.category ?? "other",
      };
    }
    resumed = mpOutcome.resumed;
    clearResume();
  } else {
    const putOutcome = await uploadSingleToTicket({ ticket: ticketData, file, mimeType, onProgress, signal });
    if (!putOutcome.ok) {
      return {
        status: "failed",
        reason: putOutcome.reason,
        diagnostic: putOutcome.diagnostic,
        category: putOutcome.category ?? "other",
      };
    }
  }

  // Step 3: Confirm upload & wait for worker-media CAS + PG commit.
  if (signal?.aborted) {
    return { status: "failed", reason: "Upload cancelled", category: "other" };
  }
  onProgress?.({ phase: "processing", progress: 10, stage: "probing" });
  let confirmRes: Awaited<ReturnType<typeof confirmUploadTicket>>;
  try {
    confirmRes = await confirmUploadTicket(
      uploadId!,
      {
        name: file.name,
        requestId,
        ...(expectedSha256 ? { expectedSha256 } : {}),
      },
      signal, ownerHeaders,
    );
  } catch (error) {
    return {
      status: "unknown",
      diagnostic: error instanceof Error ? `${error.name}: ${error.message}` : "Confirm request lost",
    };
  }

  const confirmData: ConfirmUploadPayload = confirmRes.data;
  if (!confirmRes.ok) {
    const knownRejection = confirmRes.status === 413 || confirmData.applied === false;
    return {
      status: knownRejection ? "failed" : "unknown",
      reason: confirmData.error || undefined,
      diagnostic: `Confirm HTTP ${confirmRes.status}${confirmData.error ? `: ${confirmData.error}` : ""}`,
      category: confirmRes.status === 413 ? "too_large" : "other",
    };
  }

  if (confirmData.state === "committed") {
    return {
      status: "imported",
      path: confirmData.result?.projectPath || effectiveTargetPath,
      sha256: confirmData.result?.sha256 ?? expectedSha256,
      resumed,
    };
  }
  if (confirmData.state === "failed") {
    return {
      status: "failed",
      reason: confirmData.result?.error || confirmData.error || "Cannot read this media file.",
      diagnostic: `Commit failed: ${confirmData.result?.error || confirmData.error || "unknown"}`,
      category: "unreadable",
    };
  }

  const outcome = await waitForMediaCommitJob(
    projectId,
    uploadId!,
    confirmData.jobId,
    requestId,
    file.name,
    onProgress,
    signal, ownerHeaders,
  );
  if (outcome.state === "completed") {
    return {
      status: "imported",
      path: outcome.projectPath || effectiveTargetPath,
      sha256: outcome.sha256 ?? expectedSha256,
      resumed,
    };
  }
  if (outcome.state === "failed") {
    return {
      status: "failed",
      reason: outcome.error || "Cannot read this media file.",
      diagnostic: `Media ingest failed: ${outcome.error || "unknown"}`,
      category: "unreadable",
    };
  }
  return {
    status: "unknown",
    diagnostic: "Timed out waiting for media commit confirmation",
  };
}
