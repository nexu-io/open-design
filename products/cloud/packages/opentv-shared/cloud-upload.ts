import { smallUploadLimit, type InitUploadRequest } from './cloud-contracts.ts';

type Plan<T> = { deduplicated: true } & T | {
  deduplicated: false; uploadId: string; partSizeBytes: number;
  parts: { partNumber: number; putUrl: string }[];
};

function extractUploadFilename(file: Blob): string | undefined {
  const raw = (file as { name?: unknown }).name;
  if (typeof raw !== 'string') return undefined;
  const leaf = raw
    .replace(/[\r\n\x00-\x1f\x7f]+/g, ' ')
    .split(/[\\/]/)
    .pop()
    ?.trim();
  return leaf ? Array.from(leaf).slice(0, 255).join('') : undefined;
}

function extractUploadMimeType(file: Blob): string | undefined {
  if (typeof file.type !== 'string') return undefined;
  const normalized = file.type.split(';')[0]?.trim().toLowerCase();
  return normalized ? normalized.slice(0, 128) : undefined;
}

// Share the TV upload protocol without importing the embedded studio's
// workspace state or sending its authorization headers to object storage.
export async function uploadCloudBlob<T extends { blobSha256: string }>(
  request: <Result>(path: string, init: RequestInit) => Promise<Result>,
  putPart: (url: string, body: Blob, signal: AbortSignal) => Promise<string>,
  signal: AbortSignal, file: Blob, projectId?: string,
): Promise<T> {
  if (!signal || !file.size) throw new Error('Invalid cloud upload');
  const filename = extractUploadFilename(file);
  const mimeType = extractUploadMimeType(file);
  const input: InitUploadRequest = {
    projectId,
    sizeBytes: file.size,
    ...(filename ? { filename } : {}),
    ...(mimeType ? { mimeType } : {}),
  };
  if (file.size < smallUploadLimit && globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    input.sha256 = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
  }
  signal.throwIfAborted();
  const path = '/assets/uploads/';
  const plan = await request<Plan<T>>(path + 'init', { method: 'POST', body: JSON.stringify(input), signal });
  if (plan.deduplicated) return plan;
  const { partSizeBytes: size } = plan;
  if (!Number.isSafeInteger(size) || size <= 0 || plan.parts.length !== Math.ceil(file.size / size)) {
    throw new Error('Invalid upload plan');
  }
  const parts = [];
  for (const [index, { putUrl, partNumber }] of plan.parts.entries()) {
    if (partNumber !== index + 1) throw new Error('Invalid upload order');
    const etag = await putPart(putUrl, file.slice(index * size, partNumber * size), signal);
    parts.push({ partNumber, etag });
  }
  signal.throwIfAborted();
  return request(path + encodeURIComponent(plan.uploadId) + '/commit', {
    method: 'POST', body: JSON.stringify({ parts }), signal,
  });
}
