import type { WorkflowJob } from '../../../../../opentv-shared/types.ts';
import type { TranslationDict } from '../../i18n/index.ts';

export function exportStage(job: WorkflowJob | undefined, copy: TranslationDict['exportTask']) {
  if (!job) return copy.preparing;
  if (job.status === 'queued') return copy.queued;
  if (job.kind === 'export') return job.progress > 1 ? copy.packing + ' · ' + job.progress + '%' : copy.packing;
  const pct = typeof job.progress === 'number' && Number.isFinite(job.progress)
    ? Math.max(0, Math.min(100, Math.round(job.progress)))
    : 0;
  let label: string;
  if (pct >= 85) label = copy.finalizing;
  else if (pct >= 75) label = copy.combining;
  else if (pct >= 35) label = copy.encoding;
  else label = copy.preparing;
  return pct > 0 && pct < 100 ? `${label} · ${pct}%` : label;
}

export const MAX_IN_MEMORY_BLOB_BYTES = 25 * 1024 * 1024;

export async function fetchBoundedDownloadBlob(
  url: string,
  maxBytes = MAX_IN_MEMORY_BLOB_BYTES,
  fetchImpl: typeof fetch = fetch,
): Promise<Blob> {
  const controller = new AbortController();
  const res = await fetchImpl(url, { signal: controller.signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const contentLengthHeader = res.headers?.get?.('content-length');
  const declaredLength = contentLengthHeader ? Number(contentLengthHeader) : Number.NaN;
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    controller.abort();
    throw new Error('BLOB_SIZE_EXCEEDED');
  }
  const reader = res.body?.getReader?.();
  if (!reader) {
    const blob = await res.blob();
    if (blob.size > maxBytes) throw new Error('BLOB_SIZE_EXCEEDED');
    return blob;
  }
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let totalBytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        controller.abort();
        await reader.cancel().catch(() => {});
        throw new Error('BLOB_SIZE_EXCEEDED');
      }
      chunks.push(new Uint8Array(value));
    }
  } finally {
    reader.releaseLock();
  }
  const mime = res.headers?.get?.('content-type') || 'application/octet-stream';
  return new Blob(chunks, { type: mime });
}
