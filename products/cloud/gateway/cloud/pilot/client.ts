/**
 * Pilot SDK client shared by the cloud conversation modules (OPEND-5964 model list, OPEND-5965 sessions, OPEND-6604 approvals).
 *
 * Configuration:
 * - `PILOT_URLS`: one or more Pilot HTTP addresses, comma-separated. Without it the client is not created
 *   and cloud models are reported as unavailable.
 * - `PILOT_TICKET_FILE` or `PILOT_TICKET`: the ticket sent to Pilot. This is a development stand-in; the
 *   fallback for deployments that do not configure AMR Pilot authorization.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFile } from 'node:fs/promises';
import type {
  ClientOptions,
  Command,
  ControlledInputOptions,
  ControlledMediaPolicy,
  PilotClient,
  SendInputOptions,
} from '@powerformer-internal/pilot-sdk';
import {
  DEFAULT_SUPER_AGENT_APPROVAL_TIMEOUT_MS,
  isPaidGenerationPolicy,
  type PilotMediaPolicy,
} from '../../../shared/super-agent.ts';
import { loadPilotSdk } from '../internal-sdk.ts';

export const PILOT_MAX_APPROVAL_TIMEOUT_MS = 900_000;

type PilotRouting = {
  /** Derived from the authorized turn mount, never from chat settings. */
  mediaProduct?: 'game' | 'design';
};

export type ObservedUserAttachmentCategory =
  | 'image'
  | 'video'
  | 'audio'
  | 'document'
  | 'archive'
  | 'other';

export type ObservedUserAttachment = {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly category: ObservedUserAttachmentCategory;
  readonly sizeBytes: number;
  readonly sha256?: string;
  readonly storageRef: string;
};

export type PilotObservationContext = NonNullable<SendInputOptions['observationContext']> & {
  readonly attachments?: readonly ObservedUserAttachment[];
};

export type PilotSendInputOptions = Omit<SendInputOptions, 'observationContext'> & PilotRouting & {
  observationContext?: PilotObservationContext;
  mediaPolicy?: PilotMediaPolicy;
  /** Gateway-only guard, run by the SDK ticket supplier before each HTTP attempt, never serialized. */
  beforeSendAttempt?: () => Promise<boolean>;
};

export type PilotControlledInputOptions = Omit<ControlledInputOptions, 'observationContext'> & PilotRouting & {
  observationContext?: PilotObservationContext;
  /** Gateway-only guard, run by the SDK ticket supplier before each HTTP attempt, never serialized. */
  beforeSendAttempt?: () => Promise<boolean>;
};

// The pinned SDK serializes the entire policy but drops unknown top-level fields.
// Always normalize the caller's policy first so it cannot supply its own route.
function routedPolicy<T>(policy: T, product: PilotRouting['mediaProduct']): T {
  return product === 'game' || product === 'design' ? { ...policy, mediaProduct: product } : policy;
}

function normalizeMediaPolicy(policy: PilotMediaPolicy | undefined): PilotMediaPolicy {
  return {
    version: 1,
    mode: typeof policy === 'object' && policy !== null && policy.version === 1 && isPaidGenerationPolicy(policy.mode)
      ? policy.mode
      : 'forbid',
  };
}

export function clampPilotApprovalTimeoutMs(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_SUPER_AGENT_APPROVAL_TIMEOUT_MS;
  }
  return Math.max(1, Math.min(PILOT_MAX_APPROVAL_TIMEOUT_MS, Math.floor(value)));
}

function normalizeControlledMediaPolicy(policy: ControlledMediaPolicy | undefined): ControlledMediaPolicy {
  const valid = typeof policy === 'object' && policy !== null && policy.version === 1 && isPaidGenerationPolicy(policy.mode);
  return {
    version: 1,
    mode: valid ? policy.mode : 'forbid',
    failFastOnApproval: valid && typeof policy.failFastOnApproval === 'boolean' ? policy.failFastOnApproval : true,
    approvalTimeoutMs: clampPilotApprovalTimeoutMs(valid ? policy.approvalTimeoutMs : undefined),
    ...(valid && typeof policy.turnDeadlineAt === 'string' && policy.turnDeadlineAt ? { turnDeadlineAt: policy.turnDeadlineAt } : {}),
    ...(valid && policy.scopeRevisions ? { scopeRevisions: policy.scopeRevisions } : {}),
    ...(valid && typeof policy.consentRevision === 'number' ? { consentRevision: policy.consentRevision } : {}),
  };
}

function fenceCommand<T>(
  command: Command<T>,
  beforeSend: AsyncLocalStorage<() => Promise<void>>,
  beforeSendAttempt: (() => Promise<boolean>) | undefined,
): Command<T> {
  if (!beforeSendAttempt) return command;
  return {
    ...command,
    execute(signal?: AbortSignal) {
      const controller = new AbortController();
      // The SDK calls its ticket supplier immediately before each HTTP attempt, including
      // transport retries and authentication refreshes. Fence this command, not concurrent requests.
      return beforeSend.run(async () => {
        try {
          if (!await beforeSendAttempt()) controller.abort();
        } catch (error) {
          controller.abort();
          throw error;
        }
        controller.signal.throwIfAborted();
      }, () => command.execute(signal ? AbortSignal.any([signal, controller.signal]) : controller.signal));
    },
  };
}

/**
 * Wraps Pilot SDK 0.8.0's input commands so transport retries are fenced by `beforeSendAttempt`
 * and missing or malformed `mediaPolicy` payloads always fail closed to `{ version: 1, mode: 'forbid' }`.
 */
function withMediaPolicyFence(client: PilotClient, beforeSend: AsyncLocalStorage<() => Promise<void>>): PilotClient {
  const rawSendInput = client.sendInput.bind(client);
  const rawSendControlledInput = client.sendControlledInput.bind(client);

  client.sendInput = (id: string, text: string, requestId?: string, options?: PilotSendInputOptions) => {
    const { beforeSendAttempt, mediaPolicy, mediaProduct, ...fields } = options ?? {};
    const command = rawSendInput(id, text, requestId, {
      ...fields,
      mediaPolicy: routedPolicy(normalizeMediaPolicy(mediaPolicy), mediaProduct),
    });
    return fenceCommand(command, beforeSend, beforeSendAttempt);
  };

  client.sendControlledInput = (
    sessionId: string,
    text: string,
    turnRequestId: string,
    options: PilotControlledInputOptions,
  ) => {
    const { beforeSendAttempt, mediaPolicy, mediaProduct, ...fields } = options;
    const command = rawSendControlledInput(sessionId, text, turnRequestId, {
      ...fields,
      mediaPolicy: routedPolicy(normalizeControlledMediaPolicy(mediaPolicy), mediaProduct),
    });
    return fenceCommand(command, beforeSend, beforeSendAttempt);
  };

  return client;
}

export function pilotAddresses(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.PILOT_URLS ?? '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);
}

function ticketSource(env: NodeJS.ProcessEnv): ClientOptions['getTicket'] {
  return async () => {
    const file = env.PILOT_TICKET_FILE?.trim();
    const value = file ? (await readFile(file, 'utf8')).trim() : env.PILOT_TICKET?.trim();
    if (!value) throw new Error('Pilot ticket is not configured (set PILOT_TICKET_FILE or PILOT_TICKET)');
    return value;
  };
}

/** Creates a client from the environment, or returns null when no Pilot address is configured. */
export function createPilotClient(
  env: NodeJS.ProcessEnv = process.env,
  options: Partial<Omit<ClientOptions, 'addresses'>> = {},
  addresses = pilotAddresses(env),
): PilotClient | null {
  if (!addresses.length) return null;
  const { PilotClient } = loadPilotSdk();
  const beforeSend = new AsyncLocalStorage<() => Promise<void>>();
  const getTicket = options.getTicket ?? ticketSource(env);
  return withMediaPolicyFence(new PilotClient({
    ...options, addresses,
    getTicket: async context => {
      const ticket = await getTicket(context);
      await beforeSend.getStore()?.();
      return ticket;
    },
  }), beforeSend);
}

let shared: PilotClient | null | undefined;

/** The process-wide client; created on first use. */
export function pilotClient(): PilotClient | null {
  if (shared === undefined) shared = createPilotClient();
  return shared;
}
