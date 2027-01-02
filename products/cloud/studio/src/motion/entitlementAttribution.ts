import { useCallback, useEffect, useRef, useState } from 'react';
import type { AccountSummary } from '../../../shared/provider-directory';
import {
  buildTemplateAttributionContext,
  isTemplateAttributionExpired,
  parseTemplateAttributionContext,
  TEMPLATE_ATTRIBUTION_STORAGE_KEY,
  type TemplateAttributionContext,
} from '../../../shared/template-attribution';
import { sanitizeV2EntityId } from '../../../tracking/v2/contract.ts';
import type { EntitlementHookId, ProviderSetupEntry } from '../../../tracking/events.ts';
import { getCachedCloudDisklessMode, isCloudDisklessModeProbePending, isKnownCloudGuest, resolvePendingCloudDisklessMode } from '../utils/cloudRuntime';
import type { CloudSummaryApiResponse } from './cloudAccountTypes';
import { normalizeAccountSummary } from './normalizeAccountSummary';
import { gatewayRequest } from './gatewayClient';
import { newTrackingId, reportEntitlementRefresh, settingsEntryFrom, type AttributionModality } from './pageTracking';
import type { Fields } from './reporting';
import { UPGRADE_PLANS_OPENED_EVENT, type UpgradePlansOpenedDetail } from './trackingContext';
import { notifyProvidersChanged } from './useProviderDirectory';
import { safeSessionStorage } from '../utils/safeStorage';

type AttributionKind = 'sign_in' | 'subscription';
export type AttributionContext = {
  studioId?: string;
  modality?: AttributionModality;
  entryFrom?: ProviderSetupEntry;
  gameId?: string;
  templateId?: string;
  hubId?: string;
  skillId?: string;
  subGate?: string;
  placementId?: string;
  campaignId?: string;
};
export type EntryAttribution = {
  hookId: EntitlementHookId;
  entryId: string;
  studioId?: string;
  modality?: AttributionModality;
  entryFrom?: ProviderSetupEntry;
  gameId?: string;
  templateId?: string;
  hubId?: string;
  skillId?: string;
  subGate?: string;
  placementId?: string;
  campaignId?: string;
};
export type ConsumedAttribution = EntryAttribution;
type PendingAttribution = EntryAttribution & { expiresAt: number };
export type ActiveTemplateIds = {
  gameId?: string;
  templateId?: string;
  hubId?: string;
  skillId?: string;
};
const PENDING_TTL_MS = 5 * 60 * 1000;
const RESOURCE_ID_PATTERN = /^[A-Za-z0-9_.-]{1,128}$/;
const PLACEMENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const validResourceId = (value?: string | null) => value && RESOURCE_ID_PATTERN.test(value) ? sanitizeV2EntityId(value) : undefined;
const validPlacementId = (value?: string | null) => value && PLACEMENT_ID_PATTERN.test(value) ? value : undefined;
const pendingByKind = new Map<AttributionKind, PendingAttribution>();
let activeTemplateAttribution: TemplateAttributionContext | null = null;

function writeStoredTemplateAttribution(context: TemplateAttributionContext | null) {
  const storage = safeSessionStorage();
  if (!storage) return;
  try {
    if (!context) {
      storage.removeItem(TEMPLATE_ATTRIBUTION_STORAGE_KEY);
    } else {
      storage.setItem(TEMPLATE_ATTRIBUTION_STORAGE_KEY, JSON.stringify(context));
    }
  } catch {
    // fail-open: keep in-memory attribution when sessionStorage quota or access is blocked
  }
}

function readStoredTemplateAttribution(now = Date.now()): TemplateAttributionContext | null {
  const storage = safeSessionStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(TEMPLATE_ATTRIBUTION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = parseTemplateAttributionContext(JSON.parse(raw), now);
    if (!parsed) {
      storage.removeItem(TEMPLATE_ATTRIBUTION_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    // fail-open: ignore malformed or unreadable sessionStorage attribution payload
    return null;
  }
}

/**
 * Remembers the most recently engaged Game, Motion template, Model Hub, or Skill so
 * multi-hop upgrades preserve its origin across navigation and reloads (24h TTL).
 */
export function rememberActiveTemplateAttribution(context: {
  gameId?: string;
  templateId?: string;
  hubId?: string;
  skillId?: string;
  hookOrigin?: string;
}) {
  const built = buildTemplateAttributionContext({
    gameId: validResourceId(context.gameId),
    templateId: validResourceId(context.templateId),
    hubId: validResourceId(context.hubId),
    skillId: validResourceId(context.skillId),
    hookOrigin: validResourceId(context.hookOrigin),
  });
  if (!built) return;
  activeTemplateAttribution = built;
  writeStoredTemplateAttribution(built);
}

/** Reads the full non-expired TemplateAttributionContext (memory + sessionStorage, 24h TTL). */
export function readActiveTemplateAttributionContext(now = Date.now()): TemplateAttributionContext | null {
  if (activeTemplateAttribution) {
    if (isTemplateAttributionExpired(activeTemplateAttribution, now)) {
      activeTemplateAttribution = null;
      writeStoredTemplateAttribution(null);
      return null;
    }
    return { ...activeTemplateAttribution };
  }
  const restored = readStoredTemplateAttribution(now);
  if (restored) {
    activeTemplateAttribution = restored;
    return { ...restored };
  }
  return null;
}

/** Reads the most recent non-expired template, game, hub, or skill attribution IDs, if any. */
export function readActiveTemplateAttribution(now = Date.now()): ActiveTemplateIds | null {
  const ctx = readActiveTemplateAttributionContext(now);
  if (!ctx) return null;
  return {
    ...(ctx.gameId ? { gameId: ctx.gameId } : {}),
    ...(ctx.templateId ? { templateId: ctx.templateId } : {}),
    ...(ctx.hubId ? { hubId: ctx.hubId } : {}),
    ...(ctx.skillId ? { skillId: ctx.skillId } : {}),
  };
}

/** Resolves explicit template/hub/skill attribution before falling back to the active session context. */
export function resolveTemplateAttribution(
  context?: Pick<AttributionContext, 'gameId' | 'templateId' | 'hubId' | 'skillId'> | null,
): ActiveTemplateIds | null {
  const gameId = validResourceId(context?.gameId);
  const templateId = validResourceId(context?.templateId);
  const hubId = validResourceId(context?.hubId);
  const skillId = validResourceId(context?.skillId);
  if (gameId || templateId || hubId || skillId) {
    return {
      ...(gameId ? { gameId } : {}),
      ...(templateId ? { templateId } : {}),
      ...(hubId ? { hubId } : {}),
      ...(skillId ? { skillId } : {}),
    };
  }
  return readActiveTemplateAttribution();
}

export function templateTrackingIds(context?: Pick<AttributionContext, 'gameId' | 'templateId' | 'hubId' | 'skillId'> | null) {
  const attribution = resolveTemplateAttribution(context);
  return { work_id: attribution?.gameId, template_id: attribution?.templateId };
}

let lastSignedInIdentity: string | null = null;

export function syncAccountAttributionBoundary(value: AccountSummary) {
  const next = value.state === 'signed-in'
    ? (value.user?.email?.trim().toLowerCase() || value.user?.name?.trim() || '__signed_in__')
    : null;
  if (lastSignedInIdentity !== null && next !== lastSignedInIdentity) {
    clearActiveTemplateAttribution();
  }
  lastSignedInIdentity = next;
}

/** Clears remembered template attribution in memory and sessionStorage (anti-pollution guard). */
export function clearActiveTemplateAttribution() {
  activeTemplateAttribution = null;
  writeStoredTemplateAttribution(null);
}

/**
 * Synchronizes active template attribution when creating or switching projects:
 * keeps template origin for template-derived projects and clears immediately for blank/unrelated projects.
 */
export function syncTemplateAttributionForProject(
  project?: { templateId?: string | null; gameId?: string | null; remixOf?: string | null; hookOrigin?: string | null } | null,
) {
  const templateId = validResourceId(project?.templateId ?? project?.remixOf);
  const gameId = validResourceId(project?.gameId);
  if (templateId || gameId) {
    rememberActiveTemplateAttribution({
      ...(templateId ? { templateId } : {}),
      ...(gameId ? { gameId } : {}),
      ...(project?.hookOrigin ? { hookOrigin: project.hookOrigin } : {}),
    });
    return;
  }
  clearActiveTemplateAttribution();
}

/** Carries a touchpoint's hook_id, entry_id and scene context across in-app navigation into Settings sign-in or subscription POST. */
export function setPendingAttribution(
  kind: AttributionKind,
  hookId: EntitlementHookId,
  entryId: string,
  context?: AttributionContext,
) {
  const gameId = validResourceId(context?.gameId);
  const templateId = validResourceId(context?.templateId);
  const hubId = validResourceId(context?.hubId);
  const skillId = validResourceId(context?.skillId);
  const subGate = validResourceId(context?.subGate);
  const placementId = validPlacementId(context?.placementId);
  const campaignId = validResourceId(context?.campaignId);
  pendingByKind.set(kind, {
    hookId,
    entryId,
    ...(context?.studioId ? { studioId: context.studioId } : {}),
    ...(context?.modality ? { modality: context.modality } : {}),
    ...(context?.entryFrom ? { entryFrom: context.entryFrom } : {}),
    ...(gameId ? { gameId } : {}),
    ...(templateId ? { templateId } : {}),
    ...(hubId ? { hubId } : {}),
    ...(skillId ? { skillId } : {}),
    ...(subGate ? { subGate } : {}),
    ...(placementId ? { placementId } : {}),
    ...(campaignId ? { campaignId } : {}),
    expiresAt: Date.now() + PENDING_TTL_MS,
  });
}

function toEntryAttribution(entry: PendingAttribution): EntryAttribution {
  return {
    hookId: entry.hookId,
    entryId: entry.entryId,
    ...(entry.studioId ? { studioId: entry.studioId } : {}),
    ...(entry.modality ? { modality: entry.modality } : {}),
    ...(entry.entryFrom ? { entryFrom: entry.entryFrom } : {}),
    ...(entry.gameId ? { gameId: entry.gameId } : {}),
    ...(entry.templateId ? { templateId: entry.templateId } : {}),
    ...(entry.hubId ? { hubId: entry.hubId } : {}),
    ...(entry.skillId ? { skillId: entry.skillId } : {}),
    ...(entry.subGate ? { subGate: entry.subGate } : {}),
    ...(entry.placementId ? { placementId: entry.placementId } : {}),
    ...(entry.campaignId ? { campaignId: entry.campaignId } : {}),
  };
}

export function peekPendingAttribution(kind: AttributionKind): EntryAttribution | null {
  const entry = pendingByKind.get(kind);
  if (!entry || entry.expiresAt <= Date.now()) return null;
  return toEntryAttribution(entry);
}

export function consumePendingAttribution(
  kind: AttributionKind,
  fallbackHookId: EntitlementHookId,
  fallbackEntryId?: string,
): EntryAttribution {
  const entry = pendingByKind.get(kind);
  pendingByKind.delete(kind);
  if (entry && entry.expiresAt > Date.now()) return toEntryAttribution(entry);
  return { hookId: fallbackHookId, entryId: fallbackEntryId || newTrackingId() };
}

export function resolveSettingsAttribution(attribution: EntryAttribution): EntryAttribution {
  const entryFrom = attribution.entryFrom ?? settingsEntryFrom();
  const studioId = attribution.studioId ?? (
    entryFrom === 'agent_game_publish_signed_out'
      ? 'game'
      : entryFrom === 'agent_design_deploy_signed_out'
        ? 'design'
        : undefined
  );
  const placementId = validPlacementId(attribution.placementId);
  const hasExplicitTemplateContext = Boolean(
    validResourceId(attribution.gameId)
    || validResourceId(attribution.templateId)
    || validResourceId(attribution.hubId)
    || validResourceId(attribution.skillId),
  );
  // Skip sessionStorage active template fallback when an explicit placementId (e.g. MCP recovery) is supplied.
  const { gameId, templateId, hubId, skillId } =
    placementId && !hasExplicitTemplateContext ? {} : (resolveTemplateAttribution(attribution) ?? {});
  return {
    hookId: attribution.hookId,
    entryId: attribution.entryId,
    ...(studioId ? { studioId } : {}),
    ...(attribution.modality ? { modality: attribution.modality } : {}),
    ...(entryFrom ? { entryFrom } : {}),
    ...(gameId ? { gameId } : {}),
    ...(templateId ? { templateId } : {}),
    ...(hubId ? { hubId } : {}),
    ...(skillId ? { skillId } : {}),
    ...(attribution.subGate ? { subGate: attribution.subGate } : {}),
    ...(placementId ? { placementId } : {}),
    ...(attribution.campaignId ? { campaignId: attribution.campaignId } : {}),
  };
}

/** Normalized plan name only when the account is signed in and billing data is readable. */
export function readAccountPlan(summary: AccountSummary | null | undefined): string | undefined {
  return summary?.state === 'signed-in' && !summary.billingUnavailable
    ? summary.plan?.trim().toLowerCase() || undefined
    : undefined;
}

export function evaluateEntitlementRefresh(
  prevPlan: string | undefined,
  updated: AccountSummary | null | undefined,
): { billingOk: boolean; planChanged: boolean } {
  const billingOk = Boolean(updated && updated.state === 'signed-in' && !updated.billingUnavailable);
  const nextPlan = readAccountPlan(updated);
  const planChanged = Boolean(billingOk && prevPlan && nextPlan && nextPlan !== prevPlan);
  return { billingOk, planChanged };
}

async function readCheckoutAccount(refresh: boolean): Promise<AccountSummary | undefined> {
  const cloud = getCachedCloudDisklessMode()
    || (isCloudDisklessModeProbePending() && await resolvePendingCloudDisklessMode());
  if (!cloud) return gatewayRequest<AccountSummary>(refresh ? 'settings/account?refresh=true' : 'settings/account');
  if (isKnownCloudGuest()) return undefined;
  const raw = await gatewayRequest<CloudSummaryApiResponse>(refresh ? 'account/summary?refresh=true' : 'account/summary');
  return normalizeAccountSummary(raw);
}

export function captureCurrentPlan(): Promise<string | undefined> {
  return readCheckoutAccount(false)
    .then(summary => readAccountPlan(summary))
    .catch(() => undefined);
}

/** Shared post-checkout account refresh and attribution reporting. */
export function refreshEntitlementAfterCheckout(
  trackingPage: NonNullable<Fields<'entitlement_refresh_result'>['page_name']>,
  hookId: EntitlementHookId,
  entryId: string,
  prevPlanPromise: Promise<string | undefined> = Promise.resolve(undefined),
  onError?: (message: string) => void,
  context?: AttributionContext,
): Promise<void> {
  const extra = {
    ...(context?.studioId ? { studio_id: context.studioId } : {}),
    ...(context?.modality ? { modality: context.modality } : {}),
    ...(context?.entryFrom ? { entry_from: context.entryFrom } : {}),
  };
  return Promise.all([prevPlanPromise, readCheckoutAccount(true)])
    .then(([prevPlan, updated]) => {
      const { billingOk, planChanged } = evaluateEntitlementRefresh(prevPlan, updated);
      reportEntitlementRefresh(trackingPage, hookId, entryId, billingOk ? 'success' : 'failure', planChanged, extra);
      if (billingOk) {
        notifyProvidersChanged();
        window.dispatchEvent(new Event('motion:account-changed'));
      }
    })
    .catch((error: unknown) => {
      reportEntitlementRefresh(trackingPage, hookId, entryId, 'failure', false, extra);
      if (onError) onError(error instanceof Error ? error.message : String(error));
    });
}

type TrackingPageName = NonNullable<Fields<'entitlement_refresh_result'>['page_name']>;

const checkoutReturnListeners = new Set<() => void>();
let checkoutReturnAttached = false;

function handleSharedCheckoutReturn(): void {
  for (const listener of Array.from(checkoutReturnListeners)) {
    try {
      listener();
    } catch {
      // fail-open: isolate independent checkout return trackers
    }
  }
}

function subscribeCheckoutReturn(listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  checkoutReturnListeners.add(listener);
  if (!checkoutReturnAttached) {
    checkoutReturnAttached = true;
    window.addEventListener('focus', handleSharedCheckoutReturn);
    document.addEventListener('visibilitychange', handleSharedCheckoutReturn);
  }
  return () => {
    checkoutReturnListeners.delete(listener);
    if (checkoutReturnListeners.size === 0 && checkoutReturnAttached) {
      checkoutReturnAttached = false;
      window.removeEventListener('focus', handleSharedCheckoutReturn);
      document.removeEventListener('visibilitychange', handleSharedCheckoutReturn);
    }
  };
}

const upgradePlansOpenedListeners = new Set<(event: Event) => void>();
let upgradePlansOpenedAttached = false;

function handleSharedUpgradePlansOpened(event: Event): void {
  for (const listener of Array.from(upgradePlansOpenedListeners)) {
    try {
      listener(event);
    } catch {
      // fail-open: isolate independent upgrade plans listeners
    }
  }
}

function subscribeUpgradePlansOpened(listener: (event: Event) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  upgradePlansOpenedListeners.add(listener);
  if (!upgradePlansOpenedAttached) {
    upgradePlansOpenedAttached = true;
    window.addEventListener(UPGRADE_PLANS_OPENED_EVENT, handleSharedUpgradePlansOpened);
  }
  return () => {
    upgradePlansOpenedListeners.delete(listener);
    if (upgradePlansOpenedListeners.size === 0 && upgradePlansOpenedAttached) {
      upgradePlansOpenedAttached = false;
      window.removeEventListener(UPGRADE_PLANS_OPENED_EVENT, handleSharedUpgradePlansOpened);
    }
  };
}

/**
 * Arms one checkout return for a single touchpoint entry.
 *
 * State stays local to the hook call, so unmounting an entry (or hiding it inside a React
 * `<Activity mode="hidden">` boundary along with its effects) cannot leave a stale refresh behind for
 * another entry or a later test. A parent that stays mounted across route switches owns the listener
 * for a child that lives inside `<Activity>`; the child then defers to it with `{ enabled: false }`
 * instead of attaching a second listener for the same hook.
 */
export function useCheckoutReturnRefresh(
  trackingPage: TrackingPageName,
  hookId: EntitlementHookId,
  context?: AttributionContext,
  options?: { enabled?: boolean },
) {
  const enabled = options?.enabled ?? true;
  // A checkout started while enabled is still followed to its return after the entry hides (e.g. the campaign ends).
  const [armed, setArmed] = useState(false);
  const pendingRef = useRef<{
    entryId: string;
    trackingPage: TrackingPageName;
    prevPlanPromise?: Promise<string | undefined>;
  } | undefined>(undefined);
  const returnUnsubRef = useRef<(() => void) | null>(null);
  const mountedRef = useRef(true);
  const studioId = context?.studioId;
  const modality = context?.modality;
  const entryFrom = context?.entryFrom;
  const onReturnRef = useRef<() => void>(() => {});
  const disarmReturn = useCallback(() => {
    returnUnsubRef.current?.();
    returnUnsubRef.current = null;
  }, []);
  const armReturn = useCallback(() => {
    if (!mountedRef.current || returnUnsubRef.current) return;
    returnUnsubRef.current = subscribeCheckoutReturn(() => onReturnRef.current());
  }, []);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      disarmReturn();
    };
  }, [disarmReturn]);

  onReturnRef.current = () => {
    const pending = pendingRef.current;
    if (!pending?.prevPlanPromise || document.visibilityState !== 'visible') return;
    const { prevPlanPromise } = pending;
    pending.prevPlanPromise = undefined;
    disarmReturn();
    const refreshContext: AttributionContext = {
      ...(studioId ? { studioId } : {}),
      ...(modality ? { modality } : {}),
      ...(entryFrom ? { entryFrom } : {}),
    };
    void refreshEntitlementAfterCheckout(pending.trackingPage, hookId, pending.entryId, prevPlanPromise, undefined, refreshContext);
  };

  useEffect(() => {
    if (!enabled && !armed) {
      disarmReturn();
      return;
    }
    let effectActive = true;
    if (pendingRef.current?.prevPlanPromise) {
      armReturn();
    }
    // A guest's upgrade click opens the plans dialog only after sign-in; returning from the sign-in page spent the
    // pending refresh, so the dialog opening arms it again. One entry claims the event when several share a hook.
    const onPlansOpened = (event: Event) => {
      const detail = (event as CustomEvent<UpgradePlansOpenedDetail>).detail;
      if (!detail || detail.claimed || detail.hookId !== hookId) return;
      const owns = pendingRef.current?.entryId === detail.entryId;
      if (!enabled && !owns) return;
      const claim = () => {
        if (!effectActive || !mountedRef.current || detail.claimed) return;
        detail.claimed = true;
        const previous = pendingRef.current;
        pendingRef.current = {
          entryId: detail.entryId,
          trackingPage: previous?.entryId === detail.entryId ? previous.trackingPage : trackingPage,
          prevPlanPromise: captureCurrentPlan(),
        };
        armReturn();
        setArmed(true);
      };
      // The entry that holds this click takes it at once. Otherwise entries sharing a hook (the header banner and the
      // game feed banner) differ by studio: the clicked studio's entry next, an entry with no studio of its own last.
      if (owns) claim();
      else if (studioId && detail.studioId) { if (studioId === detail.studioId) queueMicrotask(claim); }
      else queueMicrotask(() => queueMicrotask(claim));
    };
    const unsubscribePlansOpened = subscribeUpgradePlansOpened(onPlansOpened);
    return () => {
      effectActive = false;
      unsubscribePlansOpened();
      disarmReturn();
    };
  }, [enabled, armed, trackingPage, hookId, studioId, modality, entryFrom, armReturn, disarmReturn]);

  return useCallback((entryId: string) => {
    if (!enabled || !mountedRef.current) return;
    pendingRef.current = { entryId, trackingPage, prevPlanPromise: captureCurrentPlan() };
    armReturn();
    setArmed(true);
  }, [enabled, trackingPage, armReturn]);
}
