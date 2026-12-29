import { randomUUID } from 'node:crypto';
import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import type { SaveChatUpload } from '../contracts/cloud-bridge-request.ts';
import type { AuthEnv } from '../auth/index.ts';
import { hasMinRole, hasScope, isWorkspaceWritable } from '../contracts/auth.ts';
import type { StoragePort } from '../contracts/storage.ts';
import { chatUploadPrefix } from '../infra/upload-lifecycle.ts';

const lifetimeSeconds = 600;
const maxBytes = 50 * 1024 * 1024;
const upload = z.object({
  name: z.string().trim().min(1).max(260),
  relativePath: z.string().max(4096),
  chatId: z.string().uuid().optional(),
  mimeType: z.string().max(255),
  sizeBytes: z.number().int().positive(),
}).strict().refine(({ name, relativePath }) => {
  // The conversation store replaces the last segment with the sanitized filename.
  if (name === '.' || name === '..' || /[\\/]/.test(name)
    || [...name + relativePath].some(char => char.charCodeAt(0) < 32)) return false;
  const parts = relativePath.replace(/\\/g, '/').split('/').map(part => part.trim()).filter(part => part && part !== '.');
  if (parts.includes('..')) return false;
  parts.pop();
  return [...parts, name.slice(0, 180)].join('/').length <= 260;
});

interface Dependencies {
  auth: MiddlewareHandler<AuthEnv>;
  origin: string;
  storage: Pick<StoragePort, 'presignPut' | 'getObjectBuffer' | 'deleteObject'>;
  reserve(key: string, value: string, seconds: number): Promise<unknown>;
  consume(key: string): Promise<string | null>;
  allow(owner: string): Promise<boolean>;
  save: SaveChatUpload;
  cleanupFailed(): void;
}

// Keep the staging capability separate from the durable attachment ID. Only confirmation
// can write to the conversation store. A replayed PUT cannot change a saved attachment.
export function gameChatUploads(deps: Dependencies) {
  const app = new Hono<AuthEnv>();
  const authorize: MiddlewareHandler<AuthEnv> = async (c, next) => {
    const auth = c.get('auth');
    if (auth?.authMethod !== 'session_cookie' || !hasMinRole(auth, 'editor')
      || !isWorkspaceWritable(auth) || !hasScope(auth, 'projects:write')
      || c.req.header('origin') !== deps.origin
      || (c.req.header('sec-fetch-site') ?? 'same-origin') !== 'same-origin') {
      return c.json({ error: 'Conversation upload denied' }, 403);
    }
    c.header('Cache-Control', 'private, no-store');
    await next();
  };
  app.post('/tickets', deps.auth, authorize, bodyLimit({ maxSize: 32 * 1024, onError: c => c.json({ error: 'Metadata too large' }, 413) }), async c => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return c.json({ error: 'Invalid attachment JSON' }, 400);
    }
    const file = upload.safeParse(body);
    if (!file.success) return c.json({ error: 'Invalid attachment metadata' }, 400);
    if (file.data.sizeBytes > maxBytes) return c.json({ error: 'Uploaded file exceeds 50 MB limit' }, 413);
    const { workspaceId, userId } = c.get('auth');
    if (!await deps.allow(workspaceId + ':' + userId)) return c.json({ error: 'Too many uploads' }, 429);
    const uploadId = randomUUID();
    const uploadUrl = await deps.storage.presignPut(chatUploadPrefix + uploadId, {
      contentType: 'application/octet-stream', contentLength: file.data.sizeBytes, expiresInSec: lifetimeSeconds,
    });
    await deps.reserve(ticketKey(workspaceId, userId, uploadId), JSON.stringify(file.data), lifetimeSeconds);
    return c.json({ uploadId, uploadUrl }, 201);
  });
  app.post('/:uploadId/confirm', deps.auth, authorize, async c => {
    const uploadId = c.req.param('uploadId');
    if (!z.string().uuid().safeParse(uploadId).success) return c.json({ error: 'Invalid upload' }, 400);
    const { workspaceId, userId } = c.get('auth');
    const raw = await deps.consume(ticketKey(workspaceId, userId, uploadId));
    if (!raw) return c.json({ error: 'Unknown or expired upload' }, 404);
    const file = upload.parse(JSON.parse(raw));
    const key = chatUploadPrefix + uploadId;
    try {
      const bytes = await deps.storage.getObjectBuffer(key, file.sizeBytes);
      if (bytes.length !== file.sizeBytes) return c.json({ error: 'Upload size mismatch' }, 400);
      try {
        const attachment = await deps.save({ workspaceId, userId }, file, bytes);
        return c.json({ attachment });
      } catch (error) {
        const status = (error as { status?: unknown } | null)?.status;
        if (status !== 400 && status !== 413 && status !== 503) throw error;
        return c.json({ error: error instanceof Error ? error.message : 'Upload failed' }, status);
      }
    } finally {
      await deps.storage.deleteObject(key).catch(() => deps.cleanupFailed());
    }
  });
  return app;
}

function ticketKey(workspace: string, user: string, id: string) {
  return ['game-chat-upload', workspace, user, id].join(':');
}
