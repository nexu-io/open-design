import { useGameBillingAvailable } from '../account/runtime.ts';
import { useEffect, useState } from 'react';
import type { CampaignEntrySource } from '../../../../../studio/src/motion/campaignAttribution.ts';
import { getGameHost } from '../binding.ts';
import { gameAccount } from '../account/index.ts';
import type { GameAccount } from '../account/session.ts';

// Keep the tracking identifier without evaluating Studio's campaign and popup code.
export const YEAR_END_CAMPAIGN = "year_end_2026";

export type Source = CampaignEntrySource | 'header_pricing' | 'publish_unlisted';

function hookFor(source: Source) {
  if (source.endsWith('header_pricing')) return 'header_pricing';
  if (source === 'publish_unlisted' || source.endsWith('_publish_unlisted')) return 'game_publish_unlisted_upgrade';
  if (source.endsWith('_agent_upgrade')) return 'studio_free_gate';
  if (source === 'balance_gate') return 'failure_card_topup';
  throw new Error('Unsupported upgrade entry');
}

type Template = { gameId?: string; templateId?: string; hubId?: string; skillId?: string; hookOrigin?: string };
type Context = Template & { hookId?: string; studioId?: string; modality?: 'image' | 'video' | 'audio' | 'all'; subGate?: string };
const TEMPLATE_TTL_MS = 24 * 60 * 60 * 1000;
const templates = new WeakMap<GameAccount, Template & { epoch: number; expires: number }>();
const validId = (id?: string | null) => (id && /^[A-Za-z0-9_.-]{1,128}$/.test(id) ? id : undefined);

export function rememberActiveTemplateAttribution({ gameId, templateId, hubId, skillId }: Template) {
  const next: Template = {
    ...(validId(gameId) ? { gameId: validId(gameId) } : {}),
    ...(validId(templateId) ? { templateId: validId(templateId) } : {}),
    ...(validId(hubId) ? { hubId: validId(hubId) } : {}),
    ...(validId(skillId) ? { skillId: validId(skillId) } : {}),
  };
  if (!next.gameId && !next.templateId && !next.hubId && !next.skillId) return;
  const account = gameAccount();
  templates.set(account, { ...next, epoch: account.epoch(), expires: Date.now() + TEMPLATE_TTL_MS });
}

export function clearActiveTemplateAttribution() {
  templates.delete(gameAccount());
}

export function syncTemplateAttributionForProject(
  project?: { templateId?: string | null; gameId?: string | null; remixOf?: string | null; hookOrigin?: string | null } | null,
) {
  const templateId = validId(project?.templateId ?? project?.remixOf);
  const gameId = validId(project?.gameId);
  if (templateId || gameId) {
    rememberActiveTemplateAttribution({
      ...(templateId ? { templateId } : {}),
      ...(gameId ? { gameId } : {}),
    });
    return;
  }
  clearActiveTemplateAttribution();
}

export function resolveTemplateAttribution(context?: Pick<Template, 'gameId' | 'templateId' | 'hubId' | 'skillId'> | null): Template | null {
  const explicit: Template = {
    ...(validId(context?.gameId) ? { gameId: validId(context?.gameId) } : {}),
    ...(validId(context?.templateId) ? { templateId: validId(context?.templateId) } : {}),
    ...(validId(context?.hubId) ? { hubId: validId(context?.hubId) } : {}),
    ...(validId(context?.skillId) ? { skillId: validId(context?.skillId) } : {}),
  };
  if (explicit.gameId || explicit.templateId || explicit.hubId || explicit.skillId) return explicit;
  const account = gameAccount();
  const recent = templates.get(account);
  if (!recent || recent.epoch !== account.epoch() || recent.expires <= Date.now()) return null;
  return {
    ...(recent.gameId ? { gameId: recent.gameId } : {}),
    ...(recent.templateId ? { templateId: recent.templateId } : {}),
    ...(recent.hubId ? { hubId: recent.hubId } : {}),
    ...(recent.skillId ? { skillId: recent.skillId } : {}),
  };
}

export function templateTrackingIds(context?: Pick<Template, 'gameId' | 'templateId' | 'hubId' | 'skillId'> | null) {
  const attribution = resolveTemplateAttribution(context);
  return { work_id: attribution?.gameId, template_id: attribution?.templateId };
}

export function campaignPlansAttribution(source: Source, entryId: string, context: Context = {}) {
  const resolved = resolveTemplateAttribution(context);
  return {
    hookId: context.hookId ?? hookFor(source),
    entryId, studioId: context.studioId ?? 'game', modality: context.modality ?? 'all',
    gameId: context.gameId ?? resolved?.gameId, templateId: context.templateId ?? resolved?.templateId,
    ...(context.hubId ?? resolved?.hubId ? { hubId: context.hubId ?? resolved?.hubId } : {}),
    ...(context.skillId ?? resolved?.skillId ? { skillId: context.skillId ?? resolved?.skillId } : {}),
    ...(context.subGate ? { subGate: context.subGate } : {}),
    placement: source,
  };
}

export const newCampaignEntryId = () => crypto.randomUUID();
// The shell assigns the product name. Keep the original header touchpoint.
export const productCampaignSource = (kind: 'header_pricing') => kind;
export const publishUnlistedSource: Source = 'publish_unlisted';

// Legacy anchors read entry_id back on retry. Keep the href inside the product and
// let routeUpgradeClick pass the actual destination decision to the shell.
export function campaignPricingUrl(_locale: string, _source: Source, entryId: string) {
  const url = new URL(getGameHost().route.current());
  url.searchParams.set('entry_id', entryId);
  return url.href;
}

export const campaignPricingHref = campaignPricingUrl;
export function campaignRechargeUrl(source: Source, entryId: string) {
  return campaignPricingUrl('en', source, entryId);
}
export const pricingLinkTargetProps = () => ({});

export function campaignActive() {
  const now = Date.now();
  return now >= Date.parse('2026-12-10T17:00:00+08:00') && now < Date.parse('2027-01-02T00:00:00+08:00');
}

export function useBlackFridayActive() {
  const [active, setActive] = useState(campaignActive);
  useEffect(() => {
    const timer = setInterval(() => setActive(campaignActive()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return useGameBillingAvailable() && active;
}
