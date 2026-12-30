/**
 * Builds the text of one Pilot turn input (OPEND-5966).
 *
 * The input is the user's message followed by the turn's attachment list, the turn context block naming the
 * conversation's projects (OPEND-6489) and, for a new Pilot session, the summary of the earlier conversation. Instructions written for the local Agent (hidden
 * instructions, the resource manifest, browser annotations) are not forwarded: they name local tools and
 * paths that do not exist in the Pilot sandbox.
 */
import type { PilotSessionGame, PilotTurn } from './sessions.ts';
import { parseTvInteractiveSelection } from '../../../shared/tv-interactive-handoff.ts';
import { CloudTurnError } from './models.ts';
import { gamePublishPath, taptapPublishInstructions } from '../../../shared/taptap-publish.ts';
import {
  complianceReasonGuidance,
  filterKnownComplianceReasons,
  isChinaStoreComplianceReason,
} from '../../../shared/game-audit-summary.ts';
import {
  isHostedPackageTarget,
  type HostedPackageTarget,
  type PilotMediaPolicy,
  type SuperAgentArtifact,
  type SuperAgentChat,
  type SuperAgentContextTag,
  type SuperAgentMessage,
  type SuperAgentResourceAttachment,
} from '../../../shared/super-agent.ts';
import { isTvStudioArtifact } from '../../../shared/tv-studio-host.ts';
import { attachedTvProjectIds } from './attachments.ts';
import { normalizeGameplayScreenshots, parseGameplayScreenshotPath, type GameCard } from '../../../shared/game-contract.ts';
import { normalizeDesignScenario, type DesignScenarioId } from '../../../shared/design-project.ts';
import { projectMountPath, type EntryMode, type ProjectCategory, type ReferenceOwnership } from '../../../shared/agent-projects.ts';
import { catalogBrandKitId } from './attachments.ts';
import {
  composerTurnOptions,
  renderTurnContext,
  resolveTurnClarificationGuard,
  TURN_CONTEXT_MAX_REFERENCES,
  TURN_CONTEXT_MAX_SCREENSHOTS,
  type TurnContext,
  type TurnContextClarification,
  type TurnContextProject,
} from '../../../shared/agent-turn-context.ts';
import type { ChatProjectRecord } from '../../../src/contracts/agent-chat-projects.ts';
import {
  formatTvCanvasSummary,
  formatTvCanvasTurnContext,
  TV_CANVAS_CONTEXT_TAG,
  TV_CANVAS_SUMMARY_MAX_BYTES,
  type TvCanvasSummaryInput,
} from './tv-canvas-summary.ts';

export {
  formatTvCanvasSummary,
  formatTvCanvasTurnContext,
  TV_CANVAS_CONTEXT_TAG,
  TV_CANVAS_SUMMARY_MAX_BYTES,
  type TvCanvasSummaryInput,
};

export const HISTORY_TAG = 'opendesign_compacted_history';
export const PUBLISH_CONTEXT_TAG = 'opendesign_publish_context';
export const DESIGN_RUNTIME_GUIDANCE_TAG = 'opendesign_design_runtime_guidance';
export const TV_ADAPTATION_TAG = 'opendesign_tv_adaptation';

export type PilotGame = Pick<
  GameCard,
  'title' | 'description' | 'controls' | 'remixOf' | 'genre' | 'style' | 'setting' | 'orientation' | 'playableAd' | 'status' | 'updatedAt'
> & Partial<Pick<GameCard, 'cover' | 'playUrl' | 'source' | 'gameplayScreenshots' | 'selfTestVerification'>>;

/** Pilot rejects text that contains NUL characters. */
export function stripNul(text: string): string {
  return text.includes('\0') ? text.replaceAll('\0', '') : text;
}

function wrap(tag: string, body: string): string {
  return `<${tag}>\n${body}\n</${tag}>`;
}

type EntryModeContextTag = Pick<SuperAgentContextTag, 'kind'> & {
  optionKey?: string;
  label?: string;
  designScenario?: string;
  designSystemId?: string;
};
type EntryModeAttachment = Pick<SuperAgentResourceAttachment, 'kind' | 'id'>;
type EntryModeMessage = Pick<SuperAgentMessage, 'role'> & {
  mode?: SuperAgentMessage['mode'] | 'poster';
  contextTags?: readonly EntryModeContextTag[];
  attachments?: readonly EntryModeAttachment[];
};

export type EntryModeChat = Pick<SuperAgentChat, 'projectKind'> & {
  intent?: SuperAgentChat['intent'] | 'document' | 'poster';
  messages?: readonly EntryModeMessage[];
  artifacts?: readonly Pick<SuperAgentArtifact, 'kind' | 'url'>[];
  remote?: Pick<NonNullable<SuperAgentChat['remote']>, 'hasTvProject'>;
};

const FINE_GRAINED_DESIGN_MODES = new Set<EntryMode>([
  'slides',
  'document',
  'poster',
  'website',
  'visualization',
  'research',
  'brand',
]);

function normalizeIntentToEntryMode(raw: string | undefined): EntryMode | undefined {
  switch (raw?.trim().toLowerCase()) {
    case 'game':
      return 'game';
    case 'motion':
      return 'motion';
    case 'tv':
      return 'tv';
    case 'design':
      return 'design';
    case 'slides':
    case 'slide':
    case 'slide-deck':
    case 'slidedeck':
    case 'deck':
    case 'ppt':
    case 'pptx':
    case 'presentation':
      return 'slides';
    case 'document':
    case 'doc':
    case 'docs':
      return 'document';
    case 'poster':
      return 'poster';
    case 'website':
    case 'web':
      return 'website';
    case 'visualization':
      return 'visualization';
    case 'coding':
      return 'coding';
    case 'research':
      return 'research';
    case 'image':
      return 'image';
    case 'audio':
      return 'audio';
    case 'brand':
      return 'brand';
    default:
      return undefined;
  }
}

function designScenarioToEntryMode(scenario: string | undefined): EntryMode | undefined {
  switch (scenario?.trim().toLowerCase()) {
    case 'deck':
    case 'slides':
    case 'slide':
    case 'slide-deck':
    case 'slidedeck':
    case 'ppt':
    case 'pptx':
    case 'presentation':
      return 'slides';
    case 'document':
    case 'doc':
    case 'docs':
      return 'document';
    case 'poster':
      return 'poster';
    case 'prototype':
    case 'web-clone':
    case 'website':
    case 'web':
      return 'website';
    case 'mobile-app':
    case 'live-artifact':
    case 'webgl':
      return 'design';
    default:
      return undefined;
  }
}

function attachmentEntryMode(attachments: readonly EntryModeAttachment[] | undefined): EntryMode | undefined {
  if (!attachments?.length) return undefined;
  if (attachedTvProjectIds(attachments as readonly SuperAgentResourceAttachment[]).length > 0) return 'tv';
  if (attachments.some(att => att.kind === 'motion-project' || att.kind === 'motion-template')) return 'motion';
  return undefined;
}

function userMessageEntryMode(message: EntryModeMessage | undefined): EntryMode | undefined {
  if (!message || message.role !== 'user') return undefined;
  const modeTag = message.contextTags?.find(tag => tag.kind === 'mode');
  const fromScenario = designScenarioToEntryMode(modeTag?.designScenario);
  if (fromScenario) return fromScenario;
  return normalizeIntentToEntryMode(message.mode) ?? attachmentEntryMode(message.attachments);
}

function lastTaggedUserEntryMode(messages: readonly EntryModeMessage[] | undefined): EntryMode | undefined {
  if (!messages?.length) return undefined;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const resolved = userMessageEntryMode(messages[i]);
    if (resolved) return resolved;
  }
  return undefined;
}

/**
 * How the user started the conversation (studio or fine-grained composer mode).
 * Preserves fine-grained modes (`slides`, `document`, `poster`, `website`, `visualization`, `coding`, `research`,
 * `image`, `audio`, `brand`, `tv`) instead of flattening them to `super-agent` or coarse `design`.
 * Broad `'video'` intent stays neutral `'super-agent'` so L3 routes cleanly across TV, Motion, and Media.
 */
export function conversationEntryMode(chat: EntryModeChat): EntryMode {
  const kind = chat.projectKind;
  const intentMode = normalizeIntentToEntryMode(chat.intent);
  const lastUser = chat.messages ? [...chat.messages].reverse().find(item => item.role === 'user') : undefined;
  const latestTurnMode = userMessageEntryMode(lastUser);

  // A fine-grained mode selected explicitly on the current user turn takes precedence over coarse `design` or unset intent.
  if (latestTurnMode && latestTurnMode !== 'design') return latestTurnMode;

  if (kind === 'game' || kind === 'motion') return kind;
  if (kind === 'design') {
    if (intentMode && FINE_GRAINED_DESIGN_MODES.has(intentMode)) return intentMode;
    const priorTagged = lastTaggedUserEntryMode(chat.messages);
    if (priorTagged && FINE_GRAINED_DESIGN_MODES.has(priorTagged)) return priorTagged;
    return 'design';
  }

  if (intentMode === 'design') {
    const priorTagged = lastTaggedUserEntryMode(chat.messages);
    if (priorTagged && FINE_GRAINED_DESIGN_MODES.has(priorTagged)) return priorTagged;
    return 'design';
  }
  if (intentMode) return intentMode;

  if ((chat.artifacts ?? []).some(artifact => isTvStudioArtifact(artifact))) return 'tv';
  if (chat.remote?.hasTvProject === true) return 'tv';

  if (latestTurnMode) return latestTurnMode;
  return lastTaggedUserEntryMode(chat.messages) ?? 'super-agent';
}

/**
 * Determines whether a cloud Pilot conversation belongs to TV Studio across all 4 entry paths:
 * 1. Explicit TV entry mode (`/studios/tv` launch or `mode: 'tv'`),
 * 2. Attached `tv-project` resource in the current or prior user messages,
 * 3. Active/recorded TV canvas artifact on the conversation,
 * 4. Persisted `chat.remote.hasTvProject` marker set when a `studio="tv"` write tool succeeds mid-turn.
 */
export function isTvPilotConversation(
  chat: EntryModeChat,
  extraAttachments?: readonly SuperAgentResourceAttachment[],
): boolean {
  if (hasTvCanvasProject(chat, extraAttachments)) return true;
  if (conversationEntryMode(chat) === 'tv') return true;
  return false;
}

/**
 * True when the conversation already has a concrete TV Studio project/canvas context
 * (persisted `hasTvProject`, attached `tv-project`, or recorded TV canvas artifact) —
 * distinguishing active TV canvas production sessions from brand-new TV-mode chats
 * asking for a single standalone audio/reference asset before any canvas exists (OPEND-8432).
 */
export function hasTvCanvasProject(
  chat: EntryModeChat,
  extraAttachments?: readonly SuperAgentResourceAttachment[],
): boolean {
  if (chat.remote?.hasTvProject === true) return true;
  if (extraAttachments && attachedTvProjectIds(extraAttachments).length > 0) return true;
  if ((chat.artifacts ?? []).some(artifact => isTvStudioArtifact(artifact))) return true;
  if ((chat.messages ?? []).some(msg =>
    msg.role === 'user' && attachedTvProjectIds(msg.attachments as readonly SuperAgentResourceAttachment[] | undefined).length > 0)) {
    return true;
  }
  return false;
}

/**
 * Tighten-only paid-media policy guard for TV Studio conversations:
 * downgrades `'auto'` to `'ask'` so paid media generation always requires human confirmation,
 * while strictly preserving `'forbid'` (highest precedence) and leaving non-TV conversations untouched.
 */
export function tightenMediaPolicyForTv(
  policy: PilotMediaPolicy,
  isTv: boolean,
): PilotMediaPolicy {
  if (isTv && policy.mode === 'auto') {
    return { version: 1, mode: 'ask' };
  }
  return policy;
}

/** The composer options the user sent with this turn's message (genre, style, layout and the like). */
export function turnOptions(turn: PilotTurn): SuperAgentContextTag[] {
  const message = turn.chat.messages.find(item => item.role === 'user' && item.id === turn.turnUserMessageId);
  const options = composerTurnOptions(message);
  const selection = message?.mode === 'tv' && parseTvInteractiveSelection(message.hiddenInstructions);
  if (!selection) return options;

  // An entry point is a default, not a request to start a project. Prefer the composer's own ratio tag.
  options.unshift({ kind: 'param', optionKey: 'tvScenario', label: 'interactive-drama', source: 'default' });
  if (selection.aspectRatio && !options.some(tag => tag.optionKey === 'tvAspectRatio')) {
    options.push({ kind: 'param', optionKey: 'tvAspectRatio', label: selection.aspectRatio, source: selection.aspectRatioSource ?? 'default' });
  }
  return options;
}

/** One conversation project as the turn context lists it; `game` is its card, when it could be read. */
export type PilotContextProject = {
  record: ChatProjectRecord;
  game?: PilotGame;
  /** Optional display title for non-game projects (Design / Motion). */
  title?: string;
  /** Design scenario (`slides | document | poster | prototype` or Studio scenario ID like `deck` / `document` / `poster` / `image`). */
  scenario?: string;
  /** Explicit reference ownership for read-only (`access === 'ro'`) mounts. */
  ownership?: ReferenceOwnership;
  /** Optional lifecycle status for non-game projects. */
  status?: string;
  /** Optional description for non-game projects. */
  description?: string;
};

const GAME_PLAY_ASSET_URL_RE = /^\/(?:motion-api|cloud-api|api)\/games\/[^/]+\/play\/(?:\.publication\/[^/]+\/)?(assets\/[^?#]+)$/;

/** Map a Design Studio scenario or L4 category name to a Design `ProjectCategory` value. */
export function resolveDesignProjectCategory(
  scenario: string | undefined,
): Extract<ProjectCategory, 'slides' | 'document' | 'poster' | 'prototype'> {
  const normalized = scenario?.trim().toLowerCase();
  if (
    normalized === 'slides'
    || normalized === 'slide'
    || normalized === 'slide-deck'
    || normalized === 'slidedeck'
    || normalized === 'deck'
    || normalized === 'ppt'
    || normalized === 'pptx'
    || normalized === 'presentation'
  ) return 'slides';
  if (normalized === 'document' || normalized === 'doc' || normalized === 'docs') return 'document';
  if (normalized === 'poster' || normalized === 'image' || normalized === 'design-image') return 'poster';
  return 'prototype';
}

function projectCategory({ record, scenario }: PilotContextProject): ProjectCategory {
  if (record.studio === 'design') return resolveDesignProjectCategory(scenario ?? (record as { scenario?: string }).scenario);
  return record.studio;
}

function referenceOwnership({ record, game, ownership }: PilotContextProject): ReferenceOwnership {
  if (ownership === 'owned' || ownership === 'public_snapshot') return ownership;
  const recorded = (record as { ownership?: unknown }).ownership;
  if (recorded === 'owned' || recorded === 'public_snapshot') return recorded;
  if (game?.source && game.source !== 'mine') return 'public_snapshot';
  return 'owned';
}

/** Extract a safe project-relative `assets/...` path from either a raw relative cover or a Studio `/play/` cover URL. */
function relativeGameCoverPath(game: PilotGame | undefined): string | null {
  const raw = game?.cover;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const direct = parseGameplayScreenshotPath(raw);
  if (direct) return direct;
  if (typeof game?.playUrl === 'string' && game.playUrl.includes('/play/')) {
    const base = game.playUrl.replace(/index\.html(?:[?#].*)?$/, '');
    if (base && raw.startsWith(base)) {
      const stripped = parseGameplayScreenshotPath(raw.slice(base.length).replace(/[?#].*$/, ''));
      if (stripped) return stripped;
    }
  }
  const match = GAME_PLAY_ASSET_URL_RE.exec(raw.trim());
  return match ? parseGameplayScreenshotPath(match[1]) : null;
}

function projectScreenshots(game: PilotGame | undefined): string[] {
  if (!game) return [];
  const cover = relativeGameCoverPath(game);
  const candidates = [...(cover ? [cover] : []), ...(game.gameplayScreenshots ?? [])];
  if (!candidates.length) return [];
  return normalizeGameplayScreenshots(candidates).slice(0, TURN_CONTEXT_MAX_SCREENSHOTS);
}

function contextProject(item: PilotContextProject): TurnContextProject {
  const { record, game } = item;
  const screenshots = projectScreenshots(game);
  const status = game?.status ?? item.status;
  const description = game?.description ?? item.description;
  return {
    studio: record.studio,
    category: projectCategory(item),
    id: record.projectId,
    title: game?.title || item.title || record.projectId,
    ...(record.shelfProjectId
      ? {
          mount: {
            path: projectMountPath(record.projectId, record.access),
            writable: record.access === 'rw',
            ...(record.access === 'ro' ? { ownership: referenceOwnership(item) } : {}),
          },
        }
      : {}),
    ...(status ? { status } : {}),
    ...(game?.selfTestVerification?.outcome ? { selfTest: game.selfTestVerification.outcome } : {}),
    ...(game?.controls ? { controls: game.controls } : {}),
    ...(screenshots.length ? { screenshots } : {}),
    ...(description ? { description } : {}),
  };
}

/**
 * Resolves the optional L4 `<clarification>` guard for a cloud Pilot turn.
 * Emits `forbid` on evals, failFastOnApproval, hard-locked direct turns, coding, publish turns,
 * active/referenced projects, attachments, compaction, or follow-up turns;
 * emits `no_card` when the client cannot render Choice Cards (with no hard-forbid lock);
 * omits the tag (`undefined`) on card-capable Turn 1.
 */
export function resolveCloudTurnClarification(
  turn: PilotTurn,
  options: {
    hasActiveOrReferencedProjects: boolean;
    hasAttachments: boolean;
    hasPublishSelection: boolean;
    hasCompactedHistory?: boolean;
    failFastOnApproval?: boolean;
    supportsChoiceCard?: boolean;
  },
): TurnContextClarification | undefined {
  const messages = turn.chat.messages;
  const turnIdx = turn.turnUserMessageId
    ? messages.findIndex(item => item.role === 'user' && item.id === turn.turnUserMessageId)
    : -1;
  const turnUserMessage = turnIdx >= 0
    ? messages[turnIdx]
    : [...messages].reverse().find(item => item.role === 'user');
  const priorMessages = turnIdx >= 0
    ? messages.slice(0, turnIdx)
    : messages.slice(0, Math.max(0, messages.length - 1));
  const isDirectTrack =
    turnUserMessage?.clarification === 'forbid'
    || (
      turnUserMessage?.clarification !== 'no_card'
      && (
        turnUserMessage?.interactionTrack === 'direct'
        || (!turnUserMessage?.interactionTrack && turn.chat.interactionTrack === 'direct')
      )
    );
  const supportsChoiceCard =
    options.supportsChoiceCard !== undefined
      ? options.supportsChoiceCard
      : turnUserMessage?.supportsChoiceCard === true
        && turnUserMessage?.interactionTrack === 'creative-align';
  return resolveTurnClarificationGuard({
    isEval: Boolean(turn.chat.remote?.evalSkillsVersion || turn.chat.remote?.evalMode),
    failFastOnApproval: Boolean(options.failFastOnApproval),
    isDirectTrack,
    isCoding: turn.chat.intent === 'coding' || turnUserMessage?.mode === 'coding',
    isPublishTurn: options.hasPublishSelection,
    hasActiveOrReferencedProjects: options.hasActiveOrReferencedProjects,
    hasAttachments: options.hasAttachments,
    hasCompactedHistory: Boolean(options.hasCompactedHistory || turn.chat.compactedSummary?.trim()),
    isFollowUpTurn: priorMessages.some(item => item.role === 'assistant' || item.role === 'user'),
    supportsChoiceCard,
  });
}

/**
 * The `<opendesign_turn_context>` block of one turn: the active project, then the other projects of the
 * conversation, which the block lists by ID.
 */
export function formatTurnContext(
  entryMode: EntryMode,
  active: PilotContextProject | undefined,
  others: readonly PilotContextProject[],
  options: readonly SuperAgentContextTag[] = [],
  clarification?: TurnContextClarification,
  /** The sandbox folder of the conversation's outputs project and how it is mounted (OPEND-6755). */
  outputs?: TurnContext['outputs'],
): string {
  return renderTurnContext({
    entryMode,
    ...(clarification ? { clarification } : {}),
    ...(options.length ? { options } : {}),
    ...(outputs ? { outputs } : {}),
    ...(active ? { active: contextProject(active) } : {}),
    references: others.slice(0, TURN_CONTEXT_MAX_REFERENCES).map(contextProject),
  });
}

/** Read the selection from this user message only. A publish turn has one selected game. */
export function publishTurnAttachment(turn: PilotTurn) {
  const attachments = turn.chat.messages.find(item => item.role === 'user' && item.id === turn.turnUserMessageId)?.attachments;
  const selections = attachments?.filter(item => item.publishTarget !== undefined);
  if (!selections?.length) return undefined;
  if (selections.length !== 1 || selections[0].kind !== 'game-project') throw invalidPublishSelection();
  return selections[0];
}

function invalidPublishSelection() {
  return new CloudTurnError(409, 'publish_selection_mismatch', 'Reopen Publish on the selected game and try again.');
}

const channelGuides: Record<HostedPackageTarget, { file: string; guidance: string }> = {
  crazygames: {
    file: 'crazygames.md',
    guidance: 'Start new games with ad-free Basic Launch. Studio builds the ZIP. The user tests it in CrazyGames QA Tool, unzips it and uploads the folder with index.html at the root in the Developer Portal, then submits for review.',
  },
  xiaohongshu: {
    file: 'xiaohongshu-minitool.md',
    guidance: 'Check offline local assets, Chrome 61 / ES2017 code, externalized scripts, allowed file types and the 8 MB ZIP limit. Studio builds the ES2017 package. The user uploads it to Builder Hub, tests on a device and submits for review.',
  },
  openpaas: {
    file: 'openpaas-runtime3.md',
    guidance: 'Keep the Runtime 3 CommonJS port under openpaas-minigame/. Load ./openpaas-ads-bridge.js first in main.js. Run mock-sud-test.js before recording a successful port-report.json. Studio supplies the generated bridge and ad configuration. The user configures ad units in Studio, signs the package in PinK, uploads it in the OpenPaaS console, tests via HelloPinK and submits for review.',
  },
  playgama: {
    file: 'playgama.md',
    guidance: 'Check root index.html, relative ASCII asset paths and semantic ad placements. Studio injects Playgama Bridge SDK v2 and playgama-bridge-config.json. The user uploads the ZIP, verifies ads and pause/mute behavior in Playgama QA Tool and submits in the developer console.',
  },
};

const packageChecks = ['Entry', 'Zip entry layout', 'Package size', 'File count', 'File names', 'Pure-ASCII filenames',
  'Relative paths', 'Local files', 'External resources', 'Dynamic code', 'ES modules', 'ES2017', 'Inline event handlers',
  'Inline scripts', 'Cold start size', 'Text budget', 'Uncompressed size', 'Unsupported files', 'Playgama Bridge SDK',
  'Runtime 3 entry', 'OpenPaaS Ads bridge', 'CrazyGames SDK v3'];

/** Build instructions from the hosted channel contract and verified mount. Browser-authored prompts never enter it. */
export async function pilotPublishInstructions(
  selection: SuperAgentResourceAttachment | undefined, game: PilotSessionGame | undefined,
  origin: string | undefined, orientation: PilotGame['orientation'], readRevision?: (projectId: string) => Promise<string | undefined>,
) {
  if (!selection) return undefined;
  const { id, publishTarget: target, publishAction: action, versionId: revision } = selection;
  if (game?.gameId !== id || (revision !== undefined &&
    (typeof revision !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(revision)))) throw invalidPublishSelection();
  if (target === 'taptap' && action === undefined && origin) return taptapPublishInstructions(id, origin, revision, orientation);
  if (target === 'compliance') {
    if (!game.shelfProjectId || (action !== 'fix' && action !== 'remake')) throw invalidPublishSelection();
    if (revision && await readRevision?.(game.shelfProjectId).catch(() => undefined) !== revision) {
      throw new CloudTurnError(409, 'publish_revision_changed', 'The selected revision is no longer current or could not be verified. Open the current game revision before requesting edits.');
    }
    const reasons = filterKnownComplianceReasons(selection.publishChecks);
    const chinaStore = selection.publishChinaStore === true || reasons.some(isChinaStoreComplianceReason);
    const guidanceLines = reasons
      .map(reason => {
        const guidance = complianceReasonGuidance(reason);
        return guidance ? `- ${reason}: ${guidance}` : null;
      })
      .filter((line): line is string => Boolean(line));
    if (action === 'fix') {
      return [
        `Use the game Skill reference references/game-original-remake.md (Audit-first triage Yellow path) to perform a surgical in-place compliance fix on game ${id}${revision ? ` at revision ${revision}` : ''}.`,
        `Compliance audit scope: chinaStore=${chinaStore ? 'true' : 'false'}.`,
        ...(reasons.length
          ? [`Studio compliance audit flagged these specific rules: ${reasons.join(', ')}.`, ...guidanceLines]
          : []),
        `First call opendesign_verify(studio="game", projectId="${id}", verifier="compliance", params={triage:true, chinaStore:${chinaStore}}) to inspect the exact failing rules, file paths, and details before editing.`,
        'Edit ONLY the mounted game files required to resolve those failing findings. Do NOT rewrite core gameplay and do NOT replace the creator’s working art assets.',
        `After editing, run opendesign_verify(studio="game", projectId="${id}", verifier="validate") AND re-run opendesign_verify(studio="game", projectId="${id}", verifier="compliance", params={triage:true, chinaStore:${chinaStore}}) until passed is true with zero remaining reasons.`,
        `Then call opendesign_project_write(action="set_status", studio="game", projectId="${id}", status="ready") and reply with the updated revision, passed status, and remaining reasons.`,
      ].join('\n');
    }
    return [
      `Use the game Skill reference references/game-original-remake.md for a Clean-Room Original Remake based on game ${id}${revision ? ` at revision ${revision}` : ''}.`,
      `Compliance audit scope: chinaStore=${chinaStore ? 'true' : 'false'}.`,
      ...(reasons.length
        ? [`Studio compliance audit flagged these risks: ${reasons.join(', ')}.`, ...guidanceLines]
        : []),
      `NEVER overwrite or edit game ${id} in place: treat it as read-only reference, create a fresh detached clean project via opendesign_project_write(action="create", studio="game", requestId=..., title=..., prompt=...) copying zero template files, and preserve any intentional user theme/balance edits and original user-uploaded assets.`,
      `Complete all 5 stages end-to-end in this run: author decoupled clean code and original art/audio in the new project's mounted directory, save assets/cover.png and call opendesign_studio_action(studio="game", projectId=newId, action="capture_cover") BEFORE finalizing provenance, call opendesign_verify(studio="game", projectId=newId, verifier="compliance", params={chinaStore:${chinaStore}}) to obtain server fileDigests (covering assets/cover.png) and write provenance.json, then re-run opendesign_verify(studio="game", projectId=newId, verifier="compliance", params={chinaStore:${chinaStore}}) until passed is true (zero skipped pillars), write that passing markdownReport to COMMERCIAL_AUDIT.md, run opendesign_verify(studio="game", projectId=newId, verifier="validate"), and set status to ready via opendesign_project_write(action="set_status", studio="game", projectId=newId, status="ready").`,
      'State clearly that automated compliance checks are technical pre-submission aids rather than legal advice.',
    ].join('\n');
  }
  if (!game.shelfProjectId || !isHostedPackageTarget(target) || !(action === 'fix' || (target === 'crazygames' && (action === 'guide' || action === 'sdk')))) {
    throw invalidPublishSelection();
  }
  if (revision && action !== 'guide' && await readRevision?.(game.shelfProjectId).catch(() => undefined) !== revision) {
    throw new CloudTurnError(409, 'publish_revision_changed', 'The selected revision is no longer current or could not be verified. Open the current game revision before requesting edits.');
  }
  const guide = channelGuides[target];
  const reported = selection.publishChecks;
  const checks = Array.isArray(reported) ? packageChecks.filter(label => reported.includes(label)) : [];
  return [
    `Use the publish Skill reference references/${guide.file} for the selected game ${id}${revision ? ` at revision ${revision}` : ''}.`,
    ...(origin ? [`Selected preview: ${origin}${gamePublishPath(id, 'play/', revision)}. Inspect this revision for the handoff.`] : []),
    action === 'guide' ? 'Explain the manual submission steps for this selected build. Keep the game files as they are.'
      : action === 'sdk' ? 'The user requested CrazyGames SDK v3 integration. Confirm Basic Launch has passed before enabling live ads. For Full Launch wire SDK.init(), loading and gameplay events, platform mute and ad callbacks with a graceful fallback.'
      : 'Inspect the mounted source and fix reproducible package blockers while preserving gameplay and original assets.',
    ...(action === 'fix' && checks.length ? [`Studio flagged these checks: ${checks.join(', ')}. Verify them against the game files.`] : []),
    guide.guidance,
    ...(action !== 'guide' ? ['Edit only the selected game in its mounted directory. Verify the edits with the available game validation and playtest tools. Studio packages the resulting revision.'] : []),
    'Use the mounted Skill and the tools listed for this turn. If a package or platform check is unavailable, name it and give the user the corresponding Studio download and manual console step. Leave account access, external uploads and submission to the user.',
  ].join('\n');
}

const DESIGN_ENTRY_MODES = new Set<EntryMode>(['design', 'slides', 'document', 'poster', 'website', 'visualization']);
const SANDBOX_HYGIENE_ENTRY_MODES = new Set<EntryMode>(['image', 'audio', 'motion', 'brand']);

const QUERY_OVER_MANUAL_MODE_AND_IMAGE_ROUTE_RULE =
  '- **Query Discovery > manual composer selection & `image` dual-route boundary (OPEND-8685)**: Pre-selected GUI mode/scenario chips (`<entry_mode>`, `<option key="mode">`, `<option key="designScenario">`) are default priors only—an explicit deliverable category in the user\'s prompt ALWAYS overrides them (never lock or overwrite the prompt\'s deliverable type with a pre-selected `design` / `prototype` chip). Respect the strict **`image` dual-route boundary**: when the user asks for a standalone poster, cover, key visual, illustration, or image (e.g. magazine promo poster, product visual, store cover) WITHOUT explicitly requesting editable HTML/SVG source or a web page, follow the **media image route**—call `opendesign_capability_run(capabilityId="text-to-image")` directly into `/workspace/projects/_outputs/assets/<ascii-name>`, index via `opendesign_asset_write(action="import", params={ source: "conversation_outputs", path: "assets/<ascii-name>" })`, and present via `opendesign_present(target="artifact", assetId=...)` (NEVER create a `studio="design"` HTML project / `index.html` or wrap the generated image in an HTML frame). Only create an editable HTML/SVG poster project (`scenario="poster"`) when the user explicitly requests editable HTML/SVG source code or interactive web layout.';

export const CAPABILITY_RUN_SCHEMA_RULE =
  'Omit optional quality or use only a value published for this model by discovery. If validation allows only low or medium, never retry high. ' +
  'Check reference_images for the chosen capability. When shot-image or text-to-image has a zero limit, omit images or use image-edit within its live limit. ' +
  'Choose a single published output pair for the exact operation (generation vs edit). Never mix independent ratio and resolution lists. If unsure omit sizing. ' +
  'After a pre-submit validation rejection, follow the error over stale discovery, correct the input at most once, then stop and report the legal options. Never repeat rejected parameters. ' +
  'For `opendesign_capability_run`, inspect `opendesign_discover(target="models", action="describe", model=<modelId>)` first and pass ONLY exact model IDs, parameter keys, and enum values returned verbatim by `opendesign_discover` (never guess unverified aliases, unlisted `aspect_ratio` values, or guessed pixel strings; when passing `parameters.output`, use ONLY an exact published `{ aspect_ratio, resolution }` combination listed by `opendesign_discover`); when passing `reference_images`, use an edit/reference capability such as `image-edit` (or `image-blend` / `image-to-video`) rather than `text-to-image`; for `sound-effects` and `music`, pass the non-empty description in top-level `prompt` (never inside `parameters.text`); put ALL model-specific options (`aspect_ratio`, `size`, `output`, `resolution`, `duration`, `format`, etc.) INSIDE `parameters: { ... }` (NEVER as top-level fields, and never pass `params`, `note`, `output_name`, `output_format`, or `projectId` at top-level; if ≥ 2 writable projects are mounted, qualify `filename` as `"projects/<projectId>/assets/<name>"`), keep `model` at top-level (NOT inside `parameters`), and inside `parameters` treat `size`, `output`, and `aspect_ratio`+`resolution` as strictly mutually exclusive (choose ONLY ONE sizing form). Use paid raster generation for key visuals and artwork requested by the brief; prefer crisp inline SVG/CSS for UI icons, badges, and decorative chrome rather than generating unnecessary raster jobs.';

export const MOTION_MCP_SCHEMA_RULE =
  'For `studio="motion"`, `opendesign_project_write(action="create")` requires `requestId`, `title`, and `requirements` and forbids `projectId`; `opendesign_file_write(action="write", studio="motion", projectId=...)` ALWAYS requires `action`, `projectId` (cloud defaults `studio="motion"`), `expectedRevision`, and `expectedVersionId` for optimistic locking; `requestId` is auto-synthesized when omitted on `opendesign_file_write` and `opendesign_studio_action(action="export")` `request` calls, preserved when explicitly passed (never reuse manual labels across distinct edits or exports), and required for `export` `cancel`; `opendesign_project_read` always requires `action` (`"list"|"get"|"versions"`); cloud Motion projects are NOT mounted on `/workspace/` disk (never call `edit` on Motion files); `opendesign_asset_write` paths MUST start with `assets/` (e.g. `assets/clip.mp4`); `opendesign_catalog(kind="craft")` belongs only to `studio="design"`; run `lint` before calling `opendesign_studio_action(studio="motion", action="export")` and avoid redundant back-to-back cloud MP4 re-exports; poll `opendesign_project_read(studio="motion", action="get", projectId=..., exportJobId=...)` concisely without long `bash sleep` + `ffmpeg` frame-extract loops, and call `opendesign_present(target="artifact", studio="motion", projectId=...)` once export completes cleanly.';

const WEB_LOOKUP_RULE =
  'For web searches, factual Q&A and ordinary URL questions, never use `bash` or scripts to search, fetch or crawl external URLs. ' +
  'For requested searches or necessary fact checks, use only `opendesign_web_search` (at most 2 calls per turn, 0 if absent or web access is forbidden). Use short entity names. ' +
  'On error or unavailability, stop immediately without retrying. Answer when evidence suffices. Only if the first hits are off-topic or just background, refine the short query once, then stop. ' +
  'For verification or sources, state only facts directly supported by this turn\'s snippets, each with `[title](url)`. Preserve disagreements. Mark missing details unverified this turn. Never fill gaps from memory. ' +
  'For unread URLs, say you cannot open live pages and search returns snippets only. Ask for pasted text or a screenshot. ' +
  'Never offer to open links or describe, summarize or quote unread content, layout, titles, copy, link labels or policies from memory.';

export const EXTERNAL_URL_FETCH_RULE =
  WEB_LOOKUP_RULE + ' ' +
  'External URL inspection rule: Only when network access is allowed and the user explicitly supplies a URL this turn for (a) or (b) below, run at most ONE quick `bash` probe (≤ 8s) per newly provided URL and never loop retries through proxy services (`allorigins`, `codetabs`, `corsproxy`, `dns.google`). ' +
  '(a) For web-clone or visual-inspiration URLs, if the host is unreachable, timed out, or blocked (403/429/521/522/timeout), stop probing immediately and design a complete high-craft original page inspired by the brand/brief. ' +
  '(b) For real-product marketing, ad, or e-commerce visuals (overrides default delivery pressure and `clarification: forbid`): if the user already provided a product photo or page screenshot in this conversation, ground the deliverable directly in that image and skip fetching inaccessible URLs (when the image is a webpage screenshot, extract only the real product subject—excluding browser chrome, UI buttons, and page-card layout—and compose a clean ad visual with concise headline/price/proof copy rather than recreating the webpage card); otherwise, if a product URL hits an error, rate limit (429), anti-bot/login/CAPTCHA wall, empty client-side shell, or yields only generic site/platform assets with no verifiable product photo or facts, STOP immediately without generating any substitute or generic campaign/platform artwork and without fabricating prices, specs, sales, or reviews (if the user pastes another URL, probe that new URL at most once and stop again if blocked). Reply in the user\'s language in 1–2 plain, jargon-free sentences (no HTTP codes, SPA/og:image terms, proxy explanations, or unsolicited generic-campaign offers) asking them to paste or upload a product photo or product-page screenshot (or send the product name and key selling points) so you can generate right away.';

const SANDBOX_PARALLEL_BATCH_RULE =
  'Batch independent `read` calls or independent `write` calls for distinct files cleanly when appropriate, run dependent `edit`/`bash` checks in a subsequent turn, never combine `opendesign_project_write(action="create")` with `bash` in the same parallel tool batch (dynamic mounting can collide with an active shell command with `mount_conflict`), and avoid stacking multiple slow `bash` commands in one batch.';

/**
 * Resolves the explicit Design Studio HTML scenario (`live-artifact`, `mobile-app`, `webgl`, etc.)
 * from the current turn's mode tag, falling back to the latest tagged user turn in the conversation.
 */
export function resolveTurnDesignScenario(
  chat: EntryModeChat,
  turnUserMessage?: EntryModeMessage,
): DesignScenarioId | undefined {
  const fromMessage = (msg: EntryModeMessage | undefined): DesignScenarioId | undefined => {
    if (!msg || msg.role !== 'user') return undefined;
    const modeTag = msg.contextTags?.find(tag => tag.kind === 'mode');
    return normalizeDesignScenario(modeTag?.designScenario);
  };
  const direct = fromMessage(turnUserMessage);
  if (direct) return direct;
  const messages = chat.messages;
  if (!messages?.length) return undefined;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const resolved = fromMessage(messages[i]);
    if (resolved) return resolved;
  }
  return undefined;
}

/**
 * Resolves catalog Design System IDs selected on a turn from BOTH `brand-kit` attachments
 * (`catalog:<id>` / `design-system:<id>`) and toolbar `designSystemId` composer context tags
 * (preferring the exact `designSystemId` slug, with a catalog lookup fallback for legacy label-only tags).
 */
export function resolveTurnDesignSystemIds(
  message: EntryModeMessage | undefined,
  resolveSystemId?: (raw: string) => string | undefined,
): string[] {
  if (!message) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (raw: string | undefined) => {
    const trimmed = raw?.trim();
    if (!trimmed) return;
    const resolved = resolveSystemId ? (resolveSystemId(trimmed) ?? trimmed) : trimmed;
    if (!resolved || seen.has(resolved)) return;
    seen.add(resolved);
    out.push(resolved);
  };
  for (const item of message.attachments ?? []) {
    if (item.kind !== 'brand-kit') continue;
    push(catalogBrandKitId(item.id));
  }
  for (const tag of message.contextTags ?? []) {
    if (tag.optionKey !== 'designSystemId') continue;
    if (typeof tag.designSystemId === 'string' && tag.designSystemId.trim()) {
      push(tag.designSystemId);
    } else if (typeof tag.label === 'string' && tag.label.trim()) {
      const matched = resolveSystemId?.(tag.label);
      if (matched) push(matched);
    }
  }
  return out;
}

export function pilotDesignRuntimeGuidance(params: {
  entryMode: EntryMode;
  designScenario?: DesignScenarioId;
  hasWritableDesignProject: boolean;
  hasReadOnlyDesignProject: boolean;
  hasMotionProject?: boolean;
  hasGameProject?: boolean;
  hasPublishInstructions?: boolean;
  activeDesignAccess?: 'rw' | 'ro';
  activeDesignProjectId?: string;
  activeDesignTitle?: string;
  isFollowUpTurn: boolean;
  isSlidesDeck: boolean;
  attachedTemplateIds: readonly string[];
  attachedDesignSystemIds?: readonly string[];
}): string | undefined {
  const attachedDesignSystemIds = params.attachedDesignSystemIds ?? [];
  const includeMotionRule =
    params.entryMode === 'motion'
    || params.entryMode === 'super-agent'
    || params.hasMotionProject === true;
  const motionRuleSuffix = includeMotionRule ? ` ${MOTION_MCP_SCHEMA_RULE}` : '';
  const isDesignTurn =
    DESIGN_ENTRY_MODES.has(params.entryMode)
    || Boolean(params.designScenario)
    || params.hasWritableDesignProject
    || params.hasReadOnlyDesignProject
    || params.attachedTemplateIds.length > 0
    || attachedDesignSystemIds.length > 0;
  if (!isDesignTurn && SANDBOX_HYGIENE_ENTRY_MODES.has(params.entryMode)) {
    return [
      `- **Cloud sandbox path & tools rule**: Never call \`write\` or \`read\` on \`/tmp/*\` (the harness rejects paths outside \`/workspace/...\`) and NEVER run \`mkdir\` on \`/workspace/projects/_outputs\` itself (the parent \`/workspace/projects/\` mount is read-only; \`_outputs\` only exists when listed in \`<outputs>\` — when mounted writable, save standalone media that will be indexed via \`opendesign_asset_write\` under \`/workspace/projects/_outputs/assets/<ascii-name>\` using pure-ASCII filenames, and index with \`params={ source: "conversation_outputs", path: "assets/<ascii-name>" }\` WITHOUT \`projectId\`). Whenever \`bash\` (\`ffmpeg\`, \`node -e\`, etc.) creates a temporary resized preview or extracted frame that you plan to inspect with \`read\`, save it directly inside \`/workspace/projects/_outputs/\` (or \`<mounted-project>/assets/\`), inspect it there with \`read\`, and delete the temp copy before finishing; read uploaded user reference files directly inside \`/workspace/refs/_attachments/\`. ${EXTERNAL_URL_FETCH_RULE} ${SANDBOX_PARALLEL_BATCH_RULE} Python in this sandbox does not have \`PIL\` or \`numpy\`; use \`node -e\` or \`ffmpeg\`. ${CAPABILITY_RUN_SCHEMA_RULE}${motionRuleSuffix}`,
    ].join('\n');
  }
  if (!isDesignTurn && params.entryMode === 'super-agent' && !params.hasGameProject && !params.hasPublishInstructions) {
    return [
      '- **Non-creation questions & consultation**: For greetings, capability questions, planning/scoping advice, factual Q&A or ordinary URL questions, answer directly without creating a project or running sandbox tools.',
      QUERY_OVER_MANUAL_MODE_AND_IMAGE_ROUTE_RULE,
      '- **Runtime precedence (cloud sandbox hard rule)**: This runtime guidance OVERRIDES Skill / Task Profile browser-screenshot verification loops. In this cloud sandbox, `prototype_verify` and headless `/usr/bin/chromium` routinely time out (`browserType.launch: Timeout 12000ms exceeded`) and waste 5–10 minutes. Never call `prototype_verify` or launch `/usr/bin/chromium` / Playwright / `fc-list` loops.',
      '- **When building HTML/CSS/JS deliverables (prototype, website, dashboard, slide deck, document, HTML poster, or WebGL)**: Your VERY FIRST creation call MUST be `opendesign_project_write(action="create", studio="design", requestId=<unique>, title=<concise title>, scenario=<matching scenario>)`, then write all deliverable files inside the returned `/workspace/projects/<projectId>/` mount directory and present with `opendesign_present(target="artifact", studio="design", projectId=...)`. NEVER write `index.html`, `style.css`, `app.js`, or web project files into `/workspace/projects/_outputs/`, never stop on the starter placeholder, and never frame the main deliverable via `<iframe src="./...">`. Split CSS/JS cleanly into modular `./assets/` files (avoiding bloated monolithic dumps in one tool call), make targeted `edit` fixes when needed without entering unbounded polish loops, and run **at most ONE** fast `node -e` static check (<3s) before calling `opendesign_present`. In-app Cloud Preview runs offline (strict CSP: no external CDN scripts/stylesheets/images and no `eval()`/`new Function()` — use system font stacks, inline SVG, local `./assets/...`, and vanilla JS/DOM). Keep above-the-fold elements visible (`opacity: 1`), add `[hidden] { display: none !important; }`, and for fixed-pixel 16:9 slide decks or posters never wrap `#stage` in `display: grid; place-items: center` with `transform: scale(...)` (use fluid `aspect-ratio` or `position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%) scale(...)`). For Design projects, `opendesign_project_write` ONLY supports `action="create"`.',
      `- **Cloud sandbox path & tools rule**: Never call \`write\` or \`read\` on \`/tmp/*\` (the harness rejects paths outside \`/workspace/...\`) and NEVER run \`mkdir\` on \`/workspace/projects/_outputs\` itself (when \`_outputs\` is mounted writable in \`<outputs>\`, save indexable standalone media under \`/workspace/projects/_outputs/assets/<ascii-name>\` using pure-ASCII filenames and index with \`params={ source: "conversation_outputs", path: "assets/<ascii-name>" }\` WITHOUT \`projectId\`; save temporary \`bash\`/\`ffmpeg\` inspection previews inside \`/workspace/projects/_outputs/\` or \`<mounted-project>/assets/\`, inspect with \`read\`, and delete before finishing; read uploaded files inside \`/workspace/refs/_attachments/\`). Shell is POSIX \`/bin/sh\` (no \`curl\`, no \`file\`, no \`time\`); Python has no \`PIL\` or \`numpy\` (use \`node -e\` or \`ffmpeg\`). ${EXTERNAL_URL_FETCH_RULE} ${SANDBOX_PARALLEL_BATCH_RULE} ${CAPABILITY_RUN_SCHEMA_RULE}${motionRuleSuffix} Never print raw \`/workspace/...\` sandbox paths in user-facing replies.`,
    ].join('\n');
  }
  if (!isDesignTurn && params.hasMotionProject === true && !params.hasPublishInstructions) {
    return [
      `- **Motion project runtime rule**: ${MOTION_MCP_SCHEMA_RULE}`,
    ].join('\n');
  }
  if (!isDesignTurn) return undefined;

  const isActiveReadOnly =
    params.activeDesignAccess === 'ro'
    || (params.hasReadOnlyDesignProject && !params.hasWritableDesignProject && params.activeDesignAccess !== 'rw');

  if (isActiveReadOnly) {
    const targetDesc = params.activeDesignTitle && params.activeDesignProjectId
      ? ` ("${params.activeDesignTitle}", id \`${params.activeDesignProjectId}\`)`
      : params.activeDesignProjectId
        ? ` (id \`${params.activeDesignProjectId}\`)`
        : '';
    return [
      `- **Read-only Design project (HARD GUARDRAIL)**: The targeted Design project${targetDesc} is mounted read-only (\`writable="false"\`, e.g., an imported archived project or another teammate's shared team project). NEVER attempt to overwrite it, and **NEVER fall back to editing a different writable project mounted in this conversation** unless the user explicitly names that other project. Explain clearly that this project is read-only and instruct the user to click **Fork** (or ask you to create a brand-new editable copy) before applying changes.`,
      '- **Cloud sandbox rules**: Batch independent `read` calls in one turn if inspecting multiple files, avoid stacking slow `bash` commands, and do NOT call `prototype_verify` or launch headless Chromium.',
    ].join('\n');
  }

  const targetScenario: DesignScenarioId =
    params.designScenario
    ?? (params.isSlidesDeck || params.entryMode === 'slides'
      ? 'deck'
      : params.entryMode === 'document'
        ? 'document'
        : params.entryMode === 'poster'
          ? 'poster'
          : params.entryMode === 'visualization'
            ? 'live-artifact'
            : 'prototype');
  const createCallExtras = [
    ...(params.attachedTemplateIds.length > 0 ? [`, templateId="${params.attachedTemplateIds[0]}"`] : []),
    ...(attachedDesignSystemIds.length > 0 ? [`, designSystemId="${attachedDesignSystemIds[0]}"`] : []),
  ].join('');
  const lines: string[] = [
    ...(!params.hasWritableDesignProject
      ? [
          QUERY_OVER_MANUAL_MODE_AND_IMAGE_ROUTE_RULE,
          `- **Create & mount a Design project FIRST (HARD RULE)**: 0 writable Design projects are currently mounted in this conversation. Only when the user's prompt actually calls for an HTML/CSS/JS/data deliverable (dashboard, live artifact, interactive prototype, mobile app, slide deck, document, explicitly requested editable HTML poster, website clone, or WebGL scene — NOT a standalone raster poster/cover/image or non-Design media request), your VERY FIRST creation call MUST be \`opendesign_project_write(action="create", studio="design", requestId=<unique>, title=<concise title>, scenario="${targetScenario}"${createCallExtras})\`, then write all deliverable files inside the returned \`/workspace/projects/<projectId>/\` mount directory and present with \`opendesign_present(target="artifact", studio="design", projectId=...)\`. NEVER write \`index.html\`, \`style.css\`, \`app.js\`, \`data.json\`, or web/dashboard project files into \`/workspace/projects/_outputs/\` — \`_outputs\` is ONLY for loose standalone media/temp files and produces NO preview card or Design Studio project.`,
        ]
      : []),
    '- **Runtime precedence (cloud sandbox hard rule)**: This runtime guidance OVERRIDES Skill / Task Profile browser-screenshot verification loops. In this cloud sandbox, `prototype_verify` and headless `/usr/bin/chromium` routinely time out (`browserType.launch: Timeout 12000ms exceeded`) and waste 5–10 minutes. Never call `prototype_verify`.',
    '- **Complete delivery, modular writes & offline-first preview**: Never stop right after `opendesign_project_write(action="create")` with only the starter placeholder `index.html`. Always write the main deliverable directly into root `index.html` (and split CSS/JS cleanly into modular `./assets/` files) — NEVER place the main deliverable in a sibling `poster.html`/`product-copy.html` and frame it via `<iframe src="./...">` (offline CSP blocks local `<iframe>` framing and blanks the preview). Prefer concise data-driven JS modules over sprawling monolithic dumps in a single tool call, read exact lines before making targeted `edit` patches so `oldText` matches verbatim, and once the files parse cleanly avoid unbounded polish loops before calling `opendesign_present`. In-app Cloud Preview runs offline (`connect-src \'none\'`, `script-src \'unsafe-inline\' blob:` — external CDN `<script>`, `<link rel="stylesheet">` such as `fonts.googleapis.com` / `unpkg.com`, external image URLs, AND `eval()` / `new Function()` are all blocked by CSP): use crisp system font stacks, inline SVG icons, local project files (`./assets/...`), and zero-build vanilla JS/DOM rendering only (NEVER bundle runtime-compiled template frameworks like `vue.global*.js` with `template:` strings, Babel standalone, or Handlebars, which throw `EvalError` and blank the preview). When editing an existing project, preserve its existing entry file type (e.g. `.md` or `index.html`). For Design projects, `opendesign_project_write` ONLY supports `action="create"` (never call `update`, `update_meta`, or `set_status` — edit mounted files directly and call `opendesign_present`), and never pass the `_outputs` folder ID to `opendesign_project_read`. Never print raw `/workspace/...` sandbox paths in user-facing replies.',
  ];
  if (params.attachedTemplateIds.length > 0) {
    lines.push(
      `- **Attached template ready**: Pass \`templateId="${params.attachedTemplateIds[0]}"\` directly to \`opendesign_project_write(action="create", studio="design", ...)\` — do NOT browse \`opendesign_catalog(kind="templates")\` first.`,
    );
  }
  if (attachedDesignSystemIds.length > 0) {
    lines.push(
      `- **Attached design system ready**: Pass \`designSystemId="${attachedDesignSystemIds[0]}"\` directly to \`opendesign_project_write(action="create", studio="design", ...)\` — do NOT browse \`opendesign_catalog(kind="design_systems")\` first.`,
    );
  }
  if (params.isFollowUpTurn && params.hasWritableDesignProject) {
    lines.push(
      `- **Fast follow-up edits**: For targeted edits (copy, badge, button label, color, typography, or single-section adjustments), edit mounted project files in place (batch related edits instead of 10+ tiny patch loops), never call \`write\`/\`read\`/\`edit\` on \`/tmp/*\` (once a writable project is mounted, \`/workspace/projects/_outputs/\` is read-only/moved to \`/workspace/refs/_outputs/\`, so keep any temp inspection files directly inside \`<mounted-project>/assets/\` instead of \`/workspace/projects/_outputs/\` and remove them before finishing). ${SANDBOX_PARALLEL_BATCH_RULE} Shell is POSIX \`/bin/sh\` (no \`time\` builtin, no \`curl\`, no \`file\`); Python has no \`PIL\` or \`numpy\` (use \`node -e\` or \`ffmpeg\`), run **at most ONE** quick static check (\`node -e\`, <2s — never 5–30 sequential \`bash\` loops), call \`opendesign_present\`, and finish immediately — do NOT call \`prototype_verify\` or launch headless Chromium. ${CAPABILITY_RUN_SCHEMA_RULE}${motionRuleSuffix}`,
    );
  } else {
    lines.push(
      `- **Fast static verification & sandbox hygiene (no Chromium / jsdom / bash harness loops)**: Never call \`write\` or \`read\` on \`/tmp/*\` (the harness rejects any path outside \`/workspace/...\`) and NEVER run \`mkdir\` on \`/workspace/projects/_outputs\` itself (the root \`/workspace/projects/\` mount is read-only for \`mkdir\`; \`_outputs\` only exists when mounted writable in \`<outputs>\`, where indexable standalone media MUST use pure-ASCII filenames under \`/workspace/projects/_outputs/assets/<ascii-name>\`; read uploaded/library files inside \`/workspace/refs/_attachments/\`, read-only projects inside \`/workspace/refs/<projectId>/\`, and writable project files inside \`/workspace/projects/<projectId>/\`; whenever \`bash\`/\`ffmpeg\` creates a temporary preview or extracted frame to inspect with \`read\`, save it directly inside \`/workspace/projects/_outputs/\` or \`<mounted-project>/assets/\` instead of \`/tmp/\`, inspect it there, and remove the temp copy before finishing). ${SANDBOX_PARALLEL_BATCH_RULE} Shell is POSIX \`/bin/sh\` (no bash arrays/process substitution, no \`curl\`, no \`file\`, no \`time\`); Python has no \`PIL\` or \`numpy\` (use \`node -e\` or \`ffmpeg\`, noting sandbox \`ffmpeg\` cannot decode \`.svg\` files). ${EXTERNAL_URL_FETCH_RULE} ${CAPABILITY_RUN_SCHEMA_RULE}${motionRuleSuffix} For \`studio="game"\` projects in cloud sandbox, save \`assets/cover.png\` inside the mounted project BEFORE calling \`opendesign_studio_action(studio="game", action="capture_cover")\`. Avoid submitting multiple concurrent \`image-edit\` calls referencing the same newly-generated Design project image, and avoid looping \`opendesign_job_read(action="wait_all")\` indefinitely when a media job stalls without progress — cancel stalled jobs via \`opendesign_job_write(action="cancel")\` and switch to another available model returned by \`opendesign_discover\` or clean inline SVG/CSS artwork. For standalone raster posters/covers, use \`opendesign_capability_run(capabilityId="text-to-image")\` and present the indexed raster image via \`opendesign_present(target="artifact", assetId=...)\` — NEVER wrap a standalone requested poster/image inside an HTML Design project (only deliver editable HTML posters via \`opendesign_present(target="artifact", studio="design", projectId=...)\` when the user explicitly asks for editable HTML/SVG source), NEVER launch \`/usr/bin/chromium\` or \`chromium\` to render/screenshot PNGs or run multi-pass \`_review/*.jpg\` loops, and NEVER claim PNG/PDF/PPTX files were delivered unless you indexed them via \`opendesign_asset_write(action="import", ...)\` (for a mounted project pass \`params={ projectId, path: "assets/<ascii-name>" }\`; for standalone \`_outputs\` pass \`params={ source: "conversation_outputs", path: "assets/<ascii-name>" }\` with NO \`projectId\` — pure-ASCII filenames under \`assets/\` only) AND presented them with \`opendesign_present(target="artifact", assetId=...)\`. Do NOT probe \`jsdom\`/\`playwright\`, do NOT download fonts over the network via \`bash\`, do NOT write \`/tmp/harness.js\` or fake-DOM click simulators, and do NOT run 5–20 sequential \`bash\` contrast/audit/sed loops — verify with **at most ONE** fast \`node -e\` static integrity check (<3s: every local \`<script src>\` / \`<link href>\` / \`<img src>\` exists on disk, balanced HTML/CSS braces, JS parses cleanly), call \`opendesign_present\`, and **finish immediately**. Do NOT call \`prototype_verify\` or launch \`/usr/bin/chromium\` / Playwright / \`fc-list\` loops.`,
    );
  }
  if (params.isSlidesDeck || params.entryMode === 'slides') {
    lines.push(
      '- **16:9 split-pane & paused-scripts Deck layout**: Slides are displayed in both a narrow split-pane (~760×700) and a script-paused Speaker Notes mode. NEVER wrap a fixed `1920×1080` `#stage` in `display: grid; place-items: center` with `transform-origin: center` (it pushes slides off-screen to the bottom-right). Size slides fluidly (`aspect-ratio: 16 / 9; width: min(100vw, 177.78vh); height: min(100vh, 56.25vw); margin: auto;` with `cqw`/responsive typography) OR use `position: fixed; left: 50%; top: 50%; transform-origin: center; transform: translate(-50%, -50%) scale(...)` so slides stay centered without clipping at any viewport size.',
    );
  } else {
    lines.push(
      '- **Visibility, `[hidden]` & fixed-stage Deck/Poster safety**: Keep above-the-fold and near-fold elements visible (`opacity: 1`) on initial load, always include `[hidden] { display: none !important; }` when styling banners/modals/fallbacks with `display: flex` or `grid`, and for ANY fixed-pixel 16:9 slide deck (`1920×1080`) or fixed-pixel poster (`1080×1440`, `1080×1920`, etc.), NEVER wrap the `#stage`/`.stage` in `display: grid; place-items: center` with `transform: scale(...)` (it pushes the canvas halfway off-screen — use fluid `aspect-ratio` or `position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%) scale(...)`).',
    );
  }
  return lines.join('\n');
}

export type PilotInputParts = {
  /** The user's message exactly as sent. */
  text: string;
  /** The turn's attachment list (OPEND-6095); omitted when the turn has none. */
  attachments?: string;
  /** Server-generated instructions for this publish turn. */
  publishInstructions?: string;
  /** Server-generated runtime guardrails for Design Studio turns. */
  designGuidance?: string;
  /** The turn's `<opendesign_turn_context>` block. */
  turnContext?: string;
  /** Optional compact TV canvas summary (<= 250 UTF-8 bytes); fail-open when no TV canvas is attached. */
  tvCanvas?: TvCanvasSummaryInput | string | null;
  tvAdaptation?: string;
  /** Summary of the earlier conversation; only for a new Pilot session. */
  summary?: string;
};

const utf8Encoder = new TextEncoder();

function utf8Bytes(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

export type PilotInputBlockKey =
  | 'text'
  | 'attachments'
  | 'turnContext'
  | 'tvCanvas'
  | 'tvAdaptation'
  | 'publishInstructions'
  | 'designGuidance'
  | 'summary';

export type PilotInputBlockMetrics = {
  /** Logical block key matching `PilotInputParts`. */
  key: PilotInputBlockKey;
  /** Exact UTF-8 byte length of the rendered block (including XML wrapper tags when present). */
  bytes: number;
};

export type PilotInputMetrics = {
  /** Exact UTF-8 byte length of the complete assembled payload (`blocks.join('\n\n')`). */
  totalBytes: number;
  /** Sum of UTF-8 bytes of all appended L4/context blocks excluding the user's `text` block and separators. */
  appendedBytes: number;
  /** UTF-8 bytes contributed by `\n\n` separators between assembled blocks. */
  separatorBytes: number;
  /** Per-block UTF-8 byte lengths keyed by `PilotInputBlockKey` (0 when omitted). */
  blocks: Record<PilotInputBlockKey, number>;
  /** Present blocks in exact assembly order with their rendered UTF-8 byte lengths. */
  presentBlocks: PilotInputBlockMetrics[];
};

export type BuiltPilotInput = {
  /** Complete assembled Pilot input string (identical to `buildPilotInput(parts)`). */
  input: string;
  /** Per-block and total UTF-8 byte telemetry for the assembled payload. */
  metrics: PilotInputMetrics;
};

/**
 * Assembles one Pilot turn input together with exact per-block and total UTF-8 byte telemetry
 * across all appended XML blocks (beyond `turnContext`'s own 6144 B cap).
 */
export function buildPilotInputWithMetrics({
  text,
  attachments,
  turnContext,
  tvCanvas,
  tvAdaptation,
  publishInstructions,
  designGuidance,
  summary,
}: PilotInputParts): BuiltPilotInput {
  const entries: Array<{ key: PilotInputBlockKey; content: string }> = [
    { key: 'text', content: stripNul(text) },
  ];
  const cleanAttachments = attachments ? stripNul(attachments) : '';
  if (cleanAttachments) entries.push({ key: 'attachments', content: cleanAttachments });
  const cleanTurnContext = turnContext ? stripNul(turnContext) : '';
  if (cleanTurnContext) entries.push({ key: 'turnContext', content: cleanTurnContext });
  const tvBlock = formatTvCanvasTurnContext(tvCanvas);
  if (tvBlock) entries.push({ key: 'tvCanvas', content: tvBlock });
  const cleanTvAdaptation = tvAdaptation ? stripNul(tvAdaptation) : '';
  if (cleanTvAdaptation) entries.push({ key: 'tvAdaptation', content: wrap(TV_ADAPTATION_TAG, cleanTvAdaptation) });
  const publish = stripNul(publishInstructions ?? '').trim();
  if (publish) {
    entries.push({
      key: 'publishInstructions',
      content: publish.startsWith(`<${PUBLISH_CONTEXT_TAG}>`) ? publish : wrap(PUBLISH_CONTEXT_TAG, publish),
    });
  }
  const design = stripNul(designGuidance ?? '').trim();
  if (design) {
    entries.push({
      key: 'designGuidance',
      content: design.startsWith(`<${DESIGN_RUNTIME_GUIDANCE_TAG}>`) ? design : wrap(DESIGN_RUNTIME_GUIDANCE_TAG, design),
    });
  }
  const history = stripNul(summary ?? '').trim();
  if (history) {
    entries.push({
      key: 'summary',
      content: wrap(HISTORY_TAG, `Earlier messages in this conversation were compacted into this summary:\n${history}`),
    });
  }

  const blocks: Record<PilotInputBlockKey, number> = {
    text: 0,
    attachments: 0,
    turnContext: 0,
    tvCanvas: 0,
    tvAdaptation: 0,
    publishInstructions: 0,
    designGuidance: 0,
    summary: 0,
  };
  const presentBlocks: PilotInputBlockMetrics[] = [];
  let appendedBytes = 0;

  for (const entry of entries) {
    const bytes = utf8Bytes(entry.content);
    blocks[entry.key] = bytes;
    presentBlocks.push({ key: entry.key, bytes });
    if (entry.key !== 'text') appendedBytes += bytes;
  }

  const input = entries.map(entry => entry.content).join('\n\n');
  const separatorBytes = entries.length > 1 ? (entries.length - 1) * 2 : 0;
  const totalBytes = utf8Bytes(input);

  return {
    input,
    metrics: {
      totalBytes,
      appendedBytes,
      separatorBytes,
      blocks,
      presentBlocks,
    },
  };
}

/** Measures exact per-block and total UTF-8 byte budgets for an assembled Pilot turn input. */
export function measurePilotInputBytes(parts: PilotInputParts): PilotInputMetrics {
  return buildPilotInputWithMetrics(parts).metrics;
}

/** The text sent as one Pilot input. */
export function buildPilotInput(parts: PilotInputParts): string {
  return buildPilotInputWithMetrics(parts).input;
}
