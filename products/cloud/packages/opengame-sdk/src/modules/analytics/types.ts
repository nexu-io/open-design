/**
 * Protocol & configuration types for `@opendesignai/game-sdk` `analytics` module.
 * Zero Node or DOM build dependencies.
 */

export type AnalyticsPropertyValue = string | number | boolean;

export type AnalyticsProperties = Record<string, AnalyticsPropertyValue>;

export type AnalyticsEnvironment = 'prod' | 'test';

export type AnalyticsEventSource = 'custom' | 'funnel' | 'sdk_error' | 'sdk_summary';

export type SdkApiOutcome = 'success' | 'failure' | 'unavailable' | 'cooldown' | 'busy' | 'dismissed';

export interface AnalyticsEventRecord {
  readonly id: string;
  readonly occurredAt: string;
  readonly event: string;
  readonly source: AnalyticsEventSource;
  readonly properties: AnalyticsProperties;
}

export interface AnalyticsBatchMeta {
  readonly anonymousId: string;
  readonly sessionId: string;
  readonly environment: AnalyticsEnvironment;
  readonly sdkName: string;
  readonly sdkVersion: string;
  readonly behaviorVersion: string;
}

export interface AnalyticsSendResult {
  readonly ok: boolean;
  readonly status?: number;
  readonly dropped?: boolean;
  readonly circuitTripped?: boolean;
  readonly code?: string;
}

export interface AnalyticsTransport {
  readonly provider: string;
  send(
    events: readonly AnalyticsEventRecord[],
    meta: AnalyticsBatchMeta,
    options?: { urgent?: boolean },
  ): Promise<AnalyticsSendResult> | AnalyticsSendResult;
  dispose?(): void;
}

export interface SdkUsageBucket {
  count: number;
  okCount: number;
  failCount: number;
  unavailableCount: number;
}

export interface SdkUsageSnapshot {
  readonly methods: Record<string, SdkUsageBucket>;
  readonly totalCalls: number;
  readonly errorCalls: number;
  readonly degradedStorage: boolean;
}

export interface AnalyticsRecordUsageDetails {
  errorCode?: string;
  durationMs?: number;
  provider?: string;
  degradedToMemory?: boolean;
}

export interface GameBridgeAnalytics {
  readonly provider: string;
  /** Custom business event: snake_case eventName (<= 48 chars), flat primitive properties (<= 16 keys). */
  track(eventName: string, properties?: Record<string, unknown>): void;
  /**
   * Genre-agnostic funnel step (`funnel_step`): tracks onboarding, shop, progression, or milestone funnels
   * without coupling to level-based games.
   * - `funnelName`: snake_case (<= 48 chars, e.g. `'onboarding'`, `'score_milestone'`, `'shop_checkout'`)
   * - `stepIndex`: integer in `1..100`
   * - `stepName`: optional human-readable step label (<= 48 chars); may be omitted to pass `properties` as 3rd arg
   * - `properties`: optional flat primitive properties (<= 12 keys)
   */
  trackFunnel(
    funnelName: string,
    stepIndex: number,
    stepName?: string | Record<string, unknown>,
    properties?: Record<string, unknown>,
  ): void;
  /** Flush queued events and pending delta usage/session summaries. */
  flush(options?: { urgent?: boolean }): Promise<void>;
  /** Runtime privacy opt-in/opt-out toggle. */
  setEnabled(enabled: boolean): void;
  isEnabled(): boolean;
  /** Record SDK API usage/error telemetry (used internally by SDK wrappers & adapters). */
  recordApiUsage(
    moduleName: string,
    methodName: string,
    outcome?: SdkApiOutcome,
    details?: AnalyticsRecordUsageDetails,
  ): void;
}

export interface TracertCollectorEnvelope {
  readonly schema_version: 1;
  readonly type: 'capture';
  readonly id: string;
  readonly occurred_at: string;
  readonly identity: {
    readonly anonymous_id: string;
    readonly user_id: null;
    readonly session_id: string;
  };
  readonly context: {
    readonly environment: AnalyticsEnvironment;
    readonly sdk: {
      readonly name: string;
      readonly version: string;
      readonly behavior_version: string;
    };
  };
  readonly event: string;
  readonly event_version: 1;
  readonly properties: AnalyticsProperties;
}

export interface TracertCollectorBatchPayload {
  readonly schema_version: 1;
  readonly spmA: number;
  /** Optional UGC scope identifier at HTTP request body top level (sibling of `spmA`, never inside event properties/context). */
  readonly scope_id?: string;
  readonly batch: readonly TracertCollectorEnvelope[];
}

export interface AnalyticsModuleOptions {
  /**
   * Transport selection.
   * Defaults to `'auto'`: uses Tracert only when `endpoint` + `spmA` are explicitly configured,
   * `'mock'` in preview mode, and silent `'noop'` otherwise (opt-in for external npm installs).
   */
  transport?: AnalyticsTransport | 'auto' | 'tracert' | 'playgama' | 'minigame' | 'mock' | 'noop';
  gameId?: string;
  /** Optional top-level Tracert `CollectRequest.scope_id` override (defaults to `gameId` when omitted). */
  scopeId?: string;
  /** Optional share-link identifier (populated only for OpenDesign web_publish shares). */
  publicationId?: string;
  publishVersion?: string;
  channel?: string;
  endpoint?: string;
  spmA?: number;
  environment?: AnalyticsEnvironment;
  enabled?: boolean;
  flushIntervalMs?: number;
  flushBatchSize?: number;
  maxQueueSize?: number;
  maxRuntimeErrors?: number;
  captureRuntimeErrors?: boolean;
  respectDoNotTrack?: boolean;
  exposeTestHook?: boolean;
  /** Runtime gate checking whether the host platform permits outbound HTTP requests. */
  isExternalCallsSupported?: () => boolean;
  /** Injectable fetch implementation for Tracert transport testing. */
  fetchFn?: (input: string, init?: RequestInit) => Promise<{ ok: boolean; status: number }>;
  /** Injectable sendBeacon implementation for Tracert urgent flush testing. */
  sendBeaconFn?: (url: string, data?: BodyInit | null) => boolean;
  /** Injectable Playgama bridge getter for Playgama transport testing. */
  getPlaygamaBridge?: () => Record<string, unknown> | null;
}

export interface AnalyticsMockTestHandle {
  getEvents(): AnalyticsEventRecord[];
  getSdkSummary(): SdkUsageSnapshot;
  reset(): void;
}
