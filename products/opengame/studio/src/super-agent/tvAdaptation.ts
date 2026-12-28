import { readAdaptationResource } from './tvAdaptationApi';
import { stripSuperAgentMcpPrefix, type SuperAgentMessage } from '../../../shared/super-agent';
import { tvAdaptationJobPhase as phaseForJob, parseTvAdaptationPreview as preview, parseTvAdaptationSelection } from '../../../shared/tv-adaptation-handoff';

type Row = Record<string, unknown>;
const record = (value: unknown): Row | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Row : undefined;
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.map(record).filter((row): row is Row => Boolean(row)) : [];
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const id = (value: unknown) => /^[\w-]{1,128}$/.test(text(value)) ? text(value) : '';

type Phase = 'analysis' | 'draft';
type Reference = { analysisId: string; runId: string; phase: Phase; revision?: number };
type Failure = 'truncated' | 'upload' | 'restricted' | 'failed' | 'cancelled' | 'durationUnsupported' | 'durationMismatch' | 'dialogueTiming';

function failure(data: Row): Failure {
  if (data.status === 'cancelled') return 'cancelled';
  const code = text(data.errorCode ?? record(data.error)?.code);
  if (code === 'VIDEO_RESTRICTED' || code === 'VIDEO_LOGIN_REQUIRED') return 'restricted';
  if (code === 'ADAPT_OUTPUT_TRUNCATED') return 'truncated';
  if (code === 'ADAPT_DIALOGUE_TIMING_CONFLICT') return 'dialogueTiming';
  if (code === 'ADAPT_TARGET_DURATION_UNSUPPORTED') return 'durationUnsupported';
  if (code === 'ADAPT_TARGET_DURATION_MISMATCH') return 'durationMismatch';
  return code === 'DOWNLOAD_TIMEOUT' || /^VIDEO_(GONE|RATE_LIMITED|NETWORK_ERROR|UNSUPPORTED|FORMAT_UNAVAILABLE)$/.test(code)
    ? 'upload' : 'failed';
}

/** Only use sourced edges and known endpoints. Never invent connections from cast order. */
function story(data: Row, ref: Reference) {
  const draft = ref.phase === 'draft';
  const source = record(draft ? data.draft : data.analysis);
  if (!source) return;
  if (draft) {
    if (source.analysisId !== ref.analysisId || source.runId !== ref.runId ||
        (ref.revision !== undefined && source.revision !== ref.revision)) return;
  } else if (source.id !== ref.analysisId) return;
  const cast = rows(source.characters).map(c => ({ id: text(c.id), name: text(c.name), role: text(c.archetype || c.role) }))
    .filter(c => c.id && c.name);
  // Model output can use a bare ID, an exact name, or an ID and name
  // together. Discard ambiguous names and inconsistent pairs.
  function endpoint(value: unknown) {
    const key = text(value).replace(/\s+/gu, ' ');
    const matches = cast.filter(c => key === c.id || key === c.name || key === c.id + ' ' + c.name);
    return matches.length === 1 ? matches[0].name : undefined;
  }
  const edges = draft ? [] : rows(source.relationships).flatMap(edge => {
    const from = endpoint(edge.from);
    const to = endpoint(edge.to);
    const label = text(edge.label) || text(edge.relation);
    return from && to && from !== to && label ? [{ from, to, label, tension: text(edge.tension) }] : [];
  });
  const scenes = rows(draft ? source.shots : source.beats).map(scene => {
    const lines = rows(scene.lines).map(line => [text(line.speakerName), text(line.text)].filter(Boolean).join(' · '));
    const action = [text(scene.visibleAction), text(scene.reaction)].filter(Boolean).join(' ');
    return {
      title: text(draft ? scene.title : scene.timeRange),
      durationSec: draft && typeof scene.durationSec === 'number' && Number.isFinite(scene.durationSec) && scene.durationSec > 0
        ? scene.durationSec : undefined,
      description: draft ? lines.join(' ') || text(scene.dialogue) || text(scene.motionPrompt) : text(scene.summary) || action,
    };
  }).filter(scene => scene.title || scene.description);
  // Never show a requested duration or a partial sum as the actual script length.
  const durationSec = draft && Array.isArray(source.shots) && source.shots.length === scenes.length &&
    scenes.every(scene => scene.durationSec !== undefined)
    ? scenes.reduce((sum, scene) => sum + scene.durationSec!, 0) : undefined;
  const directions = draft ? [] : rows(source.suggestions).flatMap((item, i) => {
    const title = text(item.title);
    const suggestionId = id(item.id);
    return title && suggestionId ? [{ number: i + 1, suggestionId, title, pitch: text(item.hookPitch) }] : [];
  });
  const logline = text(source.logline);
  if (draft ? !scenes.length : !logline && !cast.length && !scenes.length && !directions.length) return;
  const revision = typeof source.revision === 'number' && Number.isSafeInteger(source.revision) ? source.revision : undefined;
  return { title: text(draft ? source.adaptedTitle : source.sourceTitle), logline, cast, edges, scenes, durationSec, directions, revision };
}

type Story = NonNullable<ReturnType<typeof story>>;
export type TvAdaptation = Reference & { story?: Story; jobId?: string; background?: boolean; failure?: Failure };

/** Only the current user turn can request the full episode. Never infer it from an assistant's reply. */
export function requestsTvEpisodeEstimate(
  user: SuperAgentMessage | undefined,
  workItems: readonly SuperAgentMessage[],
  canvas: { projectId?: string; canvasId: string },
): boolean {
  if (user?.role !== 'user') return false;
  const selection = parseTvAdaptationSelection(user.hiddenInstructions);
  if (selection?.subAction === 'build_workflow') {
    return workItems.some(message => {
      if (message.toolEvent?.status !== 'completed') return false;
      const result = adaptationResult(message);
      return result?.subAction === 'build_workflow' &&
        result.status === 'succeeded' && result.analysisId === selection.analysisId && result.runId === selection.runId &&
        result.projectId === canvas.projectId && result.canvasId === canvas.canvasId;
    });
  }
  // A resumed adaptation can start in a new chat without a workflow handoff.
  // Mixed, negative, or per-shot requests retain normal latest-quote behavior.
  const query = user.text;
  return /整集|完整一集|\b(?:whole|full|entire) episode\b/i.test(query)
    && !/镜|片段|部分|只|单独|不是|不要|不用|别算|\b(?:shot[s]?|only|just|not|instead|part|except)\b/i.test(query);
}

function adaptationResult({ toolEvent: event }: SuperAgentMessage) {
  // Historical events in other studios can lack a tool name or a text preview.
  if (typeof event?.tool !== 'string' || typeof event.outputPreview !== 'string' ||
      !['completed', 'failed'].includes(event.status) ||
      !['opendesign_studio_action', 'adapt_drama'].includes(stripSuperAgentMcpPrefix(event.tool))) return;
  const data = preview(event.outputPreview.trim());
  if (data?.studio === 'tv' && data.action === 'adapt_drama') return data;
}

// An unrelated chat turn must not strand the card. A later adaptation
// (including a canvas build, which has no card) supersedes its controls.
export function latestBackgroundAdaptation(turns: readonly {
  tvAdaptations: TvAdaptation[]; workItems: SuperAgentMessage[];
}[]) {
  if (!turns.some(turn => turn.tvAdaptations.some(card => card.background))) return;
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i]!;
    const card = turn.tvAdaptations.at(-1);
    if (card) return card.background ? card : undefined;
    if (turn.workItems.some(adaptationResult)) return;
  }
}

export function extractTurnTvAdaptations(messages: readonly SuperAgentMessage[]): TvAdaptation[] {
  const cards = new Map<string, TvAdaptation>();
  for (const message of messages) {
    const data = adaptationResult(message);
    if (!data) continue;
    const analysisId = id(data.analysisId);
    const runId = id(data.runId);
    if (!analysisId || !runId) continue;
    const scope = analysisId + '/' + runId;
    if (data.phase === 'workflow' || data.subAction === 'build_workflow') {
      cards.delete(scope);
      continue;
    }
    const phase = data.phase ?? phaseForJob(data.kind) ?? phaseForJob('adapt_' + text(data.subAction));
    if (phase !== 'analysis' && phase !== 'draft') continue;
    const revision = typeof data.revision === 'number' && Number.isSafeInteger(data.revision) ? data.revision : undefined;
    const ref = { analysisId, runId, phase, revision } satisfies Reference;
    if (message.toolEvent?.status === 'failed' || data.status === 'failed' || data.status === 'cancelled') {
      cards.set(scope, { ...ref, failure: failure(data) });
    } else if (data.status === 'queued' || data.status === 'running') {
      if (id(data.jobId)) cards.set(scope, { ...ref, jobId: id(data.jobId), ...(data.background === true && { background: true }) });
    } else if (data.status === 'succeeded') {
      const result = story(data, ref);
      if (result || data.phase === phase) cards.set(scope, { ...ref, story: result });
    }
  }
  return [...cards.values()];
}

/** A paused agent may leave a queued job. Only read status, never replay submissions. */
export async function readTvAdaptation(
  ref: Reference, jobId: string | undefined, workspaceId: string, signal: AbortSignal,
): Promise<{ story: Story } | { failure: Failure } | 'pending'> {
  const read = async (path: string) => {
    const data = record(await readAdaptationResource(path, workspaceId, signal));
    if (!data) throw new Error('Invalid adaptation response');
    return data;
  };
  if (jobId) {
    const job = await read('generation/jobs/' + encodeURIComponent(jobId));
    if (job.id !== jobId || job.projectId !== 'adapt-studio' || phaseForJob(job.nodeId) !== ref.phase) {
      throw new Error('Mismatched adaptation job');
    }
    if (['queued', 'running', 'submitting', 'cancelling'].includes(text(job.status))) return 'pending';
    if (job.status !== 'succeeded') return { failure: failure(job) };
  }
  const session = await read('remake/adapt/' + encodeURIComponent(ref.analysisId) + '?runId=' + encodeURIComponent(ref.runId));
  const result = story(session, ref);
  if (!result || record(session.analysis)?.id !== ref.analysisId || session.activeRunId !== ref.runId) {
    throw new Error('Mismatched adaptation session');
  }
  return { story: result };
}
