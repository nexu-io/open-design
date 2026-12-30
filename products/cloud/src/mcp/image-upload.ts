import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import { imageUploadLimit, imageUploadTypes } from '../../shared/mcp-image-upload.ts';
import { isSha256Hex, isUuid, validateStableRequestId } from '../../shared/project-validation.ts';
import type { AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import type { StoragePort } from '../contracts/storage.ts';
import type { Database } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { uploadTickets as tickets } from '../db/schema/blobs-assets.ts';
import { idempotencyReceipts as receipts } from '../db/schema/jobs.ts';
import { uploadStagingKey } from '../infra/storage.ts';
import type { AssetLibraryService } from '../services/asset-library-service.ts';
import { inspectUploadImage, imageValidationMessages } from '../services/upload-image-metadata.ts';
import { validateSafeFilename } from '../services/asset-library-validation.ts';
import { deterministicUuid } from '../services/shelf-asset-store.ts';
import { requireToolScopes } from './tool-scopes.ts';

export const imageUploadPath = '/cloud-api/mcp/image-upload';
const ttl = 5 * 60_000;
type Ticket = typeof tickets.$inferSelect;
type Dependencies = {
  db: Database;
  storage: StoragePort;
  assets: Pick<AssetLibraryService, 'libraryQuota' | 'confirmUploadTicket'>;
  origin: string;
};

function invalid(message: string, status = 400): never {
  throw new CloudError('INVALID_ARGUMENT', message, { status, applied: false });
}

function digest(input: Buffer | string) {
  return createHash('sha256').update(input).digest('hex');
}

function conflict(): never {
  throw new CloudError('REQUEST_ID_CONFLICT', 'This requestId already identifies another upload.', { status: 409 });
}

function progress(ticket: Ticket): Record<string, unknown> {
  const uploadId = ticket.id;
  if (ticket.state === 'committed') {
    const { assetId, versionId } = ticket.resultPayload ?? {};
    return { state: 'committed', uploadId, assetId, versionId, replayed: true };
  }
  if (ticket.state === 'uploaded' || ticket.state === 'processing') {
    return { state: ticket.state === 'uploaded' ? 'queued' : 'processing', uploadId, replayed: true };
  }
  if (ticket.state === 'failed') {
    if (ticket.error && imageValidationMessages.includes(ticket.error)) invalid(ticket.error);
    invalid('Image upload failed. Check file format, bytes and storage quota, then use a new requestId.');
  }
  if (ticket.state === 'expired' || ticket.expiresAt.getTime() <= Date.now()) {
    invalid('Upload expired or aborted. Prepare again with a new requestId.', 410);
  }
  return { state: ticket.resultPayload?.phase, uploadId };
}

// Read at most the declared length, even with a misleading Content-Length or streaming transport.
async function readFileBody(request: Request, length: number) {
  const reader = request.body?.getReader();
  if (!reader) invalid('Missing upload body.');
  const bytes = Buffer.alloc(length);
  let offset = 0;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void reader.cancel().catch(() => {});
  }, 60_000);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (timedOut) throw new CloudError('TIMEOUT', 'Upload timed out. Prepare a new upload.', { status: 408 });
      if (done) break;
      if (value.byteLength > length - offset) {
        void reader.cancel().catch(() => {});
        invalid('Upload exceeds declared size.', 413);
      }
      bytes.set(value, offset);
      offset += value.byteLength;
    }
    if (offset !== length) invalid('Upload interrupted or shorter than declared.');
    return bytes;
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}

// Reserve a full 16 MiB slot per request through the storage write: at most 64 MiB
// of raw body buffers per API process, even across different router instances.
// A local 429 protects that memory before PostgreSQL claims the shared ticket.
// It does not enforce a user or workspace rate limit across replicas.
let activeUploads = 0;
const uploadSlots = 4;

export function createImageUpload({ db, storage, assets, origin }: Dependencies) {
  // Compare and swap the entire phase, including the credential hash. Racing PUTs, aborts and
  // preparation retries on different replicas can never claim the same grant twice.
  async function transition(ticket: Ticket, phase: string, extra = {}, state: Ticket['state'] = 'issued', error?: string) {
    const now = new Date();
    const [changed] = await db.update(tickets).set(asUpdate(tickets, {
      state, error, updatedAt: now, resultPayload: { source: 'mcp_upload', mcpImage: true, phase, ...extra },
    })).where(and(
      eq(tickets.id, ticket.id), eq(tickets.workspaceId, ticket.workspaceId), eq(tickets.state, 'issued'),
      eq(tickets.resultPayload, ticket.resultPayload!), gt(tickets.expiresAt, now),
    )).returning();
    if (!changed) invalid('Upload already used, expired or changed. Retry prepare_upload with the same requestId.', 409);
    return changed;
  }

  async function call(auth: AuthContext, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (auth.role === 'viewer' || (auth.effectiveWriteAccess && auth.effectiveWriteAccess !== 'writable')) {
      throw new CloudError('FORBIDDEN', 'A writable workspace and editor role are required.', { status: 403 });
    }
    if (!auth.scopes.includes('assets:write')) {
      throw new CloudError('INSUFFICIENT_SCOPE', 'Reauthorize this connection with assets:write to upload images.', {
        status: 403, applied: false, details: { requiredScope: 'assets:write' },
      });
    }
    requireToolScopes(auth, ['assets:write']);
    if (auth.authMode !== 'dev' && auth.effectiveWriteAccess !== 'writable') {
      throw new CloudError('FORBIDDEN', 'Writable workspace required.', { status: 403 });
    }
    const requestId = validateStableRequestId(args.requestId);
    const uploadId = deterministicUuid(`mcp-image:${auth.workspaceId}:${auth.userId}:${requestId}`);
    const scope = and(eq(tickets.id, uploadId), eq(tickets.workspaceId, auth.workspaceId), eq(tickets.userId, auth.userId));
    const load = async () => (await db.select().from(tickets).where(scope).limit(1))[0];
    if (args.action !== 'prepare_upload' && args.uploadId !== uploadId) {
      throw new CloudError('FORBIDDEN', 'Upload does not belong to this user, workspace and requestId.', { status: 403 });
    }
    if (args.action === 'prepare_upload') {
      const filename = validateSafeFilename(args.filename);
      const { mimeType, sizeBytes, sha256 } = args;
      if (typeof mimeType !== 'string' || !imageUploadTypes.includes(mimeType) ||
          typeof sizeBytes !== 'number' || !Number.isSafeInteger(sizeBytes) || sizeBytes < 1 ||
          sizeBytes > imageUploadLimit || !isSha256Hex(sha256) || filename !== args.filename || filename.length > 200) {
        invalid('Expected a PNG, JPEG, WebP or GIF of 1 byte to 16 MiB and its SHA-256.');
      }
      let ticket = await load();
      if (!ticket) {
        // Bind the parameters before the quota upsert. Concurrent first requests must not
        // resize one another's capacity hold, even if they land on different API replicas.
        const inputHash = digest(JSON.stringify([filename, mimeType, sizeBytes, sha256]));
        const [binding] = await db.insert(receipts).values(asInsert(receipts, {
          workspaceId: auth.workspaceId, scope: `mcp-image-bind:${auth.userId}`, requestId,
          inputHash, state: 'completed', resourceId: uploadId,
        })).onConflictDoUpdate({
          target: [receipts.workspaceId, receipts.scope, receipts.requestId],
          set: asUpdate(receipts, { updatedAt: new Date() }),
          setWhere: eq(receipts.inputHash, inputHash),
        }).returning({ id: receipts.resourceId });
        if (!binding) conflict();
        await assets.libraryQuota.gateUpload(auth, uploadId, { purpose: 'library_asset', mimeType, sizeBytes, instantCommit: false });
        // The ticket PK and the quota reservation share the same workspace/user/request identity.
        await db.insert(tickets).values(asInsert(tickets, {
          id: uploadId, workspaceId: auth.workspaceId, userId: auth.userId, purpose: 'library_asset',
          filename, expectedMimeType: mimeType, expectedModality: 'image', expectedSha256: sha256, maxBytes: sizeBytes,
          s3StagingKey: uploadStagingKey(auth.workspaceId, uploadId), requestId: `mcp-image-${uploadId}`,
          state: 'issued', expiresAt: new Date(Date.now() + ttl),
          resultPayload: { source: 'mcp_upload', mcpImage: true, phase: 'issued' },
        })).onConflictDoNothing();
        ticket = await load();
      }
      if (!ticket || ticket.filename !== filename || ticket.expectedMimeType !== mimeType ||
          ticket.expectedSha256 !== sha256 || Number(ticket.maxBytes) !== sizeBytes) {
        conflict();
      }
      const current = progress(ticket);
      if (current.state !== 'issued') return current;
      const secret = randomBytes(32).toString('hex');
      await transition(ticket, 'issued', { hash: digest(secret) });
      return {
        ...current, method: 'PUT', uploadUrl: new URL(imageUploadPath, origin).href, expiresAt: ticket.expiresAt.toISOString(),
        headers: { Authorization: `Bearer ${uploadId}.${secret}`, 'Content-Type': mimeType, 'Content-Length': String(sizeBytes) },
      };
    }
    const ticket = await load();
    if (!ticket) invalid('Unknown upload. Call prepare_upload first.', 404);
    if (args.action === 'abort_upload' && ticket.state === 'issued') {
      await transition(ticket, 'aborted', {}, 'expired');
      await storage.deleteObject(ticket.s3StagingKey).catch(() => {});
      return { state: 'aborted', uploadId };
    }
    const current = progress(ticket);
    if (ticket.state !== 'issued') return current;
    if (current.state !== 'ready') invalid('Upload incomplete. Finish the PUT or abort_upload before restarting.', 409);
    const result = await assets.confirmUploadTicket(auth, uploadId, { mcpImage: true });
    return result.state === 'committed' ? progress(await load())
      : { uploadId, state: result.state === 'uploaded' ? 'queued' : result.state, replayed: result.replayed };
  }

  // No browser session or MCP access token is accepted here. The capability only stages one
  // predeclared digest. Publishing it still requires live workspace authorization via MCP.
  async function put(request: Request): Promise<Response> {
    const match = /^Bearer ([a-f0-9-]{36})\.([a-f0-9]{64})$/.exec(request.headers.get('authorization') ?? '');
    const source = request.headers.get('origin');
    if (!match || !isUuid(match[1]) || (source && source !== new URL(origin).origin)) {
      throw new CloudError('FORBIDDEN', 'One-time upload authorization required.', { status: 403 });
    }
    const [ticket] = await db.select().from(tickets).where(eq(tickets.id, match[1])).limit(1);
    if (!ticket || ticket.resultPayload?.mcpImage !== true || ticket.resultPayload.hash !== digest(match[2])) {
      throw new CloudError('FORBIDDEN', 'Invalid or already used upload authorization.', { status: 403 });
    }
    progress(ticket);
    const length = Number(ticket.maxBytes);
    if (length > imageUploadLimit || request.headers.get('content-length') !== String(length)) invalid('Wrong content length.', 413);
    const type = request.headers.get('content-type');
    if (!type || type !== ticket.expectedMimeType || request.headers.has('content-encoding')) invalid('Wrong content type.', 415);
    if (activeUploads >= uploadSlots) {
      throw new CloudError('RATE_LIMITED', 'Upload busy. Retry this PUT before expiry.', { status: 429, retryable: true });
    }
    activeUploads++;
    try {
      const claimed = await transition(ticket, 'receiving');
      try {
        const bytes = await readFileBody(request, length);
        if (digest(bytes) !== ticket.expectedSha256) invalid('SHA-256 mismatch.');
        if (type === 'image/webp' || type === 'image/gif') await inspectUploadImage(bytes, type);
        await storage.putObject(ticket.s3StagingKey, bytes, type, length);
        await transition(claimed, 'ready');
        return Response.json({ state: 'ready' }, { headers: { 'Cache-Control': 'no-store' } });
      } catch (error) {
        await storage.deleteObject(ticket.s3StagingKey).catch(() => {});
        const reason = error instanceof CloudError && imageValidationMessages.includes(error.message) ? error.message : undefined;
        await transition(claimed, 'failed', {}, 'failed', reason).catch(() => {});
        if (error instanceof CloudError) throw error;
        invalid('Upload interrupted. Prepare again with a new requestId.', 409);
      }
    } finally {
      activeUploads--;
    }
  }
  return { call, put };
}
