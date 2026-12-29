/**
 * One shared publish state per game. All 9 platforms (including WeChat Mini Game) run completely
 * inside the right-hand publish panel without polluting the conversation stream.
 * State lives in memory for the session; persisting it is a backend task.
 *
 * Only real work is reported as done: the OpenDesign link (webPublishClient), browser-built
 * packages, and WeChat local-service actions (gateway/wechat-minigame.ts).
 */
import { captureChatSubmission } from '../../motion/chatOwner';
import { AcceptedChatOutsideScope } from '../../utils/chatResponseScope';
import { chatConflict } from '../../utils/chatConflict';
import { useSyncExternalStore } from 'react';
import type { AccountSummary } from '../../../../shared/provider-directory';
import { buildHostedChannelPackage, buildPlatformPackage, buildPlayablePackage, buildTaptapPackage, gamePackageFetch, formatBytes, gameSlug, taptapFolderName, type GamePackageResult, type GamePackageTarget } from './gamePackage';
import { getCopySyncedVersion, hasUnsavedRemixChanges, remixEditRevision, resolveRemixOutputRevision } from '../../motion/game/remixSaveQueue';
import { buildTaptapStoreArt } from './taptapStoreArt';
import { webPublishErrorKind } from '../../components/webPublishClient';
import { gamePlayUrl, gamePublishPath, selectedGameRevision, taptapPublishInstructions } from '../../../../shared/taptap-publish';
import {
  complianceReasonGuidance,
  complianceReasonLabelKeys,
  filterKnownComplianceReasons,
  isChinaStoreComplianceReason,
} from '../../../../shared/game-audit-summary';
import { describeLinkError, isCleanPackage, publishGameLink, type GamePublishLinkTarget } from './gamePublishAdapter';
import type { GamePublishDevToolId } from './devTools';
import {
  openpaasAdUnitsProblem,
  sessionPublishPlatform,
  storeLinkProblem,
  type GamePublishPlatform,
  type GamePublishPlatformId,
  type GamePublishStep,
} from './platforms';
import { playableNetwork, type PlayableNetworkId } from './playableNetworks';
import { publishAccountAttribution } from '../../motion/pageTracking';
import { newTrackingId, send } from '../../motion/reporting';
import { queueSuperAgentHandoff } from '../../motion/superAgentHandoff';
import { getCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { isHostedPackageTarget, type HostedPackageTarget, type SuperAgentArtifact, type SuperAgentChat, type SuperAgentResourceAttachment } from '../../../../shared/super-agent';
import { startBackgroundSuperAgentTask } from '../backgroundSuperAgentTask';
import { deleteSuperAgentChat, getSuperAgentChat, SILENT_PUBLISH_CHAT_PREFIX, stopSuperAgentChat, trackSilentPublishChat } from '../superAgentClient';
import { wechatClient, wechatSizeIssue, type WechatAdUnitsInput, type WechatConfirmStepKey, type WechatPublishStatus } from './wechatClient';
import { readLocale, translate } from '../../i18n/I18n';
import wechatPortGuide from '../../../../skills/openmotion-game/references/wechat-minigame-port.md?raw';
import openpaasPortGuide from '../../../../skills/openmotion-game/references/openpaas-runtime3-port.md?raw';
import { createPublishLifetime, registerGamePublishLifecycle } from './gamePublishLifecycle';

export type GamePublishView = 'list' | 'step' | 'result';

export interface GamePublishStatus {
  tone: 'idle' | 'running' | 'done' | 'error';
  /** English source key; `vars` values are substituted as-is. */
  key: string;
  vars?: Record<string, string | number>;
}

export interface GamePublishPackageState {
  state: 'building' | 'adapting' | 'ready' | 'failed';
  target: GamePackageTarget;
  result?: GamePackageResult;
  remixVersion?: string;
  error?: string;
  /** True once silent background Agent adaptation has run for this build attempt. */
  autoFixAttempted?: boolean;
}

/** WeChat Mini Game state, driven directly inside the right-hand publish panel. */
export interface WechatPortFailure {
  /** 'project' = content/compatibility hard blocker after auto-repair; 'transient' = timeout/env/network error worth retrying. */
  kind: 'project' | 'transient';
  /** English i18n key explaining the specific porting failure reason. */
  reasonKey: string;
  reasonVars?: Record<string, string | number>;
  /** Concrete next-step guidance key. */
  fixKey?: string;
  fixVars?: Record<string, string | number>;
}

export interface GamePublishWechatState {
  /** What the publish service last reported. The Agent's openmotion_game_wechat calls update the same record, so the panel never guesses. */
  status?: WechatPublishStatus;
  /** Saved AppIDs already present on this machine (~/.config/opendesign-wechat/). */
  savedAppIds?: string[];
  /** Could not read the progress (OpenDesign not running on this computer, …). */
  error?: string;
  keySaving?: boolean;
  keyError?: string;
  /** Active WeChat operation currently running inside the panel. */
  busyAction?: 'appid' | 'ip' | 'port' | 'preview' | 'upload' | 'confirm';
  /** Action-level error message (English source key or raw WeChat message). */
  actionError?: string;
  /** Specific porting failure diagnosis shown on Step 2 when porting fails or times out. */
  portFailure?: WechatPortFailure;
  /** Optional live sub-status shown while porting / auto-repairing in the background. */
  portStatusKey?: string;
  portStatusVars?: Record<string, string | number>;
  /** Explicit step index chosen via the 3-step WeChat top stepper (0: 配置, 1: 转包, 2: 预览与上传). */
  selectedStep?: number;
  /** User chose to preview despite a source-size estimate over a WeChat limit (WeChat checks the built package). */
  sizeWarningAccepted?: boolean;
}

/** A verified port whose size estimate also fits WeChat's limits (or the user chose to let WeChat check the built size). */
export function wechatPortComplete(status: WechatPublishStatus | undefined, sizeWarningAccepted = false): boolean {
  const project = status?.project;
  return Boolean(project?.portReady && (!project.sizeWarning || sizeWarningAccepted));
}

export interface GamePublishSession {
  artifactId: string;
  coverPath?: string;
  chatId: string | null;
  /** The game as the preview shows it (see GamePublishOpenInput.artifact). */
  artifact?: Partial<SuperAgentArtifact>;
  gameId: string;
  gameTitle: string;
  revision?: string;
  orientation?: 'portrait' | 'landscape';
  /** Share target for the OpenDesign link; missing when the game cannot be shared. */
  link?: GamePublishLinkTarget;
  open: boolean;
  view: GamePublishView;
  platformId?: GamePublishPlatformId;
  /** Ad network chosen from its own tile; its playable-ad steps skip the network choice. */
  network?: PlayableNetworkId;
  stepIndex: number;
  /** Furthest step index unlocked on the current platform (preserves progress when peeking at earlier steps). */
  maxStepIndex: number;
  picked?: string;
  inputs: Record<string, string>;
  /** Why the current step cannot continue yet (English source key). */
  stepProblem?: string;
  status: GamePublishStatus;
  linkUrl?: string;
  linkPublishing: boolean;
  /** OpenDesign is selected by default: picking a platform also publishes the OpenDesign play link. */
  linkToo: boolean;
  /** True when a platform was picked while account state was still loading, so link publish waits until resolved. */
  linkDeferred?: boolean;
  linkError?: { message: string; authRequired: boolean };
  published: GamePublishPlatformId[];
  /** Developer tool the user must confirm before the platform steps. */
  toolCheck?: { toolId: GamePublishDevToolId; state: 'checking' | 'missing' | 'ok'; path?: string };
  /**
   * TapTap: the Agent publishes in the conversation, but only after the user confirms it in the panel.
   * 'pending' shows the confirmation card; 'declined' means the user is only reading the steps.
   */
  agentOffer?: 'pending' | 'declined';
  package?: GamePublishPackageState;
  wechat?: GamePublishWechatState;
}

const sessions = new Map<string, GamePublishSession>();
const listeners = new Set<() => void>();
/** Monotonically bumped whenever a platform run starts or cancels, so stale async work can never touch a newer run. */
const platformRuns = new Map<string, number>();
let runSeq = 0;
const lifetime = createPublishLifetime(sessions, platformRuns, emit);
const { autoFixCleanups, wechatPolls, stopWechatPoll } = lifetime;
function bumpPlatformRun(artifactId: string): number {
  const next = ++runSeq;
  platformRuns.set(artifactId, next);
  return next;
}

function emit() { for (const listener of listeners) listener(); }
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }

function update(artifactId: string, patch: Partial<GamePublishSession>) {
  const current = sessions.get(artifactId);
  if (!current) return;
  sessions.set(artifactId, { ...current, ...patch });
  emit();
}

function publishGameAttachment(session: GamePublishSession, versionId: string | undefined,
  publishTarget?: HostedPackageTarget, publishAction?: SuperAgentResourceAttachment['publishAction']) {
  return { kind: 'game-project' as const, id: session.gameId, title: session.gameTitle, ...(versionId ? { versionId } : {}),
    ...(publishTarget ? { publishTarget, publishAction } : {}) };
}

function hostedPublishArtifact(session: GamePublishSession, revision?: string): Partial<SuperAgentArtifact> {
  const { gameId, artifact, orientation } = session;
  const preview = gamePlayUrl(gameId, artifact?.url);
  let url = gamePublishPath(gameId, 'play/index.html', revision);
  if (preview && !preview.pathname.includes('/~t/') && !preview.searchParams.has('gpt')) {
    if (revision && selectedGameRevision(gameId, preview.href) !== revision) preview.searchParams.set('revision', revision);
    url = preview.pathname + preview.search + preview.hash;
  }
  return {
    ...artifact, id: session.artifactId, projectId: gameId, kind: 'game-project', title: session.gameTitle,
    revision: artifact?.revision ?? revision, url, previewUrl: undefined, downloadUrl: undefined,
    ...(orientation ? { scenario: orientation } : {}),
  };
}

function stepInProgress(session: GamePublishSession): boolean {
  const platform = sessionPublishPlatform(session);
  return Boolean(platform && session.stepIndex < platform.steps.length);
}

function toolReady(session: GamePublishSession) { return !session.toolCheck || session.toolCheck.state === 'ok'; }

/** Whether the current step's main button is disabled (shared by the conversation card and the panel). */
export function stepBlocked(session: GamePublishSession, step: GamePublishStep): boolean {
  const pkgFailed = step.kind === 'package' && (
    session.package?.state !== 'ready'
    || Boolean(session.package.result?.checks.some(check => check.tone === 'fail'))
  );
  return session.toolCheck?.state === 'missing'
    || pkgFailed
    || (step.kind === 'link' && !session.linkUrl);
}

/** Controls under an Agent message only act on the platform and step they were shown for. */
export interface GamePublishStepRef { platformId: GamePublishPlatformId; stepIndex: number }
function matchesStep(session: GamePublishSession, ref: GamePublishStepRef) {
  return session.platformId === ref.platformId && session.stepIndex === ref.stepIndex && stepInProgress(session) && toolReady(session);
}

const WAITING: GamePublishStatus = { tone: 'idle', key: 'Waiting for you' };

function patchWechat(artifactId: string, patch: Partial<GamePublishWechatState>) {
  const session = sessions.get(artifactId);
  if (!session?.wechat) return;
  update(artifactId, { wechat: { ...session.wechat, ...patch } });
}

const AUTO_FIX_POLL_MS = 2000;
const AUTO_FIX_MAX_POLLS = 90;
const OPENPAAS_AUTO_FIX_MAX_POLLS = 150;

function cancelAutoFix(artifactId: string) {
  const stop = autoFixCleanups.get(artifactId);
  if (!stop) return;
  autoFixCleanups.delete(artifactId);
  stop();
}

/** Progress polling per artifact while the WeChat panel is open. */
const WECHAT_POLL_MS = 2500;

/** Builds a concrete, user-facing diagnosis when WeChat Mini Game porting fails or times out. */
export function diagnoseWechatPortFailure(
  status: WechatPublishStatus | undefined,
  opts: { timedOut?: boolean; waiting?: boolean; errorMessage?: string } = {},
): WechatPortFailure {
  if (opts.timedOut) {
    return {
      kind: 'transient',
      reasonKey: 'Porting timed out after 5 minutes.',
      fixKey: 'Try again to continue from the files already generated in wechat-minigame/.',
    };
  }
  if (opts.waiting) {
    return {
      kind: 'transient',
      reasonKey: 'Porting paused because the Agent requested manual approval.',
      fixKey: 'Check Agent permissions in Settings or try again.',
    };
  }
  if (opts.errorMessage) {
    return {
      kind: 'transient',
      reasonKey: 'Porting stopped: {message}',
      reasonVars: { message: opts.errorMessage },
      fixKey: 'Check your local Agent connection or quota, then try again.',
    };
  }
  const project = status?.project;
  if (!project || !project.exists) {
    return {
      kind: 'project',
      reasonKey: 'The Agent finished without creating the wechat-minigame/ folder.',
      fixKey: 'Automatic retries did not create the project folder. Ask the Agent in chat to inspect the source game files.',
    };
  }
  if (!project.hasGameJs || !project.hasGameJson) {
    const missing = [!project.hasGameJs && 'game.js', !project.hasGameJson && 'game.json'].filter(Boolean).join(', ');
    return {
      kind: 'project',
      reasonKey: 'Missing required Mini Game entry file(s): {files}.',
      reasonVars: { files: missing },
      fixKey: 'Automatic repair could not generate the complete entry files. Ask the Agent in chat to inspect and fix it.',
    };
  }
  if (project.missingSubpackageEntries?.length) {
    return {
      kind: 'project',
      reasonKey: 'Subpackage entry file missing: {files}.',
      reasonVars: { files: project.missingSubpackageEntries.join(', ') },
      fixKey: 'Every subpackage folder declared in game.json needs its own game.js (an empty file is fine). Ask the Agent in chat to add it.',
    };
  }
  const sizeIssue = wechatSizeIssue(project);
  if (sizeIssue) {
    return {
      kind: 'project',
      reasonKey: sizeIssue.scope === 'main'
        ? 'Main package size is {size}, exceeding WeChat’s {limit} limit.'
        : 'All packages total {size}, exceeding WeChat’s {limit} limit.',
      reasonVars: {
        size: formatBytes(sizeIssue.size),
        limit: formatBytes(sizeIssue.limit),
      },
      fixKey: 'Still over the limit after automatic compression. Ask the Agent in chat to help trim large images, audio, or 3D models.',
    };
  }
  return {
    kind: 'project',
    reasonKey: 'The Mini Game smoke test did not pass yet.',
    fixKey: 'Still failing after automatic repair. The game may rely on browser APIs unsupported in WeChat Mini Games; ask the Agent in chat to adjust it.',
  };
}

/** Calm live status copy while an automatic background self-repair round is running. */
function wechatAutoRepairStatus(status: WechatPublishStatus | undefined): { key: string; vars?: Record<string, string | number> } {
  const project = status?.project;
  if (!project || !project.exists) {
    return { key: 'Mini Game folder not ready yet — automatically retrying generation…' };
  }
  if (!project.hasGameJs || !project.hasGameJson) {
    const missing = [!project.hasGameJs && 'game.js', !project.hasGameJson && 'game.json'].filter(Boolean).join(', ');
    return { key: 'Missing {files} — automatically completing the Mini Game project…', vars: { files: missing } };
  }
  if (project.missingSubpackageEntries?.length) {
    return { key: 'Missing {files} — automatically completing the Mini Game project…', vars: { files: project.missingSubpackageEntries.join(', ') } };
  }
  const sizeIssue = wechatSizeIssue(project);
  if (sizeIssue) {
    return {
      key: sizeIssue.scope === 'main'
        ? 'Main package is {size} (limit {limit}) — automatically compressing and trimming assets…'
        : 'All packages total {size}, exceeding WeChat’s {limit} limit.',
      vars: { size: formatBytes(sizeIssue.size), limit: formatBytes(sizeIssue.limit) },
    };
  }
  return { key: 'Smoke test did not pass yet — automatically fixing compatibility issues and re-testing…' };
}

/** Non-destructive fidelity rule shared by silent background adaptation and WeChat porting. */
const NON_DESTRUCTIVE_ASSET_RULE = [
  'STRICT FIDELITY RULE (NO DESTRUCTIVE CUTS):',
  '- Allowed optimizations: lossless or gentle compression, moderate texture/image downscaling, audio bitrate reduction, deduplicating libraries, and removing genuinely unreferenced dead files.',
  '- STRICTLY FORBIDDEN: deleting core sprites, character/scene artwork, 3D models, levels, or key audio actively used by the game, or replacing existing artwork with crude colored shapes/placeholders just to satisfy a package size limit.',
  '- If fitting under the size limit is impossible without cutting or visibly degrading core art or gameplay, DO NOT make destructive cuts or fake a passing report; stop and leave the real size/state intact so the publish panel can let the user decide trade-offs in chat.',
].join('\n');

const WECHAT_PORT_SECTION_RE = /^\s*##\s+Port a web game to a WeChat Mini Game\b/m;

/** Extract only the porting specification from the shared WeChat reference so background porting sees no chat-wizard prose. */
export function extractWechatPortSpec(markdown: string): string {
  const match = WECHAT_PORT_SECTION_RE.exec(markdown);
  return match ? markdown.slice(match.index).trim() : markdown.trim();
}

/** Every blocker from the last port attempt, entry files first, so one retry can fix all of them. */
export function wechatPortRetryGuidance(project: WechatPublishStatus['project'] | undefined): string[] {
  const guidance: string[] = [];
  if (!project?.exists || (project.portReady && !project.sizeWarning)) return guidance;
  if (!project.hasGameJs || !project.hasGameJson) {
    guidance.push('Previous attempt left wechat-minigame/ incomplete (missing game.js or game.json). Finish generating all required files.');
  }
  if (project.missingSubpackageEntries?.length) {
    guidance.push(
      `Previous attempt declared subpackages without their entry file: create ${project.missingSubpackageEntries.map(file => `wechat-minigame/${file}`).join(', ')} (an empty file is fine for asset-only subpackages). The smoke test does not need to be re-run for this.`,
    );
  }
  const sizeIssue = wechatSizeIssue(project);
  if (sizeIssue?.scope === 'main') {
    guidance.push(
      `Previous attempt exceeded WeChat's ${formatBytes(sizeIssue.limit)} main package limit (currently ${formatBytes(sizeIssue.size)}). Follow the Package size section: compress images and audio non-destructively, then move assets not needed for boot and the first screen into subpackages declared in game.json and load them with wx.loadSubpackage — never delete core gameplay art/models/audio to force a pass.`,
    );
  } else if (sizeIssue) {
    guidance.push(
      `Previous attempt exceeded WeChat's ${formatBytes(sizeIssue.limit)} limit for all packages together (currently ${formatBytes(sizeIssue.size)}). Compress images and audio non-destructively and remove genuinely unused files; if it still cannot fit, stop and leave the real size so the user can decide — never delete core gameplay art/models/audio to force a pass.`,
    );
  }
  // With entry files in place, a port that is still not ready has a failing smoke test — keep that line next to size advice.
  const entriesComplete = project.hasGameJs && project.hasGameJson && !project.missingSubpackageEntries?.length;
  if (entriesComplete && !project.portReady) {
    guidance.push('Previous files exist in wechat-minigame/ but the smoke test did not pass yet. Inspect the existing files, fix any errors, run node wechat-minigame/mock-wx-test.js until it passes, and write port-report.json.');
  }
  return guidance;
}

/** Hidden instructions for silent background SUD OpenPaaS Runtime 3 porting. */
export function openpaasAutoAdaptInstructions(
  session: Pick<GamePublishSession, 'gameTitle' | 'gameId' | 'orientation'>,
  failureItems: readonly string[],
): string {
  const orientation = session.orientation ?? 'portrait';
  return [
    openpaasPortGuide.trim(),
    '',
    `Automatically adapt game “${session.gameTitle}” (game ID: ${session.gameId}, orientation: ${orientation}) so it passes SUD OpenPaaS Runtime 3 packaging checks:`,
    ...failureItems.map((item, idx) => `${idx + 1}. ${item}`),
    'Write all ported files strictly under openpaas-minigame/ so the browser game (index.html, web preview, and ready/published status) remains untouched.',
    'Write openpaas-minigame/main.js (CommonJS only, calling require("./openpaas-ads-bridge.js") as the first statement before creating any canvas so the Runtime 3 WebGL presenter and viewport normalizer are installed) and openpaas-minigame/mock-sud-test.js, run node openpaas-minigame/mock-sud-test.js until it exits 0, then write openpaas-minigame/port-report.json with {"smokeTest":"passed",...}.',
    'Read logical viewport and safeArea from OpenDesignGameSDK.device.getViewport() (mirrored on legacy aliases such as GameBridge), scale raw sud touch coordinates by __OM_OPENPAAS_PRESENTER__.getTouchScale(), cap 2D render DPR at 2, and paint solid opaque backgrounds (never rely solely on createLinearGradient, which can render white on iOS Runtime 3).',
    'Only if you had to edit files outside openpaas-minigame/, restore the web game status to ready after verifying the web game still works.',
    NON_DESTRUCTIVE_ASSET_RULE,
    'Do not ask the user questions; Studio will rebuild and bundle fresh openpaas-ads-bridge.js and publish/ads-config.json automatically once you finish.',
  ].join('\n');
}

/** Hidden instructions for silent background WeChat Mini Game porting (never touches the user's conversation). */
function wechatPortInstructions(session: GamePublishSession) {
  const project = session.wechat?.status?.project;
  const retryGuidance = wechatPortRetryGuidance(project);
  return [
    extractWechatPortSpec(wechatPortGuide),
    '',
    `Port game "${session.gameTitle}" (game ID: ${session.gameId}) into a WeChat Mini Game project under wechat-minigame/ using opendesign_* tools with studio="game".`,
    'Follow the porting specification strictly: write wechat-minigame/game.js, wechat-minigame/game.json, wechat-minigame/project.config.json, and wechat-minigame/mock-wx-test.js, run the smoke test until it passes, write wechat-minigame/port-report.json with {"smokeTest":"passed",...}, and restore the web game status to ready.',
    NON_DESTRUCTIVE_ASSET_RULE,
    ...retryGuidance,
    'Do not ask the user questions or call preview/upload; the right-hand publish panel handles credentials, preview, and upload directly.',
  ].join('\n');
}

function buildXiaohongshuSkillInstructions(
  session: GamePublishSession,
  options: {
    failureItems?: string[];
    stepTitle?: string;
    stepWhy?: string;
    stepTodo?: string[];
    interactive?: boolean;
  } = {},
): string {
  const origin = typeof location === 'undefined' ? '' : location.origin;
  const query = new URLSearchParams({ bundle: 'es2017' });
  const revision = remixEditRevision(session.gameId, session.revision);
  if (revision) query.set('revision', revision);
  const exportUrl = `${origin}${gamePublishPath(session.gameId, 'export')}?${query}`;
  const lines: string[] = [
    options.interactive
      ? `The user asked for help while publishing “${session.gameTitle}” (game ID ${session.gameId}) to Xiaohongshu Mini Tool (${options.stepTitle ?? 'Builder Hub'}).`
      : `Automatically adapt game “${session.gameTitle}” (game ID ${session.gameId}) so it passes Xiaohongshu Mini Tool (Builder Hub) packaging and Chrome 61 / ES2017 container checks:`,
    'Read opendesign://workflow/game/xiaohongshu via opendesign_catalog(kind="workflows", action="get", id="game/xiaohongshu") and follow its Xiaohongshu Mini Tool rules strictly.',
    `Studio exports the ES2017 offline package from ${exportUrl} (HTTP GET only; never zip raw /files, which skips asset materialization and ES2017 transpilation).`,
  ];
  if (options.failureItems?.length) {
    lines.push('Fix these blocking Xiaohongshu packaging failures:');
    options.failureItems.forEach((item, idx) => lines.push(`${idx + 1}. ${item}`));
  }
  if (options.stepWhy) lines.push(options.stepWhy);
  if (options.stepTodo?.length) lines.push(...options.stepTodo);
  lines.push(
    'Platform constraints: single root index.html; <= 8 MB compressed ZIP (<= 2 MB recommended), <= 30 MB uncompressed, <= 2 MB per text file, <= 5 MB total text files, <= 500 files; zero inline <script> or on*= handlers; zero ES modules / importmap / eval / external http(s):// fetches / .ompack VFS; Chrome 61 / ES2017 syntax only (no ?., ??, lookbehind, or \\p{...} RegExp); Builder Hub strictly allows .html/.css/.js/images/.woff/.woff2/.json (convert standalone .wav/.mp3/.ogg/.m4a to Web Audio synthesis or Base64 JS modules under 1 MB decoded each); wrap localStorage in try/catch and reserve top-right 64 px capsule clearance.',
    'Edit game files with opendesign_file_read / opendesign_file_write (studio="game"), verify with opendesign_verify(studio="game", verifier="validate"|"playtest"), and restore ready state with opendesign_project_write(action="set_status", studio="game", status="ready").',
    NON_DESTRUCTIVE_ASSET_RULE,
  );
  if (options.interactive) {
    lines.push(
      'Give grounded Chinese Builder Hub submission copy (小工具名称 <=14字, 简介 <=14字, 版本号 1.0.0, 所需权限: remind the user to explicitly select 「不需要权限」 so 发布小工具 is enabled, 场景标签, 1:1 icon & 8–10% safe-padded 3:4 cover). Never request passwords, SMS codes, cookies, or tokens, and never claim platform actions you cannot verify.',
    );
  }
  return lines.join('\n');
}

function say(key: string, vars?: Record<string, string | number>) {
  return translate(readLocale(), key, vars);
}

/** Makes step `index` current, builds its package if it has one and no clean build is cached. */
function enterStep(
  artifactId: string,
  platform: GamePublishPlatform,
  index: number,
  buildOptions?: { allowAutoFix?: boolean },
) {
  const current = sessions.get(artifactId);
  const step = platform.steps[index];
  const hasCleanPackage = isCleanPackage(current?.package) && current?.package?.target === step.packageTarget;
  update(artifactId, {
    stepIndex: index,
    maxStepIndex: Math.max(current?.maxStepIndex ?? 0, index),
    view: 'step',
    stepProblem: undefined,
    status: WAITING,
  });
  if (step.kind === 'package' && step.packageTarget && !hasCleanPackage) {
    void gamePublishActions.buildPackage(artifactId, buildOptions);
  }
}

export type GamePublishOpenInput = Pick<GamePublishSession,
  'artifactId' | 'artifact' | 'chatId' | 'gameId' | 'gameTitle' | 'revision' | 'orientation' | 'coverPath' | 'link'
>;

export interface GamePublishChooseOptions { signedIn?: boolean; deferLink?: boolean; network?: PlayableNetworkId }

export const gamePublishActions = {
  open(input: GamePublishOpenInput) {
    lifetime.activate();
    const revision = input.revision ?? input.link?.revision;
    const existing = sessions.get(input.artifactId);
    if (existing) {
      // A checkpoint result (steps still to go) stays; a final result goes back to the list.
      const view: GamePublishView = existing.view === 'result' && !stepInProgress(existing) ? 'list' : existing.view === 'list' && stepInProgress(existing) ? 'step' : existing.view;
      const newPackageRevision = existing.revision !== revision;
      if (newPackageRevision) platformRuns.set(input.artifactId, (platformRuns.get(input.artifactId) ?? 0) + 1);
      update(input.artifactId, {
        ...input, chatId: input.chatId ?? existing.chatId, artifact: input.artifact ?? existing.artifact, open: true, revision, link: input.link ?? existing.link,
        view: existing.platformId === 'wechat' && view !== 'list' ? 'step' : view,
        ...(newPackageRevision ? { package: undefined, status: WAITING } : {}),
      });
      if (existing.platformId === 'wechat' && existing.wechat) gamePublishActions.watchWechat(input.artifactId);
      return;
    }
    sessions.set(input.artifactId, {
      ...input,
      revision,
      open: true,
      view: 'list',
      stepIndex: 0,
      maxStepIndex: 0,
      inputs: {},
      status: WAITING,
      linkPublishing: false,
      linkToo: true,
      published: [],
    });
    emit();
  },
  close(artifactId: string) { update(artifactId, { open: false }); },
  /** The conversation a chat-less publish run now lives in (created by an Agent handoff from a standalone preview). */
  bindChat(artifactId: string, chatId: string) {
    const session = sessions.get(artifactId);
    if (!session || session.chatId) return;
    update(artifactId, { chatId });
  },
  /** A deleted conversation can no longer receive publish handoffs; the next one starts a conversation with the game. */
  unbindChat(chatId: string) {
    for (const [artifactId, session] of sessions) if (session.chatId === chatId) update(artifactId, { chatId: null });
  },
  /** Show the panel again for a game that already has publish state (e.g. from a conversation card). */
  reopen(artifactId: string) {
    const session = sessions.get(artifactId);
    if (session) gamePublishActions.open({ ...session, artifactId });
  },
  toggle(input: GamePublishOpenInput) {
    if (sessions.get(input.artifactId)?.open) gamePublishActions.close(input.artifactId);
    else gamePublishActions.open(input);
  },
  showList(artifactId: string) { update(artifactId, { view: 'list' }); },
  /** The OpenDesign choice at the top of the platform list (selected by default). */
  setLinkToo(artifactId: string, on: boolean) { update(artifactId, { linkToo: on, linkDeferred: false }); },
  /** Resolves a deferred OpenDesign link decision once the account summary resolves or fails. */
  resolveDeferredLink(artifactId: string, signedIn: boolean) {
    const session = sessions.get(artifactId);
    if (!session?.linkDeferred) return;
    if (signedIn) {
      update(artifactId, { linkDeferred: false });
      const latest = sessions.get(artifactId)!;
      if (latest.linkToo && !latest.linkUrl && !latest.linkPublishing && !latest.linkError) {
        void gamePublishActions.publishLink(artifactId);
      }
      return;
    }
    update(artifactId, {
      linkDeferred: false,
      ...(session.platformId && session.platformId !== 'telegram' ? { linkToo: false, linkError: undefined } : {}),
    });
  },
  /** Clears an OpenDesign link failure and continues with the chosen platform only. */
  dismissLinkError(artifactId: string) {
    const session = sessions.get(artifactId);
    if (!session) return;
    update(artifactId, { linkToo: false, linkDeferred: false, linkError: undefined });
  },
  /** Publishes (or resumes) the game on OpenDesign Cloud, the same way the toolbar Share button does. */
  async publishLink(
    artifactId: string,
    deployMode: 'publish' | 'resume' = 'publish',
    options?: { accountState?: AccountSummary['state'] },
  ): Promise<void> {
    const session = sessions.get(artifactId);
    if (!session || session.linkPublishing) return;
    if (!session.link) {
      const linkError = { message: 'This game cannot get a share link yet', authRequired: false };
      update(artifactId, { linkError, linkDeferred: false });
      return;
    }
    update(artifactId, { linkPublishing: true, linkDeferred: false, linkError: undefined });
    try {
      const { url } = await publishGameLink(session.link, deployMode);
      update(artifactId, { linkUrl: url, linkPublishing: false });
      send('web_publish_result', {
        publish_target: 'game',
        action: deployMode,
        outcome: 'success',
        copied: false,
        publish_attempt_id: newTrackingId(),
        ...publishAccountAttribution(options?.accountState ?? 'signed-in'),
      });
    } catch (error) {
      const linkError = describeLinkError(error);
      update(artifactId, { linkPublishing: false, linkError });
      send('web_publish_result', {
        publish_target: 'game',
        action: deployMode,
        outcome: 'failure',
        error_kind: webPublishErrorKind(error),
        publish_attempt_id: newTrackingId(),
        ...publishAccountAttribution(options?.accountState ?? (linkError.authRequired ? 'signed-out' : undefined)),
      });
    }
  },
  choose(artifactId: string, platformId: GamePublishPlatformId, options?: GamePublishChooseOptions) {
    const session = sessions.get(artifactId);
    const network = platformId === 'playable-ad' ? playableNetwork(options?.network) : undefined;
    if (options?.network && !network) return;
    const platform = sessionPublishPlatform({ platformId, network: network?.id });
    if (!session || !platform) return;
    cancelAutoFix(artifactId);
    bumpPlatformRun(artifactId);
    const guestOnNonLinkPlatform = options?.signedIn === false && platformId !== 'telegram';
    const guestOnTelegram = options?.signedIn === false && platformId === 'telegram';
    update(artifactId, {
      platformId,
      network: network?.id,
      stepIndex: 0,
      maxStepIndex: 0,
      picked: network?.name,
      inputs: {},
      view: 'step',
      stepProblem: undefined,
      toolCheck: undefined,
      agentOffer: undefined,
      package: undefined,
      status: WAITING,
      linkDeferred: Boolean(options?.deferLink),
      ...(guestOnNonLinkPlatform ? { linkToo: false, linkError: undefined } : {}),
      ...(guestOnTelegram ? { linkError: undefined } : {}),
    });
    const latest = sessions.get(artifactId)!;
    // OpenDesign is selected by default when signed in; guests on non-Telegram platforms proceed without a blocking auth error,
    // guests on Telegram sign in directly inside Step 1 (LinkStep), and unknown account states defer until resolved.
    if (latest.linkToo && !latest.linkUrl && !latest.linkPublishing && options?.signedIn !== false && !options?.deferLink) {
      void gamePublishActions.publishLink(artifactId);
    }
    if (platform.id === 'taptap' && getCachedCloudDisklessMode()) {
      gamePublishActions.startHostedTaptapAgent(artifactId);
      return;
    }
    if (platform.id === 'wechat') {
      gamePublishActions.startWechat(artifactId);
      return;
    }
    if (platform.id === 'taptap') {
      // The Agent publishes with TapTap's CLI in the conversation, but choosing the card must not send anything by
      // itself: the panel first shows what the Agent will do and waits for the user to confirm (confirmAgentHandoff).
      enterStep(artifactId, platform, 0);
      update(artifactId, { agentOffer: 'pending' });
      return;
    }
    if (platform.devTool) {
      update(artifactId, { toolCheck: { toolId: platform.devTool, state: 'missing' } });
      return;
    }
    enterStep(artifactId, platform, 0);
  },
  /** The user says the developer tool is installed. OpenDesign does not check the machine yet. */
  confirmDevTool(artifactId: string) {
    const session = sessions.get(artifactId);
    const platform = sessionPublishPlatform(session);
    if (!session || !platform || session.toolCheck?.state !== 'missing') return;
    // WeChat does not wait for the tool: keep the current step.
    if (platform.id === 'wechat') { gamePublishActions.dismissDevTool(artifactId); return; }
    const { toolId } = session.toolCheck;
    update(artifactId, { toolCheck: { toolId, state: 'ok' } });
    enterStep(artifactId, platform, 0);
  },
  /** "Later": leave this platform and go back to the list. */
  skipDevTool(artifactId: string) {
    const session = sessions.get(artifactId);
    if (!session || session.toolCheck?.state !== 'missing') return;
    cancelAutoFix(artifactId);
    bumpPlatformRun(artifactId);
    update(artifactId, { view: 'list', platformId: undefined, network: undefined, toolCheck: undefined, stepIndex: 0, maxStepIndex: 0, status: WAITING });
  },
  pick(artifactId: string, option: string) {
    const session = sessions.get(artifactId);
    if (!session) return;
    const changed = session.picked !== option;
    update(artifactId, {
      picked: option,
      stepProblem: undefined,
      ...(changed ? { package: undefined, maxStepIndex: Math.min(session.maxStepIndex, session.stepIndex) } : {}),
    });
  },
  setInput(artifactId: string, label: string, value: string) {
    const session = sessions.get(artifactId);
    if (!session) return;
    const changed = (session.inputs[label] ?? '') !== value;
    update(artifactId, {
      inputs: { ...session.inputs, [label]: value },
      stepProblem: undefined,
      ...(changed ? { package: undefined, maxStepIndex: Math.min(session.maxStepIndex, session.stepIndex) } : {}),
    });
  },
  async startHostedTaptapAgent(artifactId: string) {
    const session = sessions.get(artifactId);
    if (!session) return;
    const { gameId, gameTitle, orientation, chatId } = session;
    const submission = captureChatSubmission();
    const run = platformRuns.get(artifactId);
    let revision: string | undefined;
    try {
      revision = hasUnsavedRemixChanges(gameId) ? await resolveRemixOutputRevision(gameId, session.revision)
        : remixEditRevision(gameId, session.revision);
    } catch (error) {
      if (platformRuns.get(artifactId) === run) update(artifactId, {
        package: { state: 'failed', target: 'taptap', error: error instanceof Error ? error.message : String(error) },
      });
      return;
    }
    if (platformRuns.get(artifactId) !== run) return;
    queueSuperAgentHandoff({
      submission,
      prompt: say('Publish “{title}” to TapTap', { title: gameTitle }),
      hiddenInstructions: taptapPublishInstructions(gameId, location.origin, revision, orientation),
      attachments: [{ kind: 'game-project', id: gameId, title: gameTitle, publishTarget: 'taptap',
        ...(revision ? { versionId: revision } : {}) }],
      mode: 'game', title: gameTitle, newChat: !chatId, autoSend: true,
      ...(chatId ? { existingChatId: chatId } : { initialArtifact: hostedPublishArtifact(session, revision) }),
    });
  },
  /**
   * Builds the current step's real package (full multi-file directory + Deflate compression).
   * When blocking errors occur on the first attempt, silently triggers a background Agent adaptation
   * without exposing manual fix buttons or polluting the user's conversation, then rebuilds once.
   */
  async buildPackage(artifactId: string, options?: { allowAutoFix?: boolean; repairRevision?: string } | 'taptap' | 'taptap-store', submission = captureChatSubmission()): Promise<GamePackageResult | undefined> {
    const session = sessions.get(artifactId);
    const platform = sessionPublishPlatform(session);
    const step = platform?.steps[session?.stepIndex ?? 0];
    const manualTarget = typeof options === 'string' && platform?.id === 'taptap' ? options : undefined;
    const target = manualTarget ?? step?.packageTarget;
    if (!session || !platform || !target) return;
    if (session.package?.state === 'building' || session.package?.state === 'adapting') return;
    // Store art is built from the cover and metadata; changing game files cannot fix its checks.
    const allowAutoFix = target !== 'taptap-store' && !manualTarget && (typeof options !== 'object' || options.allowAutoFix !== false);
    const run = platformRuns.get(artifactId);
    const scope = lifetime.generation;
    const isCurrent = () => scope === lifetime.generation && platformRuns.get(artifactId) === run;
    update(artifactId, {
      package: { state: 'building', target, autoFixAttempted: !allowAutoFix },
      status: { tone: 'running', key: 'Building the package' },
    });

    const slug = gameSlug(session.gameTitle, session.gameId);
    const runAutoAdapt = async (
      failureItems: string[],
      checkLabels: string[],
      revision: string | undefined,
      fallbackPatch: { package: GamePublishPackageState; status: GamePublishStatus },
    ) => {
      if (!allowAutoFix || !failureItems.length) {
        update(artifactId, fallbackPatch);
        return;
      }
      const targetName = target === 'playable' && session.picked
        ? `${say(platform.name)} · ${session.picked}`
        : say(platform.name);
      update(artifactId, {
        package: { state: 'adapting', target, autoFixAttempted: true },
        status: { tone: 'running', key: 'Adapting for {name}…', vars: { name: targetName } },
      });
      try {
        const hiddenInstructions = target === 'openpaas'
          ? openpaasAutoAdaptInstructions(session, failureItems)
          : target === 'xiaohongshu'
            ? buildXiaohongshuSkillInstructions(session, { failureItems })
            : [
              `Automatically adapt game “${session.gameTitle}” (game ID ${session.gameId}) so it passes packaging checks for ${targetName}:`,
              ...(target === 'crazygames'
                ? ['Read the CrazyGames guide first via opendesign://workflow/game/crazygames (opendesign_catalog(kind="workflows", action="get", id="game/crazygames")).']
                : []),
              ...failureItems.map((item, idx) => `${idx + 1}. ${item}`),
              'Inspect and update the game files directly using opendesign_file_read / opendesign_file_write (studio="game") while preserving gameplay. Keep changes minimal, remove any forbidden external links or APIs, and verify the game remains playable.',
              NON_DESTRUCTIVE_ASSET_RULE,
            ].join('\n');
        const maxPolls = target === 'openpaas' ? OPENPAAS_AUTO_FIX_MAX_POLLS : AUTO_FIX_MAX_POLLS;
        const started = await startBackgroundSuperAgentTask({
          submission,
          title: `${SILENT_PUBLISH_CHAT_PREFIX}adapt:${session.gameId}`,
          prompt: say('Fix packaging issues for “{title}” ({name})', { title: session.gameTitle, name: targetName }),
          ...(getCachedCloudDisklessMode() ? {
            attachments: [{ ...publishGameAttachment(session, revision, isHostedPackageTarget(target) ? target : undefined, 'fix'),
              ...(isHostedPackageTarget(target) ? { publishChecks: checkLabels } : {}) }],
          } : { hiddenInstructions }),
          mode: 'game',
        });
        if (!isCurrent()) {
          if (started.ok && scope === lifetime.generation) {
            void stopSuperAgentChat(started.chat.id).catch(() => {});
            void deleteSuperAgentChat(started.chat.id).catch(() => {});
          }
          return;
        }
        if (!started.ok) {
          update(artifactId, fallbackPatch);
          return;
        }
        const tempChatId = started.chat.id;
        const untrackSilentChat = trackSilentPublishChat(tempChatId);
        let cancelled = false;
        let settled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
        const cleanup = (stopRunning: boolean, detachOnly = false) => {
          if (cancelled) return;
          cancelled = true;
          if (timer) clearTimeout(timer);
          if (deadlineTimer) clearTimeout(deadlineTimer);
          autoFixCleanups.delete(artifactId);
          untrackSilentChat();
          if (detachOnly) return;
          if (stopRunning) void stopSuperAgentChat(tempChatId).catch(() => {});
          void deleteSuperAgentChat(tempChatId).catch(() => {});
        };
        autoFixCleanups.set(artifactId, detachOnly => cleanup(true, detachOnly));

        let polls = 0;
        const finishAndRebuild = (stopRunning: boolean, conversation?: SuperAgentChat) => {
          if (settled) return;
          settled = true;
          cleanup(stopRunning);
          if (!isCurrent()) return;
          let repairRevision: string | undefined;
          if (getCachedCloudDisklessMode() && isHostedPackageTarget(target)) {
            const repair = conversation?.remote?.packageRepair;
            if (conversation?.state !== 'idle' || !repair || repair.gameId !== session.gameId || repair.target !== target || repair.sourceRevision !== revision) {
              update(artifactId, fallbackPatch);
              return;
            }
            repairRevision = repair.revision;
          }
          update(artifactId, { package: undefined, status: WAITING });
          void gamePublishActions.buildPackage(artifactId, { allowAutoFix: false, repairRevision }, submission);
        };

        const checkState = async () => {
          if (cancelled || settled || !isCurrent()) return;
          polls += 1;
          try {
            const { conversation } = await getSuperAgentChat(tempChatId, { fresh: true });
            if (cancelled || settled || !isCurrent()) return;
            if (conversation.state === 'running' && polls < maxPolls) {
              timer = setTimeout(() => void checkState(), AUTO_FIX_POLL_MS);
              return;
            }
            finishAndRebuild(conversation.state === 'running' || conversation.state === 'waiting', conversation);
          } catch {
            if (cancelled || settled || !isCurrent()) return;
            if (polls < 3) {
              timer = setTimeout(() => void checkState(), AUTO_FIX_POLL_MS);
              return;
            }
            settled = true;
            cleanup(false);
            update(artifactId, fallbackPatch);
          }
        };

        if (started.chat.state === 'running') {
          // Independent total deadline ensures a hung poll request never strands the UI in "Adapting...".
          deadlineTimer = setTimeout(() => {
            if (!cancelled && !settled) finishAndRebuild(true);
          }, maxPolls * AUTO_FIX_POLL_MS);
          timer = setTimeout(() => void checkState(), AUTO_FIX_POLL_MS);
        } else {
          finishAndRebuild(started.chat.state === 'waiting', started.chat);
        }
      } catch (error) {
        if (!isCurrent()) return;
        if (error instanceof AcceptedChatOutsideScope) return update(artifactId, { package: undefined, status: WAITING });
        const conflict = chatConflict(error, say);
        update(artifactId, conflict ? { ...fallbackPatch, package: { ...fallbackPatch.package, state: 'failed', error: conflict } } : fallbackPatch);
      }
    };

    try {
      const revision = (typeof options === 'object' && options.repairRevision) || await resolveRemixOutputRevision(session.gameId, session.revision);
      if (!isCurrent()) return;
      const remixVersion = getCopySyncedVersion(session.gameId);
      const fetchFiles = gamePackageFetch(session.gameId, revision);
      let result: GamePackageResult;
      if (getCachedCloudDisklessMode() && ['playable', 'douyin'].includes(target)) {
        const params = new URLSearchParams({ format: target === 'douyin' ? 'douyin_minigame' : target });
        if (revision) params.set('revision', revision);
        if (session.orientation) params.set('orientation', session.orientation);
        if (target === 'playable') {
          const network = playableNetwork(session.network ?? session.picked);
          if (!network) throw new Error('Unknown ad network');
          params.set('network', network.id);
          if (session.inputs['iOS App Store link']) params.set('ios', session.inputs['iOS App Store link']);
          if (session.inputs['Google Play link']) params.set('android', session.inputs['Google Play link']);
        }
        result = await buildHostedChannelPackage(session.gameId, params);
      } else if (manualTarget === 'taptap') {
        result = await buildTaptapPackage(session.gameId, slug, revision);
      } else if (target === 'playable') {
        result = await buildPlayablePackage(session.gameId, {
          networkName: session.picked ?? '', slug,
          ios: session.inputs['iOS App Store link']?.trim(),
          android: session.inputs['Google Play link']?.trim(),
          orientation: session.orientation, buttonText: 'Download',
        }, fetchFiles);
      } else if (target === 'taptap-store') {
        result = await buildTaptapStoreArt({
          gameId: session.gameId, gameTitle: session.gameTitle, orientation: session.orientation,
          locale: readLocale(), slug, revision, coverPath: session.coverPath,
          fromInventory: Boolean(manualTarget),
        });
      } else {
        result = await buildPlatformPackage(session.gameId, target, slug, fetchFiles, {
          orientation: session.orientation,
          ...(target === 'openpaas'
            ? {
              openpaasUnits: {
                defaultRewardedUnitId: session.inputs['Rewarded adUnitId']?.trim() || undefined,
                defaultInterstitialUnitId: session.inputs['Interstitial adUnitId']?.trim() || undefined,
                defaultBannerUnitId: session.inputs['Banner adUnitId']?.trim() || undefined,
              },
            }
            : target === 'douyin-minigame'
              ? {
                minigameUnits: {
                  defaultRewardedUnitId: session.inputs['Rewarded adUnitId']?.trim() || undefined,
                  defaultInterstitialUnitId: session.inputs['Interstitial adUnitId']?.trim() || undefined,
                  defaultBannerUnitId: session.inputs['Banner adUnitId']?.trim() || undefined,
                },
              }
              : {}),
        });
      }
      if (!isCurrent()) return;
      const failedChecks = result.checks.filter(check => check.tone === 'fail');
      if (failedChecks.length > 0) {
        const failureItems = failedChecks.map(check => {
          const detail = `${say(check.label)}: ${say(check.value, check.vars)}`;
          return check.fix ? `${detail} (${say(check.fix, check.fixVars)})` : detail;
        });
        await runAutoAdapt(failureItems, failedChecks.map(check => check.label), revision, {
          package: { state: 'ready', target, result, remixVersion, autoFixAttempted: true },
          status: { tone: 'error', key: '{count} check(s) failed', vars: { count: failedChecks.length } },
        });
        return;
      }
      update(artifactId, { package: { state: 'ready', target, result, remixVersion, autoFixAttempted: !allowAutoFix }, status: WAITING });
      return result;
    } catch (error) {
      if (!isCurrent()) return;
      const message = error instanceof Error ? error.message : String(error);
      update(artifactId, {
        package: { state: 'failed', target, error: message, autoFixAttempted: !allowAutoFix },
        status: { tone: 'error', key: 'Could not build the package' },
      });
    }
  },
  async packageForDownload(artifactId: string): Promise<GamePackageResult | undefined> {
    const session = sessions.get(artifactId);
    const pkg = session?.package;
    if (!session || pkg?.state !== 'ready') return;
    const submission = captureChatSubmission();
    try {
      await resolveRemixOutputRevision(session.gameId, session.revision);
    } catch (error) {
      if (sessions.get(artifactId)?.package === pkg) update(artifactId, {
        package: { state: 'failed', target: pkg.target, error: error instanceof Error ? error.message : String(error) },
      });
      return;
    }
    if (sessions.get(artifactId)?.package !== pkg) return;
    if (pkg.remixVersion === getCopySyncedVersion(session.gameId)) return pkg.result;
    return gamePublishActions.buildPackage(artifactId, undefined, submission);
  },
  /** Navigates to any unlocked step (preserving progress, inputs, and clean built packages). */
  editStep(artifactId: string, stepIndex: number) {
    const session = sessions.get(artifactId);
    const platform = sessionPublishPlatform(session);
    if (!session || !platform || platform.id === 'wechat') return;
    if (stepIndex < 0 || stepIndex >= platform.steps.length) return;
    if (stepIndex > session.maxStepIndex) return;
    cancelAutoFix(artifactId);
    bumpPlatformRun(artifactId);
    const step = platform.steps[stepIndex];
    const hasCleanPackage = isCleanPackage(session.package);
    const targetHasCleanPackage = hasCleanPackage && session.package?.target === step.packageTarget;
    update(artifactId, {
      view: 'step',
      stepIndex,
      stepProblem: undefined,
      status: WAITING,
      ...(!hasCleanPackage ? { package: undefined } : {}),
    });
    if (step.kind === 'package' && step.packageTarget && !targetHasCleanPackage) {
      void gamePublishActions.buildPackage(artifactId);
    }
  },
  /** TapTap: the user confirmed the card's offer, so the Agent starts publishing in the conversation. */
  confirmAgentHandoff(artifactId: string) {
    const session = sessions.get(artifactId);
    if (!session || session.platformId !== 'taptap' || session.agentOffer !== 'pending') return;
    update(artifactId, { agentOffer: undefined });
    gamePublishActions.startTaptapAgent(artifactId);
  },
  /** TapTap: the user only wants to read the steps. Nothing is sent to the conversation. */
  declineAgentHandoff(artifactId: string) {
    const session = sessions.get(artifactId);
    if (!session || session.platformId !== 'taptap' || session.agentOffer !== 'pending') return;
    update(artifactId, { agentOffer: 'declined' });
  },
  /** TapTap: show the confirmation card again after the user declined it. */
  offerAgentHandoff(artifactId: string) {
    const session = sessions.get(artifactId);
    if (!session || session.platformId !== 'taptap' || session.agentOffer !== 'declined') return;
    update(artifactId, { agentOffer: 'pending' });
  },
  /**
   * TapTap: confirming the card's offer hands the whole publish to the Agent in the game's conversation (a new one when the
   * game has none). The Agent follows skills/openmotion-game/references/taptap-h5-publish.md with TapTap's official
   * CLI: installs it, sends the sign-in link, creates the game, builds and uploads the H5 package, binds it and fills
   * the store fields. Each confirmation hands off again, so a failed send can be retried by choosing
   * TapTap and confirming once more (the handoff queue reports no delivery result).
   */
  startTaptapAgent(artifactId: string) {
    if (getCachedCloudDisklessMode()) return gamePublishActions.startHostedTaptapAgent(artifactId);
    const session = sessions.get(artifactId);
    if (!session) return;
    const slug = gameSlug(session.gameTitle, session.gameId);
    const folder = taptapFolderName(slug);
    const origin = typeof location === 'undefined' ? '' : location.origin;
    const gameUrl = (resource: string) => origin + gamePublishPath(session.gameId, resource, session.revision);
    const assetReqPrefix = `taptap-${session.gameId.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 60) || 'game'}`;
    const orientation = session.orientation === 'landscape' ? '0 (landscape)' : session.orientation === 'portrait' ? '1 (portrait)' : 'unknown: ask the user or check the game';
    const landscapeShots = 'one opendesign_verify(studio="game", verifier="playtest") whose script captures 3 clearly different moments (1280 × 720 each, under 2 MB)';
    const portraitShots = 'one opendesign_verify(studio="game", verifier="playtest") whose script captures 3 clearly different moments (720 × 1280 each, under 2 MB)';
    update(artifactId, { status: { tone: 'running', key: 'The Agent is guiding you in the conversation' } });
    queueSuperAgentHandoff({
      prompt: say('Publish “{title}” to TapTap', { title: session.gameTitle }),
      hiddenInstructions: [
        `The user chose TapTap in the publish panel for “${session.gameTitle}” (game ID ${session.gameId}). Publish it on TapTap China with TapTap's official CLI, following the opendesign://workflow/game/taptap reference (opendesign_catalog(kind="workflows", action="get", id="game/taptap")) step by step.`,
        'Two paths boundary: tell the user upfront that you handle H5 packaging, screenshots, store art, ≥15 s gameplay video, and @taptap/cli uploads here—they do not need to download the right-hand panel ZIPs or re-upload them manually in the TapTap web console (manual panel downloads are only for publishing without the Agent).',
        'Choosing TapTap is the user\'s request to publish there: if taptap-cli is missing, install the official @taptap/cli automatically without asking, then check `taptap-cli auth status --offline --json` early.',
        'Fresh-link ordering & detached poller (CRITICAL): if not signed in yet, FINISH ALL LOCAL PREP FIRST (download export via HTTP GET never HEAD, build the H5 zip, run `taptap-cli materials +inspect`, shoot 3 screenshots, build 512 icon + titled 16:9 promo, generate & verify the ≥15 s gameplay video) — and ONLY AT THE VERY END, right before handing the turn to the user, run `taptap-cli auth login --no-wait --json` so the 5-minute OAuth link is 100% fresh (never generate a 5-minute link before rendering video!). Save `{device_code, expires_at_unix, interval_seconds}` and NEVER block a shell tool call waiting 5 minutes (timeout kills the poller!): either start `--device-code` truly detached (`detached: true, stdio: \'ignore\'; child.unref()`) or ask the user to reply "已授权" and run one quick `--device-code` / `auth status --json` when they reply. When sharing `verification_url`, include a 1-line tip: open in Chrome/Safari and scan with the logged-in mobile TapTap App (if OAuth sign-in fails, sign in at https://developer.taptap.cn/ first, then reopen a fresh link).',
        `Single-Checkpoint Zero-Interruption Rule (CRITICAL): do NOT pause midway during local preparation to ask scope or AI store-visual questions! Finish ALL local deliverables FIRST (${slug}-taptap.zip, \`taptap-cli materials +inspect\`, 3 real gameplay frames, 512 icon, titled 16:9 cover, ≥15 s gameplay video, plus the read-only image provider inspect), and ONLY THEN send one single consolidated checkpoint message containing: (a) the fresh 5-minute verification_url (when not already signed in), (b) the 1-line scope confirmation, and (c) the concise optional designed-screenshot offer (stating that simply confirming/authorizing proceeds immediately with the real frames and titled cover without another round-trip!).`,
        `Build the H5 package yourself: download ${gameUrl('export')} via HTTP GET only (never HEAD / curl --head), unzip it into a folder named ${folder}, delete the export's offline-play helpers (serve.mjs, Start-Mac.command, Start-Windows.bat, PLAY-README.txt) only when the game's own file list (GET ${gameUrl('files')}) does not contain them, and zip that folder as ${slug}-taptap.zip so the zip root holds only ${folder}/ with index.html directly inside. Screen orientation for the upload: ${orientation}. If the export answers 413 (the game is over 64 MiB), stop: tell the user the game is too large to package and suggest compressing large images, audio or 3D models first. Do not build a package from the raw game files instead, because it would miss library assets and keep local Studio URLs.`,
        `For a user-facing preview, use the existing game card or the Studio play URL at ${gameUrl('play/')}. If you use a temporary server to test the exported ZIP, keep that address out of the reply and report the test result instead.`,
        `Store art: build a 512 × 512 icon and a 1920 × 1080 16:9 key-art image from the game cover (${gameUrl('play/assets/cover.png')} or the cover listed by opendesign_project_read(action="get", studio="game", projectId=...)), showing only the game name cleanly with no extra slogans — never use a raw gameplay screenshot or screenshot collage as the 16:9 key art (when the cover is already titled box art such as cover.webp, keep it without drawing a duplicate title over it and verify it shows the current game name cleanly, or generate dedicated 16:9 key art distinct from the 1:1 icon); the description comes from the game metadata (zh-CN first). Note the panel's store-art ZIP also handles promo-1920x1080.jpg title rendering and packs any existing valid screenshots; if you cannot render images locally, ask the user to download the store art from the publish panel and tell you where it is.`,
        `Gameplay screenshots: TapTap needs at least 3 different ones. Take them yourself without waiting to be asked, as the reference's "Gameplay screenshots" section says: ${session.orientation === 'portrait' ? portraitShots : session.orientation === 'landscape' ? landscapeShots : `check the orientation first; landscape: ${landscapeShots}; portrait: ${portraitShots}`}. These real frames are the fallback and the source of the designed screenshots below; upload the final 3 with the other store images and fill the screenshots field.`,
        `Gameplay video (≥ 15 s): when players can download or play the game, TapTap requires a ≥ 15 s gameplay video (MP4/MOV, 15 s–30 min, short side ≥ 540 px). Unless the user already supplied a compliant video, ensure the game is ready/published and passes opendesign_verify(studio="game", projectId="${session.gameId}", verifier="validate"), then start opendesign_studio_action(studio="game", action="trailer", projectId="${session.gameId}", params={subAction:"start"}) and poll params={subAction:"status"} until ready (${gameUrl('play/trailer/trailer.mp4')}). Download it into the CLI working directory, verify duration ≥ 15 s and short side ≥ 540 px matching the game's orientation, upload with taptap-cli upload-video <file> --app-id <appId> --dev-id <devId> --scene gameplay_demo_video --dry-run / --yes, save the numeric videoId into gameplay_demo_video via app save-changes, and read assets-upload back. If trailer generation fails or the output fails duration/resolution checks, report the exact failure and guide the user to record a ≥ 15 s MP4/MOV manually and upload it via upload-video or the TapTap console.`,
        'Store visuals: in the same message where you agree the scope, recommend image generation to turn the real frames into designed store screenshots with a short selling-point caption each, plus a 16:9 key art image, as the reference\'s "Designed store screenshots with image generation" section says. Check opendesign_discover(target="providers", modality="image") first, then offer only the ways that are usable now and let the user pick (for TapTap store visuals this overrides the media Skill\'s rule of choosing the provider yourself): their own Agent (local Codex image generation, or your own image tool) on their own subscription, or OpenDesign image generation; when OpenDesign is not usable yet, still mention it with its Plus note. If only one way is usable and OpenDesign is entitled, name it in the spend question instead of asking which, as the reference\'s step 2 says. Follow TapTap\'s rules there: the unaltered real frame covers at least 50% of every screenshot, no scenes the game does not have, at most 2 pure promotional images. If the user picks OpenDesign and the account cannot generate images yet (Free, Go or signed out), say it needs OpenDesign Plus and open the sign-in/upgrade card with opendesign_present(target="workspace_surface", surface="providers", entry=...). Ask for spend approval before generating. If the user declines, publish with the raw frames.',
        'Agree the scope once (new game name and category, or the existing app ID), then dry-run and run each write without asking again. Never handle the user\'s codes or tokens, never accept TapTap agreements, never answer qualification facts and never submit for review for the user. Finish by reporting what TapTap returned and what is still missing, exactly as analyze-status returns it.',
        `For TapTap image delivery, resolve the single taptap-store-images directory to real absolute local file paths (never relative paths) and call opendesign_asset_write(action="import", sourcePath="<absolute-path-to-taptap-store-images>/<file>", requestId="<stable-per-file-id>") for each available final: screenshot-1, screenshot-2, screenshot-3 (PNG or JPEG) and promo-1920x1080.jpg — passing a distinct stable ASCII requestId per file matching /^[\\w-]{1,100}$/ (e.g. "${assetReqPrefix}-screenshot-1", "${assetReqPrefix}-screenshot-2", "${assetReqPrefix}-screenshot-3", "${assetReqPrefix}-promo"; reuse a requestId only on an identical retry of the same file). Show only the final image cards and report any missing slots. Keep input frames, intermediate renders, the upload icon and any retries out of the final reply. Do not make a collage or overview image.`,
      ].join('\n'),
      mode: 'game',
      newChat: !session.chatId,
      autoSend: true,
      // The panel may reopen outside its conversation (game library, standalone preview): go back to it.
      ...(session.chatId ? { existingChatId: session.chatId, openExistingChat: true } : {}),
      // From a standalone preview (no conversation) the new conversation is created with the game in it, so the
      // preview and the publish panel stay beside the Agent's steps.
      ...(!session.chatId && session.artifact ? { initialArtifact: { ...session.artifact, id: session.artifactId }, title: session.gameTitle } : {}),
    });
  },
  /**
   * CrazyGames: hands CrazyGames SDK v3 integration, build adaptation, and grounded English
   * submission prep (stopping before legal attestation and Submit for review) to the Agent.
   */
  async startCrazyGamesAgent(artifactId: string, options?: { focus?: 'publish' | 'sdk' }) {
    const session = sessions.get(artifactId);
    if (!session) return;
    const slug = gameSlug(session.gameTitle, session.gameId);
    const origin = typeof location === 'undefined' ? '' : location.origin;
    const submission = captureChatSubmission();
    const run = platformRuns.get(artifactId);
    let revision = remixEditRevision(session.gameId, session.revision);
    if (getCachedCloudDisklessMode() && hasUnsavedRemixChanges(session.gameId)) {
      try {
        revision = await resolveRemixOutputRevision(session.gameId, session.revision);
      } catch (error) {
        if (platformRuns.get(artifactId) === run) update(artifactId, {
          package: { state: 'failed', target: 'crazygames', error: error instanceof Error ? error.message : String(error) },
        });
        return;
      }
      if (platformRuns.get(artifactId) !== run) return;
    }
    const exportUrl = origin + gamePublishPath(session.gameId, 'export', revision);
    const orientation = session.orientation ?? 'unknown (inspect project metadata or canvas)';
    const checks = session.package?.result?.checks ?? [];
    const checkSummary = checks.map(check => `- ${say(check.label)} [${check.tone}]: ${say(check.value, check.vars)}`);
    const prompt = options?.focus === 'sdk'
      ? say('Integrate CrazyGames SDK v3 and prepare “{title}” for CrazyGames', { title: session.gameTitle })
      : say('Publish “{title}” to CrazyGames', { title: session.gameTitle });
    update(artifactId, { status: { tone: 'running', key: 'The Agent is guiding you in the conversation' } });
    queueSuperAgentHandoff({
      submission,
      prompt,
      hiddenInstructions: getCachedCloudDisklessMode() ? undefined : [
        `The user requested CrazyGames publishing assistance for “${session.gameTitle}” (game ID ${session.gameId}, orientation: ${orientation}).`,
        'Read the CrazyGames publishing & SDK v3 guide first via opendesign://workflow/game/crazygames (opendesign_catalog(kind="workflows", action="get", id="game/crazygames")).',
        `1. Inspect the project via opendesign_project_read(action="get", studio="game", projectId="${session.gameId}") and opendesign_file_read(studio="game", projectId="${session.gameId}", path=...) on index.html and primary JS entries.`,
        ...(options?.focus === 'sdk'
          ? ['- The user explicitly invoked CrazyGames SDK v3 / Full Launch integration (note: every new CrazyGames title must pass Basic Launch first where "Ads are not allowed in basic launch"; confirm whether this game already passed Basic Launch before enabling live ad calls, then wire or verify SDK v3 + cgSdk.js cleanly).']
          : ['- Official 2-Stage Launch Rule (Basic Launch FIRST for new games): every new CrazyGames title MUST pass Basic Launch first (7–21 day soft launch test; no SDK required, "Ads are not allowed in basic launch", pure HTML5 unzipped folder <= 50 MB, zero external ads or external logins). Default to the fast Basic Launch path unless the user explicitly asks for Full Launch / SDK v3 monetization or is upgrading past Basic Launch.']),
        '- When integrating CrazyGames SDK v3 for Full Launch, add https://sdk.crazygames.com/crazygames-sdk-v3.js and wire window.CrazyGames.SDK defensively: await SDK.init(), SDK.game.loadingStart()/loadingStop(), gameplayStart()/gameplayStop(), SDK.game.settings.muteAudio + addSettingsChangeListener (portal mute overrides in-game toggles), and requestAd("midgame"|"rewarded", { adStarted, adFinished, adError }) callbacks pausing gameplay and muting audio during ads, with graceful fallback when environment === "disabled" or AdBlock is active.',
        `- Keep all paths relative (no leading-slash /assets/... paths and zero unresolved /motion-api/... URLs), keep <= 1,500 files and <= 50 MB Basic (<= 64 MiB via Studio ${exportUrl}; CrazyGames Full Launch accepts up to 250 MB total externally with <= 50 MB initial load), edit via opendesign_file_write(action="write", studio="game", projectId="${session.gameId}", files=[...]), verify via opendesign_verify(studio="game", projectId="${session.gameId}", verifier="validate"|"playtest"), and restore status via opendesign_project_write(action="set_status", studio="game", projectId="${session.gameId}", status="ready").`,
        ...(checkSummary.length ? ['Current CrazyGames package inspection results:', ...checkSummary] : []),
        `2. Deliver a grounded English submission kit for ${slug}-crazygames.zip: concise English Title (<= 35 chars matching in-game title), Description, Tags, Controls, Step 3 media specs (covers: 1920 × 1080 16:9, 800 × 1200 2:3, 800 × 800 1:1; preview videos: 16:9 + 2:3 1080p, 15–20 s max, <= 50 MB, muted/zero audio, no black bars/cursor/"Play Now", opening frame matching static cover), and the 3-line "Before you submit" 6-checkbox guide.`,
        '3. Remind the user of live developer.crazygames.com/submit rules: unzip the downloaded ZIP first (/submit rejects .zip archives and requires an unzipped folder with index.html at root), fill Game name and pick Game engine = HTML5 BEFORE setting save-progress radios or checkboxes, click Play briefly in Step 2 QA preview so First gameplay start turns Yes (automatic), and review QA Results & submit personally. Never ask for passwords/tokens and never claim unverified portal actions.',
      ].join('\n'),
      mode: 'game',
      newChat: !session.chatId,
      autoSend: true,
      ...(session.chatId ? { existingChatId: session.chatId, openExistingChat: true } : {}),
      ...(!session.chatId && (getCachedCloudDisklessMode() || session.artifact) ? {
        initialArtifact: getCachedCloudDisklessMode() ? hostedPublishArtifact(session, revision) : { ...session.artifact, id: session.artifactId },
        title: session.gameTitle,
      } : {}),
      ...(getCachedCloudDisklessMode() ? { attachments: [publishGameAttachment(session, revision, 'crazygames', options?.focus === 'sdk' ? 'sdk' : 'guide')] } : {}),
    });
  },
  /** On-demand Agent help for a manual console step when the user explicitly requests assistance. */
  askAgentForHelp(artifactId: string) {
    const session = sessions.get(artifactId);
    const platform = sessionPublishPlatform(session);
    if (!session || !platform || platform.id === 'wechat') return;
    if (platform.id === 'crazygames') {
      gamePublishActions.startCrazyGamesAgent(artifactId);
      return;
    }
    const step = platform.steps[session.stepIndex];
    if (!step) return;
    const hiddenInstructions = platform.id === 'xiaohongshu'
      ? buildXiaohongshuSkillInstructions(session, {
        stepTitle: say(step.title),
        stepWhy: say(step.why),
        stepTodo: step.todo.map(item => say(item)),
        interactive: true,
      })
      : [
        `The user asked for help on step ${session.stepIndex + 1} of ${platform.steps.length} (${say(step.title)}) while publishing “${session.gameTitle}” (game ID ${session.gameId}) to ${say(platform.name)}.`,
        say(step.why),
        ...step.todo.map(item => say(item)),
        ...(step.links ?? []).map(link => `${say(link.label)}: ${link.href}`),
        'Answer concisely and practically. Do not claim platform actions you cannot verify.',
      ].join('\n');
    queueSuperAgentHandoff({
      prompt: say('Help me with “{title}” — {name}: {step}', {
        title: session.gameTitle,
        name: say(platform.name),
        step: say(step.title),
      }),
      hiddenInstructions,
      ...(getCachedCloudDisklessMode() ? {
        attachments: [publishGameAttachment(session, remixEditRevision(session.gameId, session.revision))],
        ...(!session.chatId ? { initialArtifact: hostedPublishArtifact(session, remixEditRevision(session.gameId, session.revision)), title: session.gameTitle } : {}),
      } : {}),
      mode: 'game',
      newChat: !session.chatId,
      autoSend: true,
      ...(session.chatId ? { existingChatId: session.chatId, openExistingChat: true } : {}),
    });
  },
  /** Trigger Clean-Room Original Remake (red) or surgical store compliance patch (yellow) in Super Agent. */
  async requestComplianceUpgrade(
    artifactId: string,
    mode: 'template-risk' | 'needs-compliance',
    options: { chinaStore?: boolean; reasons?: string[]; revision?: string } = {},
  ) {
    const session = sessions.get(artifactId);
    if (!session) return;
    const isTemplateRisk = mode === 'template-risk';
    const reasons = filterKnownComplianceReasons(options.reasons);
    const hasChinaReason = reasons.some(isChinaStoreComplianceReason);
    const hasTechnicalReason = reasons.some(reason => !isChinaStoreComplianceReason(reason));
    const chinaStore = Boolean(options.chinaStore) || hasChinaReason;
    const reasonText = reasons.length ? ` Detected audit reasons: ${reasons.join(', ')}.` : '';
    const reasonGuidanceLines = reasons
      .map(reason => {
        const guidance = complianceReasonGuidance(reason);
        return guidance ? `- ${reason}: ${guidance}` : null;
      })
      .filter((line): line is string => Boolean(line));
    const itemSeparator = readLocale() === 'zh-CN' ? '、' : ', ';
    const itemLabels = complianceReasonLabelKeys(reasons, 4).map(key => say(key));
    const itemsText = itemLabels.join(itemSeparator);
    const prompt = isTemplateRisk
      ? (itemsText
        ? say('Upgrade “{title}” to a store-ready original remake ({items})', { title: session.gameTitle, items: itemsText })
        : say('Upgrade “{title}” to a store-ready original remake', { title: session.gameTitle }))
      : hasChinaReason && !hasTechnicalReason
        ? (itemsText
          ? say('Add China store compliance elements to “{title}”: {items}', { title: session.gameTitle, items: itemsText })
          : say('Add China store compliance elements to “{title}”', { title: session.gameTitle }))
        : hasTechnicalReason && !hasChinaReason
          ? (itemsText
            ? say('Fix store technical issues in “{title}”: {items}', { title: session.gameTitle, items: itemsText })
            : say('Fix store technical issues in “{title}”', { title: session.gameTitle }))
          : itemsText
            ? say('Fix store compliance issues in “{title}”: {items}', { title: session.gameTitle, items: itemsText })
            : chinaStore
              ? say('Add China store compliance elements to “{title}”', { title: session.gameTitle })
              : say('Fix store technical issues in “{title}”', { title: session.gameTitle });
    // In cloud mode, Pilot drops client hiddenInstructions; carry structured compliance metadata on the attachment
    // so gateway/cloud/pilot/input.ts builds allowlisted server-side Skill & verification instructions.
    if (getCachedCloudDisklessMode()) {
      const revision = options.revision ?? remixEditRevision(session.gameId, session.revision);
      const attachment: SuperAgentResourceAttachment = {
        kind: 'game-project',
        id: session.gameId,
        title: session.gameTitle,
        ...(revision ? { versionId: revision } : {}),
        publishTarget: 'compliance',
        publishAction: isTemplateRisk ? 'remake' : 'fix',
        ...(reasons.length ? { publishChecks: reasons } : {}),
        ...(chinaStore ? { publishChinaStore: true } : {}),
      };
      queueSuperAgentHandoff({
        prompt,
        mode: 'game',
        newChat: !session.chatId,
        autoSend: true,
        attachments: [attachment],
        ...(session.chatId
          ? { existingChatId: session.chatId, openExistingChat: true }
          : { initialArtifact: hostedPublishArtifact(session, revision), title: session.gameTitle }),
      });
      return;
    }
    queueSuperAgentHandoff({
      prompt,
      hiddenInstructions: isTemplateRisk
        ? [
          `The user clicked "Upgrade to original" in the Publish panel for “${session.gameTitle}” (game ID ${session.gameId}).${reasonText}`,
          ...reasonGuidanceLines,
          'Read opendesign://workflow/game/remake (or opendesign_catalog(kind="workflows", action="get", id="game/remake")).',
          `NEVER overwrite or edit the existing project (${session.gameId}) in place: create a fresh detached clean project via opendesign_project_write(action="create", studio="game"), preserve any user-authored theme/balance edits and custom original assets, rebuild risky template/font/CDN/IP elements cleanly, capture the cover first via opendesign_studio_action(studio="game", action="capture_cover", projectId=newId), call server-side opendesign_verify(studio="game", verifier="compliance", projectId=newId, params={chinaStore:${chinaStore}}) to obtain fileDigests and write provenance.json via opendesign_file_write(action="write", studio="game", projectId=newId, files=[...]), then re-run compliance verification until passed is true and write that passing markdownReport to COMMERCIAL_AUDIT.md.`,
          'Complete ALL 5 stages end-to-end in this run — NEVER stop after Stage 1 gameplay spec or leave the new project in draft status. Finish by running opendesign_verify(studio="game", projectId=newId, verifier="validate"|"playtest"|"compliance"), calling opendesign_project_write(action="set_status", studio="game", projectId=newId, status="ready"), and presenting the new game via opendesign_present(target="artifact", studio="game", projectId=newId).',
          'State clearly that automated checks are technical pre-submission aids rather than legal advice.',
        ].join('\n')
        : [
          `The user clicked "Auto-fix" in the Publish panel for “${session.gameTitle}” (game ID ${session.gameId}).${reasonText}`,
          ...reasonGuidanceLines,
          `First call opendesign_verify(studio="game", projectId="${session.gameId}", verifier="compliance", params={triage:true, chinaStore:${chinaStore}}) to inspect the exact failing rules, file paths, and details before editing.`,
          `Perform a surgical in-place update on game ID ${session.gameId} ONLY for the reported compliance/store readiness issues.`,
          `Do NOT rewrite core gameplay and do NOT replace the creator's existing art assets. After opendesign_file_write(action="write", studio="game", projectId="${session.gameId}", files=[...]), run opendesign_verify(studio="game", projectId="${session.gameId}", verifier="validate"), re-verify via server-side opendesign_verify(studio="game", projectId="${session.gameId}", verifier="compliance", params={triage:true, chinaStore:${chinaStore}}) until passed is true with zero remaining reasons, and MUST call opendesign_project_write(action="set_status", studio="game", projectId="${session.gameId}", status="ready") so the game returns to ready status.`,
        ].join('\n'),
      mode: 'game',
      newChat: !session.chatId,
      autoSend: true,
      ...(session.chatId ? { existingChatId: session.chatId, openExistingChat: true } : {}),
      ...(!session.chatId && session.artifact ? { initialArtifact: { ...session.artifact, id: session.artifactId }, title: session.gameTitle } : {}),
    });
  },
  /**
   * WeChat Mini Game: runs completely inside the right-hand publish panel using the local
   * WeChat service (gateway/wechat-minigame.ts) and silent background porting when needed.
   */
  startWechat(artifactId: string) {
    const session = sessions.get(artifactId);
    if (!session) return;
    const run = platformRuns.get(artifactId);
    update(artifactId, {
      wechat: { status: session.wechat?.status, savedAppIds: session.wechat?.savedAppIds },
      status: WAITING,
    });
    gamePublishActions.watchWechat(artifactId);
    if (getCachedCloudDisklessMode()) {
      queueSuperAgentHandoff({
        prompt: say('Read openmotion://workflow/game/wechat and call openmotion_game_wechat with my game ID and action=status. Guide me through the current step. I will select the upload key in Studio. Ask before uploading a version and check Development versions after an uncertain upload.'),
        mode: 'game', autoSend: true, newChat: !session.chatId,
        attachments: [{ kind: 'game-project', id: session.gameId, title: session.gameTitle }],
        ...(session.chatId ? { existingChatId: session.chatId } : { initialArtifact: session.artifact, title: session.gameTitle }),
      });
      return;
    }
    void wechatClient.listCredentials().then(({ saved }) => {
      if (platformRuns.get(artifactId) !== run || sessions.get(artifactId)?.platformId !== 'wechat') return;
      patchWechat(artifactId, { savedAppIds: saved.map(item => item.appid) });
    }).catch(() => {});
  },
  setWechatStep(artifactId: string, stepIndex: number) {
    const session = sessions.get(artifactId);
    if (!session?.wechat || session.platformId !== 'wechat') return;
    if (stepIndex < 0 || stepIndex > 2) return;
    patchWechat(artifactId, { selectedStep: stepIndex, actionError: undefined, keyError: undefined });
  },
  /** Reads the progress now and every few seconds while the WeChat panel is open. */
  watchWechat(artifactId: string) {
    stopWechatPoll(artifactId);
    void gamePublishActions.refreshWechat(artifactId);
    wechatPolls.set(artifactId, setInterval(() => {
      const session = sessions.get(artifactId);
      if (!session || session.platformId !== 'wechat' || !session.open) { stopWechatPoll(artifactId); return; }
      void gamePublishActions.refreshWechat(artifactId);
    }, WECHAT_POLL_MS));
  },
  async refreshWechat(artifactId: string): Promise<void> {
    const session = sessions.get(artifactId);
    if (!session) return;
    const run = platformRuns.get(artifactId);
    try {
      const status = await wechatClient.state(session.gameId);
      if (platformRuns.get(artifactId) !== run || sessions.get(artifactId)?.platformId !== 'wechat') return;
      const busyPort = sessions.get(artifactId)?.wechat?.busyAction === 'port';
      patchWechat(artifactId, {
        status,
        error: undefined,
        ...(status.project?.portReady ? { portFailure: undefined } : {}),
      });
      const done = status.steps.filter(step => !step.later).every(step => step.status === 'done');
      update(artifactId, {
        status: done
          ? { tone: 'done', key: 'Testers can play it now' }
          : busyPort
            ? { tone: 'running', key: 'The Agent is porting the game' }
            : WAITING,
      });
    } catch (error) {
      if (platformRuns.get(artifactId) !== run) return;
      patchWechat(artifactId, { error: error instanceof Error ? error.message : String(error) });
    }
  },
  async saveWechatAppId(artifactId: string, rawAppId: string): Promise<WechatPublishStatus | null> {
    const session = sessions.get(artifactId);
    if (!session?.wechat || session.platformId !== 'wechat') return null;
    const appid = rawAppId.trim();
    const run = platformRuns.get(artifactId);
    patchWechat(artifactId, { busyAction: 'appid', actionError: undefined });
    try {
      const status = await wechatClient.setAppId(session.gameId, appid);
      if (platformRuns.get(artifactId) !== run) return null;
      patchWechat(artifactId, { status, busyAction: undefined, actionError: undefined, error: undefined });
      return status;
    } catch (error) {
      if (platformRuns.get(artifactId) !== run) return null;
      patchWechat(artifactId, { busyAction: undefined, actionError: error instanceof Error ? error.message : String(error) });
      return null;
    }
  },
  /** Sends the .key file directly to the local service; the text never enters the conversation or Agent context. */
  async saveWechatKey(artifactId: string, privateKey: string, appidOverride?: string): Promise<boolean> {
    const session = sessions.get(artifactId);
    const appid = (appidOverride?.trim() || session?.wechat?.status?.appid || '').trim();
    if (!session?.wechat || session.wechat.keySaving || !appid) return false;
    const run = platformRuns.get(artifactId);
    patchWechat(artifactId, { keySaving: true, keyError: undefined, actionError: undefined });
    try {
      if (session.wechat.status?.appid?.toLowerCase() !== appid.toLowerCase()) {
        const updated = await wechatClient.setAppId(session.gameId, appid);
        if (platformRuns.get(artifactId) !== run) return false;
        patchWechat(artifactId, { status: updated });
      }
      await wechatClient.saveKey(appid, privateKey);
      if (platformRuns.get(artifactId) !== run) return false;
      const existing = sessions.get(artifactId)?.wechat?.savedAppIds ?? [];
      const lower = appid.toLowerCase();
      patchWechat(artifactId, {
        keySaving: false,
        keyError: undefined,
        savedAppIds: existing.includes(lower) ? existing : [...existing, lower].sort(),
      });
      await gamePublishActions.refreshWechat(artifactId);
      return true;
    } catch (error) {
      if (platformRuns.get(artifactId) !== run) return false;
      patchWechat(artifactId, { keySaving: false, keyError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  async checkWechatIp(artifactId: string): Promise<boolean> {
    const session = sessions.get(artifactId);
    if (!session?.wechat || session.platformId !== 'wechat' || session.wechat.busyAction) return false;
    const run = platformRuns.get(artifactId);
    patchWechat(artifactId, { busyAction: 'ip', actionError: undefined });
    try {
      const status = await wechatClient.ipCheck(session.gameId);
      if (platformRuns.get(artifactId) !== run) return false;
      patchWechat(artifactId, { status, busyAction: undefined, actionError: undefined, error: undefined });
      return Boolean(status.ipCheck?.allowed);
    } catch (error) {
      if (platformRuns.get(artifactId) !== run) return false;
      patchWechat(artifactId, { busyAction: undefined, actionError: error instanceof Error ? error.message : String(error) });
      await gamePublishActions.refreshWechat(artifactId);
      return false;
    }
  },
  /**
   * Runs silent background Agent porting into `wechat-minigame/` without touching the user's conversation
   * or sidebar. When a run finishes with a recoverable verification issue (missing entry files, > 4 MB main
   * package, or failed smoke test), automatically performs up to 2 targeted self-repair rounds before
   * surfacing a failure card.
   */
  async portWechatGame(artifactId: string, submission = captureChatSubmission()): Promise<boolean> {
    const initial = sessions.get(artifactId);
    if (!initial?.wechat || initial.platformId !== 'wechat' || initial.wechat.busyAction) return false;
    const run = platformRuns.get(artifactId);
    const isCurrent = () => platformRuns.get(artifactId) === run && sessions.get(artifactId)?.platformId === 'wechat';
    cancelAutoFix(artifactId);
    patchWechat(artifactId, {
      busyAction: 'port',
      actionError: undefined,
      sizeWarningAccepted: undefined,
      portFailure: undefined,
      portStatusKey: undefined,
      portStatusVars: undefined,
    });
    update(artifactId, { status: { tone: 'running', key: 'The Agent is porting the game' } });

    const MAX_PORT_ATTEMPTS = 3;
    const MAX_PORT_POLLS = 150;
    let cancelled = false;
    const scope = lifetime.generation;
    let activeCleanup: (() => void) | null = null;
    autoFixCleanups.set(artifactId, () => {
      cancelled = true;
      activeCleanup?.();
    });

    const runSingleAttempt = async (session: GamePublishSession): Promise<
      | { kind: 'done' }
      | { kind: 'cancelled' }
      | { kind: 'no-agent' }
      | { kind: 'fatal'; outcome: { timedOut?: boolean; waiting?: boolean; errorMessage?: string } }
    > => {
      const started = await startBackgroundSuperAgentTask({
        submission,
        title: `${SILENT_PUBLISH_CHAT_PREFIX}wechat-port:${session.gameId}`,
        prompt: say('Port “{title}” to a WeChat Mini Game', { title: session.gameTitle }),
        hiddenInstructions: wechatPortInstructions(session),
        mode: 'game',
      });
      if (cancelled || !isCurrent()) {
        if (started.ok && scope === lifetime.generation) {
          void stopSuperAgentChat(started.chat.id).catch(() => {});
          void deleteSuperAgentChat(started.chat.id).catch(() => {});
        }
        return { kind: 'cancelled' };
      }
      if (!started.ok) return { kind: 'no-agent' };

      const tempChatId = started.chat.id;
      const untrackSilentChat = trackSilentPublishChat(tempChatId);
      return await new Promise(resolve => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        let polls = 0;
        let settled = false;
        const finishAttempt = (
          stopRunning: boolean,
          result:
            | { kind: 'done' }
            | { kind: 'cancelled' }
            | { kind: 'fatal'; outcome: { timedOut?: boolean; waiting?: boolean; errorMessage?: string } },
        ) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          activeCleanup = null;
          untrackSilentChat();
          if (scope === lifetime.generation) {
            if (stopRunning) void stopSuperAgentChat(tempChatId).catch(() => {});
            void deleteSuperAgentChat(tempChatId).catch(() => {});
          }
          resolve(result);
        };
        activeCleanup = () => finishAttempt(true, { kind: 'cancelled' });

        const poll = async () => {
          if (cancelled || !isCurrent()) { finishAttempt(true, { kind: 'cancelled' }); return; }
          polls += 1;
          try {
            const { conversation } = await getSuperAgentChat(tempChatId, { fresh: true });
            if (cancelled || !isCurrent()) { finishAttempt(true, { kind: 'cancelled' }); return; }
            if (conversation.state === 'running' && polls < MAX_PORT_POLLS) {
              timer = setTimeout(() => void poll(), AUTO_FIX_POLL_MS);
              return;
            }
            const timedOut = conversation.state === 'running' && polls >= MAX_PORT_POLLS;
            const waiting = conversation.state === 'waiting';
            const errorMessage = conversation.error
              || (conversation.state === 'failed' ? 'Agent task failed' : undefined);
            if (timedOut || waiting || errorMessage) {
              finishAttempt(timedOut || waiting, { kind: 'fatal', outcome: { timedOut, waiting, errorMessage } });
            } else {
              finishAttempt(false, { kind: 'done' });
            }
          } catch (error) {
            if (cancelled || !isCurrent()) { finishAttempt(false, { kind: 'cancelled' }); return; }
            if (polls < 3) {
              timer = setTimeout(() => void poll(), AUTO_FIX_POLL_MS);
              return;
            }
            finishAttempt(false, { kind: 'fatal', outcome: { errorMessage: error instanceof Error ? error.message : String(error) } });
          }
        };

        if (started.chat.state === 'running') {
          timer = setTimeout(() => void poll(), AUTO_FIX_POLL_MS);
        } else if (started.chat.state === 'waiting' || started.chat.state === 'failed' || started.chat.error) {
          finishAttempt(started.chat.state === 'waiting', {
            kind: 'fatal',
            outcome: {
              waiting: started.chat.state === 'waiting',
              errorMessage: started.chat.error || (started.chat.state === 'failed' ? 'Agent task failed' : undefined),
            },
          });
        } else {
          finishAttempt(false, { kind: 'done' });
        }
      });
    };

    try {
      for (let attempt = 1; attempt <= MAX_PORT_ATTEMPTS; attempt += 1) {
        const currentSession = sessions.get(artifactId);
        if (cancelled || !isCurrent() || !currentSession) return false;
        const result = await runSingleAttempt(currentSession);
        if (result.kind === 'cancelled' || cancelled || !isCurrent()) return false;
        if (result.kind === 'no-agent') {
          patchWechat(artifactId, {
            busyAction: undefined,
            portStatusKey: undefined,
            portStatusVars: undefined,
            portFailure: attempt === 1
              ? {
                  kind: 'transient',
                  reasonKey: 'No local Agent is configured to port this game.',
                  fixKey: 'Enable a local Agent in Settings, then try again.',
                }
              : diagnoseWechatPortFailure(sessions.get(artifactId)?.wechat?.status),
          });
          update(artifactId, { status: WAITING });
          return false;
        }
        await gamePublishActions.refreshWechat(artifactId);
        if (cancelled || !isCurrent()) return false;
        const latestStatus = sessions.get(artifactId)?.wechat?.status;
        if (wechatPortComplete(latestStatus)) {
          patchWechat(artifactId, {
            busyAction: undefined,
            actionError: undefined,
            portFailure: undefined,
            portStatusKey: undefined,
            portStatusVars: undefined,
          });
          update(artifactId, { status: WAITING });
          return true;
        }
        if (result.kind === 'fatal') {
          patchWechat(artifactId, {
            busyAction: undefined,
            actionError: undefined,
            portStatusKey: undefined,
            portStatusVars: undefined,
            portFailure: diagnoseWechatPortFailure(latestStatus, result.outcome),
          });
          update(artifactId, { status: WAITING });
          return false;
        }
        if (attempt < MAX_PORT_ATTEMPTS) {
          const repair = wechatAutoRepairStatus(latestStatus);
          patchWechat(artifactId, {
            portStatusKey: repair.key,
            portStatusVars: repair.vars,
          });
          continue;
        }
        patchWechat(artifactId, {
          busyAction: undefined,
          actionError: undefined,
          portStatusKey: undefined,
          portStatusVars: undefined,
          portFailure: diagnoseWechatPortFailure(latestStatus),
        });
        update(artifactId, { status: WAITING });
        return false;
      }
      return false;
    } catch (error) {
      if (!isCurrent()) return false;
      const conflict = chatConflict(error, say);
      patchWechat(artifactId, {
        busyAction: undefined,
        portStatusKey: undefined,
        portStatusVars: undefined,
        actionError: conflict,
        portFailure: conflict || error instanceof AcceptedChatOutsideScope ? undefined : diagnoseWechatPortFailure(sessions.get(artifactId)?.wechat?.status, {
          errorMessage: error instanceof Error ? error.message : String(error),
        }),
      });
      update(artifactId, { status: WAITING });
      return false;
    } finally {
      if (isCurrent()) autoFixCleanups.delete(artifactId);
    }
  },
  /** Stops an in-progress silent background WeChat porting run and cleans up its hidden task. */
  cancelWechatPort(artifactId: string) {
    const session = sessions.get(artifactId);
    if (!session?.wechat || session.platformId !== 'wechat' || session.wechat.busyAction !== 'port') return;
    cancelAutoFix(artifactId);
    patchWechat(artifactId, {
      busyAction: undefined,
      portStatusKey: undefined,
      portStatusVars: undefined,
    });
    update(artifactId, { status: WAITING });
    void gamePublishActions.refreshWechat(artifactId);
  },
  /** Lets WeChat judge the built package when only the source-size estimate is over the limit. */
  acceptWechatSizeWarning(artifactId: string) {
    const session = sessions.get(artifactId);
    if (!session?.wechat || session.platformId !== 'wechat') return;
    patchWechat(artifactId, { sizeWarningAccepted: true, portFailure: undefined });
    gamePublishActions.setWechatStep(artifactId, 2);
  },
  /** Hands off a failed WeChat Mini Game port into the user's active conversation so the user and Agent can make trade-offs together. */
  askWechatPortHelp(artifactId: string) {
    const session = sessions.get(artifactId);
    if (!session?.wechat || session.platformId !== 'wechat') return;
    const status = session.wechat.status;
    const failure = session.wechat.portFailure
      ?? (!status?.project?.portReady && status?.project?.exists ? diagnoseWechatPortFailure(status) : undefined);
    const reasonText = failure
      ? say(failure.reasonKey, failure.reasonVars)
      : session.wechat.actionError
        ? say(session.wechat.actionError)
        : say('Porting failed');
    const project = status?.project;
    const facts = project
      ? `Current wechat-minigame/ status: exists=${project.exists}, hasGameJs=${project.hasGameJs}, hasGameJson=${project.hasGameJson}, mainPackageBytes=${formatBytes(project.mainPackageBytes ?? project.totalBytes)} (limit ${formatBytes(project.mainPackageLimitBytes)}), totalBytes=${formatBytes(project.totalBytes)}${project.totalLimitBytes ? ` (limit ${formatBytes(project.totalLimitBytes)})` : ''}, portReady=${project.portReady}.`
      : 'Current wechat-minigame/ status: unavailable.';
    queueSuperAgentHandoff({
      prompt: say('Help me fix WeChat Mini Game porting for “{title}”', { title: session.gameTitle }),
      hiddenInstructions: [
        `Automatic WeChat Mini Game porting (including automatic self-repair rounds) failed for “${session.gameTitle}” (game ID ${session.gameId}).`,
        `Failure reason shown to the user: ${reasonText}`,
        facts,
        'Read the porting section of opendesign_catalog(kind="workflows", action="get", id="game/wechat"), call opendesign_publish(target="wechat_minigame", action="status", studio="game", projectId=...), and inspect the source game files and wechat-minigame/ using opendesign_file_read / opendesign_file_write (studio="game").',
        'If the game is still over WeChat\u2019s 30 MB total after non-destructive compression, offer the user these choices and let them pick before changing anything: (a) a lighter WeChat edition with lower image/audio quality, listing the largest files and their sizes; (b) a shorter WeChat edition that keeps the first levels and links to the full web game; (c) keep the full game on the web/TapTap only and skip WeChat.',
        'Explain the specific blocker concisely in plain language. If resolving it requires product trade-offs (for example, trimming or compressing large images, audio, or 3D models or moving them into subpackages to fit WeChat’s 4 MB main package / 30 MB total limits, or simplifying unsupported DOM/WebGL features), present concrete options and ask the user how they would like to proceed before making destructive asset cuts.',
        'Once resolved, ensure wechat-minigame/ passes node wechat-minigame/mock-wx-test.js and writes wechat-minigame/port-report.json with {"smokeTest":"passed",...} so the right-hand publish panel updates automatically.',
      ].join('\n'),
      mode: 'game',
      newChat: !session.chatId,
      autoSend: true,
      ...(session.chatId ? { existingChatId: session.chatId, openExistingChat: true } : {}),
    });
  },
  async createWechatPreview(artifactId: string, adUnits?: WechatAdUnitsInput): Promise<boolean> {
    const session = sessions.get(artifactId);
    if (!session?.wechat || session.platformId !== 'wechat' || session.wechat.busyAction) return false;
    const run = platformRuns.get(artifactId);
    patchWechat(artifactId, { busyAction: 'preview', actionError: undefined });
    try {
      const status = await wechatClient.preview(session.gameId, adUnits);
      if (platformRuns.get(artifactId) !== run) return false;
      patchWechat(artifactId, { status, busyAction: undefined, actionError: undefined, error: undefined });
      return Boolean(status.preview);
    } catch (error) {
      if (platformRuns.get(artifactId) !== run) return false;
      patchWechat(artifactId, { busyAction: undefined, actionError: error instanceof Error ? error.message : String(error) });
      await gamePublishActions.refreshWechat(artifactId);
      return false;
    }
  },
  async uploadWechatVersion(
    artifactId: string,
    version: string,
    desc: string,
    confirmMissing?: boolean,
    adUnits?: WechatAdUnitsInput,
  ): Promise<boolean> {
    const session = sessions.get(artifactId);
    if (!session?.wechat || session.platformId !== 'wechat' || session.wechat.busyAction) return false;
    const run = platformRuns.get(artifactId);
    patchWechat(artifactId, { busyAction: 'upload', actionError: undefined });
    try {
      const status = await wechatClient.upload(session.gameId, {
        version,
        desc,
        ...(confirmMissing ? { confirmMissing } : {}),
        ...(adUnits ?? {}),
      });
      if (platformRuns.get(artifactId) !== run) return false;
      const failedMsg = status.upload?.state === 'failed' ? status.upload.error : undefined;
      patchWechat(artifactId, { status, busyAction: undefined, actionError: failedMsg, error: undefined });
      if (status.upload?.state === 'done') {
        const latest = sessions.get(artifactId)!;
        update(artifactId, {
          published: latest.published.includes('wechat') ? latest.published : [...latest.published, 'wechat'],
        });
      }
      return status.upload?.state === 'done';
    } catch (error) {
      if (platformRuns.get(artifactId) !== run) return false;
      patchWechat(artifactId, { busyAction: undefined, actionError: error instanceof Error ? error.message : String(error) });
      await gamePublishActions.refreshWechat(artifactId);
      return false;
    }
  },
  async confirmWechatStep(artifactId: string, step: WechatConfirmStepKey): Promise<boolean> {
    const session = sessions.get(artifactId);
    if (!session?.wechat || session.platformId !== 'wechat' || session.wechat.busyAction) return false;
    const run = platformRuns.get(artifactId);
    patchWechat(artifactId, { busyAction: 'confirm', actionError: undefined });
    try {
      const status = await wechatClient.confirm(session.gameId, step);
      if (platformRuns.get(artifactId) !== run) return false;
      patchWechat(artifactId, { status, busyAction: undefined, actionError: undefined, error: undefined });
      return true;
    } catch (error) {
      if (platformRuns.get(artifactId) !== run) return false;
      patchWechat(artifactId, { busyAction: undefined, actionError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  async confirmWechatUpload(artifactId: string, present: boolean): Promise<boolean> {
    const session = sessions.get(artifactId);
    if (!session?.wechat || session.platformId !== 'wechat' || session.wechat.busyAction) return false;
    const run = platformRuns.get(artifactId);
    patchWechat(artifactId, { busyAction: 'confirm', actionError: undefined });
    try {
      const status = await wechatClient.confirmUpload(session.gameId, present);
      if (platformRuns.get(artifactId) !== run) return false;
      patchWechat(artifactId, { status, busyAction: undefined, actionError: undefined, error: undefined });
      return true;
    } catch (error) {
      if (platformRuns.get(artifactId) !== run) return false;
      patchWechat(artifactId, { busyAction: undefined, actionError: error instanceof Error ? error.message : String(error) });
      return false;
    }
  },
  /** Closes the "DevTools not installed" notice; publishing continues without it. */
  dismissDevTool(artifactId: string) {
    const session = sessions.get(artifactId);
    if (!session || session.toolCheck?.state !== 'missing') return;
    update(artifactId, { toolCheck: { ...session.toolCheck, state: 'ok' } });
  },
  /** The user finished the current step (from the panel or the conversation card). */
  completeStep(artifactId: string, from?: GamePublishStepRef) {
    const session = sessions.get(artifactId);
    if (!session || session.view === 'result' || (from && !matchesStep(session, from))) return;
    const platform = sessionPublishPlatform(session);
    if (!platform || !stepInProgress(session) || !toolReady(session)) return;
    const step = platform.steps[session.stepIndex];
    const problem = step.pick && !session.picked
      ? 'Choose one first.'
      : step.fields
        ? ((platform.id === 'openpaas' || platform.id === 'douyin-minigame') ? openpaasAdUnitsProblem(session.inputs) : storeLinkProblem(session.inputs))
        : step.kind === 'package' && session.package?.state !== 'ready' ? 'The package is not ready yet.'
          : step.kind === 'link' && !session.linkUrl ? 'Publish the OpenDesign link first.'
            : undefined;
    if (problem) { update(artifactId, { open: true, view: 'step', stepProblem: problem }); return; }
    const next = session.stepIndex + 1;
    if (next < platform.steps.length) {
      enterStep(artifactId, platform, next);
      return;
    }
    const latest = sessions.get(artifactId)!;
    update(artifactId, {
      stepIndex: platform.steps.length,
      maxStepIndex: platform.steps.length,
      view: 'result',
      published: latest.published.includes(platform.id) ? latest.published : [...latest.published, platform.id],
      status: { tone: 'done', key: 'Recorded what you did' },
    });
  },
};

export function useGamePublishSession(artifactId: string | null | undefined): GamePublishSession | undefined {
  return useSyncExternalStore(subscribe, () => (artifactId ? sessions.get(artifactId) : undefined));
}

export function gamePublishSessionFor(artifactId: string): GamePublishSession | undefined { return sessions.get(artifactId); }

registerGamePublishLifecycle({
  close: artifactId => gamePublishActions.close(artifactId),
  unbindChat: chatId => gamePublishActions.unbindChat(chatId),
  bindChatIfUnbound: (artifactId, chatId) => {
    const publish = sessions.get(artifactId);
    if (publish && !publish.chatId) gamePublishActions.bindChat(artifactId, chatId);
  },
});

/** Test helper. */
export function resetGamePublishStore() {
  for (const key of [...autoFixCleanups.keys()]) cancelAutoFix(key);
  for (const key of [...wechatPolls.keys()]) stopWechatPoll(key);
  sessions.clear();
  platformRuns.clear();
  emit();
}

/** Copies the published link and reports the real outcome. */
export async function copyGamePublishLink(
  url: string | undefined,
  notify: ((message: string, tone?: 'info' | 'error') => void) | undefined,
  t: (key: string) => string,
  accountState?: AccountSummary['state'],
) {
  if (!url) return;
  const full = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  try {
    await navigator.clipboard.writeText(full);
    notify?.(t('Link copied'));
    send('web_publish_result', {
      publish_target: 'game',
      action: 'copy_link',
      outcome: 'success',
      copied: true,
      publish_attempt_id: newTrackingId(),
      ...publishAccountAttribution(accountState),
    });
  } catch {
    notify?.(t('Could not copy the link'), 'error');
    send('web_publish_result', {
      publish_target: 'game',
      action: 'copy_link',
      outcome: 'failure',
      copied: false,
      publish_attempt_id: newTrackingId(),
      ...publishAccountAttribution(accountState),
    });
  }
}
