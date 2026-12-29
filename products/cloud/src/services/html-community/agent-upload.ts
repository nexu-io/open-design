import { isUtf8 } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { apiUrl } from '../../../shared/api-paths.ts';
import { createZipArchive, readZipEntries, ZipError } from '../../../shared/browser-zip.ts';
import { TreeShakeError } from '../../../shared/html-bundle-treeshake.ts';
import type { StoragePort } from '../../contracts/storage.ts';
import { createLogger } from '../../infra/logger.ts';
import { WindowedRateLimiter } from '../../infra/request-rate-limit.ts';
import { chatUploadPrefix } from '../../infra/upload-lifecycle.ts';
import { HtmlCommunityError } from './policy.ts';
import type { HtmlCloudViewer, HtmlPolicyPort } from './ports.ts';
import { MAX_UPLOAD_FILES, prepareHtmlUpload } from './upload-deploy.ts';

export const htmlAgentUploadPath = apiUrl('html-community/agent-uploads');
const log = createLogger({ bindings: { component: 'html-agent-upload' } });
const lifetimeMs = 10 * 60_000;
const metadata = z.object({
  kind: z.enum(['html', 'zip']),
  filename: z.string().trim().min(1).max(260).regex(/^[^/\\:\x00-\x1f\x7f]+$/),
  sizeBytes: z.number().int().positive(),
}).strict().refine(file => (file.kind === 'zip' ? /\.zip$/i : /\.html?$/i).test(file.filename));

type UploadInput = z.input<typeof metadata>;
type Pending = { kind: UploadInput['kind']; sizeBytes: number; expires: number };
type Ready = { contentHash: string; sizeBytes: number; archiveBytes: number; expires: number };

interface Dependencies {
  origin: string;
  policy: Pick<HtmlPolicyPort, 'maxBundleBytesFor'>;
  storage: Pick<StoragePort, 'putObject' | 'getObjectBuffer' | 'deleteObject'>;
  tickets: {
    set(key: string, value: string, unit: 'PXAT', expires: number): Promise<unknown>;
    get(key: string): Promise<string | null>;
    getdel(key: string): Promise<string | null>;
  };
  limiter?: Pick<WindowedRateLimiter, 'allow'>;
}

function unavailable(): never {
  throw new HtmlCommunityError(404, 'UPLOAD_NOT_FOUND', 'Upload unavailable or expired.');
}

function owner(viewer: HtmlCloudViewer) {
  if (!viewer.signedIn || !viewer.userId) {
    throw new HtmlCommunityError(401, 'UNAUTHORIZED', 'Sign in to upload HTML.');
  }
  return viewer.userId;
}

function ticketKey(viewer: HtmlCloudViewer, id: string, phase: 'pending' | 'ready') {
  if (!z.string().uuid().safeParse(id).success) unavailable();
  return `html-agent:${phase}:${owner(viewer)}:${id}`;
}

function checkLimit(size: number, max: number) {
  if (size > max) throw new HtmlCommunityError(413, 'PAYLOAD_TOO_LARGE', 'HTML upload exceeds the size limit.');
}

function remaining(expires: number) {
  const ms = expires - Date.now();
  if (ms <= 0) unavailable();
  return ms;
}

function sizeMismatch(): never {
  throw new HtmlCommunityError(400, 'UPLOAD_SIZE_MISMATCH', 'Upload size does not match the ticket.');
}

async function readBody(request: Request, ticket: Pending) {
  const timeout = remaining(ticket.expires);
  if (!request.body) sizeMismatch();
  const reader = request.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  const timer = setTimeout(cancel, timeout);
  try {
    const length = request.headers.get('content-length');
    if (length !== null && length !== String(ticket.sizeBytes)) sizeMismatch();
    const bytes = Buffer.allocUnsafe(ticket.sizeBytes);
    let offset = 0;
    while (true) {
      const { done, value } = await reader.read();
      remaining(ticket.expires);
      if (done) break;
      checkLimit(offset + value.byteLength, ticket.sizeBytes);
      bytes.set(value, offset);
      offset += value.byteLength;
    }
    if (offset !== bytes.length) sizeMismatch();
    return bytes;
  } finally {
    clearTimeout(timer);
    cancel();
  }
}

function contentHash(files: ReadonlyMap<string, Uint8Array>) {
  const hash = createHash('sha256');
  for (const path of [...files.keys()].sort()) {
    hash.update(path).update('\0').update(createHash('sha256').update(files.get(path)!).digest());
  }
  return hash.digest('hex');
}

async function unpack(bytes: Buffer, maxExpandedBytes: number) {
  try {
    const files = await readZipEntries(bytes, { maxFiles: MAX_UPLOAD_FILES, maxExpandedBytes, rejectSymlinks: true });
    for (const path of files.keys()) {
      if (path.split('/').some(part => part.trim() !== part)) throw new Error('Invalid path');
    }
    return files;
  } catch (error) {
    if (error instanceof ZipError && error.code === 'ZIP_TOO_LARGE') {
      throw new HtmlCommunityError(413, 'ZIP_TOO_LARGE', 'ZIP exceeds upload limits.');
    }
    throw new HtmlCommunityError(400, 'INVALID_ZIP', 'Invalid or unsupported ZIP archive.');
  }
}

async function prepare(bytes: Buffer, kind: UploadInput['kind'], maxBytes: number) {
  const raw = kind === 'zip' ? await unpack(bytes, 2 * maxBytes) : new Map([['index.html', bytes]]);
  try {
    const { shaken } = prepareHtmlUpload(raw, maxBytes);
    const entry = shaken.files.get(shaken.entryPath)!;
    if (!isUtf8(entry) || entry.includes(0) || !/<[a-z!]/i.test(new TextDecoder().decode(entry))) {
      throw new HtmlCommunityError(400, 'INVALID_HTML', 'Expected a UTF-8 HTML document.');
    }
    return shaken;
  } catch (error) {
    if (error instanceof TreeShakeError) throw new HtmlCommunityError(400, error.code, 'HTML entry required.');
    throw error;
  }
}

export type HtmlAgentUploads = ReturnType<typeof createHtmlAgentUploads>;

export function createHtmlAgentUploads({ origin, storage, tickets, policy, limiter = new WindowedRateLimiter() }: Dependencies) {
  // Use the existing private staging lifecycle as a fallback across process restarts.
  const objectKey = (id: string) => `${chatUploadPrefix}html-agent/${id}`;
  const timers = new Map<string, NodeJS.Timeout>();

  async function cleanup(id: string) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    await storage.deleteObject(objectKey(id)).catch(() => log.warn('Could not remove a staged HTML upload.'));
  }

  async function createUpload(viewer: HtmlCloudViewer, input: UploadInput) {
    const user = owner(viewer);
    const parsed = metadata.safeParse(input);
    if (!parsed.success) throw new HtmlCommunityError(400, 'INVALID_UPLOAD', 'Invalid HTML upload metadata.');
    const { kind, sizeBytes } = parsed.data;
    const maxBytes = policy.maxBundleBytesFor(viewer);
    checkLimit(sizeBytes, maxBytes);
    if (!await limiter.allow('html-agent-upload', user, { perKeyLimit: 15, windowMs: 60_000 })) {
      throw new HtmlCommunityError(429, 'RATE_LIMITED', 'Too many HTML upload requests.');
    }
    const uploadId = randomUUID();
    const expires = Date.now() + lifetimeMs;
    const ticket: Pending = { kind, sizeBytes, expires };
    await tickets.set(ticketKey(viewer, uploadId, 'pending'), JSON.stringify(ticket), 'PXAT', expires);
    const uploadUrl = new URL(`${htmlAgentUploadPath}/${uploadId}`, origin).href;
    return { uploadId, uploadUrl, method: 'PUT' as const, expiresAt: new Date(expires).toISOString(), maxBytes };
  }

  async function putUpload(viewer: HtmlCloudViewer, id: string, request: Request) {
    const pending = await tickets.getdel(ticketKey(viewer, id, 'pending'));
    if (!pending) unavailable();
    const ticket: Pending = JSON.parse(pending);
    const maxBytes = policy.maxBundleBytesFor(viewer);
    checkLimit(ticket.sizeBytes, maxBytes);
    const bytes = await readBody(request, ticket);
    const { files, optimization } = await prepare(bytes, ticket.kind, maxBytes);
    // Only retain the reviewed file set, independent of the original ZIP layout.
    const archive = await createZipArchive([...files].map(([name, data]) => ({ name, data })), { deflate: false });
    const ready: Ready = {
      contentHash: contentHash(files), sizeBytes: optimization.keptBytes,
      archiveBytes: archive.length, expires: ticket.expires,
    };
    const signal = AbortSignal.timeout(remaining(ready.expires));
    try {
      await storage.putObject(objectKey(id), archive, 'application/zip', archive.length, signal);
      await tickets.set(ticketKey(viewer, id, 'ready'), JSON.stringify(ready), 'PXAT', ready.expires);
      timers.set(id, setTimeout(() => void cleanup(id), remaining(ready.expires)).unref());
    } catch (error) {
      await cleanup(id);
      throw error;
    }
    return { contentHash: ready.contentHash, sizeBytes: ready.sizeBytes };
  }

  function verifyReady(viewer: HtmlCloudViewer, raw: string) {
    const ticket: Ready = JSON.parse(raw);
    remaining(ticket.expires);
    checkLimit(ticket.sizeBytes, policy.maxBundleBytesFor(viewer));
    return ticket;
  }

  async function inspectUpload(viewer: HtmlCloudViewer, id: string) {
    const raw = await tickets.get(ticketKey(viewer, id, 'ready'));
    if (!raw) unavailable();
    const { contentHash, sizeBytes } = verifyReady(viewer, raw);
    return { contentHash, sizeBytes };
  }

  async function consumeUpload(viewer: HtmlCloudViewer, id: string) {
    const raw = await tickets.getdel(ticketKey(viewer, id, 'ready'));
    if (!raw) unavailable();
    try {
      const ticket = verifyReady(viewer, raw);
      const archive = await storage.getObjectBuffer(objectKey(id), ticket.archiveBytes);
      if (archive.length !== ticket.archiveBytes) sizeMismatch();
      const bundle = await unpack(archive, ticket.archiveBytes);
      if (contentHash(bundle) !== ticket.contentHash) unavailable();
      const files = [...bundle].map(([path, data]) => ({
        path, contentBase64: Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('base64'),
      }));
      return { files, contentHash: ticket.contentHash, sizeBytes: ticket.sizeBytes };
    } finally {
      await cleanup(id);
    }
  }

  return { createUpload, putUpload, inspectUpload, consumeUpload };
}
