/**
 * Frontend monetization gate coordinator for OpenGame Studio.
 *
 * Delegates all error classification to `shared/monetization-gate.ts` (SSOT),
 * owns the lightweight modal store, enforces OpenDesign provider scope, and
 * synchronizes local provider/account entitlement caches when a server-side
 * plan or balance refusal reveals stale client state.
 */
import { useSyncExternalStore } from 'react';
import { requiredPlanForResolution } from '../../../../shared/image-resolution-cap';
import type { GenerationJob, Modality } from '../../../../shared/gateway';
import {
  classifyMonetizationGateError,
  type MonetizationGateClassification,
  type MonetizationGateKind,
  type MonetizationGateReason,
} from '../../../../shared/monetization-gate';
import type { EntitlementHookId } from '../../../../tracking/events.ts';
import { buildCloudSubscriptionUrl, getHostedSubscriptionAccount, type HostedSubscriptionAccount } from '../accountOffer';
import type { CloudAccountSummary, CloudWorkspaceSummary } from '../cloudAccountTypes';
import { readGenerationJobErrorCode } from '../../../../shared/failure-card-gate';
import type { V2WorkType } from '../../../../tracking/v2/enums.ts';
import type { Fields } from '../reporting';
import * as trackingV2 from '../trackingV2';
import { notifyProvidersChanged } from '../useProviderDirectory';

export { buildCloudSubscriptionUrl, getHostedSubscriptionAccount, type HostedSubscriptionAccount };
export type { MonetizationGateClassification, MonetizationGateKind, MonetizationGateReason };

export interface MonetizationGateRequest {
  kind: MonetizationGateKind;
  pageName?: NonNullable<Fields<'surface_view'>['page_name']>;
  studioId?: string;
  workType?: V2WorkType;
  modality?: 'image' | 'video' | 'audio' | 'all';
  /** Optional attribution carried from the triggering card/touchpoint so entry_id and hook_id stay unbroken. */
  entryId?: string;
  hookId?: EntitlementHookId;
  gameId?: string;
  templateId?: string;
  hubId?: string;
  skillId?: string;
  subGate?: string;
  placementId?: string;
  /** Optional contextual detail from a failed generation or publish call (never raw stack traces). */
  reason?: MonetizationGateReason;
  /** Uses media-job recovery actions for balance and plan quota errors. */
  mediaFailure?: boolean;
  activeCount?: number;
  limitCount?: number;
  /** Requested high resolution label such as "2K" or "4K" when `kind === 'resolution'`. */
  resolutionLabel?: string;
  /** Minimum plan tier required when `kind === 'plan'` or `reason === 'plan_not_included'`. Defaults to `'plus'`. */
  requiredPlan?: 'go' | 'plus' | 'pro' | 'max' | 'ultra';
  /** Optional explicit plan tier recommendation carried to Pricing/checkout links (e.g. `'plus'`, `'pro'`, `'max'`, `'ultra'`). */
  recommendedPlan?: 'plus' | 'pro' | 'max' | 'ultra';
  /** Optional billing cadence recommendation carried to Pricing/checkout links (e.g. `'monthly'`). */
  billingCycle?: 'monthly' | 'yearly';
  /** Optional callback invoked once after polling detects an upgraded plan or increased balance. */
  onRecovered?: () => void | Promise<unknown>;
}

export type MonetizationGateContext = Pick<
  MonetizationGateRequest,
  'pageName' | 'studioId' | 'workType' | 'modality' | 'entryId' | 'hookId' | 'gameId' | 'templateId' | 'hubId' | 'skillId' | 'subGate' | 'placementId' | 'activeCount' | 'limitCount' | 'onRecovered'
> & {
  /** Route provider ID (e.g. `account`, `opendesign`, `fal`). Non-OpenDesign BYOK providers never open an OpenDesign paywall. */
  provider?: string | null;
};

let currentGate: MonetizationGateRequest | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function defaultGateHookId(kind: MonetizationGateKind): EntitlementHookId {
  switch (kind) {
    case 'plan': return 'studio_free_gate';
    case 'balance': return 'balance_gate_topup';
    case 'resolution': return 'studio_res_gate';
    case 'concurrency': return 'concurrency_gate_upgrade';
  }
}

export function failureCardHookId(gate: Pick<MonetizationGateRequest, 'kind' | 'reason'>): EntitlementHookId {
  if (gate.kind === 'plan') return 'failure_card_tier_upgrade';
  if (gate.kind === 'concurrency') return 'failure_card_concurrency';
  if (gate.kind === 'resolution') return 'studio_res_gate';
  return gate.reason === 'billing_past_due' ? 'failure_card_billing_attention' : 'failure_card_topup';
}

export function resolveGateWorkType(
  gate: Pick<MonetizationGateRequest, 'workType' | 'modality' | 'studioId'> | null | undefined,
): V2WorkType | undefined {
  if (gate?.workType) return gate.workType;
  if (gate?.studioId === 'game') return undefined;
  if (gate?.modality === 'image') return 'design';
  if (gate?.modality === 'video') return 'motion';
  if (gate?.modality === 'audio') return 'other';
  return undefined;
}

export function gateV2Context(
  gate: Pick<MonetizationGateRequest, 'workType' | 'modality' | 'studioId'> | null | undefined,
): { studio: string | undefined; workType?: V2WorkType } {
  const workType = resolveGateWorkType(gate);
  return { studio: gate?.studioId, ...(workType ? { workType } : {}) };
}

/** Broadcasts that local provider catalog and account summary caches should refresh their entitlement state. */
export function notifyEntitlementStateChanged() {
  if (typeof window === 'undefined') return;
  notifyProvidersChanged();
  window.dispatchEvent(new Event('motion:account-changed'));
}

export function subscribeMonetizationGate(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getMonetizationGateSnapshot(): MonetizationGateRequest | null {
  return currentGate;
}

export function useMonetizationGate(): MonetizationGateRequest | null {
  return useSyncExternalStore(subscribeMonetizationGate, getMonetizationGateSnapshot, getMonetizationGateSnapshot);
}

export function openMonetizationGate(request: MonetizationGateRequest) {
  currentGate = request;
  emit();
}

function resolveDefaultGateStudioId(): string {
  try {
    const studio = typeof trackingV2.getV2ActivePageContext === 'function'
      ? trackingV2.getV2ActivePageContext()?.studio
      : undefined;
    if (studio && studio !== 'none') return studio;
  } catch {
    // fail-open: fall back to 'game' when trackingV2 is partially mocked in unit tests.
  }
  return 'game';
}

export function openPlanGate(options: Omit<MonetizationGateRequest, 'kind'> = {}) {
  openMonetizationGate({
    kind: 'plan',
    reason: 'plan_not_included',
    hookId: defaultGateHookId('plan'),
    pageName: 'creative_studio',
    studioId: resolveDefaultGateStudioId(),
    ...options,
  });
}

export function openBalanceGate(options: Omit<MonetizationGateRequest, 'kind'> = {}) {
  openMonetizationGate({ kind: 'balance', pageName: 'creative_studio', studioId: resolveDefaultGateStudioId(), ...options });
}

export function openConcurrencyGate(options: Omit<MonetizationGateRequest, 'kind'> = {}) {
  openMonetizationGate({ kind: 'concurrency', pageName: 'creative_studio', studioId: resolveDefaultGateStudioId(), ...options });
}

export { requiredPlanForResolution };

export function openResolutionGate(options: Omit<MonetizationGateRequest, 'kind'> = {}) {
  const requiredPlan = options.requiredPlan ?? requiredPlanForResolution(options.resolutionLabel);
  openMonetizationGate({
    kind: 'resolution',
    reason: 'high_resolution',
    pageName: 'creative_studio',
    requiredPlan,
    ...options,
  });
}

export function closeMonetizationGate() {
  if (!currentGate) return;
  currentGate = null;
  emit();
}

/**
 * Classifies an API/runtime error into a monetization gate request via `shared/monetization-gate.ts`.
 * Never triggers a paywall for non-OpenDesign BYOK routes, transient 5xx, 401 auth failures, or non-gate codes.
 */
export function detectMonetizationGateFromError(
  error: unknown,
  context: MonetizationGateContext = {},
): MonetizationGateRequest | null {
  const classified = classifyMonetizationGateError(error, { provider: context.provider });
  if (!classified) return null;
  return {
    kind: classified.kind,
    reason: classified.reason,
    pageName: context.pageName ?? 'creative_studio',
    studioId: context.studioId ?? resolveDefaultGateStudioId(),
    ...(classified.kind === 'plan' ? { hookId: defaultGateHookId('plan') } : {}),
    ...(context.workType !== undefined ? { workType: context.workType } : {}),
    ...(context.modality !== undefined ? { modality: context.modality } : {}),
    ...(context.entryId !== undefined ? { entryId: context.entryId } : {}),
    ...(context.hookId !== undefined ? { hookId: context.hookId } : {}),
    ...(context.gameId !== undefined ? { gameId: context.gameId } : {}),
    ...(context.templateId !== undefined ? { templateId: context.templateId } : {}),
    ...(context.hubId !== undefined ? { hubId: context.hubId } : {}),
    ...(context.skillId !== undefined ? { skillId: context.skillId } : {}),
    ...(context.subGate !== undefined ? { subGate: context.subGate } : {}),
    ...(context.placementId !== undefined ? { placementId: context.placementId } : {}),
    ...(context.activeCount !== undefined ? { activeCount: context.activeCount } : {}),
    ...(context.limitCount !== undefined ? { limitCount: context.limitCount } : {}),
    ...(context.onRecovered !== undefined ? { onRecovered: context.onRecovered } : {}),
  };
}

/**
 * Single post-error handler for monetization refusals across Studio surfaces:
 * 1. Classifies the error via the shared SSOT classifier (respecting `context.provider`).
 * 2. Refreshes local provider/account caches on plan or balance refusals so disabled states and inline cards sync immediately.
 * 3. Opens the global MonetizationGateModal (unless `options.openModal === false`, e.g. Remix inline cards or unmounted views).
 */
export function handleMonetizationGateError(
  error: unknown,
  context: MonetizationGateContext = {},
  options: { openModal?: boolean } = {},
): MonetizationGateRequest | null {
  const gate = detectMonetizationGateFromError(error, context);
  if (!gate) return null;
  if (gate.kind === 'plan' || gate.kind === 'balance') {
    notifyEntitlementStateChanged();
  }
  if (options.openModal !== false) {
    openMonetizationGate(gate);
  }
  return gate;
}

export interface WorkspaceBillingNotice {
  /** True when the active workspace is a team workspace and the signed-in user is not its owner. */
  isTeamNonOwner: boolean;
  workspaceName: string | null;
  role: CloudWorkspaceSummary['role'] | null;
}

/**
 * Resolves whether the signed-in user can manage billing directly or must contact the team
 * workspace owner when credits are depleted or billing is past due (ODC-116).
 */
export function resolveWorkspaceBillingNotice(
  account?: CloudAccountSummary | HostedSubscriptionAccount | null,
): WorkspaceBillingNotice {
  const stored = getHostedSubscriptionAccount();
  const ws = (account?.activeWorkspace ?? stored?.activeWorkspace ?? null) as (Partial<CloudWorkspaceSummary> & { workspaceType?: string | null }) | null;
  const workspaces = account?.workspaces ?? stored?.workspaces ?? [];
  const matchedWs = ws
    ? workspaces.find(item => (ws.id && item.id === ws.id) || (ws.externalWorkspaceId && item.externalWorkspaceId === ws.externalWorkspaceId))
    : undefined;
  const workspaceType = ws?.workspaceType ?? matchedWs?.workspaceType ?? null;
  const role = (ws?.role ?? matchedWs?.role ?? null) as CloudWorkspaceSummary['role'] | null;
  const workspaceName = (ws?.name ?? matchedWs?.name)?.trim() || null;
  if (!ws || workspaceType !== 'team') {
    return {
      isTeamNonOwner: false,
      workspaceName,
      role,
    };
  }
  return {
    isTeamNonOwner: role !== null && role !== 'owner',
    workspaceName,
    role,
  };
}

/** Merges live account summary with the hosted fallback snapshot and resolves team billing permissions. */
export function resolveHostedWorkspaceBillingNotice(
  account?: CloudAccountSummary | HostedSubscriptionAccount | null,
) {
  const stored = getHostedSubscriptionAccount();
  const raw = account as CloudAccountSummary | null | undefined;
  const hostedAccount = raw
    ? {
        ...stored,
        ...raw,
        appUserId: raw.appUserId ?? stored?.appUserId,
        activeWorkspace: raw.activeWorkspace ?? stored?.activeWorkspace,
        workspaces: raw.workspaces ?? stored?.workspaces,
        authMode: raw.authMode ?? stored?.authMode,
      }
    : stored;
  const billingNotice = resolveWorkspaceBillingNotice(hostedAccount);
  return { hostedAccount, billingNotice, isTeamNonOwner: billingNotice.isTeamNonOwner };
}
/** Reads an optional `?previewGate=plan|balance|concurrency|resolution` query parameter for QA and PM preview. */
export function readPreviewGateFromSearch(search: string): MonetizationGateRequest | null {
  const param = new URLSearchParams(search).get('previewGate');
  if (param === 'plan') {
    return { kind: 'plan', reason: 'plan_not_included', hookId: defaultGateHookId('plan'), pageName: 'creative_studio', studioId: 'game' };
  }
  if (param === 'balance') {
    return { kind: 'balance', reason: 'insufficient_balance', pageName: 'creative_studio', studioId: 'game' };
  }
  if (param === 'concurrency') {
    return { kind: 'concurrency', reason: 'concurrency_limit', activeCount: 2, limitCount: 2, pageName: 'creative_studio', studioId: 'game' };
  }
  if (param === 'resolution') {
    return { kind: 'resolution', reason: 'high_resolution', resolutionLabel: '4K', pageName: 'creative_studio', studioId: 'design' };
  }
  return null;
}

export function gateTemplateContextExtras(
  activeTpl: { gameId?: string; templateId?: string; hubId?: string; skillId?: string } | null | undefined,
  subGate?: string,
  placementId?: string,
) {
  return {
    ...(activeTpl?.gameId ? { gameId: activeTpl.gameId } : {}),
    ...(activeTpl?.templateId ? { templateId: activeTpl.templateId } : {}),
    ...(activeTpl?.hubId ? { hubId: activeTpl.hubId } : {}),
    ...(activeTpl?.skillId ? { skillId: activeTpl.skillId } : {}),
    ...(subGate ? { subGate } : {}),
    ...(placementId ? { placementId } : {}),
  };
}

export function resolveFailureCardGate(
  job: Pick<GenerationJob, 'state' | 'error' | 'errorCode' | 'result' | 'modality' | 'model'>,
  context: {
    pageName: NonNullable<Fields<'surface_view'>['page_name']>;
    studioId?: string;
    fallbackModality?: Modality;
  },
) {
  if (job.state !== 'failed') return null;
  const modality: Modality =
    job.modality === 'image' || job.modality === 'video' || job.modality === 'audio'
      ? job.modality
      : (context.fallbackModality ?? 'image');
  const code = readGenerationJobErrorCode(job);
  const gate = detectMonetizationGateFromError(
    { code, message: !code || code === 'rate_limited' ? job.error : undefined },
    {
      pageName: context.pageName,
      studioId: context.studioId,
      modality,
      provider: job.model.provider,
    },
  );
  if (!gate) return null;
  return {
    gate,
    modality,
    hookId: gate.reason === 'quota_exceeded' ? ('failure_card_tier_upgrade' as const) : failureCardHookId(gate),
  };
}

export function gateTemplateTrackingIds(
  activeTpl: { gameId?: string; templateId?: string; hubId?: string } | null | undefined,
) {
  return {
    ...(activeTpl?.gameId ? { game_id: activeTpl.gameId } : {}),
    ...(activeTpl?.templateId ? { template_id: activeTpl.templateId } : {}),
    ...(activeTpl?.hubId ? { hub_id: activeTpl.hubId } : {}),
  };
}
