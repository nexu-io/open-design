import { randomUUID } from 'node:crypto';
import type { Context } from 'hono';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { parseScriptToStory } from '../../../../../../packages/opentv-shared/interactive-engine.ts';
import { createBlankStory, createStoryFromTemplate, INTERACTIVE_TEMPLATES } from '../../../../../../packages/opentv-shared/interactive-templates.ts';
import { INTERACTIVE_SCHEMA_VERSION, type InteractiveStoryDocument as Story } from '../../../../../../packages/opentv-shared/interactive-types.ts';
import { validateInteractiveStory } from '../../../../../../packages/opentv-shared/interactive-validator.ts';
import { createSchema, storySchema } from './schema.ts';
import type { CloudEnv } from '../../auth/session.ts';
import { blobKey } from '../../storage/index.ts';
import { name, tvProjectReadableSql } from '../projects/common.ts';
import { fail, resolveMedia, storeFor } from './media.ts';

export type Request = Context<CloudEnv>;
export const collection = '/projects/:project/stories';
export const item = '/:story';
export const workspace = (c: Request) => c.get('actor').workspaceId;

export async function input<T>(c: Request, schema: z.ZodType<T>) {
  return schema.parse(c.req.raw.body ? await c.req.json() : {});
}

export function create(projectId: string, options: z.infer<typeof createSchema>) {
  const { mode, title, aspectRatio, sourceCanvasId, scriptText, templateId } = options;
  const settings = { projectId, title, aspectRatio, sourceCanvasId };
  if (mode === 'script') {
    if (!scriptText) fail(400, 'script_required');
    return { ...parseScriptToStory({ projectId, scriptText, title: title ?? 'Interactive Script', aspectRatio }), sourceCanvasId };
  }
  if (mode === 'template') {
    const id = templateId ?? INTERACTIVE_TEMPLATES.find(t => t.featured)?.id;
    if (!id || !INTERACTIVE_TEMPLATES.some(t => t.id === id)) fail(400, 'unknown_template');
    const story = createStoryFromTemplate(id, settings);
    return { ...story, aspectRatio: aspectRatio ?? story.aspectRatio };
  }
  return createBlankStory(settings);
}

export async function read(db: Pool | PoolClient, c: Request, lock = false): Promise<Story> {
  const actor = c.get('actor');
  const wsType = actor.workspaceType ?? 'personal';
  const { rows: [row] } = await db.query<{
    project_id: string;
    story_id: string;
    draft: Record<string, unknown>;
    owner_member_id: string;
  }>(
    `SELECT s.project_id, s.story_id, s.draft, p.owner_member_id
     FROM tv_interactive_stories s
     JOIN tv_projects p ON p.workspace_id = s.workspace_id AND p.project_id = s.project_id
     WHERE s.workspace_id=$1 AND s.story_id=$2 AND ($3::text IS NULL OR s.project_id=$3)
       AND ${tvProjectReadableSql('p.', '$4', '$5')}` + (lock ? ' FOR UPDATE OF s' : ''),
    [actor.workspaceId, c.req.param('story'), c.req.param('project'), wsType, actor.memberId],
  );
  if (!row) fail(404, 'story_not_found');
  if (lock) {
    if (!actor.writable) fail(403, 'read_only');
    if (wsType === 'team' && row.owner_member_id !== actor.memberId) fail(403, 'forbidden');
  }
  // 0007 permits an empty legacy draft. Give it a playable, single ending.
  if (!Object.keys(row.draft).length) {
    const story = createBlankStory({ projectId: row.project_id, storyId: row.story_id });
    story.nodes[0].role = 'ending';
    story.nodes[0].media.placeholderConfirmed = true;
    return story;
  }
  return storySchema.parse({ ...row.draft, projectId: row.project_id, id: row.story_id });
}

export async function view(db: Pool, ws: string, story: Story) {
  const media = await resolveMedia(db, ws, story);
  const urls = new Map<string, string>();
  for (const { sha } of media.blobs) urls.set(sha, await storeFor(db).signGet(blobKey(ws, sha)));
  media.assign(urls);
  return { story, validation: validateInteractiveStory(story) };
}

export async function save(tx: PoolClient, ws: string, draft: Story, previous?: Story) {
  if (previous && (draft.id !== previous.id || draft.projectId !== previous.projectId)) fail(400, 'story_mismatch');
  if (previous && draft.revision !== previous.revision) fail(409, 'story_revision_conflict');
  const now = new Date().toISOString();
  const story = storySchema.parse({
    ...draft, revision: randomUUID(), schemaVersion: INTERACTIVE_SCHEMA_VERSION,
    createdAt: previous?.createdAt ?? now, updatedAt: now,
    storyVersion: previous ? Math.max(draft.storyVersion, previous.storyVersion + 1) : 1,
  });
  if (new Set(story.variables.map(v => v.id)).size !== story.variables.length) fail(400, 'duplicate_variable');
  if (story.nodes.length > 500) fail(413, 'too_many_nodes');
  const scope = [ws, name.parse(story.projectId)];
  if (story.sourceCanvasId && !(await tx.query(`SELECT 1 FROM tv_canvases WHERE workspace_id=$1
    AND project_id=$2 AND canvas_id=$3`, [...scope, story.sourceCanvasId])).rowCount) fail(404, 'canvas_not_found');
  await resolveMedia(tx, ws, story);
  const result = await tx.query(previous
    ? 'UPDATE tv_interactive_stories SET draft=$4 WHERE workspace_id=$1 AND project_id=$2 AND story_id=$3'
    : `INSERT INTO tv_interactive_stories(workspace_id,project_id,story_id,draft)
       SELECT workspace_id,project_id,$3,$4 FROM tv_projects WHERE workspace_id=$1 AND project_id=$2`,
    [...scope, story.id, story]);
  if (!result.rowCount) fail(404, 'project_not_found');
  return story;
}

export async function list(db: Pool, c: Request) {
  const actor = c.get('actor');
  const wsType = actor.workspaceType ?? 'personal';
  const project = c.req.param('project') ?? c.req.query('projectId');
  const { rows } = await db.query(`SELECT p.title, s.story_id, s.project_id, s.draft FROM tv_projects p
    LEFT JOIN tv_interactive_stories s USING(workspace_id,project_id)
    WHERE p.workspace_id=$1 AND ($2::text IS NULL OR p.project_id=$2)
      AND ${tvProjectReadableSql('p.', '$3', '$4')}
    ORDER BY s.draft->>'updatedAt' DESC NULLS LAST, s.story_id`, [actor.workspaceId, project, wsType, actor.memberId]);
  if (project && !rows.length) return c.notFound();
  const stories = rows.flatMap(row => {
    const parsed = storySchema.safeParse(row.draft);
    if (!parsed.success) return [];
    const story = parsed.data;
    const report = validateInteractiveStory(story, { strictMedia: true });
    const { title, description, aspectRatio, sourceCanvasId, sourceKind, templateId, storyVersion, updatedAt, createdAt } = story;
    return [{ id: row.story_id, projectId: row.project_id, projectName: row.title, title, description,
      aspectRatio, sourceCanvasId, sourceKind, templateId, storyVersion, updatedAt, createdAt,
      nodeCount: story.nodes.length, variableCount: story.variables.length, endingCount: report.stats.endingCount,
      publishable: report.publishable, errorCount: report.issues.filter(i => i.severity === 'error').length }];
  });
  return c.json({ stories });
}
