import type { commerceSchedule } from '../../shared/drama-ad-template.ts';
import { dramaLineBreak, splitDialogueRow } from '../../shared/drama-ad-cues.ts';
import { isDramaTimingHeader, isDramaVoiceOnly, planDramaScript, type DramaScriptPlan } from '../../shared/drama-ad-timeline.ts';
import { timedCaptionCues } from './workflow-app-captions.ts';
import { dialogueFromBeatLines, directorScene, loadDramaAdDirectorSkill } from './workflow-app-drama-director.ts';
import {
  BUILTIN_WORKFLOW_APPS,
  extractDramaScriptSpeakers,
  workflowAppsApiPath,
  type WorkflowAppAtomicTrace,
  type WorkflowAppDefinition,
  type WorkflowAppDramaAdConfig,
  type WorkflowAppDramaPlan,
  type WorkflowAppPlanBeat,
  type WorkflowAppPlanCharacter,
  type WorkflowAppRunMode,
  type WorkflowAppRunInput,
  type WorkflowAppRunRecord,
  type WorkflowAppRunState,
  type WorkflowAppRunStepRecord,
} from '../../shared/workflow-apps.ts';
import type { Model } from '../../shared/gateway.ts';
import { dramaPlannerVisuals } from './workflow-app-drama-visual.ts';
import { compatibleImageResolutions, generationOptions } from '../../shared/generation-options.ts';
import type { AuthContext } from '../contracts/auth.ts';
import type { WorkflowAppActorSnapshot } from '../db/schema/workflow-apps.ts';
import type { Logger } from '../infra/logger.ts';

export const DEFAULT_DRAMA_AD_CONFIG: WorkflowAppDramaAdConfig =
  BUILTIN_WORKFLOW_APPS.find((app) => app.slug === 'drama-ad')!.config.dramaAd!;

const TURNAROUND_NO_TEXT_GUARDRAIL =
  'Strictly no speech bubbles, no dialogue captions, no Chinese or English text labels, no watermarks.';

function turnaroundProps(plan: WorkflowAppDramaPlan): string[] {
  const props = new Set<string>();
  function addList(value: string) {
    for (const item of value.split(/[;；、]/)) {
      const prop = item.trim().replace(/[。.]$/, '');
      if (prop && !/^(?:无|无道具|无实物|none|n\/a)$/i.test(prop)) props.add(prop);
    }
  }
  addList(plan.productProp ?? '');
  // Only copy the prop inventory, never the video setting, voice or blocking directions.
  const inventory = /(?:^|[。；;.!?\n])\s*(?:关键道具|道具|(?:key )?props?)\s*[:：]\s*([^。.!?\n]+)/gi;
  const visuals = [
    plan.continuityNote,
    ...plan.beats.flatMap((beat) => [beat.camera, beat.action === beat.dialogue ? '' : beat.action, beat.visualPrompt]),
  ];
  for (const text of visuals) {
    for (const match of (text ?? '').matchAll(inventory)) addList(match[1]);
  }
  return [...props];
}

export function buildDramaAdTurnaroundPrompt(input: {
  readonly plan: WorkflowAppDramaPlan;
  readonly config: WorkflowAppDramaAdConfig;
  readonly adaptationNote?: string;
  readonly feedback?: string;
  readonly hasProductReference?: boolean;
}): string {
  const { plan } = input;
  if (plan.templateId && plan.turnaroundPrompt) {
    return [
      plan.turnaroundPrompt,
      input.hasProductReference && loadDramaAdDirectorSkill().meta.zh.sheetProductReference,
      input.feedback?.trim(),
    ].filter(Boolean).join('\n');
  }
  const props = turnaroundProps(plan);
  // The film and the cast sheet have independent canvases.
  const style = plan.visualStyle.replace(/(?:(?:竖屏|横屏|vertical|landscape)\s*)?(?:9[:：]16|16[:：]9)(?:\s*(?:vertical|landscape))?/gi, '').trim();
  const fallback = input.hasProductReference
    ? '3:2 reference sheet on a simple backdrop in the requested medium.'
    : input.config.turnaroundPromptPrefix;
  const parts = [plan.turnaroundPrompt?.trim() || fallback, style];
  if (plan.characters.length) {
    parts.push(
      'Group each on-screen character separately: adjacent full-body front, strict 90-degree side and back views of the same individual in identical clothing and shoes. Names are identifiers only.',
      ...plan.characters.map((c) => [c.name, c.appearance, c.wardrobe].filter(Boolean).join(' — ')),
    );
  }
  if (props.length) {
    parts.push(
      plan.characters.length
        ? 'Below the cast, show each key object once as a separate, unobstructed still life, even when held in the poses.'
        : 'Show each key object once as an unobstructed still life.',
      'Only for explicitly packaged goods, show the front of the pack beside the actual item. Never invent packaging, logos, prices or endorsements.',
      props.join(' | '),
    );
  }
  if (input.adaptationNote?.trim()) parts.push(`Adaptation note: ${input.adaptationNote.trim()}`);
  if (input.feedback?.trim()) parts.push(`Refinement: ${input.feedback.trim()}`);
  if (input.hasProductReference) {
    parts.push(
      'Use the uploaded photo as the authoritative product reference, even when no prop was named.',
      plan.characters.length
        ? 'Place one unobstructed product view below the cast.'
        : 'Show one unobstructed product view without people.',
      'Match its shape, proportions, colors, material and existing packaging marks exactly, overriding conflicting visual descriptions. Exclude the photo background, people and added text. Never redesign the product or add labels.',
    );
  }
  parts.push(
    'One landscape 3:2 sheet with an unobtrusive background in the requested style. No grid lines, borders or titles.',
    input.hasProductReference
      ? 'Keep the original printing on the product. No text outside it, no speech bubbles, captions or watermarks.'
      : TURNAROUND_NO_TEXT_GUARDRAIL,
  );
  return parts.join('\n');
}

export function renderPromptTemplate(template: string, values: Record<string, string | undefined>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, key: string) => {
    const val = values[key];
    return typeof val === 'string' ? val.trim() : '';
  });
}

export interface WorkflowAppLlmPlanInput {
  readonly targetDurationsSec?: readonly number[];
  readonly commerce?: ReturnType<typeof commerceSchedule>;
  readonly title: string;
  readonly script: string;
  readonly timingMode?: WorkflowAppDramaPlan['timingMode'];
  readonly maxClipSec?: number;
  readonly hasSceneReference?: boolean;
  readonly hasProductReference?: boolean;
  readonly visualRequirements?: string;
  readonly visualReferenceCount?: number;
  readonly visualReferenceTargets?: WorkflowAppRunInput['visualReferenceTargets'];
  readonly adaptationNote?: string;
  readonly config: WorkflowAppDramaAdConfig;
  readonly requestId: string;
  readonly actor?: AuthContext;
  readonly onHeartbeat?: () => Promise<boolean | void>;
}

export interface WorkflowAppLlmPort {
  /** The AMR port implements the original director's shots/camera schema. */
  readonly commerceDirector?: true;
  planDramaAd(input: WorkflowAppLlmPlanInput): Promise<WorkflowAppDramaPlan>;
}

export type WorkflowAppAssetByteReader = (input: {
  auth?: AuthContext;
  workspaceId: string;
  assetId: string;
  versionId: string;
}) => Promise<Buffer | null>;

export function buildActorSnapshotFromAuth(auth: AuthContext): WorkflowAppActorSnapshot {
  return {
    userId: auth.userId,
    workspaceId: auth.workspaceId,
    workspaceType: auth.workspaceType,
    role: auth.role,
    authMode: auth.authMode,
    scopes: [...auth.scopes],
    email: auth.email ?? null,
    externalWorkspaceId: auth.externalWorkspaceId ?? null,
    authUserId: auth.authUserId,
    appUserId: auth.appUserId ?? null,
    amrWorkspaceMemberId: auth.amrWorkspaceMemberId ?? null,
    amrWorkspaceRole: auth.amrWorkspaceRole ?? null,
    amrWorkspaceLifecycleState: auth.amrWorkspaceLifecycleState ?? null,
  };
}

export function authFromSnapshot(run: WorkflowAppRunRecord, snapshot: WorkflowAppActorSnapshot | null): AuthContext {
  const scopes = snapshot?.scopes?.length
    ? [...snapshot.scopes]
    : ['assets:read', 'assets:write', 'media:generate'];
  return {
    userId: snapshot?.userId ?? run.userId,
    workspaceId: snapshot?.workspaceId ?? run.workspaceId,
    workspaceType: snapshot?.workspaceType ?? 'personal',
    role: snapshot?.role ?? 'editor',
    authMode: snapshot?.authMode ?? 'oidc',
    scopes: scopes as AuthContext['scopes'],
    authMethod: 'session_cookie',
    entry: 'web',
    email: snapshot?.email ?? null,
    externalWorkspaceId: snapshot?.externalWorkspaceId ?? null,
    authUserId: snapshot?.authUserId ?? run.userId,
    appUserId: snapshot?.appUserId ?? null,
    amrWorkspaceMemberId: snapshot?.amrWorkspaceMemberId ?? null,
    amrWorkspaceRole: snapshot?.amrWorkspaceRole ?? null,
    amrWorkspaceLifecycleState: snapshot?.amrWorkspaceLifecycleState ?? null,
  };
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatSrtTimestamp(totalSeconds: number): string {
  const clamped = Math.round(Math.max(0, totalSeconds) * 1000) / 1000;
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = Math.floor(clamped % 60);
  const millis = Math.round((clamped - Math.floor(clamped)) * 1000);
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)},${String(millis).padStart(3, '0')}`;
}

export function buildSrtFromBeats(beats: readonly WorkflowAppPlanBeat[], lockedKeywords: readonly string[] = []): string {
  let cursor = 0;
  const blocks: string[] = [];
  for (let i = 0; i < beats.length; i += 1) {
    const beat = beats[i];
    const duration = Math.max(3, Math.round(beat.durationSec || 8));
    const start = cursor;
    const end = cursor + duration;
    cursor = end;
    if (beat.lines) {
      for (const [index, line] of beat.lines.entries()) {
        const from = start + line.startSec;
        const to = start + (beat.lines[index + 1]?.startSec ?? duration);
        if (to <= from) continue;
        for (const cue of timedCaptionCues(line.text, from, to, lockedKeywords)) {
          blocks.push(`${blocks.length + 1}\n${formatSrtTimestamp(cue.start)} --> ${formatSrtTimestamp(cue.end)}\n${cue.phrase}`);
        }
      }
    } else if (beat.dialogue.trim()) {
      blocks.push(`${blocks.length + 1}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(end)}\n${beat.dialogue.trim()}`);
    }
  }
  return `${blocks.join('\n\n')}\n`;
}

export function dramaPlanTiming(timeline: DramaScriptPlan, maxClipSec?: number) {
  const clipCap = typeof maxClipSec === 'number' && Number.isFinite(maxClipSec) && maxClipSec >= 4 && maxClipSec < 10
    ? Math.floor(maxClipSec)
    : undefined;
  return {
    timingVersion: 2 as const,
    timingMode: timeline.timingMode,
    ...(timeline.shots.length ? { sourceTimeline: true as const } : {}),
    ...(clipCap && timeline.timingMode === 'smart' ? { maxClipSec: clipCap } : {}),
  };
}

export function dramaPlannerTimingDirection(timeline: DramaScriptPlan): string {
  const { originalTiming, smartTiming } = loadDramaAdDirectorSkill().meta.en;
  const direction = timeline.timingMode === 'original'
    ? `The section durations are fixed. ${originalTiming}`
    : smartTiming;
  return `${direction} Apply speech cues only to existing dialogue. Keep silent shots silent. Never invent dialogue or narration.`;
}

/**
 * Deterministic structured script-to-storyboard planner used ONLY as an offline fallback in
 * unit tests / local mock mode when no real LLM endpoint or AMR Pilot is configured.
 */
export function compileDramaAdPlanFallback(input: {
  title: string;
  script: string;
  targetDurationsSec?: readonly number[];
  timingMode?: WorkflowAppDramaPlan['timingMode'];
  maxClipSec?: number;
  adaptationNote?: string;
  config: WorkflowAppDramaAdConfig;
}): WorkflowAppDramaPlan {
  const maxShots = Math.max(1, Math.min(12, input.config.shotCount || 6));
  const timeline = planDramaScript(input.script, maxShots, input.timingMode, input.maxClipSec, input.targetDurationsSec);
  // The offline planner has no director. Preserve addressees in its local preview.
  const roles = new Set(input.script.split(dramaLineBreak).flatMap(raw => {
    const row = splitDialogueRow(raw);
    if (!row || isDramaTimingHeader(raw.trim()) || isDramaVoiceOnly(row.cue)) return [];
    return extractDramaScriptSpeakers(row.cue);
  }));
  const characters: WorkflowAppPlanCharacter[] = [...roles].slice(0, 10)
    .map(name => ({
      name,
      appearance: `Distinctive appearance faithful to character "${name}" in the story`,
      wardrobe: `Story-appropriate costume and styling matching "${name}"`,
    }));
  const noteSuffix = input.adaptationNote?.trim() ? ` Adaptation note: ${input.adaptationNote.trim()}.` : '';
  const castSummary = characters.map((c) => `${c.name}(${c.appearance}, ${c.wardrobe})`).join('; ');
  if (input.targetDurationsSec && !timeline.shots.length) {
    throw new Error('The director could not schedule this script. Check the target duration or retry planning.');
  }
  const shots = timeline.shots.length ? timeline.shots : [{
    durationSec: input.config.shotDurationSec, lines: [],
  }];
  const beats: WorkflowAppPlanBeat[] = shots.map((shot, idx) => {
    const camera = `Shot ${idx + 1}`;
    const action = timeline.shots.length ? camera : input.script;
    return {
      index: idx + 1,
      durationSec: shot.durationSec,
      camera,
      action,
      lines: shot.lines,
      dialogue: dialogueFromBeatLines(shot.lines),
      visualPrompt: `${input.config.shotPromptPrefix}. Story: ${input.title}. Cast: ${castSummary}. Shot ${idx + 1}/${shots.length}: ${action}.${noteSuffix}`,
    };
  });

  return {
    title: input.title,
    visualStyle: `Story-faithful ${input.config.aspectRatio} short drama${noteSuffix}`,
    continuityNote: `Cast: ${castSummary}. Original dialogue & promo terms strictly locked.`,
    ...dramaPlanTiming(timeline, input.maxClipSec),
    characters,
    beats,
    srt: buildSrtFromBeats(beats),
  };
}

export function createDefaultWorkflowAppLlmPort(
  options: {
    apiUrl?: string;
    apiKey?: string;
    fetchImpl?: typeof fetch;
    logger?: Logger;
  } = {},
): WorkflowAppLlmPort {
  const apiUrl = options.apiUrl ?? '';
  const apiKey = options.apiKey ?? '';
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    async planDramaAd(input) {
      if (input.commerce) throw new Error('The commerce-dialogue director requires AMR Pilot.');
      if (!apiUrl || !apiKey) {
        return compileDramaAdPlanFallback(input);
      }
      try {
        const timeline = planDramaScript(
          input.script,
          Math.max(1, Math.min(12, input.config.shotCount || 6)),
          input.timingMode,
          input.maxClipSec,
          input.targetDurationsSec,
        );
        const endpoint = apiUrl.endsWith('/chat/completions')
          ? apiUrl
          : `${apiUrl.replace(/\/+$/, '')}/chat/completions`;
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
            'Idempotency-Key': input.requestId,
          },
          body: JSON.stringify({
            model: input.config.llmModel,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: input.config.systemPrompt },
              {
                role: 'user',
                content: JSON.stringify({
                  title: input.title,
                  script: input.script,
                  adaptationNote: input.adaptationNote ?? '',
                  shotCount: timeline.shots.length || input.targetDurationsSec?.length || input.config.shotCount,
                  targetDurationsSec: input.targetDurationsSec,
                  lockedTimeline: timeline.shots.length ? timeline.shots : undefined,
                  timingMode: timeline.timingMode,
                  performanceDirection: dramaPlannerTimingDirection(timeline),
                  ...(input.hasProductReference ? { hasProductReference: true } : {}),
                  ...(input.hasSceneReference && {
                    scenePrompt: 'Return a self-contained empty environment description with only layout, materials, lighting and style. Omit subjects, action, dialogue and merchandise.',
                    sceneReferenceIndices: 'Return only 1-based photo indices explicitly designated solely for the location, or an empty array.',
                  }),
                  ...dramaPlannerVisuals(input),
                  shotDurationSec: timeline.shots.length || input.targetDurationsSec ? undefined : input.config.shotDurationSec,
                  aspectRatio: input.config.aspectRatio,
                }),
              },
            ],
          }),
        });
        if (!response.ok) {
          options.logger?.warn('Workflow app LLM endpoint returned non-2xx; using structured fallback planner', {
            status: response.status,
            requestId: input.requestId,
          });
          return compileDramaAdPlanFallback(input);
        }
        const payload = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const rawText = payload.choices?.[0]?.message?.content;
        if (!rawText) return compileDramaAdPlanFallback(input);
        const parsed = JSON.parse(rawText) as Partial<WorkflowAppDramaPlan>;
        if (!Array.isArray(parsed.beats) || parsed.beats.length === 0) {
          return compileDramaAdPlanFallback(input);
        }
        if (timeline.shots.length && timeline.shots.length !== parsed.beats.length) {
          return compileDramaAdPlanFallback(input);
        }
        const beats: WorkflowAppPlanBeat[] = parsed.beats.slice(0, 12).map((beat, idx) => ({
          index: idx + 1,
          durationSec: input.targetDurationsSec?.[idx] ??
            (typeof beat.durationSec === 'number' && beat.durationSec > 0 ? beat.durationSec : input.config.shotDurationSec),
          camera: String(beat.camera || `Shot ${idx + 1}`),
          action: String(beat.action || beat.dialogue || `Shot ${idx + 1}`),
          dialogue: String(beat.dialogue || ''),
          ...(timeline.shots[idx] ? {
            lines: timeline.shots[idx].lines,
            dialogue: dialogueFromBeatLines(timeline.shots[idx].lines),
            durationSec: timeline.shots[idx].durationSec,
          } : {}),
          visualPrompt: String(beat.visualPrompt || `${input.config.shotPromptPrefix}. ${beat.action || ''}`),
        }));
        const characters: readonly WorkflowAppPlanCharacter[] =
          Array.isArray(parsed.characters) && parsed.characters.length > 0
            ? parsed.characters.map((ch) => ({
                name: String(ch.name || 'Character'),
                appearance: String(ch.appearance || ''),
                wardrobe: String(ch.wardrobe || ''),
              }))
            : compileDramaAdPlanFallback(input).characters;
        return {
          title: String(parsed.title || input.title),
          ...directorScene(parsed, input),
          visualStyle: String(parsed.visualStyle || `${input.config.aspectRatio} short drama`),
          characters,
          beats,
          ...dramaPlanTiming(timeline, input.maxClipSec),
          srt: !timeline.shots.length && !input.targetDurationsSec && typeof parsed.srt === 'string' && parsed.srt.trim()
            ? parsed.srt : buildSrtFromBeats(beats),
        };
      } catch (error) {
        options.logger?.warn('Workflow app LLM call failed; falling back to structured planner', {
          requestId: input.requestId,
          error: error instanceof Error ? error.message : String(error),
        });
        return compileDramaAdPlanFallback(input);
      }
    },
  };
}

export function buildInitialWorkflowRunState(
  app: WorkflowAppDefinition,
  mode: WorkflowAppRunMode,
): WorkflowAppRunState {
  if (app.orchestratorKind === 'drama_ad') {
    const steps: WorkflowAppRunStepRecord[] = [
      { id: 'plan', label: 'Script breakdown & storyboard', kind: 'llm', status: 'pending' },
      { id: 'turnaround', label: 'Character turnaround sheet', kind: 'image', status: 'pending' },
      {
        id: 'confirm_turnaround',
        label: 'Confirm turnaround sheet',
        kind: 'checkpoint',
        status: mode === 'confirm_turnaround' ? 'pending' : 'skipped',
      },
      { id: 'shots', label: 'Generate video shots', kind: 'video', status: 'pending' },
      { id: 'stitch', label: 'FFmpeg stitch & burned subtitles', kind: 'stitch', status: 'pending' },
    ];
    return { steps, outputs: {}, traces: [] };
  }

  const customSteps = app.config.steps ?? [];
  const steps: WorkflowAppRunStepRecord[] = customSteps.map((step) => ({
    id: step.id,
    label: step.label,
    kind: step.kind,
    status: 'pending',
  }));
  return { steps, outputs: {}, traces: [] };
}

export interface ParsedMediaJobResult {
  readonly jobId: string;
  readonly state: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  readonly progress?: number;
  readonly stage?: string;
  readonly queueReason?: 'concurrency_limit' | 'server_busy';
  readonly assetId?: string;
  readonly versionId?: string;
  readonly error?: string;
}

export function parseMediaJobPayload(raw: Record<string, unknown>): ParsedMediaJobResult {
  const job = (raw.job && typeof raw.job === 'object' ? raw.job : raw) as Record<string, unknown>;
  const jobId = String(job.id ?? job.jobId ?? '');
  const stateRaw = String(job.state ?? job.status ?? 'queued').toLowerCase();
  const state: ParsedMediaJobResult['state'] =
    stateRaw === 'completed' || stateRaw === 'succeeded'
      ? 'completed'
      : stateRaw === 'failed'
        ? 'failed'
        : stateRaw === 'cancelled'
          ? 'cancelled'
          : stateRaw === 'running'
            ? 'running'
            : 'queued';
  const rawProgress =
    typeof job.progress === 'number' && Number.isFinite(job.progress)
      ? Math.max(0, Math.min(100, Math.round(job.progress)))
      : undefined;
  const rawStage =
    typeof job.stage === 'string' && job.stage.trim()
      ? job.stage.trim()
      : typeof job.phase === 'string' && job.phase.trim()
        ? job.phase.trim()
        : undefined;
  const queueReason: ParsedMediaJobResult['queueReason'] =
    job.queueReason === 'concurrency_limit' || job.queueReason === 'server_busy'
      ? job.queueReason
      : rawStage === 'queued_concurrency'
        ? 'concurrency_limit'
        : undefined;
  const normalizedStage =
    state === 'queued' && queueReason === 'concurrency_limit'
      ? 'queued_concurrency'
      : rawStage;
  const progress =
    state === 'completed' ? 100 : state === 'failed' || state === 'cancelled' ? 0 : rawProgress;
  // A worker can exhaust its status reads while the provider is still rendering.
  const outcomeUnknown = state === 'failed' && job.remoteTerminal !== true && !job.savePending &&
    (job.errorCode === 'request_state_unknown' || job.errorCode === 'media_execution_unknown' ||
      (job.remoteId && job.remoteTerminal === false));
  const stage = outcomeUnknown ? 'request_state_unknown' : state === 'queued' || state === 'running' ? normalizedStage : state;
  let assetId = typeof job.assetId === 'string' && job.assetId ? job.assetId : undefined;
  let versionId = typeof job.versionId === 'string' && job.versionId ? job.versionId : undefined;
  if ((!assetId?.trim() || !versionId?.trim()) && Array.isArray(job.libraryAssets)) {
    // A version belongs to its own asset; never combine two partial receipts.
    const first = job.libraryAssets.find(entry =>
      typeof entry?.assetId === 'string' && entry.assetId.trim() &&
      typeof entry.versionId === 'string' && entry.versionId.trim());
    if (first) ({ assetId, versionId } = first);
  }
  const error =
    typeof job.error === 'string' && job.error
      ? job.error
      : typeof job.errorMessage === 'string' && job.errorMessage
        ? job.errorMessage
        : undefined;
  return {
    jobId,
    state,
    progress,
    stage,
    ...(queueReason ? { queueReason } : {}),
    assetId,
    versionId,
    error,
  };
}

export function parseTurnaroundJob(
  raw: Record<string, unknown>, previous?: WorkflowAppRunState['turnaround'],
): ParsedMediaJobResult {
  const job = parseMediaJobPayload(raw);
  if (job.state === 'failed' || job.state === 'cancelled') return job;
  if (job.state === 'completed' && job.assetId?.trim() && job.versionId?.trim()) return job;
  const receipt = previous?.mediaJobId || job.jobId.trim();
  // A completed job may precede its library receipt. Only recheck the original order once.
  if (receipt && previous?.stage !== 'awaiting_confirmation') {
    if (job.state !== 'completed') return job;
    return { ...job, state: 'running', stage: 'awaiting_confirmation', progress: 99 };
  }
  return {
    ...job, state: 'failed', stage: 'failed', progress: 0,
    error: 'The turnaround image is unavailable. No video was submitted.',
  };
}

export function upsertStep(
  steps: readonly WorkflowAppRunStepRecord[],
  stepId: string,
  patch: Partial<WorkflowAppRunStepRecord>,
): WorkflowAppRunStepRecord[] {
  return steps.map((step) => (step.id === stepId ? { ...step, ...patch } : step));
}

export function upsertTrace(
  traces: readonly WorkflowAppAtomicTrace[],
  next: WorkflowAppAtomicTrace,
): WorkflowAppAtomicTrace[] {
  const idx = traces.findIndex((t) => t.requestId === next.requestId);
  if (idx === -1) return [...traces, next];
  const copy = [...traces];
  copy[idx] = { ...copy[idx], ...next };
  return copy;
}

export function runArtifactUrl(appSlug: string, runId: string, slot: string): string {
  return workflowAppsApiPath(
    `/${encodeURIComponent(appSlug)}/runs/${encodeURIComponent(runId)}/artifacts/${encodeURIComponent(slot)}`,
  );
}

const DEFAULT_IMAGE_FALLBACK_MODELS = [
  'seedream-5.0-flash',
  'nano-banana-3',
  'nano-banana-2-lite',
  'gpt-image-2.6-high',
  'gpt-image-2.6',
] as const;

export function resolveLiveImageModel(
  preferredModelId: string,
  liveModels: readonly Model[],
  preferredRatio?: string,
  hasInputs = false,
): { modelId: string; parameters: Record<string, unknown> } {
  const liveImageModels = liveModels.filter((m) => m.modality === 'image');
  const candidates = [preferredModelId, ...DEFAULT_IMAGE_FALLBACK_MODELS];
  const matched =
    candidates
      .map((candidate) => liveImageModels.find((m) => m.modelId === candidate))
      .find((m): m is Model => Boolean(m)) ?? liveImageModels[0];
  const modelId = matched?.modelId ?? preferredModelId;

  if (!matched) {
    return {
      modelId,
      parameters: modelId.startsWith('seedream-') ? { size: '2K' } : {},
    };
  }

  const opts = generationOptions(matched, hasInputs);
  const ratioField = opts?.fields.find((f) => f.key === 'aspect_ratio');
  const resolutionField = opts?.fields.find((f) => f.key === 'resolution');
  const sizeField = opts?.fields.find((f) => f.key === 'size');

  if (ratioField && resolutionField) {
    const ratioChoices = (ratioField.choices ?? []).map((c) => String(c.value));
    const chosenRatio =
      (preferredRatio && ratioChoices.includes(preferredRatio) ? preferredRatio : undefined) ??
      (typeof ratioField.default === 'string' && ratioChoices.includes(ratioField.default)
        ? ratioField.default
        : undefined) ??
      ratioChoices[0];
    const compatible = chosenRatio ? compatibleImageResolutions(matched, chosenRatio, hasInputs) : undefined;
    const resolutionChoices =
      compatible && compatible.length > 0
        ? compatible
        : (resolutionField.choices ?? []).map((c) => String(c.value));
    const chosenResolution =
      resolutionChoices.find((r) => /^2k$/i.test(r)) ??
      resolutionChoices.find((r) => /^1k$/i.test(r)) ??
      (typeof resolutionField.default === 'string' && resolutionChoices.includes(resolutionField.default)
        ? resolutionField.default
        : undefined) ??
      resolutionChoices[0];
    if (chosenRatio && chosenResolution) {
      return {
        modelId,
        parameters: { aspect_ratio: chosenRatio, resolution: chosenResolution },
      };
    }
  }

  if (sizeField) {
    const sizeChoices = (sizeField.choices ?? []).map((c) => String(c.value));
    const chosenSize =
      sizeChoices.find((s) => /^2k$/i.test(s)) ??
      (typeof sizeField.default === 'string' && sizeChoices.includes(sizeField.default)
        ? sizeField.default
        : undefined) ??
      sizeChoices[0];
    if (chosenSize) {
      return { modelId, parameters: { size: chosenSize } };
    }
  }

  return { modelId, parameters: {} };
}
