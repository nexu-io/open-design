import { dialogueSections, dialogueText, prepareSceneDialogue, sceneSound } from '../../../../../../packages/opentv-shared/scene-dialogue.ts';
import { Denied } from '../../pilot/access.ts';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { WorkspaceActor } from '../../../../../../packages/opentv-shared/cloud-contracts.ts';
import { planSteps } from '../../workers/gen/plan.ts';
import { createProject } from '../projects/templates.ts';
import { durationMismatch, durationUnsupported, fitsDuration } from './direction/duration.ts';
import { motionAtCut, sameMoment } from './direction/continuity.ts';
import { stageTake, staging } from './shots.ts';
import { mediaUrl, save, type Document, type Draft } from './store.ts';

// Model profiles quote whole seconds. Keep the draft intact and never shorten an action at a half-second cut.
export function shootingShots(shots: NonNullable<Draft['shots']>) {
  return shots.map(shot => {
    const seconds = shot.durationSec;
    const take = !seconds || Number.isInteger(seconds) ? shot : {
      ...shot, requestedDurationSec: seconds, durationSec: Math.ceil(seconds),
    };
    if (!take.lines) return take;
    if (!take.durationSec) throw new Denied(400, 'INVALID_DIALOGUE_TIMING');
    const dialogue = take.dialogue ?? dialogueText(take.lines);
    const result = prepareSceneDialogue(dialogue, take.lines, take.durationSec, dialogueSections(take));
    if (!result.ok) throw new Denied(400, 'INVALID_DIALOGUE_TIMING');
    return { ...take, lines: result.lines, dialogue: dialogueText(result.lines) };
  });
}

export function takePrompt(shots: NonNullable<Draft['shots']>, index: number, actors: Draft['characters']) {
  const take = shots[index], prev = shots[index - 1];
  const link = motionAtCut(prev, take);
  const handoff = link && [
    take.handoff === 'reverse' ? '同一时刻反打，只换机位，保持视线轴线和人物相对位置' : '同机位接住动作的速度和方向',
    link.tail && '上一段已经发生（勿重演）：' + link.tail,
    '以最后一刻为起点，保留发型服装、光源方向、色温和布景。保持最后的站位、朝向、持物的手及物品落点。已完成的动作直接从结果接起，未完成的动作只演剩余部分；本镜开场描述冲突时以切点状态为准',
  ].filter(Boolean).join('。');
  const voices = (actors ?? []).flatMap(c => typeof c.name === 'string' ? [{
    name: c.name, visualPrompt: typeof c.visualPrompt === 'string' ? c.visualPrompt : undefined,
    voiceStyle: typeof c.voiceStyle === 'string' ? c.voiceStyle : '',
  }] : []);
  const sound = take.lines ? sceneSound(take.lines, voices, { includeSolo: true })
    .replace('普通话对白时间表', '原文语言对白时间表') : take.dialogue;
  const motion = link?.motion ?? take.motionPrompt;
  // Legacy shot proposals may carry a separate direction in the title.
  // Keep it unless the action or approved dialogue already contains it.
  const title = !take.lines && take.title?.trim();
  const direction = title && !take.motionPrompt?.includes(title) && !take.dialogue?.includes(title) && take.title;
  return [handoff, take.visualPrompt, take.camera, motion, sound, direction]
    .filter(Boolean).join('\n');
}

// Uploaded portraits may arrive as a display URL only. Resolve those exclusively
// through the source's own media bindings, never by fetching or parsing a client URL.
export function bindCast(doc: Document, characters: Draft['characters']) {
  const uploads = new Map(Object.keys(doc.media).filter(id => id.startsWith('cast-'))
    .map(id => [mediaUrl(doc.analysis.id, id), id]));
  return (characters ?? []).map(actor => {
    const upload = actor.photoUrl && uploads.get(actor.photoUrl);
    return upload ? { ...actor, libraryItemId: upload } : actor;
  });
}

export function stagedPrompt(draft: Draft, shots: NonNullable<Draft['shots']>, index: number,
  stage = staging.safeParse(draft).data) {
  const prompt = takePrompt(shots, index, draft.characters);
  return stage ? stageTake(stage, shots[index], prompt, sameMoment(shots[index - 1], shots[index])).prompt : prompt;
}

export function shootingGraph(draft: Draft, shots: NonNullable<Draft['shots']>, model: string, aspectRatio: Document['analysis']['aspectRatio']) {
  const stage = staging.safeParse(draft).data;
  const nodes = shots.map((shot, i) => ({
    id: 'shot-' + (i + 1), type: 'video' as const, position: { x: 360 * i, y: 0 },
    data: {
      nodeType: 'video' as const, label: shot.title ?? String(shot.index), status: 'idle' as const,
      model, prompt: stagedPrompt(draft, shots, i, stage),
      durationSec: shot.durationSec, aspectRatio,
    },
  }));
  const edges = nodes.slice(1).map((node, i) => {
    const next = shots[i + 1];
    // Reverse angles share the action state in the prompt, not the camera.
    const continues = next.handoff === 'continue' && sameMoment(shots[i], next);
    return { id: 'cut-' + i, source: nodes[i].id, target: node.id,
      targetHandle: continues ? 'adapt_continue' : 'adapt_sequence' };
  });
  return { nodes, edges, aspectRatio };
}

export async function build(tx: PoolClient, actor: WorkspaceActor, doc: Document, run: string,
  draft: Draft, videoModel?: string) {
  const { workspaceId: ws, memberId } = actor;
  const adaptedTitle = draft.adaptedTitle ?? doc.analysis.sourceTitle;
  const model = draft.videoModelMode === 'auto' && draft.recommendedVideoModel
    ? draft.recommendedVideoModel : videoModel || draft.recommendedVideoModel || 'auto';
  const target = doc.runs[run]?.draft?.targetDurationSec ?? doc.runs[run]?.targetDurationSec ?? draft.targetDurationSec;
  const profile = doc.runs[run]?.draft;
  if (target && profile?.allowedTakeSeconds && model !== profile.recommendedVideoModel) throw new Denied(409, durationUnsupported);
  const shots = shootingShots(draft.shots ?? []);
  if (!fitsDuration(shots, target, profile?.allowedTakeSeconds)) throw new Denied(409, durationMismatch);
  const aspectRatio = draft.aspectRatio ?? doc.analysis.aspectRatio;
  const graph = shootingGraph(draft, shots, model, aspectRatio);
  const { nodes, edges } = graph;
  planSteps(graph);
  const project = await createProject(tx, ws, memberId, adaptedTitle, actor.workspaceType);
  const canvasId = randomUUID();
  await tx.query('INSERT INTO tv_canvases(workspace_id,project_id,canvas_id,graph) VALUES ($1,$2,$3,$4)',
    [ws, project.id, canvasId, graph]);
  // Retain the reference video and selected character sheets independently
  // of later changes to the workspace library.
  const characters = bindCast(doc, draft.characters);
  const cast = characters.map(c => c.libraryItemId).filter(Boolean);
  await tx.query(`INSERT INTO tv_project_assets(workspace_id,project_id,asset_id,blob_sha256)
    SELECT workspace_id,$2,'reference',blob_sha256 FROM tv_adapt_sources
      WHERE workspace_id=$1 AND source_id=$3 AND blob_sha256 IS NOT NULL
    UNION ALL SELECT workspace_id,$2,material_id,blob_sha256 FROM tv_materials
      WHERE workspace_id=$1 AND material_id=ANY($4) AND material_id LIKE 'cast-%'`, [ws, project.id, doc.analysis.id, cast]);
  await tx.query(`UPDATE tv_adapt_runs SET project_id=$4,status='ready'
    WHERE workspace_id=$1 AND source_id=$2 AND run_id=$3`, [ws, doc.analysis.id, run, project.id]);
  const workflow = { ...draft, characters, shots, aspectRatio, runId: run, projectId: project.id, canvasId, adaptedTitle,
    videoModel: model, nodeCount: nodes.length, edgeCount: edges.length };
  doc.runs[run] = { draft, workflow };
  await save(tx, ws, doc);
  return workflow;
}
