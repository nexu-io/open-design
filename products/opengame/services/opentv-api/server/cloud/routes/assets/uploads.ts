import { randomUUID } from 'node:crypto';
import { CopyObjectCommand } from '@aws-sdk/client-s3';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { validUpload } from '../../../../../../packages/opentv-shared/cloud-contracts.ts';
import { detectMediaMimeType } from '../../auth/amr.ts';
import { blobKey, IMMUTABLE_BLOB_CACHE_CONTROL, temporaryKey, type Storage } from '../../storage/index.ts';
import {
  MAX_UPLOAD_FILE_BYTES,
  MAX_UPLOAD_PARTS,
  parseUploadPartBytes,
  validateUploadPartBytes,
} from '../../upload-config.ts';
import { body, digest, name, router, transaction, tvProjectReadableSql } from '../projects/common.ts';
import {
  inferFromPath,
  mimeToAssetKind,
  resolveDeclaredUploadMime,
  safeInlineContentType,
  sanitizeUploadFilename,
} from './media.ts';
import { bucketOf, metadata, removeObject } from './objects.ts';

export interface UploadsOptions {
  partSizeBytes?: number;
  env?: NodeJS.ProcessEnv;
}

const initSchema = z.object({
  projectId: name.nullish().transform(id => id ?? undefined),
  sizeBytes: z.int().positive().max(MAX_UPLOAD_FILE_BYTES),
  sha256: digest.optional(),
  filename: z.string().max(512).nullish().transform(raw => sanitizeUploadFilename(raw)),
  mimeType: z.string().max(256).nullish().transform(raw => (typeof raw === 'string' ? raw.trim() || undefined : undefined)),
}).refine(validUpload);
const commitSchema = z.object({
  parts: z.array(z.object({
    partNumber: z.int().positive(),
    etag: z.string().regex(/^"?[a-fA-F0-9]{32}"?$/),
  })).min(1).max(MAX_UPLOAD_PARTS),
}).refine(({ parts }) => parts.every((p, i) => p.partNumber === i + 1));

async function bind(
  client: PoolClient,
  workspace: string,
  project: string | null | undefined,
  sha: string,
  meta?: { filename?: string; mimeType?: string },
) {
  if (!project) return { blobSha256: sha };
  const assetId = randomUUID();
  const filename = sanitizeUploadFilename(meta?.filename);
  const mimeType = safeInlineContentType(meta?.mimeType) ?? safeInlineContentType(inferFromPath(filename)?.mimeType);
  const kind = mimeToAssetKind(mimeType) ?? inferFromPath(filename)?.kind;
  await client.query(
    `INSERT INTO tv_project_assets(workspace_id, project_id, asset_id, blob_sha256, filename, mime_type)
    VALUES ($1, $2, $3, $4, $5, $6)`,
    [workspace, project, assetId, sha, filename ?? null, mimeType ?? null],
  );
  return {
    blobSha256: sha,
    asset: {
      projectId: project,
      assetId,
      blobSha256: sha,
      ...(filename ? { name: filename } : {}),
      ...(mimeType ? { mimeType } : {}),
      ...(kind ? { kind } : {}),
    },
  };
}

export function uploads(db: Pool, store: Storage, options: UploadsOptions = {}) {
  const partSizeBytes = options.partSizeBytes !== undefined
    ? validateUploadPartBytes(options.partSizeBytes)
    : parseUploadPartBytes(options.env ?? process.env);
  const app = router();
  app.post('/init', async c => {
    const actor = c.get('actor');
    if (!actor.writable) return c.json({ error: 'read_only' }, 403);
    const { workspaceId, memberId } = actor;
    const wsType = actor.workspaceType ?? 'personal';
    const { projectId, sizeBytes, sha256, filename, mimeType: rawMimeType } = await body(c, initSchema);
    const declaredMime = resolveDeclaredUploadMime(filename, rawMimeType);
    if (projectId) {
      const project = await db.query(
        `SELECT owner_member_id FROM tv_projects p
        WHERE p.workspace_id = $1 AND p.project_id = $2
          AND ${tvProjectReadableSql('p.', '$3', '$4')}`,
        [workspaceId, projectId, wsType, memberId],
      );
      if (!project.rowCount) return c.notFound();
      if (wsType === 'team' && project.rows[0].owner_member_id !== memberId) {
        return c.json({ error: 'forbidden' }, 403);
      }
    }
    if (sha256) {
      const hit = await transaction(db, async client => {
        // In a team workspace, only allow CAS dedup when the caller can read at least one
        // visible project asset referencing this digest (OPEND-8266 review #06/#07).
        if (wsType === 'team') {
          const visibleRef = await client.query(
            `SELECT 1 FROM tv_project_assets a
            JOIN tv_projects p ON p.workspace_id = a.workspace_id AND p.project_id = a.project_id
            WHERE a.workspace_id = $1 AND a.blob_sha256 = $2
              AND ${tvProjectReadableSql('p.', '$3', '$4')}
            LIMIT 1`,
            [workspaceId, sha256, wsType, memberId],
          );
          if (!visibleRef.rowCount) return;
        }
        const { rowCount, rows } = await client.query<{ mime_type?: string | null }>(
          `UPDATE tv_workspace_blobs
          SET unreferenced_at = CASE WHEN ref_count = 0 THEN now() END,
              mime_type = COALESCE(NULLIF(mime_type, ''), $4)
          WHERE workspace_id = $1 AND sha256 = $2 AND size_bytes = $3
          RETURNING mime_type`,
          [workspaceId, sha256, sizeBytes, declaredMime ?? null],
        );
        if (!rowCount || !await store.exists(blobKey(workspaceId, sha256))) return;
        const effectiveMime = safeInlineContentType(rows?.[0]?.mime_type) ?? declaredMime;
        return bind(client, workspaceId, projectId, sha256, { filename, mimeType: effectiveMime });
      });
      if (hit) return c.json({ deduplicated: true, ...hit });
    }
    const uploadId = randomUUID();
    const Key = temporaryKey(workspaceId, uploadId);
    const UploadId = await store.begin(Key, declaredMime);
    try {
      // Bind each URL to its expected length, including the short last part.
      const expiresAt = new Date(Date.now() + 900000).toISOString();
      const parts = await Promise.all(Array.from({ length: Math.ceil(sizeBytes / partSizeBytes) }, async (_, i) => {
        const partNumber = i + 1;
        const contentLength = Math.min(sizeBytes - i * partSizeBytes, partSizeBytes);
        const putUrl = await store.signPart(Key, UploadId, partNumber, contentLength);
        return { partNumber, putUrl, expiresAt };
      }));
      await db.query(`INSERT INTO tv_upload_sessions(workspace_id, upload_id, project_id, member_id,
        size_bytes, part_size_bytes, expected_sha256, multipart_id, filename, mime_type, expires_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now() + interval '24 hours')`,
        [workspaceId, uploadId, projectId, memberId, sizeBytes, partSizeBytes, sha256, UploadId, filename ?? null, declaredMime ?? null]);
      return c.json({ deduplicated: false, uploadId, partSizeBytes, parts }, 201);
    } catch (error) {
      await store.abort(Key, UploadId);
      throw error;
    }
  });

  app.post('/:upload/commit', async c => {
    const actor = c.get('actor');
    if (!actor.writable) return c.json({ error: 'read_only' }, 403);
    const { workspaceId, memberId } = actor;
    const wsType = actor.workspaceType ?? 'personal';
    const uploadId = c.req.param('upload');
    const { parts } = await body(c, commitSchema);
    const response = await transaction(db, async client => {
      const { rows: [session] } = await client.query(`SELECT * FROM tv_upload_sessions
        WHERE workspace_id = $1 AND upload_id = $2 AND member_id = $3 AND expires_at > clock_timestamp() FOR UPDATE`,
        [workspaceId, uploadId, memberId]);
      if (!session) return c.notFound();
      // A concurrent project deletion or visibility flip locks the project before its sessions.
      // Re-verify parent project visibility & ownership before publishing (OPEND-8266 review #07).
      if (session.project_id) {
        const { rows: projRows } = await client.query<{ owner_member_id: string }>(
          `SELECT p.owner_member_id FROM tv_projects p
          WHERE p.workspace_id = $1 AND p.project_id = $2
            AND ${tvProjectReadableSql('p.', '$3', '$4')}
          FOR KEY SHARE NOWAIT`,
          [workspaceId, session.project_id, wsType, memberId],
        );
        if (!projRows.length) return c.notFound();
        if (wsType === 'team' && projRows[0].owner_member_id !== memberId) {
          return c.json({ error: 'forbidden' }, 403);
        }
      }
      const size = Number(session.size_bytes);
      const rawSessionPartSize = session.part_size_bytes;
      const sessionPartSizeBytes = rawSessionPartSize !== null && rawSessionPartSize !== undefined
        ? Number(rawSessionPartSize)
        : partSizeBytes;
      if (!Number.isSafeInteger(sessionPartSizeBytes) || sessionPartSizeBytes <= 0) {
        return c.json({ error: 'invalid_parts' }, 400);
      }
      if (parts.length !== Math.ceil(size / sessionPartSizeBytes)) return c.json({ error: 'invalid_parts' }, 400);
      const Key = temporaryKey(workspaceId, uploadId);
      const Bucket = await bucketOf(store);
      // A retry may find S3 already completed before a DB rollback.
      if (!await store.exists(Key)) {
        try {
          await store.complete(Key, session.multipart_id, parts.map(p => ({ PartNumber: p.partNumber, ETag: p.etag })));
        } catch (error) {
          if (error instanceof Error && ['InvalidPart', 'EntityTooSmall', 'InvalidPartOrder'].includes(error.name)) {
            return c.json({ error: 'invalid_parts' }, 400);
          }
          throw error;
        }
      }
      const head = await metadata(store, Bucket, Key);
      if (!head) throw new Error('Missing completed upload');
      const inspected =
        head.ContentLength === size
          ? (typeof store.inspectObject === 'function'
              ? await store.inspectObject(Key, 64)
              : { sha256: await store.hash(Key), header: new Uint8Array(0) })
          : null;
      const sha = inspected?.sha256 ?? null;
      if (!sha || (session.expected_sha256 && session.expected_sha256 !== sha)) {
        await client.query('UPDATE tv_upload_sessions SET expires_at = now() WHERE workspace_id = $1 AND upload_id = $2',
          [workspaceId, uploadId]);
        return c.json({ error: 'upload_mismatch' }, 422);
      }
      const sessionFilename = sanitizeUploadFilename(session.filename);
      const declaredSessionMime = resolveDeclaredUploadMime(sessionFilename, session.mime_type);
      const sniffedMime = inspected?.header.byteLength
        ? safeInlineContentType(detectMediaMimeType(inspected.header, declaredSessionMime))
        : undefined;
      const resolvedMime = sniffedMime ?? declaredSessionMime;
      const storageContentType = safeInlineContentType(resolvedMime) ?? 'application/octet-stream';
      const dest = blobKey(workspaceId, sha);
      // Acquire the digest row before publication to serialize against GC.
      await client.query(
        `INSERT INTO tv_workspace_blobs(workspace_id, sha256, s3_key, size_bytes, mime_type)
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT (workspace_id, sha256) DO UPDATE
        SET unreferenced_at = CASE WHEN tv_workspace_blobs.ref_count = 0 THEN now() END,
            mime_type = COALESCE(NULLIF($5, ''), tv_workspace_blobs.mime_type)`,
        [workspaceId, sha, dest, size, resolvedMime ?? null],
      );
      const result = await bind(client, workspaceId, session.project_id, sha, {
        filename: sessionFilename,
        mimeType: resolvedMime,
      });
      await store.client.send(new CopyObjectCommand({
        Bucket,
        Key: dest,
        CopySource: Bucket + '/' + Key,
        MetadataDirective: 'REPLACE',
        ContentType: storageContentType,
        CacheControl: IMMUTABLE_BLOB_CACHE_CONTROL,
      }));
      // Keep the temporary object retryable until COMMIT. The expired row is
      // also a durable GC record if the following best-effort cleanup fails.
      await client.query('UPDATE tv_upload_sessions SET expires_at = now() WHERE workspace_id = $1 AND upload_id = $2',
        [workspaceId, uploadId]);
      return c.json(result);
    });
    if (response.ok) {
      try {
        await removeObject(store, await bucketOf(store), temporaryKey(workspaceId, uploadId));
        await db.query('DELETE FROM tv_upload_sessions WHERE workspace_id = $1 AND upload_id = $2 AND expires_at <= now()',
          [workspaceId, uploadId]);
      } catch {
        console.error('Committed upload cleanup deferred to GC');
      }
    }
    return response;
  });
  return app;
}
