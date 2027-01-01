import { and, desc, eq } from 'drizzle-orm';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import {
  MEDIA_THREAD_MAX_IDS_PER_TURN,
  MEDIA_THREAD_MAX_ID_LEN,
  MEDIA_THREAD_MAX_SCENE_LEN,
  MEDIA_THREAD_MAX_TITLE_LEN,
  MEDIA_THREAD_MAX_TURNS,
  MEDIA_THREADS_MAX_ITEMS,
  appendMediaTurn,
  normalizeMediaThreadRecord,
  normalizeMediaThreadTitle,
  normalizeMediaThreadTurn,
  sameMediaThreadTurn,
  type MediaThreadRecord,
  type MediaThreadTurn,
} from '../../shared/media-threads.ts';
import type { AuthEnv } from '../auth/middleware.ts';
import { assertWorkspaceWritable, hasMinRole, hasScope, isWriteScope, type AuthContext, type PatScope } from '../contracts/auth.ts';
import { CloudError, isCloudError } from '../contracts/errors.ts';
import type { Database } from '../db/client.ts';
import { asInsert, asUpdate, type TypedUpdateValues } from '../db/helpers.ts';
import { mediaThreads } from '../db/schema/media-threads.ts';
import { readJsonBody as readRawJsonBody } from './workspace-route-helpers.ts';

const safeIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(MEDIA_THREAD_MAX_ID_LEN)
  .refine((value) => !/[\x00-\x1f\x7f]/.test(value), 'Invalid identifier');

const turnSchema = z.object({
  kind: z.enum(['image', 'video', 'music']),
  scene: z
    .string()
    .trim()
    .min(1)
    .max(MEDIA_THREAD_MAX_SCENE_LEN)
    .refine((value) => !/[\x00-\x1f\x7f]/.test(value), 'Invalid scene'),
  sound: z.enum(['music', 'speech', 'sfx']).optional(),
  ids: z.array(safeIdSchema).min(1).max(MEDIA_THREAD_MAX_IDS_PER_TURN),
});

const appendBodySchema = z.object({
  id: safeIdSchema.optional(),
  turn: turnSchema,
  updatedAt: z.number().finite().positive().optional(),
});

const importThreadSchema = z.object({
  id: safeIdSchema,
  turns: z.array(turnSchema).min(1).max(MEDIA_THREAD_MAX_TURNS),
  title: z.string().max(MEDIA_THREAD_MAX_TITLE_LEN * 2).optional(),
  pinned: z.boolean().optional(),
  updatedAt: z.number().finite().positive().optional(),
});

const importBodySchema = z.object({
  threads: z.array(importThreadSchema).max(MEDIA_THREADS_MAX_ITEMS),
});

const patchBodySchema = z
  .object({
    title: z.string().max(MEDIA_THREAD_MAX_TITLE_LEN * 2).optional(),
    pinned: z.boolean().optional(),
  })
  .refine((value) => value.title !== undefined || value.pinned !== undefined, 'At least one field is required');

export interface MediaThreadOwner {
  readonly workspaceId: string;
  readonly userId: string;
}

export interface MediaThreadStore {
  list(owner: MediaThreadOwner): Promise<MediaThreadRecord[]>;
  get(owner: MediaThreadOwner, threadId: string): Promise<MediaThreadRecord | null>;
  append(
    owner: MediaThreadOwner,
    input: { id?: string; turn: MediaThreadTurn; updatedAt?: number },
  ): Promise<{ thread: MediaThreadRecord; created: boolean } | null>;
  importLegacy(owner: MediaThreadOwner, threads: readonly MediaThreadRecord[]): Promise<{ imported: number }>;
  update(
    owner: MediaThreadOwner,
    threadId: string,
    changes: { title?: string; pinned?: boolean },
  ): Promise<MediaThreadRecord | null>;
  remove(owner: MediaThreadOwner, threadId: string): Promise<boolean>;
}

function rowToRecord(row: typeof mediaThreads.$inferSelect): MediaThreadRecord | null {
  const rawTurns = Array.isArray(row.turns) ? row.turns : [];
  const turns: MediaThreadTurn[] = [];
  for (const item of rawTurns) {
    const normalized = normalizeMediaThreadTurn(item);
    if (normalized) turns.push(normalized);
  }
  if (!turns.length) return null;
  const title = normalizeMediaThreadTitle(row.title);
  return {
    id: row.threadId,
    turns,
    ...(title ? { title } : {}),
    ...(row.pinned ? { pinned: true } : {}),
    updatedAt: row.updatedAt.getTime(),
  };
}

function normalizeTimestamp(ms?: number): Date {
  if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) {
    const clamped = Math.min(ms, Date.now() + 60_000);
    return new Date(Math.floor(clamped));
  }
  return new Date();
}

export function createPgMediaThreadStore(db: Database): MediaThreadStore {
  return {
    async list(owner) {
      const rows = await db
        .select()
        .from(mediaThreads)
        .where(and(eq(mediaThreads.workspaceId, owner.workspaceId), eq(mediaThreads.userId, owner.userId)))
        .orderBy(desc(mediaThreads.pinned), desc(mediaThreads.updatedAt))
        .limit(MEDIA_THREADS_MAX_ITEMS);
      const out: MediaThreadRecord[] = [];
      for (const row of rows) {
        const record = rowToRecord(row);
        if (record) out.push(record);
      }
      return out;
    },

    async get(owner, threadId) {
      const [row] = await db
        .select()
        .from(mediaThreads)
        .where(
          and(
            eq(mediaThreads.workspaceId, owner.workspaceId),
            eq(mediaThreads.userId, owner.userId),
            eq(mediaThreads.threadId, threadId),
          ),
        )
        .limit(1);
      return row ? rowToRecord(row) : null;
    },

    async append(owner, input) {
      const turn = normalizeMediaThreadTurn(input.turn);
      if (!turn) throw new CloudError('INVALID_ARGUMENT', 'Invalid media thread turn', { status: 400 });
      const updatedAt = normalizeTimestamp(input.updatedAt);

      if (!input.id) {
        const threadId = turn.ids[0];
        const inserted = await db
          .insert(mediaThreads)
          .values(
            asInsert(mediaThreads, {
              workspaceId: owner.workspaceId,
              userId: owner.userId,
              threadId,
              pinned: false,
              turns: [turn],
              createdAt: updatedAt,
              updatedAt,
            }),
          )
          .onConflictDoNothing({
            target: [mediaThreads.workspaceId, mediaThreads.userId, mediaThreads.threadId],
          })
          .returning();
        if (inserted[0]) {
          const record = rowToRecord(inserted[0]);
          if (record) return { thread: record, created: true };
        }
        const existing = await this.get(owner, threadId);
        return existing ? { thread: existing, created: false } : null;
      }

      const targetId = input.id;
      return db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(mediaThreads)
          .where(
            and(
              eq(mediaThreads.workspaceId, owner.workspaceId),
              eq(mediaThreads.userId, owner.userId),
              eq(mediaThreads.threadId, targetId),
            ),
          )
          .for('update')
          .limit(1);
        if (!existing) return null;

        const currentTurns = (Array.isArray(existing.turns) ? existing.turns : [])
          .map(normalizeMediaThreadTurn)
          .filter((item): item is MediaThreadTurn => item !== null);
        const lastTurn = currentTurns[currentTurns.length - 1];
        if (lastTurn && sameMediaThreadTurn(lastTurn, turn)) {
          const record = rowToRecord(existing);
          return record ? { thread: record, created: false } : null;
        }
        const nextTurns = appendMediaTurn(currentTurns, turn).slice(-MEDIA_THREAD_MAX_TURNS);
        const nextUpdatedAt = updatedAt.getTime() > existing.updatedAt.getTime() ? updatedAt : existing.updatedAt;
        const [updated] = await tx
          .update(mediaThreads)
          .set(
            asUpdate(mediaThreads, {
              turns: nextTurns,
              updatedAt: nextUpdatedAt,
            }),
          )
          .where(
            and(
              eq(mediaThreads.workspaceId, owner.workspaceId),
              eq(mediaThreads.userId, owner.userId),
              eq(mediaThreads.threadId, targetId),
            ),
          )
          .returning();
        const record = updated ? rowToRecord(updated) : null;
        return record ? { thread: record, created: false } : null;
      });
    },

    async importLegacy(owner, threads) {
      const normalized = threads
        .map(normalizeMediaThreadRecord)
        .filter((item): item is MediaThreadRecord => item !== null)
        .slice(0, MEDIA_THREADS_MAX_ITEMS);
      if (!normalized.length) return { imported: 0 };

      const values = normalized.map((thread) => {
        const ts = normalizeTimestamp(thread.updatedAt);
        return asInsert(mediaThreads, {
          workspaceId: owner.workspaceId,
          userId: owner.userId,
          threadId: thread.id,
          title: thread.title ?? null,
          pinned: Boolean(thread.pinned),
          turns: thread.turns,
          createdAt: ts,
          updatedAt: ts,
        });
      });

      const inserted = await db
        .insert(mediaThreads)
        .values(values)
        .onConflictDoNothing({
          target: [mediaThreads.workspaceId, mediaThreads.userId, mediaThreads.threadId],
        })
        .returning({ threadId: mediaThreads.threadId });
      return { imported: inserted.length };
    },

    async update(owner, threadId, changes) {
      const patch: TypedUpdateValues<typeof mediaThreads> = {};
      if (changes.title !== undefined) {
        const nextTitle = normalizeMediaThreadTitle(changes.title);
        if (!nextTitle) throw new CloudError('INVALID_ARGUMENT', 'Title must not be empty', { status: 400 });
        patch.title = nextTitle;
      }
      if (changes.pinned !== undefined) {
        patch.pinned = Boolean(changes.pinned);
      }
      if (!Object.keys(patch).length) return this.get(owner, threadId);

      const [updated] = await db
        .update(mediaThreads)
        .set(asUpdate(mediaThreads, patch))
        .where(
          and(
            eq(mediaThreads.workspaceId, owner.workspaceId),
            eq(mediaThreads.userId, owner.userId),
            eq(mediaThreads.threadId, threadId),
          ),
        )
        .returning();
      return updated ? rowToRecord(updated) : null;
    },

    async remove(owner, threadId) {
      const deleted = await db
        .delete(mediaThreads)
        .where(
          and(
            eq(mediaThreads.workspaceId, owner.workspaceId),
            eq(mediaThreads.userId, owner.userId),
            eq(mediaThreads.threadId, threadId),
          ),
        )
        .returning({ threadId: mediaThreads.threadId });
      return deleted.length > 0;
    },
  };
}

export interface MediaThreadRoutesDeps {
  readonly store: MediaThreadStore;
  readonly getAuth?: (c: Context) => AuthContext | undefined;
}

function resolveAuth(c: Context, deps: MediaThreadRoutesDeps): AuthContext {
  const ctx = deps.getAuth ? deps.getAuth(c) : ((c.get as (key: string) => unknown)('auth') as AuthContext | undefined);
  if (!ctx || !ctx.workspaceId || !ctx.userId) {
    throw new CloudError('UNAUTHORIZED', 'Authentication required', { status: 401 });
  }
  return ctx;
}

function assertAuthorized(ctx: AuthContext, scope: PatScope, write = false): void {
  if (write || isWriteScope(scope)) {
    assertWorkspaceWritable(ctx);
  }
  if (!hasScope(ctx, scope)) {
    throw new CloudError('INSUFFICIENT_SCOPE', `Missing required scope: ${scope}`, { status: 403 });
  }
  if (write && !hasMinRole(ctx, 'editor')) {
    throw new CloudError('FORBIDDEN', 'Workspace editor role or higher is required', { status: 403 });
  }
}

async function readJsonObject(c: Context): Promise<Record<string, unknown>> {
  const body = await readRawJsonBody(c);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new CloudError('INVALID_ARGUMENT', 'Request body must be a JSON object', { status: 400 });
  }
  return body as Record<string, unknown>;
}

function requireThreadId(c: Context): string {
  const raw = c.req.param('threadId');
  const parsed = safeIdSchema.safeParse(raw);
  if (!parsed.success) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid threadId', { status: 400 });
  }
  return parsed.data;
}

export function createMediaThreadRoutes(deps: MediaThreadRoutesDeps): Hono {
  const app = new Hono();
  app.onError((error, c) => {
    if (isCloudError(error)) {
      return c.json(error.toJSON(), error.status as ContentfulStatusCode, { 'Cache-Control': 'private, no-store' });
    }
    return c.json({ code: 'INTERNAL_ERROR', error: 'Unexpected media thread error' }, 500, {
      'Cache-Control': 'private, no-store',
    });
  });

  app.get('/', async (c) => {
    const auth = resolveAuth(c, deps);
    assertAuthorized(auth, 'assets:read');
    const threads = await deps.store.list({ workspaceId: auth.workspaceId, userId: auth.userId });
    return c.json({ threads }, 200, { 'Cache-Control': 'private, no-store' });
  });

  app.get('/:threadId', async (c) => {
    const auth = resolveAuth(c, deps);
    assertAuthorized(auth, 'assets:read');
    const threadId = requireThreadId(c);
    const thread = await deps.store.get({ workspaceId: auth.workspaceId, userId: auth.userId }, threadId);
    if (!thread) {
      throw new CloudError('NOT_FOUND', 'Media thread not found', { status: 404 });
    }
    return c.json({ thread }, 200, { 'Cache-Control': 'private, no-store' });
  });

  app.post(
    '/',
    bodyLimit({
      maxSize: 64 * 1024,
      onError: (c) => c.json({ code: 'PAYLOAD_TOO_LARGE', error: 'Payload too large' }, 413),
    }),
    async (c) => {
      const auth = resolveAuth(c, deps);
      assertAuthorized(auth, 'assets:write', true);
      const parsed = appendBodySchema.safeParse(await readJsonObject(c));
      if (!parsed.success) {
        throw new CloudError('INVALID_ARGUMENT', 'Invalid media thread payload', { status: 400 });
      }
      const turn = normalizeMediaThreadTurn(parsed.data.turn);
      if (!turn) {
        throw new CloudError('INVALID_ARGUMENT', 'Invalid media thread turn', { status: 400 });
      }
      const result = await deps.store.append(
        { workspaceId: auth.workspaceId, userId: auth.userId },
        { id: parsed.data.id, turn, updatedAt: parsed.data.updatedAt },
      );
      if (!result) {
        throw new CloudError('NOT_FOUND', 'Media thread not found', { status: 404 });
      }
      return c.json({ thread: result.thread }, result.created ? 201 : 200, { 'Cache-Control': 'private, no-store' });
    },
  );

  app.post(
    '/import',
    bodyLimit({
      maxSize: 256 * 1024,
      onError: (c) => c.json({ code: 'PAYLOAD_TOO_LARGE', error: 'Payload too large' }, 413),
    }),
    async (c) => {
      const auth = resolveAuth(c, deps);
      assertAuthorized(auth, 'assets:write', true);
      const parsed = importBodySchema.safeParse(await readJsonObject(c));
      if (!parsed.success) {
        throw new CloudError('INVALID_ARGUMENT', 'Invalid media thread import payload', { status: 400 });
      }
      const normalized = parsed.data.threads
        .map(normalizeMediaThreadRecord)
        .filter((item): item is MediaThreadRecord => item !== null);
      const result = await deps.store.importLegacy({ workspaceId: auth.workspaceId, userId: auth.userId }, normalized);
      return c.json(result, 200, { 'Cache-Control': 'private, no-store' });
    },
  );

  app.patch(
    '/:threadId',
    bodyLimit({
      maxSize: 16 * 1024,
      onError: (c) => c.json({ code: 'PAYLOAD_TOO_LARGE', error: 'Payload too large' }, 413),
    }),
    async (c) => {
      const auth = resolveAuth(c, deps);
      assertAuthorized(auth, 'assets:write', true);
      const threadId = requireThreadId(c);
      const parsed = patchBodySchema.safeParse(await readJsonObject(c));
      if (!parsed.success) {
        throw new CloudError('INVALID_ARGUMENT', 'Invalid media thread update payload', { status: 400 });
      }
      const thread = await deps.store.update({ workspaceId: auth.workspaceId, userId: auth.userId }, threadId, parsed.data);
      if (!thread) {
        throw new CloudError('NOT_FOUND', 'Media thread not found', { status: 404 });
      }
      return c.json({ thread }, 200, { 'Cache-Control': 'private, no-store' });
    },
  );

  app.delete('/:threadId', async (c) => {
    const auth = resolveAuth(c, deps);
    assertAuthorized(auth, 'assets:write', true);
    const threadId = requireThreadId(c);
    const deleted = await deps.store.remove({ workspaceId: auth.workspaceId, userId: auth.userId }, threadId);
    return c.json({ ok: true, deleted }, 200, { 'Cache-Control': 'private, no-store' });
  });

  return app;
}

export function mountMediaThreadRoutes(
  app: Hono<AuthEnv>,
  deps: { auth: MiddlewareHandler<AuthEnv>; db: Database },
): void {
  const router = createMediaThreadRoutes({ store: createPgMediaThreadStore(deps.db) });
  app.use('/motion-api/media-threads/*', deps.auth);
  app.route('/motion-api/media-threads', router);
  app.use('/cloud-api/media-threads/*', deps.auth);
  app.route('/cloud-api/media-threads', router);
}
