/**
 * Runs one conversation turn on Pilot, the cloud Agent service (OPEND-5966, OPEND-6092).
 *
 * Steps: (1) get the Pilot session and the conversation's game, (2) build the input, (3) record the send
 * ID in the conversation, then send, (4) read the turn's events, (5) decide when the turn is complete.
 * Step 1 is session management (`sessions.ts`). Steps 4 and 5 run together: the session's event stream is
 * shown in the conversation while Pilot's input state decides completion. A completed turn has shown every
 * event up to the input's final cursor; what the stream missed is read from the session history.
 *
 * The send ID is `og-turn:<chat ID>:<turn request ID>`. Pilot deduplicates inputs by this ID within a
 * session, so resending the same input after an uncertain result never runs it twice. The ID is written
 * to `chat.remote.activeInput` before sending and cleared only once Pilot's answer is known.
 *
 * How a turn ends is decided by Pilot's state for that input (OPEND-6093). Stop asks Pilot to cancel and the
 * turn ends on Pilot's answer. A turn whose process went away, or that could not learn whether Pilot holds its
 * input, is picked up from the recorded input and the recorded event cursor (`resumePilotTurn`). An input the
 * conversation no longer follows is cancelled before the next one is sent. Once an input ends, the recorded cursor
 * moves to its last event, so the next turn does not show its remaining events (OPEND-6671).
 *
 * Each send carries tokens for OpenGame's cloud MCP (OPEND-6188), issued for the conversation's owner, the conversation and
 * this input's request ID; which games they reach is decided by the conversation's project table (OPEND-6489): an access token Pilot hands to the Agent's MCP connection, which lasts as long as the
 * turn's grant (OPEND-6432), and a refresh token Pilot can still exchange for new ones. OpenGame accepts them only
 * while this input is the conversation's active input, and revokes them once the input is cleared.
 */
import { randomUUID } from 'node:crypto';
import { adaptationTurnGuidance } from './tv-adaptation.ts';
import { setTimeout as delay } from 'node:timers/promises';
import type { AttachmentRef, Command, ControlledInputReceipt, InputStatus, ModelSelection, Page, PilotClient } from '@powerformer-internal/pilot-sdk';
import { canonicalV2TurnId } from '../../../tracking/v2/contract.ts';
import type { CloudDataOwner } from '../../../shared/cloud-data-dir.ts';
import { PILOT_MODEL_AUTH_FAILED_MESSAGE } from '../../../shared/pilot-errors.ts';
import { SUPER_AGENT_TURN_TIMEOUT_MS, isPaidGenerationPolicy, type PilotMediaPolicy, type SuperAgentChat, type SuperAgentPilotInput } from '../../../shared/super-agent.ts';
import { withPilotFailureReason, type PilotTurnFailure } from './failure-reason.ts';
import { formatTvGuardNotice, isTvGuardStopReason, type TvGuardNoticeKind, type TvGuardStopReason } from './tv-policy.ts';
import { evaluateBlockedSocialVideoTurn, type BlockedSocialVideoTurnAttachment, type BlockedSocialVideoTurnMatch } from './social-url-guard.ts';
import type { PilotTurnTokens } from '../../../src/auth/pilot-turn-token.ts';
import type { PilotTurnTokenIssuer } from '../../../src/auth/pilot-turn-grants.ts';
import { pilotTurnIdentity, type PilotTurnTokenAccess } from './turn-identity.ts';
import { projectMountPath } from '../../../shared/agent-projects.ts';
import { attachedProjectTarget, type AttachmentTarget, type PilotHandover } from './attachments.ts';
import { designCatalog } from '../../../shared/design-catalog.ts';
import { clampPilotApprovalTimeoutMs, type PilotControlledInputOptions, type PilotSendInputOptions } from './client.ts';
import { createPilotEventTranslator, pilotMessageId, type PilotEventSink, type PilotTranslatorContext, type PilotTranslatorResume } from './events.ts';
import { ATTACHMENT_MESSAGES } from '../shelf/attachments.ts';
import { CloudTurnError, splitModelValue } from './models.ts';
import { observePilotRequest, trackPilotSseStream, type PilotSseOutcome } from '../../../src/observability/gateway-metrics.ts';
import {
  buildPilotInput, conversationEntryMode, formatTurnContext, hasTvCanvasProject, isTvPilotConversation,
  pilotDesignRuntimeGuidance, pilotPublishInstructions, publishTurnAttachment, resolveCloudTurnClarification,
  resolveTurnDesignScenario, resolveTurnDesignSystemIds, stripNul, tightenMediaPolicyForTv, turnOptions,
  type PilotContextProject, type PilotGame,
} from './input.ts';
import { TURN_CONTEXT_MAX_REFERENCES, withTurnContextWorkspaceDefaults } from '../../../shared/agent-turn-context.ts';
import { createTurnWorkspaceDefaultsReader, filterWorkspaceDefaultModels, type PilotWorkspaceDefaultModelsResolver } from './workspace-defaults.ts';
import { parseTvStudioArtifactUrl } from '../../../shared/tv-studio-host.ts';
import type { TvCanvasSummaryInput } from './tv-canvas-summary.ts';
import type { ChatProjectRecord } from '../../../src/contracts/agent-chat-projects.ts';
import { ATTACHMENTS_MOUNT, isPilotModelUnavailableCode, PilotSessionError, type PilotSession, type PilotSessionGame, type PilotSessions, type PilotTurn } from './sessions.ts';
import { OUTPUTS_MOUNT } from '../shelf/outputs.ts';
import { PILOT_PROCESSING_IDLE_TIMEOUT_MS, PilotProcessingTimeout, PilotQueueTimeout, createStreamActivityTracker, waitForPilotInput, type FinalPilotInput } from './wait-input.ts';

export type { PilotSession, PilotSessions, PilotTurn };

/** A send step that takes longer than this is treated as having an uncertain result. */
export const PILOT_SEND_DEADLINE_MS = 45_000;

/** An accepted input must leave the Pilot queue within this time. Execution itself has a separate limit. */
export const PILOT_QUEUE_DEADLINE_MS = 60_000;

/** After Stop, how long Pilot gets to report the input's final state before the turn is ended locally. */
export const PILOT_STOP_CONFIRM_MS = 10_000;

/** After the input completes, how long the event stream gets to deliver the rest before history fills it in. */
export const PILOT_STREAM_SETTLE_MS = 5_000;
/** After the SDK gives up reconnecting, the turn's events are subscribed to again after this pause. */
export const PILOT_STREAM_RESUBSCRIBE_MS = 2_000;

/** Page size and page limit when reading a session's history. */
const HISTORY_PAGE = 50;
const HISTORY_PAGES = 100;

/** Pilot can return a cursor even on the last page. Older servers omit hasMore and finish with an empty page. */
function isLastHistoryPage(page: Page & { hasMore?: boolean }): boolean {
  return page.hasMore === false || page.items.length === 0 || !page.next;
}

export type PilotInputState = InputStatus;

/** The Pilot SDK client calls this module uses. */
export type PilotInputClient = Pick<PilotClient, 'sendInput' | 'cancel' | 'getInput' | 'waitForInput' | 'events' | 'readHistory'>
  & Partial<Pick<PilotClient, 'sendControlledInput' | 'getTurnApprovals' | 'decideApproval'>>;

export { pilotTurnIdentity, setPilotTurnTokenIssuer, type PilotTurnTokenAccess } from './turn-identity.ts';
export type { PilotTurnTokenIssuer } from '../../../src/auth/pilot-turn-grants.ts';

let processTurnLimitMs: number | undefined;

/** Called by the cloud bridge at startup with the configured per-turn limit (`PILOT_TURN_TIMEOUT_MINUTES`). */
export function setPilotTurnLimitMs(limitMs: number | undefined): void {
  processTurnLimitMs = limitMs;
}

/** The hard limit of one Pilot turn: the cloud server's setting, otherwise `SUPER_AGENT_TURN_TIMEOUT_MS`. */
export function pilotTurnLimitMs(): number {
  return processTurnLimitMs ?? SUPER_AGENT_TURN_TIMEOUT_MS;
}

/**
 * The token settings for a cloud conversation store at `<dataDir>/ws/<workspaceId>/u/<userId>`. None without an
 * issuer or for a store outside that layout, so the turn runs without OpenGame MCP access.
 */
export function pilotTurnTokenAccess(
  storeDir: string,
  dataDir: string | undefined,
  issuer?: PilotTurnTokenIssuer,
): PilotTurnTokenAccess | undefined {
  return pilotTurnIdentity(storeDir, dataDir, undefined, issuer).turnToken;
}

export type PilotTurnDeps = {
  sessions: PilotSessions;
  /** Reads the game's metadata; throws when the game does not exist. */
  readGame(gameId: string): Promise<PilotGame>;
  /** Optional metadata lookup for mounted projects (design scenario, title, status, or reference ownership). */
  readProjectMeta?: (record: ChatProjectRecord) => Promise<Omit<PilotContextProject, 'record'> | undefined>;
  /** Writes the conversation record. A failed write is retried with the record's next write, so the turn goes on. */
  persist(): Promise<unknown>;
  /**
   * Writes what must be stored before Pilot is sent an input, and throws when it could not be stored: an input the
   * stored record does not have cannot be picked up or cancelled after a restart. Defaults to `persist`.
   */
  record?(): Promise<void>;
  /** Aborted when the user stops the turn or the conversation closes. */
  signal: AbortSignal;
  /** Independent approval reconciliation for this accepted input, stopped before the input is cleared. */
  watchApprovals?: (record: SuperAgentPilotInput, client: PilotInputClient) => { close(terminal?: boolean): Promise<void> } | undefined;
  /** Receives the turn's progress as conversation run events; without it progress is not shown. */
  onEvent?: PilotEventSink;
  /** A steer may discover that the detached turn already finished before the cancel arrived. */
  onEarlierInputSettled?: (outcome: Exclude<PilotTurnOutcome, { state: 'stopped' }>) => void;
  /** Receives structured live media job creation, progress, and completion updates from Pilot. */
  onMediaJobs?: PilotTranslatorContext['onMediaJobs'];
  /** Hand off preserved writes before the cancelled input stops being recoverable. */
  onCancelled?: () => Promise<void>;
  /** Resolves the active game ID dynamically when a turn creates a game mid-turn. */
  getGameId?: () => string | undefined;
  /** Previews a file the Agent's media tools saved into the conversation's outputs project (OPEND-6755). */
  outputsFileUrl?: PilotTranslatorContext['outputsFileUrl'];
  /** Called as soon as a bound game is loaded for the turn so Studio can open its waiting stage immediately. */
  onGameBound?: (gameId: string, game: PilotGame) => Promise<void> | void;
  /**
   * The turn's attachments, checked when the turn started (OPEND-6095): copies them into a project mounted into the
   * session and returns the attachment list and the images to show the model.
   */
  attachments?: {
    /** Whether the turn has a stored file to copy for the Agent. */
    readonly hasFiles: boolean;
    /** The Shelf project of the conversation's own attachments, for a conversation without a game (OPEND-6562). */
    conversationProject(): Promise<string>;
    handOver(target: AttachmentTarget | undefined): Promise<PilotHandover>;
  };
  /**
   * Issues the turn's OpenGame MCP tokens and revokes them when the turn ends (OPEND-6188). Without it, or for a
   * conversation without a game, the input is sent without tokens: the turn runs, but the Agent cannot call
   * OpenGame's MCP.
   */
  turnToken?: PilotTurnTokenAccess;
  owner?: CloudDataOwner;
  /** Only grant-backed turns attest media routing. A local store owner alone is insufficient. */
  hasAmrGrant?: boolean;
  appOrigin?: string;
  readPublishRevision?: (shelfProjectId: string) => Promise<string | undefined>;
  /** Resolves the current policy at each gateway send attempt; it may tighten but never widen a snapshot. */
  resolveMediaPolicy?: () => Promise<PilotMediaPolicy>;
  /** Resolves saved & live-entitled workspace default media models for L4 turn context injection. */
  resolveWorkspaceDefaultMediaModels?: PilotWorkspaceDefaultModelsResolver;
  /** Rebinds the active turn and its grant before the replacement ID can be sent. False if the user stopped. */
  replaceInputRequestId?: (previous: string, next: string) => Promise<boolean>;
  /** A user Stop, distinct from the stop record written by a policy tightening. */
  isStopRequested?: () => boolean;
  sendDeadlineMs?: number;
  queueDeadlineMs?: number;
  processingIdleTimeoutMs?: number;
  streamSettleMs?: number;
  streamResubscribeMs?: number;
  stopConfirmMs?: number;
  log?: (message: string, detail?: Record<string, unknown>) => void;
};

export type PilotTurnInput = {
  requestId: string;
  text: string;
  mode?: string;
  attachments?: ReadonlyArray<BlockedSocialVideoTurnAttachment>;
  mediaPolicy?: PilotMediaPolicy;
  failFastOnApproval?: boolean;
  approvalTimeoutMs?: number;
  approvalUiEnabled?: true;
};

export type PilotTurnOutcome =
  /**
   * The turn completed; `game` is the game the turn worked on and `revisions` the Shelf revision Pilot committed
   * for each mounted project at the end of the turn, by Shelf project, for the delivery check.
   */
  | { state: 'idle'; game?: PilotSessionGame; revisions?: Readonly<Record<string, string>> }
  | PilotTurnFailure
  /** Pilot cancelled the input after the turn's owner asked to stop it. */
  | { state: 'cancelled' }
  /** The turn was ended locally by its owner; the caller has already ended it. */
  | { state: 'stopped' };

/**
 * A turn can also end without an answer from Pilot: its send stayed uncertain, or Pilot could not be asked about its
 * input. Nothing is concluded; the input stays recorded and the turn is picked up again (OPEND-6671).
 */
export type PilotResumeOutcome = PilotTurnOutcome | { state: 'unreachable' };

/** What Pilot says about a recorded input. */
export type PilotInputSettlement =
  /** `finalCursor` is the input's last event. */
  | { kind: 'completed'; finalCursor: string }
  | { kind: 'failed'; reason: string }
  | { kind: 'cancelled' }
  | { kind: 'running' }
  /** Pilot does not hold the input or its session. */
  | { kind: 'absent' }
  /** Pilot could not be asked. */
  | { kind: 'unreachable' };

export const PILOT_MESSAGES = {
  mediaPolicyChanged: 'Paid media settings changed while retrying. The previous cloud request could not be safely replayed. No new request was sent. Send a new message once it has stopped.',
  previousTurnRunning: 'The previous message is still running on the cloud Agent. Try again in a moment.',
  sessionLost: 'The cloud Agent session could not be restored. Try again.',
  gameNotFound: "Could not find this conversation's game.",
  emptyMessage: 'A non-empty message is required.',
  inputTooLarge: 'This message is too long for the cloud Agent. Shorten it and try again.',
  rejected: 'The cloud Agent could not accept this message. Try again.',
  attachmentUnsupported: 'The cloud model cannot take these attachments. Choose another model or remove them.',
  turnFailed: 'The cloud Agent could not finish this message.',
  turnFailedRetry: 'The cloud Agent could not finish this message. Try again.',
  turnCancelled: 'The cloud Agent stopped this message.',
  turnLost: 'The cloud Agent no longer has this message. Send it again.',
  rateLimited: 'The cloud model is receiving too many requests. Try again in a moment.',
  temporarilyUnavailable: 'The cloud Agent is temporarily unavailable. Try again in a moment.',
  queueTimeout: 'The cloud Agent did not start this message in time. Try again in a moment.',
  stepLimit: 'The cloud Agent reached its step limit for this message. Send another message to continue.',
  notConfigured: 'The cloud Agent is not configured.',
  unavailable: 'The cloud Agent is unavailable. Try again later.',
  modelUnavailable: 'The selected cloud model is unavailable. Choose another model.',
  modelNotEntitled: 'Your plan does not include the selected cloud model. Choose another model or upgrade your plan.',
  quotaExceeded: 'Your cloud model balance or plan quota is used up. Top up or upgrade your plan, then try again.',
  authFailed: PILOT_MODEL_AUTH_FAILED_MESSAGE,
  noWorkspaceAccess: 'Your account cannot use the cloud Agent in this workspace.',
} as const;

/** The Pilot input request ID of a turn. */
export function pilotInputRequestId(chatId: string, turnRequestId: string): string {
  return `og-turn:${chatId}:${turnRequestId}`;
}

function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

/** Pilot may have recorded the input: the request reached it but no answer came back. */
function isUncertain(error: unknown): boolean {
  return errorCode(error) === 'result_uncertain' || (error as { uncertain?: unknown } | null)?.uncertain === true;
}

function failedTurn(error: string, code?: string | null): PilotTurnFailure {
  if (isPilotModelUnavailableCode(code)) {
    return withPilotFailureReason(
      {
        state: 'failed',
        error,
        pilotFailure: { code: 'model_unavailable', canContinue: false, guidance: 'choose_model' },
      },
      code,
    );
  }
  switch (code) {
    case 'timeout': return withPilotFailureReason({ state: 'failed', error, terminalCode: 'TIMEOUT' }, code);
    case 'interrupted': return withPilotFailureReason({ state: 'failed', error, terminalCode: 'INTERRUPTED' }, code);
    case 'network': return withPilotFailureReason({ state: 'failed', error, terminalCode: 'NETWORK_ERROR' }, code);
    case 'insufficient_balance':
    case 'quota_exceeded':
      return withPilotFailureReason({ state: 'failed', error: PILOT_MESSAGES.quotaExceeded, pilotFailure: { code: 'quota_exceeded', canContinue: false, guidance: 'top_up' } }, code);
    case 'rate_limited': return withPilotFailureReason({ state: 'failed', error: PILOT_MESSAGES.rateLimited }, code);
    case 'model_not_entitled': return withPilotFailureReason({ state: 'failed', error, pilotFailure: { code, canContinue: false, guidance: 'upgrade' } }, code);
    default: return withPilotFailureReason({ state: 'failed', error }, code);
  }
}

function sessionErrorMessage(error: unknown): string {
  switch (errorCode(error)) {
    case 'game_not_found': return PILOT_MESSAGES.gameNotFound;
    case 'model_unavailable': return PILOT_MESSAGES.modelUnavailable;
    case 'model_not_entitled': return PILOT_MESSAGES.modelNotEntitled;
    case 'quota_exceeded': return PILOT_MESSAGES.quotaExceeded;
    case 'skills_unavailable': return PILOT_MESSAGES.temporarilyUnavailable;
    case 'no_workspace_access': return PILOT_MESSAGES.noWorkspaceAccess;
    case 'pilot_unavailable': return PILOT_MESSAGES.unavailable;
    case 'not_configured': return PILOT_MESSAGES.notConfigured;
    case 'session_missing': return PILOT_MESSAGES.sessionLost;
    default: return error instanceof Error && error.message ? error.message : PILOT_MESSAGES.unavailable;
  }
}

function rejectionMessage(error: unknown): string {
  const code = errorCode(error);
  if (isPilotModelUnavailableCode(code)) return PILOT_MESSAGES.modelUnavailable;
  switch (code) {
    case 'input_too_large':
    case 'body_too_large':
      return PILOT_MESSAGES.inputTooLarge;
    case 'unavailable':
    case 'stream_limit':
    case 'rate_limited':
    case 'authorization_unavailable':
      return PILOT_MESSAGES.unavailable;
    case 'model_not_entitled':
      return PILOT_MESSAGES.modelNotEntitled;
    case 'quota_exceeded':
      return PILOT_MESSAGES.quotaExceeded;
    case 'workspace_forbidden':
      return PILOT_MESSAGES.noWorkspaceAccess;
    case 'unsupported_attachment':
      return PILOT_MESSAGES.attachmentUnsupported;
    default:
      return PILOT_MESSAGES.rejected;
  }
}

/**
 * The message for an input Pilot reports as failed, by Pilot's reason (protocol v1, "input and session failure").
 * Pilot's own `error.message` is a fixed Chinese sentence, so the conversation shows these translated sentences
 * instead. For a reason outside the table, Pilot's `error.retryable` decides whether to suggest trying again;
 * without it the reason counts as retryable, as the protocol says.
 */
export function pilotFailureMessage(reason: string | null | undefined, retryable?: boolean): string {
  if (isPilotModelUnavailableCode(reason)) return PILOT_MESSAGES.modelUnavailable;
  switch (reason) {
    case 'rate_limited':
      return PILOT_MESSAGES.rateLimited;
    case 'upstream_unavailable':
    case 'timeout':
    case 'network':
    case 'stream_error':
    case 'worker_retry':
      return PILOT_MESSAGES.temporarilyUnavailable;
    case 'model_not_entitled':
      return PILOT_MESSAGES.modelNotEntitled;
    case 'auth_failed':
      return PILOT_MESSAGES.authFailed;
    case 'insufficient_balance':
    case 'quota_exceeded':
      return PILOT_MESSAGES.quotaExceeded;
    case 'turn_limit':
      return PILOT_MESSAGES.stepLimit;
    case 'bad_request':
    case 'task_too_old':
    case 'migration_failed':
    case 'nothing_to_answer':
    case 'restart_limit':
      return PILOT_MESSAGES.turnFailed;
    default:
      return retryable === false ? PILOT_MESSAGES.turnFailed : PILOT_MESSAGES.turnFailedRetry;
  }
}

/** The message for attachments that could not be put into the game's project. */
function handOverErrorMessage(error: unknown): string {
  if (error instanceof CloudTurnError) return error.message;
  // The files could not be mounted into the session: that is the cloud Agent, not the uploads.
  if (error instanceof PilotSessionError) return sessionErrorMessage(error);
  return ATTACHMENT_MESSAGES.unavailable;
}

class TurnStopped extends Error {}

/**
 * Asks Pilot to cancel what the session is running. `gone` means Pilot no longer has the session. Each call
 * is a new cancel command, so one that arrived before the input can be repeated after it.
 */
export async function cancelPilotInput(
  client: Pick<PilotInputClient, 'cancel'>,
  record: SuperAgentPilotInput,
  signal?: AbortSignal,
): Promise<'sent' | 'gone' | 'unreachable'> {
  try {
    await observePilotRequest('cancel', () => client.cancel(record.sessionId).execute(signal));
    return 'sent';
  } catch (error) {
    return errorCode(error) === 'not_found' ? 'gone' : 'unreachable';
  }
}

/**
 * Asks Pilot for the state of a recorded input. An input marked `stopRequested` is cancelled first. With
 * `waitMs`, an input that is still running gets that long to reach its final state.
 */
export async function settlePilotInput(
  client: Pick<PilotInputClient, 'cancel' | 'getInput' | 'waitForInput'>,
  record: SuperAgentPilotInput,
  options: { signal: AbortSignal; waitMs?: number },
): Promise<PilotInputSettlement> {
  const { signal } = options;
  if (record.stopRequested) {
    const cancel = await cancelPilotInput(client, record, signal);
    if (cancel === 'gone') return { kind: 'absent' };
    if (cancel === 'unreachable') return { kind: 'unreachable' };
  }
  let status: InputStatus;
  try {
    status = await observePilotRequest('get_input', () => client.getInput(record.sessionId, record.requestId, signal));
  } catch (error) {
    return errorCode(error) === 'not_found' ? { kind: 'absent' } : { kind: 'unreachable' };
  }
  if ((status.state === 'queued' || status.state === 'processing') && options.waitMs) {
    try {
      status = await observePilotRequest('wait_for_input', () =>
        client.waitForInput(
          record.sessionId,
          record.requestId,
          AbortSignal.any([signal, AbortSignal.timeout(options.waitMs!)]),
        ),
      );
    } catch {
      return { kind: 'running' };
    }
  }
  switch (status.state) {
    case 'completed': return { kind: 'completed', finalCursor: status.finalCursor };
    case 'cancelled': return { kind: 'cancelled' };
    case 'failed': return { kind: 'failed', reason: status.reason };
    case 'queued':
    case 'processing':
      return { kind: 'running' };
    default:
      return { kind: 'failed', reason: 'unknown' };
  }
}

type SendResult =
  | { kind: 'policy-tightened'; policy: PilotMediaPolicy }
  | { kind: 'accepted'; appliedModel?: ModelSelection }
  | { kind: 'session-missing' }
  /** Pilot may hold the input; keep the send record. */
  | { kind: 'uncertain' }
  /** Pilot did not take the input; the send record can go. */
  | { kind: 'rejected'; error: unknown }
  /** Pilot already holds a different input with this ID; keep the send record. */
  | { kind: 'conflict'; error: unknown }
  /** Stop was requested before anything was sent; Pilot does not hold the input. */
  | { kind: 'stopped' };

type FinalInput = FinalPilotInput;

/**
 * The revisions a completed input reports, by Shelf project (OPEND-6526): Pilot commits every mount before it ends
 * the input. Absent when nothing was committed, and ignored when malformed.
 */
function finalRevisions(final: FinalInput): Record<string, string> | undefined {
  const value: unknown = final.state === 'completed' ? final.revisions : undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const entries = Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim() !== '');
  return entries.length ? Object.fromEntries(entries) : undefined;
}

/**
 * Where this turn's events start: nowhere for a new session, after the recorded cursor for a session that has
 * one, and after the last settled event for an older session that never recorded one. `undefined` means the
 * start could not be found, so the turn is followed without showing progress rather than replaying old events.
 */
async function startCursor(
  client: PilotInputClient,
  session: PilotSession,
  recorded: { sessionId: string; value: string } | undefined,
  signal: AbortSignal,
): Promise<string | null | undefined> {
  if (session.fresh) return null;
  if (recorded?.sessionId === session.sessionId) return recorded.value;
  // Progress is optional; completion does not depend on it.
  return lastSettledCursor(client, session.sessionId, null, signal);
}

/**
 * The cursor of the session's last settled event after `from`, or `from` itself when there is none, read from the
 * session history. `undefined` when the history cannot be read or is longer than the page limit.
 */
async function lastSettledCursor(
  client: PilotInputClient,
  sessionId: string,
  from: string | null,
  signal: AbortSignal,
): Promise<string | null | undefined> {
  try {
    let after = from;
    let last = from;
    for (let page = 0; page < HISTORY_PAGES; page += 1) {
      const result = await observePilotRequest('read_history', () =>
        client.readHistory(sessionId, { after, limit: HISTORY_PAGE, signal }),
      );
      if (result.items.length) last = result.items[result.items.length - 1].cursor;
      if (isLastHistoryPage(result)) return last;
      after = result.next;
    }
  } catch {
    // The caller keeps what it had.
  }
  return undefined;
}

/**
 * Where the events of an input that has ended stop (OPEND-6671): the final cursor Pilot reports for a completed input,
 * otherwise the session's last settled event after the recorded cursor, since a failed or cancelled input reports
 * none. `undefined` when that cannot be read; the recorded cursor then stays.
 */
async function endCursor(
  client: PilotInputClient,
  chat: SuperAgentChat,
  record: SuperAgentPilotInput,
  finalCursor: string | null,
  signal: AbortSignal,
): Promise<string | undefined> {
  if (finalCursor) return finalCursor;
  const recorded = chat.remote?.cursor;
  const from = recorded?.sessionId === record.sessionId ? recorded.value : null;
  return (await lastSettledCursor(client, record.sessionId, from, signal)) ?? undefined;
}

/**
 * Waits for the input's final state while showing the session's events. Returns the final state and the
 * cursor of the last event shown.
 */
export async function followPilotTurn(input: {
  client: PilotInputClient;
  sessionId: string;
  requestId: string;
  after: string | null | undefined;
  onEvent?: PilotEventSink;
  onMediaJobs?: PilotTranslatorContext['onMediaJobs'];
  isTvConversation?: PilotTranslatorContext['isTvConversation'];
  hasTvCanvasProject?: PilotTranslatorContext['hasTvCanvasProject'];
  activeMediaPolicyMode?: PilotTranslatorContext['activeMediaPolicyMode'];
  initialTvMidTurnAutoGuard?: PilotTranslatorContext['initialTvMidTurnAutoGuard'];
  onTvProjectTouched?: PilotTranslatorContext['onTvProjectTouched'];
  onTvBalanceCircuitBreak?: PilotTranslatorContext['onTvBalanceCircuitBreak'];
  onTvMidTurnAutoMediaGuard?: PilotTranslatorContext['onTvMidTurnAutoMediaGuard'];
  onTvCanvasBypassGuard?: PilotTranslatorContext['onTvCanvasBypassGuard'];
  getGameId?: () => string | undefined;
  outputsFileUrl?: PilotTranslatorContext['outputsFileUrl'];
  /** Continues a turn whose earlier events are already shown. */
  resume?: PilotTranslatorResume;
  /** The game the turn works on. */
  gameId?: string;
  /** Called after each settled event is shown, with its cursor and the number of settled replies. */
  onProgress?: (cursor: string, replies: number) => void;
  signal: AbortSignal;
  /** Remaining time for this recorded input to leave the queue, including time before a restart. */
  queueDeadlineMs?: number;
  /** Max silence while `processing` (no stream updates and no pending approval) before probing/cancelling. */
  processingIdleTimeoutMs?: number;
  hasStarted?: () => boolean;
  onProcessing?: () => void | Promise<void>;
  settleMs: number;
  /** Pause before subscribing again when the stream ends early; defaults to PILOT_STREAM_RESUBSCRIBE_MS. */
  resubscribeMs?: number;
  log: (message: string, detail?: Record<string, unknown>) => void;
}): Promise<{ final: FinalInput; cursor: string | null }> {
  const { client, sessionId, requestId, signal } = input;
  const translator = input.onEvent && input.after !== undefined
    ? createPilotEventTranslator(input.onEvent, requestId, input.resume, {
        gameId: input.gameId,
        ...(input.getGameId ? { getGameId: input.getGameId } : {}),
        ...(input.onMediaJobs ? { onMediaJobs: input.onMediaJobs } : {}),
        ...(input.outputsFileUrl ? { outputsFileUrl: input.outputsFileUrl } : {}),
        ...(input.isTvConversation ? { isTvConversation: input.isTvConversation } : {}),
        ...(input.hasTvCanvasProject ? { hasTvCanvasProject: input.hasTvCanvasProject } : {}),
        ...(input.activeMediaPolicyMode ? { activeMediaPolicyMode: input.activeMediaPolicyMode } : {}),
        ...(input.initialTvMidTurnAutoGuard ? { initialTvMidTurnAutoGuard: input.initialTvMidTurnAutoGuard } : {}),
        ...(input.onTvProjectTouched ? { onTvProjectTouched: input.onTvProjectTouched } : {}),
        ...(input.onTvBalanceCircuitBreak ? { onTvBalanceCircuitBreak: input.onTvBalanceCircuitBreak } : {}),
        ...(input.onTvMidTurnAutoMediaGuard ? { onTvMidTurnAutoMediaGuard: input.onTvMidTurnAutoMediaGuard } : {}),
        ...(input.onTvCanvasBypassGuard ? { onTvCanvasBypassGuard: input.onTvCanvasBypassGuard } : {}),
      })
    : null;
  let cursor = input.after ?? null;
  const shown = (eventCursor: string) => {
    cursor = eventCursor;
    if (translator) input.onProgress?.(eventCursor, translator.replies());
  };
  let target: string | null = null;
  const activity = createStreamActivityTracker();
  const stop = new AbortController();
  const streamSignal = AbortSignal.any([signal, stop.signal]);

  // The SDK reconnects by itself and gives up after several attempts without progress. Until the turn ends,
  // subscribe again after the last shown event, so the conversation keeps showing progress.
  const resubscribeMs = input.resubscribeMs ?? PILOT_STREAM_RESUBSCRIBE_MS;
  const consume = translator ? (async () => {
    while (!streamSignal.aborted) {
      const endSseStream = trackPilotSseStream();
      let sseOutcome: PilotSseOutcome = 'completed';
      try {
        for await (const update of client.events(sessionId, { after: cursor, signal: streamSignal })) {
          if (streamSignal.aborted) {
            sseOutcome = signal.aborted ? 'aborted' : 'completed';
            return;
          }
          activity.recordStreamProgress(update);
          await translator.apply(update);
          if (update.kind === 'settled') {
            shown(update.event.cursor);
            if (target !== null && cursor === target) return;
          }
        }
        if (signal.aborted) {
          sseOutcome = 'aborted';
          return;
        }
      } catch (error) {
        if (signal.aborted) {
          sseOutcome = 'aborted';
          return;
        }
        if (stop.signal.aborted) {
          sseOutcome = 'completed';
          return;
        }
        sseOutcome = 'error';
        input.log('Pilot event stream ended early; subscribing again', { sessionId, after: cursor, error: (error as Error)?.message });
      } finally {
        endSseStream(sseOutcome);
      }
      await delay(resubscribeMs, undefined, { signal: streamSignal }).catch(() => {});
    }
  })() : Promise.resolve();

  let final: FinalInput;
  try {
    final = await waitForPilotInput({
      ...input,
      // Only arm the processing idle watchdog when an SSE event stream consumer is attached;
      // without a translator (`after === undefined`), markActivity is never called so a healthy
      // long processing turn would otherwise be cancelled as stalled.
      processingIdleTimeoutMs: translator ? input.processingIdleTimeoutMs : undefined,
      getLastActivityAt: activity.getLastActivityAt,
      markActivity: activity.markActivity,
    });
  } catch (error) {
    stop.abort();
    await consume;
    throw error;
  }

  if (translator && final.state === 'completed') {
    target = final.finalCursor;
    if (cursor !== target) await Promise.race([consume, delay(input.settleMs, undefined, { signal: streamSignal }).catch(() => {})]);
  }
  stop.abort();
  await consume;

  // The stream may have stopped before the final event; read the rest from the session history.
  if (translator && final.state === 'completed' && cursor !== final.finalCursor && !signal.aborted) {
    try {
      let after = cursor;
      for (let page = 0; page < HISTORY_PAGES && cursor !== final.finalCursor; page += 1) {
        const result = await observePilotRequest('read_history', () =>
          client.readHistory(sessionId, { after, limit: HISTORY_PAGE, signal }),
        );
        for (const event of result.items) {
          signal.throwIfAborted();
          await translator.apply({ kind: 'settled', event });
          shown(event.cursor);
          if (cursor === final.finalCursor) break;
        }
        if (isLastHistoryPage(result)) break;
        after = result.next;
      }
    } catch (error) {
      if (!signal.aborted) input.log('Could not read the rest of the Pilot turn', { sessionId, error: (error as Error)?.message });
    }
  }
  return { final, cursor };
}

type Log = (message: string, detail?: Record<string, unknown>) => void;

function turnGuards(chat: SuperAgentChat, deps: Pick<PilotTurnDeps, 'signal' | 'persist' | 'turnToken' | 'log'>) {
  return {
    checkStopped() {
      if (deps.signal.aborted) throw new TurnStopped();
    },
    /**
     * Ends the recorded input, and with it the OpenGame MCP tokens of its turn. `endCursor` is the input's last event
     * (see `endCursor()`): the next turn's events start after it, so that turn does not show this input's events.
     */
    async clearActiveInput(requestId: string, endCursor?: string) {
      const remote = chat.remote;
      const record = remote?.activeInput;
      if (!remote || !record || record.requestId !== requestId) return;
      delete remote.activeInput;
      if (endCursor) remote.cursor = { sessionId: record.sessionId, value: endCursor };
      await deps.persist();
      try {
        await deps.turnToken?.issuer.revoke(requestId);
      } catch (error) {
        // The turn check still rejects the tokens; the grant also expires on its own.
        deps.log?.('Could not revoke the Pilot turn tokens', { chatId: chat.id, requestId, error: (error as Error)?.message });
      }
    },
  };
}

/**
 * Steps 4 and 5: shows the input's events, waits for its final state and ends the turn on it. Each shown
 * event moves the conversation's cursor, so a turn picked up later continues after it. Shared by a new turn
 * and a picked-up one.
 */
async function followToEnd(input: {
  chat: SuperAgentChat;
  deps: PilotTurnDeps;
  client: PilotInputClient;
  record: SuperAgentPilotInput;
  after: string | null | undefined;
  game?: PilotSessionGame;
  resume?: PilotTranslatorResume;
}): Promise<PilotResumeOutcome> {
  const { chat, deps, client, record } = input;
  const { checkStopped, clearActiveInput } = turnGuards(chat, deps);
  const log: Log = deps.log ?? (() => {});
  let final: FinalInput;
  let cursorAdvanced = false;
  let tvGuardCircuitBroken = isTvGuardStopReason(record.stopReason);
  const createTvGuardCanceller = (spec: {
    stopReason: TvGuardStopReason;
    noticeKind: TvGuardNoticeKind;
    messageIdPrefix: string;
    logLabel: string;
  }) => async ({ tool, reason }: { tool: string; reason: string }) => {
    if (tvGuardCircuitBroken) return true;
    log(`${spec.logLabel} cancelling Pilot input`, {
      chatId: chat.id,
      requestId: record.requestId,
      tool,
      reason,
    });
    const firstAttempt = !record.stopRequested || record.stopReason !== spec.stopReason;
    record.stopRequested = true;
    record.stopReason = spec.stopReason;
    await deps.persist();
    if (firstAttempt) {
      const lastUserText = [...chat.messages].reverse().find(m => m.role === 'user')?.text ?? '';
      const guardLocale = /[\u4e00-\u9fff]/.test(lastUserText) ? 'zh-CN' : 'en';
      await deps.onEvent?.({
        type: 'message.complete',
        messageId: `${spec.messageIdPrefix}:${record.requestId}`,
        text: formatTvGuardNotice(spec.noticeKind, guardLocale),
      });
    }
    const cancelResult = await cancelPilotInput(
      client,
      record,
      AbortSignal.any([deps.signal, AbortSignal.timeout(deps.stopConfirmMs ?? PILOT_STOP_CONFIRM_MS)]),
    ).catch(error => {
      log(`${spec.logLabel} cancel failed`, {
        chatId: chat.id,
        requestId: record.requestId,
        code: errorCode(error),
      });
      return 'unreachable' as const;
    });
    if (cancelResult === 'sent' || cancelResult === 'gone') {
      tvGuardCircuitBroken = true;
      return true;
    }
    log(`${spec.logLabel} cancel unreachable; keeping guard armed for retry`, {
      chatId: chat.id,
      requestId: record.requestId,
    });
    return false;
  };
  const approvals = deps.watchApprovals?.(record, client);
  let terminal = false;
  try {
    ({ final } = await followPilotTurn({
      client,
      sessionId: record.sessionId,
      requestId: record.requestId,
      after: input.after,
      onEvent: deps.onEvent,
      ...(deps.onMediaJobs ? { onMediaJobs: deps.onMediaJobs } : {}),
      ...(deps.getGameId ? { getGameId: deps.getGameId } : {}),
      ...(deps.outputsFileUrl ? { outputsFileUrl: deps.outputsFileUrl } : {}),
      isTvConversation: () => isTvPilotConversation(chat),
      hasTvCanvasProject: () => hasTvCanvasProject(chat),
      activeMediaPolicyMode: record.mediaPolicy?.mode,
      initialTvMidTurnAutoGuard: Boolean(record.tvTouchedMidTurnInAuto),
      onTvProjectTouched: async () => {
        let changed = false;
        if (!chat.remote?.hasTvProject) {
          chat.remote = { ...chat.remote, hasTvProject: true };
          changed = true;
        }
        if (record.mediaPolicy?.mode === 'auto' && !record.tvTouchedMidTurnInAuto) {
          record.tvTouchedMidTurnInAuto = true;
          changed = true;
        }
        if (changed) await deps.persist();
      },
      onTvBalanceCircuitBreak: createTvGuardCanceller({
        stopReason: 'tv_balance_circuit_break',
        noticeKind: 'balance_402',
        messageIdPrefix: 'pilot:tv-balance-guard',
        logLabel: 'TV 402 balance guard',
      }),
      resume: input.resume,
      ...(input.game ? { gameId: input.game.gameId } : {}),
      onProgress: (cursor, replies) => {
        if (chat.remote?.activeInput !== record) return;
        chat.remote.cursor = { sessionId: record.sessionId, value: cursor };
        record.settledReplies = replies;
        cursorAdvanced = true;
      },
      signal: deps.signal,
      // Older or uncertain send records have no confirmed acceptance time.
      queueDeadlineMs: Math.max(0, (record.acceptedAt ?? record.startedAt) + (deps.queueDeadlineMs ?? PILOT_QUEUE_DEADLINE_MS) - Date.now()),
      processingIdleTimeoutMs: deps.processingIdleTimeoutMs ?? PILOT_PROCESSING_IDLE_TIMEOUT_MS,
      hasStarted: () => Boolean(chat.turnActivity && chat.turnActivity.phase !== 'connecting'),
      onProcessing: async () => {
        if (chat.turnActivity?.phase === 'connecting') {
          await deps.onEvent?.({ type: 'status.update', phase: 'thinking' });
        }
      },
      settleMs: deps.streamSettleMs ?? PILOT_STREAM_SETTLE_MS,
      resubscribeMs: deps.streamResubscribeMs ?? PILOT_STREAM_RESUBSCRIBE_MS,
      log,
    }));
    checkStopped();
    terminal = true;
  } catch (error) {
    if (!deps.signal.aborted && errorCode(error) === 'not_found') {
      if (record.stopRequested) await deps.onCancelled?.();
      await clearActiveInput(record.requestId);
      return record.stopRequested ? { state: 'cancelled' } : { state: 'failed', error: PILOT_MESSAGES.turnLost, terminalCode: 'TURN_LOST' };
    }
    // The stream has drained. Keep its last applied cursor and reply count with the recoverable input.
    if (cursorAdvanced && chat.remote?.activeInput === record) await deps.persist();
    checkStopped();
    // A local Stop wins over an unreadable remote outcome. Keep the stop record so
    // the next turn still has to settle the old input before it can send anything.
    if (record.stopRequested) return { state: 'cancelled' };
    if (error instanceof PilotQueueTimeout) {
      // A cancel receipt is also only queued. Keep the input recorded so a retry must settle it first,
      // rather than creating a second potentially billable input.
      record.stopRequested = true;
      await deps.persist();
      const cancel = await cancelPilotInput(client, record,
        AbortSignal.any([deps.signal, AbortSignal.timeout(deps.stopConfirmMs ?? PILOT_STOP_CONFIRM_MS)]));
      checkStopped();
      if (cancel === 'gone') await clearActiveInput(record.requestId);
      log('Pilot input did not leave the queue before the deadline', { chatId: chat.id, requestId: record.requestId, cancel });
      return { state: 'failed', error: PILOT_MESSAGES.queueTimeout, terminalCode: 'QUEUE_TIMEOUT' };
    }
    if (error instanceof PilotProcessingTimeout) {
      record.stopRequested = true;
      await deps.persist();
      const cancel = await cancelPilotInput(client, record,
        AbortSignal.any([deps.signal, AbortSignal.timeout(deps.stopConfirmMs ?? PILOT_STOP_CONFIRM_MS)]));
      checkStopped();
      if (cancel === 'gone') await clearActiveInput(record.requestId);
      log('Pilot input stalled without progress before the idle deadline', { chatId: chat.id, requestId: record.requestId, cancel });
      return { state: 'failed', error: PILOT_MESSAGES.temporarilyUnavailable, terminalCode: 'TIMEOUT' };
    }
    log('Could not read the Pilot input state', { chatId: chat.id, requestId: record.requestId, code: errorCode(error) });
    return { state: 'unreachable' };
  } finally {
    await approvals?.close(terminal);
  }
  const cursor = await endCursor(client, chat, record, final.finalCursor, deps.signal);
  if (final.state === 'cancelled' && record.stopRequested && !tvGuardCircuitBroken) await deps.onCancelled?.();
  await clearActiveInput(record.requestId, cursor);
  if (final.state === 'completed') {
    const revisions = finalRevisions(final);
    return { state: 'idle', ...(input.game ? { game: input.game } : {}), ...(revisions ? { revisions } : {}) };
  }
  if (tvGuardCircuitBroken && final.state === 'cancelled') {
    return { state: 'idle', ...(input.game ? { game: input.game } : {}) };
  }
  if (final.state === 'cancelled' && record.stopRequested) return { state: 'cancelled' };
  log('Pilot did not complete the input', { chatId: chat.id, requestId: record.requestId, state: final.state, reason: final.reason });
  return final.state === 'cancelled'
    ? failedTurn(PILOT_MESSAGES.turnCancelled)
    : failedTurn(pilotFailureMessage(final.reason, final.error?.retryable), final.reason);
}

function validMediaPolicy(policy: PilotMediaPolicy | undefined): PilotMediaPolicy {
  return {
    version: 1,
    mode: policy?.version === 1 && isPaidGenerationPolicy(policy.mode) ? policy.mode : 'forbid',
  };
}
const MEDIA_POLICY_RANK = { auto: 0, ask: 1, forbid: 2 } as const;

export async function runPilotTurn(
  turn: PilotTurn,
  input: PilotTurnInput,
  deps: PilotTurnDeps,
  replacement?: { requestId: string; summarySessionId?: string; mediaProduct?: SuperAgentPilotInput['mediaProduct'] },
): Promise<PilotResumeOutcome> {
  const { chat } = turn;
  const { signal, sessions } = deps;
  const deadlineMs = deps.sendDeadlineMs ?? PILOT_SEND_DEADLINE_MS;
  const log: Log = deps.log ?? (() => {});
  const originalRequestId = pilotInputRequestId(chat.id, input.requestId);
  // Replacements and continuations share the original turn deadline, including after pickup.
  const startedAt = chat.turnActivity?.startedAt ?? Date.now();
  // Transport replacements have their own request IDs but belong to the same business turn.
  const turnId = canonicalV2TurnId(originalRequestId) ?? turn.turnUserMessageId;
  const owner = deps.owner ?? deps.turnToken;
  let requestId = replacement?.requestId ?? originalRequestId;
  let summarySessionId = replacement?.summarySessionId;
  const { checkStopped, clearActiveInput } = turnGuards(chat, deps);
  const recordBeforeSend = () => (deps.record ? deps.record() : deps.persist());

  const stricterPolicy = async (snapshot: PilotMediaPolicy): Promise<PilotMediaPolicy | undefined> => {
    const isTv = isTvPilotConversation(chat);
    const admitted = tightenMediaPolicyForTv(validMediaPolicy(input.mediaPolicy), isTv);
    const latest = tightenMediaPolicyForTv(validMediaPolicy(await deps.resolveMediaPolicy?.() ?? input.mediaPolicy), isTv);
    const current = MEDIA_POLICY_RANK[admitted.mode] > MEDIA_POLICY_RANK[latest.mode] ? admitted : latest;
    checkStopped();
    return MEDIA_POLICY_RANK[current.mode] > MEDIA_POLICY_RANK[snapshot.mode] ? current : undefined;
  };

  /**
   * Different policy means a different Pilot input. Never mutate the old ID's payload:
   * settle/cancel it before any replacement and keep the stop record if its outcome is unknown.
   */
  const replaceAndRetry = async (
    client: PilotInputClient,
    record: SuperAgentPilotInput,
    policy: PilotMediaPolicy,
  ): Promise<PilotResumeOutcome> => {
    const alreadyStopping = record.stopRequested;
    record.stopRequested = true;
    await deps.persist();
    const waitMs = deps.stopConfirmMs ?? PILOT_STOP_CONFIRM_MS;
    const settled = await settlePilotInput(client, record, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(waitMs)]), waitMs,
    });
    checkStopped();
    if (settled.kind === 'running' || settled.kind === 'unreachable') {
      if (deps.isStopRequested?.()) return { state: 'cancelled' };
      const error = alreadyStopping
        ? (settled.kind === 'running' ? PILOT_MESSAGES.previousTurnRunning : PILOT_MESSAGES.unavailable)
        : PILOT_MESSAGES.mediaPolicyChanged;
      return { state: 'failed', error };
    }
    await clearActiveInput(record.requestId, settled.kind === 'absent'
      ? undefined
      : await endCursor(client, chat, record, settled.kind === 'completed' ? settled.finalCursor : null, signal));
    checkStopped();
    if (alreadyStopping) return { state: 'cancelled' };
    // A completed/failed input may have changed the project; do not automatically repeat it.
    if (settled.kind !== 'absent' && settled.kind !== 'cancelled') {
      return { state: 'failed', error: PILOT_MESSAGES.mediaPolicyChanged };
    }
    const next = pilotInputRequestId(chat.id, randomUUID());
    if (deps.replaceInputRequestId && !await deps.replaceInputRequestId(record.requestId, next)) {
      return { state: 'cancelled' };
    }
    checkStopped();
    const nextFailFast = record.failFastOnApproval ?? input.failFastOnApproval;
    const nextTimeout = record.approvalTimeoutMs ?? input.approvalTimeoutMs;
    return runPilotTurn(turn, {
      ...input,
      mediaPolicy: policy,
      approvalUiEnabled: record.approvalUiEnabled ?? input.approvalUiEnabled,
      ...(nextFailFast !== undefined ? { failFastOnApproval: nextFailFast } : {}),
      ...(nextTimeout !== undefined ? { approvalTimeoutMs: nextTimeout } : {}),
    }, deps, {
      requestId: next,
      mediaProduct: record.mediaProduct,
      // An absent first input never delivered the previous conversation to the new session.
      ...(settled.kind === 'absent' && record.needsSessionSummary ? { summarySessionId: record.sessionId } : {}),
    });
  };

  /** One send attempt; a deadline overrun counts as an uncertain result. */
  const attempt = async (
    command: ReturnType<PilotInputClient['sendInput']> | Command<ControlledInputReceipt>,
  ): Promise<SendResult> => {
    checkStopped();
    const deadline = AbortSignal.timeout(deadlineMs);
    try {
      await observePilotRequest('send_input', () => command.execute(AbortSignal.any([signal, deadline])));
      return { kind: 'accepted' };
    } catch (error) {
      checkStopped();
      if (deadline.aborted || isUncertain(error)) return { kind: 'uncertain' };
      const code = errorCode(error);
      if (code === 'not_found') return { kind: 'session-missing' };
      if (code === 'request_conflict') return { kind: 'conflict', error };
      return { kind: 'rejected', error };
    }
  };

  /**
   * The OpenGame MCP tokens for this input; none when they cannot be issued. A conversation without a game gets
   * them too, to create one and for the Motion tools (OPEND-6350).
   * Issued once per turn: a resent input carries the same tokens, since Pilot keeps the first copy it accepted.
   */
  let issued: Promise<PilotTurnTokens | undefined> | undefined;
  const mcpTokens = (): Promise<PilotTurnTokens | undefined> => {
    const access = deps.turnToken;
    if (!access) return Promise.resolve(undefined);
    issued ??= access.issuer
      .issue({ workspaceId: access.workspaceId, userId: access.userId, chatId: chat.id, turnId: requestId })
      .catch(() => {
        log('Could not issue the Pilot turn tokens; sending without OpenGame MCP access', { chatId: chat.id, requestId });
        return undefined;
      });
    return issued;
  };

  /**
   * Sends the input, settling an uncertain result: resend the same command once, then ask Pilot whether
   * it holds the input; if it does not, send one last time.
   */
  const deliver = async (
    client: PilotInputClient,
    session: PilotSession,
    { text, attachments, workId }: { text: string; attachments: AttachmentRef[]; workId?: string },
    requestId: string,
    mediaPolicy: PilotMediaPolicy,
    control: Pick<SuperAgentPilotInput, 'approvalUiEnabled' | 'failFastOnApproval' | 'approvalTimeoutMs' | 'mediaProduct'>,
  ): Promise<SendResult> => {
    const { sessionId } = session;
    // Stop may have been requested while the turn got here (OPEND-6671); nothing has reached Pilot yet.
    const stopping = () => chat.remote?.activeInput?.requestId === requestId && chat.remote.activeInput.stopRequested;
    if (stopping()) return { kind: 'stopped' };
    const tokens = await mcpTokens();
    const desiredModel = chat.model ? splitModelValue(chat.model) : null;
    const sessionRecord = chat.remote?.session;
    const modelSwitch = desiredModel && sessionRecord
      && (sessionRecord.modelProvider !== desiredModel.provider || sessionRecord.modelId !== desiredModel.id)
      ? desiredModel
      : undefined;
    let restrictedByTransport: PilotMediaPolicy | undefined;
    let stoppedByTransport = false;
    let attempted = false;
    const { mediaProduct } = control;
    const sharedOptions = {
      ...(mediaProduct ? { mediaProduct } : {}),
      observationContext: {
        chatId: chat.id,
        ...(workId ? { workId } : {}),
        ...(turnId ? { turnId } : {}),
        ...(owner ? { workspaceId: owner.workspaceId, userId: owner.userId } : {}),
      },
      ...(modelSwitch ? { model: modelSwitch } : {}),
      beforeSendAttempt: async () => {
        if (stopping()) {
          stoppedByTransport = true;
          return false;
        }
        restrictedByTransport ??= await stricterPolicy(mediaPolicy);
        if (stopping()) stoppedByTransport = true;
        return !restrictedByTransport && !stoppedByTransport;
      },
      ...(attachments.length ? { attachments } : {}),
      ...(tokens
        ? { mcpToken: tokens.accessToken, mcpRefreshToken: tokens.refreshToken, mcpTokenExpiresIn: tokens.expiresIn }
        : {}),
    };
    const withApplied = (res: SendResult): SendResult =>
      res.kind === 'accepted' && modelSwitch ? { kind: 'accepted', appliedModel: modelSwitch } : res;
    const useControlled = Boolean(
      control.approvalUiEnabled
      && mediaPolicy.mode === 'ask'
      && typeof client.sendControlledInput === 'function',
    );
    const command: ReturnType<PilotInputClient['sendInput']> | Command<ControlledInputReceipt> = useControlled
      ? client.sendControlledInput!(sessionId, text, requestId, {
        ...sharedOptions,
        mediaPolicy: {
          version: 1,
          mode: 'ask',
          failFastOnApproval: Boolean(control.failFastOnApproval),
          approvalTimeoutMs: clampPilotApprovalTimeoutMs(control.approvalTimeoutMs),
          turnDeadlineAt: new Date(startedAt + pilotTurnLimitMs()).toISOString(),
        },
      } satisfies PilotControlledInputOptions)
      : client.sendInput(sessionId, text, requestId, {
        ...sharedOptions,
        mediaPolicy,
      } satisfies PilotSendInputOptions);
    const guardedAttempt = async (): Promise<SendResult> => {
      const policy = await stricterPolicy(mediaPolicy);
      // Once a send may have reached Pilot, a Stop must retain the record until settlement.
      if (stopping()) return { kind: attempted ? 'uncertain' : 'stopped' };
      if (policy) return { kind: 'policy-tightened', policy };
      attempted = true;
      const result = await attempt(command);
      if (stoppedByTransport || (restrictedByTransport && stopping())) return { kind: 'uncertain' };
      return restrictedByTransport ? { kind: 'policy-tightened', policy: restrictedByTransport } : result;
    };
    let result = await guardedAttempt();
    if (result.kind !== 'uncertain') return withApplied(result);
    result = await guardedAttempt();
    if (result.kind !== 'uncertain') return withApplied(result);
    checkStopped();
    try {
      await observePilotRequest('get_input', () =>
        client.getInput(sessionId, requestId, AbortSignal.any([signal, AbortSignal.timeout(deadlineMs)])),
      );
      return withApplied({ kind: 'accepted' });
    } catch (error) {
      checkStopped();
      if (errorCode(error) !== 'not_found') return { kind: 'uncertain' };
    }
    return withApplied(await guardedAttempt());
  };

  const fail = async (error: string, clear: boolean, code?: string): Promise<PilotTurnOutcome> => {
    if (clear) await clearActiveInput(requestId);
    return failedTurn(error, code);
  };

  try {
    if (!stripNul(input.text).trim()) return { state: 'failed', error: PILOT_MESSAGES.emptyMessage };
    const turnUserMessage = turn.chat.messages.find(item => item.role === 'user' && item.id === turn.turnUserMessageId);
    const turnAttachments = input.attachments ?? [...chat.messages].reverse().find(m => m.role === 'user')?.attachments;
    const blockedSocial = evaluateBlockedSocialVideoTurn({
      text: input.text,
      attachments: turnAttachments,
      mode: input.mode,
      intent: chat.intent,
      isTvConversation: isTvPilotConversation(chat),
      tvHandoff: turnUserMessage?.hiddenInstructions,
    });
    const showBlocked = async (blocked: BlockedSocialVideoTurnMatch): Promise<PilotTurnOutcome> => {
      log('intercepted blocked social video link before Pilot dispatch', {
        chatId: chat.id, requestId, platform: blocked.platform, code: blocked.code,
      });
      await deps.onEvent?.({
        type: 'message.complete',
        messageId: `tv-social-url-guard:${requestId}`,
        text: blocked.message,
      });
      await deps.persist();
      return { state: 'idle' };
    };
    // A blocked turn needs no Pilot client unless there is an input to settle.
    const earlier = chat.remote?.activeInput;
    if (blockedSocial && !earlier) return await showBlocked(blockedSocial);

    let client: PilotInputClient;
    try {
      client = sessions.createPilotClient(turn);
    } catch (error) {
      checkStopped();
      return failedTurn(sessionErrorMessage(error), errorCode(error));
    }

    // An earlier input is still recorded: its turn was shown as stopped or failed, so it must not keep
    // running. Cancel it and wait for Pilot's answer before sending the next one.
    const sameInput = earlier && (earlier.requestId === requestId || earlier.originalRequestId === originalRequestId);
    if (sameInput) {
      requestId = earlier.requestId;
      if (earlier.needsSessionSummary) summarySessionId = earlier.sessionId;
    }
    if (earlier && (!sameInput || blockedSocial)) {
      earlier.stopRequested = true;
      await deps.persist();
      const settled = await settlePilotInput(client, earlier, { signal, waitMs: deps.stopConfirmMs ?? PILOT_STOP_CONFIRM_MS });
      checkStopped();
      if (settled.kind === 'unreachable') return withPilotFailureReason({ state: 'failed', error: PILOT_MESSAGES.unavailable }, 'pilot_unavailable');
      if (settled.kind === 'running') return { state: 'failed', error: PILOT_MESSAGES.previousTurnRunning };
      if (!sameInput) deps.onEarlierInputSettled?.(settled.kind === 'failed'
        ? failedTurn(pilotFailureMessage(settled.reason), settled.reason)
        : { state: settled.kind === 'completed' ? 'idle' : 'cancelled' });
      // An input Pilot does not hold has no events to step over.
      await clearActiveInput(earlier.requestId, settled.kind === 'absent'
        ? undefined
        : await endCursor(client, chat, earlier, settled.kind === 'completed' ? settled.finalCursor : null, signal));
    }

    if (blockedSocial) return await showBlocked(blockedSocial);

    // Reuse the stored policy for the same input; never loosen it. A stricter policy
    // replaces the input after cancellation rather than mutating its idempotent payload.
    // TV Studio conversations tighten 'auto' -> 'ask' while strictly preserving 'forbid'.
    let mediaPolicy = tightenMediaPolicyForTv(
      validMediaPolicy(sameInput ? earlier.mediaPolicy : input.mediaPolicy),
      isTvPilotConversation(chat),
    );
    if (sameInput && earlier.stopRequested) {
      // Never replay a turn stopped by a TV billing/approval circuit breaker after a process restart.
      if (isTvGuardStopReason(earlier.stopReason)) {
        const waitMs = deps.stopConfirmMs ?? PILOT_STOP_CONFIRM_MS;
        const settled = await settlePilotInput(client, earlier, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(waitMs)]),
          waitMs,
        });
        checkStopped();
        if (settled.kind === 'running' || settled.kind === 'unreachable') {
          return {
            state: 'failed',
            error: settled.kind === 'running' ? PILOT_MESSAGES.previousTurnRunning : PILOT_MESSAGES.unavailable,
          };
        }
        await clearActiveInput(
          earlier.requestId,
          settled.kind === 'absent'
            ? undefined
            : await endCursor(client, chat, earlier, settled.kind === 'completed' ? settled.finalCursor : null, signal),
        );
        return { state: 'idle' };
      }
      return await replaceAndRetry(client, earlier, mediaPolicy);
    }
    const restricted = await stricterPolicy(mediaPolicy);
    if (restricted) {
      if (sameInput) return await replaceAndRetry(client, earlier, restricted);
      mediaPolicy = restricted;
    }

    // Step 1: the session and the conversation's game.
    let session: PilotSession;
    try {
      const selection = publishTurnAttachment(turn);
      const visibleGameId = chat.artifacts.find(item => item.id === chat.activeArtifactId && item.kind === 'game-project')?.projectId;
      const bound = visibleGameId ?? chat.remote?.session?.gameId;
      const knownInChat = Boolean(selection && chat.artifacts.some(item => item.kind === 'game-project' && item.projectId === selection.id));
      if (selection && bound && selection.id !== bound && !knownInChat) return { state: 'failed', error: 'The selected game differs from this conversation. Reopen Publish on the intended game.' };
      session = await sessions.ensureSession(turn);
    } catch (error) {
      checkStopped();
      return failedTurn(sessionErrorMessage(error), errorCode(error));
    }
    checkStopped();

    let game: PilotGame | null = null;
    if (session.game?.gameId) {
      try {
        game = await deps.readGame(session.game.gameId);
      } catch {
        checkStopped();
        return { state: 'failed', error: PILOT_MESSAGES.gameNotFound };
      }
      await deps.onGameBound?.(session.game.gameId, game);
    }

    // Hints carried on conversation artifacts or user message attachments (e.g. Design Studio scenario and title).
    const chatProjectHint = (record: ChatProjectRecord): Omit<PilotContextProject, 'record'> => {
      if (record.studio === 'tv') {
        const artifact = chat.artifacts.findLast(item =>
          item.kind === 'web' && parseTvStudioArtifactUrl(item.url)?.projectId === record.projectId);
        const attachment = chat.messages.flatMap(message => message.attachments ?? [])
          .findLast(item => item.kind === 'tv-project' && item.id === record.projectId);
        const title = artifact?.title || attachment?.title;
        return title ? { title } : {};
      }
      const artifactKind = record.studio === 'design' ? 'design-project' : record.studio === 'motion' ? 'motion-project' : 'game-project';
      const artifact = chat.artifacts.findLast(item =>
        item.kind === artifactKind && (item.projectId === record.projectId || item.id === `${record.studio}:${record.projectId}` || item.id === record.projectId));
      const attachment = chat.messages.flatMap(message => message.attachments ?? [])
        .findLast(item => item.kind === artifactKind && item.id === record.projectId);
      const title = artifact?.title || attachment?.title;
      const scenario = artifact?.scenario || attachment?.scenario;
      return {
        ...(title ? { title } : {}),
        ...(scenario ? { scenario } : {}),
      };
    };

    const describeProject = async (record: ChatProjectRecord, preloadedGame?: PilotGame | null): Promise<PilotContextProject> => {
      const card = preloadedGame !== undefined
        ? (preloadedGame ?? undefined)
        : (record.studio === 'game' ? await deps.readGame(record.projectId).catch(() => undefined) : undefined);
      const hint = chatProjectHint(record);
      const extra = await deps.readProjectMeta?.(record).catch(() => undefined);
      return {
        record,
        ...hint,
        ...(card ? { game: card } : {}),
        ...(extra ?? {}),
      };
    };

    const publish = publishTurnAttachment(turn);
    const readWorkspaceDefaults = createTurnWorkspaceDefaultsReader(deps.resolveWorkspaceDefaultMediaModels, mediaPolicy, signal);

    // The turn context lists the active project first, then the conversation's most recently added other projects.
    const turnContext = async (current: PilotSession, hasCompactedHistory: boolean) => {
      const activeId = current.game?.gameId;
      let activeRecord: ChatProjectRecord | undefined;
      let activeTvCanvas: TvCanvasSummaryInput | undefined;
      const turnAttachments = chat.messages.find(item => item.role === 'user' && item.id === turn.turnUserMessageId)?.attachments;
      const explicitProjectTarget = attachedProjectTarget(turnAttachments);
      if (explicitProjectTarget) {
        if (explicitProjectTarget.studio === 'tv') {
          const tvProjectId = explicitProjectTarget.projectId;
          // TV Studio projects are cloud-managed in `opentv-api` (never persisted in `agent_chat_projects` or Shelf);
          // write access is enforced by `opentv-api` via the caller's resolved workspace actor.
          activeRecord = {
            studio: 'tv',
            projectId: tvProjectId,
            access: 'rw',
            addedAt: 0,
          };
          const activeArtifact = chat.activeArtifactId
            ? chat.artifacts.find(item => item.id === chat.activeArtifactId)
            : undefined;
          const activeTarget = activeArtifact?.kind === 'web' ? parseTvStudioArtifactUrl(activeArtifact.url) : null;
          const matchedCanvasId =
            (activeTarget?.projectId === tvProjectId ? activeTarget.canvasId : undefined)
            ?? chat.artifacts
              .map(item => (item.kind === 'web' ? parseTvStudioArtifactUrl(item.url) : null))
              .findLast(target => target?.projectId === tvProjectId && target.canvasId)?.canvasId;
          activeTvCanvas = {
            projectId: tvProjectId,
            ...(matchedCanvasId ? { canvasId: matchedCanvasId } : {}),
          };
        } else {
          // Match the explicitly attached or annotated project even when mounted read-only (`ro`), so a read-only
          // target never silently falls back to editing an unrelated writable project in the same conversation.
          activeRecord = current.projects.find(
            item => item.studio === explicitProjectTarget.studio && item.projectId === explicitProjectTarget.projectId,
          );
        }
      }
      let missingMotionSelection = false;
      if (!activeRecord && chat.activeArtifactId) {
        const activeArtifact = chat.artifacts.find(item => item.id === chat.activeArtifactId);
        const tvTarget = activeArtifact?.kind === 'web' ? parseTvStudioArtifactUrl(activeArtifact.url) : null;
        if (tvTarget && /^[\w-]{1,128}$/.test(tvTarget.projectId)) {
          activeRecord = {
            studio: 'tv',
            projectId: tvTarget.projectId,
            access: 'rw',
            addedAt: 0,
          };
          activeTvCanvas = {
            projectId: tvTarget.projectId,
            ...(tvTarget.canvasId ? { canvasId: tvTarget.canvasId } : {}),
          };
        } else {
          const activeStudio = activeArtifact?.kind === 'game-project'
            ? 'game'
            : activeArtifact?.kind === 'design-project'
              ? 'design'
              : activeArtifact?.kind === 'motion-project' || activeArtifact?.kind === 'motion-export'
                ? 'motion'
                : undefined;
          if (activeStudio && activeArtifact?.projectId) {
            activeRecord = current.projects.find(item => item.studio === activeStudio && item.projectId === activeArtifact.projectId);
          }
          missingMotionSelection = activeStudio === 'motion' && !activeRecord;
        }
      }
      if (!activeRecord && !missingMotionSelection && activeId) {
        activeRecord = current.projects.find(item => item.studio === 'game' && item.projectId === activeId)
          ?? { studio: 'game' as const, projectId: activeId, ...(current.game?.shelfProjectId ? { shelfProjectId: current.game.shelfProjectId } : {}), access: 'rw' as const, addedAt: 0 };
      }
      if (!activeRecord && !missingMotionSelection) {
        const latestDesignArtifact = chat.artifacts.findLast(item => item.kind === 'design-project' && item.projectId);
        if (latestDesignArtifact?.projectId) {
          activeRecord = current.projects.find(
            item => item.studio === 'design' && item.projectId === latestDesignArtifact.projectId && item.access === 'rw',
          ) ?? current.projects.find(
            item => item.studio === 'design' && item.projectId === latestDesignArtifact.projectId,
          );
        }
      }
      const others = current.projects
        .filter(item => !(activeRecord && item.studio === activeRecord.studio && item.projectId === activeRecord.projectId))
        .reverse()
        .slice(0, TURN_CONTEXT_MAX_REFERENCES);
      const [activeContext, listed] = await Promise.all([
        activeRecord
          ? describeProject(activeRecord, activeRecord.studio === 'game' && activeRecord.projectId === activeId ? game : undefined)
          : Promise.resolve(undefined),
        Promise.all(others.map(record => describeProject(record))),
      ]);
      const clarification = resolveCloudTurnClarification(turn, {
        hasActiveOrReferencedProjects: Boolean(activeContext) || listed.length > 0,
        hasAttachments: Boolean(turnUserMessage?.attachments?.length),
        hasPublishSelection: Boolean(publish),
        hasCompactedHistory,
        failFastOnApproval: input.failFastOnApproval === true,
        supportsChoiceCard:
          turnUserMessage?.supportsChoiceCard === true
          && turnUserMessage?.interactionTrack === 'creative-align',
      });
      const options = turnOptions(turn);
      const workspaceDefaults = filterWorkspaceDefaultModels(await readWorkspaceDefaults(), options);
      const text = withTurnContextWorkspaceDefaults(workspaceDefaults, () => formatTurnContext(
        conversationEntryMode(chat), activeContext, listed, options, clarification,
        current.outputs ? { path: projectMountPath(OUTPUTS_MOUNT, current.outputs), access: current.outputs } : undefined,
      ));
      return { text, workId: activeRecord?.projectId, activeRecord, activeTitle: activeContext?.title, tvCanvas: activeTvCanvas };
    };

    // Step 2: the input. Attachments go into a project mounted into the session first, where Pilot reads them: the
    // game's project when the session may write it, otherwise the conversation's own attachments project, mounted
    // read-only once the files are in it (OPEND-6562). A read-only mount shows a project as it was when mounted, so
    // files copied into a game the person may only read would not show.
    const handOver = async (attachments: NonNullable<PilotTurnDeps['attachments']>, current: PilotSession): Promise<PilotHandover> => {
      const bound = current.game;
      const writable = bound && (current.projects.find(item => item.studio === 'game' && item.projectId === bound.gameId)?.access ?? 'rw') === 'rw';
      if (bound?.shelfProjectId && writable) {
        const handed = await attachments.handOver({ shelfProjectId: bound.shelfProjectId, mountDir: projectMountPath(bound.gameId, 'rw') });
        if (handed.copiedToShelf) {
          await sessions.remountProject?.(turn, current, {
            projectId: bound.gameId,
            shelfProjectId: bound.shelfProjectId,
            access: 'rw',
          });
        }
        return handed;
      }
      if (!attachments.hasFiles) return attachments.handOver(undefined);
      const shelfProjectId = await attachments.conversationProject();
      const handed = await attachments.handOver({ shelfProjectId, mountDir: projectMountPath(ATTACHMENTS_MOUNT, 'ro') });
      await sessions.mountAttachments(turn, current, shelfProjectId);
      return handed;
    };
    const buildInput = async (current: PilotSession) => {
      if (current.fresh) summarySessionId = current.sessionId;
      const publishInstructions = await pilotPublishInstructions(publish, current.game, deps.appOrigin, game?.orientation, deps.readPublishRevision);
      const handed = deps.attachments ? await handOver(deps.attachments, current) : undefined;
      const summary = summarySessionId === current.sessionId ? await sessions.sessionSummary(turn) : '';
      const context = await turnContext(current, Boolean(summary.trim()));
      const entryMode = conversationEntryMode(chat);
      const userTurnCount = chat.messages.filter(item => item.role === 'user').length;
      const designMounts = current.projects.filter(item => item.studio === 'design');
      const designScenario = resolveTurnDesignScenario(chat, turnUserMessage);
      const attachedTemplateIds = (turnUserMessage?.attachments ?? [])
        .filter(item => item.kind === 'design-template' && typeof item.id === 'string' && item.id.trim())
        .map(item => item.id.trim());
      const attachedDesignSystemIds = resolveTurnDesignSystemIds(
        turnUserMessage,
        raw => designCatalog().system(raw)?.id,
      );
      const activeDesignArtifact = chat.artifacts.find(item => item.id === chat.activeArtifactId && item.kind === 'design-project');
      const activeDesignRecord = context.activeRecord?.studio === 'design' ? context.activeRecord : undefined;
      const hasMotionProject =
        context.activeRecord?.studio === 'motion'
        || current.projects.some(item => item.studio === 'motion')
        || chat.artifacts.some(item => item.kind === 'motion-project' || item.kind === 'motion-export')
        || (turnUserMessage?.attachments ?? []).some(
          item => item.kind === 'motion-project' || item.kind === 'motion-template',
        );
      const designGuidance = pilotDesignRuntimeGuidance({
        entryMode,
        ...(designScenario ? { designScenario } : {}),
        hasWritableDesignProject: designMounts.some(item => item.access === 'rw'),
        hasReadOnlyDesignProject: designMounts.some(item => item.access === 'ro'),
        hasMotionProject,
        hasGameProject: Boolean(current.game) || current.projects.some(item => item.studio === 'game'),
        hasPublishInstructions: Boolean(publishInstructions),
        activeDesignAccess: activeDesignRecord?.access,
        activeDesignProjectId: activeDesignRecord?.projectId,
        activeDesignTitle: activeDesignRecord ? context.activeTitle : undefined,
        isFollowUpTurn: userTurnCount > 1,
        isSlidesDeck: entryMode === 'slides' || designScenario === 'deck' || activeDesignArtifact?.scenario === 'deck',
        attachedTemplateIds,
        attachedDesignSystemIds,
      });
      // Only reconstitute validated TV selections. Free-form hidden instructions stay local.
      const text = await buildPilotInput({
        text: input.text,
        tvAdaptation: adaptationTurnGuidance(entryMode, turn.chat.messages, turnUserMessage),
        attachments: handed?.text,
        publishInstructions,
        designGuidance,
        turnContext: context.text,
        tvCanvas: context.tvCanvas,
        summary,
      });
      const target = current.mediaTarget;
      const studio = deps.hasAmrGrant && deps.owner?.userId && deps.owner.workspaceId && target
        && target.studio === context.activeRecord?.studio && target.projectId === context.activeRecord.projectId
        && target.shelfProjectId && target.shelfProjectId === context.activeRecord.shelfProjectId
        && context.activeRecord.access === 'rw'
        ? target.studio : undefined;
      const mediaProduct: SuperAgentPilotInput['mediaProduct'] = studio === 'design' || studio === 'game' ? studio : undefined;
      return { text, attachments: handed?.attachments ?? [], workId: context.workId, mediaProduct };
    };
    let built: Awaited<ReturnType<typeof buildInput>>;
    try {
      built = await buildInput(session);
    } catch (error) {
      checkStopped();
      if (errorCode(error) !== 'session_missing') return failedTurn(handOverErrorMessage(error), errorCode(error));
      // Pilot no longer has the session the turn's files were to be mounted into: start a new one, as a send would.
      log('Pilot session missing; rebuilding', { chatId: chat.id, sessionId: session.sessionId });
      try {
        session = await sessions.rebuildSession(turn);
      } catch (rebuildError) {
        checkStopped();
        return failedTurn(sessionErrorMessage(rebuildError), errorCode(rebuildError));
      }
      checkStopped();
      try {
        built = await buildInput(session);
      } catch (retryError) {
        checkStopped();
        return failedTurn(handOverErrorMessage(retryError), errorCode(retryError));
      }
    }
    checkStopped();

    let after = await startCursor(client, session, chat.remote?.cursor, signal);
    checkStopped();

    // Step 3: record the send ID and where the turn's events start, then send.
    const approvalUiEnabled = (sameInput ? earlier.approvalUiEnabled : input.approvalUiEnabled) && mediaPolicy.mode === 'ask'
      ? (true as const)
      : undefined;
    const failFastOnApproval = sameInput ? earlier.failFastOnApproval : input.failFastOnApproval;
    const approvalTimeoutMs = sameInput ? earlier.approvalTimeoutMs : input.approvalTimeoutMs;
    // Replaying a legacy input must not enable a new route. A lost target must never silently switch products.
    const mediaProduct = sameInput ? earlier.mediaProduct : replacement ? replacement.mediaProduct : built.mediaProduct;
    if (mediaProduct && mediaProduct !== built.mediaProduct) return failedTurn(PILOT_MESSAGES.mediaPolicyChanged);
    const record: SuperAgentPilotInput = {
      requestId, sessionId: session.sessionId, startedAt, mediaPolicy,
      ...(mediaProduct ? { mediaProduct } : {}),
      ...(approvalUiEnabled ? { approvalUiEnabled } : {}),
      ...(failFastOnApproval !== undefined ? { failFastOnApproval } : {}),
      ...(approvalTimeoutMs !== undefined ? { approvalTimeoutMs } : {}),
      ...(requestId !== originalRequestId ? { originalRequestId } : {}),
      ...(summarySessionId === session.sessionId ? { needsSessionSummary: true } : {}),
    };
    const control = { approvalUiEnabled, failFastOnApproval, approvalTimeoutMs, mediaProduct };
    chat.remote = {
      ...chat.remote,
      activeInput: record,
      ...(typeof after === 'string' ? { cursor: { sessionId: session.sessionId, value: after } } : {}),
    };
    await recordBeforeSend();

    let result = await deliver(client, session, built, requestId, mediaPolicy, control);
    if (result.kind === 'policy-tightened') return await replaceAndRetry(client, record, result.policy);
    if (result.kind === 'session-missing') {
      const policy = await stricterPolicy(mediaPolicy);
      if (policy) return await replaceAndRetry(client, record, policy);
      log('Pilot session missing; rebuilding', { chatId: chat.id, sessionId: session.sessionId });
      try {
        session = await sessions.rebuildSession(turn);
      } catch (error) {
        checkStopped();
        return fail(sessionErrorMessage(error), true, errorCode(error));
      }
      checkStopped();
      record.sessionId = session.sessionId;
      if (session.fresh) summarySessionId = session.sessionId;
      record.needsSessionSummary = summarySessionId === session.sessionId || undefined;
      after = null;
      await recordBeforeSend();
      try {
        built = await buildInput(session);
      } catch (error) {
        checkStopped();
        return fail(handOverErrorMessage(error), true, errorCode(error));
      }
      checkStopped();
      if (mediaProduct && mediaProduct !== built.mediaProduct) return fail(PILOT_MESSAGES.mediaPolicyChanged, true);
      result = await deliver(client, session, built, requestId, mediaPolicy, control);
      if (result.kind === 'policy-tightened') return await replaceAndRetry(client, record, result.policy);
      if (result.kind === 'session-missing') return fail(PILOT_MESSAGES.sessionLost, true, 'session_missing');
    }
    switch (result.kind) {
      case 'stopped':
        await clearActiveInput(requestId);
        return { state: 'cancelled' };
      case 'uncertain': {
        const policy = await stricterPolicy(mediaPolicy);
        if (record.stopRequested) {
          // Stop may have arrived before the input reached Pilot. Repeat the cancel, but do
          // not conclude that the old input is gone or try to replace it.
          const waitMs = deps.stopConfirmMs ?? PILOT_STOP_CONFIRM_MS;
          const settled = await settlePilotInput(client, record, {
            signal: AbortSignal.any([signal, AbortSignal.timeout(waitMs)]), waitMs,
          });
          checkStopped();
          if (settled.kind === 'absent') {
            await clearActiveInput(requestId);
            return { state: 'cancelled' };
          }
          if (settled.kind === 'unreachable' || settled.kind === 'running') return { state: 'cancelled' };
          // Like an accepted send, an input that finished before Stop wins on Pilot's answer.
          return await followToEnd({ chat, deps, client, record, after, ...(session.game ? { game: session.game } : {}) });
        }
        if (policy) return await replaceAndRetry(client, record, policy);
        // Pilot may hold the input: the turn keeps running and is picked up to reconcile it (OPEND-6671).
        log('Could not tell whether Pilot holds the input; the turn will be picked up', { chatId: chat.id, requestId });
        return { state: 'unreachable' };
      }
      case 'conflict':
        log('Pilot input ID already used by a different input', { chatId: chat.id, requestId, code: errorCode(result.error) });
        return fail(PILOT_MESSAGES.rejected, false, errorCode(result.error));
      case 'rejected':
        log('Pilot rejected the input', { chatId: chat.id, requestId, code: errorCode(result.error) });
        return fail(rejectionMessage(result.error), true, errorCode(result.error));
      default:
        break;
    }

    // Sending and reconciling an uncertain send have their own deadlines. Save the
    // confirmed acceptance time separately so they do not consume the queue budget,
    // and reconnecting does not restart that budget.
    record.acceptedAt = Date.now();
    if (
      result.appliedModel
      && chat.remote?.session
      && chat.model === `${result.appliedModel.provider}/${result.appliedModel.id}`
    ) {
      chat.remote.session.modelProvider = result.appliedModel.provider;
      chat.remote.session.modelId = result.appliedModel.id;
    }
    await deps.persist();
    const policyAfterSend = await stricterPolicy(mediaPolicy);
    if (policyAfterSend && !record.stopRequested) return await replaceAndRetry(client, record, policyAfterSend);

    // Stop may have asked Pilot to cancel before the input arrived; ask again now that Pilot holds it.
    if (record.stopRequested) await cancelPilotInput(client, record, signal);

    // When Pilot cannot be asked, the input stays recorded and the turn is picked up again.
    return await followToEnd({
      chat,
      deps,
      client,
      record,
      after,
      ...(session.game ? { game: session.game } : {}),
    });
  } catch (error) {
    if (error instanceof TurnStopped) return { state: 'stopped' };
    throw error;
  }
}

/**
 * Picks up a turn whose input was sent before this process started (OPEND-6093): continues showing its
 * events after the recorded cursor and ends the turn on Pilot's state, exactly as the original turn would.
 * An input whose stop was requested is cancelled first.
 */
export async function resumePilotTurn(turn: PilotTurn, deps: PilotTurnDeps): Promise<PilotResumeOutcome> {
  const { chat } = turn;
  const record = chat.remote?.activeInput;
  if (!record) return { state: 'failed', error: PILOT_MESSAGES.turnLost, terminalCode: 'TURN_LOST' };
  const { checkStopped } = turnGuards(chat, deps);
  try {
    let client: PilotInputClient;
    try {
      client = deps.sessions.createPilotClient(turn);
    } catch {
      return { state: 'unreachable' };
    }
    if (record.stopRequested && await cancelPilotInput(client, record, deps.signal) === 'unreachable') {
      checkStopped();
      return { state: 'unreachable' };
    }
    checkStopped();
    // The turn recorded where its events start unless its session was new, whose events start at the beginning.
    const recorded = chat.remote?.cursor;
    const after = recorded?.sessionId === record.sessionId ? recorded.value : null;
    const replies = record.settledReplies ?? 0;
    const draft = chat.messages.find(message => message.id === pilotMessageId(record.requestId, replies))?.text ?? '';
    const session = chat.remote?.session;
    return await followToEnd({
      chat,
      deps,
      client,
      record,
      after,
      resume: { replies, draft },
      ...(session?.gameId
        ? { game: { gameId: session.gameId, ...(session.shelfProjectId ? { shelfProjectId: session.shelfProjectId } : {}) } }
        : {}),
    });
  } catch (error) {
    if (error instanceof TurnStopped) return { state: 'stopped' };
    throw error;
  }
}
