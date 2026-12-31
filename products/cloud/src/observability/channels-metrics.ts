import { Counter, Gauge, Histogram, type Registry } from 'prom-client';

export const CHANNEL_METRIC_PLATFORMS = ['feishu', 'discord', 'slack', 'other'] as const;
export type ChannelMetricPlatform = (typeof CHANNEL_METRIC_PLATFORMS)[number];
const KNOWN_CHANNEL_PLATFORMS = new Set<string>(['feishu', 'discord', 'slack']);
const BASELINE_CHANNEL_PLATFORMS = ['feishu', 'discord', 'slack'] as const;

export const CHANNEL_GATEWAY_EVENTS = [
  'connected',
  'disconnected',
  'reconnecting',
  'lease_acquired',
  'lease_lost',
  'lease_renew_failed',
  'credential_invalid',
  'error',
] as const;
export type ChannelGatewayEvent = (typeof CHANNEL_GATEWAY_EVENTS)[number];
const CHANNEL_GATEWAY_EVENT_SET = new Set<string>(CHANNEL_GATEWAY_EVENTS);

export const CHANNEL_INBOUND_OUTCOMES = [
  'accepted',
  'rejected',
  'rate_limited',
  'deduped',
  'unauthorized',
  'error',
] as const;
export type ChannelInboundOutcome = (typeof CHANNEL_INBOUND_OUTCOMES)[number];
const CHANNEL_INBOUND_OUTCOME_SET = new Set<string>(CHANNEL_INBOUND_OUTCOMES);

export const CHANNEL_INBOUND_REASONS = [
  'none',
  'attachment_unsupported',
  'platform_disabled',
  'access_denied',
  'pairing_required',
  'quota_exceeded',
  'rate_limited',
  'invalid_payload',
  'other',
] as const;
export type ChannelInboundReason = (typeof CHANNEL_INBOUND_REASONS)[number];
const CHANNEL_INBOUND_REASON_SET = new Set<string>(CHANNEL_INBOUND_REASONS);

export const CHANNEL_BOT_TEST_OUTCOMES = ['ok', 'error'] as const;
export type ChannelBotTestOutcome = (typeof CHANNEL_BOT_TEST_OUTCOMES)[number];

export const CHANNEL_BOT_TEST_REASONS = [
  'none',
  'invalid_credentials',
  'bot_not_enabled',
  'scope_missing',
  'intents_required',
  'app_token_invalid',
  'bot_token_invalid',
  'dm_disabled',
  'platform_disabled',
  'timeout',
  'upstream_error',
  'other',
] as const;
export type ChannelBotTestReason = (typeof CHANNEL_BOT_TEST_REASONS)[number];
const CHANNEL_BOT_TEST_REASON_SET = new Set<string>(CHANNEL_BOT_TEST_REASONS);

export const CHANNEL_PAIRING_OUTCOMES = [
  'requested',
  'confirmed',
  'expired',
  'failed',
  'unbound',
] as const;
export type ChannelPairingOutcome = (typeof CHANNEL_PAIRING_OUTCOMES)[number];
const CHANNEL_PAIRING_OUTCOME_SET = new Set<string>(CHANNEL_PAIRING_OUTCOMES);

export const CHANNEL_TURNJOB_OUTCOMES = [
  'completed',
  'failed',
  'cancelled',
  'timeout',
] as const;
export type ChannelTurnJobOutcome = (typeof CHANNEL_TURNJOB_OUTCOMES)[number];
const CHANNEL_TURNJOB_OUTCOME_SET = new Set<string>(CHANNEL_TURNJOB_OUTCOMES);

export const CHANNEL_TURNJOB_FAILURE_CODES = [
  'none',
  'insufficient_balance',
  'daily_limit_exceeded',
  'policy_blocked',
  'user_cancelled',
  'timeout',
  'delivery_failed',
  'upstream_error',
  'internal_error',
  'other',
] as const;
export type ChannelTurnJobFailureCode = (typeof CHANNEL_TURNJOB_FAILURE_CODES)[number];
const CHANNEL_TURNJOB_FAILURE_CODE_SET = new Set<string>(CHANNEL_TURNJOB_FAILURE_CODES);

export const CHANNEL_CALLBACK_OUTCOMES = [
  'delivered',
  'retrying',
  'failed',
  'revoked',
] as const;
export type ChannelCallbackOutcome = (typeof CHANNEL_CALLBACK_OUTCOMES)[number];
const CHANNEL_CALLBACK_OUTCOME_SET = new Set<string>(CHANNEL_CALLBACK_OUTCOMES);

export const CHANNEL_CALLBACK_REASONS = [
  'none',
  'access_revoked',
  'http_error',
  'adapter_error',
  'max_attempts',
  'other',
] as const;
export type ChannelCallbackReason = (typeof CHANNEL_CALLBACK_REASONS)[number];
const CHANNEL_CALLBACK_REASON_SET = new Set<string>(CHANNEL_CALLBACK_REASONS);

export const CHANNEL_CRYPTO_OPERATIONS = [
  'encrypt',
  'decrypt',
  'keyring_init',
] as const;
export type ChannelCryptoOperation = (typeof CHANNEL_CRYPTO_OPERATIONS)[number];
const CHANNEL_CRYPTO_OPERATION_SET = new Set<string>(CHANNEL_CRYPTO_OPERATIONS);

export const CHANNEL_CRYPTO_ERROR_REASONS = [
  'kek_unavailable',
  'decrypt_failed',
  'invalid_payload',
  'unknown_key_version',
  'other',
] as const;
export type ChannelCryptoErrorReason = (typeof CHANNEL_CRYPTO_ERROR_REASONS)[number];
const CHANNEL_CRYPTO_ERROR_REASON_SET = new Set<string>(CHANNEL_CRYPTO_ERROR_REASONS);

export const CHANNEL_TURNJOB_QUEUE_STATES = [
  'queued',
  'running',
  'callbacks_pending',
  'callbacks_dlq',
] as const;
export type ChannelTurnJobQueueState = (typeof CHANNEL_TURNJOB_QUEUE_STATES)[number];

export const CHANNEL_TURNJOB_DURATION_BUCKETS_SECONDS = [
  1, 5, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600,
] as const;

export const ODI_TURN_DURATION_BUCKETS_SECONDS = [
  0.5, 1, 2, 5, 10, 20, 30, 60, 120,
] as const;

export const ODI_BRAIN_LLM_DURATION_BUCKETS_SECONDS = [
  0.25, 0.5, 1, 2, 5, 10, 20, 30, 60,
] as const;

export const ODI_TOOL_CALL_DURATION_BUCKETS_SECONDS = [
  0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30,
] as const;

export const ODI_TURN_SURFACES = ['web', 'channel'] as const;
export type OdiTurnSurface = (typeof ODI_TURN_SURFACES)[number];

export const ODI_TURN_OUTCOMES = ['succeeded', 'failed', 'cancelled'] as const;
export type OdiTurnOutcome = (typeof ODI_TURN_OUTCOMES)[number];

export const ODI_BRAIN_LLM_OUTCOMES = ['ok', 'error', 'timeout'] as const;
export type OdiBrainLlmOutcome = (typeof ODI_BRAIN_LLM_OUTCOMES)[number];

export const ODI_TOOL_METRIC_NAMES = [
  'sessions_list',
  'sessions_inspect',
  'sessions_search',
  'sessions_dispatch',
  'sessions_control',
  'workspace_publish',
  'memory_list',
  'memory_remember',
  'memory_forget',
  'schedule_list',
  'schedule_create',
  'persona_update',
  'recall_unified',
  'history_search',
  'history_read',
  'history_timeline',
  'context_compact',
  'other',
] as const;
export type OdiToolMetricName = (typeof ODI_TOOL_METRIC_NAMES)[number];
const KNOWN_ODI_TOOL_METRIC_NAMES = new Set<string>(ODI_TOOL_METRIC_NAMES);

function normalizeOdiTurnSurface(value?: string | null): OdiTurnSurface {
  return value === 'channel' ? 'channel' : 'web';
}

function normalizeOdiTurnOutcome(value?: string | null): OdiTurnOutcome {
  if (value === 'failed' || value === 'cancelled') return value;
  return 'succeeded';
}

function normalizeOdiBrainLlmOutcome(value?: string | null): OdiBrainLlmOutcome {
  if (value === 'timeout' || value === 'error') return value;
  return 'ok';
}

function normalizeOdiToolMetricName(value?: string | null): OdiToolMetricName {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return KNOWN_ODI_TOOL_METRIC_NAMES.has(normalized) ? (normalized as OdiToolMetricName) : 'other';
}

export interface ChannelsTurnJobMetricsSnapshot {
  readonly queueDepth: {
    readonly queued: number;
    readonly running: number;
    readonly callbacks_pending: number;
    readonly callbacks_dlq: number;
  };
  readonly oldestQueuedSecondsByPlatform: Partial<Record<ChannelMetricPlatform, number>>;
  readonly oldestRunningSecondsByPlatform: Partial<Record<ChannelMetricPlatform, number>>;
  readonly heartbeatStaleCount: number;
  readonly oldestCallbackDueSecondsByPlatform: Partial<Record<ChannelMetricPlatform, number>>;
}

export interface ChannelsMetricsCollectorTarget {
  readonly getGatewayConnectedByPlatform?: () =>
    | Partial<Record<ChannelMetricPlatform, number>>
    | Promise<Partial<Record<ChannelMetricPlatform, number>>>;
  readonly getTurnJobMetricsSnapshot?: (options?: {
    nowMs?: number;
    heartbeatStaleMs?: number;
  }) => Promise<ChannelsTurnJobMetricsSnapshot>;
}

export function normalizeChannelMetricPlatform(platform: string | null | undefined): ChannelMetricPlatform {
  const normalized = (platform ?? '').trim().toLowerCase();
  return KNOWN_CHANNEL_PLATFORMS.has(normalized) ? (normalized as ChannelMetricPlatform) : 'other';
}

export function normalizeChannelGatewayEvent(event: string | null | undefined): ChannelGatewayEvent {
  const normalized = (event ?? '').trim().toLowerCase();
  return CHANNEL_GATEWAY_EVENT_SET.has(normalized) ? (normalized as ChannelGatewayEvent) : 'error';
}

export function normalizeChannelInboundOutcome(outcome: string | null | undefined): ChannelInboundOutcome {
  const normalized = (outcome ?? '').trim().toLowerCase();
  return CHANNEL_INBOUND_OUTCOME_SET.has(normalized) ? (normalized as ChannelInboundOutcome) : 'error';
}

export function normalizeChannelInboundReason(reason: string | null | undefined): ChannelInboundReason {
  const normalized = (reason ?? '').trim().toLowerCase();
  return CHANNEL_INBOUND_REASON_SET.has(normalized) ? (normalized as ChannelInboundReason) : 'other';
}

export function normalizeChannelBotTestOutcome(outcome: string | null | undefined): ChannelBotTestOutcome {
  return (outcome ?? '').trim().toLowerCase() === 'ok' ? 'ok' : 'error';
}

export function normalizeChannelBotTestReason(reason: string | null | undefined): ChannelBotTestReason {
  const normalized = (reason ?? '').trim().toLowerCase();
  if (CHANNEL_BOT_TEST_REASON_SET.has(normalized)) return normalized as ChannelBotTestReason;
  switch (normalized) {
    case 'feishu_invalid_credentials':
    case 'discord_invalid_token':
      return 'invalid_credentials';
    case 'feishu_bot_not_enabled':
      return 'bot_not_enabled';
    case 'feishu_scope_missing':
      return 'scope_missing';
    case 'discord_intents_required':
      return 'intents_required';
    case 'slack_app_token_invalid':
      return 'app_token_invalid';
    case 'slack_bot_token_invalid':
      return 'bot_token_invalid';
    case 'slack_dm_disabled':
      return 'dm_disabled';
    case 'platform_disabled_in_cloud':
      return 'platform_disabled';
    case 'turn_timeout':
      return 'timeout';
    default:
      return 'other';
  }
}

export function normalizeChannelPairingOutcome(outcome: string | null | undefined): ChannelPairingOutcome {
  const normalized = (outcome ?? '').trim().toLowerCase();
  return CHANNEL_PAIRING_OUTCOME_SET.has(normalized) ? (normalized as ChannelPairingOutcome) : 'failed';
}

export function normalizeChannelTurnJobOutcome(outcome: string | null | undefined): ChannelTurnJobOutcome {
  const normalized = (outcome ?? '').trim().toLowerCase();
  return CHANNEL_TURNJOB_OUTCOME_SET.has(normalized) ? (normalized as ChannelTurnJobOutcome) : 'failed';
}

export function normalizeChannelTurnJobFailureCode(code: string | null | undefined): ChannelTurnJobFailureCode {
  const normalized = (code ?? '').trim().toLowerCase();
  return CHANNEL_TURNJOB_FAILURE_CODE_SET.has(normalized) ? (normalized as ChannelTurnJobFailureCode) : 'other';
}

export function normalizeChannelCallbackOutcome(outcome: string | null | undefined): ChannelCallbackOutcome {
  const normalized = (outcome ?? '').trim().toLowerCase();
  return CHANNEL_CALLBACK_OUTCOME_SET.has(normalized) ? (normalized as ChannelCallbackOutcome) : 'failed';
}

export function normalizeChannelCallbackReason(reason: string | null | undefined): ChannelCallbackReason {
  const normalized = (reason ?? '').trim().toLowerCase();
  return CHANNEL_CALLBACK_REASON_SET.has(normalized) ? (normalized as ChannelCallbackReason) : 'other';
}

export function normalizeChannelCryptoOperation(operation: string | null | undefined): ChannelCryptoOperation {
  const normalized = (operation ?? '').trim().toLowerCase();
  return CHANNEL_CRYPTO_OPERATION_SET.has(normalized) ? (normalized as ChannelCryptoOperation) : 'decrypt';
}

export function normalizeChannelCryptoErrorReason(reason: string | null | undefined): ChannelCryptoErrorReason {
  const normalized = (reason ?? '').trim().toLowerCase();
  return CHANNEL_CRYPTO_ERROR_REASON_SET.has(normalized) ? (normalized as ChannelCryptoErrorReason) : 'other';
}

function nonNegativeFinite(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Channels metrics collection timed out after ${timeoutMs}ms`)), timeoutMs);
    timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

type RegisteredCollectorEntry = {
  target: ChannelsMetricsCollectorTarget;
  timeoutMs: number;
  heartbeatStaleMs?: number;
};

export function createChannelsMetricsSuite(registry: Registry, prefix: string) {
  const registeredCollectors = new Set<RegisteredCollectorEntry>();
  let activeCollection: Promise<void> | null = null;

  const channelGatewayEventsTotal = new Counter({
    name: `${prefix}channel_gateway_events_total`,
    help: 'Total persistent channel gateway lifecycle and lease events by platform and event.',
    labelNames: ['platform', 'event'] as const,
    registers: [registry],
  });

  const channelInboundTotal = new Counter({
    name: `${prefix}channel_inbound_total`,
    help: 'Total external channel inbound messages by platform, outcome, and bounded reason.',
    labelNames: ['platform', 'outcome', 'reason'] as const,
    registers: [registry],
  });

  const channelBotTestTotal = new Counter({
    name: `${prefix}channel_bot_test_total`,
    help: 'Total channel bot credential connection test outcomes by platform, outcome, and bounded reason.',
    labelNames: ['platform', 'outcome', 'reason'] as const,
    registers: [registry],
  });

  const channelPairingTotal = new Counter({
    name: `${prefix}channel_pairing_total`,
    help: 'Total channel pairing lifecycle outcomes by platform and outcome.',
    labelNames: ['platform', 'outcome'] as const,
    registers: [registry],
  });

  const channelTurnJobTerminalTotal = new Counter({
    name: `${prefix}channel_turnjob_terminal_total`,
    help: 'Total terminal channel turn-job outcomes by platform, outcome, and bounded failure_code.',
    labelNames: ['platform', 'outcome', 'failure_code'] as const,
    registers: [registry],
  });

  const channelCallbackDeliveriesTotal = new Counter({
    name: `${prefix}channel_callback_deliveries_total`,
    help: 'Total durable channel turn-job callback delivery outcomes by platform, outcome, and bounded reason.',
    labelNames: ['platform', 'outcome', 'reason'] as const,
    registers: [registry],
  });

  const channelCryptoErrorsTotal = new Counter({
    name: `${prefix}channel_crypto_errors_total`,
    help: 'Total channel credential encryption/decryption/keyring errors by operation and bounded reason.',
    labelNames: ['operation', 'reason'] as const,
    registers: [registry],
  });

  /**
   * Measures end-to-end channel turn job wait time (queue wait + Pilot execution + polling),
   * NOT isolated LLM inference latency.
   */
  const channelTurnJobDurationSeconds = new Histogram({
    name: `${prefix}channel_turnjob_duration_seconds`,
    help: 'End-to-end channel turn job duration in seconds (queue wait + Pilot execution + polling, not isolated LLM inference latency).',
    labelNames: ['platform', 'outcome'] as const,
    buckets: [...CHANNEL_TURNJOB_DURATION_BUCKETS_SECONDS],
    registers: [registry],
  });

  const odiTurnDurationSeconds = new Histogram({
    name: `${prefix}odi_turn_duration_seconds`,
    help: 'End-to-end Odi Personal Agent turn response duration in seconds by surface, outcome, and async dispatch.',
    labelNames: ['surface', 'outcome', 'dispatched_async'] as const,
    buckets: [...ODI_TURN_DURATION_BUCKETS_SECONDS],
    registers: [registry],
  });

  const odiBrainLlmDurationSeconds = new Histogram({
    name: `${prefix}odi_brain_llm_duration_seconds`,
    help: 'Isolated Odi Brain upstream LLM HTTP call duration in seconds by outcome.',
    labelNames: ['outcome'] as const,
    buckets: [...ODI_BRAIN_LLM_DURATION_BUCKETS_SECONDS],
    registers: [registry],
  });

  const odiToolCallDurationSeconds = new Histogram({
    name: `${prefix}odi_tool_call_duration_seconds`,
    help: 'Odi Brain meta-tool execution duration in seconds by allowlisted tool name and outcome.',
    labelNames: ['tool', 'outcome'] as const,
    buckets: [...ODI_TOOL_CALL_DURATION_BUCKETS_SECONDS],
    registers: [registry],
  });

  async function collectChannelsMetrics(options: { nowMs?: number } = {}): Promise<void> {
    if (registeredCollectors.size === 0) return;
    const entries = Array.from(registeredCollectors);
    const nowMs = options.nowMs ?? Date.now();

    let sawGateway = false;
    const gatewayConnected: Record<ChannelMetricPlatform, number> = {
      feishu: 0,
      discord: 0,
      slack: 0,
      other: 0,
    };

    let sawTurnJobs = false;
    const queueDepth: Record<ChannelTurnJobQueueState, number> = {
      queued: 0,
      running: 0,
      callbacks_pending: 0,
      callbacks_dlq: 0,
    };
    const oldestQueued: Record<ChannelMetricPlatform, number> = {
      feishu: 0,
      discord: 0,
      slack: 0,
      other: 0,
    };
    const oldestRunning: Record<ChannelMetricPlatform, number> = {
      feishu: 0,
      discord: 0,
      slack: 0,
      other: 0,
    };
    const oldestCallbackDue: Record<ChannelMetricPlatform, number> = {
      feishu: 0,
      discord: 0,
      slack: 0,
      other: 0,
    };
    let heartbeatStaleCount = 0;

    await Promise.all(
      entries.map(async (entry) => {
        if (entry.target.getGatewayConnectedByPlatform) {
          try {
            const counts = await withTimeout(
              Promise.resolve(entry.target.getGatewayConnectedByPlatform()),
              entry.timeoutMs,
            );
            sawGateway = true;
            for (const platform of CHANNEL_METRIC_PLATFORMS) {
              gatewayConnected[platform] += nonNegativeFinite(counts[platform]);
            }
          } catch {
            // fail-open: keep /metrics available even if a gateway status snapshot throws or times out.
          }
        }

        if (entry.target.getTurnJobMetricsSnapshot) {
          try {
            const snapshot = await withTimeout(
              entry.target.getTurnJobMetricsSnapshot({
                nowMs,
                ...(entry.heartbeatStaleMs !== undefined ? { heartbeatStaleMs: entry.heartbeatStaleMs } : {}),
              }),
              entry.timeoutMs,
            );
            sawTurnJobs = true;
            for (const state of CHANNEL_TURNJOB_QUEUE_STATES) {
              queueDepth[state] += nonNegativeFinite(snapshot.queueDepth?.[state]);
            }
            heartbeatStaleCount += nonNegativeFinite(snapshot.heartbeatStaleCount);
            for (const platform of CHANNEL_METRIC_PLATFORMS) {
              oldestQueued[platform] = Math.max(
                oldestQueued[platform],
                nonNegativeFinite(snapshot.oldestQueuedSecondsByPlatform?.[platform]),
              );
              oldestRunning[platform] = Math.max(
                oldestRunning[platform],
                nonNegativeFinite(snapshot.oldestRunningSecondsByPlatform?.[platform]),
              );
              oldestCallbackDue[platform] = Math.max(
                oldestCallbackDue[platform],
                nonNegativeFinite(snapshot.oldestCallbackDueSecondsByPlatform?.[platform]),
              );
            }
          } catch {
            // fail-open: keep /metrics available on Redis timeouts or transient errors.
          }
        }
      }),
    );

    if (sawGateway) {
      for (const platform of BASELINE_CHANNEL_PLATFORMS) {
        channelGatewayConnected.set({ platform }, gatewayConnected[platform]);
      }
      if (gatewayConnected.other > 0) {
        channelGatewayConnected.set({ platform: 'other' }, gatewayConnected.other);
      }
    }

    if (sawTurnJobs) {
      for (const state of CHANNEL_TURNJOB_QUEUE_STATES) {
        channelTurnJobQueueDepth.set({ state }, queueDepth[state]);
      }
      channelTurnJobHeartbeatStaleCount.set(heartbeatStaleCount);
      for (const platform of CHANNEL_METRIC_PLATFORMS) {
        channelTurnJobOldestQueuedSeconds.set({ platform }, oldestQueued[platform]);
        channelTurnJobOldestRunningSeconds.set({ platform }, oldestRunning[platform]);
        channelCallbackOldestDueSeconds.set({ platform }, oldestCallbackDue[platform]);
      }
    }
  }

  function collectRegisteredOnce(): Promise<void> {
    if (registeredCollectors.size === 0) return Promise.resolve();
    if (!activeCollection) {
      activeCollection = collectChannelsMetrics().finally(() => {
        activeCollection = null;
      });
    }
    return activeCollection;
  }

  const channelGatewayConnected = new Gauge({
    name: `${prefix}channel_gateway_connected`,
    help: 'Current number of connected persistent channel gateway transports per platform.',
    labelNames: ['platform'] as const,
    registers: [registry],
    async collect() {
      await collectRegisteredOnce();
    },
  });

  const channelTurnJobQueueDepth = new Gauge({
    name: `${prefix}channel_turnjob_queue_depth`,
    help: 'Current number of channel turn jobs and callbacks per queue state.',
    labelNames: ['state'] as const,
    registers: [registry],
    async collect() {
      await collectRegisteredOnce();
    },
  });

  const channelTurnJobOldestQueuedSeconds = new Gauge({
    name: `${prefix}channel_turnjob_oldest_queued_seconds`,
    help: 'Age in seconds of the oldest currently queued channel turn job per platform.',
    labelNames: ['platform'] as const,
    registers: [registry],
    async collect() {
      await collectRegisteredOnce();
    },
  });

  const channelTurnJobOldestRunningSeconds = new Gauge({
    name: `${prefix}channel_turnjob_oldest_running_seconds`,
    help: 'Age in seconds of the oldest currently running channel turn job per platform.',
    labelNames: ['platform'] as const,
    registers: [registry],
    async collect() {
      await collectRegisteredOnce();
    },
  });

  const channelTurnJobHeartbeatStaleCount = new Gauge({
    name: `${prefix}channel_turnjob_heartbeat_stale_count`,
    help: 'Current number of running channel turn jobs whose heartbeat or lease is stale.',
    registers: [registry],
    async collect() {
      await collectRegisteredOnce();
    },
  });

  const channelCallbackOldestDueSeconds = new Gauge({
    name: `${prefix}channel_callback_oldest_due_seconds`,
    help: 'Age in seconds of the oldest overdue channel callback delivery per platform.',
    labelNames: ['platform'] as const,
    registers: [registry],
    async collect() {
      await collectRegisteredOnce();
    },
  });

  function initializeChannelMetricsCounters(): void {
    for (const platform of BASELINE_CHANNEL_PLATFORMS) {
      for (const event of CHANNEL_GATEWAY_EVENTS) {
        channelGatewayEventsTotal.inc({ platform, event }, 0);
      }

      channelInboundTotal.inc({ platform, outcome: 'accepted', reason: 'none' }, 0);
      channelInboundTotal.inc({ platform, outcome: 'rejected', reason: 'attachment_unsupported' }, 0);
      channelInboundTotal.inc({ platform, outcome: 'rejected', reason: 'pairing_required' }, 0);
      channelInboundTotal.inc({ platform, outcome: 'rate_limited', reason: 'rate_limited' }, 0);
      channelInboundTotal.inc({ platform, outcome: 'unauthorized', reason: 'access_denied' }, 0);
      channelInboundTotal.inc({ platform, outcome: 'deduped', reason: 'none' }, 0);
      channelInboundTotal.inc({ platform, outcome: 'error', reason: 'other' }, 0);

      channelBotTestTotal.inc({ platform, outcome: 'ok', reason: 'none' }, 0);
      channelBotTestTotal.inc({ platform, outcome: 'error', reason: 'invalid_credentials' }, 0);
      channelBotTestTotal.inc({ platform, outcome: 'error', reason: 'other' }, 0);

      for (const outcome of CHANNEL_PAIRING_OUTCOMES) {
        channelPairingTotal.inc({ platform, outcome }, 0);
      }

      channelTurnJobTerminalTotal.inc({ platform, outcome: 'completed', failure_code: 'none' }, 0);
      channelTurnJobTerminalTotal.inc({ platform, outcome: 'cancelled', failure_code: 'user_cancelled' }, 0);
      channelTurnJobTerminalTotal.inc({ platform, outcome: 'timeout', failure_code: 'timeout' }, 0);
      channelTurnJobTerminalTotal.inc({ platform, outcome: 'failed', failure_code: 'insufficient_balance' }, 0);
      channelTurnJobTerminalTotal.inc({ platform, outcome: 'failed', failure_code: 'daily_limit_exceeded' }, 0);
      channelTurnJobTerminalTotal.inc({ platform, outcome: 'failed', failure_code: 'policy_blocked' }, 0);
      channelTurnJobTerminalTotal.inc({ platform, outcome: 'failed', failure_code: 'delivery_failed' }, 0);
      channelTurnJobTerminalTotal.inc({ platform, outcome: 'failed', failure_code: 'upstream_error' }, 0);
      channelTurnJobTerminalTotal.inc({ platform, outcome: 'failed', failure_code: 'internal_error' }, 0);

      channelCallbackDeliveriesTotal.inc({ platform, outcome: 'delivered', reason: 'none' }, 0);
      channelCallbackDeliveriesTotal.inc({ platform, outcome: 'retrying', reason: 'http_error' }, 0);
      channelCallbackDeliveriesTotal.inc({ platform, outcome: 'retrying', reason: 'adapter_error' }, 0);
      channelCallbackDeliveriesTotal.inc({ platform, outcome: 'failed', reason: 'max_attempts' }, 0);
      channelCallbackDeliveriesTotal.inc({ platform, outcome: 'failed', reason: 'http_error' }, 0);
      channelCallbackDeliveriesTotal.inc({ platform, outcome: 'failed', reason: 'adapter_error' }, 0);
      channelCallbackDeliveriesTotal.inc({ platform, outcome: 'revoked', reason: 'access_revoked' }, 0);
    }

    channelCryptoErrorsTotal.inc({ operation: 'keyring_init', reason: 'kek_unavailable' }, 0);
    channelCryptoErrorsTotal.inc({ operation: 'encrypt', reason: 'kek_unavailable' }, 0);
    channelCryptoErrorsTotal.inc({ operation: 'decrypt', reason: 'kek_unavailable' }, 0);
    channelCryptoErrorsTotal.inc({ operation: 'decrypt', reason: 'decrypt_failed' }, 0);
    channelCryptoErrorsTotal.inc({ operation: 'decrypt', reason: 'invalid_payload' }, 0);
    channelCryptoErrorsTotal.inc({ operation: 'decrypt', reason: 'unknown_key_version' }, 0);
  }
  initializeChannelMetricsCounters();

  function registerChannelsMetricsCollector(
    target: ChannelsMetricsCollectorTarget,
    options: { timeoutMs?: number; heartbeatStaleMs?: number } = {},
  ): () => void {
    const entry: RegisteredCollectorEntry = {
      target,
      timeoutMs: Math.max(50, Math.floor(options.timeoutMs ?? 2_000)),
      ...(options.heartbeatStaleMs !== undefined ? { heartbeatStaleMs: options.heartbeatStaleMs } : {}),
    };
    registeredCollectors.add(entry);
    return () => {
      registeredCollectors.delete(entry);
    };
  }

  function recordChannelGatewayEvent(params: {
    platform?: string | null;
    event: ChannelGatewayEvent | string;
  }): void {
    channelGatewayEventsTotal.inc({
      platform: normalizeChannelMetricPlatform(params.platform),
      event: normalizeChannelGatewayEvent(params.event),
    });
  }

  function recordChannelInbound(params: {
    platform?: string | null;
    outcome: ChannelInboundOutcome | string;
    reason?: ChannelInboundReason | string | null;
  }): void {
    const outcome = normalizeChannelInboundOutcome(params.outcome);
    const reason =
      params.reason === undefined || params.reason === null
        ? (outcome === 'accepted' || outcome === 'deduped' ? 'none' : 'other')
        : normalizeChannelInboundReason(params.reason);
    channelInboundTotal.inc({
      platform: normalizeChannelMetricPlatform(params.platform),
      outcome,
      reason,
    });
  }

  function recordChannelBotTest(params: {
    platform?: string | null;
    outcome: ChannelBotTestOutcome | string;
    reason?: ChannelBotTestReason | string | null;
  }): void {
    const outcome = normalizeChannelBotTestOutcome(params.outcome);
    const reason = outcome === 'ok' ? 'none' : normalizeChannelBotTestReason(params.reason);
    channelBotTestTotal.inc({
      platform: normalizeChannelMetricPlatform(params.platform),
      outcome,
      reason,
    });
  }

  function recordChannelPairing(params: {
    platform?: string | null;
    outcome: ChannelPairingOutcome | string;
  }): void {
    channelPairingTotal.inc({
      platform: normalizeChannelMetricPlatform(params.platform),
      outcome: normalizeChannelPairingOutcome(params.outcome),
    });
  }

  function recordChannelTurnJobTerminal(params: {
    platform?: string | null;
    outcome: ChannelTurnJobOutcome | string;
    failureCode?: ChannelTurnJobFailureCode | string | null;
    durationSeconds?: number;
    isSynthetic?: boolean;
  }): boolean {
    if (params.isSynthetic) return false;
    const platform = normalizeChannelMetricPlatform(params.platform);
    const outcome = normalizeChannelTurnJobOutcome(params.outcome);
    const failureCode =
      outcome === 'completed'
        ? 'none'
        : outcome === 'timeout' && !params.failureCode
          ? 'timeout'
          : outcome === 'cancelled' && !params.failureCode
            ? 'user_cancelled'
            : normalizeChannelTurnJobFailureCode(params.failureCode);
    channelTurnJobTerminalTotal.inc({
      platform,
      outcome,
      failure_code: failureCode,
    });
    if (typeof params.durationSeconds === 'number' && Number.isFinite(params.durationSeconds)) {
      channelTurnJobDurationSeconds.observe(
        { platform, outcome },
        Math.max(0, params.durationSeconds),
      );
    }
    return true;
  }

  function recordChannelCallbackDelivery(params: {
    platform?: string | null;
    outcome: ChannelCallbackOutcome | string;
    reason?: ChannelCallbackReason | string | null;
  }): void {
    const outcome = normalizeChannelCallbackOutcome(params.outcome);
    const reason =
      outcome === 'delivered'
        ? 'none'
        : outcome === 'revoked' && !params.reason
          ? 'access_revoked'
          : normalizeChannelCallbackReason(params.reason);
    channelCallbackDeliveriesTotal.inc({
      platform: normalizeChannelMetricPlatform(params.platform),
      outcome,
      reason,
    });
  }

  function recordChannelCryptoError(params: {
    operation: ChannelCryptoOperation | string;
    reason?: ChannelCryptoErrorReason | string | null;
  }): void {
    channelCryptoErrorsTotal.inc({
      operation: normalizeChannelCryptoOperation(params.operation),
      reason: normalizeChannelCryptoErrorReason(params.reason),
    });
  }

  function recordOdiTurnDuration(params: {
    surface?: OdiTurnSurface | string | null;
    outcome: OdiTurnOutcome | string;
    dispatchedAsync?: boolean;
    durationSeconds: number;
    isSynthetic?: boolean;
  }): boolean {
    if (params.isSynthetic) return false;
    if (!Number.isFinite(params.durationSeconds)) return false;
    odiTurnDurationSeconds.observe(
      {
        surface: normalizeOdiTurnSurface(params.surface),
        outcome: normalizeOdiTurnOutcome(params.outcome),
        dispatched_async: params.dispatchedAsync ? 'true' : 'false',
      },
      Math.max(0, params.durationSeconds),
    );
    return true;
  }

  function recordOdiBrainLlmDuration(params: {
    outcome: OdiBrainLlmOutcome | string;
    durationSeconds: number;
  }): boolean {
    if (!Number.isFinite(params.durationSeconds)) return false;
    odiBrainLlmDurationSeconds.observe(
      { outcome: normalizeOdiBrainLlmOutcome(params.outcome) },
      Math.max(0, params.durationSeconds),
    );
    return true;
  }

  function recordOdiToolCallDuration(params: {
    tool?: string | null;
    outcome: 'ok' | 'error';
    durationSeconds: number;
  }): boolean {
    if (!Number.isFinite(params.durationSeconds)) return false;
    odiToolCallDurationSeconds.observe(
      {
        tool: normalizeOdiToolMetricName(params.tool),
        outcome: params.outcome === 'error' ? 'error' : 'ok',
      },
      Math.max(0, params.durationSeconds),
    );
    return true;
  }

  return {
    channelGatewayEventsTotal,
    channelInboundTotal,
    channelBotTestTotal,
    channelPairingTotal,
    channelTurnJobTerminalTotal,
    channelCallbackDeliveriesTotal,
    channelCryptoErrorsTotal,
    channelTurnJobDurationSeconds,
    odiTurnDurationSeconds,
    odiBrainLlmDurationSeconds,
    odiToolCallDurationSeconds,
    channelGatewayConnected,
    channelTurnJobQueueDepth,
    channelTurnJobOldestQueuedSeconds,
    channelTurnJobOldestRunningSeconds,
    channelTurnJobHeartbeatStaleCount,
    channelCallbackOldestDueSeconds,
    initializeChannelMetricsCounters,
    registerChannelsMetricsCollector,
    collectChannelsMetrics,
    recordChannelGatewayEvent,
    recordChannelInbound,
    recordChannelBotTest,
    recordChannelPairing,
    recordChannelTurnJobTerminal,
    recordChannelCallbackDelivery,
    recordChannelCryptoError,
    recordOdiTurnDuration,
    recordOdiBrainLlmDuration,
    recordOdiToolCallDuration,
  };
}
