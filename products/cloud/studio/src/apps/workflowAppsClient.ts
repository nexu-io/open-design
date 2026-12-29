import type { DramaShotEdit } from '../../../shared/drama-ad-shot-edit';
import type { DramaRetrySplit } from '../../../shared/drama-ad-video';
import {
  workflowAppsApiPath,
  type CloneVariantsInput,
  type DramaSceneResult,
  type DramaReviewImageEdit,
  type DramaReviewVersions,
  type CreateWorkflowAppBatchInput,
  type WorkflowAppBootstrapInfo,
  type WorkflowAppDefinition,
  type WorkflowAppQueueScope,
  type WorkflowAppRunRecord,
} from '../../../shared/workflow-apps';
import { studioApiFetch } from '../utils/studioApiFetch';

export interface WorkflowAppSessionOwner {
  readonly userId: string;
  readonly workspaceId: string;
}

interface WorkflowAppSessionConflictCurrent {
  readonly user?: string;
  readonly workspace?: string;
  readonly label?: string;
}

export class WorkflowAppHttpError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly current?: WorkflowAppSessionConflictCurrent;
  readonly reason?: string;

  constructor(message: string, status: number, code?: string, current?: WorkflowAppSessionConflictCurrent, reason?: string) {
    super(message);
    this.name = 'WorkflowAppHttpError';
    this.status = status;
    this.code = code;
    this.current = current;
    this.reason = reason;
  }
}

export function isWorkflowAppAuthError(error: unknown): boolean {
  return error instanceof WorkflowAppHttpError && (error.status === 401 || error.code === 'UNAUTHORIZED');
}

export function getWorkflowAppSessionMismatch(
  error: unknown,
): { readonly kind: 'account' | 'workspace'; readonly label?: string } | null {
  if (!(error instanceof WorkflowAppHttpError) || error.status !== 409) return null;
  const label = typeof error.current?.label === 'string' && error.current.label.trim()
    ? error.current.label.trim()
    : undefined;
  if (error.code === 'DRAFT_OWNER_MISMATCH') return { kind: 'account', label };
  if (error.code === 'DRAFT_WORKSPACE_MISMATCH') return { kind: 'workspace', label };
  return null;
}

export class WorkflowAppSessionUnavailable extends Error {}

function sessionOwnerHeaders(owner?: WorkflowAppSessionOwner): Record<string, string> {
  if (!owner?.userId || !owner?.workspaceId) {
    throw new WorkflowAppSessionUnavailable('Missing workflow account or workspace');
  }
  return {
    'x-studio-draft-state': 'owned',
    'x-studio-draft-user-id': owner.userId,
    'x-studio-draft-workspace-id': owner.workspaceId,
  };
}

async function requestJson<T>(suffix = '', init: RequestInit = {}): Promise<T> {
  const response = await studioApiFetch(workflowAppsApiPath(suffix), {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
  });
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    let code: string | undefined;
    let current: WorkflowAppSessionConflictCurrent | undefined;
    let reason: string | undefined;
    try {
      const payload = (await response.json()) as {
        code?: string;
        error?: string;
        message?: string;
        current?: WorkflowAppSessionConflictCurrent;
        details?: { reason?: string };
      };
      if (typeof payload.details?.reason === 'string') reason = payload.details.reason;
      if (typeof payload.code === 'string' && payload.code) code = payload.code;
      if (typeof payload.error === 'string' && payload.error) message = payload.error;
      else if (typeof payload.message === 'string' && payload.message) message = payload.message;
      if (payload.current && typeof payload.current === 'object') current = payload.current;
    } catch {
      // fail-open: fall back to HTTP status when error payload is non-JSON.
    }
    throw new WorkflowAppHttpError(message, response.status, code, current, reason);
  }
  return (await response.json()) as T;
}

export function generateDramaScene(
  order: { description: string; script: string; aspectRatio: string; imageModel: string; requestId: string; confirmed: true },
  owner: WorkflowAppSessionOwner | undefined, signal: AbortSignal,
) {
  return requestJson<DramaSceneResult>('/drama-ad/scene', {
    method: 'POST', headers: sessionOwnerHeaders(owner), body: JSON.stringify(order), signal,
  });
}

export interface DramaSceneReceipt {
  readonly requestId: string;
  readonly jobId?: string;
}

export function readDramaScene({ jobId, requestId }: DramaSceneReceipt, signal: AbortSignal) {
  const path = jobId ? encodeURIComponent(jobId) : 'requests/' + encodeURIComponent(requestId);
  return requestJson<DramaSceneResult>('/drama-ad/scene/' + path, { signal, cache: 'no-store' });
}

export function stageDramaProductPhoto(file: File, mimeType: string, signal?: AbortSignal) {
  return requestJson<{ uploadId: string; requestId: string }>('/drama-ad/product-photo', {
    method: 'POST',
    headers: { 'Content-Type': mimeType, 'X-File-Name': encodeURIComponent(file.name) },
    body: file,
    signal,
  });
}

export async function listWorkflowApps(): Promise<WorkflowAppDefinition[]> {
  const data = await requestJson<{ apps?: WorkflowAppDefinition[] }>('');
  return Array.isArray(data.apps) ? data.apps : [];
}

export async function getWorkflowAppBootstrap(slug: string): Promise<WorkflowAppBootstrapInfo> {
  const data = await requestJson<{ bootstrap: WorkflowAppBootstrapInfo }>(
    `/${encodeURIComponent(slug)}/bootstrap`,
  );
  return data.bootstrap;
}

export async function listWorkflowAppRuns(
  slug: string,
  options: { limit?: number; scope?: WorkflowAppQueueScope } = {},
): Promise<WorkflowAppRunRecord[]> {
  const limit = options.limit ?? 50;
  const scope = options.scope ?? 'team';
  const data = await requestJson<{ runs?: WorkflowAppRunRecord[] }>(
    `/${encodeURIComponent(slug)}/runs?limit=${encodeURIComponent(String(limit))}&scope=${encodeURIComponent(scope)}`,
  );
  return Array.isArray(data.runs) ? data.runs : [];
}

export async function submitWorkflowAppBatch(
  slug: string,
  input: CreateWorkflowAppBatchInput,
  sessionOwner?: WorkflowAppSessionOwner,
): Promise<{ batchId: string; runs: WorkflowAppRunRecord[] }> {
  return requestJson<{ batchId: string; runs: WorkflowAppRunRecord[] }>(`/${encodeURIComponent(slug)}/runs`, {
    method: 'POST',
    headers: sessionOwnerHeaders(sessionOwner),
    body: JSON.stringify(input),
  });
}

export async function changeDramaRun(
  runId: string,
  change: { title: string } | DramaReviewImageEdit,
  owner?: WorkflowAppSessionOwner,
): Promise<WorkflowAppRunRecord> {
  const action = 'title' in change ? 'rename' : 'review-image';
  const { run } = await requestJson<{ run: WorkflowAppRunRecord }>(
    '/drama-ad/runs/' + encodeURIComponent(runId) + '/' + action,
    { method: 'POST', headers: sessionOwnerHeaders(owner), body: JSON.stringify(change) },
  );
  return run;
}

export async function confirmWorkflowAppRun(
  slug: string,
  runId: string,
  feedback?: string,
  sessionOwner?: WorkflowAppSessionOwner,
  reviewVersions?: DramaReviewVersions,
): Promise<WorkflowAppRunRecord> {
  const data = await requestJson<{ run: WorkflowAppRunRecord }>(
    `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/confirm`,
    {
      method: 'POST',
      headers: sessionOwnerHeaders(sessionOwner),
      body: JSON.stringify({ feedback: feedback?.trim() || undefined, reviewVersions }),
    },
  );
  return data.run;
}

export async function approveWorkflowAppRunsBatch(
  slug: string,
  runIds?: readonly string[],
  sessionOwner?: WorkflowAppSessionOwner,
  reviewVersions?: Record<string, DramaReviewVersions>,
): Promise<{ approvedCount: number; runs: WorkflowAppRunRecord[] }> {
  return requestJson<{ approvedCount: number; runs: WorkflowAppRunRecord[] }>(
    `/${encodeURIComponent(slug)}/runs/approve-batch`,
    {
      method: 'POST',
      headers: sessionOwnerHeaders(sessionOwner),
      body: JSON.stringify({ runIds: runIds?.length ? runIds : undefined, reviewVersions }),
    },
  );
}

export async function rerollWorkflowAppCast(
  slug: string,
  runId: string,
  adjustPrompt: string,
  version: number | undefined,
  sessionOwner?: WorkflowAppSessionOwner,
): Promise<WorkflowAppRunRecord> {
  const data = await requestJson<{ run: WorkflowAppRunRecord }>(
    `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/reroll-cast`,
    {
      method: 'POST',
      headers: sessionOwnerHeaders(sessionOwner),
      body: JSON.stringify({ adjustPrompt: adjustPrompt.trim() || undefined, version, confirmed: true }),
    },
  );
  return data.run;
}

export async function rerollWorkflowAppShot(
  slug: string,
  runId: string,
  shotIndex: number,
  options?:
    | string
    | {
        readonly adjustPrompt?: string;
        readonly videoModel?: string;
        readonly retryAllFailed?: boolean;
        readonly expectedFailedClips?: readonly string[];
        readonly retrySplits?: readonly DramaRetrySplit[];
        readonly shotEdit?: DramaShotEdit;
      },
  sessionOwner?: WorkflowAppSessionOwner,
): Promise<WorkflowAppRunRecord> {
  const payload: Record<string, unknown> = {};
  if (typeof options === 'string') {
    if (options.trim()) payload.adjustPrompt = options.trim();
  } else if (options) {
    if (options.adjustPrompt?.trim()) payload.adjustPrompt = options.adjustPrompt.trim();
    if (options.videoModel?.trim()) payload.videoModel = options.videoModel.trim();
    if (options.retryAllFailed) payload.retryAllFailed = true;
    if (options.expectedFailedClips) payload.expectedFailedClips = options.expectedFailedClips;
    if (options.retrySplits) payload.retrySplits = options.retrySplits;
    if (options.shotEdit) payload.shotEdit = options.shotEdit;
  }
  const data = await requestJson<{ run: WorkflowAppRunRecord }>(
    `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/shots/${encodeURIComponent(String(shotIndex))}/reroll`,
    {
      method: 'POST',
      headers: sessionOwnerHeaders(sessionOwner),
      body: JSON.stringify(payload),
    },
  );
  return data.run;
}

export async function recoverWorkflowAppClips(
  slug: string,
  runId: string,
  sessionOwner?: WorkflowAppSessionOwner,
): Promise<WorkflowAppRunRecord> {
  const data = await requestJson<{ run: WorkflowAppRunRecord }>(
    `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/recover-clips`,
    { method: 'POST', headers: sessionOwnerHeaders(sessionOwner) },
  );
  return data.run;
}

export async function retryWorkflowAppStitch(
  slug: string,
  runId: string,
  sessionOwner?: WorkflowAppSessionOwner,
): Promise<WorkflowAppRunRecord> {
  const data = await requestJson<{ run: WorkflowAppRunRecord }>(
    `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/retry-stitch`,
    {
      method: 'POST',
      headers: sessionOwnerHeaders(sessionOwner),
      body: JSON.stringify({}),
    },
  );
  return data.run;
}

export async function cloneWorkflowAppVariants(
  slug: string,
  runId: string,
  input: CloneVariantsInput,
  sessionOwner?: WorkflowAppSessionOwner,
): Promise<{ batchId: string; runs: WorkflowAppRunRecord[] }> {
  return requestJson<{ batchId: string; runs: WorkflowAppRunRecord[] }>(
    `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/clone-variants`,
    {
      method: 'POST',
      headers: sessionOwnerHeaders(sessionOwner),
      body: JSON.stringify(input),
    },
  );
}

export async function cancelWorkflowAppRun(
  slug: string,
  runId: string,
  sessionOwner?: WorkflowAppSessionOwner,
): Promise<WorkflowAppRunRecord> {
  const data = await requestJson<{ run: WorkflowAppRunRecord }>(
    `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/cancel`,
    {
      method: 'POST',
      headers: sessionOwnerHeaders(sessionOwner),
      body: JSON.stringify({}),
    },
  );
  return data.run;
}

export function workflowArtifactDownloadUrl(slug: string, runId: string, slot: string, download = false): string {
  const base = workflowAppsApiPath(
    `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/artifacts/${encodeURIComponent(slot)}`,
  );
  return download ? `${base}?download=1` : base;
}

export function workflowExportZipUrl(slug: string, runId: string, include: readonly string[]): string {
  const base = workflowAppsApiPath(
    `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/export.zip`,
  );
  if (include.length === 0) return base;
  return `${base}?include=${encodeURIComponent(include.join(','))}`;
}

type ScriptImportFailure = 'too_large' | 'legacy_doc' | 'empty' | 'invalid_docx' | 'unsupported_compression' | 'expanded_too_large';

export class ScriptImportError extends Error {
  readonly code: ScriptImportFailure;

  constructor(code: ScriptImportFailure, diagnostic: string) {
    super(diagnostic);
    this.code = code;
  }
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new ScriptImportError('unsupported_compression', 'This browser does not support built-in DOCX decompression; please upload TXT instead.');
  }
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();

  // Read concurrently with writing so large word/document.xml streams (>64 KB)
  // never deadlock on TransformStream readable-side backpressure.
  const writePromise = (async () => {
    try {
      await writer.write(new Uint8Array(compressed));
      await writer.close();
    } catch (error) {
      await reader.cancel(error).catch(() => {
        // fail-open: reader may already be closed/errored when aborting after a write failure.
      });
      throw error;
    }
  })();

  const readPromise = (async () => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          total += value.byteLength;
          if (total > 32 * 1024 * 1024) {
            await reader.cancel();
            throw new ScriptImportError('expanded_too_large', 'Uncompressed Word document exceeds 32 MB.');
          }
        }
      }
    } catch (error) {
      await writer.abort(error).catch(() => {
        // fail-open: writer may already be closed/errored when aborting after a read failure.
      });
      throw error;
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  })();

  const [, merged] = await Promise.all([writePromise, readPromise]);
  return merged;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/&#(\d+);/g, (match, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractTextFromWordXml(xml: string): string {
  const paragraphs = xml.split(/<\/w:p>/i);
  const lines: string[] = [];
  const tokenPattern = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:(?:br|cr)\b[^>]*\/?>|<w:tab\b[^>]*\/?>/gi;
  for (const para of paragraphs) {
    const parts: string[] = [];
    let match: RegExpExecArray | null;
    tokenPattern.lastIndex = 0;
    while ((match = tokenPattern.exec(para)) !== null) {
      if (match[1] !== undefined) {
        parts.push(decodeXmlEntities(match[1]));
      } else if (/^<w:tab\b/i.test(match[0])) {
        parts.push('\t');
      } else {
        parts.push('\n');
      }
    }
    const text = parts
      .join('')
      .split('\n')
      .map((segment) => segment.trim())
      .filter((segment) => segment.length > 0)
      .join('\n');
    if (text) lines.push(text);
  }
  return lines.join('\n');
}

function decodeTextFileBytes(bytes: Uint8Array): string {
  if (bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  const utf8Start =
    bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  const payload = bytes.subarray(utf8Start);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(payload);
  } catch {
    // fail-open: fall back to GB18030 for Chinese Windows/WPS plain-text exports, then lenient UTF-8.
    try {
      return new TextDecoder('gb18030').decode(payload);
    } catch {
      // fail-open: environment lacks gb18030 decoder; decode permissively as UTF-8.
      return new TextDecoder('utf-8').decode(payload);
    }
  }
}

function isLegacyOleDoc(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  );
}

function normalizeZipEntryName(rawName: string): string {
  return rawName.replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '').toLowerCase();
}

function readZip64Offsets(
  view: DataView,
  extraOffset: number,
  extraLen: number,
  uncompressedSize: number,
  compressedSize: number,
  localHeaderOffset: number,
): { compressedSize: number; localHeaderOffset: number } {
  let resolvedCompressed = compressedSize;
  let resolvedLocalOffset = localHeaderOffset;
  let pos = extraOffset;
  const end = extraOffset + extraLen;
  while (pos + 4 <= end) {
    const headerId = view.getUint16(pos, true);
    const dataSize = view.getUint16(pos + 2, true);
    pos += 4;
    if (pos + dataSize > end) break;
    if (headerId === 0x0001) {
      let fieldPos = pos;
      if (uncompressedSize === 0xffffffff && fieldPos + 8 <= pos + dataSize) {
        fieldPos += 8;
      }
      if (resolvedCompressed === 0xffffffff && fieldPos + 8 <= pos + dataSize) {
        resolvedCompressed = Number(view.getBigUint64(fieldPos, true));
        fieldPos += 8;
      }
      if (resolvedLocalOffset === 0xffffffff && fieldPos + 8 <= pos + dataSize) {
        resolvedLocalOffset = Number(view.getBigUint64(fieldPos, true));
      }
      break;
    }
    pos += dataSize;
  }
  return { compressedSize: resolvedCompressed, localHeaderOffset: resolvedLocalOffset };
}

/**
 * Extracts plain text from an uploaded `.txt`, `.md`, or `.docx` file locally in the browser
 * using ZIP central-directory scanning + streaming Web `DecompressionStream('deflate-raw')`.
 */
export async function parseScriptFileLocally(file: File, untitled = 'Untitled Script'): Promise<{ title: string; script: string }> {
  const maxBytes = 8 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new ScriptImportError('too_large', `File "${file.name}" exceeds the 8 MB limit.`);
  }
  const baseTitle = file.name.replace(/\.(?:docx|doc|txt|md)$/i, '').trim() || untitled;
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  if (isLegacyOleDoc(bytes)) {
    throw new ScriptImportError('legacy_doc', `Legacy .doc file "${file.name}" is not supported; please re-save as .docx or .txt.`);
  }

  const looksLikeZip = bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!/\.docx$/i.test(file.name) && !looksLikeZip) {
    const text = decodeTextFileBytes(bytes).replace(/\r\n?/g, '\n').trim();
    if (!text) {
      throw new ScriptImportError('empty', `No readable script text found in "${file.name}".`);
    }
    return { title: baseTitle, script: text };
  }

  const view = new DataView(buffer);

  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      const candidateSize = view.getUint32(i + 12, true);
      const candidateOffset = view.getUint32(i + 16, true);
      if (candidateOffset + candidateSize <= i) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset < 0) {
    throw new ScriptImportError('invalid_docx', `Could not parse DOCX "${file.name}": invalid archive header.`);
  }

  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');
  let cursor = cdOffset;
  const cdEnd = cdOffset + cdSize;

  interface ZipCandidate {
    readonly normalizedName: string;
    readonly method: number;
    readonly compressedSize: number;
    readonly localHeaderOffset: number;
  }

  let matchedEntry: ZipCandidate | null = null;
  let fallbackEntry: ZipCandidate | null = null;

  while (cursor + 46 <= cdEnd && cursor + 46 <= bytes.length) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;
    const method = view.getUint16(cursor + 10, true);
    const rawCompressedSize = view.getUint32(cursor + 20, true);
    const rawUncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const rawLocalHeaderOffset = view.getUint32(cursor + 42, true);
    if (cursor + 46 + nameLen + extraLen > bytes.length) break;

    const entryName = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    const normalizedName = normalizeZipEntryName(entryName);

    if (
      normalizedName === 'word/document.xml' ||
      (!fallbackEntry && /^word\/document[^/]*\.xml$/.test(normalizedName))
    ) {
      const resolved =
        rawCompressedSize === 0xffffffff || rawLocalHeaderOffset === 0xffffffff
          ? readZip64Offsets(
              view,
              cursor + 46 + nameLen,
              extraLen,
              rawUncompressedSize,
              rawCompressedSize,
              rawLocalHeaderOffset,
            )
          : { compressedSize: rawCompressedSize, localHeaderOffset: rawLocalHeaderOffset };
      const candidate: ZipCandidate = {
        normalizedName,
        method,
        compressedSize: resolved.compressedSize,
        localHeaderOffset: resolved.localHeaderOffset,
      };
      if (normalizedName === 'word/document.xml') {
        matchedEntry = candidate;
        break;
      }
      fallbackEntry = candidate;
    }
    cursor += 46 + nameLen + extraLen + commentLen;
  }

  const targetEntry = matchedEntry ?? fallbackEntry;
  if (!targetEntry) {
    throw new ScriptImportError('invalid_docx', `DOCX "${file.name}" does not contain word/document.xml.`);
  }
  if (targetEntry.localHeaderOffset + 30 > bytes.length) {
    throw new ScriptImportError('invalid_docx', `Could not parse DOCX "${file.name}": corrupted document entry offset.`);
  }
  const localNameLen = view.getUint16(targetEntry.localHeaderOffset + 26, true);
  const localExtraLen = view.getUint16(targetEntry.localHeaderOffset + 28, true);
  const dataStart = targetEntry.localHeaderOffset + 30 + localNameLen + localExtraLen;
  const dataEnd = dataStart + targetEntry.compressedSize;
  if (dataStart < 0 || dataEnd > bytes.length) {
    throw new ScriptImportError('invalid_docx', `Could not parse DOCX "${file.name}": truncated document entry.`);
  }
  const slice = bytes.subarray(dataStart, dataEnd);
  const rawXmlBytes =
    targetEntry.method === 0
      ? slice
      : targetEntry.method === 8
        ? await inflateRawBytes(slice)
        : null;
  if (!rawXmlBytes) {
    throw new ScriptImportError('unsupported_compression', `DOCX "${file.name}" uses an unsupported compression method (${targetEntry.method}).`);
  }
  const xml = decoder.decode(rawXmlBytes);
  const script = extractTextFromWordXml(xml).trim();
  if (!script) {
    throw new ScriptImportError('empty', `No readable script text found in "${file.name}".`);
  }
  return { title: baseTitle, script };
}

interface ImportedScript {
  title: string;
  script: string;
}

function scriptHeading(line: string) {
  if (line.length > 100) return null;
  const label = line.replace(/^#{1,6}\s+/, '').replace(/^【(.+)】$/, '$1').trim();
  const explicit = /^(?:(?:脚本|剧本|script)\s*[０-９\d一二三四五六七八九十百]+|第\s*[０-９\d一二三四五六七八九十百]+\s*篇)(?:[\s:：、.．—-]+(.*))?$/i.exec(label);
  if (explicit) return { family: 'script', title: explicit[1]?.trim() || label };

  // Client-supplied series titles often differ only in the final number.
  const numbered = /^([^:：。！？!?]+?)[０-９\d]+$/.exec(label);
  const stem = numbered?.[1].trim();
  if (!stem || stem.length < 2 || /(?:镜头|分镜|场景|画面|片段|段落|角色|scene|shot)$/i.test(stem)) return null;
  return { family: 'series-' + stem, title: line };
}

function splitImportedScripts(title: string, script: string): ImportedScript[] {
  const lines = script.split(/\r\n?|\n/);
  const first = scriptHeading(lines[0].trim());
  const drafts: ImportedScript[] = [];
  let start = 0;
  let heading = '';
  const flush = (end: number) => {
    const body = lines.slice(start, end).join('\n').trim();
    if (body) drafts.push({ title: heading || title + ' ' + (drafts.length + 1), script: body });
  };

  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    const marker = first ? scriptHeading(line) : null;
    const isHeading = marker && marker.family === first?.family;
    if (!isHeading && !/^-{3,}$/.test(line)) continue;
    flush(index);
    heading = isHeading ? marker.title : '';
    start = index + 1;
  }
  flush(lines.length);
  // A lone title or stray separator is not evidence of a multi-script document.
  return drafts.length > 1 ? drafts : [{ title, script }];
}

export async function importScriptsLocally(file: File, untitled?: string): Promise<ImportedScript[]> {
  const { title, script } = await parseScriptFileLocally(file, untitled);
  return splitImportedScripts(title, script);
}
