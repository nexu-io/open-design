/**
 * Pluggable TV Studio turn guard policy for the shared Pilot event translator.
 *
 * Keeps TV-specific write detection, mid-turn `'auto'` paid-media escalation guards,
 * post-402 circuit breaking, and localized user-facing guard notices isolated from
 * the studio-agnostic Pilot event stream translator (`gateway/cloud/pilot/events.ts`).
 */

import { publicFailureCode } from '../../../packages/opentv-contracts/text-sanitize.ts';
import { isSfxModelText } from '../../../shared/audio-kind.ts';
import { defaultCapabilities } from '../../../shared/capability-registry.ts';

export const SHELL_PROGRESS_TOOLS: ReadonlySet<string> = new Set([
  'bash',
  'shell',
  'exec',
  'run_command',
  'commandexecution',
  'command_execution',
]);

const FILE_WRITE_TOOLS: ReadonlySet<string> = new Set([
  'write',
  'edit',
  'write_file',
  'edit_file',
  'create_file',
  'patch_file',
  'apply_patch',
  'opendesign_file_write',
]);

const SYNTHESIS_SCRIPT_EXT_RE = /\.(?:py|js|mjs|cjs|ts|tsx|sh|bash|zsh|html?|svg)$/i;
const VIDEO_SYNTHESIS_CONTENT_RE = /\b(?:ffmpeg|ffprobe|moviepy|opencv|cv2|imageio|mediarecorder|puppeteer|playwright|drawtext|libavcodec|libx264|x264)\b/i;
const INSUFFICIENT_BALANCE_CODE_RE = /^(?:insufficient_(?:balance|credits|funds)|payment_required)$/i;
const INSUFFICIENT_BALANCE_TEXT_RE = /\binsufficient[_ ]balance\b|\binsufficient[_ ]credits\b|\binsufficient[_ ]funds\b|\bpayment[_ ]required\b|\bhttp\s*402\b|\bstatus(?:\s*code)?\s*[:=]?\s*402\b|余额不足/i;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function isFailedMediaState(rawState: unknown): boolean {
  const state = typeof rawState === 'string' ? rawState.trim().toLowerCase() : '';
  return state === 'failed' || state === 'error' || state === 'timed_out';
}

function hasKnownNonFailedState(rawState: unknown): boolean {
  const state = typeof rawState === 'string' ? rawState.trim().toLowerCase() : '';
  return (
    state === 'queued'
    || state === 'pending'
    || state === 'running'
    || state === 'processing'
    || state === 'in_progress'
    || state === 'saving'
    || state === 'downloading'
    || state === 'completed'
    || state === 'succeeded'
    || state === 'done'
    || state === 'cancelled'
    || state === 'canceled'
  );
}

export function normalizePilotToolName(name: string): string {
  return name.trim().toLowerCase().replace(/^mcp__(?:(?!__).)+__/, '');
}

// Canvas outputs are diagnostic input to Pilot. Only the code belongs in a
// conversation card, including previews persisted before this projection.
export function tvDisplayOutput(tool: string, text: string, tvInput = false): string {
  if (!text.includes('errorMessage') && !text.includes('errorCode')) return text;
  const name = normalizePilotToolName(tool);
  if (!name.startsWith('tv_') && (!name.startsWith('opendesign_') ||
      (!tvInput && !/"studio"\s*:\s*"tv"/.test(text)))) return text;
  try {
    const output = JSON.parse(text, (key, value) => {
      if (key === 'errorMessage') return undefined;
      return key === 'errorCode' && value != null ? publicFailureCode(value) : value;
    });
    return JSON.stringify(output);
  } catch {
    // Truncated JSON can end midway through a provider message.
    return '';
  }
}

export function isTvScopedToolCall(
  toolName: string,
  args?: Record<string, unknown>,
  output?: unknown,
): boolean {
  const clean = normalizePilotToolName(toolName);
  if (
    clean !== 'opendesign_project_write'
    && clean !== 'opendesign_studio_action'
    && clean !== 'opendesign_job_read'
  ) {
    return false;
  }
  const outRec = asRecord(output);
  const studio = nonEmptyString(args?.studio) ?? nonEmptyString(outRec?.studio);
  return studio === 'tv';
}

/** True when a settled tool call mutated a TV Studio project or canvas (`studio="tv"`). */
export function isTvWriteToolCall(
  toolName: string,
  args?: Record<string, unknown>,
  output?: unknown,
): boolean {
  const clean = normalizePilotToolName(toolName);
  const outRec = asRecord(output);
  const studio = nonEmptyString(args?.studio) ?? nonEmptyString(outRec?.studio);
  if (studio !== 'tv') return false;
  if (clean === 'opendesign_project_write') return true;
  if (clean !== 'opendesign_studio_action') return false;
  const action = (nonEmptyString(args?.action) ?? nonEmptyString(outRec?.action) ?? '').toLowerCase();
  const params = asRecord(args?.params);
  const sub = (nonEmptyString(params?.subAction) ?? nonEmptyString(outRec?.subAction) ?? '').toLowerCase();
  if (action === 'canvas_author' || action === 'bind_node_asset') return true;
  if (action === 'stage_produce') {
    const isDryRun = params?.dryRun === true || outRec?.dryRun === true || sub === 'quote' || sub === 'preview_quote' || sub === 'status';
    return !isDryRun;
  }
  if (action === 'adapt_drama' && sub === 'status') return false;
  if (action === 'interactive_story' || action === 'adapt_drama') {
    return sub !== 'get' && sub !== 'list';
  }
  if (action === 'sculta_3d') {
    return sub !== 'health';
  }
  return false;
}

function hasInsufficientBalanceSignal(value: unknown, depth = 0): boolean {
  if (depth > 4 || value === null || value === undefined) return false;
  if (typeof value === 'string') {
    return INSUFFICIENT_BALANCE_CODE_RE.test(value.trim()) || INSUFFICIENT_BALANCE_TEXT_RE.test(value);
  }
  if (Array.isArray(value)) {
    return value.some(item => hasInsufficientBalanceSignal(item, depth + 1));
  }
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if (rec.state !== undefined && hasKnownNonFailedState(rec.state)) {
      return false;
    }
    if (rec.status === 402 || rec.statusCode === 402 || rec.httpStatus === 402) return true;
    for (const key of ['code', 'errorCode', 'legacyCode', 'category', 'errorCategory', 'error', 'message', 'detail', 'details', 'reason']) {
      if (hasInsufficientBalanceSignal(rec[key], depth + 1)) return true;
    }
    if (Array.isArray(rec.jobs) && rec.jobs.some(item => hasFailedJobWith402Signal(item, depth + 1))) return true;
    if (rec.job && hasFailedJobWith402Signal(rec.job, depth + 1)) return true;
  }
  return false;
}

function hasFailedJobWith402Signal(rawJob: unknown, depth = 0): boolean {
  const rec = asRecord(rawJob);
  if (!rec || !isFailedMediaState(rec.state)) return false;
  return hasInsufficientBalanceSignal(rec, depth + 1);
}

/**
 * True when `opendesign_capability_run`, `generate_media`, `opendesign_job_read(action="status")`,
 * or TV `stage_produce` failed with `insufficient_balance` / HTTP 402.
 */
export function isInsufficientBalanceToolFailure(
  toolName: string,
  ok: boolean,
  args?: Record<string, unknown>,
  output?: unknown,
  rawText?: string,
): boolean {
  const clean = normalizePilotToolName(toolName);
  const outRec = asRecord(output);
  const isJobRead = clean === 'opendesign_job_read';
  const isWatchedTool =
    clean === 'opendesign_capability_run'
    || clean === 'generate_media'
    || isJobRead
    || (clean === 'opendesign_studio_action'
      && ((nonEmptyString(args?.action) ?? nonEmptyString(outRec?.action) ?? '').toLowerCase() === 'stage_produce'));
  if (!isWatchedTool) return false;
  if (isJobRead) {
    const readAction = (nonEmptyString(args?.action) ?? '').toLowerCase();
    // Listing historical workspace jobs must never re-trip the 402 breaker after the user recharges.
    if (readAction === 'list' || (!readAction && Array.isArray(outRec?.jobs))) {
      return false;
    }
    const callFailed = !ok || outRec?.ok === false;
    const jobFailedWith402 =
      (outRec?.job ? hasFailedJobWith402Signal(outRec.job) : false)
      || (outRec?.state !== undefined ? hasFailedJobWith402Signal(outRec) : false);
    if (!callFailed && !jobFailedWith402) return false;
    return jobFailedWith402
      || hasInsufficientBalanceSignal(output)
      || (callFailed && typeof rawText === 'string' && INSUFFICIENT_BALANCE_TEXT_RE.test(rawText));
  }
  const hasFailedJob =
    (Array.isArray(outRec?.jobs) && outRec.jobs.some(j => isFailedMediaState(asRecord(j)?.state)))
    || (outRec?.job !== undefined && isFailedMediaState(asRecord(outRec.job)?.state))
    || (outRec?.state !== undefined && isFailedMediaState(outRec.state));
  const failed = !ok || outRec?.ok === false || hasFailedJob;
  if (!failed) return false;
  return hasInsufficientBalanceSignal(output) || (typeof rawText === 'string' && INSUFFICIENT_BALANCE_TEXT_RE.test(rawText));
}

/**
 * Post-402 circuit-breaker classifier for TV Studio conversations:
 * - Whitelists billing/top-up presentation (`opendesign_present`), read-only inspection, and dryRun quote actions.
 * - Flags follow-up paid media calls, `bash`/shell executions, and programmatic video-synthesis script writes
 *   so the gateway cancels the runaway turn immediately.
 */
export function isForbiddenPost402TvToolCall(
  toolName: string,
  args?: Record<string, unknown>,
): { forbidden: boolean; reason?: string } {
  const clean = normalizePilotToolName(toolName);
  if (clean === 'opendesign_present') {
    return { forbidden: false };
  }
  if (clean === 'opendesign_capability_run') {
    if (args?.dryRun === true) return { forbidden: false };
    return { forbidden: true, reason: 'paid_media_retry_after_402' };
  }
  if (clean === 'generate_media') {
    return { forbidden: true, reason: 'paid_media_retry_after_402' };
  }
  if (clean === 'opendesign_studio_action') {
    const action = (nonEmptyString(args?.action) ?? '').toLowerCase();
    if (action === 'stage_produce') {
      const params = asRecord(args?.params);
      const sub = (nonEmptyString(params?.subAction) ?? '').toLowerCase();
      const stage = (nonEmptyString(params?.stage) ?? '').toLowerCase();
      const isReadOnly = params?.dryRun === true || sub === 'quote' || sub === 'preview_quote' || sub === 'status';
      const isZeroCreditStitch =
        !nonEmptyString(params?.quoteId)
        && sub !== 'retake'
        && stage !== 'retake'
        && (
          sub === 'stitch'
          || stage === 'stitch'
          || stage === 'edit'
          || stage === 'final'
          || stage === 'assembly'
          || params?.stitchOnly === true
        );
      if (!isReadOnly && !isZeroCreditStitch) return { forbidden: true, reason: 'paid_stage_produce_after_402' };
    }
    return { forbidden: false };
  }
  if (SHELL_PROGRESS_TOOLS.has(clean)) {
    return { forbidden: true, reason: 'shell_execution_after_402' };
  }
  if (FILE_WRITE_TOOLS.has(clean)) {
    const paths: string[] = [];
    const contents: string[] = [];
    for (const key of ['path', 'file_path', 'filePath', 'target_file', 'filename']) {
      const val = nonEmptyString(args?.[key]);
      if (val) paths.push(val);
    }
    for (const key of ['content', 'newText', 'new_string', 'text', 'patch', 'input']) {
      const val = nonEmptyString(args?.[key]);
      if (val) contents.push(val);
    }
    if (Array.isArray(args?.files)) {
      for (const entry of args.files) {
        const rec = asRecord(entry);
        const p = nonEmptyString(rec?.path);
        const c = nonEmptyString(rec?.content);
        if (p) paths.push(p);
        if (c) contents.push(c);
      }
    }
    if (
      paths.some(p => SYNTHESIS_SCRIPT_EXT_RE.test(p))
      || contents.some(c => VIDEO_SYNTHESIS_CONTENT_RE.test(c))
    ) {
      return { forbidden: true, reason: 'script_synthesis_write_after_402' };
    }
  }
  return { forbidden: false };
}

export function isTvCanvasContextToolCall(
  toolName: string,
  args?: Record<string, unknown>,
  output?: unknown,
): boolean {
  const clean = normalizePilotToolName(toolName);
  if (
    clean !== 'opendesign_project_read'
    && clean !== 'opendesign_project_write'
    && clean !== 'opendesign_studio_action'
  ) {
    return false;
  }
  const outRec = asRecord(output);
  const studio = nonEmptyString(args?.studio) ?? nonEmptyString(outRec?.studio);
  if (studio !== 'tv') return false;
  if (clean === 'opendesign_project_read') {
    const readAction = (nonEmptyString(args?.action) ?? '').toLowerCase();
    // Listing projects alone does not attach to a canvas; reading/creating/mutating a canvas does.
    return readAction !== 'list';
  }
  return true;
}

export function isTvStageProduceCall(
  toolName: string,
  args?: Record<string, unknown>,
  output?: unknown,
): boolean {
  if (normalizePilotToolName(toolName) !== 'opendesign_studio_action') return false;
  const outRec = asRecord(output);
  const studio = nonEmptyString(args?.studio) ?? nonEmptyString(outRec?.studio);
  if (studio && studio !== 'tv') return false;
  const action = (nonEmptyString(args?.action) ?? nonEmptyString(outRec?.action) ?? '').toLowerCase();
  return action === 'stage_produce';
}

/** Canonical capabilityId -> modality index from shared/capability-registry.ts (SSOT). */
const CAPABILITY_MODALITY_BY_ID: ReadonlyMap<string, string> = new Map(
  defaultCapabilities.map(cap => [cap.id.trim().toLowerCase(), cap.modality.trim().toLowerCase()]),
);

const STANDALONE_AUDIO_HINT_RE = /^(?:audio|music|sound[-_ ]?effects?|sfx|speech|tts|voice|voiceover|asr|transcribe|audio_(?:music|sound_effects|speech))$/i;
const STANDALONE_AUDIO_MODE_RE = /^(?:text[-_ ]?to[-_ ]?(?:audio|speech|music|sfx|sound[-_ ]?effects?)|audio|speech|tts|music|sfx|asr|transcribe)$/i;
const STANDALONE_AUDIO_CAPABILITY_RE = /^(?:sound[-_ ]?effects?|sfx|music|speech|tts|voice[-_ ]?(?:clone|changer|over)?|dubbing|stems|asr(?:[-_ ].*)?|transcribe(?:[-_ ].*)?|audio[-_ ].+|text[-_ ]?to[-_ ]?(?:audio|speech|music|sfx|sound[-_ ]?effects?))$/i;
const STANDALONE_VISUAL_HINT_RE = /^(?:image|video|3d|3d[-_ ].*|world|mesh|character|text[-_ ]?to[-_ ]?(?:image|video)|image[-_ ]?(?:to[-_ ]?video|edit)|camera[-_ ]?control|multi[-_ ]?shot|(?:.*[-_ ])?native[-_ ]?audio)$/i;
const STANDALONE_AUDIO_FILE_RE = /\.(?:mp3|wav|ogg|flac|m4a|aac)$/i;
const STANDALONE_VISUAL_MODEL_RE = /(?:^|[:/_-])(?:nano-banana|gpt-image|seedream|imagen|flux|midjourney|seedance|happywan|kling|wan|magi|minimax-h\d|veo|sora|runway|luma|pika|hy-3d|tripo|meshy)(?:$|[:/_-])/i;
const STANDALONE_AUDIO_MODEL_RE = /(?:^|[:/_-])(?:byteplus-tts|doubao-tts|elevenlabs-(?:v3|sound|music|tts)|seed-audio|kokoro|whisper|minimax-speech|.*[-_]tts(?:[-_].*)?|.*[-_]music(?:[-_].*)?)(?:$|[:/_-])/i;

/**
 * True when a direct paid media call (`generate_media` / `opendesign_capability_run`) targets
 * standalone audio/ASR only (e.g. standalone ambient SFX, speech, music, or ASR transcription),
 * rather than visual image/video generation (including video-with-audio capabilities such as `native-audio`).
 */
export function isDirectStandaloneAudioOnlyMediaCall(
  toolName: string,
  args?: Record<string, unknown>,
): boolean {
  const clean = normalizePilotToolName(toolName);
  if (clean !== 'generate_media' && clean !== 'opendesign_capability_run') return false;
  if (!args) return false;
  const modality = nonEmptyString(args.modality);
  const kind = nonEmptyString(args.kind);
  const type = nonEmptyString(args.type);
  const mode = nonEmptyString(args.mode);
  const capability = nonEmptyString(args.capabilityId) ?? nonEmptyString(args.capability);
  const allHints = [modality, kind, type, mode, capability].filter((v): v is string => Boolean(v));
  if (allHints.some(h => STANDALONE_VISUAL_HINT_RE.test(h))) {
    return false;
  }
  if (capability) {
    const canonicalCap = capability.toLowerCase().replace(/[_\s]+/g, '-');
    const registryModality = CAPABILITY_MODALITY_BY_ID.get(canonicalCap);
    if (registryModality !== undefined) {
      return registryModality === 'audio';
    }
  }
  if (
    (modality && STANDALONE_AUDIO_HINT_RE.test(modality))
    || (kind && STANDALONE_AUDIO_HINT_RE.test(kind))
    || (type && STANDALONE_AUDIO_HINT_RE.test(type))
    || (mode && STANDALONE_AUDIO_MODE_RE.test(mode))
    || (capability && STANDALONE_AUDIO_CAPABILITY_RE.test(capability))
  ) {
    return true;
  }
  if (allHints.length === 0) {
    const model = nonEmptyString(args.model) ?? nonEmptyString(args.modelId);
    if (model && !STANDALONE_VISUAL_MODEL_RE.test(model) && (isSfxModelText(model) || STANDALONE_AUDIO_MODEL_RE.test(model))) {
      return true;
    }
    const filename = nonEmptyString(args.filename) ?? nonEmptyString(args.path) ?? nonEmptyString(args.outputPath);
    if (filename && STANDALONE_AUDIO_FILE_RE.test(filename)) {
      return true;
    }
  }
  return false;
}

/**
 * True when a tool call attempts direct paid standalone visual media generation outside
 * OpenTV's staged canvas pipeline (`stage_produce`), risking silent canvas-bypass in TV sessions (OPEND-8432).
 */
export function isDirectStandaloneVisualMediaCall(
  toolName: string,
  args?: Record<string, unknown>,
): boolean {
  const clean = normalizePilotToolName(toolName);
  const isDirectPaidMedia =
    clean === 'generate_media'
    || (clean === 'opendesign_capability_run' && args?.dryRun !== true);
  if (!isDirectPaidMedia) return false;
  return !isDirectStandaloneAudioOnlyMediaCall(toolName, args);
}

export type TvGuardNoticeKind = 'balance_402' | 'mid_turn_approval' | 'canvas_bypass';
export type TvGuardStopReason = 'tv_balance_circuit_break' | 'tv_mid_turn_auto_media_guard' | 'tv_canvas_bypass_guard';

const TV_GUARD_STOP_REASONS: ReadonlySet<string> = new Set<TvGuardStopReason>([
  'tv_balance_circuit_break',
  'tv_mid_turn_auto_media_guard',
  'tv_canvas_bypass_guard',
]);

/** True when a persisted Pilot stop reason represents a non-replayable TV Studio guard break. */
export function isTvGuardStopReason(reason: unknown): reason is TvGuardStopReason {
  return typeof reason === 'string' && TV_GUARD_STOP_REASONS.has(reason);
}

/** Localized user-facing notice emitted when a TV Studio turn guard pauses execution. */
export function formatTvGuardNotice(kind: TvGuardNoticeKind, locale?: string | null): string {
  const isZh = typeof locale === 'string' && /^zh\b/i.test(locale.trim());
  if (kind === 'balance_402') {
    return isZh
      ? '账户余额不足（HTTP 402），已自动暂停付费媒体生成。你的 TV 工作室画布与分镜已完整保留，请先在「账户与计费」中充值后再继续渲染。'
      : 'Paid media generation paused because your account balance is insufficient (HTTP 402). Your TV Studio canvas and storyboard have been preserved — top up your balance in Providers / Billing to continue rendering.';
  }
  if (kind === 'canvas_bypass') {
    return isZh
      ? '已拦截画布外独立生图/生视频调用。当前 TV 工作室会话已有画布，角色定妆、场景与分镜渲染必须通过画布分阶段报价（stage_produce）执行，或使用受控资产绑定将已有工作区素材直接填入对应节点，避免画布空壳或重复扣费。'
      : 'Blocked standalone media generation outside the TV canvas. Because this TV Studio session has an active canvas, character, scene, and shot renders must run through staged canvas production (stage_produce), or bind an existing verified workspace asset directly onto the target node.';
  }
  return isZh
    ? '已暂停付费媒体生成以等待人工确认。你的 TV 工作室项目已创建，请查看分阶段报价卡片或在下一条消息中确认后再继续出片。'
    : 'Paid media generation paused for human confirmation. Your TV Studio project has been created — please review the staged quote or confirm in the next message to continue generating media.';
}

export interface StudioTurnPolicy {
  onDraftTool(toolName: string, args?: Record<string, unknown>): Promise<void>;
  onAssistantBatch(calls: ReadonlyArray<{ name: string; arguments: Record<string, unknown> }>): Promise<void>;
  onAssistantToolCall(toolName: string, args: Record<string, unknown>): Promise<void>;
  onToolSettled(input: {
    toolName: string;
    ok: boolean;
    args?: Record<string, unknown>;
    output?: unknown;
    rawText?: string;
  }): Promise<void>;
}

export interface TvStudioTurnPolicyOptions {
  isTvConversation?: () => boolean;
  /** True when the conversation already has a concrete TV project/canvas (OPEND-8432). */
  hasTvCanvasProject?: () => boolean;
  activeMediaPolicyMode?: 'auto' | 'ask' | 'forbid';
  initialTvMidTurnAutoGuard?: boolean;
  onTvProjectTouched?: () => Promise<void> | void;
  onTvBalanceCircuitBreak?: (detail: { tool: string; reason: string }) => Promise<boolean | void> | boolean | void;
  onTvMidTurnAutoMediaGuard?: (detail: { tool: string; reason: string }) => Promise<boolean | void> | boolean | void;
  /** Called when a TV canvas session in `'ask'` (or non-`'auto'`) mode attempts to bypass `stage_produce` via direct standalone media generation (OPEND-8432). */
  onTvCanvasBypassGuard?: (detail: { tool: string; reason: string }) => Promise<boolean | void> | boolean | void;
}

export function createTvStudioTurnPolicy(options: TvStudioTurnPolicyOptions): StudioTurnPolicy {
  const startedAsTvConversation = Boolean(options.isTvConversation?.());
  let touchedTvProject = false;
  let touchedTvCanvasContext = Boolean(options.hasTvCanvasProject?.());
  let stageProduceFailed = false;
  // A TV conversation can only run under activeMediaPolicyMode === 'auto' if a neutral 'auto' turn touched
  // TV mid-turn (before or across a reconnect/restart). Arm the guard immediately on resume/reconnect too.
  let touchedTvProjectMidTurnInAuto = Boolean(
    options.activeMediaPolicyMode === 'auto'
    && (options.initialTvMidTurnAutoGuard || startedAsTvConversation),
  );
  let tvBalanceExhausted = false;
  let tvBalanceCircuitBroken = false;
  let tvMidTurnAutoMediaBroken = false;
  let tvCanvasBypassBroken = false;

  const isTvConversation = (): boolean =>
    touchedTvProject || Boolean(options.isTvConversation?.());

  const hasTvCanvasContext = (): boolean =>
    touchedTvCanvasContext || touchedTvProject || Boolean(options.hasTvCanvasProject?.());

  const enforceTvCanvasBypassGuard = async (
    toolName: string,
    args: Record<string, unknown> | undefined,
    phase: 'draft' | 'call' | 'settled',
  ) => {
    if (
      tvCanvasBypassBroken
      || tvMidTurnAutoMediaBroken
      || tvBalanceCircuitBroken
      || options.activeMediaPolicyMode !== 'ask'
      || !options.onTvCanvasBypassGuard
    ) {
      return;
    }
    if (!stageProduceFailed && !hasTvCanvasContext()) return;
    const clean = normalizePilotToolName(toolName);
    const isDirectPaidMedia =
      clean === 'generate_media'
      || (clean === 'opendesign_capability_run' && args?.dryRun !== true);
    if (!isDirectPaidMedia) return;

    // Wait for tool arguments on draft calls and exempt standalone audio/SFX requests FIRST (OPEND-8871)
    // so dual-track TV turns (canvas quote + standalone SFX/audio) are never falsely hard-aborted.
    if (phase === 'draft' && !args) return;
    if (!isDirectStandaloneVisualMediaCall(toolName, args)) return;

    const reason = stageProduceFailed
      ? 'standalone_media_fallback_after_stage_produce'
      : 'standalone_visual_media_bypass_in_tv_canvas_session';
    try {
      const settled = await options.onTvCanvasBypassGuard({
        tool: toolName,
        reason,
      });
      if (settled !== false) tvCanvasBypassBroken = true;
    } catch {
      // Keep guard armed on transient cancellation failure.
    }
  };

  const enforceMidTurnTvAutoMediaGuard = async (toolName: string, args?: Record<string, unknown>) => {
    if (
      !touchedTvProjectMidTurnInAuto
      || tvMidTurnAutoMediaBroken
      || tvBalanceCircuitBroken
      || options.activeMediaPolicyMode !== 'auto'
    ) {
      return;
    }
    const clean = normalizePilotToolName(toolName);
    const isDirectPaidMedia =
      clean === 'generate_media'
      || (clean === 'opendesign_capability_run' && args?.dryRun !== true);
    if (!isDirectPaidMedia) return;
    try {
      const settled = await options.onTvMidTurnAutoMediaGuard?.({
        tool: toolName,
        reason: 'direct_paid_media_after_mid_turn_tv_touch_under_auto',
      });
      if (settled !== false) tvMidTurnAutoMediaBroken = true;
    } catch {
      // Leave guard armed when cancellation fails transiently so subsequent tool calls are still intercepted.
    }
  };

  const enforcePost402TvGuard = async (toolName: string, args?: Record<string, unknown>) => {
    if (!tvBalanceExhausted || tvBalanceCircuitBroken || !isTvConversation()) return;
    const verdict = isForbiddenPost402TvToolCall(toolName, args);
    if (!verdict.forbidden) return;
    try {
      const settled = await options.onTvBalanceCircuitBreak?.({
        tool: toolName,
        reason: verdict.reason ?? 'forbidden_post_402_tool',
      });
      if (settled !== false) tvBalanceCircuitBroken = true;
    } catch {
      // Leave guard armed when cancellation fails transiently.
    }
  };

  return {
    async onDraftTool(toolName, args) {
      const draftToolLower = normalizePilotToolName(toolName);
      if (
        SHELL_PROGRESS_TOOLS.has(draftToolLower)
        || draftToolLower === 'generate_media'
        || draftToolLower === 'opendesign_capability_run'
      ) {
        await enforcePost402TvGuard(toolName, args);
      }
      if (draftToolLower === 'generate_media' || draftToolLower === 'opendesign_capability_run') {
        await enforceMidTurnTvAutoMediaGuard(toolName, args);
        await enforceTvCanvasBypassGuard(toolName, args, 'draft');
      }
    },
    async onAssistantBatch(calls) {
      if (calls.some(call => isTvCanvasContextToolCall(call.name, call.arguments))) {
        touchedTvCanvasContext = true;
      }
      if (calls.some(call => isTvStageProduceCall(call.name, call.arguments))) {
        touchedTvCanvasContext = true;
      }
      // Pre-scan parallel tool calls so `[tv_write, generate_media]` or `[generate_media, tv_write]` in the same
      // assistant batch arms the mid-turn TV auto-media guard before any direct paid media call is evaluated.
      if (
        options.activeMediaPolicyMode === 'auto'
        && !touchedTvProjectMidTurnInAuto
        && calls.some(call => isTvWriteToolCall(call.name, call.arguments))
      ) {
        touchedTvProject = true;
        touchedTvCanvasContext = true;
        touchedTvProjectMidTurnInAuto = true;
        await options.onTvProjectTouched?.();
      }
    },
    async onAssistantToolCall(toolName, args) {
      if (isTvCanvasContextToolCall(toolName, args)) {
        touchedTvCanvasContext = true;
      }
      if (isTvStageProduceCall(toolName, args)) {
        touchedTvCanvasContext = true;
      }
      await enforcePost402TvGuard(toolName, args);
      await enforceMidTurnTvAutoMediaGuard(toolName, args);
      await enforceTvCanvasBypassGuard(toolName, args, 'call');
    },
    async onToolSettled({ toolName, ok, args, output, rawText }) {
      const tvScoped = isTvScopedToolCall(toolName, args, output);
      if (isTvCanvasContextToolCall(toolName, args, output)) {
        touchedTvCanvasContext = true;
      }
      if (isTvStageProduceCall(toolName, args, output)) {
        touchedTvCanvasContext = true;
        const outRec = asRecord(output);
        if (!ok || outRec?.ok === false) {
          stageProduceFailed = true;
        }
      }
      if (ok && isTvWriteToolCall(toolName, args, output)) {
        touchedTvProject = true;
        touchedTvCanvasContext = true;
        if (options.activeMediaPolicyMode === 'auto') {
          touchedTvProjectMidTurnInAuto = true;
        }
        await options.onTvProjectTouched?.();
      }
      await enforceMidTurnTvAutoMediaGuard(toolName, args);
      await enforceTvCanvasBypassGuard(toolName, args, 'settled');
      if (isTvConversation() || tvScoped) {
        if (isInsufficientBalanceToolFailure(toolName, ok, args, output, rawText)) {
          if (tvScoped && !touchedTvProject) {
            touchedTvProject = true;
            await options.onTvProjectTouched?.();
          }
          tvBalanceExhausted = true;
        } else if (tvBalanceExhausted && isTvConversation()) {
          await enforcePost402TvGuard(toolName, args);
        }
      }
    },
  };
}
