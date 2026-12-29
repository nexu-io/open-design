import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { cloudPrefix, type WorkspaceActor } from '../../../../../../packages/opentv-shared/cloud-contracts.ts';
import { requiresPlatformResolver } from '../../../../../../packages/opentv-shared/remake-link.ts';
import { digest as hash } from '../../auth/amr.ts';
import { resolvePublicUrl } from '../../workers/media/url.ts';
import { durationTarget } from './direction/duration.ts';
import { digest, name } from '../projects/common.ts';

const samplesBase = 'https://raw.githubusercontent.com/nexu-io/opentv/d8864bf05e897e85b7be1308882c36206ff6cb0e/examples/';
export const samples = ([
  { id: 'sample-neon-rain', dir: 'short-drama-neon-rain', title: 'Neon Rain', aspectRatio: '9:16' },
  { id: 'sample-cyber-changan', dir: 'comic-drama-cyber-changan', title: 'Cyber Chang’an', aspectRatio: '16:9' },
] as const).map(({ dir, ...sample }) => ({
  ...sample, titleEn: sample.title, durationSec: 10.2,
  coverUrl: samplesBase + dir + '/thumb-1.webp', videoUrl: samplesBase + dir + '/final.mp4',
}));

export const reference = z.strictObject({
  targetDurationSec: durationTarget.optional(),
  locale: z.enum(['zh-CN', 'en-US', 'ja-JP', 'ko-KR']).optional(),
  blobSha256: digest.optional(), fileHash: digest.optional(), storyText: z.string().trim().min(1).max(15000).optional(),
  videoUrl: z.string().trim().min(1).max(8192).optional(), sampleId: name.optional(),
  title: name.optional(), aspectRatio: z.enum(['9:16','16:9','1:1']).optional(), force: z.boolean().optional(),
  startSec: z.number().nonnegative().optional(), endSec: z.number().positive().optional(),
}).refine(x => [x.storyText, x.videoUrl, x.sampleId, x.blobSha256 ?? x.fileHash].filter(Boolean).length === 1
  && (!x.blobSha256 || !x.fileHash || x.fileHash === x.blobSha256) && (!x.endSec || x.endSec > (x.startSec ?? 0)));

// Keep sharing parameters and signed media URLs out of titles and model input.
function linkLabel(raw: string) {
  const { hostname, pathname } = new URL(raw);
  const id = /(?:^|\/)video\/(BV[a-zA-Z0-9]{10,16})(?:\/|$)/.exec(pathname)?.[1];
  return (id ? hostname + ' · ' + id : hostname).slice(0, 256);
}

// Only collapse known sharing variants of a public BV page. Never reserialize
// a signed URL or conflate parts, unrecognized parameters or short links.
function importUrl(url: URL) {
  url.hash = '';
  if (url.hostname !== 'www.bilibili.com' || !/^\/video\/BV[a-zA-Z0-9]{10}\/?$/.test(url.pathname)) return url.href;
  const parts = url.searchParams.getAll('p');
  if (parts.length > 1 || (parts.length && !/^[1-9]\d*$/.test(parts[0]))) return url.href;
  for (const key of url.searchParams.keys()) {
    if (!['p', 'spm_id_from', 'vd_source', 'share_source', 'share_medium'].includes(key)) return url.href;
  }
  return url.origin + url.pathname.replace(/\/$/, '') + (parts.length ? '?p=' + parts[0] : '');
}

export async function source(input: z.infer<typeof reference>, platformScope?: string) {
  const sha = input.blobSha256 ?? input.fileHash;
  const sample = samples.find(s => s.id === input.sampleId);
  if (input.sampleId && !sample) return;
  let url = input.videoUrl;
  let scope = '';
  if (url) {
    const parsed = URL.parse(url);
    if (!parsed) return;
    if (!/\.(mp4|mov|webm)$/i.test(parsed.pathname)) {
      if (!platformScope || parsed.port || !requiresPlatformResolver(parsed)) return;
      scope = platformScope;
    }
    try {
      const { url: safe } = await resolvePublicUrl(url);
      url = importUrl(safe);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'UNSAFE_URL') return;
      throw error;
    }
  }
  const kind = sha ? 'upload' : sample ? 'sample' : url ? 'direct_url' : 'story_text';
  // Keep legacy automatic keys intact. Even a 9:16 choice is distinct from
  // auto, since the source may turn out to be landscape after probing.
  const fingerprint = [kind, sha ?? sample?.id ?? url ?? input.storyText, input.startSec ?? 0, input.endSec];
  if (input.aspectRatio) fingerprint.push(input.aspectRatio);
  const key = scope + hash(JSON.stringify(fingerprint));
  return { kind, key, sha, videoUrl: url ?? sample?.videoUrl, storyText: input.storyText,
    title: input.title ?? sample?.title ?? (url ? linkLabel(url) : input.storyText?.split(/\r?\n/, 1)[0]?.slice(0, 48) || 'AdaptStudio'), aspectRatio: input.aspectRatio ?? sample?.aspectRatio ?? '9:16' as const };
}

export type Reference = NonNullable<Awaited<ReturnType<typeof source>>>;
export const binding = z.object({ analysisId: name, runId: name.optional() });
// Keep only validated writing choices, never a caller's draft, secrets or
// upload details. The reference runtime and the requested runtime are distinct.
export const scriptOptions = z.object({
  targetDurationSec: durationTarget.optional(), videoModel: name.optional(),
  suggestionId: name.optional(), customDirection: z.string().max(8192).optional(),
  targetStyle: name.optional(), shotCount: z.union([z.literal('auto'), z.int().min(1).max(300)]).optional(),
  aspectRatio: z.enum(['9:16','16:9','1:1']).optional(), useCustomOnly: z.boolean().optional(),
  videoModelMode: z.enum(['auto','fixed']).optional(), directorPass: z.boolean().optional(),
});
export type ScriptOptions = z.infer<typeof scriptOptions>;

export const draftSchema = z.looseObject({
  targetDurationSec: durationTarget.optional(),
  allowedTakeSeconds: z.array(durationTarget).min(1).max(60).optional(),
  ...binding.shape, recommendedVideoModel: name.optional(), revision: z.int().positive().optional(), adaptedTitle: name.optional(),
  characters: z.array(z.looseObject({ libraryItemId: name.optional(), photoUrl: z.string().optional() })).max(8).optional(),
  aspectRatio: z.enum(['9:16','16:9','1:1']).optional(),
  shots: z.array(z.looseObject({
    index: z.int().positive(), title: name.optional(), durationSec: z.number().positive().optional(),
    camera: z.string().optional(), sceneId: z.string().optional(),
    handoff: z.enum(['continue', 'reverse', 'reset']).optional(), timeJump: z.boolean().optional(),
    joinedDurations: z.array(z.int().positive()).min(2).max(300).optional(),
    lines: z.array(z.object({ speakerName: z.string().max(256), text: z.string().max(8000),
      startSec: z.number(), endSec: z.number() })).max(60).optional(),
    visualPrompt: z.string().optional(), motionPrompt: z.string().optional(), dialogue: z.string().optional(),
  })).max(300).optional(),
});
export type Draft = z.infer<typeof draftSchema>;
type Run = {
  targetDurationSec?: number;
  // Failed and pending requests must not change the approved draft or its
  // budget. Only an exact retry on this run can inherit these private fields.
  pendingScript?: { jobId: string; pilot: boolean; request: ScriptOptions };
  draft?: Draft;
  workflow?: Record<string, unknown>;
  proposals?: { jobId: string; proposal: { summary: string; action: string; prompt: string } }[];
  filmCheck?: { asset: string; started: number; result?: import('./direction/film-review.ts').FilmReview };
};

// 0008 has a single text payload and no draft/manifest columns. Keep one versioned
// document per source. Writers lock the source before merging a single run.
export interface Document {
  version: 1;
  ownerMemberId?: string;
  visibility?: 'private' | 'team';
  storyText?: string;
  analysisJobId?: string;
  pilotJobs?: { jobId: string; runId: string; requestHash: string; turnHash: string; targetDurationSec?: number }[];
  analysis: Record<string, unknown> & { id: string; sourceTitle: string; sourceKind: string; aspectRatio: '9:16' | '16:9' | '1:1' };
  media: Record<string, string>;
  runs: Record<string, Run>;
  updatedAt: string;
}

export function initial(
  id: string,
  ref: Reference,
  ownership?: { ownerMemberId?: string; visibility?: 'private' | 'team' },
): Document {
  const createdAt = new Date().toISOString();
  return {
    version: 1,
    ...(ownership?.ownerMemberId ? { ownerMemberId: ownership.ownerMemberId } : {}),
    ...(ownership?.visibility ? { visibility: ownership.visibility } : {}),
    storyText: ref.storyText,
    updatedAt: createdAt,
    media: {},
    runs: {},
    analysis: {
      id,
      sourceKind: ref.kind === 'story_text' ? 'story' : ref.kind === 'direct_url' ? 'url' : ref.kind,
      sourceTitle: ref.title,
      aspectRatio: ref.aspectRatio,
      createdAt,
      modelUsed: '',
      logline: '',
      viralFormula: { openingHook: '', coreConflict: '', turningPoint: '', pacingNote: '' },
      characters: [],
      relationships: [],
      beats: [],
      suggestions: [],
    },
  };
}

export async function save(tx: PoolClient, ws: string, doc: Document) {
  doc.updatedAt = new Date().toISOString();
  await tx.query('UPDATE tv_adapt_sources SET source_text=$3 WHERE workspace_id=$1 AND source_id=$2',
    [ws, doc.analysis.id, JSON.stringify(doc)]);
}

type Row = {
  source_id: string;
  source_kind: string;
  source_text: string | null;
  blob_sha256: string | null;
  run_id: string;
  status: string;
  project_id: string | null;
  created_at: Date;
  project_owner_member_id?: string | null;
  project_visibility?: string | null;
};

export type AdaptActorScope = Pick<WorkspaceActor, 'workspaceType' | 'memberId'>;

const fields = `s.source_id,s.source_kind,s.source_text,s.blob_sha256,r.run_id,r.status,r.project_id,r.created_at,p.owner_member_id AS project_owner_member_id,p.visibility AS project_visibility
  FROM tv_adapt_sources s JOIN tv_adapt_runs r USING(workspace_id,source_id)
  LEFT JOIN tv_projects p ON p.workspace_id=r.workspace_id AND p.project_id=r.project_id
  WHERE s.workspace_id=$1`;

export function adaptAccessFor(
  row: Pick<Row, 'project_id' | 'project_owner_member_id' | 'project_visibility'>,
  doc: Document,
  actor?: AdaptActorScope,
): 'writable' | 'readable' | 'hidden' {
  const wsType = actor?.workspaceType ?? 'personal';
  if (wsType !== 'team') return 'writable';
  const memberId = actor?.memberId ?? '';
  if (row.project_id) {
    const owner = row.project_owner_member_id ?? doc.ownerMemberId ?? '';
    const visibility = row.project_visibility ?? 'team';
    if (owner && owner === memberId) return 'writable';
    return visibility === 'team' ? 'readable' : 'hidden';
  }
  const owner = doc.ownerMemberId ?? '';
  const visibility = doc.visibility ?? 'private';
  if (owner && owner === memberId) return 'writable';
  return visibility === 'team' ? 'readable' : 'hidden';
}

function read(row: Row) {
  // Prior rows can contain plain story text or only a blob.
  if (row.source_text?.startsWith('{"version":1,')) {
    try {
      const doc: Document = JSON.parse(row.source_text);
      if (doc.analysis?.id === row.source_id && doc.media && doc.runs) return doc;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return initial(row.source_id, { kind: row.source_kind, title: 'AdaptStudio', aspectRatio: '9:16',
    key: '', sha: row.blob_sha256 ?? undefined, storyText: row.source_text ?? undefined, videoUrl: undefined });
}

export async function session(
  db: Pool | PoolClient,
  ws: string,
  id: string,
  run?: string,
  lock = false,
  actor?: AdaptActorScope,
) {
  const { rows } = await db.query<Row>('SELECT ' + fields + ' AND s.source_id=$2 ORDER BY r.created_at DESC,r.run_id'
    + (lock ? ' FOR UPDATE OF s,r' : ''), [ws, id]);
  const row = run ? rows.find(r => r.run_id === run) : rows.find(r => !isUnfinishedImport(r.status)) ?? rows[0];
  if (!row) return;
  const doc = read(row);
  const access = adaptAccessFor(row, doc, actor);
  if (access === 'hidden') return;
  const current = doc.runs[row.run_id] ?? {};
  const visibleRows = rows.filter(r => adaptAccessFor(r, doc, actor) !== 'hidden');
  const runs = visibleRows.filter(r => !isUnfinishedImport(r.status)).map(r => ({
    runId: r.run_id, projectId: r.project_id, status: r.status, createdAt: r.created_at,
    adaptedTitle: doc.runs[r.run_id]?.draft?.adaptedTitle ?? '', shotCount: doc.runs[r.run_id]?.draft?.shots?.length ?? 0,
  }));
  const targetDurationSec = current.draft ? current.draft.targetDurationSec
    : current.pendingScript?.request.targetDurationSec ?? current.targetDurationSec;
  return { doc, row, access, detail: { analysis: doc.analysis, activeRunId: row.run_id, runs, targetDurationSec,
    draft: current.draft ?? null, workflow: current.workflow ?? null, status: row.status, projectId: row.project_id } };
}

// Failed imports have a source row but no analysis. Keep the job for diagnostics,
// without presenting its placeholder document as an older, reusable adaptation.
export function isUnfinishedImport(status: string) {
  return ['failed', 'cancelled', 'cancelling', 'queued', 'running'].includes(status);
}

// The media worker commits the original before the model runs. On a failed
// analysis, reuse only those bytes, never the incomplete analysis or its job.
export async function retrySource(tx: PoolClient, actor: WorkspaceActor, key: string) {
  if (!key.startsWith('platform:')) return;
  const { rows } = await tx.query<Row>(`SELECT ${fields}
    AND s.source_key=$2 AND s.source_kind='direct_url' AND s.blob_sha256 IS NOT NULL
    AND r.status='failed' AND r.project_id IS NULL
    ORDER BY r.created_at DESC LIMIT 1 FOR KEY SHARE OF s`, [actor.workspaceId, key]);
  const row = rows[0];
  if (!row?.blob_sha256) return;
  const doc = read(row);
  if (doc.ownerMemberId !== actor.memberId || adaptAccessFor(row, doc, actor) !== 'writable'
      || doc.media.source !== row.blob_sha256 || !doc.analysisJobId) return;
  const blob = await tx.query(`SELECT 1 FROM tv_workspace_blobs b
    JOIN tv_jobs j ON j.workspace_id=b.workspace_id
    WHERE b.workspace_id=$1 AND b.sha256=$2 AND j.job_id=$3
    AND j.node_id='adapt_analyze' AND j.status='failed' AND j.amr_workspace_member_id=$4 FOR KEY SHARE OF b`,
    [actor.workspaceId, row.blob_sha256, doc.analysisJobId, actor.memberId]);
  return blob.rowCount ? row.blob_sha256 : undefined;
}

export async function sessions(db: Pool | PoolClient, ws: string, key?: string, actor?: AdaptActorScope) {
  const { rows } = await db.query<Row>(`SELECT DISTINCT ON (s.source_id) ${fields}
    AND ($2::text IS NULL OR s.source_key=$2) ORDER BY s.source_id,
      (r.status IN ('analyzed','drafted','ready')) DESC,r.created_at DESC,r.run_id`, [ws, key]);
  return rows.flatMap(row => {
    const doc = read(row);
    if (adaptAccessFor(row, doc, actor) === 'hidden') return [];
    if (row.status === 'failed' || row.status === 'cancelled' || row.status === 'cancelling') return [];
    const run = doc.runs[row.run_id];
    return [{ analysisId: row.source_id, latestRunId: row.run_id, sourceTitle: doc.analysis.sourceTitle,
      sourceKind: doc.analysis.sourceKind, aspectRatio: doc.analysis.aspectRatio, projectId: row.project_id,
      adaptedTitle: run?.draft?.adaptedTitle, canvasId: run?.workflow?.canvasId, status: row.status,
      runCount: Object.values(doc.runs).filter(r => r.draft || r.workflow).length, updatedAt: doc.updatedAt,
      stage: run?.workflow ? 'ready' : run?.draft ? 'drafted' : 'analyzed' }];
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function addRun(tx: PoolClient, ws: string, doc: Document, draft?: Draft, targetDurationSec?: number) {
  const runId = randomUUID();
  const reusedAnalysis = targetDurationSec && Object.keys(doc.runs).length > 0;
  doc.runs[runId] = draft ? { draft: { ...draft, runId, revision: 1 } } : { targetDurationSec };
  await tx.query(`INSERT INTO tv_adapt_runs(workspace_id,source_id,run_id,status) VALUES ($1,$2,$3,$4)`,
    [ws, doc.analysis.id, runId, draft ? 'drafted' : reusedAnalysis ? 'analyzed' : 'queued']);
  await save(tx, ws, doc);
  return runId;
}

export const mediaUrl = (id: string, filename: string) =>
  cloudPrefix + '/remake/adapt/' + encodeURIComponent(id) + '/media/' + encodeURIComponent(filename);

export async function validDraft(tx: PoolClient, ws: string, doc: Document, run: string, draft: Draft) {
  if (draft.analysisId !== doc.analysis.id || (draft.runId && draft.runId !== run)) return false;
  for (const { libraryItemId, photoUrl } of draft.characters ?? []) {
    if (libraryItemId) {
      const result = await tx.query(`SELECT 1 FROM tv_materials WHERE workspace_id=$1 AND material_id=$2
        AND material_id LIKE 'cast-%'`, [ws, libraryItemId]);
      if (!result.rowCount) return false;
    }
    if (photoUrl && !Object.keys(doc.media).some(file => mediaUrl(doc.analysis.id, file) === photoUrl)
      && !(libraryItemId && photoUrl === cloudPrefix + '/remake/library/' + libraryItemId + '/image')) return false;
  }
  return true;
}

// A DAG run ID is the job ID, not the Adapt run ID. Resolve only bindings
// written by Adapt, including legacy documents that predate pendingScript.
// Use FOR UPDATE OF r SKIP LOCKED so background/read reaping never deadlocks
// with concurrent draft-dedup transactions that lock tv_adapt_runs first
// (while an enclosing transaction that already holds the lock still updates it).
export async function failQueuedRuns(tx: PoolClient, ws: string, jobId: string, status: 'failed' | 'cancelled') {
  const { rows } = await tx.query<Row>(
    `SELECT ${fields} AND r.status='queued' AND strpos(s.source_text,$2)>0 FOR UPDATE OF r SKIP LOCKED`,
    [ws, jobId],
  );
  for (const row of rows) {
    const doc = read(row);
    if (doc.analysisJobId !== jobId && doc.runs[row.run_id]?.pendingScript?.jobId !== jobId &&
      !doc.pilotJobs?.some(entry => entry.jobId === jobId && entry.runId === row.run_id)) continue;
    await tx.query(`UPDATE tv_adapt_runs SET status=$4 WHERE workspace_id=$1 AND source_id=$2 AND run_id=$3
      AND status='queued'`, [ws, row.source_id, row.run_id, status]);
  }
}
