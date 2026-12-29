import { randomUUID } from 'node:crypto';
import { ToolInputError } from '../shared/tool-input-error.ts';
import { telemetryEnabledFor, type OmTracking } from '../shared/tracking.ts';
import type { HostContext } from '../tracking/host.ts';
import { mediaGenerationError } from '../tracking/tool-fields.ts';
import type { WorkspaceStore } from '../workspace.ts';
import type { GenerateInput, GenerationJob, GatewayStatus, Modality, ProviderState } from '../shared/gateway.ts';
import { cleanBillingUrl, type MonetizationModality } from '../shared/product-identity.ts';
import type { ProviderSetupEntry } from '../shared/workspace-url.ts';
import { isMediaProvider, registeredProvider } from '../shared/provider-registry.ts';
import { canAutoRouteCodex } from './connections.ts';
import { pickMediaAttributionFields, resolveMediaStudioContext, type MediaStudioAttributionFields } from './media-studio-context.ts';
import { gatewayFor, type CodexCircuitState, type ModelGateway } from './service.ts';
import { readWorkspacePaidGenerationPolicy } from './settings-storage.ts';
import { getWorkflow } from '../shared/workflow.ts';
import { imageToolReferenceRanges } from '../shared/capability-registry.ts';
import { compactModelParameterSummary, imageToolModel } from '../shared/generation-options.ts';

export { resolveMediaStudioContext };

export type McpChannel = 'mcp_stdio' | 'mcp_http';
export type MediaUseOptions = {
  channel?: 'gui' | 'mcp';
  mcpChannel?: McpChannel;
  emitUpgradeLinkResult?: boolean;
};

type UpgradeLinkResultPayload = {
  entry_from: 'agent_media_upgrade_free' | 'agent_media_upgrade_go' | 'agent_media_balance_low';
  outcome: 'success' | 'failure';
  entry_id?: string;
  channel: McpChannel;
  studio_id: string;
  modality: MonetizationModality;
};

type BalanceLowRecord = {
  entryId: string;
  url: string;
  reported: boolean;
  telemetryEnabled: boolean;
};

const MAX_BALANCE_LOW_RECORDS = 500;
const balanceLowRecords = new Map<string, BalanceLowRecord>();
type CodexUpgradeRecord = BalanceLowRecord & { entryFrom: 'agent_media_upgrade_free' | 'agent_media_upgrade_go' };
const codexUpgradeRecords = new Map<string, CodexUpgradeRecord>();
const codexUpgradeInflight = new Map<string, Promise<CodexUpgradeRecord | null>>();
const BALANCE_LOW_TOPUP_INSTRUCTION = 'Present url to the user as a clickable "Top up or upgrade / 充值或升级" link, then retry after credits recover.';
const PLUS_UPGRADE_INSTRUCTION = 'Present url to the user as a clickable "Upgrade to Plus / 升级到 Plus" link, then inspect again after payment and continue the original request.';

export async function buildProviderBillingHandoff(
  store: WorkspaceStore,
  entry: ProviderSetupEntry | undefined,
  options: MediaStudioAttributionFields & {
    channel: 'gui' | 'mcp';
    mcpChannel: McpChannel;
    studioId?: string;
    modality?: MonetizationModality;
    tracking?: OmTracking;
    host?: HostContext;
    emitUpgradeLinkResult?: boolean;
  },
): Promise<{
  upgrade?: { url: string; entryId: string; plan: 'plus'; instruction: string };
  topup?: { url: string; entryId: string; instruction: string };
  _upgradeLinkResult?: UpgradeLinkResultPayload;
}> {
  if (
    entry !== 'agent_media_upgrade_free'
    && entry !== 'agent_media_upgrade_go'
    && entry !== 'agent_media_balance_low'
  ) {
    return {};
  }
  const gateway = gatewayFor(store, options.tracking);
  const rootDirectory = (store.workspaceStore ?? store).directory;
  const telemetryEnabled = telemetryEnabledFor(rootDirectory, options.tracking);
  const shouldEmit = options.channel !== 'gui' && telemetryEnabled && options.emitUpgradeLinkResult !== false;
  const studioId = options.studioId ?? 'unknown';
  const modality: MonetizationModality = options.modality ?? 'all';
  const hostAgent = options.host?.host_agent ?? 'unknown';
  const entryId = randomUUID();
  const linkOptions = {
    telemetryEnabled,
    channel: options.mcpChannel,
    host: hostAgent,
    touchpoint: entry,
    studioId,
    modality,
    ...pickMediaAttributionFields(options),
  };
  try {
    if (entry === 'agent_media_balance_low') {
      const { url } = await gateway.account.topupLink(entryId, linkOptions);
      return {
        topup: { url, entryId, instruction: BALANCE_LOW_TOPUP_INSTRUCTION },
        ...(shouldEmit ? {
          _upgradeLinkResult: {
            entry_from: entry,
            outcome: 'success' as const,
            entry_id: entryId,
            channel: options.mcpChannel,
            studio_id: studioId,
            modality,
          },
        } : {}),
      };
    }
    const { url } = await gateway.account.upgradeLink(entryId, linkOptions);
    return {
      upgrade: { url, entryId, plan: 'plus', instruction: PLUS_UPGRADE_INSTRUCTION },
      ...(shouldEmit ? {
        _upgradeLinkResult: {
          entry_from: entry,
          outcome: 'success' as const,
          entry_id: entryId,
          channel: options.mcpChannel,
          studio_id: studioId,
          modality,
        },
      } : {}),
    };
  } catch {
    return shouldEmit
      ? {
          _upgradeLinkResult: {
            entry_from: entry,
            outcome: 'failure' as const,
            channel: options.mcpChannel,
            studio_id: studioId,
            modality,
          },
        }
      : {};
  }
}

export function resetBalanceLowRecords() {
  balanceLowRecords.clear();
  codexUpgradeRecords.clear();
  codexUpgradeInflight.clear();
}

export function resetCodexRecoveryRecords() {
  codexUpgradeRecords.clear();
  codexUpgradeInflight.clear();
}

export type CodexRecoveryNotice = {
  code: 'CODEX_IMAGE_CIRCUIT_OPEN';
  paused: boolean;
  message: string;
  instruction: string;
  lastFailureCode?: string;
  cooldownUntil?: number;
};

export function isCodexCircuitFailedJob(job: GenerationJob): boolean {
  if (job.state !== 'failed' || job.model.provider !== 'codex') return false;
  return typeof job.error === 'string' && job.error.startsWith('CODEX_IMAGE_CIRCUIT_OPEN:');
}

const BREAKER_RELATED_JOB_ERROR_CODES = new Set([
  'PROVIDER_UNAVAILABLE', 'PROVIDER_ERROR', 'REMOTE_FAILED', 'AUTH_REJECTED',
  'TIMEOUT', 'GENERATION_TIMED_OUT', 'NETWORK_ERROR', 'EMPTY_OUTPUT', 'INTERNAL_ERROR',
]);

function isCodexBreakerRelatedFailure(job: GenerationJob): boolean {
  if (isCodexCircuitFailedJob(job)) return true;
  if (job.state !== 'failed' || job.model.provider !== 'codex') return false;
  if (job.savePending || job.phase === 'save_failed' || job.phase === 'save_unavailable') return false;
  const rawCode = typeof (job as { errorCode?: unknown }).errorCode === 'string'
    ? (job as { errorCode: string }).errorCode
    : typeof job.lastErrorCode === 'string'
      ? job.lastErrorCode
      : undefined;
  return Boolean(rawCode && BREAKER_RELATED_JOB_ERROR_CODES.has(rawCode));
}

export function buildCodexRecoveryNotice(
  gateway: ModelGateway,
  circuit: CodexCircuitState,
  entry?: ProviderSetupEntry,
): CodexRecoveryNotice {
  if (!circuit.open) {
    return {
      code: 'CODEX_IMAGE_CIRCUIT_OPEN',
      paused: false,
      message: gateway.codexCircuitMessage(circuit),
      instruction: 'Local Codex image generation cooldown has ended. You can retry image generation, or switch to OpenDesign Plus / another configured image provider in Settings.',
    };
  }
  const instruction = entry === 'agent_media_upgrade_free' || entry === 'agent_media_upgrade_go'
    ? 'Local Codex image generation is paused due to repeated failures. Recommend upgrading to OpenDesign Plus using the upgrade link, choosing another image provider in Settings, or fixing local Codex and rechecking providers.'
    : entry === 'agent_media_signed_out'
      ? 'Local Codex image generation is paused due to repeated failures. Guide the user to sign in to OpenDesign Plus or configure another image provider via settingsHandoff, or fix local Codex and recheck providers.'
      : 'Local Codex image generation is paused due to repeated failures. Switch to another configured image provider or fix local Codex and recheck providers in Settings.';
  return {
    code: 'CODEX_IMAGE_CIRCUIT_OPEN',
    paused: true,
    message: gateway.codexCircuitMessage(circuit),
    instruction,
    ...(circuit.lastFailureCode ? { lastFailureCode: circuit.lastFailureCode } : {}),
    ...(circuit.cooldownUntil !== undefined ? { cooldownUntil: circuit.cooldownUntil } : {}),
  };
}

export async function codexCircuitRejectionFields(
  gateway: ModelGateway,
  options: {
    channel: 'gui' | 'mcp';
    host?: HostContext;
  },
): Promise<{
  codexRecovery?: CodexRecoveryNotice;
  settingsHandoff?: ReturnType<typeof buildMediaSettingsHandoff>;
}> {
  if (options.channel === 'gui') return {};
  const circuit = gateway.codexCircuitStatus();
  if (!circuit.open) return {};
  const status = await gateway.status(false, { host: options.host });
  const entry = resolveMediaSetupEntry(status.providers, {
    modality: 'image',
    capabilities: status.capabilities,
  });
  return {
    codexRecovery: buildCodexRecoveryNotice(gateway, circuit, entry),
    settingsHandoff: buildMediaSettingsHandoff(entry ?? 'agent_providers'),
  };
}

export type BusyQueueGuidance = {
  queueReason: 'concurrency_limit' | 'server_busy';
  retryAfterSeconds?: number;
  hint: string;
};

/** Additive Agent/MCP guidance when a job is waiting in the bounded auto-requeue window. */
export function busyQueueGuidanceForJob(
  job: Pick<GenerationJob, 'state' | 'phase' | 'nextAttemptAt' | 'queueReason'>,
  now = Date.now(),
  effectiveNextAttemptAt?: number,
): Partial<BusyQueueGuidance> {
  if (job.state !== 'queued' || job.phase !== 'queued_busy') return {};
  const wakeAt = typeof effectiveNextAttemptAt === 'number' && Number.isFinite(effectiveNextAttemptAt)
    ? effectiveNextAttemptAt
    : typeof job.nextAttemptAt === 'number' && Number.isFinite(job.nextAttemptAt)
      ? job.nextAttemptAt
      : undefined;
  const remainingMs = wakeAt !== undefined ? Math.max(0, wakeAt - now) : undefined;
  const retryAfterSeconds = remainingMs !== undefined ? Math.ceil(remainingMs / 1000) : undefined;
  const waitGuidance = retryAfterSeconds !== undefined && retryAfterSeconds > 0
    ? `Next automatic retry is scheduled in about ${retryAfterSeconds}s.`
    : 'The next automatic retry is due shortly.';
  const queueReason: 'concurrency_limit' | 'server_busy' =
    job.queueReason === 'concurrency_limit' ? 'concurrency_limit' : 'server_busy';
  return {
    queueReason,
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    hint:
      queueReason === 'concurrency_limit'
        ? `Current plan concurrency slots are full; this job is queued automatically without charge and will start as an in-flight slot opens. ${waitGuidance} Wait and poll status again instead of cancelling or submitting a duplicate request.`
        : `The media service is temporarily busy and the gateway is automatically retrying this job in a bounded queue. ${waitGuidance} Wait and poll status again instead of cancelling or submitting a duplicate request.`,
  };
}

export function isBalanceLowJob(job: GenerationJob): boolean {
  if (job.state !== 'failed') return false;
  const rawCode = (job as { errorCode?: unknown }).errorCode;
  if (typeof rawCode === 'string' && /^(?:BALANCE_LOW|insufficient_balance|insufficient_credits|credits_exhausted|quota_exceeded)$/i.test(rawCode.trim())) {
    return true;
  }
  if (typeof job.error === 'string' && job.error.trim()) {
    return mediaGenerationError(job.error, job.phase) === 'BALANCE_LOW';
  }
  return false;
}

export async function balanceLowTopupForJob(
  gateway: ModelGateway,
  job: GenerationJob,
  options: MediaStudioAttributionFields & {
    channel: 'gui' | 'mcp';
    mcpChannel: McpChannel;
    studioId: string;
    directory: string;
    tracking?: OmTracking;
    host?: HostContext;
    emitUpgradeLinkResult?: boolean;
  },
): Promise<{
  topup?: { url: string; entryId: string; instruction: string };
  settingsHandoff?: ReturnType<typeof buildMediaSettingsHandoff>;
  _upgradeLinkResult?: UpgradeLinkResultPayload;
}> {
  if (options.channel === 'gui' || !isBalanceLowJob(job)) return {};
  const telemetryEnabled = telemetryEnabledFor(options.directory, options.tracking);
  const shouldEmit = telemetryEnabled && options.emitUpgradeLinkResult !== false;
  const hostAgent = options.host?.host_agent ?? 'unknown';
  const existing = balanceLowRecords.get(job.id);
  const settingsHandoff = buildMediaSettingsHandoff('agent_media_balance_low');
  const contextOptions = pickMediaAttributionFields(options);

  if (existing) {
    let url = existing.url;
    if (!telemetryEnabled) {
      url = cleanBillingUrl('r');
    } else if (!existing.telemetryEnabled) {
      try {
        url = (await gateway.account.topupLink(existing.entryId, {
          telemetryEnabled: true,
          channel: options.mcpChannel,
          host: hostAgent,
          touchpoint: 'agent_media_balance_low',
          studioId: options.studioId,
          modality: job.modality,
          ...contextOptions,
        })).url;
        existing.url = url;
        existing.telemetryEnabled = true;
      } catch {
        return { settingsHandoff };
      }
    }
    let upgradeLinkResult: UpgradeLinkResultPayload | undefined;
    if (shouldEmit && !existing.reported) {
      existing.reported = true;
      upgradeLinkResult = {
        entry_from: 'agent_media_balance_low',
        entry_id: existing.entryId,
        outcome: 'success',
        channel: options.mcpChannel,
        studio_id: options.studioId,
        modality: job.modality,
      };
    }
    return {
      topup: { url, entryId: existing.entryId, instruction: BALANCE_LOW_TOPUP_INSTRUCTION },
      settingsHandoff,
      ...(upgradeLinkResult ? { _upgradeLinkResult: upgradeLinkResult } : {}),
    };
  }

  const entryId = randomUUID();
  try {
    const { url } = await gateway.account.topupLink(entryId, {
      telemetryEnabled,
      channel: options.mcpChannel,
      host: hostAgent,
      touchpoint: 'agent_media_balance_low',
      studioId: options.studioId,
      modality: job.modality,
      ...contextOptions,
    });
    if (balanceLowRecords.size >= MAX_BALANCE_LOW_RECORDS) {
      const oldest = balanceLowRecords.keys().next().value;
      if (oldest !== undefined) balanceLowRecords.delete(oldest);
    }
    balanceLowRecords.set(job.id, { entryId, url, reported: shouldEmit, telemetryEnabled });
    return {
      topup: { url, entryId, instruction: BALANCE_LOW_TOPUP_INSTRUCTION },
      settingsHandoff,
      ...(shouldEmit ? {
        _upgradeLinkResult: {
          entry_from: 'agent_media_balance_low' as const,
          entry_id: entryId,
          outcome: 'success' as const,
          channel: options.mcpChannel,
          studio_id: options.studioId,
          modality: job.modality,
        },
      } : {}),
    };
  } catch {
    return {
      settingsHandoff,
      ...(shouldEmit ? {
        _upgradeLinkResult: {
          entry_from: 'agent_media_balance_low' as const,
          outcome: 'failure' as const,
          channel: options.mcpChannel,
          studio_id: options.studioId,
          modality: job.modality,
        },
      } : {}),
    };
  }
}

export async function codexRecoveryHandoffForJob(
  gateway: ModelGateway,
  job: GenerationJob,
  options: MediaStudioAttributionFields & {
    channel: 'gui' | 'mcp';
    mcpChannel: McpChannel;
    studioId: string;
    directory: string;
    tracking?: OmTracking;
    host?: HostContext;
    emitUpgradeLinkResult?: boolean;
  },
): Promise<{
  codexRecovery?: CodexRecoveryNotice;
  upgrade?: { url: string; entryId: string; plan: 'plus'; instruction: string };
  settingsHandoff?: ReturnType<typeof buildMediaSettingsHandoff>;
  _upgradeLinkResult?: UpgradeLinkResultPayload;
}> {
  if (options.channel === 'gui' || job.state !== 'failed' || job.model.provider !== 'codex') return {};
  const circuit = gateway.codexCircuitStatus();
  const isCircuitJob = isCodexCircuitFailedJob(job);
  if (!isCircuitJob && (!circuit.open || !isCodexBreakerRelatedFailure(job))) return {};
  const status = await gateway.status(false, { host: options.host });
  const entry = resolveMediaSetupEntry(status.providers, {
    modality: 'image',
    capabilities: status.capabilities,
  });
  const settingsHandoff = buildMediaSettingsHandoff(entry ?? 'agent_providers');
  const codexRecovery = buildCodexRecoveryNotice(gateway, circuit, entry);
  // Once cooldown has ended, return only the historical recovery notice without generating a fresh upgrade handoff.
  if (!circuit.open || (entry !== 'agent_media_upgrade_free' && entry !== 'agent_media_upgrade_go')) {
    return { codexRecovery, settingsHandoff };
  }
  const telemetryEnabled = telemetryEnabledFor(options.directory, options.tracking);
  const shouldEmit = telemetryEnabled && options.emitUpgradeLinkResult !== false;
  const hostAgent = options.host?.host_agent ?? 'unknown';
  const inflightKey = `${job.id}:${entry}`;
  const finishWithRecord = (record: CodexUpgradeRecord): {
    codexRecovery: CodexRecoveryNotice;
    upgrade: { url: string; entryId: string; plan: 'plus'; instruction: string };
    settingsHandoff: ReturnType<typeof buildMediaSettingsHandoff>;
    _upgradeLinkResult?: UpgradeLinkResultPayload;
  } => {
    const url = !telemetryEnabled ? cleanBillingUrl('p') : record.url;
    let upgradeLinkResult: UpgradeLinkResultPayload | undefined;
    if (shouldEmit && !record.reported) {
      record.reported = true;
      upgradeLinkResult = {
        entry_from: entry,
        entry_id: record.entryId,
        outcome: 'success',
        channel: options.mcpChannel,
        studio_id: options.studioId,
        modality: job.modality,
      };
    }
    return {
      codexRecovery,
      upgrade: { url, entryId: record.entryId, plan: 'plus', instruction: PLUS_UPGRADE_INSTRUCTION },
      settingsHandoff,
      ...(upgradeLinkResult ? { _upgradeLinkResult: upgradeLinkResult } : {}),
    };
  };
  const existing = codexUpgradeRecords.get(job.id);
  if (existing && existing.entryFrom === entry) {
    if (!telemetryEnabled || existing.telemetryEnabled) {
      return finishWithRecord(existing);
    }
    // Coalesce concurrent cached-record refreshes (telemetry disabled -> enabled) through the same in-flight lock.
    const refreshKey = `${inflightKey}:refresh`;
    let refreshPending = codexUpgradeInflight.get(refreshKey);
    if (!refreshPending) {
      refreshPending = (async (): Promise<CodexUpgradeRecord | null> => {
        try {
          existing.url = (await gateway.account.upgradeLink(existing.entryId, {
            telemetryEnabled: true,
            channel: options.mcpChannel,
            host: hostAgent,
            touchpoint: entry,
            studioId: options.studioId,
            modality: job.modality,
            ...pickMediaAttributionFields(options),
          })).url;
          existing.telemetryEnabled = true;
          return existing;
        } catch {
          return null;
        } finally {
          codexUpgradeInflight.delete(refreshKey);
        }
      })();
      codexUpgradeInflight.set(refreshKey, refreshPending);
    }
    const refreshed = await refreshPending;
    return refreshed ? finishWithRecord(refreshed) : { codexRecovery, settingsHandoff };
  }
  let pending = codexUpgradeInflight.get(inflightKey);
  let creator = false;
  if (!pending) {
    creator = true;
    const entryId = randomUUID();
    // Register the in-flight promise synchronously before awaiting so concurrent status polls
    // share one entryId and emit at most one _upgradeLinkResult telemetry record.
    pending = (async (): Promise<CodexUpgradeRecord | null> => {
      try {
        const { url } = await gateway.account.upgradeLink(entryId, {
          telemetryEnabled,
          channel: options.mcpChannel,
          host: hostAgent,
          touchpoint: entry,
          studioId: options.studioId,
          modality: job.modality,
          ...pickMediaAttributionFields(options),
        });
        if (codexUpgradeRecords.size >= MAX_BALANCE_LOW_RECORDS) {
          const oldest = codexUpgradeRecords.keys().next().value;
          if (oldest !== undefined) codexUpgradeRecords.delete(oldest);
        }
        const record: CodexUpgradeRecord = { entryId, url, reported: false, telemetryEnabled, entryFrom: entry };
        codexUpgradeRecords.set(job.id, record);
        return record;
      } catch {
        return null;
      } finally {
        codexUpgradeInflight.delete(inflightKey);
      }
    })();
    codexUpgradeInflight.set(inflightKey, pending);
  }
  const resolved = await pending;
  if (resolved) return finishWithRecord(resolved);
  return {
    codexRecovery,
    settingsHandoff,
    ...(creator && shouldEmit ? {
      _upgradeLinkResult: {
        entry_from: entry,
        outcome: 'failure' as const,
        channel: options.mcpChannel,
        studio_id: options.studioId,
        modality: job.modality,
      },
    } : {}),
  };
}

type MediaProviderLike = Pick<ProviderState, 'id' | 'available'> & Partial<Pick<ProviderState, 'mediaEntitlement'>>;
type SetupProviderLike = Pick<ProviderState, 'id' | 'available' | 'configured' | 'verification'>
  & Partial<Pick<ProviderState, 'mediaEntitlement' | 'plan' | 'entitledModelIds'>>;

export function isMediaProviderUsable(provider: MediaProviderLike): boolean {
  return Boolean(provider.available && !(provider.id === 'account' && provider.mediaEntitlement === 'not-included'));
}

export function resolveMediaSetupEntry(
  providers: readonly SetupProviderLike[],
  options?: {
    modality?: Modality | '3d';
    capabilities?: GatewayStatus['capabilities'];
    spatialAvailable?: boolean;
  },
): ProviderSetupEntry | undefined {
  const hasUsableForScope = options?.modality === '3d'
    ? Boolean(options.spatialAvailable)
    : options?.capabilities
      ? (options.modality
        ? options.capabilities.some(cap => cap.modality === options.modality && cap.available)
        : options.capabilities.some(cap => cap.available))
      : providers.some(isMediaProviderUsable);
  if (hasUsableForScope) return undefined;
  const account = providers.find(p => p.id === 'account');
  if (account?.mediaEntitlement === 'not-included' && account.plan === 'go') return 'agent_media_upgrade_go';
  if (account?.mediaEntitlement === 'not-included' && account.plan === 'free') return 'agent_media_upgrade_free';
  if (providers.some(p => p.id !== 'account' && p.configured && p.verification === 'rejected')) return 'agent_media_key_rejected';
  if (!account?.configured) return 'agent_media_signed_out';
  return undefined;
}

export function buildMediaSettingsHandoff(entry?: ProviderSetupEntry) {
  return {
    tool: 'openmotion_open_preview' as const,
    arguments: { target: 'providers' as const, ...(entry ? { entry } : {}) },
  };
}

export const MCP_DEFAULT_MODEL_PAGE_LIMIT = 15;
const DISCOVERY_DESCRIPTION_MAX_CHARS = 160;
const DISCOVERY_CHOICES_CAP = 12;

function trimDiscoveryText(value: unknown, maxChars = DISCOVERY_DESCRIPTION_MAX_CHARS): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(/\s+/g, ' ').trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxChars ? `${cleaned.slice(0, maxChars - 1)}…` : cleaned;
}

/**
 * Compact a model catalog entry for MCP/Agent discovery so listing available models stays well under
 * host output truncation limits (<3K tokens) while retaining every actionable routing and parameter field.
 */
export function compactModelForDiscovery(model: any): Record<string, unknown> {
  return compactModelForOperation(model, false);
}

function compactModelForOperation(model: any, hasInputImage: boolean): Record<string, unknown> {
  if (!model || typeof model !== 'object') return {};
  model = imageToolModel(model);
  const description = trimDiscoveryText(model.description);
  const paramSummary = compactModelParameterSummary(model, {
    hasInputImage,
    includeEditDiff: true,
    maxChoices: DISCOVERY_CHOICES_CAP,
  });
  const compactGenerationOptions = paramSummary
    ? {
        delivery: model.generationOptions?.delivery ?? 'provider',
        operation: paramSummary.operation,
        fields: paramSummary.fields,
        ...(paramSummary.resolutionGroups ? { resolutionGroups: paramSummary.resolutionGroups } : {}),
        ...(paramSummary.resolutionGroupsTotal !== undefined ? { resolutionGroupsTotal: paramSummary.resolutionGroupsTotal } : {}),
        ...(paramSummary.editFields ? { editFields: paramSummary.editFields } : {}),
        ...(paramSummary.editResolutionGroups ? { editResolutionGroups: paramSummary.editResolutionGroups } : {}),
      }
    : model.generationOptions
      ? { delivery: model.generationOptions.delivery }
      : undefined;
  return {
    id: model.id,
    provider: model.provider,
    modelId: model.modelId,
    label: model.label,
    modality: model.modality,
    source: model.source,
    mode: model.mode,
    ...(model.audioKind ? { audioKind: model.audioKind } : {}),
    ...(description ? { description } : {}),
    ...(model.recommendedCapabilities?.length ? { recommendedCapabilities: model.recommendedCapabilities } : {}),
    ...(model.supportsImageReference !== undefined ? { supportsImageReference: model.supportsImageReference } : {}),
    ...(model.maxInputImages !== undefined ? { maxInputImages: model.maxInputImages } : {}),
    ...(model.modality === 'image' ? { reference_images: imageToolReferenceRanges(model) } : {}),
    ...(model.limits ? { limits: model.limits } : {}),
    ...(model.defaults && Object.keys(model.defaults).length ? { defaults: model.defaults } : {}),
    ...(compactGenerationOptions ? { generationOptions: compactGenerationOptions } : {}),
  };
}

export async function mediaUse(
  store: WorkspaceStore,
  args: any,
  tracking?: OmTracking,
  host?: HostContext,
  options?: MediaUseOptions,
) {
  const gateway = gatewayFor(store, tracking);
  const channel: 'gui' | 'mcp' = options?.channel === 'gui' ? 'gui' : 'mcp';
  const mcpChannel: McpChannel = options?.mcpChannel === 'mcp_http' ? 'mcp_http' : 'mcp_stdio';
  const rootDirectory = (store.workspaceStore ?? store).directory;
  const connections = await gateway.connections.list();
  // Codex is a local image Agent: Settings offers it for images, so discovery accepts it; new images go through openmotion_assets_use.
  const supported = (id: string) => isMediaProvider(id) || id === 'codex' || registeredProvider(id)?.integration === 'account' || connections.some(p => p.id === id && p.protocol === 'openai' && !p.setupRequired);
  const referenceSection = (id: string) => registeredProvider(id)?.reference ?? 'compatible';
  if (args.provider !== undefined && !supported(args.provider)) throw new ToolInputError('unsupported media provider', 'provider', 'invalid_enum');
  if (args.action === 'inspect') {
    const [config, status, paidGenerationPolicy] = await Promise.all([
      gateway.config(),
      gateway.status(false, { refreshAccount: true, host }),
      readWorkspacePaidGenerationPolicy(rootDirectory),
    ]);
    const autoCodexAllowed = canAutoRouteCodex(config, host);
    const providers = status.providers
      .filter(p => supported(p.id) && (isMediaProvider(p.id) || p.configured || p.id === 'account'))
      .map(p => (
        p.id === 'codex' && p.available && !autoCodexAllowed
          ? {
              ...p,
              available: false,
              reason: 'Local Codex CLI is detected, but automatic cross-host routing is disabled for this host. Sign in to OpenDesign Plus or configure another provider in Settings > Model providers. Only pass model: "codex:image-generation" if the user explicitly asks to use local Codex.',
            }
          : p
      ));
    const modality = typeof args.modality === 'string' && ['image', 'video', 'audio'].includes(args.modality)
      ? args.modality as Modality
      : undefined;
    const scopeModality: Modality | '3d' | undefined = args.modality === '3d' ? '3d' : modality;
    const entry = resolveMediaSetupEntry(providers, {
      ...(scopeModality ? { modality: scopeModality } : {}),
      ...(scopeModality === '3d' ? { spatialAvailable: Boolean(args.spatialAvailable) } : {}),
      capabilities: status.capabilities,
    });
    const codexCircuit = gateway.codexCircuitStatus();
    const codexRecovery = codexCircuit.open ? buildCodexRecoveryNotice(gateway, codexCircuit, entry) : undefined;
    const studioContext = resolveMediaStudioContext(store, args);
    const effectiveModality: MonetizationModality = modality ?? 'all';
    const billingHandoff = entry === 'agent_media_upgrade_free' || entry === 'agent_media_upgrade_go'
      ? await buildProviderBillingHandoff(store, entry, {
          channel,
          mcpChannel,
          studioId: studioContext.studioId,
          modality: effectiveModality,
          ...pickMediaAttributionFields(studioContext),
          tracking,
          host,
          emitUpgradeLinkResult: options?.emitUpgradeLinkResult,
        })
      : {};
    const { upgrade, _upgradeLinkResult: upgradeLinkResult } = billingHandoff;
    return { providers,
      defaults: status.routes,
      paidGenerationPolicy,
      ...(paidGenerationPolicy === 'forbid'
        ? { paidGenerationNote: 'Paid multimodal generation is disabled by workspace policy (paidGenerationPolicy="forbid"); use procedural, local, or free catalog assets instead.' }
        : {}),
      settings: 'Open Settings > Model providers > OpenDesign to sign in or upgrade to Plus in place. Save or replace API keys in Model providers.',
      settingsHandoff: buildMediaSettingsHandoff(entry),
      ...(codexRecovery ? { codexRecovery } : {}),
      ...(upgrade ? { upgrade } : {}),
      // Service metadata crosses the local RPC bridge; MCP (stdio + HTTP) strips and records it once.
      ...(upgradeLinkResult ? { _upgradeLinkResult: upgradeLinkResult } : {}),
      references: status.providers.filter(p => supported(p.id)).map(p => ({ provider: p.id, uri: `openmotion://workflow/media/${referenceSection(p.id)}` })),
      credentials: 'Read by the local service; keys are never returned to the Agent.' };
  }
  if (args.action === 'reference') {
    if (!args.provider) throw new ToolInputError('provider is required', 'provider', 'missing');
    return getWorkflow(referenceSection(args.provider), 'media');
  }
  if (args.action === 'models') {
    const [config, status] = await Promise.all([gateway.config(), gateway.status(false, { host })]);
    const autoCodexAllowed = canAutoRouteCodex(config, host);
    const providers = status.providers.filter(p =>
      supported(p.id)
      && (!args.provider || p.id === args.provider)
      && p.available
      && (p.id !== 'codex' || args.provider === 'codex' || autoCodexAllowed),
    );
    const effectiveLimit = args.limit ?? (channel === 'mcp' ? MCP_DEFAULT_MODEL_PAGE_LIMIT : undefined);
    const rawPages = await Promise.all(providers.map(provider => gateway.listModels({ model: args.model, provider: provider.id, modality: args.modality, refresh: args.refresh, query: args.query, offset: args.offset, limit: effectiveLimit })));
    const pages = channel === 'mcp'
      ? rawPages.map(page => ({ ...page, models: page.models.map(model => compactModelForOperation(model, args.referenceCount > 0)) }))
      : rawPages;
    const requestedOffset = typeof args.offset === 'number' && Number.isInteger(args.offset) && args.offset >= 0 ? args.offset : 0;
    const response: Record<string, unknown> & { providers: string[]; catalogs: any[]; setupRequired: boolean } = {
      providers: providers.map(p => p.id),
      catalogs: pages,
      setupRequired: !providers.length,
    };
    if (channel === 'mcp') {
      const MCP_MAX_DISCOVERY_BYTES = 11_500;
      while (Buffer.byteLength(JSON.stringify(response), 'utf8') > MCP_MAX_DISCOVERY_BYTES) {
        const largest = [...response.catalogs].sort((a: any, b: any) => (b.models?.length ?? 0) - (a.models?.length ?? 0))[0] as any;
        if (!largest || !Array.isArray(largest.models) || largest.models.length <= 1) break;
        largest.models.pop();
        const total = typeof largest.total === 'number' ? largest.total : requestedOffset + largest.models.length;
        largest.hasMore = requestedOffset + largest.models.length < total;
        largest.nextOffset = largest.hasMore ? requestedOffset + largest.models.length : null;
      }
      if (Buffer.byteLength(JSON.stringify(response), 'utf8') > MCP_MAX_DISCOVERY_BYTES) {
        // Pathological single oversized model: shed optional detail (generationOptions -> limits -> recommendedCapabilities -> defaults -> description)
        // and exit immediately as soon as the serialized response fits under the MCP byte cap.
        shedOversized: for (const cat of response.catalogs as any[]) {
          for (const m of (cat.models ?? []) as any[]) {
            if (m?.generationOptions) {
              delete m.generationOptions;
              if (Buffer.byteLength(JSON.stringify(response), 'utf8') <= MCP_MAX_DISCOVERY_BYTES) break shedOversized;
            }
            for (const optionalKey of ['limits', 'recommendedCapabilities', 'defaults', 'description'] as const) {
              if (m?.[optionalKey] !== undefined) {
                delete m[optionalKey];
                if (Buffer.byteLength(JSON.stringify(response), 'utf8') <= MCP_MAX_DISCOVERY_BYTES) break shedOversized;
              }
            }
          }
        }
      }
      if (Buffer.byteLength(JSON.stringify(response), 'utf8') > MCP_MAX_DISCOVERY_BYTES) {
        // Multi-provider extreme case: omit tail catalogs cleanly (directing callers to pass provider="<id>" instead of stalling pagination).
        // `response.catalogs` is 1:1 with `providers`, so index `response.catalogs.length` after pop() is the exact dropped provider ID.
        const omittedProviders: string[] = [];
        while (response.catalogs.length > 1 && Buffer.byteLength(JSON.stringify(response), 'utf8') > MCP_MAX_DISCOVERY_BYTES) {
          response.catalogs.pop();
          const droppedId = providers[response.catalogs.length]?.id;
          if (droppedId) omittedProviders.push(droppedId);
        }
        if (omittedProviders.length > 0) {
          response.omittedProviders = omittedProviders.reverse();
          response.hasMoreProviders = true;
          response.hint = 'Call action=models with provider="<id>" to inspect omitted provider catalogs.';
        }
        if (Buffer.byteLength(JSON.stringify(response), 'utf8') > MCP_MAX_DISCOVERY_BYTES) {
          const totalProviders = response.providers.length;
          while (response.providers.length > 1 && Buffer.byteLength(JSON.stringify(response), 'utf8') > MCP_MAX_DISCOVERY_BYTES) {
            response.providers.pop();
            response.providersTotal = totalProviders;
            response.hasMoreProviders = true;
          }
          if (Array.isArray(response.omittedProviders)) {
            const omittedTotal = response.omittedProviders.length;
            while (response.omittedProviders.length > 0 && Buffer.byteLength(JSON.stringify(response), 'utf8') > MCP_MAX_DISCOVERY_BYTES) {
              response.omittedProviders.pop();
              response.omittedProvidersTotal = omittedTotal;
            }
          }
        }
      }
      if (Buffer.byteLength(JSON.stringify(response), 'utf8') > MCP_MAX_DISCOVERY_BYTES) {
        // Guaranteed final fallback: reduce remaining entries to minimal stubs so the MCP byte cap always holds.
        const firstCat = response.catalogs[0] as any;
        const firstModel = Array.isArray(firstCat?.models) ? firstCat.models[0] : undefined;
        response.providers = response.providers.slice(0, 1);
        response.catalogs = firstCat
          ? [{
              provider: firstCat.provider,
              models: firstModel
                ? [{ id: String(firstModel.id ?? '').slice(0, 160), label: String(firstModel.label ?? '').slice(0, 160), truncated: true }]
                : [],
              total: typeof firstCat.total === 'number' ? firstCat.total : (firstModel ? 1 : 0),
              hasMore: true,
              nextOffset: requestedOffset,
              truncated: true,
            }]
          : [];
        response.truncated = true;
        response.hint = 'Response truncated to stay within MCP payload budget; filter by provider or modality.';
      }
    }
    return response;
  }
  if (!args.projectId) throw new ToolInputError('projectId is required', 'projectId', 'missing');
  if (!store.projectCatalog().projects.some(p => p.id === args.projectId)) throw new Error('PROJECT_NOT_FOUND');
  if (args.action === 'generate') {
    if (args.provider === 'codex') throw new ToolInputError('Generate Codex images with openmotion_assets_use (model codex:image-generation); project-direct generation does not accept Codex', 'provider', 'invalid_enum');
    const missing = ['provider', 'model', 'requestId', 'modality'].find(field => !args[field]);
    if (missing || typeof args.prompt !== 'string') {
      throw new ToolInputError('provider, model, projectId, requestId, modality and prompt are required', missing ?? 'prompt', 'missing');
    }
    const job = await gateway.submit({ projectId: args.projectId, model: `${args.provider}:${args.model}`, modality: args.modality,
      prompt: args.prompt, parameters: args.parameters, mode: args.mode, referenceAsset: args.referenceAsset, idempotencyKey: args.requestId } as GenerateInput, host, { entrySurface: 'mcp_media_use' });
    return { projectId: job.projectId, job, ...busyQueueGuidanceForJob(job, Date.now(), gateway.effectiveNextAttemptAt(job)), next: { action: 'status', projectId: job.projectId, jobId: job.id } };
  }
  if (args.action === 'status' || args.action === 'cancel' || args.action === 'retry_save' || args.action === 'resume') {
    const job = await gateway.getJob(args.jobId);
    if (job.projectId !== args.projectId || job.model.provider === 'codex') throw new Error('GENERATION_NOT_FOUND: job does not belong to this project');
    if (args.action !== 'status' && !args.requestId) {
      const err = new ToolInputError('requestId is required', 'requestId', 'missing');
      if (args.action === 'resume' || args.action === 'retry_save') gateway.recordRetryRejection(job, args.action, err);
      throw err;
    }
    if (args.action === 'resume') return { projectId: job.projectId, job: await gateway.resume(job.id, args.requestId) };
    if (args.action === 'retry_save') return { projectId: job.projectId, job: await gateway.retrySave(job.id) };
    if (args.action === 'cancel') return { projectId: job.projectId, job: await gateway.cancel(job.id, { source: 'mcp' }) };
    const statusStudioContext = resolveMediaStudioContext(store, args, { projectId: job.projectId, defaultStudioId: 'motion' });
    const topupFields = await balanceLowTopupForJob(gateway, job, {
      channel, mcpChannel, studioId: statusStudioContext.studioId, ...pickMediaAttributionFields(statusStudioContext),
      directory: rootDirectory, tracking, host, emitUpgradeLinkResult: options?.emitUpgradeLinkResult,
    });
    return { projectId: job.projectId, job, ...busyQueueGuidanceForJob(job, Date.now(), gateway.effectiveNextAttemptAt(job)), ...topupFields };
  }
  throw new ToolInputError('unsupported media action', 'action', 'invalid_enum');
}
