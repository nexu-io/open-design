/**
 * Standalone offline two-phase migration CLI: copies legacy Design Studio metadata
 * from `opengame` PostgreSQL (`public.design_projects`, `public.design_project_versions`,
 * optional `public.design_exports`) into the independent `opendesign` PostgreSQL database
 * (`design_projects`, `design_project_versions`, optional `design_project_comments` and
 * `design_superagent_exports`).
 *
 * Zero file copying: reuses existing `shelf_project_id` references in shared AMR Shelf.
 * Never imported or executed inside the online `opendesign-api` HTTP request path.
 *
 * Both passes (including --dry-run) require AMR_DATABASE_URL for read-only member
 * lookup or --member-map=<path> for a JSON export. An explicit file takes precedence.
 * Supply workspace_members rows (workspace_id, app_user_id, id, status, removed_at,
 * updated_at, created_at) or an object keyed by "workspace_id:app_user_id" with
 * member ID strings or { memberId, status } values. Missing owners abort before writes.
 *
 * Usage:
 *   Pass 1 (after dark release, before cutover):
 *     OPENGAME_DATABASE_URL=... OPENDESIGN_DATABASE_URL=... AMR_DATABASE_URL=... \
 *       node services/opendesign-api/dist/scripts/migrate-legacy-design-projects.js \
 *         --mode=full --include-comments --include-exports
 *
 *   Pass 2 (immediately after cutover closes legacy `/motion-api/design/*` writes):
 *     OPENGAME_DATABASE_URL=... OPENDESIGN_DATABASE_URL=... AMR_DATABASE_URL=... \
 *       node services/opendesign-api/dist/scripts/migrate-legacy-design-projects.js \
 *         --mode=incremental --since=<T1_ISO> --include-comments --include-exports
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { manifestDigest } from '../shelf/digest.js';

export interface WorkspaceMemberLookupRow {
  workspace_id: string;
  app_user_id: string;
  id: string;
  status: string;
  removed_at: Date | string | null;
  updated_at: Date | string;
  created_at: Date | string;
}

type MemberValue = string | { memberId: string; status?: 'active' | 'removed' };
type MemberMap = WorkspaceMemberLookupRow[] | Record<string, MemberValue> | Map<string, MemberValue>;

export interface LegacyMigrationOptions {
  amrDb?: Pick<Client, 'query'>;
  memberMap?: MemberMap;
  mode: 'full' | 'incremental';
  sinceIso?: string;
  overlapMinutes?: number;
  includeComments?: boolean;
  includeExports?: boolean;
  dryRun?: boolean;
}

export interface LegacyMigrationReport {
  mode: 'full' | 'incremental';
  watermarkIso: string;
  windowStartIso: string | null;
  dryRun: boolean;
  scannedProjects: number;
  removedMemberProjects: number;
  insertedProjects: number;
  updatedProjects: number;
  skippedProjects: number;
  insertedVersions: number;
  insertedComments: number;
  insertedExports: number;
}

interface LegacyProjectRow {
  workspace_id: string;
  user_id: string;
  project_id: string;
  current_version_id: string | null;
  data: Record<string, unknown>;
  comments: unknown[];
  updated_at: Date;
  canonical_workspace_id: string;
  workspace_type: string | null;
  canonical_app_user_id: string;
}

interface LegacyVersionRow {
  project_id: string;
  version_id: string;
  number: number;
  data: Record<string, unknown>;
  created_at: Date;
}

interface LegacyExportRow {
  export_id: string;
  project_id: string;
  format: string;
  shelf_project_id: string;
  shelf_path: string;
  shelf_revision: string;
  data: Record<string, unknown>;
  created_at: Date;
}

interface ExistingTargetProjectRow {
  project_id: string;
  head_revision: string;
  current_version_id: string | null;
  title: string;
  entry_path: string;
  exports_shelf_project_id: string | null;
  updated_at: Date | string;
  deleted_at: Date | string | null;
}

function sameOptionalTimestamp(a: Date | string | null, b: Date | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  const aDate = a instanceof Date ? a : toTimestamp(a, new Date(NaN));
  return Number.isFinite(aDate.getTime()) && aDate.getTime() === b.getTime();
}

export function shouldUpdateExistingProject(
  existing: ExistingTargetProjectRow,
  incoming: {
    highestRevision: bigint;
    currentVersionId: string | null;
    title: string;
    entryPath: string;
    exportsShelfProjectId: string | null;
    updatedAt: Date;
    deletedAt: Date | null;
  },
): 'advance_revision' | 'sync_metadata' | 'none' {
  const targetHead = BigInt(existing.head_revision);
  if (incoming.highestRevision > targetHead) {
    return 'advance_revision';
  }
  if (incoming.highestRevision < targetHead) {
    // Never overwrite a project that has already moved ahead via the new entrypoint.
    return 'none';
  }
  const existingUpdatedAt = existing.updated_at instanceof Date
    ? existing.updated_at
    : toTimestamp(existing.updated_at, new Date(0));
  if (incoming.updatedAt.getTime() <= existingUpdatedAt.getTime()) {
    return 'none';
  }
  const metadataChanged =
    existing.title !== incoming.title ||
    existing.entry_path !== incoming.entryPath ||
    !sameOptionalTimestamp(existing.deleted_at, incoming.deletedAt) ||
    (incoming.currentVersionId !== null && existing.current_version_id !== incoming.currentVersionId) ||
    (incoming.exportsShelfProjectId !== null && existing.exports_shelf_project_id !== incoming.exportsShelfProjectId);
  return metadataChanged ? 'sync_metadata' : 'none';
}

function mapLegacyVersionSource(raw: unknown): 'init' | 'manual' | 'visual' | 'agent' | 'restore' | 'fork' | 'import' {
  switch (raw) {
    case 'agent':
      return 'agent';
    case 'manual':
      return 'manual';
    case 'restore':
      return 'restore';
    case 'import':
      return 'import';
    case 'visual':
      return 'visual';
    case 'fork':
      return 'fork';
    case 'create':
    case 'init':
    default:
      return 'init';
  }
}

function toTimestamp(raw: unknown, fallback: Date): Date {
  if (typeof raw === 'number' && Number.isFinite(raw)) return new Date(raw);
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return new Date(parsed);
  }
  return fallback;
}

function parseShelfRevision(raw: unknown, fallbackNumber: number): string {
  if (typeof raw === 'string' && /^[1-9]\d*$/.test(raw.trim())) return raw.trim();
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1) return String(raw);
  return String(Math.max(1, fallbackNumber));
}

function normalizeManifest(rawFiles: unknown) {
  if (!Array.isArray(rawFiles)) return [];
  return rawFiles.map(item => ({
    path: typeof item?.path === 'string' ? item.path : 'index.html',
    blobSha256: manifestDigest(item?.sha256 ?? item?.blobSha256),
    sizeBytes: typeof item.size === 'number' ? item.size : (typeof item.sizeBytes === 'number' ? item.sizeBytes : 0),
  }));
}

async function readWorkspaceMembers(db: Pick<Client, 'query'>, projects: LegacyProjectRow[]) {
  if (!projects.length) return [];
  const workspaceIds = [...new Set(projects.map(row => row.canonical_workspace_id))];
  const appUserIds = [...new Set(projects.map(row => row.canonical_app_user_id))];
  await db.query('BEGIN READ ONLY');
  try {
    const result = await db.query<WorkspaceMemberLookupRow>(
      `SELECT workspace_id, app_user_id, id, status, removed_at, updated_at, created_at
         FROM public.workspace_members
        WHERE workspace_id = ANY($1::text[])
          AND app_user_id = ANY($2::text[])`,
      [workspaceIds, appUserIds],
    );
    await db.query('COMMIT');
    return result.rows;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

function memberTimestamp(value: Date | string): number {
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(time)) throw new Error(`Invalid workspace member timestamp: ${value}`);
  return time;
}

function resolveMemberRows(rows: WorkspaceMemberLookupRow[], keys: Set<string>) {
  const candidates = new Map<string, WorkspaceMemberLookupRow[]>();
  for (const row of rows) {
    const key = `${row.workspace_id}:${row.app_user_id}`;
    // The two ANY filters can also return unrelated workspace/user combinations.
    if (!keys.has(key)) continue;
    const group = candidates.get(key) ?? [];
    group.push(row);
    candidates.set(key, group);
  }

  const members = new Map<string, MemberValue>();
  for (const [key, group] of candidates) {
    const active = group.filter(row => row.status === 'active' && row.removed_at == null);
    if (active.length > 1) throw new Error(`Ambiguous active workspace members for ${key}`);
    if (active[0]) {
      members.set(key, { memberId: active[0].id, status: 'active' });
      continue;
    }
    const removed = group.filter(row => row.status === 'removed')
      .sort((a, b) =>
        memberTimestamp(b.updated_at) - memberTimestamp(a.updated_at) ||
        memberTimestamp(b.created_at) - memberTimestamp(a.created_at) ||
        (a.id === b.id ? 0 : a.id > b.id ? -1 : 1),
      )[0];
    if (removed) members.set(key, { memberId: removed.id, status: 'removed' });
  }
  return members;
}

async function preflightOwners(projects: LegacyProjectRow[], options: LegacyMigrationOptions) {
  const migratable = projects.flatMap(row => {
    const shelfProjectId = typeof row.data?.shelfProjectId === 'string' ? row.data.shelfProjectId.trim() : '';
    const key = `${row.canonical_workspace_id}:${row.canonical_app_user_id}`;
    return shelfProjectId ? [{ row, shelfProjectId, key }] : [];
  });
  const input = options.memberMap ?? await readWorkspaceMembers(options.amrDb!, migratable.map(p => p.row));
  const members = Array.isArray(input)
    ? resolveMemberRows(input, new Set(migratable.map(p => p.key)))
    : input instanceof Map ? input : new Map(Object.entries(input));

  const missing: { projectId: string; workspaceId: string; appUserId: string }[] = [];
  const resolved = [];
  for (const { row, shelfProjectId, key } of migratable) {
    const value = members.get(key);
    const member = typeof value === 'string' ? { memberId: value } : value;
    const memberId = typeof member?.memberId === 'string' ? member.memberId.trim() : '';
    if (!memberId || memberId === row.canonical_app_user_id ||
        (member?.status !== undefined && member.status !== 'active' && member.status !== 'removed')) {
      missing.push({ projectId: row.project_id, workspaceId: row.canonical_workspace_id, appUserId: row.canonical_app_user_id });
      continue;
    }
    resolved.push({ row, shelfProjectId, memberId, removed: member?.status === 'removed' });
  }
  if (missing.length) throw new Error(`Missing or invalid workspace member mappings: ${JSON.stringify(missing)}`);
  return resolved;
}

function eligibleComments(comments: unknown[]) {
  const eligible = new Map<string, { comment: Record<string, unknown>; bodyText: string }>();
  if (!Array.isArray(comments)) return eligible;
  for (const raw of comments) {
    if (!raw || typeof raw !== 'object') continue;
    const comment = raw as Record<string, unknown>;
    const id = typeof comment.id === 'string' ? comment.id.trim() : '';
    const bodyText = typeof comment.text === 'string' ? comment.text : '';
    // Match ON CONFLICT (comment_id) DO NOTHING for duplicate embedded IDs.
    if (id && bodyText && !eligible.has(id)) eligible.set(id, { comment, bodyText });
  }
  return eligible;
}

export async function runLegacyDesignMigration(
  sourceDb: Pick<Client, 'query'>,
  targetDb: Pick<Client, 'query'>,
  options: LegacyMigrationOptions,
): Promise<LegacyMigrationReport> {
  if (!options.amrDb && !options.memberMap) {
    throw new Error('amrDb (AMR_DATABASE_URL) or memberMap (--member-map=<path>) is required');
  }
  const overlapMinutes = options.overlapMinutes ?? 5;
  const watermarkIso = new Date().toISOString();
  let windowStartIso: string | null = null;

  if (options.mode === 'incremental') {
    if (!options.sinceIso || !Number.isFinite(Date.parse(options.sinceIso))) {
      throw new Error('--since=<ISO timestamp> is required for --mode=incremental');
    }
    const startMs = Date.parse(options.sinceIso) - overlapMinutes * 60_000;
    windowStartIso = new Date(startMs).toISOString();
  }

  let legacyProjects: LegacyProjectRow[] = [];
  const versionsByProject = new Map<string, LegacyVersionRow[]>();
  const exportsByProject = new Map<string, LegacyExportRow[]>();

  // Read legacy data strictly inside a READ ONLY transaction on opengame PG.
  await sourceDb.query('BEGIN READ ONLY');
  try {
    // Subsequent exports do not bump the parent project's updated_at. Include
    // their parents so the normal owner preflight and parent insert still run.
    const exportWindow = windowStartIso && options.includeExports ? `
      OR EXISTS (
        SELECT 1 FROM public.design_exports e
         WHERE e.workspace_id = dp.workspace_id AND e.user_id = dp.user_id
           AND e.project_id = dp.project_id AND e.created_at >= $1
      )` : '';
    const projectSql = `
      SELECT
        dp.workspace_id,
        dp.user_id,
        dp.project_id,
        dp.current_version_id,
        dp.data,
        dp.comments,
        dp.updated_at,
        COALESCE(NULLIF(BTRIM(w.external_workspace_id), ''), dp.workspace_id::text) AS canonical_workspace_id,
        w.workspace_type,
        COALESCE(NULLIF(BTRIM(u.app_user_id), ''), dp.user_id::text) AS canonical_app_user_id
      FROM public.design_projects dp
      LEFT JOIN public.workspaces w ON w.id = dp.workspace_id
      LEFT JOIN public.users u ON u.id = dp.user_id
      ${windowStartIso ? 'WHERE dp.updated_at >= $1' : ''}${exportWindow}
      ORDER BY dp.updated_at ASC, dp.project_id ASC
    `;
    const projectRes = await sourceDb.query<LegacyProjectRow>(projectSql, windowStartIso ? [windowStartIso] : []);
    legacyProjects = projectRes.rows;

    if (legacyProjects.length > 0) {
      const projectIds = legacyProjects.map(row => row.project_id);
      const versionRes = await sourceDb.query<LegacyVersionRow>(
        `SELECT project_id, version_id, number, data, created_at
           FROM public.design_project_versions
          WHERE project_id = ANY($1::text[])
          ORDER BY project_id ASC, number ASC, created_at ASC`,
        [projectIds],
      );
      for (const ver of versionRes.rows) {
        const list = versionsByProject.get(ver.project_id) ?? [];
        list.push(ver);
        versionsByProject.set(ver.project_id, list);
      }

      if (options.includeExports) {
        const exportRes = await sourceDb.query<LegacyExportRow>(
          `SELECT export_id, project_id, format, shelf_project_id, shelf_path, shelf_revision, data, created_at
             FROM public.design_exports
            WHERE project_id = ANY($1::text[])
            ORDER BY project_id ASC, created_at ASC, export_id ASC`,
          [projectIds],
        );
        for (const exp of exportRes.rows) {
          const list = exportsByProject.get(exp.project_id) ?? [];
          list.push(exp);
          exportsByProject.set(exp.project_id, list);
        }
      }
    }
    await sourceDb.query('COMMIT');
  } catch (error) {
    await sourceDb.query('ROLLBACK').catch(() => {});
    throw error;
  }

  const projects = await preflightOwners(legacyProjects, options);
  const report: LegacyMigrationReport = {
    mode: options.mode,
    watermarkIso,
    windowStartIso,
    dryRun: Boolean(options.dryRun),
    scannedProjects: legacyProjects.length,
    insertedProjects: 0,
    updatedProjects: 0,
    skippedProjects: legacyProjects.length - projects.length,
    removedMemberProjects: projects.filter(p => p.removed).length,
    insertedVersions: 0,
    insertedComments: 0,
    insertedExports: 0,
  };

  for (const { row, shelfProjectId, memberId } of projects) {
    const data = row.data;
    const comments = eligibleComments(options.includeComments ? row.comments : []);
    const legacyVersions = versionsByProject.get(row.project_id) ?? [];
    const highestRevision = legacyVersions.reduce((max, ver) => {
      const rev = BigInt(parseShelfRevision(ver.data?.revision, ver.number));
      return rev > max ? rev : max;
    }, 1n);

    const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim() : 'Untitled design';
    const entryPath = typeof data.entry === 'string' && data.entry.trim() ? data.entry.trim() : 'index.html';
    const scenario = typeof data.scenario === 'string' && data.scenario.trim() ? data.scenario.trim() : 'prototype';
    const templateId = typeof data.templateId === 'string' && data.templateId.trim() ? data.templateId.trim() : null;
    const designSystemId = typeof data.designSystemId === 'string' && data.designSystemId.trim() ? data.designSystemId.trim() : null;
    const originSource = typeof data.source === 'string' && data.source.trim() ? data.source.trim() : 'blank';
    const exportsShelfProjectId = typeof data.exportsShelfProjectId === 'string' && data.exportsShelfProjectId.trim()
      ? data.exportsShelfProjectId.trim()
      : null;
    const visibility = row.workspace_type === 'team' ? 'team' : 'private';
    const rowUpdatedAt = row.updated_at instanceof Date ? row.updated_at : toTimestamp(row.updated_at, new Date());
    const dataUpdatedAt = toTimestamp(data.updatedAt, rowUpdatedAt);
    const createdAt = toTimestamp(data.createdAt, rowUpdatedAt);
    const updatedAt = dataUpdatedAt.getTime() >= rowUpdatedAt.getTime() ? dataUpdatedAt : rowUpdatedAt;
    const deletedAt = data.trashedAt ? toTimestamp(data.trashedAt, updatedAt) : null;
    const legacyExports = options.includeExports ? (exportsByProject.get(row.project_id) ?? []) : [];

    if (options.dryRun) {
      for (const ver of legacyVersions) normalizeManifest(ver.data?.files);
      const existingRes = await targetDb.query<ExistingTargetProjectRow>(
        `SELECT project_id, head_revision, current_version_id, title, entry_path,
                exports_shelf_project_id, updated_at, deleted_at
           FROM design_projects
          WHERE project_id = $1`,
        [row.project_id],
      );
      const existing = existingRes.rows[0];
      if (!existing) {
        report.insertedProjects += 1;
        report.insertedVersions += legacyVersions.length;
        report.insertedExports += legacyExports.length;
        report.insertedComments += comments.size;
      } else {
        const action = shouldUpdateExistingProject(existing, {
          highestRevision,
          currentVersionId: row.current_version_id,
          title,
          entryPath,
          exportsShelfProjectId,
          updatedAt,
          deletedAt,
        });
        if (action !== 'none') {
          report.updatedProjects += 1;
        } else {
          report.skippedProjects += 1;
        }
        if (comments.size) {
          const existingComments = await targetDb.query<{ comment_id: string }>(
            'SELECT comment_id FROM design_project_comments WHERE project_id = $1',
            [row.project_id],
          );
          for (const { comment_id } of existingComments.rows) comments.delete(comment_id);
          report.insertedComments += comments.size;
        }
        if (legacyExports.length > 0) {
          const existingExpRes = await targetDb.query<{ export_id: string }>(
            'SELECT export_id FROM design_superagent_exports WHERE project_id = $1',
            [row.project_id],
          );
          const existingExpIds = new Set(existingExpRes.rows.map(r => r.export_id));
          report.insertedExports += legacyExports.filter(exp => !existingExpIds.has(exp.export_id)).length;
        }
      }
      continue;
    }

    await targetDb.query('BEGIN');
    try {
      const existingRes = await targetDb.query<ExistingTargetProjectRow>(
        `SELECT project_id, head_revision, current_version_id, title, entry_path,
                exports_shelf_project_id, updated_at, deleted_at
           FROM design_projects
          WHERE project_id = $1 FOR UPDATE`,
        [row.project_id],
      );

      let isNewProject = false;
      const existing = existingRes.rows[0];
      if (!existing) {
        const insertRes = await targetDb.query(
          `INSERT INTO design_projects
            (project_id, workspace_id, owner_app_user_id, owner_member_id, visibility, title,
             template_id, entry_path, shelf_project_id, shelf_scope_path, head_revision,
             current_version_id, scenario, design_system_id, origin_source, exports_shelf_project_id,
             created_at, updated_at, deleted_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
           ON CONFLICT (shelf_project_id) DO NOTHING
           RETURNING project_id`,
          [
            row.project_id,
            row.canonical_workspace_id,
            row.canonical_app_user_id,
            memberId,
            visibility,
            title,
            templateId,
            entryPath,
            shelfProjectId,
            '',
            String(highestRevision),
            row.current_version_id,
            scenario,
            designSystemId,
            originSource,
            exportsShelfProjectId,
            createdAt,
            updatedAt,
            deletedAt,
          ],
        );
        if (insertRes.rows.length > 0) {
          isNewProject = true;
          report.insertedProjects += 1;
        } else {
          report.skippedProjects += 1;
          await targetDb.query('COMMIT');
          continue;
        }
      }

      let addedVersionCount = 0;
      for (const ver of legacyVersions) {
        const vData = ver.data && typeof ver.data === 'object' ? ver.data : {};
        const shelfRevision = parseShelfRevision(vData.revision, ver.number);
        const label = typeof vData.label === 'string' ? vData.label : `v${ver.number}`;
        const summary = typeof vData.summary === 'string' ? vData.summary : '';
        const prompt = typeof vData.prompt === 'string' ? vData.prompt : null;
        const filesManifest = normalizeManifest(vData.files);
        const vCreatedAt = toTimestamp(vData.createdAt, ver.created_at);

        const verInsert = await targetDb.query(
          `INSERT INTO design_project_versions
            (version_id, project_id, shelf_revision, source, label, summary, prompt,
             created_by_app_user_id, created_by_member_id, files_manifest, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)
           ON CONFLICT (project_id, shelf_revision) DO NOTHING
           RETURNING version_id`,
          [
            ver.version_id,
            row.project_id,
            shelfRevision,
            mapLegacyVersionSource(vData.source),
            label,
            summary,
            prompt,
            row.canonical_app_user_id,
            memberId,
            JSON.stringify(filesManifest),
            vCreatedAt,
          ],
        );
        if (verInsert.rows.length > 0) {
          addedVersionCount += 1;
        }
      }
      report.insertedVersions += addedVersionCount;

      if (!isNewProject && existing) {
        // Advance head_revision or sync non-revision metadata (title, entry_path, trash/restore,
        // current_version_id, exports_shelf_project_id) only if the project has NOT been mutated ahead
        // by the new entrypoint.
        const action = shouldUpdateExistingProject(existing, {
          highestRevision,
          currentVersionId: row.current_version_id,
          title,
          entryPath,
          exportsShelfProjectId,
          updatedAt,
          deletedAt,
        });
        if (action === 'advance_revision') {
          const targetCurrentVersion = row.current_version_id ?? existing.current_version_id;
          await targetDb.query(
            `UPDATE design_projects
                SET head_revision = $2,
                    current_version_id = COALESCE($3, current_version_id),
                    title = $4,
                    entry_path = $5,
                    exports_shelf_project_id = COALESCE($6, exports_shelf_project_id),
                    updated_at = GREATEST(updated_at, $7),
                    deleted_at = $8
              WHERE project_id = $1`,
            [
              row.project_id,
              String(highestRevision),
              targetCurrentVersion,
              title,
              entryPath,
              exportsShelfProjectId,
              updatedAt,
              deletedAt,
            ],
          );
          report.updatedProjects += 1;
        } else if (action === 'sync_metadata') {
          const targetCurrentVersion = row.current_version_id ?? existing.current_version_id;
          await targetDb.query(
            `UPDATE design_projects
                SET current_version_id = COALESCE($2, current_version_id),
                    title = $3,
                    entry_path = $4,
                    exports_shelf_project_id = COALESCE($5, exports_shelf_project_id),
                    updated_at = GREATEST(updated_at, $6),
                    deleted_at = $7
              WHERE project_id = $1`,
            [
              row.project_id,
              targetCurrentVersion,
              title,
              entryPath,
              exportsShelfProjectId,
              updatedAt,
              deletedAt,
            ],
          );
          report.updatedProjects += 1;
        } else if (addedVersionCount > 0) {
          report.updatedProjects += 1;
        } else {
          report.skippedProjects += 1;
        }
      }

      if (legacyExports.length > 0) {
        for (const exp of legacyExports) {
          const expRecord = exp.data && typeof exp.data === 'object' ? exp.data : {};
          const expCreatedAt = toTimestamp(expRecord.createdAt, exp.created_at);
          const eInsert = await targetDb.query(
            `INSERT INTO design_superagent_exports
              (export_id, project_id, workspace_id, owner_app_user_id, format,
               shelf_project_id, shelf_path, shelf_revision, record, created_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)
             ON CONFLICT (export_id) DO NOTHING
             RETURNING export_id`,
            [
              exp.export_id,
              row.project_id,
              row.canonical_workspace_id,
              row.canonical_app_user_id,
              exp.format,
              exp.shelf_project_id,
              exp.shelf_path,
              exp.shelf_revision,
              JSON.stringify(expRecord),
              expCreatedAt,
            ],
          );
          if (eInsert.rows.length > 0) report.insertedExports += 1;
        }
      }

      // Legacy embedded comments only store a role enum (`author: 'user' | 'agent'`),
      // not a separate author user ID or display name. Attribute them to the project
      // owner's membership and keep `author_display_name` empty rather than leaking
      // the role enum into the UI author label.
      for (const [commentId, { comment, bodyText }] of comments) {
        const anchor = comment.anchor && typeof comment.anchor === 'object' ? (comment.anchor as Record<string, unknown>) : {};
        const filePath = typeof anchor.filePath === 'string' ? anchor.filePath : 'index.html';
        const status = comment.status === 'resolved' ? 'resolved' : 'open';
        const cInsert = await targetDb.query(
          `INSERT INTO design_project_comments
            (comment_id, project_id, author_app_user_id, author_member_id, author_display_name,
             file_path, anchor, body, status, shelf_revision, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12)
           ON CONFLICT (comment_id) DO NOTHING
           RETURNING comment_id`,
          [
            commentId,
            row.project_id,
            row.canonical_app_user_id,
            memberId,
            '',
            filePath,
            JSON.stringify(anchor),
            bodyText,
            status,
            String(highestRevision),
            toTimestamp(comment.createdAt, createdAt),
            toTimestamp(comment.updatedAt, updatedAt),
          ],
        );
        if (cInsert.rows.length > 0) report.insertedComments += 1;
      }

      await targetDb.query('COMMIT');
    } catch (error) {
      await targetDb.query('ROLLBACK').catch(() => {});
      throw error;
    }
  }

  return report;
}

export function parseCliArgs(argv: string[]): LegacyMigrationOptions & { memberMapPath?: string } {
  let memberMapPath: string | undefined;
  let mode: 'full' | 'incremental' = 'full';
  let sinceIso: string | undefined;
  let overlapMinutes = 5;
  let includeComments = false;
  let includeExports = false;
  let dryRun = false;

  for (const arg of argv) {
    if (arg.startsWith('--mode=')) {
      const value = arg.slice('--mode='.length);
      if (value !== 'full' && value !== 'incremental') {
        throw new Error(`Invalid --mode=${value}; expected full or incremental`);
      }
      mode = value;
    } else if (arg.startsWith('--since=')) {
      sinceIso = arg.slice('--since='.length);
    } else if (arg.startsWith('--overlap-minutes=')) {
      overlapMinutes = Number(arg.slice('--overlap-minutes='.length));
    } else if (arg === '--member-map' || arg.startsWith('--member-map=')) {
      memberMapPath = arg.slice('--member-map='.length).trim();
      if (!memberMapPath) throw new Error('--member-map requires a JSON file path');
    } else if (arg === '--include-comments') {
      includeComments = true;
    } else if (arg === '--include-exports') {
      includeExports = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    }
  }

  return {
    mode,
    ...(memberMapPath ? { memberMapPath } : {}),
    ...(sinceIso !== undefined ? { sinceIso } : {}),
    overlapMinutes,
    includeComments,
    includeExports,
    dryRun,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const sourceUrl = process.env.OPENGAME_DATABASE_URL?.trim();
  const targetUrl = process.env.OPENDESIGN_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
  if (!sourceUrl || !targetUrl) {
    throw new Error('OPENGAME_DATABASE_URL and OPENDESIGN_DATABASE_URL (or DATABASE_URL) are required');
  }
  const { memberMapPath, ...options } = parseCliArgs(process.argv.slice(2));
  const amrUrl = process.env.AMR_DATABASE_URL?.trim();
  if (!memberMapPath && !amrUrl) throw new Error('AMR_DATABASE_URL or --member-map=<path> is required');
  const clients: Client[] = [];
  if (memberMapPath) {
    const input = JSON.parse(await readFile(memberMapPath, 'utf8'));
    if (!input || typeof input !== 'object') throw new Error('--member-map must contain an array or object');
    options.memberMap = input;
  } else {
    const amrDb = new Client({ connectionString: amrUrl, connectionTimeoutMillis: 10_000 });
    options.amrDb = amrDb;
    clients.push(amrDb);
  }
  const sourceDb = new Client({ connectionString: sourceUrl, connectionTimeoutMillis: 10_000 });
  const targetDb = new Client({ connectionString: targetUrl, connectionTimeoutMillis: 10_000 });
  clients.push(sourceDb, targetDb);
  try {
    await Promise.all(clients.map(client => client.connect()));
    const report = await runLegacyDesignMigration(sourceDb, targetDb, options);
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await Promise.all(clients.map(client => client.end()));
  }
}
