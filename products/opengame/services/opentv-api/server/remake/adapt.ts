import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { extractActionEvidence } from './action-evidence.ts';
import { analyzeTimeline, availableReader, EVIDENCE_VERSION, type Generate } from './episode-agent.ts';
import { READER } from './episode-video.ts';
import { proposeShot } from './shot-revision.ts';
import { replanDraft } from './replan.ts';
import { editedLines, lineProblem } from '../../../../packages/opentv-shared/scene-dialogue.ts';
import { parseScenes, scenePrompt } from './scene-plan.ts';
import { reviewScript } from './script-review.ts';
import { configureProduction, editedPortraitRisk, hasLiveCast, LIVE_ACTION_STYLE, liveGenre, preferDirectScene, recommendScriptVideo } from '../../../../packages/opentv-shared/adapt-production.ts';
import { supportsTimedTakes, draftTimingDirection, MAX_EPISODE_SEC, MAX_SHOT_SEC, planShotTiming, runtimeSec, episodeLimitWarning, shootingDurations } from '../../../../packages/opentv-shared/adapt-timing.ts';
import { ADAPT_BEAT_STAGES } from '../../../../packages/opentv-shared/remake-types.ts';
import { castVoices } from '../../../../packages/opentv-shared/speech-voices.ts';
import {
  buildBreakdownSystemPrompt,
  buildDraftUserPayload,
  buildScreenwritingSystemPrompt,
  buildSuggestionsSystemPrompt,
} from './creative-sop.ts';
import { cutToNextSchema, directShots } from './shot-continuity.ts';
import type { OpenTvTracker, RequestTrackingContext } from '../tracking.ts';
import type { TrackingCaller } from '../../../../packages/opentv-shared/tracking-config.ts';
import type {
  AdaptAnalysis,
  AdaptBeat,
  AdaptBeatStage,
  AdaptCharacter,
  AdaptDraft,
  AdaptLookupResult,
  AdaptRelationship,
  AdaptRunSummary,
  AdaptSessionDetail,
  AdaptSessionSummary,
  AdaptSuggestion,
  AdaptWorkflowResult,
  AdaptedCharacterSpec,
  AdaptedSceneSpec,
  AdaptedShotSpec,
} from '../../../../packages/opentv-shared/remake-types.ts';
import type {
  AspectRatio,
  AssetItem,
  AssetRef,
  CanvasEdge,
  CanvasNode,
  ScriptShot,
  StoryEntity,
} from '../../../../packages/opentv-shared/types.ts';
import { emitEvent } from '../events.ts';
import {
  convertRemakePortrait,
  probeRemakeInput,
  resolveMediaBinaries,
} from '../media/ffmpeg.ts';
import { readJsonFile, writeJsonAtomic, type ProjectStore } from '../projects/store.ts';
import {
  type OpenDesignChatMessage,
} from '../providers/opendesign.ts';
import type { ProviderService } from '../providers/store.ts';
import { checkSize, downloadVideo, RemakeError } from './url-ingest.ts';
import type { RemakeService, UploadedFilePayload } from './service.ts';


const LEGACY_ADAPT_ROOT = path.join(os.tmpdir(), 'opentv-adapt-sessions');
const VISION_MODEL_CANDIDATES = ['deepseek-v4.1-flash-1214', 'deepseek-v4.1-flash', 'glm-5.3-flash', 'deepseek-v4-flash-vision-exp'];
// Keep one distinct writing fallback. Retrying the same model family in
// series made a single screenwriting request block the studio for minutes.
const SCRIPT_MODEL_CANDIDATES = ['deepseek-v4.1-flash', 'glm-5.3-flash'];

function safeId(id: string): string {
  if (!/^[a-zA-Z0-9_-]{4,80}$/.test(id)) {
    throw new RemakeError(400, 'INVALID_INPUT', 'Invalid analysis id.');
  }
  return id;
}

function safeFilename(name: string): string {
  if (!/^[a-zA-Z0-9._-]{1,80}$/.test(name) || name.includes('..')) {
    throw new RemakeError(400, 'INVALID_INPUT', 'Invalid media filename.');
  }
  return name;
}

function formatClock(sec: number): string {
  const whole = Math.max(0, Math.round(sec));
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
    }
    throw new RemakeError(502, 'ADAPT_PARSE_FAILED', 'AI returned malformed JSON. Please retry.');
  }
}

async function callLinkLlmJson(
  providers: ProviderService, messages: OpenDesignChatMessage[],
  models: string[],
  maxTokens = 8192,
  timeout?: number,
): Promise<{ data: Record<string, unknown>; modelUsed: string }> {
  let lastError: unknown;
  for (const model of models) {
    try {
      const res = await providers.generateAdaptationText({
        model,
        messages,
        temperature: 0.45,
        signal: AbortSignal.timeout(timeout ?? (model === READER ? 210_000 : 145_000)),
        maxTokens,
      });
      if (res.finishReason === 'length') throw new Error('模型输出未完成，请重试。');
      if (!res.content?.trim()) {
        throw new Error(`Empty response from ${model}`);
      }
      return { data: extractJsonObject(res.content), modelUsed: `opendesign:${model}` };
    } catch (error) {
      lastError = error;
    }
  }
  const msg = lastError instanceof Error ? lastError.message : String(lastError);
  throw new RemakeError(502, 'ADAPT_LLM_FAILED', `AI 拆解/改编服务调用失败：${msg.slice(0, 180)}`);
}

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' && v.trim() ? v.trim() : fallback;
}

function asStringArray(v: unknown): string[] {
  return Array.isArray(v)
    ? v.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean)
    : [];
}

function normalizeStage(v: unknown, index: number, total: number): AdaptBeatStage {
  if (typeof v === 'string' && ADAPT_BEAT_STAGES.includes(v as AdaptBeatStage)) {
    return v as AdaptBeatStage;
  }
  if (index === 0) return 'hook';
  if (index === total - 1) return 'resolution';
  return index < total * 0.35 ? 'setup' : 'escalation';
}

function normalizeAnalysisPayload(
  raw: Record<string, unknown>,
  meta: {
    id: string;
    sourceKind: AdaptAnalysis['sourceKind'];
    sourceTitle: string;
    sourceLabel?: string;
    aspectRatio: '9:16' | '16:9' | '1:1';
    durationSec?: number;
    modelUsed: string;
    contactSheetUrl?: string;
    evidence?: AdaptAnalysis['evidence'];
    sampledFrames?: Array<{ time: number; frameUrl: string }>;
  },
): AdaptAnalysis {
  const rawBeats = Array.isArray(raw.beats)
    ? raw.beats.filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object')) : [];
  const rawChars = Array.isArray(raw.characters) ? raw.characters : [];
  const characters: AdaptCharacter[] = rawChars
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
    .slice(0, 8)
    .map((c, idx) => {
      const frameCount = meta.sampledFrames?.length ? rawBeats.length : 0;
      const rawFrameIdx = typeof c.portraitFrameIndex === 'number' ? Math.round(c.portraitFrameIndex) : 0;
      const portraitFrameIndex =
        frameCount > 0 && rawFrameIdx >= 1 && rawFrameIdx <= frameCount ? rawFrameIdx : undefined;
      return {
        id: asString(c.id, `char_${idx + 1}`),
        name: asString(c.name, `角色 ${idx + 1}`),
        archetype: asString(c.archetype, '出场人物'),
        appearance: asString(c.appearance),
        motivation: asString(c.motivation),
        arc: asString(c.arc),
        ...(portraitFrameIndex ? { portraitFrameIndex } : {}),
      };
    });

  const charIds = new Set(characters.map((c) => c.id));
  const rawRels = Array.isArray(raw.relationships) ? raw.relationships : [];
  const relationships: AdaptRelationship[] = rawRels
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
    .map((r) => ({
      from: asString(r.from),
      to: asString(r.to),
      label: asString(r.label, '关系待确认'),
      tension: asString(r.tension),
    }))
    .filter((r) => r.from && r.to && r.from !== r.to && charIds.has(r.from) && charIds.has(r.to));

  const frames = meta.sampledFrames ?? [];
  const beats: AdaptBeat[] = rawBeats.map((rb, i) => {
    const start = Number(rb.startSec);
    const end = Number(rb.endSec);
    const timed = Number.isFinite(start) && start >= 0 && end > start && end <= (meta.durationSec ?? 0) + 0.1;
    const wanted = Number(rb.previewSec);
    const at = wanted >= start && wanted < end ? wanted : (start + end) / 2;
    const fr = timed ? frames.filter(f => f.time >= start && f.time < end).sort(
      (a, b) => Math.abs(a.time - at) - Math.abs(b.time - at))[0] : undefined;
    return {
      index: i + 1,
      timeRange: timed ? formatClock(start) + '–' + formatClock(end) : asString(rb.timeRange, '第 ' + (i + 1) + ' 拍'),
      durationSec: timed ? +(end - start).toFixed(2) : Math.max(0, Number(rb.durationSec) || 0),
      stage: normalizeStage(rb.stage, i, rawBeats.length),
      summary: asString(rb.summary, '细节待确认'),
      camera: asString(rb.camera),
      emotion: asString(rb.emotion),
      ...(asString(rb.keyLine) ? { keyLine: asString(rb.keyLine) } : {}),
      ...(fr ? { frameUrl: fr.frameUrl } : {}),
    };
  });

  const rawSuggestions = Array.isArray(raw.suggestions) ? raw.suggestions : [];
  const suggestions: AdaptSuggestion[] = rawSuggestions
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
    .slice(0, 4)
    .map((s, idx) => ({
      id: asString(s.id, `sug_${idx + 1}`),
      title: asString(s.title, `改编方向 ${idx + 1}`),
      genreTag: asString(s.genreTag, '短剧改编'),
      hookPitch: asString(s.hookPitch, asString(raw.logline)),
      characterShifts: asStringArray(s.characterShifts).slice(0, 4),
      keptStructure: asString(s.keptStructure),
      visualStyle: asString(s.visualStyle, '短剧实拍'),
      recommendedKind: s.recommendedKind === 'comic-drama' ? 'comic-drama' : 'short-drama',
      recommendedVideoModel:
        s.recommendedKind === 'comic-drama'
          ? 'opendesign:doubao-seedance-2-5-flash-261115'
          : 'opendesign:happywan',
    }));

  const rawFormula =
    raw.viralFormula && typeof raw.viralFormula === 'object'
      ? (raw.viralFormula as Record<string, unknown>)
      : {};

  return {
    id: meta.id,
    ...(meta.evidence ? { evidence: meta.evidence } : {}),
    sourceKind: meta.sourceKind,
    sourceTitle: asString(raw.sourceTitle, meta.sourceTitle),
    ...(meta.sourceLabel ? { sourceLabel: meta.sourceLabel } : {}),
    aspectRatio: meta.aspectRatio,
    ...(meta.durationSec !== undefined ? { durationSec: meta.durationSec } : {}),
    modelUsed: meta.modelUsed,
    logline: asString(raw.logline, meta.sourceTitle),
    viralFormula: {
      openingHook: asString(rawFormula.openingHook),
      coreConflict: asString(rawFormula.coreConflict),
      turningPoint: asString(rawFormula.turningPoint),
      pacingNote: asString(rawFormula.pacingNote),
    },
    characters,
    relationships,
    beats,
    suggestions,
    ...(meta.contactSheetUrl ? { contactSheetUrl: meta.contactSheetUrl } : {}),
    createdAt: new Date().toISOString(),
  };
}

export interface AnalyzeReferenceInput {
  sampleId?: string;
  videoUrl?: string;
  videoFile?: UploadedFilePayload;
  fileHash?: string;
  force?: boolean;
  storyText?: string;
  title?: string;
  startSec?: number;
  endSec?: number;
  aspectRatio?: '9:16' | '16:9' | '1:1';
}

export interface DraftAdaptScriptInput {
  videoModelMode?: 'auto' | 'fixed';
  runId?: string;
  videoModel?: string;
  analysisId: string;
  suggestionId?: string;
  useCustomOnly?: boolean;
  customDirection?: string;
  targetStyle?: string;
  shotCount?: number | 'auto';
  aspectRatio?: '9:16' | '16:9' | '1:1';
}

export interface RegenerateSuggestionsInput {
  excludeTitles?: string[];
  preferenceHint?: string;
}

export interface BuildAdaptWorkflowInput {
  videoModelMode?: 'auto' | 'fixed';
  autoFilmReview?: boolean;
  autoRetake?: boolean;
  directVideo?: boolean;
  runId?: string;
  analysisId: string;
  suggestionId?: string;
  customDirection?: string;
  targetStyle?: string;
  shotCount?: number;
  aspectRatio?: '9:16' | '16:9' | '1:1';
  imageModel?: string;
  videoModel?: string;
  audioModel?: string;
  audioSyncMode?: 'native' | 'tts';
  burnSubtitles?: boolean;
  draft?: AdaptDraft;
}

function toAssetRef(asset: AssetItem): AssetRef {
  return {
    id: asset.id,
    relativePath: asset.relativePath,
    url: asset.relativePath,
    kind: asset.kind,
    name: asset.name,
    createdAt: asset.createdAt,
    role: asset.role,
    category: asset.category,
    mimeType: asset.mimeType,
    durationSec: asset.durationSec,
  };
}

function defaultTensionForStage(stage: AdaptBeatStage): number {
  switch (stage) {
    case 'hook':
      return 74;
    case 'setup':
      return 42;
    case 'escalation':
      return 64;
    case 'twist':
      return 88;
    case 'climax':
      return 96;
    case 'cliffhanger':
      return 84;
    case 'resolution':
      return 40;
  }
}

type LookupInput = Omit<AnalyzeReferenceInput, 'videoFile' | 'force'>;

interface AdaptOptions {
  legacyRoot?: string;
  generate?: Generate;
  download?: typeof downloadVideo;
  review?: Generate;
  tracker?: OpenTvTracker;
}

function normalizedUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new RemakeError(400, 'INVALID_INPUT', 'Invalid video URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new RemakeError(400, 'INVALID_INPUT', 'Invalid video URL.');
  }
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.*|share_.*|spm_id_from|spm|vd_source|buvid|is_story_h5|fbclid|gclid|si|unique_k|from_spmid)$/i.test(key)) {
      url.searchParams.delete(key);
    }
  }
  url.searchParams.sort();
  return url.href;
}

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function fingerprint(input: LookupInput): string {
  const { sampleId, videoUrl, fileHash, storyText } = input;
  if ([sampleId, videoUrl, fileHash, storyText?.trim()].filter(Boolean).length !== 1) {
    throw new RemakeError(400, 'INVALID_INPUT', '请提供视频链接、本地视频、样片或短篇故事中的一项。');
  }
  if (storyText?.trim()) return `story:${sha256(storyText.trim())}`;
  const range = `#${input.startSec ?? 0}-${input.endSec ?? ''}`;
  if (sampleId) return `sample:${sampleId}${range}`;
  if (videoUrl) return `url:${normalizedUrl(videoUrl)}${range}`;
  if (!fileHash || !/^[a-f0-9]{64}$/i.test(fileHash)) {
    throw new RemakeError(400, 'INVALID_INPUT', 'Invalid SHA-256 digest.');
  }
  return `sha256:${fileHash.toLowerCase()}${range}`;
}

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT';
}

async function optionalJson<T>(file: string): Promise<T | null> {
  try {
    return await readJsonFile<T>(file);
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

async function directories(root: string): Promise<string[]> {
  try {
    const entries = await readdir(root, { withFileTypes: true });
    return entries.filter(e => e.isDirectory() && /^[\w-]{4,80}$/.test(e.name)).map(e => e.name);
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

function newRunId() {
  return `run-${randomUUID()}`;
}

function defaultLegacyRoot(root: string) {
  const defaultRoot = path.resolve(process.env.OPENTV_PROJECTS_DIR ?? path.join(os.homedir(), 'OpenTVProjects'));
  if (root !== defaultRoot || process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT) return;
  if ([os.tmpdir(), '/tmp', '/private/tmp'].some(tmp => root === tmp || root.startsWith(tmp + path.sep))) return;
  return LEGACY_ADAPT_ROOT;
}

// Stage a whole session before publishing it. Neither source files nor previously migrated runs are modified.
async function migrateSession(source: string, target: string, analysis: AdaptAnalysis) {
  const draft = await optionalJson<AdaptDraft>(path.join(source, 'draft.json'));
  const workflow = await optionalJson<AdaptWorkflowResult>(path.join(source, 'workflow.json'));
  const stage = await mkdtemp(path.join(path.dirname(target), '.migrate-'));
  try {
    for (const entry of await readdir(source, { withFileTypes: true })) {
      if (entry.isFile() && !['draft.json', 'workflow.json'].includes(entry.name)) {
        await copyFile(path.join(source, entry.name), path.join(stage, entry.name));
      }
    }
    const split = draft && workflow && draft.adaptedTitle !== workflow.adaptedTitle;
    const runDir = path.join(stage, 'runs', 'run-legacy');
    const draftTime = draft && (await stat(path.join(source, 'draft.json'))).mtime.toISOString();
    const workflowTime = workflow && (await stat(path.join(source, 'workflow.json'))).mtime.toISOString();
    if (draft && draftTime) {
      const updatedAt = !split && workflowTime && workflowTime > draftTime ? workflowTime : draftTime;
      await writeJsonAtomic(path.join(runDir, 'draft.json'), {
        ...draft, analysisId: analysis.id, runId: 'run-legacy', revision: draft.revision ?? 1,
        createdAt: draft.createdAt ?? draftTime, updatedAt,
        suggestionSnapshot: draft.suggestionSnapshot ?? analysis.suggestions?.find(s => s.id === draft.suggestionId),
      });
    }
    if (workflow && workflowTime) {
      const runId = split ? 'run-legacy-workflow' : 'run-legacy';
      const dir = path.join(stage, 'runs', runId);
      if (!draft || split) {
        // A workflow contains the complete produced script, even when its original draft was overwritten.
        const recovered: AdaptDraft = {
          analysisId: analysis.id, runId, revision: 1, createdAt: workflowTime, updatedAt: workflowTime,
          adaptedTitle: workflow.adaptedTitle, logline: workflow.logline, modelUsed: workflow.modelUsed,
          characters: workflow.characters, scenes: workflow.scenes, shots: workflow.shots,
          aspectRatio: analysis.aspectRatio, genreTag: '', visualStyle: '',
          recommendedKind: 'short-drama', recommendedVideoModel: workflow.videoModel ?? '',
        };
        await writeJsonAtomic(path.join(dir, 'draft.json'), recovered);
      }
      await writeJsonAtomic(path.join(dir, 'workflow.json'), { ...workflow, runId });
    }
    await rename(stage, target);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

export class AdaptService {
  private readonly store: ProjectStore;
  private readonly providers: ProviderService;
  private readonly remake: RemakeService;
  private readonly tracker?: OpenTvTracker;

  private readonly legacyRoot?: string;
  private readonly generate: Generate;
  private readonly download: typeof downloadVideo;
  private readonly review?: Generate;
  private migration?: Promise<void>;
  private readonly writes = new Map<string, Promise<unknown>>();
  private clock = 0;

  constructor(store: ProjectStore, providers: ProviderService, remake: RemakeService, options: AdaptOptions = {}) {
    this.store = store;
    this.providers = providers;
    this.remake = remake;
    this.tracker = options.tracker;
    this.legacyRoot = options.legacyRoot ?? defaultLegacyRoot(store.projectsRoot);
    this.generate = options.generate ?? callLinkLlmJson.bind(null, providers);
    this.download = options.download ?? downloadVideo;
    this.review = options.review ?? (options.generate || !providers.generateAdaptationText ? undefined :
      (messages, models, tokens) => callLinkLlmJson(providers, messages, models, tokens, tokens > 8192 ? 145_000 : 95_000));
  }

  private get adaptRoot() {
    const root = this.store.userDataRoot;
    if (!root) throw new RemakeError(404, 'NOT_FOUND', 'Analysis not found.');
    return path.join(root, '.adaptations');
  }

  private runDir(analysisId: string, runId: string) {
    return path.join(this.adaptRoot, safeId(analysisId), 'runs', safeId(runId));
  }

  private now() {
    this.clock = Math.max(Date.now(), this.clock + 1);
    return new Date(this.clock).toISOString();
  }

  // Atomic rename protects readers. Serialize read-modify-write cycles and concurrent re-shoots too.
  private async exclusive<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.writes.get(id) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.writes.set(id, next);
    try {
      return await next;
    } finally {
      if (this.writes.get(id) === next) this.writes.delete(id);
    }
  }

  private async migrate() {
    if (!this.legacyRoot) return;
    for (const id of await directories(this.legacyRoot)) {
      if (!id.startsWith('adapt-')) continue;
      const source = path.join(this.legacyRoot, id);
      const target = path.join(this.adaptRoot, id);
      try {
        if (await lstat(target).catch(error => { if (!missing(error)) throw error; })) continue;
        const files = await readdir(source, { withFileTypes: true });
        if (files.some(entry => entry.isSymbolicLink())) continue;
        const analysis = await optionalJson<AdaptAnalysis>(path.join(source, 'analysis.json'));
        if (analysis?.id !== id) continue;
        await mkdir(this.adaptRoot, { recursive: true });
        await migrateSession(source, target, analysis);
      } catch (error) {
        // An abandoned download, malformed legacy file or concurrent migration must not hide other sessions.
        if (error instanceof SyntaxError || missing(error) ||
            ['EEXIST', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) continue;
        throw error;
      }
    }
  }

  private async ensureMigrated() {
    if (this.store.userDataRoot !== this.store.projectsRoot) return;
    this.migration ??= this.migrate().catch(error => {
      this.migration = undefined;
      throw error;
    });
    await this.migration;
  }

  async resolveMediaFile(analysisId: string, filename: string): Promise<{ absPath: string; contentType: string }> {
    const id = safeId(analysisId);
    const file = safeFilename(filename);
    if (!/\.(png|jpe?g)$/i.test(file)) throw new RemakeError(404, 'NOT_FOUND', 'Analysis media not found.');
    const legacy = this.store.userDataRoot === this.store.projectsRoot ? this.legacyRoot : undefined;
    for (const root of [this.adaptRoot, legacy]) {
      if (!root) continue;
      const folder = path.join(root, id);
      const absPath = path.join(folder, file);
      try {
        if ((await lstat(folder)).isDirectory() && (await lstat(absPath)).isFile()) {
          return { absPath, contentType: /\.png$/i.test(file) ? 'image/png' : 'image/jpeg' };
        }
      } catch (error) {
        if (!missing(error)) throw error;
      }
    }
    throw new RemakeError(404, 'NOT_FOUND', 'Analysis media not found.');
  }

  private async batches(id: string) {
    return await optionalJson<AdaptSuggestion[][]>(path.join(this.adaptRoot, safeId(id), 'suggestions-batches.json')) ?? [];
  }

  async getAnalysis(analysisId: string): Promise<AdaptAnalysis> {
    const id = safeId(analysisId);
    await this.ensureMigrated();
    const analysis = await optionalJson<AdaptAnalysis>(path.join(this.adaptRoot, id, 'analysis.json'));
    if (!analysis || analysis.id !== id) throw new RemakeError(404, 'NOT_FOUND', 'Analysis not found.');
    const latest = (await this.batches(id)).at(-1);
    return latest ? { ...analysis, suggestions: latest } : analysis;
  }

  private async suggestion(analysis: AdaptAnalysis, id?: string) {
    if (!id) return undefined;
    const current = analysis.suggestions.find(s => s.id === id);
    if (current) return current;
    const original = await optionalJson<AdaptAnalysis>(path.join(this.adaptRoot, analysis.id, 'analysis.json'));
    return original?.suggestions.find(s => s.id === id) ?? (await this.batches(analysis.id)).flat().find(s => s.id === id);
  }

  private async liveWorkflow(dir: string, expected?: { analysisId: string; runId: string }) {
    const workflow = await optionalJson<AdaptWorkflowResult>(path.join(dir, 'workflow.json'));
    if (!workflow?.projectId) return null;
    try {
      const project = await this.store.getProject(workflow.projectId);
      if (expected && (workflow.runId !== expected.runId ||
          project.adaptationMeta?.sourceAnalysisId !== expected.analysisId ||
          project.adaptationMeta.runId !== expected.runId ||
          !project.canvases.some(c => c.id === workflow.canvasId))) return null;
      return project ? workflow : null;
    } catch (error) {
      if (missing(error) || (error instanceof Error && error.message.startsWith('Project not found:'))) return null;
      throw error;
    }
  }

  async getSession(analysisId: string, runId?: string): Promise<AdaptSessionDetail> {
    if (runId !== undefined) safeId(runId);
    const analysis = await this.getAnalysis(analysisId);
    const runs: AdaptRunSummary[] = [];
    let active: { draft: AdaptDraft; workflow: AdaptWorkflowResult | null; summary: AdaptRunSummary } | undefined;
    for (const id of await directories(path.join(this.adaptRoot, analysis.id, 'runs'))) {
      const dir = this.runDir(analysis.id, id);
      try {
        const draft = await optionalJson<AdaptDraft>(path.join(dir, 'draft.json'));
        if (!draft || !Array.isArray(draft.shots)) continue;
        const workflow = await this.liveWorkflow(dir);
        const createdAt = draft.createdAt || analysis.createdAt;
        const summary: AdaptRunSummary = {
          runId: id, adaptedTitle: draft.adaptedTitle, genreTag: draft.genreTag, suggestionId: draft.suggestionId,
          stage: workflow ? 'ready' : 'drafted', shotCount: draft.shots.length,
          projectId: workflow?.projectId, canvasId: workflow?.canvasId,
          createdAt, updatedAt: draft.updatedAt || createdAt,
        };
        runs.push(summary);
        if (runId === undefined ? !active || summary.updatedAt > active.summary.updatedAt : id === runId) {
          active = { draft, workflow, summary };
        }
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
    if (runId !== undefined && !active) throw new RemakeError(404, 'NOT_FOUND', 'Adaptation run not found.');
    runs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return {
      analysis, runs, activeRunId: active?.summary.runId ?? null,
      draft: active?.draft ?? null, workflow: active?.workflow ?? null,
    };
  }

  private async persistDraft(analysis: AdaptAnalysis, runId: string, draft: AdaptDraft): Promise<AdaptDraft> {
    const file = path.join(this.runDir(analysis.id, runId), 'draft.json');
    const previous = await optionalJson<AdaptDraft>(file);
    const suggestionId = draft.suggestionId ?? previous?.suggestionId;
    const suggestionSnapshot = [previous?.suggestionSnapshot, draft.suggestionSnapshot].find(s => s && s.id === suggestionId)
      ?? await this.suggestion(analysis, suggestionId);
    const now = this.now();
    const saved: AdaptDraft = {
      ...draft, analysisId: analysis.id, runId, revision: (previous?.revision ?? 0) + 1,
      suggestionId, suggestionSnapshot, createdAt: previous?.createdAt ?? now, updatedAt: now,
    };
    await writeJsonAtomic(file, saved);
    return saved;
  }

  async saveDraft(analysisId: string, draft: AdaptDraft): Promise<AdaptDraft> {
    const analysis = await this.getAnalysis(analysisId);
    return this.exclusive(analysis.id, () => this.persistDraft(analysis, draft.runId ?? 'run-default', draft));
  }

  async duplicateRun(analysisId: string, runId: string): Promise<AdaptDraft> {
    const analysis = await this.getAnalysis(analysisId);
    const draft = await optionalJson<AdaptDraft>(path.join(this.runDir(analysis.id, runId), 'draft.json'));
    if (!draft) throw new RemakeError(404, 'NOT_FOUND', 'Adaptation run not found.');
    return this.persistDraft(analysis, newRunId(), draft);
  }

  private async summary(id: string): Promise<AdaptSessionSummary> {
    const { analysis, runs } = await this.getSession(id);
    const latest = runs[0];
    return {
      analysisId: id, sourceTitle: analysis.sourceTitle || analysis.sourceLabel || '未命名短剧',
      sourceKind: analysis.sourceKind, sourceLabel: analysis.sourceLabel, sourceUrl: analysis.sourceUrl,
      aspectRatio: analysis.aspectRatio, coverUrl: analysis.beats?.find(b => b.frameUrl)?.frameUrl ?? analysis.contactSheetUrl,
      runCount: runs.length, latestRunId: latest?.runId, adaptedTitle: latest?.adaptedTitle,
      stage: latest?.stage ?? 'analyzed', projectId: latest?.projectId, canvasId: latest?.canvasId,
      shotCount: latest?.shotCount, updatedAt: latest?.updatedAt ?? analysis.createdAt,
    };
  }

  async listSessions(onlyAnalysisId?: string): Promise<AdaptSessionSummary[]> {
    if (!this.store.userDataRoot) return [];
    await this.ensureMigrated();
    const sessions: AdaptSessionSummary[] = [];
    for (const id of onlyAnalysisId === undefined ? await directories(this.adaptRoot) : [onlyAnalysisId]) {
      try {
        const item = await this.summary(id);
        if (item.updatedAt) sessions.push(item);
      } catch (error) {
        if (!(error instanceof SyntaxError || (error instanceof RemakeError && error.status === 404))) throw error;
      }
    }
    return sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 100);
  }

  private async findSource(key: string): Promise<AdaptAnalysis | null> {
    if (!this.store.userDataRoot) return null;
    await this.ensureMigrated();
    let latest: AdaptAnalysis | null = null;
    for (const id of await directories(this.adaptRoot)) {
      const dir = path.join(this.adaptRoot, id);
      try {
        const item = await optionalJson<AdaptAnalysis>(path.join(dir, 'analysis.json'));
        if (item?.id !== id || (latest && latest.createdAt >= item.createdAt)) continue;
        if (item.sourceKind !== 'story' && item.evidence?.version !== EVIDENCE_VERSION) continue;
        if (item.sourceFingerprint === key ||
            (await optionalJson<string[]>(path.join(dir, 'aliases.json')))?.includes(key)) latest = item;
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
    return latest ? this.getAnalysis(latest.id) : null;
  }

  async lookupReuse(input: LookupInput): Promise<AdaptLookupResult> {
    const found = await this.findSource(fingerprint(input));
    return { match: found ? await this.summary(found.id) : null };
  }

  async analyzeReference(input: AnalyzeReferenceInput, preparedFile?: string): Promise<{ analysis: AdaptAnalysis; reused: boolean }> {
    const { videoFile, videoUrl, startSec, endSec } = input;
    if (!videoFile && input.fileHash) throw new RemakeError(400, 'INVALID_INPUT', 'Missing video upload.');
    if (videoFile) checkSize(videoFile.buffer.length);
    const fileHash = videoFile && sha256(videoFile.buffer);
    if (input.fileHash && fileHash !== input.fileHash.toLowerCase()) {
      throw new RemakeError(400, 'INVALID_INPUT', '上传文件与 SHA-256 指纹不匹配。');
    }
    const key = fingerprint({ ...input, fileHash });
    if (!input.force) {
      const found = await this.findSource(key);
      if (found) return { analysis: found, reused: true };
    }
    await mkdir(this.adaptRoot, { recursive: true });
    const dir = await mkdtemp(path.join(this.adaptRoot, '.analyzing-'));
    const analysisId = `adapt-${randomUUID()}`;
    const scratch = path.join(dir, 'video');
    try {
      let downloaded: string | undefined;
      if (!input.storyText?.trim()) await mkdir(scratch);
      if (videoUrl) {
        downloaded = preparedFile ?? await this.download(videoUrl, scratch);
        const digest = createHash('sha256');
        for await (const chunk of createReadStream(downloaded)) digest.update(chunk);
        const contentKey = fingerprint({ fileHash: digest.digest('hex'), startSec, endSec });
        const found = !input.force && await this.findSource(contentKey);
        if (found) {
          await this.exclusive(found.id, async () => {
            const file = path.join(this.adaptRoot, found.id, 'aliases.json');
            const aliases = await optionalJson<string[]>(file) ?? [];
            if (!aliases.includes(key)) await writeJsonAtomic(file, [...aliases, key]);
          });
          return { analysis: found, reused: true };
        }
        await writeJsonAtomic(path.join(dir, 'aliases.json'), [contentKey]);
      }
      const analysis = await this.analyzeSource(input, analysisId, dir, scratch, downloaded);
      analysis.sourceFingerprint = key;
      analysis.createdAt = this.now();
      if (videoUrl) analysis.sourceUrl = normalizedUrl(videoUrl);
      await writeJsonAtomic(path.join(dir, 'analysis.json'), analysis);
      await rename(dir, path.join(this.adaptRoot, analysisId));
      return { analysis, reused: false };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private async analyzeSource(
    input: AnalyzeReferenceInput, analysisId: string, dir: string, scratch: string, downloaded?: string,
  ): Promise<AdaptAnalysis> {

    const systemPrompt = buildBreakdownSystemPrompt();

    if (input.storyText?.trim()) {
      const story = input.storyText.trim();
      const { data, modelUsed } = await this.generate(
        [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: `请深度拆解下面这篇短篇/剧本，提取人物、人物关系、分节拍剧情结构，并给出 3 套高效率改编短剧的建议：\n\n${story}`,
          },
        ],
        VISION_MODEL_CANDIDATES,
        4096,
      );
      const analysis = normalizeAnalysisPayload(data, {
        id: analysisId,
        sourceKind: 'story',
        sourceTitle: input.title?.trim() || '短篇故事拆解',
        sourceLabel: `${story.length} 字短篇`,
        aspectRatio: input.aspectRatio ?? '9:16',
        modelUsed,
      });
      if (input.title?.trim()) analysis.sourceTitle = input.title.trim();
      return analysis;
    }

    let videoPath: string;
    let sourceKind: 'url' | 'upload' | 'sample' = 'upload';
    let sourceTitle = input.title?.trim() || '参考短片';
    let sourceLabel: string | undefined;

    if (input.sampleId) {
      sourceKind = 'sample';
      const sample = this.remake.listSamples().find((s) => s.id === input.sampleId);
      sourceTitle = input.title?.trim() || sample?.title || '内置样片';
      sourceLabel = '内置样片';
      videoPath = this.remake.resolveSampleMediaPath(input.sampleId, 'video').absPath;
    } else if (input.videoUrl) {
      sourceKind = 'url';
      sourceLabel = new URL(input.videoUrl).hostname;
      videoPath = downloaded!;
    } else {
      sourceKind = 'upload';
      const uploaded = input.videoFile!;
      checkSize(uploaded.buffer.length);
      sourceTitle = input.title?.trim() || path.parse(uploaded.filename || 'video.mp4').name;
      sourceLabel = uploaded.filename;
      videoPath = path.join(scratch, 'source.mp4');
      await writeFile(videoPath, uploaded.buffer);
    }

    const probe = await probeRemakeInput(videoPath, 'video').catch(() => {
      if (input.sampleId) {
        throw new RemakeError(422, 'INVALID_MEDIA', '无法读取内置样片，请换一部样片或上传本地视频。');
      }
      throw new RemakeError(422, 'INVALID_MEDIA', '无法读取该视频文件，请确认格式正确。');
    });
    const startSec = Math.max(0, input.startSec ?? 0);
    const endSec = Math.min(input.endSec ?? probe.durationSec, probe.durationSec);
    if (endSec - startSec < 1) throw new RemakeError(422, 'INVALID_MEDIA', '请提供至少一秒的有效视频区间。');
    const { ffmpeg } = await resolveMediaBinaries();
    if (!ffmpeg) throw new RemakeError(502, 'FFMPEG_UNAVAILABLE', '无法启动视频分析工具。');
    const durationSec = +(endSec - startSec).toFixed(3);
    const { width, height } = probe;
    const aspectRatio = height > width * 1.15 ? '9:16' : width > height * 1.15 ? '16:9' : '1:1';
    const [{ sampled, frames, contactSheetFilename, cols }, canRead] = await Promise.all([
      extractActionEvidence(ffmpeg, videoPath, dir, aspectRatio === '9:16', startSec, durationSec),
      availableReader(this.providers),
    ]);
    const cues = sampled.flatMap(s => s.cues ?? []);
    const result = await analyzeTimeline({
      ffmpeg, file: videoPath, scratch, offset: startSec, duration: durationSec, hasAudio: probe.hasAudio,
      system: systemPrompt, cues, cols, times: frames.map(f => +f.time.toFixed(2)),
      sheet: await readFile(path.join(dir, contactSheetFilename), 'base64'),
    }, this.generate, VISION_MODEL_CANDIDATES, canRead);
    const { data, modelUsed, reviewCount, audioFallback, audioSent, coverageMode } = result;
    const mediaRoot = '/api/remake/adapt/' + encodeURIComponent(analysisId) + '/media/';
    const analysis = normalizeAnalysisPayload(data, {
      id: analysisId, sourceKind, sourceTitle, sourceLabel,
      aspectRatio, durationSec, modelUsed,
      evidence: {
        version: EVIDENCE_VERSION, sourceDurationSec: probe.durationSec,
        ranges: [{ startSec, endSec }], reviewCount, coverageMode, audioFallback,
        adaptationFocus: asString(data.adaptationFocus),
        frameCount: frames.length, captionCount: cues.length, audioSent,
        ...(coverageMode !== 'frames' ? { videoReader: READER } : {}),
      },
      contactSheetUrl: mediaRoot + contactSheetFilename,
      sampledFrames: frames.map(s => ({ time: s.time, frameUrl: mediaRoot + s.filename })),
    });
    await rm(scratch, { recursive: true, force: true });
    if (sourceKind !== 'url' || input.title?.trim()) analysis.sourceTitle = sourceTitle;
    return analysis;
  }

  async uploadCastImage(analysisId: string, file: UploadedFilePayload): Promise<{ photoUrl: string }> {
    const id = safeId(analysisId);
    await this.getAnalysis(id);
    const dir = path.join(this.adaptRoot, id);
    checkSize(file.buffer.length);
    const rawPath = path.join(dir, `upload-${randomUUID().slice(0, 8)}${path.extname(file.filename || '.png') || '.png'}`);
    const outName = `cast-${randomUUID().slice(0, 10)}.png`;
    const outPath = path.join(dir, outName);
    await writeFile(rawPath, file.buffer);
    await probeRemakeInput(rawPath, 'image').catch(() => {
      throw new RemakeError(422, 'INVALID_MEDIA', '请上传有效的 PNG/JPG/WebP 角色参考图。');
    });
    await convertRemakePortrait(rawPath, outPath).catch(() => {
      throw new RemakeError(422, 'INVALID_MEDIA', '无法解析角色参考图，请换一张清晰的正面人像图。');
    });
    return {
      photoUrl: `/api/remake/adapt/${encodeURIComponent(id)}/media/${outName}`,
    };
  }

  async regenerateSuggestions(
    analysisId: string,
    input: RegenerateSuggestionsInput = {},
  ): Promise<{ suggestions: AdaptSuggestion[]; modelUsed: string }> {
    const id = safeId(analysisId);
    const analysis = await this.getAnalysis(id);
    const excluded = [
      ...(input.excludeTitles ?? []),
      ...analysis.suggestions.map((s) => `${s.genreTag}：${s.title}`),
    ]
      .filter(Boolean)
      .slice(-12);

    const systemPrompt = buildSuggestionsSystemPrompt();

    const userPrompt = JSON.stringify(
      {
        referenceAnalysis: {
          title: analysis.sourceTitle,
          logline: analysis.logline,
          adaptationFocus: analysis.evidence?.adaptationFocus,
          viralFormula: analysis.viralFormula,
          characters: analysis.characters,
          relationships: analysis.relationships,
          beats: analysis.beats.map(({ index, stage, summary, emotion, keyLine }) => ({
            index,
            stage,
            summary,
            emotion,
            ...(keyLine ? { keyLine } : {}),
          })),
        },
        avoidPreviousSuggestions: excluded,
        userPreferenceHint: input.preferenceHint?.trim() || '请给 3 套更出人意料、反差更强、完全换一种世界观的改编方向',
      },
      null,
      2,
    );

    const { data, modelUsed } = await this.generate(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      SCRIPT_MODEL_CANDIDATES,
      4096,
    );

    const rawSuggestions = Array.isArray(data.suggestions) ? data.suggestions : [];
    const batchTag = randomUUID();
    const suggestions: AdaptSuggestion[] = rawSuggestions
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
      .slice(0, 3)
      .map((s, idx) => ({
        id: `sug_${batchTag}_${idx + 1}`,
        title: asString(s.title, `全新改编方向 ${idx + 1}`),
        genreTag: asString(s.genreTag, '短剧改编'),
        hookPitch: asString(s.hookPitch, analysis.logline),
        characterShifts: asStringArray(s.characterShifts).slice(0, 4),
        keptStructure: asString(s.keptStructure),
        visualStyle: asString(s.visualStyle, '短剧实拍'),
        recommendedKind: s.recommendedKind === 'comic-drama' ? 'comic-drama' : 'short-drama',
        recommendedVideoModel:
          s.recommendedKind === 'comic-drama'
            ? 'opendesign:doubao-seedance-2-5-flash-261115'
            : 'opendesign:happywan',
      }));

    if (suggestions.length !== 3) {
      throw new RemakeError(502, 'ADAPT_SUGGESTIONS_EMPTY', '换一批建议生成失败，请重试。');
    }

    await this.exclusive(id, async () => {
      const batches = await this.batches(id);
      await writeJsonAtomic(path.join(this.adaptRoot, id, 'suggestions-batches.json'), [...batches, suggestions]);
    });
    return { suggestions, modelUsed };
  }

  async reviseShot(input: { analysisId: string; runId: string; index: number; note?: string }) {
    const { analysisId, runId, index, note } = input;
    const workflow = await this.liveWorkflow(this.runDir(analysisId, runId), input);
    if (!workflow?.canvasId) {
      throw new RemakeError(404, 'NOT_FOUND', '没有找到该版本的拍摄工作流。');
    }
    const canvas = await this.store.getCanvas(workflow.projectId, workflow.canvasId);
    return proposeShot(workflow, canvas, index, note, this.generate, SCRIPT_MODEL_CANDIDATES);
  }

  async replan(input: { analysisId: string; runId: string; videoModel: string; draft: AdaptDraft }) {
    const { draft, analysisId, runId, videoModel } = input;
    if (draft.analysisId !== analysisId || draft.runId !== runId) {
      throw new RemakeError(409, 'SHOT_CHANGED', '剧本版本已变更，请刷新后重试。');
    }
    const analysis = await this.getAnalysis(analysisId);
    const original = await optionalJson<AdaptDraft>(path.join(this.runDir(analysisId, runId), 'draft.json'));
    if (!original) throw new RemakeError(404, 'NOT_FOUND', '未找到原剧本。');
    const selectedModel = (await this.providers.listModels({ modality: 'video' })).find(m => m.id === videoModel);
    if (!selectedModel || !supportsTimedTakes(selectedModel)) {
      throw new RemakeError(422, 'SCENE_DURATION', '请选有原声且已公布可用时长的视频模型。');
    }
    const next = await replanDraft(draft, selectedModel, this.generate, SCRIPT_MODEL_CANDIDATES);
    const reviewed = this.review && await reviewScript({
      ...next, selectedModel, userPrompt: '按新模型重排，保留原稿片名、情节和逐句台词。',
      generate: this.review, models: [next.modelUsed.replace(/^opendesign:/, '')],
    });
    if (reviewed) next.initialReview = reviewed.status;
    if (reviewed?.status === 'unavailable') next.initialReviewReason = reviewed.reason;
    return this.persistDraft(analysis, newRunId(), next);
  }

  async draftScript(input: DraftAdaptScriptInput): Promise<AdaptDraft> {
    const analysis = await this.getAnalysis(input.analysisId);
    const useCustomOnly = Boolean(input.useCustomOnly);
    const chosenSuggestion = useCustomOnly
      ? undefined
      : input.suggestionId ? await this.suggestion(analysis, input.suggestionId) : analysis.suggestions[0];
    if (!useCustomOnly && input.suggestionId && !chosenSuggestion) {
      throw new RemakeError(400, 'INVALID_INPUT', '未找到指定改编建议。');
    }
    if (useCustomOnly && !input.customDirection?.trim()) {
      throw new RemakeError(400, 'INVALID_INPUT', '请先输入你的自定义改编想法。');
    }
    const shotCount = input.shotCount ?? 'auto';
    const aspectRatio = input.aspectRatio ?? analysis.aspectRatio ?? '9:16';
    const liveAction = input.targetStyle === LIVE_ACTION_STYLE;
    const videoModels = await this.providers.listModels?.({ modality: 'video' }).catch(() => []);
    const automatic = liveAction && shotCount === 'auto';
    if (input.videoModelMode === 'fixed' && !input.videoModel?.trim()) {
      throw new RemakeError(422, 'VIDEO_UNAVAILABLE', '请先指定视频模型。');
    }
    const planModel = liveAction && (input.videoModelMode === 'auto' || !input.videoModel)
      ? recommendScriptVideo(videoModels ?? [], true, input.videoModel)?.id : input.videoModel;
    const recommendedVideoModel = planModel ||
      (liveAction ? 'opendesign:happywan' : chosenSuggestion?.recommendedVideoModel) ||
      (chosenSuggestion?.recommendedKind === 'comic-drama'
        ? 'opendesign:doubao-seedance-2-5-flash-261115' : 'opendesign:happywan');
    // Re-check when compiling, since the user can switch models after reading the draft.
    const selectedModel = videoModels?.find(m => m.id === recommendedVideoModel);
    if (input.videoModelMode && (!selectedModel || selectedModel.available === false)) {
      throw new RemakeError(422, 'VIDEO_UNAVAILABLE', '视频模型当前不可用，请重新选择或使用智能推荐。');
    }
    const timingDirection = draftTimingDirection(selectedModel);
    const availableSeconds = shootingDurations(selectedModel);
    const minimum = availableSeconds.length ? Math.min(...availableSeconds) : 1;
    if (shotCount !== 'auto' && shotCount * minimum > MAX_EPISODE_SEC) {
      throw new RemakeError(422, 'EPISODE_LIMIT', '这个模型每镜至少 ' + minimum + ' 秒，请选择自动分镜或减少镜数。');
    }
    const targetCharCount = Math.max(1, Math.min(5, analysis.characters.length));

    const sceneMode = automatic && supportsTimedTakes(selectedModel);
    const systemPrompt = sceneMode ? scenePrompt(availableSeconds, aspectRatio) : buildScreenwritingSystemPrompt({
      liveAction,
      aspectRatio,
      targetCharCount,
      shotCount,
      useCustomOnly,
      durationGuidance: timingDirection,
    });

    const userPrompt = JSON.stringify(
      buildDraftUserPayload({
        analysis,
        selectedSuggestion: liveAction && chosenSuggestion
          ? { ...chosenSuggestion, genreTag: liveGenre(chosenSuggestion.genreTag), visualStyle: LIVE_ACTION_STYLE, recommendedKind: 'short-drama' }
          : chosenSuggestion,
        customDirection: input.customDirection?.trim() || '',
        useCustomOnly,
        targetStyle: input.targetStyle?.trim() || chosenSuggestion?.visualStyle || '电影级短剧质感',
        shotCount,
        aspectRatio,
      }),
      null,
      2,
    );

    const messages: OpenDesignChatMessage[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ];
    // Let the writer rework the whole scene if its projected runtime does
    // not fit. Never drop the final shots or silently speed up dialogue.
    const writers = sceneMode && analysis.modelUsed === 'opendesign:' + READER && await availableReader(this.providers)
      ? [READER, ...SCRIPT_MODEL_CANDIDATES] : SCRIPT_MODEL_CANDIDATES;
    let result = await this.generate(messages, writers, sceneMode ? 10000 : 16384);
    for (let attempt = 0; ; attempt++) {
      if (sceneMode) {
        const checked = parseScenes(result.data, availableSeconds);
        if (checked.value) {
          result.data = checked.value;
          break;
        }
        if (attempt > 0) throw new RemakeError(422, 'SCENE_PLAN_INVALID', checked.error);
        messages.push({ role: 'assistant', content: JSON.stringify(result.data) },
          { role: 'user', content: checked.error + ' 保持主线和结局，修正整场时间和结构后重新输出完整 JSON。' });
        result = await this.generate(messages, writers, 10000);
        continue;
      }
      const proposed = Array.isArray(result.data.shots) ? result.data.shots : [];
      const planned = proposed.map(s => planShotTiming({
        durationSec: Number.isFinite(s?.durationSec) ? Math.max(1, Math.round(s.durationSec)) : 5,
        dialogue: asString(s?.dialogue),
      }, selectedModel));
      const warning = episodeLimitWarning(Math.max(runtimeSec(planned), planned.reduce((sum, s) => sum + s.requested, 0)));
      if (!warning) break;
      if (attempt > 0) throw new RemakeError(422, 'EPISODE_LIMIT', warning);
      messages.push({ role: 'assistant', content: JSON.stringify(result.data) },
        { role: 'user', content: warning + ' 按每镜实际秒数 ' + planned.map(s => s.durationSec).join('、') +
          ' 重排分镜和对白，保留关键转折、反应和结局，返回完整修订 JSON。' });
      result = await this.generate(messages, SCRIPT_MODEL_CANDIDATES, 16384);
    }
    const { data, modelUsed } = result;

    const adaptedTitle = asString(data.adaptedTitle, chosenSuggestion?.title || `改编 · ${analysis.sourceTitle}`);
    const logline = asString(data.logline, chosenSuggestion?.hookPitch || analysis.logline);

    const rawChars = Array.isArray(data.characters) ? data.characters : [];
    const characters: AdaptedCharacterSpec[] = rawChars
      .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
      .slice(0, 6)
      .map((c, idx) => ({
        id: asString(c.id, `c${idx + 1}`),
        name: asString(c.name, `新角色 ${idx + 1}`),
        role: asString(c.role, idx === 0 ? '主角' : '配角'),
        ...(asString(c.sourceCharacterName)
          ? { sourceCharacterName: asString(c.sourceCharacterName) }
          : analysis.characters[idx]?.name
            ? { sourceCharacterName: analysis.characters[idx].name }
            : {}),
        description: asString(c.description, '改编核心人物'),
        visualPrompt: asString(
          c.visualPrompt,
          `Cinematic portrait of ${asString(c.name, 'character')}, consistent character design, dramatic lighting, high detail, no text`,
        ),
        voiceStyle: asString(c.voiceStyle, '清晰有情绪张力'),
      }));

    if (!characters.length) {
      characters.push({
        id: 'c1',
        name: '主角',
        role: '主角',
        ...(analysis.characters[0]?.name ? { sourceCharacterName: analysis.characters[0].name } : {}),
        description: logline,
        visualPrompt: 'Character reference portrait of the protagonist, consistent with the script. ' + logline,
        voiceStyle: '自然清晰',
      });
    }

    const rawScenes = Array.isArray(data.scenes) ? data.scenes : [];
    const scenes: AdaptedSceneSpec[] = rawScenes
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
      .slice(0, 4)
      .map((s, idx) => ({
        id: asString(s.id, `s${idx + 1}`),
        name: asString(s.name, `核心场景 ${idx + 1}`),
        description: asString(s.description, '主线冲突场景'),
        visualPrompt: asString(
          s.visualPrompt,
          'Cinematic atmospheric drama set, dramatic lighting, rich depth of field, empty environment, no people, no text',
        ),
      }));

    if (!scenes.length) {
      scenes.push({
        id: 's1',
        name: '主舞台场景',
        description: '主要场景',
        visualPrompt: 'Establishing view of the main location, no people or text. ' + logline,
      });
    }

    const charIdSet = new Set(characters.map((c) => c.id));
    const sceneIdSet = new Set(scenes.map((s) => s.id));
    const rawShots = Array.isArray(data.shots) ? data.shots : [];
    const totalShots = rawShots.length;
    const shots: AdaptedShotSpec[] = rawShots
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
      .map((s, idx) => {
        const sceneId = asString(s.sceneId);
        const cut = cutToNextSchema.safeParse(s.cutToNext);
        const rawCharIds = asStringArray(s.characterIds).filter((cid) => charIdSet.has(cid));
        const stage = normalizeStage(s.stage, idx, Math.max(1, totalShots));
        const tensionScore =
          typeof s.tensionScore === 'number' && Number.isFinite(s.tensionScore)
            ? Math.max(20, Math.min(100, Math.round(s.tensionScore)))
            : defaultTensionForStage(stage);
        return {
          index: idx + 1,
          title: asString(s.title, `第 ${idx + 1} 镜`),
          sceneId: sceneIdSet.has(sceneId) ? sceneId : scenes[0].id,
          ...(s.handoff === 'reset' || s.handoff === 'continue' || s.handoff === 'reverse'
            ? { handoff: s.handoff as AdaptedShotSpec['handoff'] } : {}),
          ...(cut.success && sceneIdSet.has(sceneId) ? { cutToNext: cut.data } : {}),
          characterIds: rawCharIds.length ? rawCharIds : [characters[0].id],
          durationSec:
            typeof s.durationSec === 'number' && Number.isFinite(s.durationSec)
              ? Math.max(1, Math.min(MAX_SHOT_SEC, Math.round(s.durationSec)))
              : 5,
          stage,
          tensionScore,
          camera: asString(s.camera, '中近景慢推'),
          visualPrompt: asString(
            s.visualPrompt,
            `Cinematic drama still, shot ${idx + 1}, expressive acting, dramatic lighting, ${aspectRatio}, no text`,
          ),
          motionPrompt: asString(
            s.motionPrompt,
            'Smooth cinematic camera movement, natural subtle acting and micro-expressions, preserve identity and lighting.',
          ),
          ...(sceneMode ? { lines: s.lines as AdaptedShotSpec['lines'] } : {}),
          dialogue: typeof s.dialogue === 'string' ? s.dialogue.trim() : '',
          ...(asString(s.speakerName) ? { speakerName: asString(s.speakerName) } : {}),
        };
      });

    if (!shots.length) {
      throw new RemakeError(502, 'ADAPT_EMPTY_SHOTS', '生成的改编分镜为空，请重试。');
    }

    const reviewed = this.review && await reviewScript({
      adaptedTitle, shots, characters, scenes, logline, userPrompt, selectedModel,
      generate: this.review, models: [modelUsed.replace(/^opendesign:/, '')],
    });

    if (liveAction && !sceneMode) {
      const photo = 'Photographic live-action film, authentic materials and practical lighting, no illustration or CGI. ';
      for (const item of [...characters, ...scenes, ...shots]) {
        item.visualPrompt = photo + item.visualPrompt;
      }
      for (const shot of shots) {
        shot.motionPrompt = 'Live action at real-time speed. ' + shot.motionPrompt +
          ' Keep movement physically grounded and continuous. Follow the action, no still-image zoom or posing.';
      }
    }

    const draft: AdaptDraft = {
      analysisId: analysis.id,
      suggestionId: chosenSuggestion?.id,
      suggestionSnapshot: chosenSuggestion,
      genreTag: liveAction && chosenSuggestion ? liveGenre(chosenSuggestion.genreTag) : chosenSuggestion?.genreTag || '原创改编',
      visualStyle: input.targetStyle?.trim() || chosenSuggestion?.visualStyle || '电影级短剧质感',
      recommendedKind: !liveAction && chosenSuggestion?.recommendedKind === 'comic-drama' ? 'comic-drama' : 'short-drama',
      recommendedVideoModel,
      ...(input.videoModelMode && { videoModelMode: input.videoModelMode }),
      aspectRatio,
      adaptedTitle: reviewed?.status === 'revised' ? reviewed.adaptedTitle ?? adaptedTitle : adaptedTitle,
      logline,
      modelUsed,
      ...(reviewed && { initialReview: reviewed.status }),
      ...(reviewed?.status === 'unavailable' && { initialReviewReason: reviewed.reason }),
      characters,
      scenes,
      shots,
    };
    return this.persistDraft(analysis, newRunId(), draft);
  }

  private async resolveCharacterPortraitBuffer(
    analysisId: string,
    char: AdaptedCharacterSpec,
  ): Promise<{ buffer: Buffer; filename: string; source: 'generated' | 'uploaded' } | null> {
    if (char.libraryItemId) {
      try {
        const libItems = await this.remake.listLibrary('character');
        const found = libItems.find((item) => item.id === char.libraryItemId);
        if (found?.assetId && found.projectId) {
          const assets = await this.store.listAssets(found.projectId, { kind: 'image' });
          const asset = assets.find((a) => `${a.projectId}:${a.id}` === found.id || a.id === found.assetId);
          if (asset) {
            const abs = await this.store.resolveAssetAbsolutePath(asset.projectId, asset.relativePath);
            return { buffer: await readFile(abs), filename: `${char.id}.png`, source: 'generated' };
          }
        }
        const imgPath = await this.remake.libraryImage(char.libraryItemId);
        return { buffer: await readFile(imgPath), filename: `${char.id}.png`, source: 'generated' };
      } catch {
        // Fall through to photoUrl resolution if library lookup fails.
      }
    }
    if (char.photoUrl) {
      const m = /^\/api\/remake\/adapt\/([^/]+)\/media\/([^/?#]+)$/.exec(char.photoUrl);
      if (m && decodeURIComponent(m[1]) === analysisId) {
        try {
          const { absPath } = await this.resolveMediaFile(analysisId, decodeURIComponent(m[2]));
          return { buffer: await readFile(absPath), filename: `${char.id}.png`, source: 'uploaded' };
        } catch {
          return null;
        }
      }
    }
    return null;
  }

  async buildWorkflow(
    input: BuildAdaptWorkflowInput,
    tracking?: { caller?: TrackingCaller; ctx?: RequestTrackingContext },
  ): Promise<AdaptWorkflowResult> {
    const analysis = await this.getAnalysis(input.analysisId);
    const requested = input.runId ?? input.draft?.runId;
    const generated = !requested && !input.draft ? await this.draftScript(input) : undefined;
    return this.exclusive(analysis.id, async () => {
      let runId = requested ?? generated?.runId ?? newRunId();
      const dir = this.runDir(analysis.id, runId);
      const draft = input.draft ?? generated ?? await optionalJson<AdaptDraft>(path.join(dir, 'draft.json'));
      if (!draft) throw new RemakeError(404, 'NOT_FOUND', 'Adaptation run not found.');
      if (await this.liveWorkflow(dir)) runId = newRunId();
      const planned = generated?.videoModelMode === 'auto' ? { ...input, videoModel: generated.recommendedVideoModel } : input;
      return this.store.withProjectCreation(() => this.createWorkflow(planned, analysis, runId, draft, tracking));
    });
  }

  private async createWorkflow(
    input: BuildAdaptWorkflowInput,
    analysis: AdaptAnalysis,
    runId: string,
    draft: AdaptDraft,
    tracking?: { caller?: TrackingCaller; ctx?: RequestTrackingContext },
  ): Promise<AdaptWorkflowResult> {
    const chosenSuggestion = draft.suggestionSnapshot ??
      await this.suggestion(analysis, draft.suggestionId ?? input.suggestionId);
    const aspectRatio: AspectRatio = input.aspectRatio ?? draft.aspectRatio ?? analysis.aspectRatio ?? '9:16';
    const caps = await this.remake.capabilities();
    const imageModel = input.imageModel || caps.imageModel || 'opendesign:nano-banana-3';
    if ((input.videoModelMode ?? draft.videoModelMode) === 'fixed' &&
        !input.videoModel?.trim() && !draft.recommendedVideoModel?.trim()) {
      throw new RemakeError(422, 'VIDEO_UNAVAILABLE', '请先指定视频模型。');
    }
    const fallbackVideo = draft.recommendedKind === 'comic-drama' ? 'opendesign:doubao-seedance-2-5-flash-261115'
      : caps.videoModel || 'opendesign:happywan';
    const videoModel = input.videoModel || draft.recommendedVideoModel || fallbackVideo;
    const audioModel = input.audioModel || caps.audioModel || 'opendesign:byteplus-tts-2';
    const video = (await this.providers.listModels?.({ modality: 'video' }))?.find(m => m.id === videoModel);
    const videoModelMode = input.videoModelMode ?? draft.videoModelMode;
    if (videoModelMode && (!video || video.available === false)) {
      throw new RemakeError(422, 'VIDEO_UNAVAILABLE', '视频模型当前不可用，请在「模型与声音设置」更换模型。');
    }
    const native = video?.supportsAudioOutput === true && video.available !== false;
    if (input.audioSyncMode === 'native' && !native) {
      throw new RemakeError(400, 'AUDIO_UNSUPPORTED', '当前视频模型未声明支持原声，请选择独立配音或更换视频模型。');
    }
    const audioSyncMode = input.audioSyncMode ?? (native ? 'native' : 'tts');

    const adaptedTitle = draft.adaptedTitle || chosenSuggestion?.title || `改编 · ${analysis.sourceTitle}`;
    const logline = draft.logline || chosenSuggestion?.hookPitch || analysis.logline;
    const modelUsed = draft.modelUsed;
    const characters = draft.characters;
    const scenes = draft.scenes;
    const staged = draft.shots.some(shot => shot.lines !== undefined);
    const directVideo = input.directVideo ?? (preferDirectScene(draft.shots, video, !!imageModel) && !characters.some(c => c.photoUrl || c.libraryItemId));
    if ((videoModelMode === 'auto' || (!videoModelMode && !input.videoModel)) &&
        editedPortraitRisk(video ?? videoModel, hasLiveCast(draft), directVideo)) {
      throw new RemakeError(422, 'PORTRAIT_INPUT_REVIEW', 'Edited portraits may require review. Choose another video model or explicitly select this model.');
    }
    if (directVideo && (!video?.supportedModes?.includes('text-to-video') || video.available === false ||
        characters.some(c => c.photoUrl || c.libraryItemId))) {
      throw new RemakeError(422, 'VIDEO_MODE', '请为定妆人物使用首帧，或选择支持文生视频的模型。');
    }
    if (staged && (audioSyncMode !== 'native' || !supportsTimedTakes(video) ||
      draft.shots.some(s => !shootingDurations(video).includes(s.durationSec)))) {
      throw new RemakeError(422, 'SCENE_DURATION', '当前模型无法按原时长和原声拍完全段。请选支持该时长的有声模型。');
    }
    const shots = directShots(draft.shots).map(shot => {
      if (shot.lines) {
        try {
          shot.lines = editedLines(shot.dialogue, shot.lines, shot.durationSec);
          const issue = lineProblem(shot.lines, shot.durationSec);
          if (issue) throw new Error(issue);
        } catch (err) {
          throw new RemakeError(422, 'SCENE_LINES', '第 ' + shot.index + ' 段：' + (err instanceof Error ? err.message : '台词时间有误。'));
        }
      }
      const { durationSec, requested } = planShotTiming(shot, video);
      return durationSec === requested ? shot : { ...shot, requestedDurationSec: requested, durationSec };
    });

    const limit = episodeLimitWarning(runtimeSec(shots));
    if (limit) throw new RemakeError(422, 'EPISODE_LIMIT', limit);
    const speakerNames = shots.map(shot => shot.speakerName?.trim() ||
      characters.find(c => c.id === shot.characterIds[0])?.name.trim() || '旁白');
    const voices = castVoices(audioModel, [
      ...characters,
      ...speakerNames.map(name => ({ name })),
    ]);

    const projectKind = draft.recommendedKind === 'comic-drama' ? 'comic-drama' : 'short-drama';
    const saved = await this.persistDraft(analysis, runId, {
      ...draft, adaptedTitle, aspectRatio,
      ...(videoModelMode && { videoModelMode, recommendedVideoModel: videoModel }),
      suggestionId: draft.suggestionId ?? chosenSuggestion?.id,
    });
    const { project, canvas } = await this.store.createProject({
      adaptationMeta: { sourceAnalysisId: analysis.id, runId, sourceTitle: analysis.sourceTitle },
      name: adaptedTitle,
      description: logline,
      kind: projectKind,
      aspectRatio,
      tags: ['adaptation', '爆款改编', draft.genreTag || chosenSuggestion?.genreTag || '短剧改编'],
      initialCanvasName: '改编工作流画布',
    });
    this.tracker?.trackWorkCreated({
      workId: project.id,
      source: 'adapt',
      kind: project.kind,
      aspectRatio: project.aspectRatio,
      caller: tracking?.caller ?? 'ui',
      ctx: tracking?.ctx,
    });

    const nodes: CanvasNode[] = [];
    const edges: CanvasEdge[] = [];
    const link = (source: string, target: string, label?: string) => {
      edges.push({
        id: `edge-${source}-${target}`,
        source,
        target,
        ...(label ? { label } : {}),
      });
    };

    const briefNodeId = 'adapt-brief';
    const scriptNodeId = 'adapt-script';
    const editorNodeId = 'adapt-editor';

    const relationshipLines = analysis.relationships
      .map((r) => {
        const fromName = analysis.characters.find((c) => c.id === r.from)?.name || r.from;
        const toName = analysis.characters.find((c) => c.id === r.to)?.name || r.to;
        return `- ${fromName} ⇄ ${toName}【${r.label}】：${r.tension}`;
      })
      .join('\n');

    const briefMarkdown = [
      `# 改编策划：${adaptedTitle}`,
      `> ${logline}`,
      '',
      `## 原片拆解（${analysis.sourceTitle}）`,
      `- **开场钩子**：${analysis.viralFormula.openingHook}`,
      `- **核心冲突**：${analysis.viralFormula.coreConflict}`,
      `- **反转高潮**：${analysis.viralFormula.turningPoint}`,
      `- **节奏要点**：${analysis.viralFormula.pacingNote}`,
      '',
      '## 原片人物关系',
      relationshipLines || '- 主线双强对峙',
      '',
      `## 本次改编方向（${draft.genreTag || chosenSuggestion?.genreTag || '自定义改编'}）`,
      `- **卖点**：${chosenSuggestion?.hookPitch || input.customDirection || logline}`,
      `- **画风**：${draft.visualStyle || input.targetStyle || '电影级短剧'}`,
      ...(input.customDirection?.trim() ? [`- **用户补充要求**：${input.customDirection.trim()}`] : []),
    ].join('\n');

    nodes.push({
      id: briefNodeId,
      type: 'text',
      position: { x: 60, y: 80 },
      data: {
        label: '原片拆解与改编策划',
        nodeType: 'text',
        status: 'completed',
        prompt: briefMarkdown,
        outputText: briefMarkdown,
        model: modelUsed,
      },
    });

    const charNodeMap = new Map<string, string>();
    const charAssetRefMap = new Map<string, AssetRef>();
    const sceneNodeMap = new Map<string, string>();
    const entities: StoryEntity[] = [];
    let lockedCastCount = 0;

    for (let idx = 0; idx < characters.length; idx++) {
      const c = characters[idx];
      const nodeId = `adapt-char-${idx + 1}`;
      charNodeMap.set(c.id, nodeId);

      let lockedRef: AssetRef | undefined;
      const resolvedPortrait = await this.resolveCharacterPortraitBuffer(analysis.id, c);
      if (resolvedPortrait) {
        const imported = await this.store.saveAssetBuffer(project.id, {
          filename: resolvedPortrait.filename,
          buffer: resolvedPortrait.buffer,
          kind: 'image',
          category: 'character',
          role: 'character',
          canvasId: canvas.id,
          prompt: c.visualPrompt,
          source: resolvedPortrait.source,
        });
        lockedRef = toAssetRef(imported);
        charAssetRefMap.set(c.id, lockedRef);
        lockedCastCount++;
      }

      nodes.push({
        id: nodeId,
        type: 'image',
        position: { x: 460, y: 60 + idx * 310 },
        data: {
          label: `角色定妆 · ${c.name}`,
          nodeType: 'image',
          status: lockedRef ? 'completed' : 'idle',
          model: imageModel,
          aspectRatio: '3:4',
          prompt: c.visualPrompt,
          ...(lockedRef ? { outputAssets: [lockedRef] } : {}),
        },
      });
      link(scriptNodeId, nodeId, '角色设定');
      entities.push({
        id: c.id,
        name: c.name,
        kind: 'character',
        voiceId: voices.get(c.name.trim()),
        description: `${c.role} · ${c.description}`,
        visualPrompt: c.visualPrompt,
        refNodeId: nodeId,
        ...(lockedRef ? { refAssetPath: lockedRef.relativePath } : {}),
      });
    }

    const sceneStartY = 60 + characters.length * 310 + 60;
    scenes.forEach((s, idx) => {
      const nodeId = `adapt-scene-${idx + 1}`;
      sceneNodeMap.set(s.id, nodeId);
      nodes.push({
        id: nodeId,
        type: 'image',
        position: { x: 460, y: sceneStartY + idx * 290 },
        data: {
          label: `场景设定 · ${s.name}`,
          nodeType: 'image',
          status: 'idle',
          model: imageModel,
          aspectRatio,
          prompt: s.visualPrompt,
        },
      });
      link(scriptNodeId, nodeId, '场景设定');
      entities.push({
        id: s.id,
        name: s.name,
        kind: 'scene',
        description: s.description,
        visualPrompt: s.visualPrompt,
        refNodeId: nodeId,
      });
    });

    const scriptShots: ScriptShot[] = [];
    shots.forEach((shot, idx) => {
      const sTag = `S${String(idx + 1).padStart(2, '0')}`;
      const y = 60 + idx * 340;
      const imgId = `adapt-shot-${idx + 1}-img`;
      const vidId = `adapt-shot-${idx + 1}-vid`;
      const sceneName = scenes.find((s) => s.id === shot.sceneId)?.name || scenes[0]?.name || '主场景';
      const charNames = shot.characterIds
        .map((cid) => characters.find((c) => c.id === cid)?.name)
        .filter((n): n is string => Boolean(n));
      const shotInputAssets = shot.characterIds
        .map((cid) => charAssetRefMap.get(cid))
        .filter((ref): ref is AssetRef => Boolean(ref));

      // A scene opening only describes blocking. Bind names to the same cast
      // descriptions used by video, without rewriting the editable script.
      const castNotes = shot.lines ? shot.characterIds.flatMap(id => {
        const actor = characters.find(c => c.id === id);
        if (!actor || charAssetRefMap.has(id) || !actor.visualPrompt?.trim()) return [];
        return [actor.name + '：' + actor.visualPrompt.trim().slice(0, 160)];
      }) : [];
      const opening = castNotes.length ? [
        '按定妆参考区分人物，除剧本明确的换装外，保留各自的发型和服装。只画开场可见的人物。',
        ...castNotes, '开场：' + shot.visualPrompt,
      ].join('\n') : shot.visualPrompt;

      scriptShots.push({
        id: `shot-${idx + 1}`,
        index: idx + 1,
        title: shot.title,
        scene: sceneName,
        sceneId: shot.sceneId,
        ...(shot.handoff && { handoff: shot.handoff }),
        camera: shot.camera,
        characters: charNames,
        visualPrompt: shot.visualPrompt,
        motionPrompt: shot.motionPrompt,
        dialogue: shot.dialogue,
        ...(shot.lines && { lines: shot.lines }),
        durationSec: shot.durationSec,
        imageNodeId: imgId,
        videoNodeId: vidId,
      });

      nodes.push({
        id: imgId,
        type: 'image',
        position: { x: 880, y },
        data: {
          label: `${sTag} 首帧 · ${shot.title}`,
          nodeType: 'image',
          status: 'idle',
          model: imageModel,
          aspectRatio,
          prompt: opening,
          ...(shotInputAssets.length ? { inputAssets: shotInputAssets } : {}),
        },
      });

      const sceneRefNode = sceneNodeMap.get(shot.sceneId);
      if (sceneRefNode) link(sceneRefNode, imgId);
      for (const cid of shot.characterIds) {
        const charRefNode = charNodeMap.get(cid);
        if (charRefNode) link(charRefNode, imgId);
      }

      nodes.push({
        id: vidId,
        type: 'video',
        position: { x: 1290, y },
        data: {
          label: `${sTag} 视频 · ${shot.title}`,
          nodeType: 'video',
          status: 'idle',
          model: videoModel,
          aspectRatio,
          durationSec: shot.durationSec,
          prompt: shot.motionPrompt,
        },
      });
      link(imgId, vidId);
      link(vidId, editorNodeId);
    });

    nodes.splice(1, 0, {
      id: scriptNodeId,
      type: 'script',
      position: { x: 60, y: 420 },
      data: {
        label: `改编分镜剧本（${shots.length} 镜）`,
        nodeType: 'script',
        status: 'completed',
        model: modelUsed,
        prompt: logline,
        outputText: shots
          .map((s) => `${s.index}. [${s.camera}] ${s.title}${s.dialogue ? `｜“${s.dialogue}”` : ''}`)
          .join('\n'),
        scriptShots,
      },
    });
    link(briefNodeId, scriptNodeId, '改编剧本');

    nodes.push({
      id: editorNodeId,
      type: 'editor',
      position: { x: 1720, y: Math.max(120, Math.floor((shots.length * 340) / 2) - 120) },
      data: {
        label: `改编成片 · ${adaptedTitle}`,
        nodeType: 'editor',
        status: 'idle',
        fps: 24,
        aspectRatio,
      },
    });

    configureProduction({ nodes, edges }, { characters, shots, scenes }, {
      imageModel, videoModel, ...(videoModelMode && { videoModelMode }), audioModel, audioSyncMode, burnSubtitles: input.burnSubtitles ?? true,
      autoFilmReview: input.autoFilmReview ?? true,
      autoRetake: input.autoFilmReview !== false && input.autoRetake === true,
      ...(directVideo && { directVideo }),
    }, video);
    await this.store.updateProject(project.id, { entities });
    const { canvas: updatedCanvas } = await this.store.mutateCanvas(project.id, canvas.id, () => ({
      meta: null,
      patch: { nodes, edges },
    }));

    const agentBrief = [
      `请沿用当前项目的改编与导演规范。通过 MCP 接手时可读取 opentv://skills/drama-adaptation。`,
      `我已基于参考作品《${analysis.sourceTitle}》完成人物关系与节奏拆解，并按「${adaptedTitle}」在当前画布生成了 ${shots.length} 镜改编工作流（其中 ${lockedCastCount}/${characters.length} 个角色已完成定妆锁定并连线至对应分镜）。`,
      `核心卖点：${logline}`,
      `请先查看现有分镜和素材，检查剧情因果、动作接续与台词时长。沿用已选模型和声音设置，保留已完成的镜头，只补齐缺少的素材，再合成成片。使用视频原声时不要叠加同一句配音。`,
    ].join('\n');

    const workflowResult: AdaptWorkflowResult = {
      autoFilmReview: input.autoFilmReview ?? true,
      autoRetake: input.autoFilmReview !== false && input.autoRetake === true,
      ...(directVideo && { directVideo }),
      runId,
      imageModel, videoModel, ...(videoModelMode && { videoModelMode }), audioModel, audioSyncMode, burnSubtitles: input.burnSubtitles ?? true,
      projectId: project.id,
      canvasId: canvas.id,
      workspacePath: `/projects/${encodeURIComponent(project.id)}/canvas/${encodeURIComponent(canvas.id)}`,
      storyboardPath: `/projects/${encodeURIComponent(project.id)}/storyboard/${encodeURIComponent(canvas.id)}`,
      adaptedTitle,
      logline,
      modelUsed,
      nodeCount: nodes.length,
      edgeCount: edges.length,
      lockedCastCount,
      characters,
      scenes,
      shots,
      agentBrief,
    };
    // Keep only project-relative cast assets. Temp media URLs, library ids and signed source links are not portable.
    const cast = characters.map(({ photoUrl, libraryItemId, ...character }) => ({
      ...character, photoUrl: charAssetRefMap.get(character.id)?.relativePath,
    }));
    const snapshot = {
      ...project.adaptationMeta,
      analysis: {
        id: analysis.id, sourceTitle: analysis.sourceTitle, sourceKind: analysis.sourceKind,
        aspectRatio: analysis.aspectRatio, durationSec: analysis.durationSec, createdAt: analysis.createdAt,
        modelUsed: analysis.modelUsed, logline: analysis.logline, viralFormula: analysis.viralFormula,
        characters: analysis.characters, relationships: analysis.relationships,
        beats: analysis.beats?.map(({ frameUrl, ...beat }) => beat),
      },
      draft: { ...saved, characters: cast },
      production: { imageModel, videoModel, audioModel, audioSyncMode, burnSubtitles: workflowResult.burnSubtitles, shots },
    };
    try {
      await writeJsonAtomic(path.join(project.rootDir, 'sessions', 'adapt', 'snapshot.json'), snapshot);
      await writeJsonAtomic(path.join(this.runDir(analysis.id, runId), 'workflow.json'), workflowResult);
    } catch (error) {
      // The new project has not been published. Keep the draft retryable without an orphaned binding.
      await this.store.deleteProject(project.id);
      throw error;
    }
    emitEvent({
      type: 'canvas:updated',
      projectId: project.id,
      canvasId: canvas.id,
      payload: { canvas: updatedCanvas },
    });

    return workflowResult;
  }
}
