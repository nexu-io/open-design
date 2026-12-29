import { isUtf8 } from 'node:buffer';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { apiUrl } from '../../../shared/api-paths.ts';
import { createZipArchive, readZipEntries, ZipError } from '../../../shared/browser-zip.ts';
import { TreeShakeError } from '../../../shared/html-bundle-treeshake.ts';
import { hasMinRole, hasScope, isWorkspaceWritable, type AuthContext } from '../../contracts/auth.ts';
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
const transferMs = 5 * 60_000;
const metadata = z.object({
  kind: z.enum(['html', 'zip']),
  filename: z.string().trim().min(1).max(260).regex(/^[^/\\:\x00-\x1f\x7f]+$/),
  sizeBytes: z.number().int().positive(),
}).strict().refine(file => (file.kind === 'zip' ? /\.zip$/i : /\.html?$/i).test(file.filename));

type UploadInput = z.input<typeof metadata>;
type Pending = { kind: UploadInput['kind']; sizeBytes: number; expires: number };
type Transfer = Pending & {
  ownerId: string;
  maxBytes: number;
  readyExpires: number;
  digest: string;
  connection: { method: 'oauth_bearer' | 'pat'; tokenId: string; workspaceId: string; userId: string };
};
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

export function canStageHtml(auth: AuthContext) {
  return ['pat', 'oauth_bearer', 'oidc_jwt', 'pilot_turn'].includes(auth.authMethod)
    && hasMinRole(auth, 'editor') && isWorkspaceWritable(auth)
    && hasScope(auth, 'projects:write') && hasScope(auth, 'mcp:tools');
}

function transferKey(id: string) {
  if (!z.string().uuid().safeParse(id).success) unavailable();
  return `html-agent:transfer:${id}`;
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

  async function createUpload(viewer: HtmlCloudViewer, input: UploadInput, auth?: AuthContext) {
    const user = owner(viewer);
    if (auth && !canStageHtml(auth)) {
      throw new HtmlCommunityError(403, 'FORBIDDEN', 'HTML upload denied.');
    }
    const parsed = metadata.safeParse(input);
    if (!parsed.success) throw new HtmlCommunityError(400, 'INVALID_UPLOAD', 'Invalid HTML upload metadata.');
    const { kind, sizeBytes } = parsed.data;
    const maxBytes = policy.maxBundleBytesFor(viewer);
    checkLimit(sizeBytes, maxBytes);
    if (!await limiter.allow('html-agent-upload', user, { perKeyLimit: 15, windowMs: 60_000 })) {
      throw new HtmlCommunityError(429, 'RATE_LIMITED', 'Too many HTML upload requests.');
    }
    const uploadId = randomUUID();
    const url = new URL(`${htmlAgentUploadPath}/${uploadId}`, origin);
    const contentType = kind === 'html' ? 'text/html' : 'application/zip';
    const method = 'PUT' as const;
    if (auth?.tokenId && (auth.authMethod === 'oauth_bearer' || auth.authMethod === 'pat')) {
      const now = Date.now();
      const expires = now + transferMs;
      const secret = 'om_hu_' + randomBytes(32).toString('base64url');
      const transfer: Transfer = {
        ownerId: user, kind, sizeBytes, expires, maxBytes, readyExpires: now + lifetimeMs,
        digest: createHash('sha256').update(secret).digest('hex'),
        connection: { method: auth.authMethod, tokenId: auth.tokenId, workspaceId: auth.workspaceId, userId: auth.userId },
      };
      await tickets.set(transferKey(uploadId), JSON.stringify(transfer), 'PXAT', expires);
      url.searchParams.set('ticket', secret);
      return {
        uploadId, uploadUrl: url.href, method, contentType, expiresAt: new Date(expires).toISOString(), maxBytes,
        instructions: 'PUT the raw file once to uploadUrl with Content-Type: ' + contentType +
          '. No Authorization, cookies or redirects. Keep the URL private. On failure call prepare_upload again.',
      };
    }

    // Other clients continue using their authenticated transport.
    const expires = Date.now() + lifetimeMs;
    const ticket: Pending = { kind, sizeBytes, expires };
    await tickets.set(ticketKey(viewer, uploadId, 'pending'), JSON.stringify(ticket), 'PXAT', expires);
    return { uploadId, uploadUrl: url.href, method, contentType, expiresAt: new Date(expires).toISOString(), maxBytes,
      instructions: 'Use the connected client for authenticated PUT. If unavailable, upload in Studio.' };
  }

  async function readTransfer(id: string, request: Request) {
    const raw = await tickets.get(transferKey(id));
    const secrets = new URL(request.url).searchParams.getAll('ticket');
    if (!raw) {
      if (secrets.length) unavailable();
      return null;
    }
    const transfer: Transfer = JSON.parse(raw);
    remaining(transfer.expires);
    if (secrets.length && (secrets.length !== 1 || !/^om_hu_[\w-]{43}$/.test(secrets[0]!) ||
        createHash('sha256').update(secrets[0]!).digest('hex') !== transfer.digest)) unavailable();
    return transfer;
  }

  async function uploadConnection(id: string, request: Request) {
    if (!new URL(request.url).searchParams.has('ticket')) unavailable();
    const transfer = await readTransfer(id, request);
    if (!transfer) unavailable();
    return transfer.connection;
  }

  async function putUpload(viewer: HtmlCloudViewer, id: string, request: Request, auth?: AuthContext,
    stillActive?: () => Promise<boolean>) {
    const transfer = await readTransfer(id, request);
    if (transfer) {
      if (!auth || !canStageHtml(auth)) unavailable();
      const link = transfer.connection;
      if (owner(viewer) !== transfer.ownerId || auth.tokenId !== link.tokenId || auth.authMethod !== link.method
        || auth.workspaceId !== link.workspaceId || auth.userId !== link.userId) unavailable();
    }
    // Both transports claim the same record across API replicas.
    const pending = await tickets.getdel(transfer ? transferKey(id) : ticketKey(viewer, id, 'pending'));
    if (!pending) unavailable();
    const ticket: Pending = JSON.parse(pending);
    const mime = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
    const expectedType = ticket.kind === 'html' ? 'text/html' : 'application/zip';
    const genericBearerUpload = request.headers.has('authorization') && (!mime || mime === 'application/octet-stream');
    if (transfer && !genericBearerUpload && mime !== expectedType) {
      throw new HtmlCommunityError(400, 'INVALID_UPLOAD', 'File type does not match the upload.');
    }
    const currentMax = policy.maxBundleBytesFor(viewer);
    const maxBytes = transfer ? Math.min(transfer.maxBytes, currentMax) : currentMax;
    checkLimit(ticket.sizeBytes, maxBytes);
    const bytes = await readBody(request, ticket);
    const { files, optimization } = await prepare(bytes, ticket.kind, maxBytes);
    // Only retain the reviewed file set, independent of the original ZIP layout.
    const archive = await createZipArchive([...files].map(([name, data]) => ({ name, data })), { deflate: false });
    const ready: Ready = {
      contentHash: contentHash(files), sizeBytes: optimization.keptBytes,
      archiveBytes: archive.length, expires: transfer?.readyExpires ?? ticket.expires,
    };
    const signal = AbortSignal.timeout(remaining(ticket.expires));
    try {
      await storage.putObject(objectKey(id), archive, 'application/zip', archive.length, signal);
      if (stillActive && !await stillActive()) unavailable();
      remaining(ticket.expires);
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

  return { createUpload, uploadConnection, putUpload, inspectUpload, consumeUpload };
}
