import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import { body, digest, name, router, tvProjectReadableSql, tvProjectWritableSql } from '../projects/common.ts';
import { assetDownloadUrl, assetFile, listAssets, resolveDeclaredUploadMime, sanitizeUploadFilename } from './media.ts';

export function projectAssets(db: Pool) {
  const app = router();
  const base = '/:project/assets';
  const internalProjectId = 'adapt-studio';
  app.get(base, async c => {
    const actor = c.get('actor');
    const id = c.req.param('project');
    if (id === internalProjectId) return c.notFound();
    const project = await db.query(
      `SELECT 1 FROM tv_projects p
      WHERE p.workspace_id = $1 AND p.project_id = $2
        AND ${tvProjectReadableSql('p.', '$3', '$4')}`,
      [actor.workspaceId, id, actor.workspaceType ?? 'personal', actor.memberId],
    );
    return project.rowCount ? c.json({ assets: await listAssets(db, actor, id, c.get('publicPagePrefix')) }) : c.notFound();
  });

  app.post(base, async c => {
    const actor = c.get('actor');
    if (!actor.writable) return c.json({ error: 'read_only' }, 403);
    const { blobSha256, filename, mimeType } = await body(c, z.object({
      blobSha256: digest,
      filename: z.string().max(512).nullish().transform(raw => sanitizeUploadFilename(raw)),
      mimeType: z.string().max(256).nullish().transform(raw => (typeof raw === 'string' ? raw.trim() || undefined : undefined)),
    }));
    const declaredMime = resolveDeclaredUploadMime(filename, mimeType);
    const assetId = randomUUID();
    const projectId = c.req.param('project');
    if (projectId === internalProjectId) return c.notFound();
    const wsType = actor.workspaceType ?? 'personal';
    const { rowCount } = await db.query(
      `INSERT INTO tv_project_assets(workspace_id, project_id, asset_id, blob_sha256, filename, mime_type)
      SELECT p.workspace_id, p.project_id, $3, b.sha256, $7, COALESCE(NULLIF($8, ''), b.mime_type)
      FROM tv_projects p
      JOIN tv_workspace_blobs b ON b.workspace_id = p.workspace_id
      WHERE p.workspace_id = $1 AND p.project_id = $2 AND b.sha256 = $4
        AND ${tvProjectWritableSql('p.', '$5', '$6')}
        AND (
          $5::text <> 'team'
          OR EXISTS (
            SELECT 1 FROM tv_project_assets a2
            JOIN tv_projects p2 ON p2.workspace_id = a2.workspace_id AND p2.project_id = a2.project_id
            WHERE a2.workspace_id = b.workspace_id AND a2.blob_sha256 = b.sha256
              AND ${tvProjectReadableSql('p2.', '$5', '$6')}
          )
        )`,
      [actor.workspaceId, projectId, assetId, blobSha256, wsType, actor.memberId, filename ?? null, declaredMime ?? null],
    );
    return rowCount ? c.json({ assetId, projectId, blobSha256 }, 201) : c.notFound();
  });

  app.post(base + '/copy', async c => {
    const actor = c.get('actor');
    if (!actor.writable) return c.json({ error: 'read_only' }, 403);
    const { sourceProjectId, assetId } = await body(c, z.object({ sourceProjectId: name, assetId: name }));
    const targetProject = c.req.param('project');
    if (sourceProjectId === internalProjectId || targetProject === internalProjectId) return c.notFound();
    const id = randomUUID();
    const wsType = actor.workspaceType ?? 'personal';
    // Cross-project copy verifies BOTH source project readable AND target project writable (OPEND-8266 review #06/#07).
    const { rowCount } = await db.query(
      `INSERT INTO tv_project_assets(workspace_id, project_id, asset_id, blob_sha256, remote_cdn_url, filename, mime_type)
      SELECT a.workspace_id, pt.project_id, $5, a.blob_sha256, a.remote_cdn_url, a.filename, a.mime_type
      FROM tv_project_assets a
      JOIN tv_projects ps ON ps.workspace_id = a.workspace_id AND ps.project_id = a.project_id
      JOIN tv_projects pt ON pt.workspace_id = a.workspace_id AND pt.project_id = $4
      WHERE a.workspace_id = $1 AND a.project_id = $2 AND a.asset_id = $3
        AND ${tvProjectReadableSql('ps.', '$6', '$7')}
        AND ${tvProjectWritableSql('pt.', '$6', '$7')}`,
      [actor.workspaceId, sourceProjectId, assetId, targetProject, id, wsType, actor.memberId],
    );
    return rowCount ? c.json({ assetId: id }, 201) : c.notFound();
  });

  app.get(base + '/download-url', c =>
    assetDownloadUrl(c, db, c.req.param('project')!, c.req.query('path'), c.req.query('filename')));

  app.on('GET', [base + '/:asset/file', base + '/:asset/thumb', base + '/file', base + '/thumb'],
    c => assetFile(c, db, c.req.param('project')!, c.req.param('asset') ?? c.req.query('path')));

  app.on('DELETE', [base + '/:asset', base], async c => {
    const actor = c.get('actor');
    if (!actor.writable) return c.json({ error: 'read_only' }, 403);
    const projectId = c.req.param('project');
    if (projectId === internalProjectId) return c.notFound();
    const asset = c.req.param('asset') ?? c.req.query('path');
    const wsType = actor.workspaceType ?? 'personal';
    const { rowCount } = await db.query(
      `DELETE FROM tv_project_assets a
      USING tv_projects p
      WHERE a.workspace_id = p.workspace_id AND a.project_id = p.project_id
        AND a.workspace_id = $1 AND a.project_id = $2 AND a.asset_id = $3
        AND ${tvProjectWritableSql('p.', '$4', '$5')}`,
      [actor.workspaceId, projectId, asset, wsType, actor.memberId],
    );
    if (rowCount) return c.body(null, 204);
    const readable = await db.query(
      `SELECT 1 FROM tv_project_assets a
      JOIN tv_projects p ON p.workspace_id = a.workspace_id AND p.project_id = a.project_id
      WHERE a.workspace_id = $1 AND a.project_id = $2 AND a.asset_id = $3
        AND ${tvProjectReadableSql('p.', '$4', '$5')}`,
      [actor.workspaceId, projectId, asset, wsType, actor.memberId],
    );
    return readable.rowCount ? c.json({ error: 'forbidden' }, 403) : c.notFound();
  });
  return app;
}
