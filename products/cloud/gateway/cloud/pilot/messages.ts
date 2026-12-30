import { PILOT_SAVE_UNCONFIRMED_MESSAGE, PILOT_MODEL_AUTH_FAILED_MESSAGE } from '../../../shared/pilot-errors.ts';
import { isPilotModelUnavailableCode } from './sessions.ts';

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
  saveUnconfirmed: PILOT_SAVE_UNCONFIRMED_MESSAGE,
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

/**
 * The message for an input Pilot reports as failed, by Pilot's reason (protocol v1, "input and session failure").
 * Pilot's own `error.message` is a fixed Chinese sentence, so the conversation shows these translated sentences
 * instead. For other generic failures, Pilot's `error.retryable` decides whether to suggest trying again;
 * without it the reason counts as retryable, as the protocol says.
 */
export function pilotFailureMessage(reason: string | null | undefined, retryable?: boolean, errorCode?: string): string {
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
      retryable = false;
      break;
  }
  // Only replace generic failures. A nested commit error must not hide the reason's recovery instructions.
  if (reason === 'shelf_commit_failed' || errorCode === 'shelf_commit_failed') return PILOT_MESSAGES.saveUnconfirmed;
  return retryable === false ? PILOT_MESSAGES.turnFailed : PILOT_MESSAGES.turnFailedRetry;
}
