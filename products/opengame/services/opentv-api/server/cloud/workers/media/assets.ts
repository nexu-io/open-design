import type { Pool } from 'pg';
import { register, transaction, type Scope } from './db.ts';
import { download } from './fetch.ts';
import { probe } from './ffmpeg.ts';
import type { MediaObjects } from './objects.ts';
import type { Sandbox } from './runtime.ts';

export function projectAssets(s: Sandbox, db: Pool, store: MediaObjects, scope: Scope, fetchFile = download) {
  const { workspaceId, projectId } = scope;
  const inflight = new Map<string, Promise<string>>();
  let nextIndex = 0;
  return (assetId: string, script = false): Promise<string> => {
    const cacheKey = `${script ? 'script' : 'media'}:${assetId}`;
    const existing = inflight.get(cacheKey);
    if (existing) return existing;
    // Allocate a unique scratch filename synchronously so concurrent fetches never collide on wx open.
    const name = 'input-' + nextIndex++;
    const work = (async () => {
      const extRe = /\.(png|jpe?g|webp|gif|mp4|webm|mov|mp3|wav|m4a|aac|ogg)$/i;
      const normalized = assetId.replace(extRe, '');
      const leaf = assetId.split('/').pop() ?? assetId;
      const leafNormalized = leaf.replace(extRe, '');
      const candidates = [...new Set([assetId, normalized, leaf, leafNormalized].filter(Boolean))];
      const { rows: [asset] } = await db.query('SELECT asset_id, blob_sha256, remote_cdn_url FROM tv_project_assets ' +
        'WHERE workspace_id = $1 AND project_id = $2 AND asset_id = ANY($3::text[]) LIMIT 1', [workspaceId, projectId, candidates]);
      if (!asset) throw new Error('Missing project asset');
      const resolvedAssetId = asset.asset_id ?? assetId;
      const ids = [workspaceId, projectId, resolvedAssetId];
      let file: string;
      if (asset.blob_sha256) {
        file = await store.get(s, workspaceId, asset.blob_sha256, name);
      } else {
        if (script || !asset.remote_cdn_url) throw new Error('Missing asset data');
        file = await fetchFile(s, asset.remote_cdn_url, name, false);
        await probe(s, file);
        const ref = await store.put(s, workspaceId, file, 'application/octet-stream');
        await transaction(db, async tx => {
          await register(tx, workspaceId, ref);
          // Only the winner binds the reference. The migration's trigger counts it once.
          const result = await tx.query('UPDATE tv_project_assets SET blob_sha256 = $4 ' +
            'WHERE workspace_id = $1 AND project_id = $2 AND asset_id = $3 ' +
            'AND blob_sha256 IS NULL AND remote_cdn_url = $5', [...ids, ref.blobSha256, asset.remote_cdn_url]);
          if (!result.rowCount) {
            const current = await tx.query('SELECT 1 FROM tv_project_assets WHERE workspace_id = $1 ' +
              'AND project_id = $2 AND asset_id = $3 AND blob_sha256 = $4', [...ids, ref.blobSha256]);
            if (!current.rowCount) throw new Error('Template changed');
          }
        });
      }
      return file;
    })().catch(error => {
      inflight.delete(cacheKey);
      throw error;
    });
    inflight.set(cacheKey, work);
    return work;
  };
}
