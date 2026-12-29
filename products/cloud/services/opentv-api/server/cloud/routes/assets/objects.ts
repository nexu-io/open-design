import { DeleteObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import type { Pool } from 'pg';
import { temporaryKey, type Storage } from '../../storage/index.ts';
import { transaction } from '../projects/common.ts';

// The shared Storage closes over Bucket. Resolve it locally from the SDK's own
// presign (path-style MinIO or virtual-hosted S3), never from a request URL.
export async function bucketOf(store: Storage) {
  const url = new URL(await store.signGet('bucket-probe'));
  const bucket = url.pathname.match(/^\/([^/]+)\/bucket-probe$/)?.[1]
    ?? url.hostname.match(/^(.+)\.s3[.-]/)?.[1];
  if (!bucket || !/^[a-z0-9.-]+$/.test(bucket)) throw new Error('Unsupported S3 endpoint');
  return bucket;
}

export async function metadata(store: Storage, Bucket: string, Key: string) {
  try {
    return await store.client.send(new HeadObjectCommand({ Bucket, Key }));
  } catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
    throw error;
  }
}

export function removeObject(store: Storage, Bucket: string, Key: string) {
  return store.client.send(new DeleteObjectCommand({ Bucket, Key }));
}

// Each transaction holds only one row while touching S3. FK checks and the
// reference triggers serialize new bindings against deletion of the same blob.
export async function collectExpired(db: Pool, store: Storage) {
  const Bucket = await bucketOf(store);
  for (let i = 0; i < 50; i++) {
    const removed = await transaction(db, async client => {
      const { rows: [session] } = await client.query(`SELECT workspace_id, upload_id, multipart_id
        FROM tv_upload_sessions WHERE expires_at <= now() ORDER BY expires_at LIMIT 1 FOR UPDATE SKIP LOCKED`);
      if (session) {
        const key = temporaryKey(session.workspace_id, session.upload_id);
        try {
          await store.abort(key, session.multipart_id);
        } catch (error) {
          if (!(error instanceof Error && error.name === 'NoSuchUpload')) throw error;
        }
        await removeObject(store, Bucket, key);
        await client.query('DELETE FROM tv_upload_sessions WHERE workspace_id = $1 AND upload_id = $2',
          [session.workspace_id, session.upload_id]);
        return true;
      }
      const { rows: [blob] } = await client.query(`SELECT workspace_id, sha256, s3_key FROM tv_workspace_blobs
        WHERE ref_count = 0 AND unreferenced_at <= now() - interval '24 hours'
        ORDER BY unreferenced_at LIMIT 1 FOR UPDATE SKIP LOCKED`);
      if (!blob) return false;
      await removeObject(store, Bucket, blob.s3_key);
      await client.query('DELETE FROM tv_workspace_blobs WHERE workspace_id = $1 AND sha256 = $2 AND ref_count = 0',
        [blob.workspace_id, blob.sha256]);
      return true;
    });
    if (!removed) break;
  }
}

export function scheduleCleanup(db: Pool, store: Storage) {
  async function run() {
    if (db.ending) return;
    try {
      await collectExpired(db, store);
    } catch {
      console.error('Temporary upload cleanup failed. Will retry at next interval.');
    }
    setTimeout(run, 60000).unref();
  }
  setTimeout(run, 60000).unref();
}
