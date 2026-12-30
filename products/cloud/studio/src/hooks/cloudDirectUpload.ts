import { isVerifyingPrivateOwner } from '../motion/swrCache';
import { studioApiFetch } from "../utils/studioApiFetch";

/**
 * Shared cloud direct-upload primitives for the upload-ticket API
 * (`/motion-api/assets/uploads/*`): ticket minting, presigned single PUT,
 * resumable S3 multipart transfer and idempotent confirm polling.
 * Project file uploads and library asset uploads compose these steps.
 */

/** Files >= 50 MiB automatically switch from single Presigned PUT to resumable S3 Multipart Upload. */
export const MULTIPART_THRESHOLD_BYTES = 50 * 1024 * 1024;
export const MULTIPART_DEFAULT_PART_BYTES = 8 * 1024 * 1024;
export const MULTIPART_STORAGE_PREFIX = "om:multipart:v1:";
const MULTIPART_PART_CONCURRENCY = 3;
const MULTIPART_PART_MAX_RETRIES = 3;
/** Upper bound for waiting on a confirmed upload to be committed by the media worker. */
export const UPLOAD_COMMIT_MAX_WAIT_MS = 300_000;

export interface SavedMultipartSession {
  uploadId: string;
  requestId?: string;
  targetPath?: string;
  partSize: number;
  totalParts: number;
  expiresAt: string;
}

export function readSavedMultipartSession(key: string): SavedMultipartSession | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedMultipartSession>;
    if (
      typeof parsed.uploadId !== "string" ||
      !parsed.uploadId ||
      typeof parsed.partSize !== "number" ||
      !Number.isFinite(parsed.partSize) ||
      parsed.partSize <= 0 ||
      typeof parsed.totalParts !== "number" ||
      !Number.isFinite(parsed.totalParts) ||
      parsed.totalParts < 1 ||
      typeof parsed.expiresAt !== "string" ||
      (parsed.requestId !== undefined && typeof parsed.requestId !== "string") ||
      (parsed.targetPath !== undefined && typeof parsed.targetPath !== "string")
    ) {
      return null;
    }
    const expiresAtMs = Date.parse(parsed.expiresAt);
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now() + 30_000) {
      window.localStorage.removeItem(key);
      return null;
    }
    return parsed as SavedMultipartSession;
  } catch {
    return null;
  }
}

export function writeSavedMultipartSession(key: string, session: SavedMultipartSession): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(key, JSON.stringify(session));
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function clearSavedMultipartSession(key: string): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage errors.
  }
}

export type ProbeMultipartResumeResult =
  | { status: "resumable"; payload: MultipartPartsPayload }
  | { status: "invalid" }
  | { status: "unreachable" }
  | { status: "aborted" };

/**
 * Probe whether a persisted multipart upload ticket is still active on the server and
 * fetch its already-uploaded part list + initial batch of presigned part URLs.
 */
export async function probeMultipartResumeSession(
  uploadId: string,
  signal?: AbortSignal,
  ownerHeaders?: Record<string, string>,
): Promise<ProbeMultipartResumeResult> {
  if (signal?.aborted) return { status: "aborted" };
  try {
    const res = await studioApiFetch(
      `/motion-api/assets/uploads/${encodeURIComponent(uploadId)}/parts`,
      {
        method: "POST",
        headers: { ...checkedUploadHeaders(ownerHeaders), "Content-Type": "application/json" },
        body: JSON.stringify({}),
        signal,
      },
    );
    if (res.ok) {
      const payload = (await res.json().catch(() => ({}))) as MultipartPartsPayload;
      return { status: "resumable", payload };
    }
    if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
      return { status: "invalid" };
    }
    return { status: "unreachable" };
  } catch (error) {
    if (signal?.aborted || (error instanceof DOMException && error.name === "AbortError")) {
      return { status: "aborted" };
    }
    return { status: "unreachable" };
  }
}

const EXT_TO_MIME: Readonly<Record<string, string>> = {
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  m4v: "video/x-m4v",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  aac: "audio/aac",
  ogg: "audio/ogg",
  flac: "audio/flac",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
  otf: "font/otf",
  ttc: "font/collection",
};

export function inferUploadMimeType(file: File): string {
  const raw = (file.type || "").trim().toLowerCase().split(";")[0];
  if (raw && /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+_-]{0,100}$/.test(raw)) {
    return raw;
  }
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return EXT_TO_MIME[ext] ?? "application/octet-stream";
}

export interface CloudFileUploadProgress {
  phase: "uploading" | "processing";
  progress: number;
  stage?: string;
}

export interface PresignedTicketPayload {
  uploadId?: string;
  ticketId?: string;
  uploadUrl?: string;
  method?: string;
  headers?: Record<string, string>;
  expiresAt?: string;
  mode?: "single" | "multipart";
  partSize?: number;
  totalParts?: number;
  instantCommitted?: boolean;
  projectPath?: string;
  sha256?: string;
  error?: string;
  code?: string;
  applied?: boolean;
}

export interface MultipartPartsPayload {
  uploadId?: string;
  partSize?: number;
  totalParts?: number;
  expiresAt?: string;
  uploadedParts?: Array<{ partNumber: number; etag: string; size?: number }>;
  urls?: Array<{ partNumber: number; uploadUrl: string; sizeBytes: number }>;
  error?: string;
}

export interface ConfirmUploadPayload {
  uploadId?: string;
  jobId?: string | null;
  state?: string;
  replayed?: boolean;
  error?: string;
  code?: string;
  applied?: boolean;
  result?: {
    projectPath?: string;
    sha256?: string;
    assetId?: string;
    versionId?: string;
    error?: string;
  } | null;
}

export interface DirectUploadFailure {
  reason: string;
  diagnostic: string;
  category?: "too_large" | "other";
}

export interface JsonResponse<T> {
  ok: boolean;
  status: number;
  data: T;
}

async function postUploadJson<T>(path: string, body: unknown, signal?: AbortSignal, ownerHeaders?: Record<string, string>): Promise<JsonResponse<T>> {
  const res = await studioApiFetch(path, {
    method: "POST",
    headers: { ...checkedUploadHeaders(ownerHeaders), "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return { ok: res.ok, status: res.status, data };
}

function checkedUploadHeaders(headers?: Record<string, string>) {
  if (isVerifyingPrivateOwner()) throw new DOMException('The active workspace changed.', 'AbortError');
  return headers;
}

/** Mint an upload ticket. Transport errors propagate to the caller. */
export function requestUploadTicket(
  body: Record<string, unknown>,
  signal?: AbortSignal,
  ownerHeaders?: Record<string, string>,
): Promise<JsonResponse<PresignedTicketPayload>> {
  return postUploadJson<PresignedTicketPayload>("/motion-api/assets/uploads/tickets", body, signal, ownerHeaders);
}

/** Confirm an uploaded ticket (idempotent; repeating it reports the current ticket state). Transport errors propagate. */
export function confirmUploadTicket(
  uploadId: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
  ownerHeaders?: Record<string, string>,
): Promise<JsonResponse<ConfirmUploadPayload>> {
  return postUploadJson<ConfirmUploadPayload>(
    `/motion-api/assets/uploads/${encodeURIComponent(uploadId)}/confirm`,
    body,
    signal,
    ownerHeaders,
  );
}

/** Best-effort abort of an in-progress ticket so its staging object is cleaned up. */
export function abortUploadTicket(uploadId: string): void {
  void studioApiFetch(`/motion-api/assets/uploads/${encodeURIComponent(uploadId)}`, {
    method: "DELETE",
  }).catch(() => {});
}

export function putBlobWithProgress(
  uploadUrl: string,
  method: string,
  contentType: string | undefined,
  body: Blob,
  onLoadedBytes?: (loaded: number) => void,
  signal?: AbortSignal,
): Promise<{ ok: boolean; status: number; etag: string | null }> {
  if (typeof XMLHttpRequest === "undefined") {
    return fetch(uploadUrl, {
      method,
      headers: contentType ? { "Content-Type": contentType } : undefined,
      body,
      signal,
    }).then((res) => {
      if (res.ok) onLoadedBytes?.(body.size);
      return { ok: res.ok, status: res.status, etag: res.headers.get("etag") };
    });
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const onAbort = () => {
      xhr.abort();
      reject(new DOMException("Aborted", "AbortError"));
    };
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onLoadedBytes?.(Math.min(body.size, event.loaded));
      }
    };
    xhr.onload = () => {
      signal?.removeEventListener("abort", onAbort);
      const ok = xhr.status >= 200 && xhr.status < 300;
      if (ok) onLoadedBytes?.(body.size);
      resolve({ ok, status: xhr.status, etag: xhr.getResponseHeader("ETag") });
    };
    xhr.onerror = () => {
      signal?.removeEventListener("abort", onAbort);
      reject(new TypeError("Direct storage upload network error"));
    };
    xhr.ontimeout = () => {
      signal?.removeEventListener("abort", onAbort);
      reject(new Error("Direct storage upload timed out"));
    };

    xhr.open(method || "PUT", uploadUrl, true);
    if (contentType) {
      xhr.setRequestHeader("Content-Type", contentType);
    }
    xhr.send(body);
  });
}

/** Upload the whole file with the ticket's single presigned PUT URL. */
export async function uploadSingleToTicket(params: {
  ticket: PresignedTicketPayload;
  file: File;
  mimeType: string;
  onProgress?: (update: CloudFileUploadProgress) => void;
  signal?: AbortSignal;
}): Promise<{ ok: true } | ({ ok: false } & DirectUploadFailure)> {
  const { ticket, file, mimeType, onProgress, signal } = params;
  const signedContentType = ticket.headers?.["Content-Type"] ?? ticket.headers?.["content-type"] ?? mimeType;
  onProgress?.({ phase: "uploading", progress: 0 });
  try {
    const putOutcome = await putBlobWithProgress(
      ticket.uploadUrl!,
      ticket.method || "PUT",
      signedContentType,
      file,
      (loaded) => {
        const pct = file.size > 0 ? Math.max(0, Math.min(100, Math.round((loaded / file.size) * 100))) : 100;
        onProgress?.({ phase: "uploading", progress: pct });
      },
      signal,
    );
    if (!putOutcome.ok) {
      if (putOutcome.status === 413) {
        return {
          ok: false,
          reason: "Upload rejected: payload too large. Choose smaller files.",
          diagnostic: "Direct storage PUT HTTP 413",
          category: "too_large",
        };
      }
      return {
        ok: false,
        reason: "Upload to storage failed before adding the file. Choose the file again.",
        diagnostic: `Direct storage PUT HTTP ${putOutcome.status}`,
        category: "other",
      };
    }
  } catch (error) {
    return {
      ok: false,
      reason: "Upload to storage was interrupted before adding the file. Try again.",
      diagnostic: error instanceof Error ? `${error.name}: ${error.message}` : "Direct PUT error",
      category: "other",
    };
  }
  return { ok: true };
}

export async function uploadMultipartPartsResumable(params: {
  ownerHeaders?: Record<string, string>;
  uploadId: string;
  file: File;
  partSize: number;
  totalParts: number;
  initialPartsPayload?: MultipartPartsPayload;
  onProgress?: (update: CloudFileUploadProgress) => void;
  signal?: AbortSignal;
}): Promise<{ ok: true; parts: Array<{ partNumber: number; etag: string }>; resumed: boolean } | ({ ok: false } & DirectUploadFailure)> {
  const { ownerHeaders, uploadId, file, partSize, totalParts, onProgress, signal } = params;
  const completedParts = new Map<number, { etag: string; size: number }>();
  const inFlightBytes = new Map<number, number>();
  let resumed = false;

  const reportAggregateProgress = () => {
    let loaded = 0;
    for (const part of completedParts.values()) loaded += part.size;
    for (const bytes of inFlightBytes.values()) loaded += bytes;
    const pct = file.size > 0 ? Math.max(0, Math.min(100, Math.round((loaded / file.size) * 100))) : 100;
    onProgress?.({ phase: "uploading", progress: pct, stage: "uploading_parts" });
  };

  const fetchBatch = async (partNumbers?: number[]): Promise<MultipartPartsPayload> => {
    const res = await studioApiFetch(`/motion-api/assets/uploads/${encodeURIComponent(uploadId)}/parts`, {
      method: "POST",
      headers: { ...checkedUploadHeaders(ownerHeaders), "Content-Type": "application/json" },
      body: JSON.stringify(partNumbers ? { partNumbers } : {}),
      signal,
    });
    const data = (await res.json().catch(() => ({}))) as MultipartPartsPayload;
    if (!res.ok) {
      throw new Error(data.error || `Multipart part signing failed (${res.status})`);
    }
    return data;
  };

  let batch: MultipartPartsPayload;
  try {
    batch = params.initialPartsPayload ?? (await fetchBatch());
  } catch (error) {
    return {
      ok: false,
      reason: "Could not prepare multipart upload chunks. Try again.",
      diagnostic: error instanceof Error ? error.message : "Failed to list/sign multipart parts",
    };
  }

  for (const existing of batch.uploadedParts ?? []) {
    if (existing.partNumber >= 1 && existing.partNumber <= totalParts && existing.etag) {
      const start = (existing.partNumber - 1) * partSize;
      const expectedSize = Math.min(partSize, Math.max(1, file.size - start));
      completedParts.set(existing.partNumber, {
        etag: existing.etag,
        size: existing.size ?? expectedSize,
      });
    }
  }
  if (completedParts.size > 0) {
    resumed = true;
    reportAggregateProgress();
  }

  // Upload all missing parts in signed batches with bounded concurrency and per-part retries.
  let signedUrls = new Map<number, { uploadUrl: string; sizeBytes: number }>();
  for (const u of batch.urls ?? []) {
    signedUrls.set(u.partNumber, { uploadUrl: u.uploadUrl, sizeBytes: u.sizeBytes });
  }

  for (;;) {
    if (signal?.aborted) {
      return { ok: false, reason: "Upload cancelled.", diagnostic: "Aborted" };
    }
    const missing: number[] = [];
    for (let n = 1; n <= totalParts; n += 1) {
      if (!completedParts.has(n)) missing.push(n);
    }
    if (missing.length === 0) break;

    const batchTargets = missing.slice(0, 32);
    const needSigning = batchTargets.filter((n) => !signedUrls.has(n));
    if (needSigning.length > 0) {
      try {
        const nextBatch = await fetchBatch(batchTargets);
        signedUrls = new Map();
        for (const u of nextBatch.urls ?? []) {
          signedUrls.set(u.partNumber, { uploadUrl: u.uploadUrl, sizeBytes: u.sizeBytes });
        }
      } catch (error) {
        return {
          ok: false,
          reason: "Could not sign upload parts. Try again.",
          diagnostic: error instanceof Error ? error.message : "Part sign failed",
        };
      }
    }

    let cursor = 0;
    const errorRef: { current: DirectUploadFailure | null } = {
      current: null,
    };

    const runPartWorker = async () => {
      for (;;) {
        if (errorRef.current || signal?.aborted) return;
        const idx = cursor;
        cursor += 1;
        if (idx >= batchTargets.length) return;
        const partNumber = batchTargets[idx];
        const signed = signedUrls.get(partNumber);
        if (!signed) {
          errorRef.current = {
            reason: "Missing presigned URL for upload chunk.",
            diagnostic: `No presigned URL for part ${partNumber}`,
          };
          return;
        }

        const start = (partNumber - 1) * partSize;
        const end = Math.min(file.size, start + partSize);
        const chunkBlob = file.slice(start, end);

        let uploaded = false;
        let lastErr = "";
        for (let attempt = 0; attempt < MULTIPART_PART_MAX_RETRIES; attempt += 1) {
          if (signal?.aborted) return;
          try {
            const putOutcome = await putBlobWithProgress(
              signed.uploadUrl,
              "PUT",
              undefined,
              chunkBlob,
              (loaded) => {
                inFlightBytes.set(partNumber, loaded);
                reportAggregateProgress();
              },
              signal,
            );
            inFlightBytes.delete(partNumber);
            if (putOutcome.ok && putOutcome.etag) {
              completedParts.set(partNumber, { etag: putOutcome.etag, size: chunkBlob.size });
              reportAggregateProgress();
              uploaded = true;
              break;
            }
            if (putOutcome.status === 413) {
              errorRef.current = {
                reason: "Upload rejected: payload too large. Choose smaller files.",
                diagnostic: `Multipart part ${partNumber} HTTP 413`,
                category: "too_large",
              };
              return;
            }
            lastErr = putOutcome.ok
              ? `Part ${partNumber} missing ETag response header (check bucket CORS ExposeHeaders)`
              : `Part ${partNumber} HTTP ${putOutcome.status}`;
          } catch (error) {
            inFlightBytes.delete(partNumber);
            if (error instanceof DOMException && error.name === "AbortError") return;
            lastErr = error instanceof Error ? error.message : `Part ${partNumber} network error`;
          }

          if (attempt + 1 < MULTIPART_PART_MAX_RETRIES) {
            const backoffMs = 400 * Math.pow(2, attempt);
            await new Promise<void>((resolve) => window.setTimeout(resolve, backoffMs));
          }
        }

        if (!uploaded && !signal?.aborted) {
          errorRef.current = {
            reason: "Upload to storage was interrupted. Re-select the same file to resume.",
            diagnostic: lastErr || `Part ${partNumber} failed after retries`,
          };
          return;
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(MULTIPART_PART_CONCURRENCY, batchTargets.length) }, () => runPartWorker()),
    );
    if (errorRef.current) {
      return { ok: false, ...errorRef.current };
    }
    signedUrls.clear();
  }

  const orderedParts = Array.from(completedParts.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([partNumber, info]) => ({ partNumber, etag: info.etag }));

  // Assemble uploaded parts on S3 before invoking standard /confirm.
  try {
    const completeRes = await studioApiFetch(
      `/motion-api/assets/uploads/${encodeURIComponent(uploadId)}/complete-multipart`,
      {
        method: "POST",
        headers: { ...checkedUploadHeaders(ownerHeaders), "Content-Type": "application/json" },
        body: JSON.stringify({ parts: orderedParts }),
        signal,
      },
    );
    const completeData = (await completeRes.json().catch(() => ({}))) as { error?: string };
    if (!completeRes.ok) {
      return {
        ok: false,
        reason: completeData.error || "Failed to finalize multipart upload. Try again.",
        diagnostic: `Complete multipart HTTP ${completeRes.status}${completeData.error ? `: ${completeData.error}` : ""}`,
      };
    }
  } catch (error) {
    return {
      ok: false,
      reason: "Connection dropped while finalizing upload. Re-select the file to resume.",
      diagnostic: error instanceof Error ? error.message : "Complete multipart error",
    };
  }

  onProgress?.({ phase: "uploading", progress: 100 });
  return { ok: true, parts: orderedParts, resumed };
}

export type UploadConfirmPollOutcome =
  | { state: "committed"; data: ConfirmUploadPayload }
  | { state: "failed"; data: ConfirmUploadPayload }
  | { state: "error"; status: number; data: ConfirmUploadPayload }
  | { state: "cancelled" }
  | { state: "timeout" };

/**
 * Re-post the idempotent `/confirm` with backoff until the ticket is committed or failed,
 * or `deadline` (epoch ms) passes. Transport errors propagate to the caller.
 */
export async function pollUploadConfirmation(params: {
  ownerHeaders?: Record<string, string>;
  uploadId: string;
  body: Record<string, unknown>;
  deadline: number;
  signal?: AbortSignal;
}): Promise<UploadConfirmPollOutcome> {
  const { uploadId, body, deadline, signal } = params;
  let delayMs = 400;
  while (Date.now() < deadline) {
    if (signal?.aborted) {
      return { state: "cancelled" };
    }
    await new Promise<void>((resolve) => window.setTimeout(resolve, delayMs));
    delayMs = Math.min(2000, Math.round(delayMs * 1.4));

    const poll = await confirmUploadTicket(uploadId, body, signal, params.ownerHeaders);
    if (!poll.ok) {
      return { state: "error", status: poll.status, data: poll.data };
    }
    if (poll.data.state === "committed") {
      return { state: "committed", data: poll.data };
    }
    if (poll.data.state === "failed") {
      return { state: "failed", data: poll.data };
    }
  }
  return { state: "timeout" };
}
