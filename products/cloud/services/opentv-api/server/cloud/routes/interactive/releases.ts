import { randomBytes, randomUUID } from 'node:crypto';
import type { Context, Hono } from 'hono';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import type { InteractiveStoryDocument as Story } from '../../../../../../packages/opentv-shared/interactive-types.ts';
import { validateInteractiveStory } from '../../../../../../packages/opentv-shared/interactive-validator.ts';
import { renderInteractivePlayerHtml } from './player.ts';
import { exportSchema } from './schema.ts';
import type { CloudEnv } from '../../auth/session.ts';
import { blobKey } from '../../storage/index.ts';
import { transaction } from '../projects/common.ts';
import { trackOpenTvExportFinished, trackOpenTvShareCreated } from '../../tracking-v2.ts';
import { manifest, offline, resolveMedia, storeFor } from './media.ts';
import { input, item, read, workspace, type Request } from './stories.ts';

const publishSchema = z.strictObject({
  title: z.string().trim().min(1).max(120).optional(),
  allowPlaceholders: z.boolean().optional(),
  mode: z.enum(['publish', 'resume', 'new_link']).optional(),
});
const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const releaseId = new RegExp('^' + uuid + '$');
const publicPath = new RegExp('^/r/(' + uuid + ')(?:/(index\\.html|story\\.json|assets/(0|[1-9]\\d{0,2})))?$');

// Pin the frozen content via 0002's reference-count triggers. Deleting the
// original asset cannot change the bytes behind an existing publication.
export async function revoke(tx: PoolClient, ws: string, story: Story, id?: string) {
  const { rows } = await tx.query(`UPDATE tv_interactive_releases SET revoked_at=clock_timestamp()
    WHERE workspace_id=$1 AND story_id=$2 AND ($3::uuid IS NULL OR release_id=$3::uuid)
    AND revoked_at IS NULL RETURNING release_id`, [ws, story.id, id]);
  if (rows.length) await tx.query(`DELETE FROM tv_project_assets
    WHERE workspace_id=$1 AND project_id=$2 AND split_part(asset_id, '/', 1)='interactive'
    AND split_part(asset_id, '/', 2)=ANY($3::text[])`, [ws, story.projectId, rows.map(row => row.release_id)]);
  return rows;
}

export function releases(app: Hono<CloudEnv>, db: Pool, origin: string) {
  const url = (id: string) => origin + '/r/' + id;
  const base = item + '/releases';
  const share = item + '/share';
  app.on('POST', [base, share, item + '/publish'], async c => {
    const options = await input(c, publishSchema);
    const actor = c.get('actor');
    const ws = workspace(c);
    const result = await transaction(db, async tx => {
      const story = await read(tx, c, true);
      if (options.title) story.title = options.title;
      const validation = validateInteractiveStory(story, { strictMedia: !options.allowPlaceholders });
      if (!validation.publishable) return { blocked: true as const, validation };
      const id = randomUUID();
      const media = await resolveMedia(tx, ws, story, true);
      const hashes = media.blobs.map(b => b.sha);
      media.assign(new Map(hashes.map((sha, i) => [sha, '/r/' + id + '/assets/' + i])));
      if (hashes.length) await tx.query(`INSERT INTO tv_project_assets(workspace_id, project_id, asset_id, blob_sha256)
        SELECT $1,$2,'interactive/' || $3 || '/' || (n-1),sha FROM unnest($4::text[]) WITH ORDINALITY AS t(sha,n)`,
        [ws, story.projectId, id, hashes]);
      const snapshot = { player: JSON.parse(manifest(story)), hashes, revision: story.revision };
      const { rows: [row] } = await tx.query(`INSERT INTO tv_interactive_releases(workspace_id,story_id,release_id,snapshot)
        VALUES ($1,$2,$3,$4) RETURNING published_at`, [ws, story.id, id, snapshot]);
      const publication = { storyId: story.id, projectId: story.projectId, releaseId: id, slug: id, url: url(id),
        version: story.storyVersion, status: 'published', publishedAt: row.published_at.getTime() };
      return { blocked: false as const, id, storyId: story.id, publication, validation };
    });
    if (result.blocked) return c.json({ code: 'EXPORT_BLOCKED', validation: result.validation }, 422);
    trackOpenTvShareCreated(
      {
        accountId: actor.appUserId || actor.memberId,
        workspaceId: actor.workspaceId,
        workspaceType: actor.workspaceType,
      },
      {
        shareId: result.id,
        workId: result.storyId,
        isRegenerated: options.mode === 'new_link',
        caller: 'user',
      },
    );
    return c.json({ ...result.publication, isolatedPreviewUrl: url(result.id), publication: result.publication, validation: result.validation }, 201);
  });

  app.on('GET', [base, share, item + '/versions'], async c => {
    const story = await read(db, c);
    const { rows } = await db.query(`SELECT release_id, published_at, revoked_at, snapshot->>'revision' AS revision,
      snapshot->'player'->'storyVersion' AS version FROM tv_interactive_releases
      WHERE workspace_id=$1 AND story_id=$2 ORDER BY published_at DESC, release_id`, [workspace(c), story.id]);
    const versions = rows.map(r => ({
      releaseId: r.release_id, slug: r.release_id, version: r.version, storyRevision: r.revision,
      status: r.revoked_at ? 'stopped' : 'published', url: r.revoked_at ? null : url(r.release_id),
      publishedAt: r.published_at.getTime(), revokedAt: r.revoked_at?.getTime() ?? null,
    }));
    const active = versions.find(r => r.url) ?? null;
    return c.json({ projectId: story.projectId, storyId: story.id, title: story.title, active,
      freshness: !active ? 'unknown' : active.storyRevision === story.revision ? 'fresh' : 'outdated',
      accountSignedIn: true, connectorInstalled: true, releases: versions, versions });
  });

  const stop = (c: Request) => transaction(db, async tx => {
    const id = c.req.param('release');
    if (id !== undefined && !releaseId.test(id)) return c.notFound();
    const story = await read(tx, c, true);
    const rows = await revoke(tx, workspace(c), story, id);
    if (id && !rows.length) return c.notFound();
    return c.json({ ok: true, revoked: rows.length, publication: { status: 'stopped', url: null } });
  });
  app.on('DELETE', [share, base, base + '/:release'], stop);
  app.on('POST', [item + '/pause', item + '/revoke', base + '/:release/pause', base + '/:release/revoke'], stop);

  app.post(item + '/export', async c => {
    const startedAt = Date.now();
    const actor = c.get('actor');
    const { format, allowPlaceholders } = await input(c, exportSchema.strict());
    const story = await read(db, c);
    const validation = validateInteractiveStory(story, { strictMedia: !allowPlaceholders });
    const v2Format = format === 'html' ? 'html_bundle' : 'source_zip';
    if (!validation.publishable) {
      trackOpenTvExportFinished(
        {
          accountId: actor.appUserId || actor.memberId,
          workspaceId: actor.workspaceId,
          workspaceType: actor.workspaceType,
        },
        {
          workId: story.id,
          format: v2Format,
          caller: 'user',
          outcome: 'failure',
          failureStage: 'validation',
          failureCode: 'invalid_project',
          failureCategory: 'user',
          durationMs: Date.now() - startedAt,
        },
      );
      return c.json({ code: 'EXPORT_BLOCKED', validation }, 422);
    }
    try {
      const { buffer, assets, references } = await offline(db, workspace(c), story, format);
      const filename = story.id + '.' + format;
      const summary = { format, filename, nodeCount: story.nodes.length, sizeBytes: buffer.length,
        endingCount: story.nodes.filter(n => n.role === 'ending').length, dedupedAssetCount: assets, referencedAssetCount: references };
      const full = Buffer.from(JSON.stringify({ ...summary, validation })).toString('base64');
      trackOpenTvExportFinished(
        {
          accountId: actor.appUserId || actor.memberId,
          workspaceId: actor.workspaceId,
          workspaceType: actor.workspaceType,
        },
        {
          workId: story.id,
          format: v2Format,
          caller: 'user',
          outcome: 'success',
          durationMs: Date.now() - startedAt,
        },
      );
      return c.body(new Uint8Array(buffer), 200, {
        'Content-Type': format === 'html' ? 'text/html; charset=utf-8' : 'application/zip',
        'Content-Disposition': 'attachment; filename="' + filename + '"',
        'X-Content-Type-Options': 'nosniff',
        'X-Interactive-Export-Summary': full.length <= 8192 ? full : JSON.stringify(summary),
      });
    } catch (error) {
      trackOpenTvExportFinished(
        {
          accountId: actor.appUserId || actor.memberId,
          workspaceId: actor.workspaceId,
          workspaceType: actor.workspaceType,
        },
        {
          workId: story.id,
          format: v2Format,
          caller: 'user',
          outcome: 'failure',
          failureStage: 'package',
          failureCode: 'package_failed',
          failureCategory: 'infra',
          durationMs: Date.now() - startedAt,
        },
      );
      throw error;
    }
  });
}

export async function preview(c: Context<CloudEnv>, db: Pool) {
  c.header('Set-Cookie', undefined);
  c.header('Content-Security-Policy', "default-src 'none'; sandbox; frame-ancestors 'none'");
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Cache-Control', 'private, no-store');
  const match = publicPath.exec(c.req.path);
  if (!match || c.req.method !== 'GET' || c.req.raw.headers.has('cookie') ||
      c.req.raw.headers.has('authorization')) return c.notFound();
  const [, id, file, index] = match;
  const { rows: [row] } = await db.query(`SELECT workspace_id, snapshot FROM tv_interactive_releases
    WHERE release_id = $1::uuid AND revoked_at IS NULL`, [id]);
  if (!row) return c.notFound();
  const { player, hashes, title } = row.snapshot;
  // The original prototype published entire drafts. Never echo authoring fields.
  if (!player || !Array.isArray(hashes)) return !file ? c.json({ title }) : c.notFound();
  if (index !== undefined) {
    const sha = hashes[Number(index)];
    if (!sha) return c.notFound();
    return c.redirect(await storeFor(db).signGet(blobKey(row.workspace_id, sha)));
  }
  if (file === 'story.json') return c.json(player);
  const nonce = randomBytes(18).toString('base64');
  const html = renderInteractivePlayerHtml(JSON.stringify(player).replaceAll('<', '\\u003c'), {}, nonce);
  c.header('Content-Security-Policy', "default-src 'none'; sandbox allow-scripts; frame-ancestors 'none'; " +
    "base-uri 'none'; form-action 'none'; img-src https: data:; media-src https: data:; " +
    "style-src 'unsafe-inline'; script-src 'nonce-" + nonce + "'");
  return c.html(html);
}
