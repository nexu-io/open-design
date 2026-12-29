/**
 * Mid-turn Pilot session settings updates (OPEND-6402).
 *
 * When a Pilot turn is actively running, switching the conversation's model calls
 * `POST /v1/sessions/{id}/settings` using the active turn's grant so the next model request
 * in the running turn picks up the new model without interrupting the in-flight completion.
 * The request ID (`og-model:<chatId>:<seq>`) is persisted before calling Pilot so retries
 * after uncertain or network failures reuse the same deduplication key.
 */
import type { ModelSelection, PilotClient, SessionSettings } from '@powerformer-internal/pilot-sdk';
import type { SuperAgentChat } from '../../../shared/super-agent.ts';
import { observePilotRequest } from '../../../src/observability/gateway-metrics.ts';
import { CloudTurnError } from './models.ts';
import { PILOT_MESSAGES } from './run.ts';

/** Deadline for one `updateSettings` call to Pilot. */
export const PILOT_SETTINGS_DEADLINE_MS = 15_000;

export const PILOT_MODEL_SWITCH_MESSAGES = {
  modelUnavailable: PILOT_MESSAGES.modelUnavailable,
  modelNotEntitled: PILOT_MESSAGES.modelNotEntitled,
  noWorkspaceAccess: PILOT_MESSAGES.noWorkspaceAccess,
  rateLimited: PILOT_MESSAGES.rateLimited,
  unavailable: 'Could not reach the cloud Agent. Try again.',
  switchUnavailable: 'Switching models is not available right now.',
  sessionNotFound: 'The cloud Agent session is no longer active. Send a message to continue.',
  switchConflict: 'Could not switch the cloud model. Try again.',
  sessionRequired: 'Sign in again to use cloud models.',
} as const;

/** The Pilot settings request ID for a conversation's model-switch sequence number. */
export function pilotModelSwitchRequestId(chatId: string, seq: number): string {
  return `og-model:${chatId}:${seq}`;
}

function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

function mapPilotSettingsError(error: unknown): { cloudError: CloudTurnError; clearPending: boolean } {
  switch (errorCode(error)) {
    case 'unknown_model':
      return {
        cloudError: new CloudTurnError(400, 'MODEL_UNAVAILABLE', PILOT_MODEL_SWITCH_MESSAGES.modelUnavailable),
        clearPending: true,
      };
    case 'invalid_request':
      return {
        cloudError: new CloudTurnError(400, 'MODEL_SWITCH_UNAVAILABLE', PILOT_MODEL_SWITCH_MESSAGES.switchUnavailable),
        clearPending: true,
      };
    case 'model_not_entitled':
      return {
        cloudError: new CloudTurnError(403, 'MODEL_NOT_ENTITLED', PILOT_MODEL_SWITCH_MESSAGES.modelNotEntitled),
        clearPending: true,
      };
    case 'workspace_forbidden':
      return {
        cloudError: new CloudTurnError(403, 'NO_WORKSPACE_ACCESS', PILOT_MODEL_SWITCH_MESSAGES.noWorkspaceAccess),
        clearPending: true,
      };
    case 'unauthorized':
    case 'ticket_expired':
      return {
        cloudError: new CloudTurnError(401, 'AMR_SESSION_REQUIRED', PILOT_MODEL_SWITCH_MESSAGES.sessionRequired),
        clearPending: true,
      };
    case 'not_found':
      return {
        cloudError: new CloudTurnError(404, 'SESSION_NOT_FOUND', PILOT_MODEL_SWITCH_MESSAGES.sessionNotFound),
        clearPending: true,
      };
    case 'request_conflict':
      return {
        cloudError: new CloudTurnError(409, 'MODEL_SWITCH_CONFLICT', PILOT_MODEL_SWITCH_MESSAGES.switchConflict),
        clearPending: true,
      };
    case 'rate_limited':
      return {
        cloudError: new CloudTurnError(429, 'RATE_LIMITED', PILOT_MODEL_SWITCH_MESSAGES.rateLimited),
        clearPending: false,
      };
    default:
      return {
        cloudError: new CloudTurnError(503, 'PILOT_UNAVAILABLE', PILOT_MODEL_SWITCH_MESSAGES.unavailable),
        clearPending: false,
      };
  }
}

export type PilotModelSwitchPersistPhase = 'before' | 'commit' | 'clear';

/**
 * Applies a model switch on an active Pilot session via `updateSettings`.
 *
 * - Persists the pending request ID before calling Pilot.
 * - Reuses the persisted request ID when retrying the same `(sessionId, provider, id)`.
 * - Updates `chat.model` and `chat.remote.session` only after Pilot accepts the command.
 * - Keeps `pending` on uncertain / transient failures so the next retry reuses the same ID,
 *   and clears `pending` on terminal Pilot rejections (400 / 401 / 403 / 404 / 409).
 */
export async function applyPilotModelSettings(params: {
  chat: SuperAgentChat;
  sessionId: string;
  model: ModelSelection;
  client: Pick<PilotClient, 'updateSettings'>;
  persist: (phase: PilotModelSwitchPersistPhase) => Promise<unknown>;
  clientRequestId?: string;
  signal?: AbortSignal;
  deadlineMs?: number;
  log?: (message: string, detail?: Record<string, unknown>) => void;
}): Promise<void> {
  const { chat, sessionId, model, client, persist, clientRequestId, signal, log } = params;
  const deadlineMs = params.deadlineMs ?? PILOT_SETTINGS_DEADLINE_MS;
  const settings: SessionSettings = { model };
  const previous = chat.remote?.modelSwitch;
  const pending = previous?.pending;
  const reusePending = Boolean(
    pending
    && pending.sessionId === sessionId
    && pending.modelProvider === model.provider
    && pending.modelId === model.id,
  );
  let seq = reusePending ? previous!.seq : (previous?.seq ?? 0) + 1;

  for (let attempt = 0; ; attempt += 1) {
    const requestId = attempt === 0 && reusePending
      ? pending!.requestId
      : pilotModelSwitchRequestId(chat.id, seq);
    const nextSwitch = {
      seq,
      pending: {
        requestId,
        sessionId,
        modelProvider: model.provider,
        modelId: model.id,
        ...(clientRequestId ? { clientRequestId } : {}),
      },
    };
    chat.remote = { ...chat.remote, modelSwitch: nextSwitch };
    await persist('before');

    const timeout = AbortSignal.timeout(deadlineMs);
    const callSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      await observePilotRequest('update_settings', () =>
        client.updateSettings(sessionId, settings, requestId).execute(callSignal),
      );
    } catch (error) {
      const code = errorCode(error);
      if (code === 'request_conflict' && attempt === 0) {
        seq += 1;
        continue;
      }
      const { cloudError, clearPending } = mapPilotSettingsError(error);
      log?.('Pilot session model update failed', {
        chatId: chat.id,
        sessionId,
        requestId,
        code: code ?? null,
        status: cloudError.status,
      });
      if (clearPending && chat.remote?.modelSwitch?.pending?.requestId === requestId) {
        delete chat.remote.modelSwitch.pending;
        await persist('clear').catch(() => {});
      }
      throw cloudError;
    }

    if (chat.remote?.modelSwitch?.pending?.requestId === requestId) {
      delete chat.remote.modelSwitch.pending;
    }
    chat.model = `${model.provider}/${model.id}`;
    if (chat.remote?.session) {
      chat.remote.session.modelProvider = model.provider;
      chat.remote.session.modelId = model.id;
    }
    await persist('commit');
    log?.('Pilot session model updated', {
      chatId: chat.id,
      sessionId,
      requestId,
      model: `${model.provider}/${model.id}`,
    });
    return;
  }
}
