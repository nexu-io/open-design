import { confirmedMediaQuote } from '../../../../packages/opentv-shared/media-estimate.ts';
import { draftScope } from '../../../../packages/opentv-shared/canvas-drafts.ts';
import { currentGeneration } from '../generation-tracking.ts';
import type { OpenDesignVideoOptions } from './opendesign-video-options.ts';
import { amrHeaders } from './amr-request.ts';
import { contentPolicyCategory } from '../../../../packages/opentv-shared/content-policy.ts';
import { LOGIN_TIMEOUT_MS, safeAuthorizationUrl, type LoginError, type AuthStage } from '../../../../packages/opentv-shared/account-login.ts';
import {
  loginFields, type PendingLoginState, readLoginOutput, type Reauthorization,
  reauthSatisfied, terminateLoginTree, verifyKeptRuntime, VelaLoginProgress,
} from './vela-login.ts';
import { DesktopAccount, desktopAccountDir } from './desktop-account.ts';
import { desktopSecrets } from './desktop-secrets.ts';
import { assertVelaProfileEndpoints, buildEndpointMismatchAccountStatus, isProfileEndpointMismatchError, readVelaProfile, recoverEndpointMismatch, resolveLegacyVelaIdentity, type VelaProfile } from './vela-profile.ts';
export async function endpointMismatchAccountStatus(error: unknown): Promise<AccountStatus | null> { return isProfileEndpointMismatchError(error) ? buildEndpointMismatchAccountStatus({ connectorInstalled: Boolean(await resolveVelaBinary()), loginFields: pendingLogin ? loginFields(pendingLogin) : undefined, lastLoginError, errorMessage: error.message }) : null; }
import { writePrivateConfig } from './private-config.ts';
import { agentInvocation } from '../agents/invocation.ts';
import { runCommand as execFileAsync, spawnManaged as spawn } from '../child-processes.ts';
import { API_ENV, desktopEnvironment, endpoints } from '../../../../packages/opentv-shared/api-environment.ts';
import { downloadVideoContent, isUnconfirmedVideoTask, markPendingVideoOrder, mediaPollDelay, NEEDS_RECONCILIATION, submitImageWithRecovery, videoPollState, type VideoPollState } from './media-recovery.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { checkChargeAccount } from '../agents/charge.ts';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { emitEvent } from '../events.ts';
import { findExecutable, pathCandidates } from '../executables.ts';
import { validateProviderMediaInput } from '../media/validate-media.ts';
import { MissingProviderCredentialsError, VideoPendingError, VideoRecoveryAccessError } from './errors.ts';
import { REPO_ROOT } from '../paths.ts';
import type { VideoSpec } from '../../../../packages/opentv-shared/workflow-scope.ts';
import { canUsePersonalSummary } from '../../../../packages/opentv-shared/workspace-billing.ts';
import { mediaLimitMessage, type MediaLimit } from '../../../../packages/opentv-shared/media-limit.ts';
import type { LinkBilling } from '../../../../packages/opentv-shared/link-billing.ts';
import {
  cleanOpenDesignOutboundUrl,
  parseOpenTvHookId,
  parseTrackingUuid,
  type OpenTvHookId,
} from '../../../../packages/opentv-shared/tracking-config.ts';
import type {
  VideoOrder,
  AccountStatus,
  ModelCapabilities,
  ModelCatalogWarning,
  ModelDescriptor,
  ModelModality,
  ModelOutputProfile,
  ModelParamSpec,
  OpenDesignBillingOverview,
  OpenDesignWorkspaceSummary,
  OpenDesignWorkspaceType,
} from '../../../../packages/opentv-shared/types.ts';
import { audioPrice, audioPriceUnit, isLiteModelId } from '../../../../packages/opentv-shared/model-presets.ts';
import {
  canonicalizeVideoMode,
  findResolutionMatch,
  getActiveImageProfiles,
  getAllowedDurations,
  getAllowedResolutions,
  isVideoResolution,
  normalizeImageResolution,
  openDesignModelSupportsRequest,
  pickClosestDuration,
  resolveSpeechVoice,
} from '../../../../packages/opentv-shared/model-capabilities.ts';
import {
  AMR_PROFILE_ENDPOINTS,
  parseAmrProfileName,
  type AmrProfileEndpoints,
} from '../../../../packages/opentv-shared/link-billing.ts';
import { videoFrameReferenceError } from '../../../../packages/opentv-shared/node-validation.ts';
import { generateCompatibleText, type CompatibleTextOptions } from './compatible.ts';
import {
  createLinkCatalog,
  isLinkTextOutputModel,
  LinkError,
  linkRoot,
  amrFetch,
  parseUpstreamAvailability,
} from './link.ts';
import { mimeTypeFromPath, type ChatMessage } from './atlascloud.ts';
import {
  buildOpenDesignVideoQueueKey,
  getOpenDesignVideoQueue,
  parseRetryAfterMs,
  resetOpenDesignVideoQueue,
  type VideoQueuePermit,
} from './opendesign-video-queue.ts';

// Source installations can resolve to npm's vela.cmd instead of the packaged
// native executable. Preserve Vela's explicitly scoped account environment.
async function velaInvocation(bin: string, args: string[], base: NodeJS.ProcessEnv) {
  const command = await agentInvocation(bin, args);
  const env = { ...base };
  delete env.ELECTRON_RUN_AS_NODE;
  return { ...command, env: { ...env, ...command.spawnOptions?.env } };
}

async function execVela(bin: string, args: string[], options: { timeout: number; windowsHide: boolean; env?: NodeJS.ProcessEnv }) {
  const command = await velaInvocation(bin, args, options.env ?? process.env);
  return execFileAsync(command.bin, command.args, { ...options, env: command.env });
}

export const OPENDESIGN_API_URL: string = endpoints.api;

// Pair the control API, Link and browser login for the wallet handoff.
export function resolveAmrProfile(): AmrProfileEndpoints {
  // Releases and candidates pin the entire handoff at startup. Only source
  // development without an API environment can opt into an individual profile.
  const selected = desktopEnvironment || process.env.OPENTV_API_ENV
    ? API_ENV
    : parseAmrProfileName(process.env.OPENTV_AMR_PROFILE);
  return AMR_PROFILE_ENDPOINTS[selected];
}

export const OPENDESIGN_MODELS_PATH = '/api/v1/media/models?include_audio=true&expand=schema';
export const OPENDESIGN_WORKSPACES_PATH = '/api/v1/workspaces';
export const OPENDESIGN_BILLING_SUMMARY_PATH = '/api/v1/billing/summary';
export const OPENDESIGN_WORKSPACE_HEADER = 'x-vela-workspace-id';

const ACCOUNT_CACHE_TTL_MS = 30_000;
const MODELS_CACHE_TTL_MS = 15 * 60_000;
const CREDITS_PER_USD = 10_000;
const ACCOUNT_REMOTE_TIMEOUT_MS = 8_000;

export interface GetAccountStatusOptions {
  workspaceId?: string;
  workspaceByUser?: Record<string, string>;
}

export interface AccountLoginAttribution {
  readonly hookId?: string;
  readonly entryId?: string;
  readonly entryOccurredAt?: string;
}

export interface AccountLoginFinishRecord {
  readonly outcome: 'success' | 'failure' | 'cancelled' | 'timeout';
  readonly authStage?: AuthStage;
  readonly exitCode?: number;
  readonly hookId: OpenTvHookId;
  readonly entryId: string;
  readonly entryOccurredAt: string;
  readonly durationMs: number;
  readonly error?: unknown;
}

export interface StartLoginOptions {
  readonly requireAuthUrl?: boolean;
  readonly attribution?: AccountLoginAttribution;
  readonly onFinish?: (record: AccountLoginFinishRecord) => void;
  readonly accountScope?: GetAccountStatusOptions;
}

let cachedStatus: {
  fetchedAt: number;
  status: AccountStatus;
  token?: string;
  tokenHash?: string;
  apiUrl: string;
  selectionKey: string;
} | null = null;

// Keep the run independent of foreground refreshes. A cold lookup must never
// publish an old selection, rotate the UI scope or retain a credential in a job.
type WorkflowAccount = Readonly<{
  status: AccountStatus;
  preferred?: string;
  currentSelection?: () => Promise<GetAccountStatusOptions>;
  tokenHash?: string;
  apiUrl: string;
}>;
const workflowAccount = new AsyncLocalStorage<() => Promise<WorkflowAccount>>();

export function hasWorkflowAccount() {
  return workflowAccount.getStore() !== undefined;
}

export class WorkspaceUnavailableError extends Error {
  readonly code = 'workspace_unavailable';

  constructor() {
    super('Cannot verify the original workspace. Check access and run again.');
    this.name = 'WorkspaceUnavailableError';
  }
}

async function readWorkspaces(apiUrl: string, token: string) {
  const response = await fetchOpenDesignJson(apiUrl + OPENDESIGN_WORKSPACES_PATH, token);
  const items = response.ok ? workspaceItems(response.data) : undefined;
  // A malformed payload, expired memberships and outages are not personal accounts.
  const personalWithoutWorkspace = response.status === 404 || items?.length === 0;
  return { response, workspaces: parseOpenDesignWorkspacesPayload(items), personalWithoutWorkspace };
}

export async function withWorkflowAccount<T>(
  options: GetAccountStatusOptions,
  expectedScope: string | undefined,
  run: () => Promise<T>,
  currentSelection?: WorkflowAccount['currentSelection'],
): Promise<T> {
  if (hasWorkflowAccount()) return run();
  const { profile } = await resolveActiveCredentials();
  const tokenHash = hashToken(profile?.pendingLogin ? undefined : nonEmptyString(profile?.controlKey));
  const cached = cachedStatus?.tokenHash === tokenHash && cachedStatus?.selectionKey === buildSelectionKey(options)
    ? cachedStatus.status : undefined;
  const apiUrl = (nonEmptyString(profile?.apiUrl) || resolveAmrProfile().apiUrl).replace(/\/$/, '');
  const userId = nonEmptyString(profile?.user?.id);
  const { workspaceId: preferred, unresolved } = resolveWorkspaceSelection(cached?.userId ?? userId, options);
  const status: AccountStatus = cached ? { ...cached } : {
    signedIn: Boolean(tokenHash), mode: tokenHash ? 'opendesign' : 'byok',
    userId, email: nonEmptyString(profile?.user?.email), connectorInstalled: false, checkedAt: new Date().toISOString(),
    ...(tokenHash && unresolved ? { billingWorkspaceUnresolved: true } : {}),
  };

  // Compare known scopes locally. After a cache reset an opaque UI scope
  // cannot authorize cloud work, but BYOK does not need an OpenDesign lookup.
  if (expectedScope && (expectedScope === 'local'
    ? status.signedIn
    : !status.signedIn || (cachedStatus && cached?.accountScope !== expectedScope))) {
    throw new MissingProviderCredentialsError('OpenDesign account changed before submission.');
  }
  const resolve = async (): Promise<WorkflowAccount> => {
    if (cached || !tokenHash || expectedScope || unresolved) return { status, preferred, tokenHash, apiUrl, currentSelection };
    const current = (await resolveActiveCredentials()).profile;
    const token = nonEmptyString(current?.controlKey);
    if (!token || current?.pendingLogin || hashToken(token) !== tokenHash) return { status, preferred, tokenHash, apiUrl, currentSelection };
    const { workspaces, personalWithoutWorkspace } = await readWorkspaces(apiUrl, token);
    const activeWorkspace = preferred
      ? workspaces.find(w => w.workspaceId === preferred)
      : workspaces.find(w => w.isDefault) ?? workspaces.find(w => w.workspaceType === 'personal') ?? workspaces[0];
    return {
      status: { ...status, workspaces, activeWorkspace, workspaceId: activeWorkspace?.workspaceId,
        personalWithoutWorkspace: !preferred && personalWithoutWorkspace },
      preferred, tokenHash, apiUrl, currentSelection,
    };
  };
  let snapshot: Promise<WorkflowAccount> | undefined;
  const account = () => (snapshot ??= resolve());
  return workflowAccount.run(account, run);
}

async function verifiedWorkflowProfile(checkMembership: boolean) {
  const binding = await workflowAccount.getStore()?.();
  if (!binding) return;
  const { profile } = await resolveActiveCredentials();
  const token = nonEmptyString(profile?.controlKey);
  const workspaceId = binding.status.activeWorkspace?.workspaceId;
  if (!binding.status.signedIn || !profile || profile.pendingLogin || !token || hashToken(token) !== binding.tokenHash ||
      isRejectedProfile(binding.tokenHash, profile.runtimeKey) ||
      (binding.preferred && binding.preferred !== workspaceId) || (!workspaceId && !binding.status.personalWithoutWorkspace)) {
    // Discovery can still use other providers. Never fall through to foreground credentials.
    if (!checkMembership) return null;
    throw new WorkspaceUnavailableError();
  }
  if (checkMembership) {
    checkChargeAccount(binding.status, workspaceId);
    const current = await readWorkspaces(binding.apiUrl, token);
    // A single direct request has no running workflow to keep on a previous selection.
    if (binding.currentSelection) {
      const selected = resolveWorkspaceSelection(binding.status.userId, await binding.currentSelection());
      if (selected.unresolved || selected.workspaceId !== binding.preferred ||
          (binding.status.accountScope && binding.status.accountScope !== cachedStatus?.status.accountScope)) {
        throw new WorkspaceUnavailableError();
      }
    }
    if (workspaceId ? !current.workspaces.some(w => w.workspaceId === workspaceId) : !current.personalWithoutWorkspace) {
      throw new WorkspaceUnavailableError();
    }
  }
  const { userId, email, accountScope } = binding.status;
  return { profile, token, apiUrl: binding.apiUrl, workspaceId, userId, email, accountScope };
}

interface MediaCatalog {
  key: string;
  fetchedAt: number;
  models: ModelDescriptor[];
  speechModels?: Promise<ModelDescriptor[]>;
}
let cachedModels: MediaCatalog | null = null;
let pendingBalance: { account: AccountStatus; result: Promise<number | null> } | null = null;
let cacheEpoch = 0;
let statusRequest = 0;
let appliedStatusRequest = 0;
let pendingLogin: PendingLoginState | null = null;
// Polls can arrive after the child has been released. Keep the bounded reason
// separate from account errors, which would break unrelated BYOK operations.
let lastLoginError: LoginError | undefined;

// Only paired catalog 401s from the same account can disprove the local fallback.
// Keep this evidence in memory, scoped to the credentials that were rejected.
let rejectedCatalog: { tokenHash: string; runtimeHash: string; confirmed: boolean } | undefined;
// Survives failed logins and cache resets until the credentials change or the user signs out.
let reauth: Reauthorization | undefined;

let loadCatalog = createLinkCatalog();

export function getOpenDesignCacheEpoch(): number {
  return cacheEpoch;
}

export function clearOpenDesignCaches(): void {
  appliedStatusRequest = ++statusRequest;
  cacheEpoch += 1;
  cachedStatus = null;
  rejectedCatalog = undefined;
  cachedModels = null;
  pendingBalance = null;
  loadCatalog = createLinkCatalog();
  resetOpenDesignVideoQueue();
}

export function invalidateOpenDesignStatusCache(workspaceId?: string): void {
  if (cachedStatus && (!workspaceId || cachedStatus.status.workspaceId === workspaceId)) {
    cachedStatus = { ...cachedStatus, fetchedAt: 0 };
  }
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function readEnvWorkspaceId(): string | undefined {
  const raw =
    nonEmptyString(process.env.OPENTV_OPENDESIGN_WORKSPACE_ID) ||
    nonEmptyString(process.env.VELA_WORKSPACE_ID) ||
    nonEmptyString(process.env.OPEN_DESIGN_WORKSPACE_ID);
  return raw;
}

export function buildOpenDesignWorkspaceHeaders(workspaceId?: string): Record<string, string> {
  const trimmed = workspaceId?.trim();
  return trimmed ? { [OPENDESIGN_WORKSPACE_HEADER]: trimmed } : {};
}

function parseFiniteUsd(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Number(value.toFixed(6));
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Number(parsed.toFixed(6));
    }
  }
  return undefined;
}

export function extractUpstreamCostUsd(payload: unknown): number | undefined {
  if (!payload || typeof payload !== 'object') return undefined;
  const obj = payload as Record<string, unknown>;
  const actual = parseFiniteUsd(obj.actual_cost_usd) ?? parseFiniteUsd(obj.actualCostUsd);
  if (actual !== undefined) return actual;
  const direct =
    parseFiniteUsd(obj.billed_usd) ??
    parseFiniteUsd(obj.billedUsd) ??
    parseFiniteUsd(obj.cost_usd) ??
    parseFiniteUsd(obj.costUsd) ??
    parseFiniteUsd(obj.total_cost_usd) ??
    parseFiniteUsd(obj.totalCostUsd);
  if (direct !== undefined && direct > 0) return direct;

  const usage =
    obj.usage && typeof obj.usage === 'object' ? (obj.usage as Record<string, unknown>) : undefined;
  if (usage) {
    const usageCost =
      parseFiniteUsd(usage.cost_usd) ??
      parseFiniteUsd(usage.costUsd) ??
      parseFiniteUsd(usage.total_cost) ??
      parseFiniteUsd(usage.cost);
    if (usageCost !== undefined && usageCost > 0) return usageCost;
    const creditsUsed = parseFiniteUsd(usage.credits_used) ?? parseFiniteUsd(usage.creditsUsed);
    const creditsPerUsd =
      parseFiniteUsd(usage.credits_per_usd) ?? parseFiniteUsd(usage.creditsPerUsd) ?? CREDITS_PER_USD;
    if (creditsUsed !== undefined && creditsUsed > 0 && creditsPerUsd > 0) {
      return Number((creditsUsed / creditsPerUsd).toFixed(6));
    }
  }
  return undefined;
}

function workspaceItems(payload: unknown): unknown[] | undefined {
  return Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { items?: unknown[] }).items)
      ? (payload as { items: unknown[] }).items
      : payload && typeof payload === 'object' && Array.isArray((payload as { workspaces?: unknown[] }).workspaces)
        ? (payload as { workspaces: unknown[] }).workspaces
        : undefined;
}

export function parseOpenDesignWorkspacesPayload(payload: unknown): OpenDesignWorkspaceSummary[] {
  const rawItems = workspaceItems(payload) ?? [];
  const seen = new Set<string>();
  const workspaces: OpenDesignWorkspaceSummary[] = [];
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const workspaceId =
      (typeof rec.workspaceId === 'string' && rec.workspaceId.trim()) ||
      (typeof rec.workspace_id === 'string' && rec.workspace_id.trim()) ||
      (typeof rec.id === 'string' && rec.id.trim()) ||
      '';
    if (!workspaceId || seen.has(workspaceId)) continue;

    const lifecycleState =
      typeof rec.lifecycleState === 'string'
        ? rec.lifecycleState.trim().toLowerCase()
        : typeof rec.lifecycle_state === 'string'
          ? rec.lifecycle_state.trim().toLowerCase()
          : undefined;
    const memberStatus =
      typeof rec.memberStatus === 'string'
        ? rec.memberStatus.trim().toLowerCase()
        : typeof rec.member_status === 'string'
          ? rec.member_status.trim().toLowerCase()
          : undefined;
    if (
      lifecycleState &&
      ['deleted', 'archived', 'disabled', 'inactive', 'suspended', 'expired'].includes(lifecycleState)
    ) {
      continue;
    }
    if (memberStatus && ['removed', 'suspended', 'inactive', 'revoked', 'expired', 'disabled'].includes(memberStatus)) {
      continue;
    }

    const rawType =
      (typeof rec.workspaceType === 'string' && rec.workspaceType.trim().toLowerCase()) ||
      (typeof rec.workspace_type === 'string' && rec.workspace_type.trim().toLowerCase()) ||
      (typeof rec.type === 'string' && rec.type.trim().toLowerCase()) ||
      'personal';
    const workspaceType: OpenDesignWorkspaceType = rawType === 'team' ? 'team' : 'personal';
    const workspaceName =
      (typeof rec.workspaceName === 'string' && rec.workspaceName.trim()) ||
      (typeof rec.workspace_name === 'string' && rec.workspace_name.trim()) ||
      (typeof rec.name === 'string' && rec.name.trim()) ||
      (workspaceType === 'team' ? workspaceId : 'Personal Workspace');
    const role = typeof rec.role === 'string' && rec.role.trim() ? rec.role.trim() : undefined;
    const permissions = rec.permissions && typeof rec.permissions === 'object'
      ? rec.permissions as Record<string, unknown>
      : undefined;
    const isDefault = rec.isDefault === true || rec.is_default === true;
    const memberCount =
      typeof rec.memberCount === 'number' && Number.isFinite(rec.memberCount)
        ? rec.memberCount
        : typeof rec.member_count === 'number' && Number.isFinite(rec.member_count)
          ? rec.member_count
          : undefined;

    seen.add(workspaceId);
    workspaces.push({
      workspaceId,
      workspaceName,
      workspaceType,
      ...(role ? { role } : {}),
      ...(typeof permissions?.canManageBilling === 'boolean'
        ? { permissions: { canManageBilling: permissions.canManageBilling } }
        : {}),
      ...(typeof rec.canManageBilling === 'boolean' ? { canManageBilling: rec.canManageBilling } : {}),
      ...(isDefault ? { isDefault: true } : {}),
      ...(memberCount !== undefined ? { memberCount } : {}),
      ...(lifecycleState ? { lifecycleState } : {}),
      ...(memberStatus ? { memberStatus } : {}),
    });
  }

  return workspaces.sort((a, b) => {
    const aPrimary = a.isDefault ? 0 : a.workspaceType === 'personal' ? 1 : 2;
    const bPrimary = b.isDefault ? 0 : b.workspaceType === 'personal' ? 1 : 2;
    if (aPrimary !== bPrimary) return aPrimary - bPrimary;
    return a.workspaceName.localeCompare(b.workspaceName);
  });
}

function matchesBillingWorkspace(payload: unknown, workspaceId: string): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const record = payload as Record<string, unknown>;
  return [record.workspaceId, record.workspace_id].every(id => id === undefined || id === workspaceId);
}

export function parseOpenDesignBillingSnapshot(payload: unknown): OpenDesignBillingOverview | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;
  const wallet = obj.wallet && typeof obj.wallet === 'object' ? (obj.wallet as Record<string, unknown>) : undefined;
  const plan = obj.plan && typeof obj.plan === 'object' ? (obj.plan as Record<string, unknown>) : undefined;
  const billing = obj.billing && typeof obj.billing === 'object' ? (obj.billing as Record<string, unknown>) : undefined;

  const balanceUsd = parseFiniteUsd(wallet?.balanceUsd ?? obj.balanceUsd);
  if (balanceUsd === undefined) return null;

  let subscriptionCreditsUsd: number | undefined;
  let rechargeCreditsUsd: number | undefined;
  if (Array.isArray(obj.walletBreakdown)) {
    let subTotal = 0;
    let nonSubTotal = 0;
    let sawBreakdown = false;
    for (const item of obj.walletBreakdown) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      const amount = parseFiniteUsd(entry.amountUsd);
      if (amount === undefined) continue;
      sawBreakdown = true;
      const kind = typeof entry.kind === 'string' ? entry.kind.trim().toLowerCase() : '';
      if (kind.includes('plan') || kind.includes('subscription')) {
        subTotal += amount;
      } else {
        nonSubTotal += amount;
      }
    }
    if (sawBreakdown) {
      subscriptionCreditsUsd = Number(subTotal.toFixed(6));
      rechargeCreditsUsd = Number(nonSubTotal.toFixed(6));
    }
  }

  const planTier =
    (typeof plan?.tier === 'string' && plan.tier.trim()) ||
    (typeof billing?.planId === 'string' && billing.planId.trim()) ||
    undefined;
  const planStatus =
    (typeof plan?.status === 'string' && plan.status.trim()) ||
    (typeof billing?.billingState === 'string' && billing.billingState.trim()) ||
    undefined;
  const billingInterval =
    typeof plan?.interval === 'string' && plan.interval.trim() ? plan.interval.trim() : undefined;
  const billingMode =
    typeof obj.billingMode === 'string' && obj.billingMode.trim() ? obj.billingMode.trim() : undefined;
  const planPeriodEnd = typeof plan?.currentPeriodEnd === 'string' && plan.currentPeriodEnd.trim();
  const expiresAt = (typeof wallet?.expiresAt === 'string' && wallet.expiresAt.trim()) || planPeriodEnd || undefined;
  const updatedAt =
    (typeof wallet?.updatedAt === 'string' && wallet.updatedAt.trim()) ||
    (typeof obj.updatedAt === 'string' && obj.updatedAt.trim()) ||
    undefined;

  return {
    balanceUsd,
    ...(subscriptionCreditsUsd !== undefined ? { subscriptionCreditsUsd } : {}),
    ...(rechargeCreditsUsd !== undefined ? { rechargeCreditsUsd } : {}),
    ...(planTier ? { planTier } : {}),
    ...(planStatus ? { planStatus } : {}),
    ...(planPeriodEnd && Number.isFinite(Date.parse(planPeriodEnd)) ? { planPeriodEnd } : {}),
    ...(billingInterval ? { billingInterval } : {}),
    ...(billingMode ? { billingMode } : {}),
    ...(expiresAt ? { expiresAt } : {}),
    source: 'workspace_snapshot',
    ...(updatedAt ? { updatedAt } : {}),
  };
}

export function parseOpenDesignBillingSummary(payload: unknown): OpenDesignBillingOverview | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;
  const balanceUsd = parseFiniteUsd(obj.totalAvailableCreditsUsd ?? obj.balanceUsd);
  if (balanceUsd === undefined) return null;

  const subscriptionCreditsUsd = parseFiniteUsd(obj.subscriptionCreditsUsd);
  const rechargeCreditsUsd = parseFiniteUsd(obj.rechargeCreditsUsd);
  const totalConsumedUsd = parseFiniteUsd(obj.totalConsumedUsd);
  const todayConsumedUsd = parseFiniteUsd(obj.todayConsumedUsd);
  const planTier =
    (typeof obj.membershipTier === 'string' && obj.membershipTier.trim()) ||
    (typeof obj.plan === 'string' && obj.plan.trim()) ||
    undefined;
  const planStatus =
    (typeof obj.subscriptionEntitlementStatus === 'string' && obj.subscriptionEntitlementStatus.trim()) ||
    (typeof obj.subscriptionStatus === 'string' && obj.subscriptionStatus.trim()) ||
    undefined;
  const billingInterval =
    typeof obj.billingInterval === 'string' && obj.billingInterval.trim()
      ? obj.billingInterval.trim()
      : undefined;
  const expiresAt =
    typeof obj.subscriptionCurrentPeriodEnd === 'string' && obj.subscriptionCurrentPeriodEnd.trim()
      ? obj.subscriptionCurrentPeriodEnd.trim()
      : undefined;
  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.trim() ? obj.updatedAt.trim() : undefined;

  return {
    balanceUsd,
    ...(subscriptionCreditsUsd !== undefined ? { subscriptionCreditsUsd } : {}),
    ...(rechargeCreditsUsd !== undefined ? { rechargeCreditsUsd } : {}),
    ...(planTier ? { planTier } : {}),
    ...(planStatus ? { planStatus } : {}),
    ...(billingInterval ? { billingInterval } : {}),
    ...(expiresAt ? { expiresAt } : {}),
    ...(totalConsumedUsd !== undefined ? { totalConsumedUsd } : {}),
    ...(todayConsumedUsd !== undefined ? { todayConsumedUsd } : {}),
    source: 'personal_summary',
    ...(updatedAt ? { updatedAt } : {}),
  };
}

function hashToken(token: string | undefined): string | undefined {
  return token ? createHash('sha256').update(token).digest('hex').slice(0, 16) : undefined;
}

function resolveWorkspaceSelection(
  userId: string | undefined,
  options?: GetAccountStatusOptions,
): { workspaceId?: string; unresolved?: boolean } {
  const explicit = nonEmptyString(options?.workspaceId);
  if (explicit) return { workspaceId: explicit };
  if (!userId && Object.values(options?.workspaceByUser ?? {}).some(nonEmptyString)) {
    return { unresolved: true };
  }
  const persisted = userId ? nonEmptyString(options?.workspaceByUser?.[userId]) : undefined;
  return { workspaceId: persisted ?? readEnvWorkspaceId() };
}

function buildSelectionKey(options?: GetAccountStatusOptions): string {
  const safeMap: Record<string, string> = {};
  if (options?.workspaceByUser && typeof options.workspaceByUser === 'object' && !Array.isArray(options.workspaceByUser)) {
    for (const [k, v] of Object.entries(options.workspaceByUser)) {
      const cleanKey = nonEmptyString(k);
      const cleanVal = nonEmptyString(v);
      if (cleanKey && cleanVal) safeMap[cleanKey] = cleanVal;
    }
  }
  return JSON.stringify([
    nonEmptyString(options?.workspaceId) ?? '',
    Object.keys(safeMap).length > 0 ? safeMap : null,
    readEnvWorkspaceId() ?? '',
  ]);
}

type AccountRequestOptions = { workspaceId?: string; signal?: AbortSignal; method?: 'GET' | 'POST'; body?: unknown; headers?: Record<string, string>; intent?: { target: string } };

function requestOpenDesign(input: { kind: 'catalog' } | ({ kind: 'account'; url: string; token: string } & AccountRequestOptions)) {
  const account = input.kind === 'account' ? input : undefined;
  const payload = account?.body !== undefined ? account.body : account?.intent;
  return amrFetch(account?.url ?? 'https://go.open-design.ai/models/', {
    method: account?.method ?? (payload !== undefined ? 'POST' : 'GET'),
    body: payload !== undefined ? JSON.stringify(payload) : undefined,
    headers: account ? {
      ...account.headers,
      ...(account.token ? { Authorization: `Bearer ${account.token}` } : {}),
      Accept: 'application/json', ...buildOpenDesignWorkspaceHeaders(account.workspaceId),
      ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}),
    } : undefined,
    signal: account?.signal ?? AbortSignal.timeout(account ? ACCOUNT_REMOTE_TIMEOUT_MS : 6000),
    redirect: account ? 'error' : 'follow',
  });
}

export async function fetchPublicGoCatalog() {
  const response = await requestOpenDesign({ kind: 'catalog' });
  if (!response.ok) throw new Error('Go catalog unavailable');
  return response.text();
}

export async function fetchOpenDesignJson(url: string, token: string, options: AccountRequestOptions = {}): Promise<{
  ok: boolean; status: number; data?: unknown; errorData?: unknown; networkError?: boolean;
}> {
  try {
    const res = await requestOpenDesign({ kind: 'account', url, token, ...options });
    const parsed = await res.json().catch(() => undefined);
    if (!res.ok) return { ok: false, status: res.status, ...(parsed !== undefined ? { errorData: parsed } : {}) };
    return { ok: true, status: res.status, data: parsed };
  } catch {
    return { ok: false, status: 0, networkError: true };
  }
}

async function fetchWorkspaceAndBillingState(params: {
  apiUrl: string;
  token: string;
  preferredWorkspaceId?: string;
}): Promise<{
  workspaces?: OpenDesignWorkspaceSummary[];
  activeWorkspace?: OpenDesignWorkspaceSummary;
  workspaceId?: string;
  billing?: OpenDesignBillingOverview;
  billingSyncWarning?: string;
  personalWithoutWorkspace?: boolean;
}> {
  const { apiUrl, token, preferredWorkspaceId } = params;

  const { response: wsRes, workspaces, personalWithoutWorkspace } = await readWorkspaces(apiUrl, token);

  let activeWorkspace: OpenDesignWorkspaceSummary | undefined;
  if (workspaces.length > 0) {
    if (preferredWorkspaceId) {
      activeWorkspace = workspaces.find((w) => w.workspaceId === preferredWorkspaceId);
    }
    if (!activeWorkspace) {
      activeWorkspace =
        workspaces.find((w) => w.isDefault) ??
        workspaces.find((w) => w.workspaceType === 'personal') ??
        workspaces[0];
    }
  }

  const effectiveWorkspaceId = activeWorkspace?.workspaceId ?? preferredWorkspaceId;
  const isSyncErrorStatus = (status: number) =>
    status === 401 || status === 403 || status === 429 || status >= 500;

  let billing: OpenDesignBillingOverview | undefined;
  let billingSyncWarning: string | undefined;

  if (effectiveWorkspaceId) {
    const allowSummary = canUsePersonalSummary({ workspaceId: effectiveWorkspaceId, activeWorkspace, workspaces });
    const snapshotPath = `/api/v1/workspaces/${encodeURIComponent(effectiveWorkspaceId)}/billing/snapshot`;
    const [snapshotRes, summaryRes] = await Promise.all([
      fetchOpenDesignJson(`${apiUrl}${snapshotPath}`, token),
      allowSummary ? fetchOpenDesignJson(`${apiUrl}${OPENDESIGN_BILLING_SUMMARY_PATH}`, token) : null,
    ]);

    const snapshot = snapshotRes.ok && matchesBillingWorkspace(snapshotRes.data, effectiveWorkspaceId)
      ? parseOpenDesignBillingSnapshot(snapshotRes.data) : null;
    const summary = summaryRes?.ok && matchesBillingWorkspace(summaryRes.data, effectiveWorkspaceId)
      ? parseOpenDesignBillingSummary(summaryRes.data) : null;

    if (snapshot) {
      billing = {
        ...snapshot,
        ...(summary?.planTier && !snapshot.planTier ? { planTier: summary.planTier } : {}),
        ...(summary?.subscriptionCreditsUsd !== undefined && snapshot.subscriptionCreditsUsd === undefined
          ? { subscriptionCreditsUsd: summary.subscriptionCreditsUsd }
          : {}),
        ...(summary?.rechargeCreditsUsd !== undefined && snapshot.rechargeCreditsUsd === undefined
          ? { rechargeCreditsUsd: summary.rechargeCreditsUsd }
          : {}),
        ...(summary?.totalConsumedUsd !== undefined ? { totalConsumedUsd: summary.totalConsumedUsd } : {}),
        ...(summary?.todayConsumedUsd !== undefined ? { todayConsumedUsd: summary.todayConsumedUsd } : {}),
        ...(summary?.billingInterval && !snapshot.billingInterval
          ? { billingInterval: summary.billingInterval }
          : {}),
      };
    } else if (summary) {
      billing = summary;
    } else {
      billingSyncWarning = activeWorkspace?.workspaceType === 'team'
        ? 'Failed to sync team workspace balance from OpenDesign.'
        : 'Failed to sync selected workspace balance from OpenDesign.';
    }
  } else if (!wsRes.ok) {
    // Never query the personal billing summary when `/api/v1/workspaces` failed to confirm the
    // workspace scope. Legacy/mock servers that return 404 for `/api/v1/workspaces` keep billing
    // unavailable without a warning so the CLI balance fallback still works.
    if (wsRes.status !== 404) {
      billingSyncWarning = 'Failed to sync OpenDesign workspaces and cloud balance.';
    }
  } else {
    const summaryRes = await fetchOpenDesignJson(`${apiUrl}${OPENDESIGN_BILLING_SUMMARY_PATH}`, token);
    const summary = summaryRes.ok ? parseOpenDesignBillingSummary(summaryRes.data) : null;
    if (summary) {
      billing = summary;
    } else if (
      summaryRes.networkError ||
      isSyncErrorStatus(summaryRes.status)
    ) {
      billingSyncWarning = 'Failed to sync OpenDesign cloud balance.';
    }
  }

  return {
    ...(!preferredWorkspaceId && personalWithoutWorkspace ? { personalWithoutWorkspace: true } : {}),
    ...(workspaces.length > 0 ? { workspaces } : {}),
    ...(activeWorkspace ? { activeWorkspace } : {}),
    ...(effectiveWorkspaceId ? { workspaceId: effectiveWorkspaceId } : {}),
    ...(billing ? { billing } : {}),
    ...(billingSyncWarning ? { billingSyncWarning } : {}),
  };
}

export function getCachedAccountUserId(): string | null {
  if (!cachedStatus?.status.signedIn) return null;
  return cachedStatus.status.userId ?? null;
}

function resolveHomeDir(): string {
  const envHome = process.platform === 'win32' ? process.env.USERPROFILE : process.env.HOME;
  return envHome?.trim() || os.homedir();
}

export function sharedOpenDesignCredentialsDir(): string {
  const home = resolveHomeDir();
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'OpenDesign', 'account', 'credentials');
  }
  if (process.platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'OpenDesign', 'account', 'credentials');
  }
  const xdg = process.env.XDG_DATA_HOME && path.isAbsolute(process.env.XDG_DATA_HOME)
    ? process.env.XDG_DATA_HOME
    : path.join(home, '.local', 'share');
  return path.join(xdg, 'OpenDesign', 'account', 'credentials');
}

export async function resolveVelaBinary(): Promise<string | null> {
  const windows = process.platform === 'win32';
  const native = windows ? 'vela.exe' : 'vela';
  const shim = windows ? 'vela.cmd' : 'vela';
  const local = import.meta.url.endsWith('.mjs')
    ? path.join(REPO_ROOT, 'connector', native)
    : path.resolve(process.cwd(), 'node_modules', '.bin', shim);
  return (await findExecutable([
    process.env.OPENTV_VELA_BIN,
    process.env.VELA_BIN,
    local,
    ...pathCandidates(windows ? [native, shim] : [native]),
  ])) ?? null;
}

function isolatedVelaHome() {
  if (desktopEnvironment?.candidate) return desktopEnvironment.candidate.velaHome;
  const { profileName } = resolveAmrProfile();
  if (profileName !== 'prod') return process.env.AMR_HOME || path.join(resolveHomeDir(), '.opentv', profileName, 'vela');
  if (!desktopEnvironment && process.env.OPENTV_DESKTOP_APP === '1') return process.env.AMR_HOME;
}

export function buildVelaEnv(amrHome = isolatedVelaHome()): NodeJS.ProcessEnv {
  // Keep loopback fixtures on the same upstream as the source provider.
  const { profileName, apiUrl, linkUrl } = resolveAmrProfile();
  const pin = desktopEnvironment || profileName !== 'prod';
  return {
    ...process.env,
    ...(amrHome ? { AMR_HOME: amrHome } : {}),
    OPEN_DESIGN_AMR_PROFILE: profileName,
    VELA_PROFILE: profileName,
    VELA_API_URL: pin ? apiUrl : undefined,
    VELA_LINK_URL: pin ? linkUrl : undefined,
    VELA_RUNTIME_KEY: undefined,
    VELA_CONTROL_KEY: undefined,
  };
}

function readVelaConfigAt(dir: string, strict = false) {
  return readVelaProfile(dir, resolveAmrProfile(), strict);
}

export const desktopAccount = desktopSecrets ? new DesktopAccount<VelaProfile>(
  desktopAccountDir(),
  desktopSecrets,
) : undefined;

async function resolveActiveCredentials(strict = false): Promise<{ amrHome?: string; profile: VelaProfile | null }> {
  if (!desktopAccount) return resolveLegacyCredentials(strict);
  const profile = await desktopAccount.read(async privateFile => {
    if (privateFile || desktopEnvironment?.testChannel) {
      const dir = desktopEnvironment?.candidate?.velaHome;
      return dir ? readVelaConfigAt(dir, strict) : null;
    }
    const { profile } = await resolveLegacyCredentials(strict);
    return profile?.controlKey && !profile.pendingLogin ? profile : null;
  });
  return { profile: assertVelaProfileEndpoints(profile, resolveAmrProfile()) };
}

async function resolveLegacyCredentials(strict: boolean): Promise<{
  amrHome?: string;
  profile: VelaProfile | null;
}> {
  const isolated = isolatedVelaHome();
  if (isolated) return { amrHome: isolated, profile: await readVelaConfigAt(isolated, strict) };
  const defaultAmrDir = process.env.AMR_HOME || path.join(resolveHomeDir(), '.amr');
  const defaultProfile = await readVelaConfigAt(defaultAmrDir, strict);
  if (nonEmptyString(defaultProfile?.controlKey) && !defaultProfile?.pendingLogin) {
    return { amrHome: process.env.AMR_HOME ? defaultAmrDir : undefined, profile: defaultProfile };
  }

  const sharedDir = sharedOpenDesignCredentialsDir();
  const sharedProfile = await readVelaConfigAt(sharedDir, strict);
  if (nonEmptyString(sharedProfile?.controlKey) && !sharedProfile?.pendingLogin) {
    return { amrHome: sharedDir, profile: sharedProfile };
  }

  return { amrHome: process.env.AMR_HOME ? defaultAmrDir : undefined, profile: defaultProfile ?? sharedProfile };
}

// A deep link can open before PAC permits whoami or workspace discovery.
// Only bind new writes here. Recovery still requires the full account status.
export async function localCanvasDraftScope(options: GetAccountStatusOptions) {
  const { profile } = await resolveActiveCredentials(true);
  if (pendingLogin || profile?.pendingLogin) return;
  if (!profile) return draftScope({ signedIn: false });
  const userId = nonEmptyString(profile.user?.id);
  if (!userId || !nonEmptyString(profile.controlKey)) return;
  // An implicit default workspace can only be identified by the remote lookup.
  const { workspaceId } = resolveWorkspaceSelection(userId, options);
  if (workspaceId) return draftScope({ signedIn: true, userId, workspaceId });
}

function isRejectedProfile(tokenHash: string | undefined, runtimeKey: unknown) {
  return Boolean(reauth) || rejectedCatalog?.confirmed && rejectedCatalog.tokenHash === tokenHash &&
    rejectedCatalog.runtimeHash === hashToken(nonEmptyString(runtimeKey));
}

// Read the active profile again on enable so rotation invalidates old previews.
export async function getAgentLinkProfile(options?: GetAccountStatusOptions, generation = false) {
  const bound = await verifiedWorkflowProfile(generation);
  if (bound === null) return null;
  if (bound) {
    return {
      runtimeKey: nonEmptyString(bound.profile.runtimeKey),
      linkBaseUrl: nonEmptyString(bound.profile.linkBaseUrl) || nonEmptyString(bound.profile.linkUrl) || resolveAmrProfile().linkUrl,
      workspaceId: bound.workspaceId,
    };
  }
  const { profile } = await resolveActiveCredentials();
  const controlKey = nonEmptyString(profile?.controlKey);
  if (!controlKey || profile?.pendingLogin) return null;
  const tokenHash = hashToken(controlKey);
  if (isRejectedProfile(tokenHash, profile?.runtimeKey)) return null;
  const userId = nonEmptyString(profile?.user?.id);
  const selectionKey = buildSelectionKey(options);
  const sameTokenCachedStatus =
    cachedStatus?.status.signedIn && cachedStatus.tokenHash === tokenHash
      ? cachedStatus
      : undefined;
  const cacheFresh =
    Boolean(sameTokenCachedStatus) &&
    sameTokenCachedStatus!.selectionKey === selectionKey &&
    Date.now() - sameTokenCachedStatus!.fetchedAt < ACCOUNT_CACHE_TTL_MS &&
    !pendingLogin;
  let validatedStatus = cacheFresh ? sameTokenCachedStatus?.status : undefined;
  if (!validatedStatus) {
    const { workspaceId: preferredWorkspaceId, unresolved } = resolveWorkspaceSelection(userId, options);
    const previouslyValidatedWorkspaceId =
      sameTokenCachedStatus?.status.activeWorkspace?.workspaceId;
    // Reconcile/validate a preferred or previously cached workspace on cold/expired cache.
    // When neither exists, avoid an unnecessary outbound call to the AMR API.
    if (unresolved || preferredWorkspaceId || previouslyValidatedWorkspaceId) {
      validatedStatus = await getAccountStatus(true, options);
      if (!validatedStatus.signedIn || !cachedStatus || cachedStatus.tokenHash !== tokenHash || cachedStatus.status !== validatedStatus) return null;
    }
  }
  if (validatedStatus?.workspaceConfirmationRequired || validatedStatus?.billingWorkspaceUnresolved ||
      (validatedStatus?.workspaceId && !validatedStatus.activeWorkspace)) return null;
  const workspaceId = validatedStatus?.activeWorkspace?.workspaceId;
  return {
    runtimeKey: nonEmptyString(profile?.runtimeKey),
    linkBaseUrl:
      nonEmptyString(profile?.linkBaseUrl) ||
      nonEmptyString(profile?.linkUrl) ||
      resolveAmrProfile().linkUrl,
    ...(workspaceId ? { workspaceId } : {}),
  };
}

// A conversation belongs to the person and workspace. A running operation
// additionally belongs to one login, even if the same person signs in again.
export async function getAgentSessionIdentity(options?: GetAccountStatusOptions) {
  const { profile } = await resolveActiveCredentials();
  const control = nonEmptyString(profile?.controlKey);
  if (!profile || !control || profile.pendingLogin) return;
  const link = await withWorkflowAccount(options ?? {}, undefined, () => getAgentLinkProfile(options));
  // A signed-in profile with an unverified workspace must not open offline history.
  if (!link) throw new MissingProviderCredentialsError('OpenDesign workspace is unavailable.');
  const current = (await resolveActiveCredentials()).profile;
  if (current?.controlKey !== control || current.pendingLogin || current.runtimeKey !== profile?.runtimeKey) {
    throw new MissingProviderCredentialsError('OpenDesign sign-in changed.');
  }
  const user = nonEmptyString(profile?.user?.id) || hashToken(control);
  return {
    owner: createHash('sha256').update(JSON.stringify([user, link.workspaceId])).digest('hex'),
    login: hashToken(JSON.stringify([user, control, link.runtimeKey, profile.linkBaseUrl, profile.linkUrl, link.workspaceId])),
  };
}

function parseWhoamiOutput(stdout: string): { email?: string; userId?: string } {
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  let email: string | undefined;
  let userId: string | undefined;
  for (const line of lines) {
    const idMatch = /^ID:\s*(.+)$/i.exec(line);
    if (idMatch) {
      userId = idMatch[1].trim();
      continue;
    }
    if (!email && line.includes('@')) {
      email = line;
    }
  }
  return { email, userId };
}

async function runVelaWhoami(
  bin: string,
  amrHome?: string,
  profile?: VelaProfile | null,
): Promise<{ ok: boolean; email?: string; userId?: string; failed?: boolean }> {
  if (desktopAccount) {
    if (!profile?.controlKey || profile.pendingLogin) return { ok: false };
    // Same endpoint as Vela whoami. Never materialize a plaintext file for refresh.
    const me = await fetchOpenDesignJson(resolveAmrProfile().apiUrl + '/api/v1/me', profile.controlKey);
    const user = me.ok ? (me.data as VelaProfile['user']) : undefined;
    const email = nonEmptyString(user?.email);
    const userId = nonEmptyString(user?.id);
    return { ok: me.ok && Boolean(email || userId), email, userId, failed: me.status === 401 || me.status === 403 };
  }
  try {
    const env = buildVelaEnv(amrHome);
    const { stdout } = await execVela(bin, ['whoami'], {
      env,
      timeout: 5_000,
      windowsHide: true,
    });
    const parsed = parseWhoamiOutput(stdout);
    return { ok: Boolean(parsed.email || parsed.userId), ...parsed };
  } catch (error) {
    // Spawn errors, signals and timeouts are not identity rejections.
    const exit = error as { code?: unknown; killed?: boolean };
    return { ok: false, failed: typeof exit.code === 'number' && exit.code > 0 && !exit.killed };
  }
}

// Fetch only on demand so a slow or older CLI never delays sign-in or model discovery.
async function readAvailableBalance(account: AccountStatus): Promise<number | null> {
  try {
    const bin = await resolveVelaBinary();
    if (!bin) return null;
    const { amrHome, profile } = await resolveActiveCredentials();
    if (nonEmptyString(profile?.controlKey) !== cachedStatus?.token) return null;
    if (profile?.user?.id && account.userId && profile.user.id !== account.userId) return null;
    const matchesCli = async () => {
      if (profile?.controlKey) return true;
      const identity = await runVelaWhoami(bin, amrHome, profile);
      return identity.ok && identity.userId === account.userId && identity.email === account.email;
    };
    if (!(await matchesCli())) return null;
    let summary;
    if (desktopAccount) {
      if (!profile?.controlKey) return null;
      const result = await fetchOpenDesignJson(resolveAmrProfile().apiUrl + OPENDESIGN_BILLING_SUMMARY_PATH, profile.controlKey);
      if (!result.ok) return null;
      summary = result.data as Record<string, unknown>;
    } else {
      const { stdout } = await execVela(bin, ['billing', 'summary', '--format', 'json'], {
        env: buildVelaEnv(amrHome),
        timeout: 5_000,
        windowsHide: true,
      });
      summary = JSON.parse(stdout);
    }
    const current = await resolveActiveCredentials();
    if (profile?.controlKey !== current.profile?.controlKey || amrHome !== current.amrHome) return null;
    if (!(await matchesCli())) return null;
    if (account.workspaceId && !matchesBillingWorkspace(summary, account.workspaceId)) return null;
    const value: unknown = summary?.totalAvailableCreditsUsd;
    if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value))) return null;
    const amount = Number(value);
    return Number.isFinite(amount) && amount >= 0 ? amount : null;
  } catch {
    return null;
  }
}

export async function getAccountBalanceUsd(
  options?: GetAccountStatusOptions,
  expectedScope?: string,
): Promise<number | null> {
  const account = await getAccountStatus(false, options);
  if (!account.signedIn) return null;
  if (expectedScope !== undefined && account.accountScope !== expectedScope) return null;
  if (
    account.billing &&
    typeof account.billing.balanceUsd === 'number' &&
    Number.isFinite(account.billing.balanceUsd) &&
    account.billing.balanceUsd >= 0
  ) {
    return account.billing.balanceUsd;
  }
  if (!account.connectorInstalled || !canUsePersonalSummary(account)) return null;
  if (pendingBalance?.account !== account) {
    pendingBalance = { account, result: readAvailableBalance(account) };
  }
  const request = pendingBalance;
  const amount = await request.result;
  if (pendingBalance === request) pendingBalance = null;
  const current = cachedStatus?.status;
  return account.accountScope && current?.accountScope === account.accountScope && canUsePersonalSummary(current)
    ? amount : null;
}

async function readVelaVersion(bin: string): Promise<string | undefined> {
  try {
    const { stdout } = await execVela(bin, ['--version'], {
      timeout: 3_000,
      windowsHide: true,
    });
    return stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

// Preserve the workspace selected by ProviderService. An unscoped status refresh
// here could switch to the default workspace before checking the caller's scope.
export async function getRechargeCredentials(expectedScope: string): Promise<{ apiUrl: string; token: string; userId?: string }> {
  const { profile } = await resolveActiveCredentials();
  const token = nonEmptyString(profile?.controlKey);
  const current = cachedStatus;
  if (!token || profile?.pendingLogin || pendingLogin || !current?.status.signedIn || !current.token) {
    throw Object.assign(new Error('Sign in to OpenDesign to recharge.'), { status: 401 });
  }
  const apiUrl = (nonEmptyString(profile?.apiUrl) || resolveAmrProfile().apiUrl).replace(/\/$/, '');
  const profileUserId = nonEmptyString(profile?.user?.id);
  if (!nonEmptyString(expectedScope) || expectedScope !== current.status.accountScope ||
      token !== current.token || apiUrl !== current.apiUrl || (profileUserId && profileUserId !== current.status.userId)) {
    throw Object.assign(new Error('OpenDesign account changed. Refresh and try again.'), { status: 409 });
  }
  return { apiUrl, token, ...(nonEmptyString(current.status.userId) ?? profileUserId ? { userId: nonEmptyString(current.status.userId) ?? profileUserId } : {}) };
}

export async function getOpenDesignBearer(options?: GetAccountStatusOptions, expectedScope?: string, generation = false): Promise<{
  token: string;
  apiUrl: string;
  email?: string;
  userId?: string;
  workspaceId?: string;
} | null> {
  const bound = await verifiedWorkflowProfile(generation);
  if (bound === null) return null;
  if (bound) {
    const { token, apiUrl, workspaceId } = bound;
    if (expectedScope && bound.accountScope !== expectedScope) return null;
    return { token, apiUrl, workspaceId, userId: bound.userId, email: bound.email };
  }
  const status = await getAccountStatus(false, options);
  if (!status.signedIn || !cachedStatus?.token || cachedStatus.status !== status) return null;
  if (expectedScope && status.accountScope !== expectedScope) return null;
  if (status.billingWorkspaceUnresolved && generation) throw new WorkspaceUnavailableError();
  if (status.billingWorkspaceUnresolved || status.workspaceConfirmationRequired) return null;
  return {
    token: cachedStatus.token,
    apiUrl: cachedStatus.apiUrl,
    email: status.email,
    userId: status.userId,
    ...(status.workspaceId ? { workspaceId: status.workspaceId } : {}),
  };
}

class SupersededRefresh extends MissingProviderCredentialsError {}

export async function getAccountStatus(
  forceRefresh = false,
  options?: GetAccountStatusOptions,
): Promise<AccountStatus> {
  const bound = workflowAccount.getStore();
  if (bound && !forceRefresh) return (await bound()).status;
  // Only reads started after a successful exit and credential handoff can finish that login.
  const onVerified = pendingLogin?.onVerified;
  const request = ++statusRequest;
  const selectionKey = buildSelectionKey(options);
  if (
    !forceRefresh &&
    cachedStatus && !cachedStatus.status.loginPending &&
    (!cachedStatus.status.signedIn || cachedStatus.token) &&
    cachedStatus.selectionKey === selectionKey &&
    Date.now() - cachedStatus.fetchedAt < ACCOUNT_CACHE_TTL_MS &&
    !pendingLogin
  ) {
    const cached = cachedStatus;
    const { profile } = await resolveActiveCredentials();
    if (cached === cachedStatus && cached.token === nonEmptyString(profile?.controlKey) && !profile?.pendingLogin) {
      return cached.status;
    }
  }

  const bin = await resolveVelaBinary();
  const checkedAt = new Date().toISOString();

  let signedIn = false;
  let email: string | undefined;
  let userId: string | undefined;
  let displayName: string | undefined;
  let connectorInstalled = false;
  let identityFailed = false;
  let identityVerified = false;
  let runtimeHash: string | undefined;
  let connectorVersion: string | undefined;
  let token: string | undefined;
  let apiUrl = resolveAmrProfile().apiUrl;

  if (!bin) {
    const { profile } = await resolveActiveCredentials();
    const controlKey = nonEmptyString(profile?.controlKey);
    signedIn = Boolean(controlKey && !profile?.pendingLogin);
    email = nonEmptyString(profile?.user?.email);
    userId = nonEmptyString(profile?.user?.id);
    displayName = nonEmptyString(profile?.user?.name);
    token = signedIn ? controlKey : undefined;
    runtimeHash = hashToken(nonEmptyString(profile?.runtimeKey));
    apiUrl = (nonEmptyString(profile?.apiUrl) || resolveAmrProfile().apiUrl).replace(/\/$/, '');
    ({ email, userId, identityVerified, identityFailed } = await resolveLegacyVelaIdentity({ signedIn, token, apiUrl, endpoints: resolveAmrProfile(), email, userId, fetchMe: fetchOpenDesignJson }));
  } else {
    connectorInstalled = true;
    const [{ amrHome, profile }, version] = await Promise.all([
      resolveActiveCredentials(),
      readVelaVersion(bin),
    ]);
    connectorVersion = version;
    const controlKey = nonEmptyString(profile?.controlKey);
    const whoami = await runVelaWhoami(bin, amrHome, profile);
    identityFailed = Boolean(whoami.failed);
    identityVerified = whoami.ok;
    if (reauth && whoami.failed && reauth.tokenHash === hashToken(controlKey)) reauth.controlRejected = true;
    runtimeHash = hashToken(nonEmptyString(profile?.runtimeKey));
    const profileEmail = nonEmptyString(profile?.user?.email);
    if ((whoami.userId && profile?.user?.id && whoami.userId !== profile.user.id) ||
        (whoami.email && profileEmail && whoami.email.toLowerCase() !== profileEmail.toLowerCase())) {
      throw new MissingProviderCredentialsError('OpenDesign account changed during refresh.');
    }
    signedIn = Boolean(whoami.ok || (controlKey && !profile?.pendingLogin));
    email = whoami.email || profileEmail;
    userId = whoami.userId || nonEmptyString(profile?.user?.id);
    displayName = nonEmptyString(profile?.user?.name);
    token = signedIn ? controlKey : undefined;
    apiUrl = (nonEmptyString(profile?.apiUrl) || resolveAmrProfile().apiUrl).replace(/\/$/, '');
  }

  const nextTokenHash = hashToken(token);
  const rejection = rejectedCatalog;
  const sameCredentials = rejection && rejection.tokenHash === nextTokenHash && rejection.runtimeHash === runtimeHash;
  const catalogRejected = sameCredentials && !identityVerified && (identityFailed || rejection.confirmed);
  const reauthPending = reauth;
  const reauthRequired = catalogRejected || Boolean(reauthPending && !reauthSatisfied(reauthPending, nextTokenHash, runtimeHash, identityVerified));
  if (reauthRequired) signedIn = false;

  const { workspaceId: preferredWorkspaceId, unresolved: unresolvedSelection } = signedIn
    ? resolveWorkspaceSelection(userId, options) : {};
  const remoteState =
    signedIn && token && !unresolvedSelection
      ? await fetchWorkspaceAndBillingState({
          apiUrl,
          token,
          preferredWorkspaceId,
        })
      : preferredWorkspaceId || unresolvedSelection
        ? { workspaceId: preferredWorkspaceId, billingSyncWarning: 'Failed to sync selected workspace balance from OpenDesign.' }
        : {};

  const activeWorkspace = remoteState.activeWorkspace;
  const resolvedWorkspaceId = remoteState.workspaceId;
  const resolvedPlan = remoteState.billing?.planTier;

  const status: AccountStatus = {
    mode: signedIn ? 'hybrid' : 'byok',
    signedIn,
    ...(email ? { email } : {}),
    ...(userId ? { userId } : {}),
    ...(displayName ? { displayName } : {}),
    ...(resolvedPlan ? { plan: resolvedPlan } : {}),
    ...(resolvedWorkspaceId ? { workspaceId: resolvedWorkspaceId } : {}),
    ...(activeWorkspace?.workspaceName ? { workspaceName: activeWorkspace.workspaceName } : {}),
    ...(activeWorkspace?.workspaceType ? { workspaceType: activeWorkspace.workspaceType } : {}),
    ...(activeWorkspace?.role ? { workspaceRole: activeWorkspace.role } : {}),
    ...(activeWorkspace ? { activeWorkspace } : {}),
    ...(remoteState.workspaces?.length ? { workspaces: remoteState.workspaces } : {}),
    ...(remoteState.personalWithoutWorkspace ? { personalWithoutWorkspace: true } : {}),
    ...(unresolvedSelection ? { billingWorkspaceUnresolved: true } : {}),
    ...(preferredWorkspaceId && activeWorkspace && preferredWorkspaceId !== activeWorkspace.workspaceId
      ? { workspaceConfirmationRequired: true } : {}),
    ...(remoteState.billing ? { billing: remoteState.billing } : {}),
    ...(remoteState.billingSyncWarning ? { billingSyncWarning: remoteState.billingSyncWarning } : {}),
    connectorInstalled,
    ...(reauthRequired ? { reauthRequired: true } : {}),
    ...(!signedIn && pendingLogin ? loginFields(pendingLogin) : {}),
    ...(!signedIn && !pendingLogin && lastLoginError ? { loginError: lastLoginError } : {}),
    ...(connectorVersion ? { connectorVersion } : {}),
    checkedAt,
  };

  const current = await resolveActiveCredentials();
  const prevStatus = cachedStatus;
  if (token !== (current.profile?.pendingLogin ? undefined : nonEmptyString(current.profile?.controlKey))) {
    throw new SupersededRefresh('OpenDesign account changed during refresh.');
  }
  if (request < appliedStatusRequest) {
    if (prevStatus && prevStatus.selectionKey === selectionKey && prevStatus.tokenHash === nextTokenHash) {
      return prevStatus.status;
    }
    throw new SupersededRefresh('OpenDesign account changed during refresh.');
  }
  appliedStatusRequest = request;
  if (reauthPending && reauthPending === reauth && !reauthRequired) reauth = undefined;
  if (rejection && rejection === rejectedCatalog) {
    if (catalogRejected) rejection.confirmed = true;
    else if (identityVerified || (!sameCredentials && !pendingLogin)) rejectedCatalog = undefined;
  }
  const sameHydratedUser = Boolean(prevStatus && !prevStatus.status.userId && status.userId &&
    (!prevStatus.status.email || !status.email || prevStatus.status.email.toLowerCase() === status.email.toLowerCase()));
  const identityOrScopeChanged = Boolean(prevStatus) && (
    (prevStatus?.status.userId !== status.userId && !sameHydratedUser) ||
    (prevStatus?.status.email !== status.email && !(sameHydratedUser && !prevStatus?.status.email)) ||
    prevStatus?.status.signedIn !== status.signedIn || prevStatus?.tokenHash !== nextTokenHash ||
    prevStatus?.status.billingWorkspaceUnresolved !== status.billingWorkspaceUnresolved ||
    prevStatus?.status.personalWithoutWorkspace !== status.personalWithoutWorkspace ||
    prevStatus?.status.workspaceConfirmationRequired !== status.workspaceConfirmationRequired ||
    prevStatus?.status.workspaceId !== status.workspaceId);
  if (signedIn) {
    status.accountScope = identityOrScopeChanged ? randomUUID() : prevStatus?.status.accountScope ?? randomUUID();
  }
  if (identityOrScopeChanged) {
    cacheEpoch += 1;
    cachedModels = null;
    loadCatalog = createLinkCatalog();
  }

  cachedStatus = {
    fetchedAt: Date.now(),
    status,
    token,
    tokenHash: nextTokenHash,
    apiUrl,
    selectionKey,
  };
  if (signedIn) onVerified?.(nextTokenHash);
  return status;
}

// Vela output is meant for a terminal. Never forward arbitrary output or credential-bearing links.
export function authorizationUrl(value?: string): string | undefined {
  const profile = resolveAmrProfile();
  return safeAuthorizationUrl(value, profile.profileName === 'prod' ? undefined : new URL(profile.loginUrl).origin);
}

let loginGeneration = 0;

export function cancelPendingLogin(loginId?: string): Promise<void> {
  // A stale tab cannot cancel a newer attempt.
  if (loginId && pendingLogin?.id !== loginId) return Promise.resolve();
  startingLogin = undefined;
  // A request still checking whoami must not spawn a new child after shutdown.
  loginGeneration++;
  const login = pendingLogin;
  login?.stop('cancelled');
  return login?.cleanup ?? Promise.resolve();
}

export function isLoginPending(): boolean {
  return pendingLogin !== null;
}

// Share the initial URL wait as well as the child across Studio and MCP requests.
let startingLogin: Promise<AccountStatus> | undefined;

export async function startLogin(options?: StartLoginOptions): Promise<AccountStatus> {
  if (startingLogin) return startingLogin;
  const request = startingLogin = beginLogin(options);
  try {
    return await startingLogin;
  } finally {
    if (startingLogin === request) startingLogin = undefined;
  }
}

async function beginLogin(options?: StartLoginOptions): Promise<AccountStatus> {
  const hookId = parseOpenTvHookId(options?.attribution?.hookId) ?? 'settings_account_signin';
  const entryId = parseTrackingUuid(options?.attribution?.entryId) ?? randomUUID();
  const rawEntryAt = options?.attribution?.entryOccurredAt;
  const entryOccurredAt =
    typeof rawEntryAt === 'string' && Number.isFinite(Date.parse(rawEntryAt))
      ? new Date(rawEntryAt).toISOString()
      : new Date().toISOString();
  const startedAt = Date.now();
  let reported = false;
  const progress = new VelaLoginProgress();
  let exitCode: number | undefined;
  const finishOnce = (outcome: AccountLoginFinishRecord['outcome'], error?: LoginError) => {
    if (reported) return;
    reported = true;
    try {
      options?.onFinish?.({
        outcome,
        hookId,
        entryId,
        entryOccurredAt,
        durationMs: Math.max(0, Date.now() - startedAt),
        authStage: progress.stage,
        exitCode,
        ...(error !== undefined ? { error } : {}),
      });
    } catch {
      // Never affect login flow on telemetry callback error.
    }
  };

  const generation = loginGeneration;
  if (hookId === 'session_expired_401' && !reauth) {
    const { profile } = await resolveActiveCredentials().catch(e => recoverEndpointMismatch(e, () => ({ profile: null })));
    const tokenHash = hashToken(nonEmptyString(profile?.controlKey));
    if (tokenHash && !profile?.pendingLogin && !reauth && !pendingLogin) {
      reauth = { tokenHash, runtimeHash: hashToken(nonEmptyString(profile?.runtimeKey)), controlRejected: false };
    }
  }
  const { loginError: _previous, ...current } = await getAccountStatus(true, options?.accountScope).catch(e => recoverEndpointMismatch(e, async (): Promise<AccountStatus> => ({ mode: 'byok', signedIn: false, connectorInstalled: Boolean(await resolveVelaBinary()), checkedAt: new Date().toISOString() })));
  if (current.signedIn) return current;
  if (generation !== loginGeneration) {
    finishOnce('cancelled', 'cancelled');
    return current;
  }
  if (pendingLogin?.exited) {
    // Never reuse a dead child's URL. Its desktop handoff may still be saving credentials.
    await pendingLogin.settled;
    return generation === loginGeneration ? beginLogin(options) : current;
  }
  if (pendingLogin) return { ...current, ...loginFields(pendingLogin) };
  lastLoginError = undefined;
  const bin = await resolveVelaBinary();
  const command = bin && await velaInvocation(bin, ['login'], buildVelaEnv()).catch(() => null);
  if (generation !== loginGeneration) {
    finishOnce('cancelled', 'cancelled');
    return current;
  }
  if (!command) {
    lastLoginError = 'vela_binary_missing';
    finishOnce('failure', lastLoginError);
    return { ...current, loginError: lastLoginError, error: lastLoginError };
  }

  const handoff = await desktopAccount?.handoff();
  if (generation !== loginGeneration) {
    if (handoff) await desktopAccount!.cleanup(handoff);
    finishOnce('cancelled', 'cancelled');
    return current;
  }
  // The stage protocol accepts only v4 UUIDs. Attribution also permits legacy IDs.
  const attemptId = entryId[14] === '4' && /[89ab]/.test(entryId[19]) ? entryId : randomUUID();
  const env: NodeJS.ProcessEnv = {
    ...command.env,
    OPEN_DESIGN_AMR_AUTH_STAGE_FORMAT: 'jsonl-v1',
    OPEN_DESIGN_AMR_AUTH_ATTEMPT_ID: attemptId,
    ...(handoff ? { AMR_HOME: handoff } : {}),
    OPENTV_TRACKING_HOOK_ID: hookId,
    OPENTV_TRACKING_ENTRY_ID: entryId,
    OPENTV_TRACKING_ENTRY_AT: entryOccurredAt,
  };
  const child = spawn(command.bin, command.args, {
    env,
    detached: process.platform !== 'win32',
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  const initialUrl = Promise.withResolvers<void>();
  const cleanup = Promise.withResolvers<void>();
  const settled = Promise.withResolvers<void>();
  const state: PendingLoginState = {
    get exited() { return child.exitCode !== null || child.signalCode !== null; },
    settled: settled.promise,
    id: randomUUID(),
    progress,
    cleanup: cleanup.promise,
    stop(reason) {
      if (pendingLogin !== state) return;
      state.error = lastLoginError = reason;
      release();
      terminateLoginTree(child);
      const outcome = reason === 'cancelled' || reason === 'timeout' ? reason : 'failure';
      finishOnce(outcome, reason === 'timeout' && progress.browserFailed ? 'browser_open_error' : reason);
    },
  };
  pendingLogin = state;
  const expiry = setTimeout(() => state.stop('timeout'), LOGIN_TIMEOUT_MS);
  expiry.unref();

  function release() {
    clearTimeout(expiry);
    if (pendingLogin === state) pendingLogin = null;
    initialUrl.resolve();
    settled.resolve();
    if (!state.error) return; // Keep the verified account cached for SSE readers.
    // A connector exit alone cannot revive the same rejected credentials.
    const previous = rejectedCatalog;
    clearOpenDesignCaches();
    if (previous?.confirmed) rejectedCatalog = previous;
  }

  const readOutput = (stream: NodeJS.ReadableStream) =>
    readLoginOutput(stream, state, attemptId, authorizationUrl, initialUrl.resolve);
  if (child.stdout) readOutput(child.stdout);
  if (child.stderr) readOutput(child.stderr);
  child.stdin?.end();

  child.once('close', async (code, signal) => {
    exitCode = code ?? undefined;
    if (!handoff) cleanup.resolve();
    if (handoff && desktopAccount) {
      try {
        try {
          if (code === 0 && pendingLogin === state) {
            const profile = await readVelaConfigAt(handoff);
            if (!profile?.controlKey || profile.pendingLogin) throw new Error('Missing login credentials.');
            await desktopAccount.save(profile, () => pendingLogin === state && generation === loginGeneration);
          }
        } finally {
          await desktopAccount.cleanup(handoff);
        }
      } catch {
        if (pendingLogin === state) state.stop('credential_persist_error');
        return;
      } finally {
        cleanup.resolve();
      }
    }
    if (pendingLogin !== state) return;
    if (code !== 0) return state.stop(progress.exitError(code, signal));
    const retry = reauth;
    const { profile: kept } = await resolveActiveCredentials().catch(() => ({ profile: null }));
    const loginTokenHash = hashToken(nonEmptyString(kept?.controlKey));
    if (pendingLogin !== state) return;
    if (retry && kept) await verifyKeptRuntime(retry, kept, hashToken(nonEmptyString(kept.runtimeKey)), resolveAmrProfile().linkUrl);
    if (pendingLogin !== state) return;
    // A poll may commit a verified account before this refresh finishes fetching billing.
    state.onVerified = tokenHash => {
      if (pendingLogin !== state) return;
      release();
      if (tokenHash !== loginTokenHash) return finishOnce('cancelled', 'cancelled');
      emitEvent({ type: 'account:updated' });
      finishOnce('success');
    };
    try {
      const after = await getAccountStatus(true, options?.accountScope);
      if (after.signedIn) return; // The committing read already called onVerified.
    } catch (error) {
      if (pendingLogin !== state) return;
      if (error instanceof SupersededRefresh) {
        // Preserve the cache and in-flight reads belonging to the newer account or workspace.
        release();
        return finishOnce('cancelled', 'cancelled');
      }
    }
    state.stop(reauth ? 'invalid_state' : 'credential_persist_error');
  });

  child.once('error', (err: NodeJS.ErrnoException) => {
    state.stop(['ENOENT', 'EACCES', 'ENOEXEC'].includes(err.code ?? '') ? 'vela_binary_missing' : 'runtime');
  });

  // Wait briefly (up to 2.5s) to capture the browser authorization URL before returning non-blocking.
  const waitAbort = new AbortController();
  try {
    await Promise.race([
      initialUrl.promise,
      delay(2_500, undefined, { signal: waitAbort.signal }).catch(() => undefined),
    ]);
  } finally {
    waitAbort.abort();
  }

  if (pendingLogin === state && state.exited) await state.settled;
  if (options?.requireAuthUrl && !state.authUrl) state.stop('timeout');
  if (pendingLogin === state) return { ...current, ...loginFields(state) };
  if (state.error) return { ...current, error: state.error, loginError: state.error };
  return getAccountStatus(true, options?.accountScope);
}

export async function logoutOpenDesign(): Promise<AccountStatus> {
  await cancelPendingLogin();
  lastLoginError = reauth = undefined;
  const bin = await resolveVelaBinary();
  if (desktopAccount) {
    // A locked or corrupt record must not prevent a local sign-out.
    const { profile } = await resolveActiveCredentials().catch(() => ({ profile: null }));
    await desktopAccount.save(null);
    if (bin && profile?.controlKey) {
      // Preserve Vela's server-side revocation without signing the shared CLI out locally.
      const handoff = await desktopAccount.handoff().catch(() => null);
      if (!handoff) {
        clearOpenDesignCaches();
        return getAccountStatus(true);
      }
      try {
        const profiles = { [resolveAmrProfile().profileName]: profile };
        await writePrivateConfig(path.join(handoff, 'config.json'), JSON.stringify({ profiles }));
        await execVela(bin, ['logout'], {
          env: buildVelaEnv(handoff), timeout: 10_000, windowsHide: true,
        }).catch(() => {});
      } finally {
        await desktopAccount.cleanup(handoff);
      }
    }
  } else if (bin) {
    const { amrHome } = await resolveActiveCredentials();
    await execVela(bin, ['logout'], {
      env: buildVelaEnv(amrHome),
      timeout: 10_000,
      windowsHide: true,
    }).catch(() => {});
  }
  clearOpenDesignCaches();
  return getAccountStatus(true);
}

function parseProfileGroup(group: unknown): {
  profiles: ModelOutputProfile[];
  defaultProfile?: ModelOutputProfile;
} {
  if (!group || typeof group !== 'object') return { profiles: [] };
  const obj = group as Record<string, unknown>;
  const rawList = Array.isArray(obj.profiles) ? obj.profiles : [];
  const profiles: ModelOutputProfile[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const aspectRatio = typeof rec.aspect_ratio === 'string' ? rec.aspect_ratio.trim() : '';
    const resolution = typeof rec.resolution === 'string' ? rec.resolution.trim() : '';
    if (aspectRatio && resolution) {
      profiles.push({ aspectRatio, resolution });
    }
  }
  let defaultProfile: ModelOutputProfile | undefined;
  if (obj.default && typeof obj.default === 'object') {
    const def = obj.default as Record<string, unknown>;
    const aspectRatio = typeof def.aspect_ratio === 'string' ? def.aspect_ratio.trim() : '';
    const resolution = typeof def.resolution === 'string' ? def.resolution.trim() : '';
    if (aspectRatio && resolution) {
      defaultProfile = { aspectRatio, resolution };
    }
  }
  return { profiles, defaultProfile };
}

function promptLengthLimit(row: Record<string, unknown>): number | undefined {
  type TextFields = { prompt?: { maxLength?: number }; text?: { maxLength?: number } };
  const schema = row.input_schema as {
    properties?: TextFields & { parameters?: { properties?: TextFields } };
  } | undefined;
  const fields = schema?.properties;
  const params = fields?.parameters?.properties;
  const usesText = row.kind === 'audio_speech' || row.kind === 'audio' || row.kind === 'audio_sound_effects';
  const limits = row.limits as { max_prompt_length?: number } | undefined;
  const candidates = usesText
    ? [params?.text?.maxLength, fields?.text?.maxLength, limits?.max_prompt_length]
    : [fields?.prompt?.maxLength, params?.prompt?.maxLength, limits?.max_prompt_length];
  return candidates.find((value): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0);
}

function parseSpeechCapabilities(row: Record<string, unknown>, caps: Record<string, unknown>): ModelCapabilities {
  const schema = row.input_schema as {
    required?: unknown;
    properties?: { voice?: { enum?: unknown; default?: unknown } };
  } | undefined;
  const voice = schema?.properties?.voice;
  const group = caps.voices as { values?: unknown; default?: unknown } | undefined;
  const choices = Array.isArray(voice?.enum) ? voice.enum : Array.isArray(caps.voices) ? caps.voices : group?.values;
  const preferred = voice?.default ?? caps.default_voice ?? group?.default;
  const ids = (Array.isArray(choices) ? choices : []).map(item =>
    typeof item === 'string' ? item : item?.id,
  );
  const voices = [...new Set(ids.filter((id): id is string => typeof id === 'string' && !!id.trim()).map(id => id.trim()))];
  const declaredDefault = typeof preferred === 'string' ? preferred.trim() : '';
  const defaultVoice = declaredDefault && (!voices.length || voices.includes(declaredDefault)) ? declaredDefault : undefined;
  return {
    ...(voices.length ? { voices } : {}),
    ...(defaultVoice ? { defaultVoice } : {}),
    ...(Array.isArray(schema?.required) && schema.required.includes('voice') ? { voiceRequired: true } : {}),
  };
}

function parseOpenDesignCapabilities(
  caps: Record<string, unknown>,
  modality: ModelModality,
  row: Record<string, unknown>,
): { capabilities?: ModelCapabilities; defaultParams?: Record<string, string | number | boolean> } {
  const result: ModelCapabilities = {};
  const defaults: Record<string, string | number | boolean> = {};

  const maxTextLength = promptLengthLimit(row);
  if (maxTextLength !== undefined) result.maxTextLength = maxTextLength;

  if (row.kind === 'audio_speech' || row.kind === 'audio') {
    Object.assign(result, parseSpeechCapabilities(row, caps));
    if (result.defaultVoice) defaults.voice = result.defaultVoice;
  }

  if (modality === 'video') {
    if (typeof caps.max_input_images === 'number' && caps.max_input_images >= 0) {
      result.maxInputImages = caps.max_input_images;
    }
    const schema = row.input_schema as { properties?: { omni_reference_task_type?: { enum?: unknown } } } | undefined;
    const taskTypes = schema?.properties?.omni_reference_task_type?.enum;
    if (typeof caps.max_input_videos === 'number' && caps.max_input_videos > 0 &&
      Array.isArray(taskTypes) && taskTypes.includes('extend')) {
      result.supportsOmniReferenceExtend = true;
    }
  }

  if (caps.durations && typeof caps.durations === 'object') {
    const d = caps.durations as Record<string, unknown>;
    const values = Array.isArray(d.values)
      ? Array.from(
          new Set(
            d.values
              .map((v) => (typeof v === 'number' ? v : Number(v)))
              .filter((v) => Number.isFinite(v) && v > 0),
          ),
        ).sort((a, b) => a - b)
      : [];
    if (values.length > 0) {
      result.durations = values;
      const def = typeof d.default === 'number' && values.includes(d.default) ? d.default : values[0];
      result.defaultDuration = def;
      defaults.durationSec = def;
    }
  }

  if (caps.resolutions && typeof caps.resolutions === 'object') {
    const r = caps.resolutions as Record<string, unknown>;
    const values = Array.isArray(r.values)
      ? Array.from(new Set(r.values.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim())))
      : [];
    if (values.length > 0) {
      result.resolutions = values;
      const def = typeof r.default === 'string' && values.includes(r.default.trim()) ? r.default.trim() : values[0];
      result.defaultResolution = def;
      defaults.resolution = def;
    }
  }

  if (caps.ratios && typeof caps.ratios === 'object') {
    const r = caps.ratios as Record<string, unknown>;
    const values = Array.isArray(r.values)
      ? Array.from(new Set(r.values.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim())))
      : [];
    if (values.length > 0) {
      result.aspectRatios = values;
      const def = typeof r.default === 'string' && values.includes(r.default.trim()) ? r.default.trim() : values[0];
      result.defaultAspectRatio = def;
      defaults.aspectRatio = def === 'adaptive' ? 'auto' : def;
    }
  }

  if (modality === 'image') {
    if (caps.sizes && typeof caps.sizes === 'object') {
      const s = caps.sizes as Record<string, unknown>;
      const values = Array.isArray(s.values)
        ? Array.from(new Set(s.values.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim())))
        : [];
      if (values.length > 0 && !result.resolutions?.length) {
        result.resolutions = values;
        const def = typeof s.default === 'string' && values.includes(s.default.trim()) ? s.default.trim() : values[0];
        result.defaultResolution = def;
        defaults.resolution = def;
      }
    }

    if (caps.profiles && typeof caps.profiles === 'object') {
      const p = caps.profiles as Record<string, unknown>;
      const gen = parseProfileGroup(p.generations);
      const edit = parseProfileGroup(p.edits);
      if (gen.profiles.length > 0) {
        result.imageProfiles = gen.profiles;
        if (gen.defaultProfile) result.defaultImageProfile = gen.defaultProfile;
        if (!result.resolutions?.length) {
          result.resolutions = Array.from(new Set(gen.profiles.map((pr) => pr.resolution)));
        }
        if (!result.aspectRatios?.length) {
          result.aspectRatios = Array.from(new Set(gen.profiles.map((pr) => pr.aspectRatio)));
        }
        if (gen.defaultProfile) {
          result.defaultResolution = gen.defaultProfile.resolution;
          result.defaultAspectRatio = gen.defaultProfile.aspectRatio;
          defaults.resolution = gen.defaultProfile.resolution;
          defaults.aspectRatio = gen.defaultProfile.aspectRatio;
        }
      }
      if (edit.profiles.length > 0) {
        result.imageEditProfiles = edit.profiles;
        if (edit.defaultProfile) result.defaultImageEditProfile = edit.defaultProfile;
      }
    }
  }

  const hasCapabilities = Object.keys(result).length > 0;
  const hasDefaults = Object.keys(defaults).length > 0;
  return {
    ...(hasCapabilities ? { capabilities: result } : {}),
    ...(hasDefaults ? { defaultParams: defaults } : {}),
  };
}

// Video models whose output geometry follows the input first_frame/last_frame image;
// AMR enforces omitting `ratio` or setting `ratio: "adaptive"` when frame inputs are attached.
const FIRST_FRAME_RATIO_VIDEO_MODELS = new Set([
  'wan-2.7',
  'doubao-seedance-2-5-260628',
  'doubao-seedance-2-5-flash-261115',
  'kling-4.5-preview',
]);

// Video models that always generate native audio and reject `generate_audio: false`.
const ALWAYS_ON_AUDIO_VIDEO_MODELS = new Set(['magi-2']);

// Video models whose AMR input schema does not accept a `generate_audio` field.
const NO_AUDIO_PARAM_VIDEO_MODELS = new Set(['wan-2.7']);

// Video models known to produce native audio output.
const NATIVE_AUDIO_VIDEO_MODELS = new Set([
  'doubao-seedance-2-5-260628',
  'doubao-seedance-2-5-flash-261115',
  'magi-2',
  'wan-2.7',
  'happywan',
]);

function buildOpenDesignParamSpecs(
  modelId: string,
  modality: ModelModality,
  kind: string,
  capabilities?: ModelCapabilities,
  defaultParams?: Record<string, string | number | boolean>,
): ModelParamSpec[] {
  const specs: ModelParamSpec[] = [];

  if (capabilities?.aspectRatios?.length) {
    const mappedRatios = Array.from(
      new Set(capabilities.aspectRatios.map((r) => (r === 'adaptive' ? 'auto' : r))),
    );
    const followsFirstFrame = modality === 'video' && FIRST_FRAME_RATIO_VIDEO_MODELS.has(modelId);
    specs.push({
      key: 'aspectRatio',
      label: 'Aspect Ratio',
      type: 'select',
      options: mappedRatios,
      ...(typeof defaultParams?.aspectRatio === 'string' ? { defaultValue: defaultParams.aspectRatio } : {}),
      ...(followsFirstFrame
        ? {
            description:
              'Mapped to AMR "ratio" for text-to-video. When a first_frame/last_frame image is provided, output follows the input image ratio ("adaptive").',
          }
        : modality === 'video'
          ? {
              description: capabilities.supportsOmniReferenceExtend
                ? 'Video extension follows the source video aspect ratio. Other modes use the selected ratio.'
                : 'Mapped to AMR "ratio" parameter.',
            }
          : {}),
    });
  }

  if (capabilities?.resolutions?.length) {
    specs.push({
      key: 'resolution',
      label: 'Resolution',
      type: 'select',
      options: [...capabilities.resolutions],
      ...(typeof defaultParams?.resolution === 'string' ? { defaultValue: defaultParams.resolution } : {}),
    });
  }

  if (modality === 'video' && capabilities?.durations?.length) {
    const sorted = [...capabilities.durations].sort((a, b) => a - b);
    const contiguous = sorted.length > 4 && sorted.every((v, i) => v === sorted[0] + i);
    specs.push({
      key: 'durationSec',
      label: 'Duration (seconds)',
      type: contiguous ? 'number' : 'select',
      ...(contiguous
        ? { min: sorted[0], max: sorted[sorted.length - 1], step: 1 }
        : { options: sorted }),
      ...(typeof defaultParams?.durationSec === 'number' ? { defaultValue: defaultParams.durationSec } : {}),
    });
  }

  if (modality === 'video' && !NO_AUDIO_PARAM_VIDEO_MODELS.has(modelId) && !ALWAYS_ON_AUDIO_VIDEO_MODELS.has(modelId)) {
    if (NATIVE_AUDIO_VIDEO_MODELS.has(modelId)) {
      specs.push({
        key: 'generateAudio',
        label: 'Generate Audio',
        type: 'boolean',
        defaultValue: true,
      });
    }
  }

  if (kind === 'audio' || kind === 'audio_speech') {
    specs.push({
      key: 'voice',
      label: 'Voice ID',
      type: capabilities?.voices?.length ? 'select' : 'string',
      ...(capabilities?.voices?.length ? { options: capabilities.voices, defaultValue: capabilities.defaultVoice } : {}),
      description: 'Provider voice identifier for text-to-speech synthesis.',
    });
  } else if (kind === 'audio_music') {
    specs.push({
      key: 'durationSec',
      label: 'Duration (seconds)',
      type: 'number',
      min: 3,
      max: 600,
      step: 1,
    });
  }

  return specs;
}

type CatalogPrice = Pick<ModelDescriptor, 'priceUsd' | 'priceUnit' | 'priceUsdByResolution'>;

function audioDescriptionPrice(description: string, expectedUnit?: string): CatalogPrice {
  if (description.indexOf('$') !== description.lastIndexOf('$')) return {};
  const match = /\$(\d+(?:\.\d+)?)\s*(?:\/\s*(?:per\s+)?|\bper\s+)((?:(?:1k|1,?000)\s*)?[a-z]+)\b/i.exec(description);
  if (!match || (expectedUnit !== undefined && audioPriceUnit(match[2]) !== audioPriceUnit(expectedUnit))) return {};
  return audioPrice(Number(match[1]), match[2]);
}

function parseAudioPrice(pricing: unknown): CatalogPrice {
  if (!pricing || typeof pricing !== 'object') return {};
  const { unit, display, tiers } = pricing as Record<string, unknown>;
  if (typeof unit !== 'string' || typeof display !== 'string') return {};
  if (tiers !== undefined && (!Array.isArray(tiers) || tiers.length)) return {};
  return audioDescriptionPrice(display, unit);
}

export function parseOpenDesignDescriptionPrice(
  description: string | undefined,
  modality: ModelModality,
): CatalogPrice {
  if (!description) return {};
  if (modality === 'audio') return audioDescriptionPrice(description);
  if (description.indexOf('$') !== description.lastIndexOf('$')) return {};
  const match = /\$(\d+(?:\.\d+)?)\s*\/\s*(s|sec|second|min|minute|img|image|task)\b/i.exec(description);
  if (!match) return {};
  const priceUsd = Number(match[1]);
  if (!Number.isFinite(priceUsd) || priceUsd <= 0) return {};
  const unit = match[2].toLowerCase();
  if (unit.startsWith('min')) return { priceUsd: Number((priceUsd / 60).toFixed(5)), priceUnit: 'second' };
  if (unit === 'task') return { priceUsd, priceUnit: modality === 'image' ? 'image' : 'request' };
  return { priceUsd, priceUnit: unit.startsWith('s') ? 'second' : 'image' };
}

function parseMediaPrice(pricing: unknown, modality: ModelModality, resolutions?: string[]): CatalogPrice {
  if (!pricing || typeof pricing !== 'object') return {};
  const { unit, display, tiers = [] } = pricing as Record<string, unknown>;
  const priceUnit = modality === 'image' ? 'image' : 'second';
  if (unit !== `per_${priceUnit}` || !Array.isArray(tiers)) return {};
  if (Object.keys(pricing).some(key => !['unit', 'display', 'tiers'].includes(key))) return {};
  if (!tiers.length) {
    if (typeof display !== 'string' || !/^\s*\$\d+(?:\.\d+)?\s*\/\s*(?:image|img|s|sec|second)\s*$/i.test(display)) return {};
    const parsed = parseOpenDesignDescriptionPrice(display, modality);
    return parsed.priceUnit === priceUnit ? parsed : {};
  }
  const priceUsdByResolution: Record<string, number> = {};
  for (const tier of tiers) {
    const label = typeof tier?.label === 'string' ? tier.label.trim().toLowerCase() : '';
    if (!/^\d+(?:\.\d+)?[kp]$/.test(label) || !Number.isFinite(tier.rate_usd) || tier.rate_usd <= 0) return {};
    if (resolutions?.length && !findResolutionMatch(resolutions, label)) continue;
    if (label in priceUsdByResolution) return {};
    priceUsdByResolution[label] = tier.rate_usd;
  }
  const allowed = resolutions?.map(value => value.toLowerCase()) ?? Object.keys(priceUsdByResolution);
  const rates = allowed.map(label => priceUsdByResolution[label]);
  if (!rates.some(rate => rate !== undefined)) return {};
  return {
    priceUnit, priceUsdByResolution,
    ...(rates.every(rate => rate === rates[0]) ? { priceUsd: rates[0] } : {}),
  };
}

function hasCatalogPricing(pricing: unknown): boolean {
  return pricing != null && (typeof pricing !== 'object' || Object.keys(pricing).length > 0);
}

function catalogPrice(
  modelId: string, modality: ModelModality, pricing: unknown, description?: string, resolutions?: string[],
): CatalogPrice {
  if (modality === 'audio' && pricing !== undefined) return parseAudioPrice(pricing);
  if (hasCatalogPricing(pricing)) return parseMediaPrice(pricing, modality, resolutions);
  if (modelId === 'magi-2' || modelId === 'gpt-image-2') return {};
  const parsed = parseOpenDesignDescriptionPrice(description, modality);
  if (modality === 'audio') return parsed;
  if (isLiteModelId(modelId)) {
    return parsed.priceUnit === (modality === 'image' ? 'image' : 'second') ? parsed : {};
  }
  return parsed;
}

export function normalizeOpenDesignRow(row: Record<string, unknown>): ModelDescriptor | null {
  const modelId = typeof row.model === 'string' ? row.model.trim() : '';
  const kind = typeof row.kind === 'string' ? row.kind.trim() : '';
  if (!modelId) return null;
  const { available, disabledReason } = parseUpstreamAvailability(row);

  let modality: ModelModality | null = null;
  const categories: string[] = [];
  if (kind === 'image') {
    modality = 'image';
    categories.push('TEXT-TO-IMAGE');
  } else if (kind === 'video') {
    modality = 'video';
    categories.push('IMAGE-TO-VIDEO', 'TEXT-TO-VIDEO');
  } else if (kind === 'audio' || kind === 'audio_speech') {
    modality = 'audio';
    categories.push('TEXT-TO-SPEECH');
  } else if (kind === 'audio_music') {
    modality = 'audio';
    categories.push('TEXT-TO-MUSIC');
  } else if (kind === 'audio_sound_effects') {
    modality = 'audio';
    categories.push('TEXT-TO-SFX');
  } else {
    return null;
  }

  const caps = row.capabilities && typeof row.capabilities === 'object' ? (row.capabilities as Record<string, unknown>) : {};
  const { capabilities, defaultParams } = parseOpenDesignCapabilities(caps, modality, row);
  const recommended = Array.isArray(row.recommended_capabilities)
    ? row.recommended_capabilities.filter((v): v is string => typeof v === 'string')
    : [];
  const label =
    (typeof row.display_name === 'string' && row.display_name.trim()) ||
    modelId;
  const description =
    (typeof row.llm_description === 'string' && row.llm_description.trim()) ||
    (typeof row.description === 'string' && row.description.trim()) ||
    undefined;

  const supportsReferenceImages =
    caps.edits === true || (typeof caps.max_input_images === 'number' && caps.max_input_images > 0);
  const supportsFirstLastFrame =
    modality === 'video' && typeof caps.max_input_images === 'number' && caps.max_input_images >= 2;
  const supportsVideoInput =
    modality === 'video' && typeof caps.max_input_videos === 'number' && caps.max_input_videos > 0;
  const supportsAudioOutput =
    modality === 'audio' || (modality === 'video' && NATIVE_AUDIO_VIDEO_MODELS.has(modelId));

  const supportedModes: string[] = [];
  if (modality === 'image') {
    supportedModes.push('text-to-image');
    if (supportsReferenceImages) supportedModes.push('image-to-image');
  } else if (modality === 'video') {
    supportedModes.push('text-to-video');
    if (supportsReferenceImages) supportedModes.push('image-to-video');
    if (supportsFirstLastFrame) supportedModes.push('first-last-frame-to-video');
    if (supportsVideoInput) supportedModes.push('video-to-video');
    if (capabilities?.supportsOmniReferenceExtend) supportedModes.push('video-extend');
    if (supportsVideoInput || recommended.some((value) => value.toLowerCase() === 'multi_reference')) {
      supportedModes.push('reference-to-video');
    }
  } else if (kind === 'audio_music') {
    supportedModes.push('text-to-music');
  } else if (kind === 'audio_sound_effects') {
    supportedModes.push('text-to-sound-effects');
  } else {
    supportedModes.push('text-to-speech');
  }

  const paramSpecs = buildOpenDesignParamSpecs(modelId, modality, kind, capabilities, defaultParams);
  const price = catalogPrice(modelId, modality, row.pricing, description, capabilities?.resolutions);
  const summary = isLiteModelId(modelId) && modality !== 'audio' && description?.includes('$')
    ? description.replace(/\s*\([^()]*\$[^()]*\)/g, '').split('$')[0].trim()
    : description;

  return {
    id: `opendesign:${modelId}`,
    name: label,
    displayName: label,
    providerId: 'opendesign-account',
    providerKind: 'opendesign-account',
    modality,
    categories: [...new Set([...categories, ...recommended.map((r) => r.toUpperCase())])],
    ...(summary ? { description: summary.slice(0, 500) } : {}),
    costTier: 'standard',
    ...price,
    priceLabel: modality !== 'audio' && !price.priceUnit ? 'TBD' : 'OpenDesign Cloud',
    supportedModes,
    ...(capabilities ? { capabilities } : {}),
    ...(defaultParams ? { defaultParams } : {}),
    ...(paramSpecs.length > 0 ? { paramSpecs } : {}),
    ...(supportsAudioOutput ? { supportsAudioOutput: true } : {}),
    supportsReferenceImages,
    supportsFirstLastFrame,
    ...(available ? {} : { available: false, ...(disabledReason ? { disabledReason } : {}) }),
  };
}

async function requireLinkProfile(options?: GetAccountStatusOptions, generation = false) {
  const profile = await getAgentLinkProfile(options, generation);
  if (!profile?.runtimeKey) throw new LinkError(401);
  return { ...profile, runtimeKey: profile.runtimeKey };
}

function buildOpenDesignTextModels(
  data: Awaited<ReturnType<typeof loadCatalog>>['data'],
  options?: { excludeModelIds?: ReadonlySet<string>; failClosedUntyped?: boolean },
): ModelDescriptor[] {
  const excluded = options?.excludeModelIds;
  const failClosedUntyped = Boolean(options?.failClosedUntyped);
  const models: ModelDescriptor[] = [];
  const seen = new Set<string>();
  for (const item of data) {
    const rawId = item.id.trim();
    if (!rawId) continue;
    const prefixedId = `opendesign:${rawId}`;
    if (seen.has(prefixedId)) continue;
    if (!isLinkTextOutputModel(item)) continue;
    if (excluded?.has(rawId) || excluded?.has(prefixedId)) continue;
    const isUntyped = !item.architecture?.output_modalities?.length;
    if (isUntyped && failClosedUntyped) continue;
    seen.add(prefixedId);

    const { available, disabledReason } = parseUpstreamAvailability(item as unknown as Record<string, unknown>);
    models.push({
      id: prefixedId,
      name: item.name || rawId,
      displayName: item.name || rawId,
      providerId: 'opendesign-account',
      providerKind: 'opendesign-account',
      modality: 'text',
      ...(available && item.default ? { isDefault: true } : {}),
      categories: ['LLM'],
      costTier: 'standard',
      priceLabel: 'OpenDesign Cloud',
      ...(available ? {} : { available: false, ...(disabledReason ? { disabledReason } : {}) }),
    });
  }
  return models;
}

export async function listOpenDesignTextModels(
  refresh = false,
  signal?: AbortSignal,
  options?: {
    excludeModelIds?: ReadonlySet<string>;
    failClosedUntyped?: boolean;
    workspaceId?: string;
    workspaceByUser?: Record<string, string>;
  },
): Promise<ModelDescriptor[]> {
  const scopeOpts: GetAccountStatusOptions | undefined =
    options?.workspaceId || options?.workspaceByUser
      ? { workspaceId: options.workspaceId, workspaceByUser: options.workspaceByUser }
      : undefined;
  const { linkBaseUrl, runtimeKey, workspaceId } = await requireLinkProfile(scopeOpts);
  try {
    const { data } = await loadCatalog(linkBaseUrl, runtimeKey, { refresh, signal, workspaceId });
    let excludeModelIds = options?.excludeModelIds;
    let failClosedUntyped = Boolean(options?.failClosedUntyped);
    const hasUntypedEntry = data.some((item) => !item.architecture?.output_modalities?.length);
    if (!excludeModelIds && hasUntypedEntry) {
      const mediaResult = await listOpenDesignMediaModelsDetailed(false, scopeOpts);
      if (mediaResult.warning) {
        failClosedUntyped = true;
      } else if (mediaResult.models.length > 0) {
        excludeModelIds = new Set(mediaResult.models.map((m) => m.id));
      }
    }
    return buildOpenDesignTextModels(data, { excludeModelIds, failClosedUntyped });
  } catch (error) {
    signal?.throwIfAborted();
    throw error instanceof LinkError ? error : new LinkError();
  }
}

export async function listOpenDesignModelsWithWarnings(
  forceRefresh = false,
  modality?: ModelModality,
  options?: GetAccountStatusOptions,
  signal?: AbortSignal,
): Promise<{ models: ModelDescriptor[]; warnings: ModelCatalogWarning[] }> {
  const warnings: ModelCatalogWarning[] = [];
  const wantsText = !modality || modality === 'text';

  // Warm validated account & active workspace before running media + Link fetches in parallel
  // so Link `/v1/models` receives the reconciled `x-vela-workspace-id` even on cold start.
  const account = await getAccountStatus(false, options);
  let rejectedRuntimeHash: string | undefined;

  const mediaPromise = listOpenDesignMediaModelsDetailed(forceRefresh, options, !modality || modality === 'audio');
  const linkDataPromise: Promise<Awaited<ReturnType<typeof loadCatalog>>['data'] | null> = wantsText
    ? (async () => {
        const profile = await getAgentLinkProfile(options);
        if (!profile) return null;
        if (!profile.runtimeKey) {
          warnings.push({
            providerId: 'opendesign-account',
            modality: 'text',
            code: 'missing_runtime_key',
            message: 'OpenDesign credentials are missing runtimeKey; sign in again to sync text models.',
          });
          return null;
        }
        try {
          const { data } = await loadCatalog(profile.linkBaseUrl, profile.runtimeKey, {
            refresh: forceRefresh, signal,
            workspaceId: profile.workspaceId,
          });
          return data;
        } catch (error) {
          signal?.throwIfAborted();
          if (error instanceof LinkError && error.status === 401) rejectedRuntimeHash = hashToken(profile.runtimeKey);
          warnings.push({
            providerId: 'opendesign-account',
            modality: 'text',
            code: 'text_catalog_failed',
            message: error instanceof LinkError ? error.message : 'Failed to load OpenDesign text models.',
          });
          return null;
        }
      })()
    : Promise.resolve(null);

  const [mediaResult, linkData] = await Promise.all([mediaPromise, linkDataPromise]);
  if (!hasWorkflowAccount() && account.accountScope && account.accountScope === cachedStatus?.status.accountScope && cachedStatus.tokenHash) {
    if (mediaResult.status === 401 && rejectedRuntimeHash) {
      rejectedCatalog = { tokenHash: cachedStatus.tokenHash, runtimeHash: rejectedRuntimeHash, confirmed: false };
      invalidateOpenDesignStatusCache();
      if (mediaResult.warning) mediaResult.warning.recheckAccount = true;
    } else if (linkData || !mediaResult.warning) {
      rejectedCatalog = undefined;
    }
  }
  if (mediaResult.warning) {
    warnings.push(mediaResult.warning);
  }

  const mediaIds = new Set(mediaResult.models.map((m) => m.id));
  const filteredText = linkData
    ? buildOpenDesignTextModels(linkData, {
        excludeModelIds: mediaIds,
        failClosedUntyped: Boolean(mediaResult.warning),
      })
    : [];
  const combined = modality === 'text'
    ? filteredText
    : wantsText
      ? [...mediaResult.models, ...filteredText]
      : mediaResult.models.filter((m) => m.modality === modality);

  return { models: combined, warnings };
}

export async function listOpenDesignModels(
  forceRefresh = false,
  modality?: ModelModality,
  options?: GetAccountStatusOptions,
): Promise<ModelDescriptor[]> {
  const { models } = await listOpenDesignModelsWithWarnings(forceRefresh, modality, options);
  return models;
}

const FIXED_LITE_MODELS = new Map([
  ['opendesign:happywan-lite', 'video'],
  ['opendesign:nano-banana-3-lite', 'image'],
  ['opendesign:nano-banana-2-lite', 'image'],
]);

function withoutPrice(model: ModelDescriptor): ModelDescriptor {
  const { priceUsd, priceUnit, priceUsdByResolution, ...rest } = model;
  return { ...rest, priceLabel: 'TBD' };
}

async function fillFixedLitePrice(model: ModelDescriptor, auth: { apiUrl: string; token: string; workspaceId?: string }) {
  const { resolutions, durations } = model.capabilities ?? {};
  if (!auth.workspaceId || resolutions?.length !== 1) return;
  const resolution = resolutions[0];
  const video = model.modality === 'video';
  const duration = video ? durations?.[0] : 1;
  if (!duration || (video && durations?.length !== 1)) return;
  const cost = await fetchExactMediaUsd(
    auth, { model: stripProviderPrefix(model.id), resolution, ...(video ? { duration } : { size: resolution }) }, undefined, true,
  );
  const amount = typeof cost === 'number' ? cost : cost?.costUsd;
  if (!amount || amount <= 0) return;
  model.priceUsd = amount / duration;
  model.priceUnit = video ? 'second' : 'image';
  model.priceUsdByResolution = { [resolution.toLowerCase()]: model.priceUsd };
  model.priceLabel = 'OpenDesign Cloud';
}

export async function fetchExactMediaUsd(
  auth: { apiUrl: string; token: string; workspaceId?: string },
  spec: { model: string; resolution: string } & Record<string, unknown>,
  expectedScope?: string, requireExact = false,
) {
  if (!auth.workspaceId || (expectedScope && cachedStatus?.status.accountScope !== expectedScope)) return;
  try {
    const response = await amrFetch(`${auth.apiUrl}/api/v1/media/pricing/estimate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json',
        ...buildOpenDesignWorkspaceHeaders(auth.workspaceId) },
      body: JSON.stringify({ ...spec, mode: 'exact' }),
      redirect: 'error', signal: AbortSignal.timeout(3_000),
    });
    if (response.status !== 200) return;
    const raw = await response.json();
    if (expectedScope && cachedStatus?.status.accountScope !== expectedScope) return;
    return confirmedMediaQuote(raw, auth.workspaceId, spec.model, Date.now(), CREDITS_PER_USD, requireExact);
  } catch {
    return;
  }
}

async function loadSpeechModel(
  auth: { apiUrl: string; token: string; workspaceId?: string }, modelId: string, original?: ModelDescriptor, signal?: AbortSignal,
): Promise<ModelDescriptor> {
  const response = await amrFetch(`${auth.apiUrl}/api/v1/media/models/${encodeURIComponent(modelId)}/schema`, {
    headers: { Authorization: `Bearer ${auth.token}`, ...buildOpenDesignWorkspaceHeaders(auth.workspaceId) },
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000),
  });
  const schema = response.ok ? await response.json().catch(() => null) : null;
  if (!schema?.properties?.voice) {
    throw new Error(`OpenDesign ${modelId}: voice schema unavailable (HTTP ${response.status}).`);
  }
  const resolved = normalizeOpenDesignRow({
    model: modelId, kind: 'audio_speech', input_schema: schema,
    capabilities: { default_voice: original?.capabilities?.defaultVoice },
    limits: { max_prompt_length: original?.capabilities?.maxTextLength },
  })!;
  return original ? {
    ...original, capabilities: { ...original.capabilities, ...resolved.capabilities, defaultVoice: resolved.capabilities?.defaultVoice },
    paramSpecs: resolved.paramSpecs, defaultParams: resolved.defaultParams,
  } : resolved;
}

async function listOpenDesignMediaModelsDetailed(
  forceRefresh: boolean,
  options?: GetAccountStatusOptions,
  includeSpeechChoices = false,
): Promise<{ models: ModelDescriptor[]; warning?: ModelCatalogWarning; status?: number }> {
  const auth = await getOpenDesignBearer(options);
  if (!auth) {
    // A missing source must not look like a verified, empty model catalog.
    if (hasWorkflowAccount()) return {
      models: [],
      warning: { providerId: 'opendesign-account', code: 'media_catalog_failed', message: new WorkspaceUnavailableError().message },
    };
    return { models: [] };
  }
  const epoch = cacheEpoch;

  const key = createHash('sha256')
    .update(JSON.stringify([auth.apiUrl, auth.token, auth.workspaceId ?? '']))
    .digest('hex');
  // Resolve incomplete rows for the picker and Agent with the same workspace and schema as dispatch.
  // Share the lookup only within this catalog. An explicit refresh can recover a failed schema request.
  const readModels = async (cache: MediaCatalog) => {
    if (!includeSpeechChoices) return cache.models;
    if (cache.speechModels) return cache.speechModels;
    const speechModels = Promise.all(cache.models.map(model =>
      model.available !== false && model.supportedModes?.includes('text-to-speech') && !model.capabilities?.voices?.length
        ? loadSpeechModel(auth, stripProviderPrefix(model.id), model).catch(() => model)
        : model));
    if (!hasWorkflowAccount()) cache.speechModels = speechModels;
    return speechModels;
  };
  const matchingCache = cachedModels && cachedModels.key === key ? cachedModels : null;
  if (!forceRefresh && matchingCache && Date.now() - matchingCache.fetchedAt < MODELS_CACHE_TTL_MS) {
    return { models: await readModels(matchingCache) };
  }
  const staleModels = () => {
    if (!matchingCache) return [];
    const asStale = (model: ModelDescriptor) => {
      const stale = isLiteModelId(model.id) ? withoutPrice(model) : model;
      if (!stale.capabilities?.supportsOmniReferenceExtend) return stale;
      return {
        ...stale,
        capabilities: { ...stale.capabilities, supportsOmniReferenceExtend: false },
        supportedModes: stale.supportedModes?.filter(mode => mode !== 'video-extend'),
      };
    };
    const models = matchingCache.models.map(asStale);
    const speechModels = matchingCache.speechModels?.then(resolved => resolved.map(asStale));
    if (!hasWorkflowAccount() && cachedModels === matchingCache) cachedModels = { ...matchingCache, models, speechModels };
    return includeSpeechChoices && speechModels ? speechModels : models;
  };

  try {
    const res = await amrFetch(`${auth.apiUrl}${OPENDESIGN_MODELS_PATH}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${auth.token}`,
        Accept: 'application/json',
        ...buildOpenDesignWorkspaceHeaders(auth.workspaceId),
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      return {
        models: await staleModels(),
        status: res.status,
        warning: {
          providerId: 'opendesign-account',
          code: 'media_catalog_failed',
          message: `Failed to load OpenDesign media models (HTTP ${res.status}).`,
        },
      };
    }
    const json = (await res.json()) as { models?: unknown[] };
    const rows = Array.isArray(json?.models) ? json.models : [];
    const seen = new Set<string>();
    const models: ModelDescriptor[] = [];
    const missingPrices: ModelDescriptor[] = [];
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const entry = row as Record<string, unknown>;
      const normalized = normalizeOpenDesignRow(entry);
      if (!normalized || seen.has(normalized.id)) continue;
      seen.add(normalized.id);
      if (normalized.available !== false && FIXED_LITE_MODELS.get(normalized.id) === normalized.modality &&
          (!hasCatalogPricing(entry.pricing) || !normalized.priceUnit)) {
        const pending = withoutPrice(normalized);
        missingPrices.push(pending);
        models.push(pending);
      } else {
        models.push(normalized);
      }
    }
    await Promise.all(missingPrices.map(model => fillFixedLitePrice(model, auth)));

    const catalog = { key, fetchedAt: Date.now(), models };
    if (!hasWorkflowAccount() && epoch === cacheEpoch) cachedModels = catalog;
    return { models: await readModels(catalog) };
  } catch {
    return {
      models: await staleModels(),
      warning: {
        providerId: 'opendesign-account',
        code: 'media_catalog_failed',
        message: 'Failed to load OpenDesign media models.',
      },
    };
  }
}

async function listOpenDesignMediaModels(
  forceRefresh: boolean,
  options?: GetAccountStatusOptions,
): Promise<ModelDescriptor[]> {
  const { models } = await listOpenDesignMediaModelsDetailed(forceRefresh, options);
  return models;
}

export function deriveOpenDesignUploadKeys(
  taskKey: string,
  slot: string,
): { initKey: string; commitKey: string } {
  const prefix = `${taskKey.trim()}-${slot}`;
  return {
    initKey: `${prefix}-init`,
    commitKey: `${prefix}-commit`,
  };
}

async function uploadOpenDesignReference(
  apiBase: string,
  token: string,
  input: string | Buffer,
  signal?: AbortSignal,
  taskKey?: string,
  slot = 'upload',
  workspaceId?: string,
  modality: 'image' | 'video' | 'audio' = 'image',
): Promise<string> {
  let bytes: Buffer;
  let mimeType = 'image/png';
  if (Buffer.isBuffer(input)) {
    bytes = input;
  } else if (/^data:([^;]+);base64,(.+)$/i.test(input)) {
    const m = /^data:([^;]+);base64,(.+)$/i.exec(input)!;
    mimeType = m[1];
    bytes = Buffer.from(m[2], 'base64');
  } else if (/^https?:\/\//i.test(input)) {
    const fetched = await fetch(input, { signal });
    if (!fetched.ok) throw new Error(`Failed to fetch reference image (${fetched.status})`);
    mimeType = fetched.headers.get('content-type')?.split(';')[0] || 'image/png';
    bytes = Buffer.from(await fetched.arrayBuffer());
  } else {
    bytes = await readFile(input);
    mimeType = mimeTypeFromPath(input);
  }

  const label = typeof input === 'string' && !/^(?:https?:|data:)/i.test(input)
    ? path.basename(input)
    : slot;
  const mediaKind = slot.startsWith('video')
    ? 'video'
    : slot.startsWith('audio')
      ? 'audio'
      : 'image';
  await validateProviderMediaInput(bytes, mediaKind, { signal, label });

  const { initKey, commitKey } = deriveOpenDesignUploadKeys(taskKey?.trim() || randomUUID(), slot);
  const baseHeaders = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    ...buildOpenDesignWorkspaceHeaders(workspaceId),
  };

  const createRes = await amrFetch(`${apiBase}/api/v1/media/uploads`, {
    method: 'POST',
    headers: { ...baseHeaders, 'Idempotency-Key': initKey },
    body: JSON.stringify({ size_bytes: bytes.length, mime_type: mimeType }),
    signal: signal ?? AbortSignal.timeout(30_000),
  });
  if (!createRes.ok) {
    if (createRes.status === 401 || createRes.status === 402 || createRes.status === 403 || createRes.status === 429) {
      const errText = await createRes.text().catch(() => '');
      throw new OpenDesignMediaError(modality, createRes.status, errText);
    }
    throw new Error(`OpenDesign upload init failed (HTTP ${createRes.status})`);
  }
  const created = (await createRes.json()) as { asset_id?: string; upload_url?: string };
  if (!created.asset_id || !created.upload_url) {
    throw new Error('OpenDesign upload init returned invalid payload');
  }

  const putRes = await fetch(created.upload_url, {
    method: 'PUT',
    headers: { 'Content-Type': mimeType, 'Content-Length': String(bytes.length) },
    body: bytes as unknown as BodyInit,
    signal: signal ?? AbortSignal.timeout(60_000),
  });
  if (!putRes.ok) {
    throw new Error(`OpenDesign upload storage PUT failed (HTTP ${putRes.status})`);
  }

  const commitRes = await amrFetch(`${apiBase}/api/v1/media/uploads/${encodeURIComponent(created.asset_id)}/commit`, {
    method: 'POST',
    headers: { ...baseHeaders, 'Idempotency-Key': commitKey },
    body: '{}',
    signal: signal ?? AbortSignal.timeout(30_000),
  });
  if (!commitRes.ok) {
    if (commitRes.status === 401 || commitRes.status === 402 || commitRes.status === 403 || commitRes.status === 429) {
      const errText = await commitRes.text().catch(() => '');
      throw new OpenDesignMediaError(modality, commitRes.status, errText);
    }
    throw new Error(`OpenDesign upload commit failed (HTTP ${commitRes.status})`);
  }
  return created.asset_id;
}

function mediaLimitCode(body: string): MediaLimit {
  try {
    const data = JSON.parse(body);
    const code = data?.error?.code ?? data?.code ?? data?.error;
    if (code === 'video_concurrency_limit_exceeded' || code === 'tier_limit_exceeded') {
      return code;
    }
  } catch { /* A proxy may send HTML instead. */ }
  return 'rate_limited';
}

export function parseUnknownRequestState(errText: string): { isUnknownState: boolean; taskId?: string } {
  let parsed: Record<string, any> | undefined;
  try {
    const json = JSON.parse(errText);
    if (json && typeof json === 'object') parsed = json as Record<string, any>;
  } catch {
    // plain text error body
  }
  const code = String(parsed?.code ?? parsed?.error?.code ?? '').trim().toLowerCase();
  const isUnknownState = code === 'request_state_unknown' || /\brequest_state_unknown\b/i.test(errText);
  const rawTaskId =
    parsed?.task_id ??
    parsed?.taskId ??
    parsed?.data?.task_id ??
    parsed?.data?.taskId ??
    parsed?.error?.task_id ??
    parsed?.error?.taskId ??
    errText.match(/\b(?:vwt|iwt|awt)_[A-Za-z0-9_-]+\b/)?.[0];
  const taskId = typeof rawTaskId === 'string' && rawTaskId.trim() ? rawTaskId.trim() : undefined;
  return { isUnknownState, taskId };
}

export class VideoSubmissionUnknownError extends Error {
  constructor() {
    super('Video submission and charge unknown. Check workspace orders before retrying. 视频提交和扣费状态未知，请先核对工作区订单。');
    this.name = 'VideoSubmissionUnknownError';
  }
}

export class OpenDesignMediaError extends Error {
  readonly policyCategory?: string;
  readonly limitCode?: MediaLimit;
  readonly status: number;
  readonly retryAfterMs?: number;
  readonly billing?: LinkBilling;
  readonly authExpired?: boolean;

  constructor(
    modality: 'image' | 'video' | 'audio',
    status: number,
    errText: string,
    workspaceId?: string,
    retryAfterMs?: number,
  ) {
    const limit = status === 429 ? mediaLimitCode(errText) : undefined;
    const policy = contentPolicyCategory(errText);
    const blocked = status === 403 && policy;
    const code = status === 402 ? 'insufficient_balance' : status === 403 && !blocked ? 'tier_limit_exceeded' : limit;
    const requiredCredits = status === 402 ? /required\s+credits\s*[:=]\s*(\d+)/i.exec(errText)?.[1] : undefined;
    const baseMessage = mediaLimitMessage(code, false);
    const unknownState = status === 409 ? parseUnknownRequestState(errText) : undefined;
    const message = blocked
      ? '内容未通过审核，请调整后再试。'
      : baseMessage
        ? requiredCredits
          ? `${baseMessage} (Required credits: ${requiredCredits})`
          : baseMessage
        : unknownState?.isUnknownState
          ? unknownState.taskId
            ? `OpenDesign ${modality} submission state is pending confirmation (task ${unknownState.taskId}). Do not resubmit blindly — recover or retry after confirmation. 云端提交状态待确认（任务 ID：${unknownState.taskId}），请勿重复下单，稍后可按任务 ID 恢复。`
            : `OpenDesign ${modality} submission state is unknown (HTTP 409 request_state_unknown). Check workspace orders before retrying to avoid duplicate charges. 云端提交状态未知，请先核对工作区订单再决定是否重试，避免重复扣费。`
          : `OpenDesign ${modality} submit HTTP ${status}: ${errText.slice(0, 300)}`;
    super(message);
    this.policyCategory = policy;
    this.limitCode = limit;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    if (status === 402 || (status === 403 && !blocked)) {
      const destination = new URL(cleanOpenDesignOutboundUrl(status === 402 ? 'billing_recharge' : 'billing_plan'));
      if (workspaceId) destination.searchParams.set('workspaceId', workspaceId);
      this.billing = {
        code: status === 402 ? 'insufficient_balance' : 'tier_limit_exceeded',
        rechargeUrl: destination.href,
      };
    } else if (status === 401) {
      this.authExpired = true;
    }
  }
}

function stripProviderPrefix(modelId: string): string {
  return modelId.startsWith('opendesign:') ? modelId.slice('opendesign:'.length) : modelId;
}

export function createOpenDesignTaskFailureError(
  modality: 'image' | 'video' | 'audio',
  taskStatus: string,
  taskError: unknown,
  taskRef?: string,
): Error {
  const errObj = taskError && typeof taskError === 'object' ? (taskError as Record<string, unknown>) : undefined;
  const rawCode = typeof errObj?.code === 'string' ? errObj.code.trim().toLowerCase() : '';
  const rawMessage = typeof errObj?.message === 'string' ? errObj.message.trim() : '';
  const rawSerialized = JSON.stringify(taskError ?? {});
  const detail = rawMessage || rawSerialized;

  if (
    rawCode === 'insufficient_balance' ||
    rawCode === 'insufficient_credits' ||
    /insufficient[_\s]*(balance|credits?)/i.test(rawMessage)
  ) {
    return new OpenDesignMediaError(modality, 402, detail);
  }
  if (
    rawCode === 'tier_limit_exceeded' ||
    rawCode === 'plan_required' ||
    rawCode === 'forbidden' ||
    rawCode === 'not_entitled' ||
    /tier[_\s]*limit[_\s]*exceeded/i.test(rawMessage)
  ) {
    return new OpenDesignMediaError(modality, 403, detail);
  }
  if (['unauthorized', 'auth_expired', 'invalid_token', 'token_expired'].includes(rawCode)) {
    return new OpenDesignMediaError(modality, 401, detail);
  }
  if (['rate_limited', 'rate_limit_exceeded', 'too_many_requests'].includes(rawCode)) {
    return new OpenDesignMediaError(modality, 429, detail);
  }
  return new Error(`OpenDesign task ${taskStatus}: ${rawSerialized}${taskRef ?? ''}`);
}

function combinedSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function formatElapsedZh(elapsedMs: number): string {
  const sec = Math.max(1, Math.round(elapsedMs / 1000));
  if (sec < 60) return `${sec} 秒`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem > 0 ? `${min} 分 ${rem} 秒` : `${min} 分钟`;
}

export function resolveUpstreamPollProgress(
  task: Record<string, any>,
  elapsedMs: number,
  pollCount: number,
): { progress: number; message: string } | undefined {
  if (isUnconfirmedVideoTask(task)) return undefined; // Unconfirmed: no real progress, so no time-based estimate.
  const rawStatus = String(task.status ?? '').toLowerCase();
  const stageLabel =
    rawStatus === 'queued' || rawStatus === 'pending' || rawStatus === 'submitted'
      ? '云端排队中'
      : rawStatus === 'downloading' || rawStatus === 'uploading'
        ? '云端处理中'
        : '云端生成中';

  const rawProg = task.progress ?? task.percent ?? task.percentage;
  let pct: number | undefined;
  if (typeof rawProg === 'number' && Number.isFinite(rawProg) && rawProg > 0) {
    pct = rawProg <= 1 ? Math.round(rawProg * 100) : Math.round(rawProg);
  }
  if (pct === undefined) {
    const elapsedSec = Math.max(0, elapsedMs / 1000);
    // Asymptotic curve: starts at 15%, rises steadily during multi-minute video jobs, caps at 88% until download.
    const timePct = 15 + Math.round(73 * (1 - Math.exp(-elapsedSec / 90)));
    pct = Math.min(88, Math.max(15 + Math.min(pollCount, 5), timePct));
  }
  pct = Math.max(12, Math.min(90, pct));
  return {
    progress: pct,
    message: `${stageLabel}（已等待 ${formatElapsedZh(elapsedMs)}）`,
  };
}

async function pollOpenDesignTask(
  taskUrl: string,
  token: string,
  timeoutMs: number,
  signal?: AbortSignal,
  workspaceId?: string,
  modality: 'image' | 'video' | 'audio' = 'image',
  onFailed?: () => Promise<void>,
  onProgress?: (progress: number, message?: string) => void,
  videoTaskId?: string, recoverable = false, // Stop early on an unconfirmed task only with a recoverable order.
): Promise<Record<string, any>> {
  const startedAt = Date.now();
  let live: VideoPollState = {};
  const pollHeaders = {
    Authorization: `Bearer ${token}`,
    ...buildOpenDesignWorkspaceHeaders(workspaceId),
  };
  let pollCount = 0;
  while (true) {
    signal?.throwIfAborted();
    const wait = mediaPollDelay(Date.now() - startedAt, timeoutMs, live.lastRunningMs, recoverable ? live.unconfirmedPolls : 0);
    if (!wait) break;
    await delay(wait, undefined, { signal });
    pollCount += 1;
    let res: Response;
    try {
      res = await amrFetch(taskUrl, {
        headers: pollHeaders,
        signal: combinedSignal(30_000, signal),
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      continue;
    }
    currentGeneration()?.response(res.status);
    if (!res.ok) {
      if (res.status >= 500 || res.status === 429) {
        const elapsedMs = Date.now() - startedAt;
        onProgress?.(
          Math.min(88, 15 + Math.round(73 * (1 - Math.exp(-elapsedMs / 90_000)))),
          `云端轮询中（已等待 ${formatElapsedZh(elapsedMs)}）`,
        );
        continue;
      }
      if (res.status === 401 || res.status === 402 || res.status === 403) {
        const errText = await res.text().catch(() => '');
        throw new OpenDesignMediaError(modality, res.status, errText);
      }
      if (res.status === 409) {
        const bodyText = await res.text().catch(() => '');
        if (parseUnknownRequestState(bodyText).isUnknownState) {
          const elapsedMs = Date.now() - startedAt;
          onProgress?.(
            Math.min(88, 15 + Math.round(73 * (1 - Math.exp(-elapsedMs / 90_000)))),
            `云端正在确认任务状态（已等待 ${formatElapsedZh(elapsedMs)}）`,
          );
          continue;
        }
      }
      throw new Error(`OpenDesign task poll HTTP ${res.status}`);
    }
    const task = (await res.json()) as Record<string, any>;
    if (task.status === 'succeeded') {
      currentGeneration()?.move('save');
      return task;
    }
    if (['failed', 'expired', 'cancelled', 'canceled'].includes(String(task.status))) {
      await onFailed?.();
      // Support can find failed media without collecting a prompt or credentials.
      const id = new URL(taskUrl).pathname.split('/').pop();
      const ref = id && /^[A-Za-z0-9_-]{6,120}$/.test(id) ? ' (task_id=' + id + ')' : '';
      throw createOpenDesignTaskFailureError(modality, String(task.status), task.error, ref);
    }
    if (videoTaskId) live = videoPollState(live, task, Date.now() - startedAt);
    const shown = resolveUpstreamPollProgress(task, Date.now() - startedAt, pollCount);
    if (shown) onProgress?.(shown.progress, shown.message);
  }
  if (videoTaskId) throw new VideoPendingError(videoTaskId, live.unconfirmedPolls ? NEEDS_RECONCILIATION : true);
  throw new Error('OpenDesign media generation timed out');
}

export function buildOpenDesignImagePayload(
  opts: {
    modelId: string;
    prompt: string;
    aspectRatio?: string;
    resolution?: string;
    background?: 'auto' | 'opaque' | 'transparent';
    uploadedAssetIds?: string[];
  },
  modelDesc?: ModelDescriptor,
): Record<string, unknown> & { output?: { resolution: string; aspect_ratio: string }; size?: string } {
  const uploaded = opts.uploadedAssetIds ?? [];
  const modeHint = uploaded.length > 0 ? 'image-to-image' : 'text-to-image';
  const { profiles, defaultProfile } = getActiveImageProfiles(modelDesc, modeHint);

  let output: { aspect_ratio: string; resolution: string } | undefined;
  let size: string | undefined;
  const requestedAspect = opts.aspectRatio && opts.aspectRatio !== 'auto' ? opts.aspectRatio.trim() : undefined;
  const requestedRes = normalizeImageResolution(opts.resolution);

  if (profiles.length > 0) {
    if (requestedAspect) {
      const byAspect = profiles.filter((p) => p.aspectRatio === requestedAspect);
      if (byAspect.length > 0) {
        const exact = requestedRes
          ? byAspect.find((p) => p.resolution.toLowerCase() === requestedRes.toLowerCase())
          : undefined;
        const picked =
          exact ??
          (defaultProfile ? byAspect.find((p) => p.resolution === defaultProfile.resolution) : undefined) ??
          byAspect[0];
        output = { aspect_ratio: picked.aspectRatio, resolution: picked.resolution };
      } else {
        const fallback = defaultProfile ?? profiles[0];
        output = { aspect_ratio: fallback.aspectRatio, resolution: fallback.resolution };
      }
    } else if (requestedRes) {
      const byRes = profiles.filter((p) => p.resolution.toLowerCase() === requestedRes.toLowerCase());
      if (byRes.length > 0) {
        const picked =
          (defaultProfile ? byRes.find((p) => p.aspectRatio === defaultProfile.aspectRatio) : undefined) ??
          byRes[0];
        output = { aspect_ratio: picked.aspectRatio, resolution: picked.resolution };
      }
    }
  } else if (requestedAspect) {
    const allowedRes = getAllowedResolutions('image', modelDesc, requestedAspect, modeHint);
    const safeRes =
      findResolutionMatch(allowedRes, requestedRes) ??
      (modelDesc?.capabilities?.defaultResolution && !isVideoResolution(modelDesc.capabilities.defaultResolution)
        ? modelDesc.capabilities.defaultResolution
        : undefined) ??
      (allowedRes[0] && !isVideoResolution(allowedRes[0]) ? allowedRes[0] : '1K');
    output = { aspect_ratio: requestedAspect, resolution: safeRes };
  } else if (requestedRes) {
    const publishedRes = (modelDesc?.capabilities?.resolutions ?? []).filter(
      (r) => !isVideoResolution(r),
    );
    if (publishedRes.length > 0) {
      size =
        findResolutionMatch(publishedRes, requestedRes) ??
        findResolutionMatch(publishedRes, modelDesc?.capabilities?.defaultResolution) ??
        publishedRes[0];
    }
  }

  const allowBackground =
    (opts.background === 'transparent' || opts.background === 'opaque') &&
    (/gpt[- ]image[- ]2/i.test(opts.modelId) || /seedream[- ]5[.-]5/i.test(opts.modelId));

  return {
    model: opts.modelId,
    prompt: opts.prompt,
    ...(uploaded.length ? { images: uploaded } : {}),
    ...(output ? { output } : size ? { size } : {}),
    ...(allowBackground ? { background: opts.background } : {}),
  };
}

export async function generateOpenDesignImage(opts: {
  beforeDispatch?: () => Promise<void>;
  onProgress?: (progress: number, message?: string) => void;
  model: string;
  prompt: string;
  aspectRatio?: string;
  resolution?: string;
  background?: 'auto' | 'opaque' | 'transparent';
  referenceImages?: Array<string | Buffer>;
  idempotencyKey?: string;
  workspaceId?: string;
  workspaceByUser?: Record<string, string>;
  signal?: AbortSignal;
}): Promise<{ urls: string[]; taskId: string; actualCostUsd?: number; resolution?: string }> {
  const scopeOpts: GetAccountStatusOptions | undefined =
    opts.workspaceId || opts.workspaceByUser
      ? { workspaceId: opts.workspaceId, workspaceByUser: opts.workspaceByUser }
      : undefined;
  const auth = await getOpenDesignBearer(scopeOpts, undefined, true);
  if (!auth) throw new MissingProviderCredentialsError('OpenDesign account is not signed in');
  const modelId = stripProviderPrefix(opts.model);
  const taskKey = opts.idempotencyKey?.trim() || randomUUID();
  const headers = {
    Authorization: `Bearer ${auth.token}`,
    'Content-Type': 'application/json',
    'Idempotency-Key': taskKey,
    ...buildOpenDesignWorkspaceHeaders(auth.workspaceId),
  };

  const uploaded = opts.referenceImages?.length
    ? await Promise.all(
        opts.referenceImages.map((r, idx) =>
          uploadOpenDesignReference(
            auth.apiUrl,
            auth.token,
            r,
            opts.signal,
            taskKey,
            `ref-${idx}`,
            auth.workspaceId,
            'image',
          ),
        ),
      )
    : [];

  const endpoint = uploaded.length > 0 ? '/api/v1/media/images/edits' : '/api/v1/media/images/generations';
  const catalog = await listOpenDesignMediaModels(false, scopeOpts).catch(() => []);
  const modelDesc = catalog.find((m) => m.id === `opendesign:${modelId}`);
  const payload = buildOpenDesignImagePayload(
    {
      modelId,
      prompt: opts.prompt,
      aspectRatio: opts.aspectRatio,
      resolution: opts.resolution,
      background: opts.background,
      uploadedAssetIds: uploaded,
    },
    modelDesc,
  );

  currentGeneration()?.move('submit');
  const submitRes = await submitImageWithRecovery(
    `${auth.apiUrl}${endpoint}`, headers, JSON.stringify(payload),
    async () => {
      await opts.beforeDispatch?.();
      checkChargeAccount(cachedStatus?.status, auth.workspaceId);
    },
    opts.signal, () => opts.onProgress?.(12, '会员权益服务暂时不可用，正在重试原图片请求…'),
  );
  let imageTaskId: string | undefined;
  if (!submitRes.ok) {
    const errText = await submitRes.text().catch(() => '');
    const parsed409 = submitRes.status === 409 ? parseUnknownRequestState(errText) : undefined;
    if (parsed409?.isUnknownState && parsed409.taskId) {
      imageTaskId = parsed409.taskId;
    } else {
      throw new OpenDesignMediaError('image', submitRes.status, errText, auth.workspaceId);
    }
  } else {
    const submitted = (await submitRes.json()) as { task_id?: string };
    imageTaskId = submitted.task_id;
  }
  if (!imageTaskId) throw new Error('OpenDesign did not return task_id');

  currentGeneration()?.accepted(imageTaskId);
  opts.onProgress?.(18, '已提交云端，正在生成图片...');
  const task = await pollOpenDesignTask(
    `${auth.apiUrl}/api/v1/media/images/tasks/${encodeURIComponent(imageTaskId)}`,
    auth.token,
    180_000,
    opts.signal,
    auth.workspaceId,
    'image',
    undefined,
    opts.onProgress,
  );
  const actualCostUsd = extractUpstreamCostUsd(task);
  currentGeneration()?.recordCharge(actualCostUsd);
  opts.onProgress?.(92, '图片已生成，正在下载...');
  const urls = Array.isArray(task.assets)
    ? task.assets.map((a: any) => a?.url).filter((u: unknown): u is string => typeof u === 'string')
    : [];
  if (!urls.length) throw new Error('OpenDesign image task succeeded without assets');
  invalidateOpenDesignStatusCache(auth.workspaceId);
  return {
    urls,
    taskId: imageTaskId,
    resolution: payload.output?.resolution ?? payload.size,
    ...(actualCostUsd !== undefined ? { actualCostUsd } : {}),
  };
}

function checkVideoImages(
  modelId: string,
  frames: number,
  references: number,
  model?: ModelDescriptor,
  hasVideoInput = false,
) {
  if (frames && references) {
    const conflict = videoFrameReferenceError(`opendesign:${modelId}`, model);
    if (conflict) throw new Error(conflict);
  }
  const limit = model?.capabilities?.maxInputImages;
  if (limit !== undefined && frames + references > limit) {
    throw new Error(`${model?.displayName || modelId} 最多支持 ${limit} 张输入图片，请移除多余图片、关闭角色一致性参考或切换模型。`);
  }
  if (
    references > 0 &&
    !frames &&
    !hasVideoInput &&
    (FIRST_FRAME_RATIO_VIDEO_MODELS.has(modelId) || isLiteModelId(modelId)) &&
    !model?.supportedModes?.includes('reference-to-video')
  ) {
    throw new Error(
      `${model?.displayName || modelId} 不支持「全能参考 / 参考图生视频」，请改用「首帧生视频」或切换至支持全能参考的模型。`,
    );
  }
}

export function buildOpenDesignVideoPayload(
  opts: {
    modelId: string;
    mode?: string;
    prompt: string;
    images?: Array<{ asset_id: string; role: string }>;
    videos?: Array<{ asset_id: string; role: string }>;
    duration?: number;
    resolution?: string;
    aspectRatio?: string;
    generateAudio?: boolean;
  },
  modelDesc?: ModelDescriptor,
): Record<string, unknown> & { resolution?: string; duration?: number } {
  const caps = modelDesc?.capabilities;
  const images = opts.images ?? [];
  const videos = opts.videos ?? [];
  const frameCount = images.filter((img) => img.role === 'first_frame' || img.role === 'last_frame').length;
  checkVideoImages(opts.modelId, frameCount, images.length - frameCount, modelDesc, videos.length > 0);

  let effectiveDuration = opts.duration;
  if (caps?.durations?.length) {
    const allowedDurations = getAllowedDurations(modelDesc);
    if (effectiveDuration !== undefined && !allowedDurations.includes(effectiveDuration)) {
      effectiveDuration = pickClosestDuration(allowedDurations, effectiveDuration, caps.defaultDuration);
    }
  }

  let effectiveResolution = opts.resolution;
  if (caps?.resolutions?.length) {
    const allowedRes = getAllowedResolutions('video', modelDesc);
    if (effectiveResolution) {
      effectiveResolution =
        findResolutionMatch(allowedRes, effectiveResolution) ??
        findResolutionMatch(allowedRes, caps.defaultResolution) ??
        allowedRes[0];
    }
  }

  // AMR /api/v1/media/videos/tasks expects `ratio` (not `aspect_ratio`).
  const isExtension = videos.length > 0 && caps?.supportsOmniReferenceExtend &&
    canonicalizeVideoMode(opts.mode) === 'video-extend';
  const followsFrame = frameCount > 0 && FIRST_FRAME_RATIO_VIDEO_MODELS.has(opts.modelId);
  let effectiveRatio: string | undefined;
  const trimmedAspect = opts.aspectRatio?.trim();
  const supportsAdaptive = Boolean(caps?.aspectRatios?.includes('adaptive'));
  // Keep the Director's cinema frame on the node. For restyle models without
  // that exact ratio, follow the source video instead of forcing a 16:9 default.
  const followsCinemaSource = trimmedAspect === '2.39:1' && videos.length > 0 &&
    canonicalizeVideoMode(opts.mode) === 'video-to-video' && !caps?.aspectRatios?.includes(trimmedAspect);
  if (isExtension || followsFrame || followsCinemaSource || trimmedAspect === 'auto' || trimmedAspect === 'adaptive') {
    effectiveRatio = supportsAdaptive ? 'adaptive' : undefined;
  } else if (trimmedAspect) {
    if (!caps?.aspectRatios?.length || caps.aspectRatios.includes(trimmedAspect)) {
      effectiveRatio = trimmedAspect;
    } else if (caps.defaultAspectRatio && caps.defaultAspectRatio !== 'adaptive') {
      effectiveRatio = caps.defaultAspectRatio;
    }
  }

  // Respect per-model `generate_audio` wire constraints so AMR never rejects valid requests.
  // Models without native audio controls (e.g. kling-4.5-preview) have supportsAudioOutput unset/false
  // and reject `generate_audio: false`.
  let effectiveGenerateAudio: boolean | undefined = opts.generateAudio;
  if (
    NO_AUDIO_PARAM_VIDEO_MODELS.has(opts.modelId) ||
    (modelDesc ? modelDesc.supportsAudioOutput !== true : !NATIVE_AUDIO_VIDEO_MODELS.has(opts.modelId))
  ) {
    effectiveGenerateAudio = undefined;
  } else if (ALWAYS_ON_AUDIO_VIDEO_MODELS.has(opts.modelId) && effectiveGenerateAudio === false) {
    effectiveGenerateAudio = undefined;
  }

  return {
    model: opts.modelId,
    prompt: opts.prompt,
    ...(images.length ? { images } : {}),
    ...(videos.length ? { videos } : {}),
    ...(isExtension ? { omni_reference_task_type: 'extend' } : {}),
    ...(effectiveDuration ? { duration: effectiveDuration } : {}),
    ...(effectiveResolution ? { resolution: effectiveResolution } : {}),
    ...(effectiveRatio ? { ratio: effectiveRatio } : {}),
    ...(effectiveGenerateAudio !== undefined ? { generate_audio: effectiveGenerateAudio } : {}),
  };
}

export function dedupeOpenDesignVideoReferenceImages(opts: {
  image?: string | Buffer;
  lastImage?: string | Buffer;
  referenceImages?: Array<string | Buffer>;
}): Array<string | Buffer> {
  if (!opts.referenceImages?.length) return [];
  const sameInput = (a: string | Buffer | undefined, b: string | Buffer): boolean => {
    if (a === undefined) return false;
    if (typeof a === 'string' && typeof b === 'string') return a === b;
    if (Buffer.isBuffer(a) && Buffer.isBuffer(b)) return a.equals(b);
    return false;
  };
  const deduped: Array<string | Buffer> = [];
  for (const ref of opts.referenceImages) {
    if (sameInput(opts.image, ref) || sameInput(opts.lastImage, ref)) continue;
    if (deduped.some((existing) => sameInput(existing, ref))) continue;
    deduped.push(ref);
  }
  return deduped;
}

type VideoAuth = NonNullable<Awaited<ReturnType<typeof getOpenDesignBearer>>>;
export type VideoReceipt = Pick<VideoOrder, 'taskId' | 'taskUrl' | 'waitTimedOut' | 'workspaceId' | 'accountHash' | 'status' | 'actualCostUsd'> & {
  modelId: string;
  estimatedCostUsd?: number;
};

function videoAccountHash(auth: VideoAuth) {
  return createHash('sha256').update(JSON.stringify([auth.apiUrl, auth.userId ?? auth.email])).digest('hex');
}

function videoCost(task: Record<string, unknown>) {
  return parseFiniteUsd(task.actual_cost_usd) ?? parseFiniteUsd(task.actualCostUsd) ?? extractUpstreamCostUsd(task);
}

async function downloadVideo(taskUrl: string, auth: VideoAuth, signal?: AbortSignal, onRetry?: () => void) {
  return downloadVideoContent(
    `${taskUrl}/content`,
    { Authorization: `Bearer ${auth.token}`, ...buildOpenDesignWorkspaceHeaders(auth.workspaceId) },
    signal,
    onRetry,
    120_000,
    async (res) => {
      if (res.status === 401 || res.status === 402 || res.status === 429) {
        const errText = await res.text().catch(() => '');
        throw new OpenDesignMediaError('video', res.status, errText, auth.workspaceId);
      }
    },
  );
}

export async function recoverOpenDesignVideo(
  order: VideoOrder, scope: GetAccountStatusOptions,
  update: (status: 'succeeded' | 'failed' | 'pending', cost?: number) => Promise<void>,
) {
  const auth = await getOpenDesignBearer(scope);
  if (!auth) throw new VideoRecoveryAccessError(401);
  if (!(auth.userId || auth.email) || auth.workspaceId !== order.workspaceId ||
      videoAccountHash(auth) !== order.accountHash) {
    throw new VideoRecoveryAccessError(403);
  }
  const taskUrl = `${auth.apiUrl}/api/v1/media/videos/tasks/${encodeURIComponent(order.taskId)}`;
  if (order.status === 'pending') {
    const res = await amrFetch(taskUrl, {
      headers: { Authorization: `Bearer ${auth.token}`, ...buildOpenDesignWorkspaceHeaders(auth.workspaceId) },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      if (res.status === 409) {
        const bodyText = await res.text().catch(() => '');
        if (parseUnknownRequestState(bodyText).isUnknownState) return;
      }
      throw new Error(`OpenDesign task poll HTTP ${res.status}`);
    }
    const task = await res.json();
    if (['failed', 'expired', 'cancelled', 'canceled'].includes(task.status)) {
      await update('failed');
      return;
    }
    if (task.status !== 'succeeded') return markPendingVideoOrder(order, task, update);
    invalidateOpenDesignStatusCache();
    await update('succeeded', videoCost(task));
  }
  return downloadVideo(taskUrl, auth);
}

export type BeforeVideoDispatch = (
  submission?: { workspaceId?: string },
  spec?: Partial<VideoSpec>,
) => Promise<void>;

export interface VideoQueueStateEvent {
  status: 'queued' | 'running';
  queueAhead?: number;
  queueReason?: 'video_slot' | 'workflow';
  reason?: 'slot_wait' | 'rate_limited_requeue' | 'accepted' | 'direct';
}

function buildRetryIdempotencyKey(baseKey: string, attempt: number): string {
  if (attempt <= 0) return baseKey;
  const suffix = `:q${attempt}`;
  if (baseKey.length + suffix.length <= 128) return `${baseKey}${suffix}`;
  const digest = createHash('sha256').update(baseKey).digest('hex').slice(0, 16);
  const maxPrefix = Math.max(1, 128 - suffix.length - digest.length - 1);
  return `${baseKey.slice(0, maxPrefix)}-${digest}${suffix}`;
}

export async function generateOpenDesignVideo(opts: OpenDesignVideoOptions): Promise<{ buffers: Buffer[]; taskId: string; actualCostUsd?: number; resolution?: string; duration?: number }> {
  const isExtension = canonicalizeVideoMode(opts.mode) === 'video-extend';
  if (isExtension && !opts.video) {
    throw new Error('OpenDesign video extension requires a source video.');
  }
  const modelId = stripProviderPrefix(opts.model);
  const treatFirstImageAsStyleRef = Boolean(opts.video && !opts.lastImage);
  const uniqueRefs = dedupeOpenDesignVideoReferenceImages(opts);
  const frameCount = Number(Boolean(opts.image) && !treatFirstImageAsStyleRef) + Number(Boolean(opts.lastImage));
  const referenceCount = uniqueRefs.length + Number(Boolean(opts.image) && treatFirstImageAsStyleRef);
  checkVideoImages(modelId, frameCount, referenceCount);
  const scopeOpts: GetAccountStatusOptions | undefined =
    opts.workspaceId || opts.workspaceByUser
      ? { workspaceId: opts.workspaceId, workspaceByUser: opts.workspaceByUser }
      : undefined;
  const initialAuth = await getOpenDesignBearer(scopeOpts, undefined, true);
  if (!initialAuth) throw new MissingProviderCredentialsError('OpenDesign account is not signed in');
  const catalog = await listOpenDesignMediaModels(false, scopeOpts).catch(() => []);
  const modelDesc = catalog.find((m) => m.id === `opendesign:${modelId}`);
  if (isExtension && (!modelDesc || !openDesignModelSupportsRequest(modelDesc, 'video', { mode: opts.mode }))) {
    throw new Error(`Cannot confirm video-extend support for "${modelId}" in the OpenDesign catalog.`);
  }
  checkVideoImages(modelId, frameCount, referenceCount, modelDesc, Boolean(opts.video));
  const baseTaskKey = opts.idempotencyKey?.trim() || randomUUID();
  const queue = opts.videoQueue ?? getOpenDesignVideoQueue();
  const bucketKey = buildOpenDesignVideoQueueKey({
    apiUrl: initialAuth.apiUrl,
    workspaceId: initialAuth.workspaceId,
    accountHash: videoAccountHash(initialAuth),
  });
  const ticket = opts.queueTicket ?? queue.allocateTicket();

  // Without a task ID the gateway cannot be queried here. Keep the guarded
  // receipt pending and never replace this POST with a fresh order.
  const unknownSubmission = (): never => {
    opts.signal?.throwIfAborted();
    throw new VideoSubmissionUnknownError();
  };

  // Lazy one-time reference uploads cached across confirmed 429 re-queues.
  let uploadedScopeKey: string | undefined;
  let uploadedVideos: Array<{ asset_id: string; role: string }> | undefined;
  let uploadedImages: Array<{ asset_id: string; role: string }> | undefined;

  let attempt = 0;
  let graceAttempt = 0;
  let graceStartedAt: number | undefined;
  let preserveLocalReleaseGrace = false;
  let activePermit: VideoQueuePermit | undefined;
  let activeAuth = initialAuth;
  let activePayload: ReturnType<typeof buildOpenDesignVideoPayload> | undefined;
  let activeSpec: Partial<VideoSpec> | undefined;
  let submittedTaskId: string | undefined;
  let recoveredFromUnknown409 = false;

  while (true) {
    let waitedInQueue = false;
    currentGeneration()?.move('queue');
    const permit = await queue.acquire({
      bucketKey,
      ticket,
      maxConcurrency: opts.queueMaxConcurrency,
      preserveLocalReleaseGrace,
      signal: opts.signal,
      queueAbortSignal: opts.queueAbortSignal,
      onEntered: attempt === 0 ? opts.onQueueEntered : undefined,
      onWaiting: (info) => {
        waitedInQueue = true;
        void Promise.resolve(
          opts.onQueueState?.({
            status: 'queued',
            queueAhead: info.aheadCount,
            queueReason: 'video_slot',
            reason: attempt > 0 ? 'rate_limited_requeue' : 'slot_wait',
          }),
        ).catch(() => undefined);
      },
    });
    currentGeneration()?.move('prepare');
    activePermit = permit;

    try {
      opts.signal?.throwIfAborted();
      opts.queueAbortSignal?.throwIfAborted();

      // Re-verify credentials, workspace membership and charge snapshot after any queue wait or retry.
      if (waitedInQueue || attempt > 0) {
        const freshAuth = await getOpenDesignBearer(scopeOpts, undefined, true);
        if (!freshAuth) throw new MissingProviderCredentialsError('OpenDesign account is not signed in');
        activeAuth = freshAuth;
      }

      const currentScopeKey = buildOpenDesignVideoQueueKey({
        apiUrl: activeAuth.apiUrl,
        workspaceId: activeAuth.workspaceId,
        accountHash: videoAccountHash(activeAuth),
      });

      if (!uploadedImages || !uploadedVideos || uploadedScopeKey !== currentScopeKey) {
        const videos: Array<{ asset_id: string; role: string }> = [];
        if (opts.video) {
          const vidId = await uploadOpenDesignReference(
            activeAuth.apiUrl,
            activeAuth.token,
            opts.video,
            opts.signal,
            baseTaskKey,
            'video-ref',
            activeAuth.workspaceId,
            'video',
          );
          videos.push({ asset_id: vidId, role: 'reference' });
        }

        // When an input reference video is supplied without a separate lastImage (V2V stylization, e.g. HappyWan),
        // attach the accompanying image as a style `reference` so it doesn't conflict with video-conditioned motion.
        const images: Array<{ asset_id: string; role: string }> = [];
        if (opts.image) {
          const id = await uploadOpenDesignReference(
            activeAuth.apiUrl,
            activeAuth.token,
            opts.image,
            opts.signal,
            baseTaskKey,
            'first-frame',
            activeAuth.workspaceId,
            'video',
          );
          images.push({ asset_id: id, role: treatFirstImageAsStyleRef ? 'reference' : 'first_frame' });
        }
        if (opts.lastImage) {
          const id = await uploadOpenDesignReference(
            activeAuth.apiUrl,
            activeAuth.token,
            opts.lastImage,
            opts.signal,
            baseTaskKey,
            'last-frame',
            activeAuth.workspaceId,
            'video',
          );
          images.push({ asset_id: id, role: 'last_frame' });
        }
        // Never re-upload first/last frame paths as redundant `reference` entries;
        // workflow executor includes frame paths inside `referenceImagePaths`, which
        // otherwise causes AMR models with max_input_images=2 (e.g. Kling 4.5) to HTTP 400.
        if (uniqueRefs.length) {
          const refIds = await Promise.all(
            uniqueRefs.map((ref, idx) =>
              uploadOpenDesignReference(
                activeAuth.apiUrl,
                activeAuth.token,
                ref,
                opts.signal,
                baseTaskKey,
                `ref-${idx}`,
                activeAuth.workspaceId,
                'video',
              ),
            ),
          );
          for (const id of refIds) {
            images.push({ asset_id: id, role: 'reference' });
          }
        }
        uploadedVideos = videos;
        uploadedImages = images;
        uploadedScopeKey = currentScopeKey;
      }

      const payload = buildOpenDesignVideoPayload(
        {
          modelId,
          mode: opts.mode,
          prompt: opts.prompt,
          images: uploadedImages,
          videos: uploadedVideos,
          duration: opts.duration,
          resolution: opts.resolution,
          aspectRatio: opts.aspectRatio,
          generateAudio: opts.generateAudio,
        },
        modelDesc,
      );
      const spec = { durationSec: payload.duration, resolution: payload.resolution };

      opts.signal?.throwIfAborted();
      opts.queueAbortSignal?.throwIfAborted();
      await opts.beforeDispatch?.({ workspaceId: activeAuth.workspaceId }, spec);
      checkChargeAccount(cachedStatus?.status, activeAuth.workspaceId);

      const postHeaders = {
        Authorization: `Bearer ${activeAuth.token}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': buildRetryIdempotencyKey(baseTaskKey, attempt),
        ...buildOpenDesignWorkspaceHeaders(activeAuth.workspaceId),
      };
      currentGeneration()?.move('submit');
      const submitRes = await amrFetch(`${activeAuth.apiUrl}/api/v1/media/videos/tasks`, {
        method: 'POST',
        headers: postHeaders,
        body: JSON.stringify(payload),
        signal: opts.signal ?? AbortSignal.timeout(90_000),
      }).catch(unknownSubmission);

      currentGeneration()?.response(submitRes.status);
      if (!submitRes.ok) {
        const errText = await submitRes.text().catch(() => '');
        const retryAfterMs = parseRetryAfterMs(submitRes.headers.get('retry-after'));
        const parsed409 = submitRes.status === 409 ? parseUnknownRequestState(errText) : undefined;
        if (parsed409?.isUnknownState) {
          if (parsed409.taskId) {
            submittedTaskId = parsed409.taskId;
            recoveredFromUnknown409 = true;
          } else {
            return unknownSubmission();
          }
        } else if (
          submitRes.status === 429 &&
          mediaLimitCode(errText) === 'video_concurrency_limit_exceeded'
        ) {
          // Confirmed pre-billing concurrency rejection: clear dispatched state synchronously
          // before releasing/re-queueing so cancelling while queued never triggers charge warnings.
          opts.onDispatchRejected?.();
          const graceElapsedMs = graceStartedAt !== undefined ? Date.now() - graceStartedAt : 0;
          const decision = permit.handleConcurrency429({
            retryAfterMs,
            graceAttempt,
            graceElapsedMs,
          });
          activePermit = undefined;
          if (decision.action === 'requeue' && attempt < queue.maxRequeuesPerRequest) {
            currentGeneration()?.requeued();
            attempt += 1;
            if (decision.reason === 'cloud_lag_grace') {
              graceStartedAt ??= Date.now();
              graceAttempt += 1;
            }
            preserveLocalReleaseGrace = decision.preserveLocalReleaseGrace;
            continue;
          }
          throw new OpenDesignMediaError('video', submitRes.status, errText, activeAuth.workspaceId, retryAfterMs);
        } else {
          throw new OpenDesignMediaError('video', submitRes.status, errText, activeAuth.workspaceId, retryAfterMs);
        }
      } else {
        const submitted = await submitRes.json().catch(unknownSubmission) as { task_id?: string };
        if (!submitted?.task_id) return unknownSubmission();
        submittedTaskId = submitted.task_id;
      }

      currentGeneration()?.accepted(submittedTaskId!);
      permit.markAccepted();
      activePayload = payload;
      activeSpec = spec;
      break;
    } catch (err) {
      opts.onTerminalError?.(err);
      if (activePermit === permit) {
        permit.release();
        activePermit = undefined;
      }
      throw err;
    }
  }

  const taskUrl = `${activeAuth.apiUrl}/api/v1/media/videos/tasks/${encodeURIComponent(submittedTaskId!)}`;
  const { origin, pathname } = new URL(taskUrl);
  const receipt = {
    taskId: submittedTaskId!,
    taskUrl: origin + pathname,
    workspaceId: activeAuth.workspaceId,
    accountHash: videoAccountHash(activeAuth),
    modelId: opts.model,
  };
  let task: Record<string, any>;
  try {
    await opts.onReceipt?.({ ...receipt, status: 'pending' }, activeSpec!);
    await opts.onQueueState?.({ status: 'running', reason: 'accepted' });
    opts.onProgress?.(
      15,
      recoveredFromUnknown409
        ? `云端提交状态确认中（${submittedTaskId}），正在自动同步任务结果...`
        : '已提交云端，正在排队生成视频...',
    );
    try {
      task = await pollOpenDesignTask(
        taskUrl,
        activeAuth.token,
        600_000,
        opts.signal,
        activeAuth.workspaceId,
        'video',
        async () => opts.onReceipt?.({ ...receipt, status: 'failed' }, activeSpec!),
        opts.onProgress,
        submittedTaskId, Boolean(opts.recoverableOrder && (activeAuth.userId || activeAuth.email)),
      );
    } catch (err) {
      if (err instanceof VideoPendingError) {
        await opts.onReceipt?.({ ...receipt, status: 'pending', waitTimedOut: err.timedOut || true }, activeSpec!);
      }
      opts.onTerminalError?.(err);
      if (recoveredFromUnknown409 && !opts.signal?.aborted && err instanceof Error && /timed out/i.test(err.message)) {
        throw new Error(
          `Video submission state is still pending confirmation (task ${submittedTaskId}). Saved for recovery without placing a duplicate order — retry or click Recover later. 视频提交状态待确认（任务 ID：${submittedTaskId}），已保存待恢复订单且未重复下单，请稍后重试或点击恢复订单。`,
        );
      }
      throw err;
    }
  } finally {
    // Release workspace concurrency slot as soon as cloud generation settles (before MP4 download).
    activePermit?.release();
    activePermit = undefined;
  }

  invalidateOpenDesignStatusCache(activeAuth.workspaceId);
  const actualCostUsd = videoCost(task);
  currentGeneration()?.recordCharge(actualCostUsd);
  await opts.onReceipt?.({ ...receipt, status: 'succeeded', actualCostUsd }, activeSpec!);
  opts.onProgress?.(92, '视频已生成，正在下载成片...');
  const buf = await downloadVideo(taskUrl, activeAuth, opts.signal,
    () => opts.onProgress?.(92, '视频已生成，正在重新下载原视频，无需重拍…'),
  ).catch(error => {
    if (opts.signal?.aborted || !opts.onReceipt || error instanceof OpenDesignMediaError) throw error;
    const httpMatch = error instanceof Error ? error.message.match(/\bdownload HTTP (\d{3})\b/) : null;
    const suffix = httpMatch ? ` (download HTTP ${httpMatch[1]})` : '';
    throw new Error(`OpenDesign video download failed after generation${suffix}`, { cause: error });
  });
  return {
    buffers: [buf],
    taskId: submittedTaskId!,
    resolution: activePayload!.resolution,
    duration: activePayload!.duration,
    ...(actualCostUsd !== undefined ? { actualCostUsd } : {}),
  };
}

// A partial catalog can describe a valid voice, but it is not enough to start a
// multi-node workflow. Verify the individual schema before any upstream work.
export async function validateOpenDesignSpeechVoice(
  model: ModelDescriptor, requested: string | undefined, options: GetAccountStatusOptions, signal?: AbortSignal,
) {
  const auth = await getOpenDesignBearer(options);
  if (!auth) throw new MissingProviderCredentialsError('OpenDesign account is not signed in');
  const modelId = stripProviderPrefix(model.id);
  const resolved = await loadSpeechModel(auth, modelId, model, signal);
  if (!resolveSpeechVoice(resolved, requested)) missingSpeechVoice(modelId);
}

function missingSpeechVoice(modelId: string): never {
  throw new Error(`OpenDesign ${modelId}: no supported voice selected. Choose a voice for this shot. 请为本镜选择可用音色。`);
}

export async function generateOpenDesignAudio(opts: {
  beforeDispatch?: () => Promise<void>;
  model: string;
  prompt: string;
  voice?: string;
  duration?: number;
  categories?: string[];
  idempotencyKey?: string;
  workspaceId?: string;
  workspaceByUser?: Record<string, string>;
  signal?: AbortSignal;
}): Promise<{ urls: string[]; taskId: string; voiceId?: string; actualCostUsd?: number }> {
  const modelId = stripProviderPrefix(opts.model);
  const cats = (opts.categories ?? []).join(' ').toLowerCase();
  const isSfx = cats.includes('sfx') || modelId.includes('sound-effects') || modelId === 'elevenlabs-sound-v3';
  const isMusic = cats.includes('music') || modelId.includes('music');
  if (!isSfx && !isMusic && !opts.prompt?.trim()) {
    throw new Error('请先填写配音台词后再生成语音（parameters.text 不能为空）。');
  }
  const scopeOpts: GetAccountStatusOptions | undefined =
    opts.workspaceId || opts.workspaceByUser
      ? { workspaceId: opts.workspaceId, workspaceByUser: opts.workspaceByUser }
      : undefined;
  const auth = await getOpenDesignBearer(scopeOpts, undefined, true);
  if (!auth) throw new MissingProviderCredentialsError('OpenDesign account is not signed in');
  const headers = {
    Authorization: `Bearer ${auth.token}`,
    'Content-Type': 'application/json',
    'Idempotency-Key': opts.idempotencyKey?.trim() || randomUUID(),
    ...buildOpenDesignWorkspaceHeaders(auth.workspaceId),
  };
  const endpoint = isSfx
    ? '/api/v1/media/audio/sound-effects'
    : isMusic
      ? '/api/v1/media/audio/music'
      : '/api/v1/media/audio/speech';

  const text = opts.prompt.trim();
  let voice: string | undefined;
  if (!isSfx && !isMusic) {
    if (!text) throw new Error('OpenDesign speech parameters.text must not be empty.');
    const catalog = await listOpenDesignMediaModelsDetailed(false, scopeOpts);
    if (catalog.warning && catalog.status && catalog.status < 500) throw new Error(catalog.warning.message);
    const catalogModel = catalog.warning ? undefined : catalog.models.find(item => item.id === `opendesign:${modelId}`);
    const requested = opts.voice?.trim();
    const catalogDefault = catalogModel?.capabilities?.defaultVoice;
    const canUseDefault = catalogDefault && (!requested || requested === catalogDefault);
    let model = catalogModel;
    if (catalog.warning || (model && !model.capabilities?.voices?.length && !canUseDefault)) {
      model = await loadSpeechModel(auth, modelId, catalogModel, opts.signal);
    }
    voice = resolveSpeechVoice(model, requested, catalogDefault);
    if (!model || !voice) missingSpeechVoice(modelId);
    const max = model.capabilities?.maxTextLength ?? catalogModel?.capabilities?.maxTextLength;
    if (max && Array.from(text).length > max) {
      throw new Error(`OpenDesign ${modelId}: parameters.text exceeds ${max} characters.`);
    }
  }
  const payload = isSfx
    ? { model: modelId, parameters: { text: opts.prompt } }
    : isMusic
      ? {
          model: modelId,
          parameters: {
            prompt: opts.prompt,
            ...(opts.duration ? { music_length_ms: Math.round(opts.duration * 1000) } : {}),
          },
        }
      : {
          model: modelId,
          ...(voice ? { voice } : {}),
          parameters: { text },
        };

  await opts.beforeDispatch?.();
  checkChargeAccount(cachedStatus?.status, auth.workspaceId);
  currentGeneration()?.move('submit');
  const submitRes = await amrFetch(`${auth.apiUrl}${endpoint}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: opts.signal ?? AbortSignal.timeout(90_000),
  });
  currentGeneration()?.response(submitRes.status);
  if (!submitRes.ok) {
    const errText = await submitRes.text().catch(() => '');
    const detail = !isSfx && !isMusic && submitRes.status === 400 && !errText.includes('"issues"')
      ? `${modelId}: check voice and parameters.text. ${errText}` : errText;
    throw new OpenDesignMediaError('audio', submitRes.status, detail, auth.workspaceId);
  }
  const submitted = (await submitRes.json()) as { task_id?: string };
  if (!submitted.task_id) throw new Error('OpenDesign did not return task_id');

  currentGeneration()?.accepted(submitted.task_id);
  const task = await pollOpenDesignTask(
    `${auth.apiUrl}/api/v1/media/audio/tasks/${encodeURIComponent(submitted.task_id)}`,
    auth.token,
    180_000,
    opts.signal,
    auth.workspaceId,
    'audio',
  );
  const actualCostUsd = extractUpstreamCostUsd(task);
  currentGeneration()?.recordCharge(actualCostUsd);
  const urls = Array.isArray(task.assets)
    ? task.assets.map((a: any) => a?.url).filter((u: unknown): u is string => typeof u === 'string')
    : [];
  if (!urls.length) throw new Error('OpenDesign audio task succeeded without assets');
  invalidateOpenDesignStatusCache(auth.workspaceId);
  return {
    urls,
    ...(voice ? { voiceId: voice } : {}),
    taskId: submitted.task_id,
    ...(actualCostUsd !== undefined ? { actualCostUsd } : {}),
  };
}

export interface OpenDesignContentPart {
  type: 'text' | 'image_url';
  text?: string;
  image_url?: { url: string };
}

export interface OpenDesignChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | OpenDesignContentPart[] | null;
  tool_calls?: ChatMessage['tool_calls'];
  tool_call_id?: string;
  name?: string;
}

export async function generateOpenDesignText(
  opts: Omit<CompatibleTextOptions, 'baseUrl' | 'apiKey' | 'redirect' | 'httpError' | 'messages'> & {
    messages: Array<ChatMessage | OpenDesignChatMessage>;
    authorizeText?: (route: import('../agents/text-target.ts').TextRoute) => Promise<void>;
    workspaceId?: string;
    workspaceByUser?: Record<string, string>;
  },
) {
  const scopeOpts: GetAccountStatusOptions | undefined =
    opts.workspaceId || opts.workspaceByUser
      ? { workspaceId: opts.workspaceId, workspaceByUser: opts.workspaceByUser }
      : undefined;
  const { linkBaseUrl, runtimeKey, workspaceId } = await requireLinkProfile(scopeOpts, true);
  await opts.authorizeText?.({
    providerId: 'opendesign-account', baseUrl: linkRoot(linkBaseUrl) + '/v1', apiKey: runtimeKey, workspaceId,
  });
  checkChargeAccount(cachedStatus?.status, workspaceId);
  try {
    const res = await generateCompatibleText({
      ...opts,
      messages: opts.messages as ChatMessage[],
      onReasoningDelta: undefined,
      baseUrl: linkRoot(linkBaseUrl) + '/v1',
      apiKey: runtimeKey,
      headers: {
        ...buildOpenDesignWorkspaceHeaders(workspaceId),
        ...(opts.headers ?? {}),
        ...amrHeaders(linkBaseUrl),
      },
      model: stripProviderPrefix(opts.model),
      redirect: 'error',
      httpError: (status, body) => new LinkError(status, body),
    });
    invalidateOpenDesignStatusCache(workspaceId);
    const { reasoning: _ignoredReasoning, ...safeRes } = res;
    return safeRes;
  } catch (error) {
    if (opts.signal?.aborted || error instanceof LinkError) throw error;
    throw new LinkError();
  }
}
