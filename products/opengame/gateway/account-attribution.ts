import {
  attributedEntryId,
  buildPlacementId,
  cleanBillingUrl,
  currentProductId,
  directAttributedBillingUrl,
  type MonetizationModality,
} from '../shared/product-identity.ts';
import { toPlacementContext } from '../shared/template-attribution.ts';
import {
  entitlementHookIds,
  providerSetupEntries,
  type EntitlementHookId,
  type ProviderSetupEntry,
} from '../tracking/events.ts';
import type { HostContext } from '../tracking/host.ts';

export type AccountAttribution = {
  hookId?: unknown;
  entryId?: unknown;
  studioId?: unknown;
  modality?: unknown;
  entryFrom?: unknown;
  gameId?: unknown;
  templateId?: unknown;
  hubId?: unknown;
  skillId?: unknown;
  subGate?: unknown;
  placementId?: unknown;
  campaignId?: unknown;
  billing?: unknown;
  recommendedPlan?: unknown;
  billingCycle?: unknown;
  hostContext?: HostContext;
};

export type MonetizationLinkOptions = {
  telemetryEnabled?: boolean;
  channel?: 'mcp_stdio' | 'mcp_http';
  host?: string;
  touchpoint?: string;
  studioId?: string;
  modality?: MonetizationModality;
  templateId?: string;
  gameId?: string;
  hubId?: string;
  skillId?: string;
  subGate?: string;
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const placementStudioId = /^[A-Za-z0-9]+(?:[_-][A-Za-z0-9]+)*$/;
const entityIdPattern = /^[A-Za-z0-9_.-]{1,128}$/;
const placementIdPattern = /^[A-Za-z0-9_-]{1,128}$/;

export const validHookId = (value: unknown): EntitlementHookId | undefined =>
  typeof value === 'string' && (entitlementHookIds as readonly string[]).includes(value)
    ? (value as EntitlementHookId)
    : undefined;

export const validEntryId = (value: unknown): string | undefined =>
  typeof value === 'string' && uuidPattern.test(value) ? value : undefined;

export const validStudioId = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length <= 64 && placementStudioId.test(value) ? value : undefined;

export const validModality = (value: unknown): MonetizationModality | undefined =>
  typeof value === 'string' && (['image', 'video', 'audio', 'all'] as const).includes(value as MonetizationModality)
    ? (value as MonetizationModality)
    : undefined;

export const validEntryFrom = (value: unknown): ProviderSetupEntry | undefined =>
  typeof value === 'string' && (providerSetupEntries as readonly string[]).includes(value)
    ? (value as ProviderSetupEntry)
    : undefined;

export const validEntityId = (value: unknown): string | undefined =>
  typeof value === 'string' && entityIdPattern.test(value) ? value : undefined;

export const validPlacementId = (value: unknown): string | undefined =>
  typeof value === 'string' && placementIdPattern.test(value) ? value : undefined;

const validBillingMode = (value: unknown): 'plan' | 'recharge' | undefined =>
  value === 'plan' || value === 'recharge' ? value : undefined;

const validRecommendedPlan = (value: unknown): 'plus' | 'pro' | 'max' | 'ultra' | undefined =>
  value === 'plus' || value === 'pro' || value === 'max' || value === 'ultra' ? value : undefined;

const validBillingCycle = (value: unknown): 'monthly' | 'yearly' | undefined =>
  value === 'monthly' || value === 'yearly' ? value : undefined;

export function pickAccountAttribution(raw: unknown): {
  loginAttribution: AccountAttribution;
  subscriptionAttribution: AccountAttribution;
  trackingContext?: unknown;
} {
  const body = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const loginAttribution: AccountAttribution = {
    hookId: body.hookId,
    entryId: body.entryId,
    studioId: body.studioId,
    modality: body.modality,
    entryFrom: body.entryFrom,
    gameId: body.gameId,
    templateId: body.templateId,
    hubId: body.hubId,
    skillId: body.skillId,
    subGate: body.subGate,
    placementId: body.placementId,
    campaignId: body.campaignId,
  };
  return {
    loginAttribution,
    subscriptionAttribution: {
      ...loginAttribution,
      billing: body.billing,
      recommendedPlan: body.recommendedPlan,
      billingCycle: body.billingCycle,
    },
    trackingContext: body.trackingContext,
  };
}

/**
 * Console billing attribution shared by Settings subscription links.
 * Uses the 4D `od_*` protocol with optional 5th/6th placement segments and no `utm_*` params.
 */
export function consoleAttributionParams(entryId: string, attribution?: AccountAttribution): Record<string, string> {
  const hookId = validHookId(attribution?.hookId) ?? 'settings_subscription';
  const studioId = validStudioId(attribution?.studioId) ?? 'settings';
  const modality = validModality(attribution?.modality) ?? 'all';
  const billing = validBillingMode(attribution?.billing) ?? 'plan';
  const recommendedPlan = validRecommendedPlan(attribution?.recommendedPlan);
  const billingCycle = validBillingCycle(attribution?.billingCycle);
  const gameId = validEntityId(attribution?.gameId);
  const templateId = validEntityId(attribution?.templateId);
  const hubId = validEntityId(attribution?.hubId);
  const skillId = validEntityId(attribution?.skillId);
  const subGate = validEntityId(attribution?.subGate);
  const campaignId = validEntityId(attribution?.campaignId);
  const placementId =
    validPlacementId(attribution?.placementId) ??
    buildPlacementId('gui', 'studio', studioId, modality, toPlacementContext({ gameId, templateId, hubId, skillId, subGate }));
  return {
    billing,
    od_origin: currentProductId(),
    od_entry_source: hookId,
    od_entry_id: attributedEntryId(entryId),
    od_entry_at: new Date().toISOString(),
    od_placement_id: placementId,
    ...(recommendedPlan ? { plan: recommendedPlan, plan_id: recommendedPlan } : {}),
    ...(billingCycle ? { interval: billingCycle, billing_interval: billingCycle, billing_cycle: billingCycle } : {}),
    ...(campaignId ? { od_campaign_id: campaignId } : {}),
    ...(gameId ? { game_id: gameId } : {}),
    ...(templateId ? { template_id: templateId } : {}),
    ...(hubId ? { hub_id: hubId } : {}),
  };
}

export function buildDirectMcpBillingLink(
  target: 'p' | 'r',
  defaultTouchpoint: string,
  entryId: string,
  options: MonetizationLinkOptions = {},
): { url: string } {
  if (options.telemetryEnabled === false) {
    return { url: cleanBillingUrl(target) };
  }
  return {
    url: directAttributedBillingUrl({
      target,
      entryId,
      product: currentProductId(),
      channel: options.channel ?? 'mcp_stdio',
      host: options.host ?? 'unknown',
      touchpoint: options.touchpoint ?? defaultTouchpoint,
      studioId: options.studioId ?? 'unknown',
      modality: options.modality ?? 'all',
      ...(options.templateId ? { templateId: options.templateId } : {}),
      ...(options.gameId ? { gameId: options.gameId } : {}),
      ...(options.hubId ? { hubId: options.hubId } : {}),
      ...(options.skillId ? { skillId: options.skillId } : {}),
      ...(options.subGate ? { subGate: options.subGate } : {}),
    }),
  };
}
