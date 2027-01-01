import type { VelaBlock } from './vela-preflight.ts';
import { type ReferenceUpload } from './vela-reference.ts';
import { signupGrantImageModel, NB3_LITE_MODEL, signupGrantState, signupUsageState, type SignupGrant } from '../../shared/signup-grant.ts';
import { isMediaValidation422, MEDIA_VALIDATION_CODES, SETTLED_AUDIO_MESSAGE, type GatewayStatus, type Modality, type Model } from '../../shared/gateway.ts';
import type { ObservedRemoteMediaTask, SuperAgentLiveMediaRemoteEndpoint } from '../../shared/live-media-types.ts';
import { BILLING_ATTENTION_ERROR_CODES, CONCURRENCY_GATE_ERROR_CODES } from '../../shared/monetization-gate.ts';
import { mcpAccountRecoveryUrl } from '../../shared/product-identity.ts';
import type { SignupGrantOffer, SignupGrantUsage } from '../../shared/signup-grant.ts';
import type { AuthContext } from '../contracts/auth.ts';
import type { WorkspaceDefaultModels } from '../db/schema/auth.ts';
import type { AppConfig } from '../infra/config.ts';
import { MockModelGateway, type MockModelGatewayOptions } from './mock-model-adapter.ts';
import { OpenDesignModelGateway, type OpenDesignGatewayOptions } from './opendesign-adapter.ts';

export type MediaSdkProduct = 'game' | 'design';

export interface GatewayCallContext {
  /** Server-side job snapshot. Never derived from model parameters. */
  readonly mediaSdkEnabled?: boolean;
  readonly workspaceId: string;
  readonly externalWorkspaceId?: string | null;
  readonly externalUserId?: string | null;
  readonly appUserId?: string | null;
  readonly amrWorkspaceMemberId?: string | null;
  readonly amrWorkspaceRole?: 'owner' | 'admin' | 'member' | null;
  readonly amrWorkspaceLifecycleState?: string | null;
  readonly signal?: AbortSignal;
  readonly idempotencyKey?: string;
}

export function gatewayCallContextFromAuth(
  auth: Pick<
    AuthContext,
    | 'workspaceId'
    | 'externalWorkspaceId'
    | 'authUserId'
    | 'appUserId'
    | 'amrWorkspaceMemberId'
    | 'amrWorkspaceRole'
    | 'amrWorkspaceLifecycleState'
  >,
  extra: Pick<GatewayCallContext, 'signal' | 'idempotencyKey'> = {},
): GatewayCallContext {
  return {
    workspaceId: auth.workspaceId,
    externalWorkspaceId: auth.externalWorkspaceId,
    externalUserId: auth.authUserId ?? null,
    appUserId: auth.appUserId ?? null,
    amrWorkspaceMemberId: auth.amrWorkspaceMemberId ?? null,
    amrWorkspaceRole: auth.amrWorkspaceRole ?? null,
    amrWorkspaceLifecycleState: auth.amrWorkspaceLifecycleState ?? null,
    ...extra,
  };
}

export interface GatewayUploadedInput {
  readonly remoteAssetId: string;
  readonly isVideo?: boolean;
  readonly role?: 'first_frame' | 'last_frame' | 'reference';
}

export interface GatewaySubmissionKey {
  operation: 'images.generations' | 'images.edits' | 'videos.tasks';
  idempotencyKey: string;
  fingerprint: string;
  binding: string;
}

export type GatewayRecoveryInput = Pick<GatewaySubmitInput, 'jobId' | 'requireSignupGrant' | 'modality' | 'modelId'>;

export interface GatewaySubmitInput {
  readonly requireSignupGrant?: boolean;
  readonly preserveVideoParameters?: true;
  readonly jobId: string;
  readonly modality: Modality;
  readonly mode: 'text-to-image' | 'text-to-video' | 'image-to-video' | 'text-to-audio' | 'text-to-speech';
  readonly modelId: string; // Unprefixed OpenDesign model ID, e.g. 'wan-2.7'
  readonly prompt: string;
  readonly parameters: Record<string, unknown>;
  readonly inputs: readonly GatewayUploadedInput[];
  readonly model?: Model;
}

export interface GatewayTaskOutput {
  readonly remoteAssetId?: string;
  readonly downloadUrl?: string;
  readonly contentPath?: string;
  readonly inlineBytes?: Buffer;
  readonly mimeType?: string;
  readonly sizeBytes?: number;
}

export interface GatewayTaskError {
  readonly code: string;
  readonly message: string;
  readonly retryable?: boolean;
  readonly outcomeUnknown?: boolean;
  /** Raw upstream AMR error code (or `http_<status>` when no response error code was present). */
  readonly upstreamCode?: string;
  /** Explicit upstream cooldown delay in milliseconds parsed from `Retry-After` or reset metadata. */
  readonly retryAfterMs?: number;
}

export interface GatewayTaskPollResult {
  readonly remoteTaskId: string;
  /** AMR is reconciling an existing receipt, with no confirmed rendering progress yet. */
  readonly awaitingConfirmation?: boolean;
  readonly status: 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  readonly outputs?: readonly GatewayTaskOutput[];
  readonly metadata?: Record<string, unknown>;
  readonly error?: GatewayTaskError;
}

export type GatewayMediaTaskEndpoint = SuperAgentLiveMediaRemoteEndpoint;
export type GatewayObservedMediaTask = ObservedRemoteMediaTask;

export interface GatewayBillingSummary {
  readonly plan: string;
  readonly mediaEntitlement: 'included' | 'not-included' | 'unknown';
  readonly hasBalance?: boolean;
  readonly balanceUsd?: string | null;
  /** Spendable wallet-pool balance after subtracting debt/arrears (excludes signup-grant-only credits). */
  readonly walletBalanceUsd?: string | null;
  readonly hasWalletBalance?: boolean;
  readonly billingInterval?: 'month' | 'year';
  readonly signupGrant?: SignupGrant | null;
  readonly signupGrantUsage?: SignupGrantUsage;
  readonly imageResolutionLimits?: import('../../shared/image-resolution-cap.ts').ImageResolutionLimits;
  readonly unavailable?: boolean;
  readonly errorStatus?: number;
}

/** True only when the workspace is entitled to platform media billing and has positive post-debt wallet balance. */
export function hasSpendableWalletBalance(billing: GatewayBillingSummary | null | undefined): boolean {
  if (!billing || billing.unavailable) return false;
  if (billing.mediaEntitlement === 'not-included') return false;
  if (billing.hasWalletBalance !== undefined) return billing.hasWalletBalance;
  return billing.hasBalance === true;
}

/** True only when the workspace is entitled to platform media billing and confirmed to have <= 0 post-debt wallet balance. */
export function isWalletBalanceDepleted(billing: GatewayBillingSummary | null | undefined): boolean {
  if (!billing || billing.unavailable) return false;
  if (billing.mediaEntitlement === 'not-included') return false;
  if (billing.hasWalletBalance !== undefined) return billing.hasWalletBalance === false;
  return billing.hasBalance === false;
}

export interface LinkModelEntry {
  readonly id: string;
  readonly label: string;
  readonly enabled: boolean;
}

export interface TranscriptSegment {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export interface PlatformModelGateway {
  readonly providerId: 'opendesign';
  readonly mode: 'opendesign' | 'mock';
  resolveMediaSdk?(ctx: GatewayCallContext, product?: MediaSdkProduct): Promise<boolean>;
  listMediaModels(ctx: GatewayCallContext, options?: { refresh?: boolean }): Promise<Model[]>;
  estimateMedia?(ctx: GatewayCallContext, spec: Record<string, unknown>): Promise<Record<string, unknown>>;
  listLinkModels?(ctx: GatewayCallContext): Promise<LinkModelEntry[]>;
  preflightReferences?(ctx: GatewayCallContext, input: GatewaySubmitInput, cachedCount?: number): Promise<void>;
  uploadReference(
    ctx: GatewayCallContext,
    input: ReferenceUpload,
  ): Promise<{ remoteAssetId: string }>;
  recoverTask?(ctx: GatewayCallContext, input: GatewayRecoveryInput, key: GatewaySubmissionKey): Promise<string | undefined>;
  submitTask(
    ctx: GatewayCallContext,
    input: GatewaySubmitInput,
    save?: (key: GatewaySubmissionKey) => Promise<void>,
  ): Promise<{ remoteTaskId: string }>;
  pollTask(
    ctx: GatewayCallContext,
    input: { modality: Modality; remoteTaskId: string },
  ): Promise<GatewayTaskPollResult>;
  observeMediaTask?(
    ctx: GatewayCallContext,
    input: { endpoint: GatewayMediaTaskEndpoint; remoteTaskId: string },
  ): Promise<GatewayObservedMediaTask>;
  downloadOutput(
    ctx: GatewayCallContext,
    output: GatewayTaskOutput,
  ): Promise<ReadableStream<Uint8Array>>;
  getSignupGrantOffer?(signal?: AbortSignal): Promise<SignupGrantOffer | undefined>;
  getBillingSummary?(
    ctx: GatewayCallContext,
    options?: { refresh?: boolean },
  ): Promise<GatewayBillingSummary>;
  transcribeAudio?(
    ctx: GatewayCallContext,
    input: {
      audioWav: Buffer;
      modelId?: string;
      language?: string;
      parameters?: Record<string, unknown>;
    },
  ): Promise<TranscriptSegment[]>;
}

// ---------------------------------------------------------------------------
// Normalized Gateway Error Taxonomy (Aligned with OpenDesign Media API)
// ---------------------------------------------------------------------------

export const MCP_BALANCE_LOW_UPGRADE_URL = mcpAccountRecoveryUrl('mcp_balance_low');
export const MCP_PLAN_UPGRADE_URL = mcpAccountRecoveryUrl('mcp_plan_upgrade');

export const GATEWAY_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  unauthorized:
    'OpenDesign platform credentials were rejected. Contact your workspace administrator.',
  unauthenticated: 'Your OpenDesign session has expired. Sign in again and retry.',
  forbidden_api_key:
    'The OpenDesign platform API key is suspended or forbidden. Contact support@open-design.ai.',
  tier_model_not_entitled:
    `Your OpenDesign plan does not include this model. Multimodal generation requires Plus or above — choose another model or upgrade at ${MCP_PLAN_UPGRADE_URL}.`,
  tier_request_kind_not_entitled:
    `Your OpenDesign plan does not include this model. Multimodal generation requires Plus or above — choose another model or upgrade at ${MCP_PLAN_UPGRADE_URL}.`,
  model_access_denied:
    `Your OpenDesign plan does not include this model. Multimodal generation requires Plus or above — choose another model or upgrade at ${MCP_PLAN_UPGRADE_URL}.`,
  model_unavailable:
    'This model is no longer available on OpenDesign. Refresh models or choose another model.',
  insufficient_balance:
    `Your OpenDesign balance is too low for this request. Top up or upgrade at ${MCP_BALANCE_LOW_UPGRADE_URL}, then try again.`,
  quota_exceeded:
    `You have used up your OpenDesign plan quota. Top up or upgrade at ${MCP_BALANCE_LOW_UPGRADE_URL}, then try again.`,
  billing_past_due:
    'Your OpenDesign payment is overdue. Open billing to resolve it before generating again.',
  signup_grant_exhausted: 'No active signup gift remains.',
  signup_grant_expired: 'Your signup gift has expired.',
  signup_grant_insufficient: 'Your remaining signup gift is not enough for this image. View pricing to continue.',
  tier_limit_exceeded:
    'OpenDesign media rate or concurrency limit reached. Wait for running tasks to finish, then try again.',
  provider_concurrency_exceeded:
    'The model provider is temporarily at capacity. Wait a moment, then try again.',
  rate_limited:
    'Too many requests to OpenDesign. Wait for running tasks to finish, then try again.',
  upstream_timeout:
    'The OpenDesign media request timed out.',
  invalid_request:
    'OpenDesign rejected this request for the selected model. Choose another model or adjust parameters.',
  asset_too_large:
    'The reference image exceeds the OpenDesign upload size limit.',
  unsupported_media_type:
    'OpenDesign does not accept this reference media format.',
  request_state_unknown:
    'OpenDesign could not confirm whether this request ran, so it was not resubmitted. Inspect the original task before retrying.',
  media_execution_unknown:
    'OpenDesign could not confirm whether this request ran, so it was not resubmitted. Inspect the original task before retrying.',
  audio_outcome_unknown: SETTLED_AUDIO_MESSAGE,
  provider_error:
    'The model provider could not complete this request. Try again later or choose another model.',
  asr_provider_unconfigured:
    'Cloud ASR transcription is not configured (OPENDESIGN_ASR_URL is unset). Manual captions and SRT/VTT import remain available.',
};

export const OUTCOME_UNKNOWN_CODES: ReadonlySet<string> = new Set([
  'request_state_unknown',
  'request_in_progress',
  'output_recovery_pending',
  'media_execution_unknown',
  'audio_outcome_unknown',
]);

export class GatewayError extends Error {
  readonly preflight?: VelaBlock;
  readonly code: string;
  readonly status?: number;
  readonly retryable: boolean;
  readonly outcomeUnknown: boolean;
  /** Raw upstream AMR error code (or `http_<status>` when no response error code was present). */
  readonly upstreamCode?: string;
  /** Structured allowlisted parameter names rejected by AMR (from `issues[].path` / `error.param`). */
  readonly invalidParams?: readonly string[];
  readonly invalidReason?: string;
  readonly unsafeVideoAdaptation?: boolean;
  /** Explicit upstream cooldown delay in milliseconds parsed from `Retry-After` or reset metadata. */
  readonly retryAfterMs?: number;

  constructor(
    code: string,
    message?: string,
    options: {
      status?: number;
      retryable?: boolean;
      outcomeUnknown?: boolean;
      upstreamCode?: string;
      preflight?: VelaBlock;
      invalidParams?: readonly string[];
      invalidReason?: string;
      unsafeVideoAdaptation?: boolean;
      retryAfterMs?: number;
    } = {},
  ) {
    super(message ?? GATEWAY_ERROR_MESSAGES[code] ?? 'OpenDesign model gateway request failed');
    this.name = 'GatewayError';
    this.code = code;
    this.status = options.status;
    this.retryable = options.retryable ?? false;
    this.outcomeUnknown = options.outcomeUnknown ?? OUTCOME_UNKNOWN_CODES.has(code);
    this.upstreamCode = options.upstreamCode;
    this.preflight = options.preflight;
    this.invalidParams = options.invalidParams;
    this.invalidReason = options.invalidReason;
    this.unsafeVideoAdaptation = options.unsafeVideoAdaptation;
    this.retryAfterMs = options.retryAfterMs;
  }
}

export class MissingSignupOptionsError extends GatewayError {}

export function normalizeGatewayErrorCode(code: string): string {
  const normalized = code.toLowerCase();
  if (MEDIA_VALIDATION_CODES.has(normalized)) return 'invalid_request';
  if (['insufficient_credits', 'credits_exhausted', 'balance_low', 'payment_required'].includes(normalized)) return 'insufficient_balance';
  if (BILLING_ATTENTION_ERROR_CODES.has(normalized)) return 'billing_past_due';
  if (['rate_limit_exceeded', 'upstream_rate_limited', 'too_many_requests'].includes(normalized)) return 'rate_limited';
  if (normalized === 'plan_not_entitled') return 'tier_model_not_entitled';
  if (['timeout', 'request_timeout', 'provider_timeout', 'gateway_timeout'].includes(normalized)) return 'upstream_timeout';
  return normalized;
}

export function classifyGatewayError(
  {
    rawCode,
    status,
    retryable,
    retryAfterMs,
    validationMessage,
  }: { rawCode?: string; status?: number; retryable?: boolean; retryAfterMs?: number; validationMessage?: string },
  fallbackCode?: string,
): GatewayTaskError {
  const upstreamCode = rawCode ?? (status !== undefined ? `http_${status}` : undefined);
  let code = rawCode ? normalizeGatewayErrorCode(rawCode) : fallbackCode;
  // An ambiguous charge takes precedence over transport-level retry hints.
  const outcomeUnknown = code !== undefined && OUTCOME_UNKNOWN_CODES.has(code);
  if (!outcomeUnknown && (status === 408 || status === 504)) code = 'upstream_timeout';
  if (
    status === 429
    && !outcomeUnknown
    && !(
      code
      && (
        OUTCOME_UNKNOWN_CODES.has(code)
        || CONCURRENCY_GATE_ERROR_CODES.has(code)
        || code === 'provider_concurrency_exceeded'
        || code === 'model_limit_exceeded'
      )
    )
  ) {
    code = 'rate_limited';
  }
  if (code === 'invalid_request' || (status === 400 && !code) || isMediaValidation422(status, code)) {
    return {
      code: 'invalid_request', message: validationMessage ?? GATEWAY_ERROR_MESSAGES.invalid_request,
      // A retryable 400 is not a definitive rejection that permits changing a paid video request.
      // The queue still excludes invalid_request, and confirmed 422s remain terminal.
      retryable: status === 400 && retryable === true, outcomeUnknown, upstreamCode,
    };
  }
  code ??= defaultGatewayErrorCode(status);
  const validRetryAfterMs =
    typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0
      ? Math.round(retryAfterMs)
      : undefined;
  return {
    code,
    message: normalizeGatewayErrorMessage(code, status),
    retryable: retryable ?? code === 'provider_concurrency_exceeded',
    outcomeUnknown,
    ...(upstreamCode ? { upstreamCode } : {}),
    ...(validRetryAfterMs !== undefined ? { retryAfterMs: validRetryAfterMs } : {}),
  };
}

function defaultGatewayErrorCode(status?: number): string {
  if (status === 401) return 'unauthorized';
  if (status === 402) return 'insufficient_balance';
  if (status === 403) return 'forbidden_api_key';
  return status === undefined || status >= 500 ? 'provider_error' : 'invalid_request';
}

export function normalizeGatewayErrorMessage(code?: string, status?: number): string {
  if (code) code = normalizeGatewayErrorCode(code);
  if (code && Object.hasOwn(GATEWAY_ERROR_MESSAGES, code)) {
    return GATEWAY_ERROR_MESSAGES[code];
  }
  if (code && OUTCOME_UNKNOWN_CODES.has(code)) return GATEWAY_ERROR_MESSAGES.request_state_unknown;
  if (status === 401) return GATEWAY_ERROR_MESSAGES.unauthorized;
  if (status === 403) return code ? 'This workspace or model is not authorized for the request. Sync models or contact support.' : GATEWAY_ERROR_MESSAGES.forbidden_api_key;
  if (status === 402 && !code) return GATEWAY_ERROR_MESSAGES.insufficient_balance;
  if (status === 408 || status === 504) return GATEWAY_ERROR_MESSAGES.upstream_timeout;
  if (status === 400 || status === 422) return GATEWAY_ERROR_MESSAGES.invalid_request;
  if (status === 429) return GATEWAY_ERROR_MESSAGES.rate_limited;
  return GATEWAY_ERROR_MESSAGES.provider_error;
}

// ---------------------------------------------------------------------------
// Gateway Factory & Unified Single-Provider Status Builder
// ---------------------------------------------------------------------------

export interface CreateGatewayOptions {
  opendesign?: Partial<OpenDesignGatewayOptions>;
  mock?: MockModelGatewayOptions;
}

export function createPlatformModelGateway(
  config: Pick<
    AppConfig,
    | 'MODEL_GATEWAY_MODE'
    | 'OPENDESIGN_API_URL'
    | 'OPENDESIGN_LINK_URL'
    | 'OPENDESIGN_S2S_API_KEY'
    | 'OPENDESIGN_ASR_URL'
    | 'OPENDESIGN_BILLING_SYNC_ENABLED'
  > &
    Partial<Pick<AppConfig, 'OPENDESIGN_INTERNAL_API_TOKEN' | 'OPENDESIGN_CONSOLE_URL'>>,
  options: CreateGatewayOptions = {},
): PlatformModelGateway {
  if (config.MODEL_GATEWAY_MODE === 'mock') {
    return new MockModelGateway(options.mock);
  }
  const internalToken = config.OPENDESIGN_INTERNAL_API_TOKEN ?? config.OPENDESIGN_S2S_API_KEY;
  if (!internalToken) {
    throw new GatewayError(
      'unauthorized',
      'MODEL_GATEWAY_MODE=opendesign requires OPENDESIGN_INTERNAL_API_TOKEN (or OPENDESIGN_S2S_API_KEY)',
      { status: 500 },
    );
  }
  return new OpenDesignModelGateway({
    apiUrl: config.OPENDESIGN_API_URL,
    linkUrl: config.OPENDESIGN_LINK_URL,
    internalToken,
    s2sApiKey: internalToken,
    asrUrl: config.OPENDESIGN_ASR_URL,
    billingSyncEnabled: config.OPENDESIGN_BILLING_SYNC_ENABLED,
    consoleUrl: config.OPENDESIGN_CONSOLE_URL,
    ...options.opendesign,
  });
}

export function isFundedFreeWorkspace(billing: GatewayBillingSummary | null | undefined): boolean {
  return billing?.mediaEntitlement === 'not-included'
    && billing.plan?.trim().toLowerCase() === 'free'
    && billing.hasWalletBalance === true;
}

export function buildGatewayStatus(
  models: readonly Model[],
  defaultModels: WorkspaceDefaultModels,
  billing?: GatewayBillingSummary | null,
): GatewayStatus {
  const usage = billing?.signupGrantUsage;
  const grantState = usage ? signupUsageState(usage) : signupGrantState(billing?.signupGrant);
  const signupGrantCoversLite = usage
    ? Boolean(signupGrantImageModel(usage, NB3_LITE_MODEL))
    : billing?.signupGrant?.allowedModels.includes(NB3_LITE_MODEL);
  const grantExpiry = usage ? usage.expiresAt : billing?.signupGrant?.expiresAt;
  const nonIncluded = billing?.mediaEntitlement === 'not-included';
  const freeWallet = isFundedFreeWorkspace(billing);
  const entitledModelIds: string[] = [];
  const signupGrantOnlyModelIds: string[] = [];
  const imageIds = new Set<string>();
  const scopedGo = nonIncluded && billing.plan === 'go' && !billing.unavailable;
  for (const model of models) {
    if (!billing || model.provider !== 'opendesign' || model.source !== 'live') continue;
    if (model.modality !== 'image') {
      if (freeWallet || scopedGo) entitledModelIds.push(model.id);
      continue;
    }
    // Older Go catalogs also list locked models. Only Lite had implicit access.
    const ordinary = model.imageAccess === 'catalog' || (model.imageAccess === undefined
      && (freeWallet || billing.mediaEntitlement === 'included' || (!billing.unavailable && billing.plan === 'go' && model.modelId === NB3_LITE_MODEL)));
    if (!ordinary) {
      const covered = usage ? signupGrantImageModel(usage, model.modelId) : billing.signupGrant?.allowedModels.includes(model.modelId);
      if (billing.unavailable || grantState !== 'active' || !covered) continue;
      signupGrantOnlyModelIds.push(model.id);
    }
    imageIds.add(model.id);
    entitledModelIds.push(model.id);
  }
  const modalities: readonly Modality[] = ['image', 'video', 'audio'];
  const capabilities = modalities.map((modality) => {
    const matching = models.filter((model) => model.modality === modality
      && (modality !== 'image' || model.provider !== 'opendesign' || imageIds.has(model.id)));
    const preferred = defaultModels[modality];
    const selectedModelId =
      preferred && matching.some((m) => m.id === preferred || m.modelId === preferred)
        ? preferred
        : matching[0]?.id;
    return {
      modality,
      available: matching.length > 0,
      modelIds: matching.map((m) => m.id),
      ...(selectedModelId ? { selectedModelId } : {}),
    };
  });

  const routes: Partial<Record<Modality, string>> = {};
  for (const cap of capabilities) {
    if (cap.selectedModelId) routes[cap.modality] = cap.selectedModelId;
  }

  const reason =
    models.length > 0
      ? 'Unified OpenDesign platform gateway'
      : billing?.mediaEntitlement === 'not-included'
        ? 'Your current OpenDesign plan does not include multimodal media models. Upgrade to Plus or higher.'
        : 'No media models are currently available for this OpenDesign workspace. Upgrade your plan or sync models.';

  return {
    providers: [
      {
        id: 'opendesign',
        label: 'OpenDesign',
        enabled: true,
        configured: true,
        available: models.length > 0,
        credentialSource: 'environment',
        verification: 'verified',
        reason,
        ...(billing
          ? {
              mediaEntitlement: billing.mediaEntitlement,
              ...(!billing.unavailable && billing.plan ? { plan: billing.plan } : {}),
              ...(billing.hasBalance !== undefined ? { hasBalance: billing.hasBalance } : {}),
              ...(billing.hasWalletBalance !== undefined ? { hasWalletBalance: billing.hasWalletBalance } : {}),
              entitledModelIds,
              signupGrantOnlyModelIds,
              ...(nonIncluded || signupGrantOnlyModelIds.length ? {
                signupGrantState: grantState,
                ...(grantState === 'active' && signupGrantCoversLite !== undefined ? { signupGrantCoversLite } : {}),
                ...(grantExpiry ? { signupGrantExpiresAt: grantExpiry } : {}),
              } : billing.mediaEntitlement === 'unknown' ? { signupGrantState: 'unknown' as const } : {}),
            }
          : { mediaEntitlement: 'unknown' as const }),
      },
    ],
    agents: [],
    routes,
    capabilities,
  };
}
