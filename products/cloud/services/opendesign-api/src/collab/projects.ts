import type { PresenceStore } from './presence.js';
import { createHash, randomUUID } from 'node:crypto';
import {
  computeProjectCapabilities, normalizeVisibility, type AuthorizeDesign,
  type DesignAuthContext, type ProjectVisibility,
} from '../contracts/auth.js';
import { CloudError } from '../contracts/errors.js';
import type { DesignProjectRecord, DesignVersionRecord, ManifestFileEntry, Queryable, TransactionalDb } from '../db/types.js';
import { mapShelfErrorToCloudError, type ShelfClient, type ShelfFile } from '../shelf/client.js';
import { normalizeManifestDigests } from '../shelf/digest.js';
import {
  buildDesignSystemStarterHtml,
  getBundledDesignSystem,
  readBundledDesignSystemComponentsHtml,
} from './catalog.js';
import { resolveTemplate, type CatalogDeps } from './templates.js';

export interface CollabDeps extends CatalogDeps {
  db: TransactionalDb;
  presence?: PresenceStore | undefined;
  authorizeDesign: AuthorizeDesign;
  shelf: Pick<ShelfClient, 'createProject'>;
  resolveDisplayName?: (ctx: DesignAuthContext) => string | Promise<string>;
}

export interface ProjectRef {
  workspaceId: string;
  projectId: string;
}

type Visibility = ProjectVisibility | 'workspace';

function visibilityFor(ctx: DesignAuthContext, value?: Visibility) {
  if (value !== undefined && value !== 'private' && value !== 'team' && value !== 'workspace') {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid visibility');
  }
  return ctx.workspaceType === 'personal' ? 'private' : normalizeVisibility(value ?? 'team');
}

function access(row: DesignProjectRecord) {
  return {
    projectId: row.project_id, workspaceId: row.workspace_id, ownerMemberId: row.owner_member_id,
    visibility: row.visibility, projectMode: row.project_mode,
  };
}

function metadata(ctx: DesignAuthContext, row: DesignProjectRecord) {
  const project = access(row);
  return {
    isImported: Boolean(row.source_archive_key),
    ...project, isOwner: ctx.workspaceMemberId === row.owner_member_id,
    capabilities: computeProjectCapabilities(ctx, project),
    title: row.title, description: row.description, templateId: row.template_id, entryPath: row.entry_path,
    headRevision: row.head_revision, currentVersionId: row.current_version_id,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function missingProject(): never {
  throw new CloudError('PROJECT_NOT_FOUND', 'Project not found');
}

async function loadProject({ db }: CollabDeps, input: ProjectRef, tx?: Queryable) {
  const { rows } = await (tx ?? db).query<DesignProjectRecord>(
    'SELECT * FROM design_projects WHERE workspace_id = $1 AND project_id = $2 AND deleted_at IS NULL' +
      (tx ? ' FOR SHARE' : ''),
    [input.workspaceId, input.projectId],
  );
  return rows[0] ?? missingProject();
}

export async function readProject(deps: CollabDeps, input: ProjectRef, tx?: Queryable) {
  const row = await loadProject(deps, input, tx);
  const project = access(row);
  try {
    const { context } = await deps.authorizeDesign({
      operation: 'project.read', workspaceId: row.workspace_id, project, ...(tx && { db: tx }),
    });
    return { row, project, context };
  } catch (error) {
    if (error instanceof CloudError && error.status === 403) missingProject();
    throw error;
  }
}

async function version({ db }: CollabDeps, row: DesignProjectRecord, id = row.current_version_id) {
  const { rows } = await db.query<DesignVersionRecord>(
    'SELECT * FROM design_project_versions WHERE project_id = $1 AND version_id = $2',
    [row.project_id, id],
  );
  if (!rows[0]) throw new CloudError('VERSION_NOT_FOUND', 'Version not found');
  return rows[0];
}

export async function listWorkspaceProjects(deps: CollabDeps, { workspaceId }: { workspaceId: string }) {
  const { context } = await deps.authorizeDesign({ operation: 'workspace.read', workspaceId });
  const { rows } = await deps.db.query<DesignProjectRecord>(
    `SELECT * FROM design_projects WHERE workspace_id = $1 AND deleted_at IS NULL
       AND (owner_member_id = $2${context.workspaceType === 'team' ? " OR visibility = 'team'" : ''}) ORDER BY updated_at DESC`,
    [context.workspaceId, context.workspaceMemberId],
  );
  return rows.map(row => metadata(context, row));
}

export async function getProjectDetail(deps: CollabDeps, input: ProjectRef) {
  const { context, row } = await readProject(deps, input);
  const current = await version(deps, row);
  return { ...metadata(context, row), filesManifest: normalizeManifestDigests(current.files_manifest) };
}

export async function renameProject(deps: CollabDeps, ref: ProjectRef, value: string) {
  const title = value.trim();
  if (!title || title.length > 200 || /[\x00-\x1f\x7f]/.test(title)) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid project title');
  }
  const { row, context: actor } = await readProject(deps, ref);
  if (row.owner_member_id !== actor.workspaceMemberId || row.owner_app_user_id !== actor.appUserId) {
    throw new CloudError('FORBIDDEN', 'Owner required');
  }
  return deps.db.withTransaction(async tx => {
    const params = [ref.workspaceId, ref.projectId, actor.appUserId, actor.workspaceMemberId];
    const where = 'workspace_id = $1 AND project_id = $2 AND owner_app_user_id = $3 AND owner_member_id = $4 AND deleted_at IS NULL';
    const [locked] = (await tx.query<DesignProjectRecord>(
      'SELECT * FROM design_projects WHERE ' + where + ' FOR UPDATE', params,
    )).rows;
    if (!locked) missingProject();
    const { context } = await deps.authorizeDesign({
      operation: 'project.write', workspaceId: ref.workspaceId, project: access(locked),
      expectedMemberId: actor.workspaceMemberId, db: tx,
    });
    if (context.workspaceId !== ref.workspaceId || context.appUserId !== actor.appUserId ||
        !computeProjectCapabilities(context, access(locked)).canWrite) {
      throw new CloudError('FORBIDDEN', 'Project write denied');
    }
    if (locked.title !== row.title) throw new CloudError('CONFLICT', 'Project title changed');
    const { rows } = await tx.query<DesignProjectRecord>(
      "UPDATE design_projects SET title = $5, updated_at = NOW() WHERE " + where + " AND project_mode = 'editable' RETURNING *",
      [...params, title],
    );
    return metadata(context, rows[0] ?? missingProject());
  });
}

export async function updateProjectVisibility(deps: CollabDeps, input: ProjectRef & { visibility: Visibility }) {
  const { row, project } = await readProject(deps, input);
  const { context } = await deps.authorizeDesign({
    operation: 'project.write', workspaceId: row.workspace_id, project,
  });
  if (input.visibility === undefined) throw new CloudError('INVALID_ARGUMENT', 'Visibility required');
  const { rows } = await deps.db.query<DesignProjectRecord>(
    `UPDATE design_projects SET visibility = $1, updated_at = NOW()
     WHERE project_id = $2 AND workspace_id = $3 AND owner_member_id = $4
       AND project_mode = 'editable' AND deleted_at IS NULL RETURNING *`,
    [visibilityFor(context, input.visibility), row.project_id, context.workspaceId, context.workspaceMemberId],
  );
  const updated = rows[0] ?? missingProject();
  if (updated.visibility === 'private' && context.workspaceType === 'team') await deps.presence?.clear(input);
  return metadata(context, updated);
}

type Seed = { templateId: string; files: ShelfFile[] } |
  { projectId: string; workspaceId: string; sourceMemberId: string; revision: string; historical: boolean; manifest: ManifestFileEntry[] };

async function create(deps: CollabDeps, ctx: DesignAuthContext, input: {
  requestId: string; title: string; entryPath: string; visibility: ProjectVisibility; seed: Seed;
}) {
  const { requestId, title, entryPath, visibility, seed } = input;
  const projectId = randomUUID();
  const versionId = randomUUID();
  // Legacy metadata column is non-null. Shelf must allocate an unscoped project.
  const scopePath = '';
  const fork = 'manifest' in seed;
  const manifest = fork ? seed.manifest : seed.files.map(({ path, data, contentType }) => ({
    path, ...(contentType && { contentType }), sizeBytes: Buffer.byteLength(data),
    blobSha256: createHash('sha256').update(data).digest('hex'),
  }));
  const payload = fork ? {
    wireFiles: manifest.map(({ path, blobSha256, contentType }) => ({
      path, blobSha256, ...(contentType && { contentType }),
    })),
  } : { files: seed.files };
  let shelf;
  try {
    shelf = await deps.shelf.createProject({ requestId, title, ...payload });
  } catch (error) {
    throw mapShelfErrorToCloudError(error, { historicalRevision: fork && seed.historical });
  }

  return deps.db.withTransaction(async tx => {
    // Staging can take long enough for membership or project visibility to change.
    if (fork) {
      const row = await loadProject(deps, seed, tx);
      const { targetContext } = await deps.authorizeDesign({
        db: tx, operation: 'project.fork', workspaceId: seed.workspaceId, project: access(row),
        targetWorkspaceId: ctx.workspaceId, expectedMemberId: seed.sourceMemberId,
      });
      if (!targetContext || targetContext.workspaceMemberId !== ctx.workspaceMemberId ||
          targetContext.appUserId !== ctx.appUserId || targetContext.workspaceId !== ctx.workspaceId) {
        throw new CloudError('WORKSPACE_FORBIDDEN', 'Fork destination changed');
      }
    } else {
      await deps.authorizeDesign({
        db: tx, operation: 'project.create', workspaceId: ctx.workspaceId, expectedMemberId: ctx.workspaceMemberId,
      });
    }
    const { rows } = await tx.query<DesignProjectRecord>(
      `INSERT INTO design_projects
        (project_id, workspace_id, owner_app_user_id, owner_member_id, visibility, title, template_id,
         entry_path, shelf_project_id, shelf_scope_path, head_revision, current_version_id,
         forked_from_project_id, forked_from_workspace_id, forked_from_revision)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (shelf_project_id) DO NOTHING RETURNING *`,
      [projectId, ctx.workspaceId, ctx.appUserId, ctx.workspaceMemberId, visibility, title,
        fork ? null : seed.templateId, entryPath, shelf.projectId, scopePath, shelf.revision, versionId,
        fork ? seed.projectId : null, fork ? seed.workspaceId : null, fork ? seed.revision : null],
    );
    if (!rows.length) {
      // A concurrent creator may have just committed. Use a fresh statement after ON CONFLICT
      // so the winning project and its initial version are both visible at READ COMMITTED.
      const { rows: [prior] } = await tx.query<DesignProjectRecord & { files_manifest: ManifestFileEntry[] }>(
        `SELECT p.*, current_version.files_manifest FROM design_projects p
         JOIN design_project_versions receipt ON receipt.project_id = p.project_id
         JOIN design_project_versions current_version ON current_version.project_id = p.project_id
           AND current_version.version_id = p.current_version_id
         WHERE p.shelf_project_id = $1 AND p.workspace_id = $2 AND p.deleted_at IS NULL
           AND p.owner_app_user_id = $3 AND p.owner_member_id = $4 AND p.project_mode = 'editable'
           AND receipt.created_by_app_user_id = $3 AND receipt.created_by_member_id = $4
           AND receipt.request_id = $5 AND receipt.source = $6 AND receipt.shelf_revision = $7
         FOR SHARE`,
        [shelf.projectId, ctx.workspaceId, ctx.appUserId, ctx.workspaceMemberId, requestId,
          fork ? 'fork' : 'init', shelf.revision],
      );
      if (!prior || prior.title !== title || prior.visibility !== visibility || prior.entry_path !== entryPath ||
          (fork ? prior.forked_from_project_id !== seed.projectId || prior.forked_from_workspace_id !== seed.workspaceId ||
            prior.forked_from_revision !== seed.revision : prior.template_id !== seed.templateId)) {
        throw new CloudError('CONFLICT', 'Project creation request does not match');
      }
      return { ...metadata(ctx, prior), filesManifest: normalizeManifestDigests(prior.files_manifest) };
    }
    await tx.query(
      `INSERT INTO design_project_versions
        (version_id, project_id, shelf_revision, source, request_id, created_by_app_user_id,
         created_by_member_id, files_manifest) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [versionId, projectId, shelf.revision, fork ? 'fork' : 'init', requestId, ctx.appUserId,
        ctx.workspaceMemberId, JSON.stringify(manifest)],
    );
    return { ...metadata(ctx, rows[0]!), filesManifest: manifest };
  });
}

export async function createProjectFromTemplate(deps: CollabDeps, input: {
  workspaceId: string; templateId: string; requestId: string; title?: string; visibility?: Visibility; designSystemId?: string;
}) {
  const { context } = await deps.authorizeDesign({ operation: 'project.create', workspaceId: input.workspaceId });
  const template = await resolveTemplate(deps, input.templateId);
  if (!template) {
    let hint = '';
    try {
      getBundledDesignSystem(input.templateId, deps.designSystemsDir);
      hint = ` ("${input.templateId}" is a Design System — pass designSystemId instead of templateId)`;
    } catch {
      // Not a design system ID either; return standard NOT_FOUND.
    }
    throw new CloudError('NOT_FOUND', `Template not found${hint}`);
  }
  let files = template.files.map(({ path, content, contentType }) => ({ path, data: content, contentType }));
  let defaultTitle = template.title;
  if (input.designSystemId) {
    let system;
    try {
      system = getBundledDesignSystem(input.designSystemId, deps.designSystemsDir);
    } catch (error) {
      if (error instanceof CloudError && error.code === 'NOT_FOUND') {
        const asTemplate = await resolveTemplate(deps, input.designSystemId).catch(() => null);
        if (asTemplate) {
          throw new CloudError(
            'NOT_FOUND',
            `Design system not found ("${input.designSystemId}" is a Design Template — pass templateId instead of designSystemId)`,
          );
        }
      }
      throw error;
    }
    defaultTitle = input.templateId === 'blank' ? system.name : `${template.title} · ${system.name}`;
    if (input.templateId === 'blank') {
      const componentsHtml = readBundledDesignSystemComponentsHtml(input.designSystemId, deps.designSystemsDir);
      files = [{ path: 'index.html', data: componentsHtml ?? buildDesignSystemStarterHtml(system), contentType: 'text/html' }];
    }
    if (system.tokensCss && !files.some(f => f.path === 'tokens.css')) {
      files.push({ path: 'tokens.css', data: system.tokensCss, contentType: 'text/css' });
    }
    if (system.designMd && !files.some(f => f.path === 'DESIGN.md')) {
      files.push({ path: 'DESIGN.md', data: system.designMd, contentType: 'text/markdown' });
    }
  }
  return create(deps, context, {
    title: input.title ?? defaultTitle, requestId: input.requestId, entryPath: template.entryPath,
    visibility: visibilityFor(context, input.visibility),
    seed: {
      templateId: template.templateId,
      files,
    },
  });
}

export async function forkProject(deps: CollabDeps, input: ProjectRef & {
  destinationWorkspaceId?: string; sourceVersionId?: string; title?: string; requestId: string;
}) {
  const row = await loadProject(deps, input);
  const targetWorkspaceId = input.destinationWorkspaceId ?? input.workspaceId;
  const { context, targetContext } = await deps.authorizeDesign({
    operation: 'project.fork', workspaceId: row.workspace_id, project: access(row), targetWorkspaceId,
  });
  if (!targetContext) throw new CloudError('WORKSPACE_FORBIDDEN', 'Missing destination grant');
  const source = await version(deps, row, input.sourceVersionId);
  return create(deps, targetContext, {
    title: input.title ?? row.title + ' (fork)', requestId: input.requestId, entryPath: row.entry_path,
    // In-place forks preserve privacy. An explicit cross-workspace fork uses the destination policy.
    visibility: visibilityFor(targetContext, targetWorkspaceId === row.workspace_id ? row.visibility : undefined),
    seed: {
      projectId: row.project_id, workspaceId: row.workspace_id, sourceMemberId: context.workspaceMemberId,
      revision: source.shelf_revision,
      manifest: normalizeManifestDigests(source.files_manifest), historical: source.version_id !== row.current_version_id,
    },
  });
}
