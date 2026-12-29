import { consumePendingAttribution, peekPendingAttribution, resolveSettingsAttribution } from './entitlementAttribution';
import { useRef } from 'react';
import { settingsEntryFrom } from './pageTracking';
import { modelFields, newTrackingId, send, slugField, type Fields } from './reporting';
import { useCardImpressions } from './useTemplateImpressions';
import { getV2VisitId, isTrackingV2Protocol, trackV2ElementClicked, trackV2ElementViewedWithEntryId } from './trackingV2';
import { normalizeHookId, sanitizeV2EntityId } from '../../../tracking/v2/contract.ts';

export type OfferKind = NonNullable<Fields<'ui_click'>['offer_kind']>;
type OfferSource = { studio: string; scene: string } | { settingsSection: 'account' | 'subscription' };

const MAX_V2_OFFER_ENTRY_CACHE_SIZE = 32;
// Visit-scoped v2 entry_id cache keyed by `${visitId}|${v2ViewKey}` so remounts and
// fast clicks (<1000ms before IntersectionObserver settles) stay paired to one impression.
const v2OfferEntryIdsByVisit = new Map<string, string>();

function rememberV2OfferEntryId(cacheKey: string, entryId: string): void {
  v2OfferEntryIdsByVisit.delete(cacheKey);
  v2OfferEntryIdsByVisit.set(cacheKey, entryId);
  if (v2OfferEntryIdsByVisit.size > MAX_V2_OFFER_ENTRY_CACHE_SIZE) {
    const oldest = v2OfferEntryIdsByVisit.keys().next().value;
    if (oldest !== undefined) v2OfferEntryIdsByVisit.delete(oldest);
  }
}

function offerV2ViewKey(visit: OfferVisit, kind: OfferKind, pendingEntryId?: string): string {
  const settings = visit.fields.page_name === 'settings';
  const studioId = 'studio_id' in visit.fields ? visit.fields.studio_id : undefined;
  const scope = settings ? 'account' : (studioId ?? 'studio');
  return pendingEntryId ? `offer_card_${scope}_${kind}_${pendingEntryId}` : `offer_card_${scope}_${kind}`;
}

export function createOfferVisit(source: OfferSource) {
  const location = 'settingsSection' in source
    ? { page_name: 'settings', area: 'account', settings_section: source.settingsSection } as const
    : { page_name: 'creative_studio', area: 'asset_create', ...slugField('studio_id', source.studio), ...slugField('scene_id', source.scene) } as const;
  return { fields: { ...location, offer_visit_id: newTrackingId() }, seen: new Set<OfferKind>(), pendingEntryIds: new Map<OfferKind, string>() };
}
export type OfferVisit = ReturnType<typeof createOfferVisit>;

export function useOfferImpression(visit: OfferVisit | undefined, kind: OfferKind) {
  const card = useRef<HTMLElement>(null);
  useCardImpressions(card, kind, Boolean(visit && !visit.seen.has(kind)), visit?.fields.offer_visit_id ?? '', () => {
    if (visit && !visit.seen.has(kind)) {
      visit.seen.add(kind);
      const settings = visit.fields.page_name === 'settings';
      const studioId = 'studio_id' in visit.fields ? visit.fields.studio_id : undefined;
      const pendingKind = kind === 'sign_in' ? 'sign_in' : 'subscription';
      const pendingEntryId = settings ? peekPendingAttribution(pendingKind)?.entryId : undefined;
      const v2ViewKey = offerV2ViewKey(visit, kind, pendingEntryId);
      const visitCacheKey = isTrackingV2Protocol() ? `${getV2VisitId()}|${v2ViewKey}` : undefined;
      const entryId = pendingEntryId
        ?? (visitCacheKey ? v2OfferEntryIdsByVisit.get(visitCacheKey) : undefined)
        ?? visit.pendingEntryIds.get(kind)
        ?? newTrackingId();
      const result = trackV2ElementViewedWithEntryId(
        {
          page: settings ? 'account' : 'studio',
          area: 'offer_card',
          element: 'card',
          hook_id: kind === 'sign_in'
            ? (settings ? 'settings_signin' : 'onboarding_signin')
            : (settings ? 'workspace_upgrade' : 'free_limit_gate'),
          entry_id: entryId,
        },
        {
          studio: studioId,
          viewKey: v2ViewKey,
        },
      );
      const canonical = result.entryId ?? entryId;
      visit.pendingEntryIds.set(kind, canonical);
      if (visitCacheKey) rememberV2OfferEntryId(visitCacheKey, canonical);
      send('surface_view', { ...visit.fields, element: 'card', offer_kind: kind });
    }
    return true;
  }, 'data-generation-offer');
  return card;
}

export function reportOfferClick(
  visit: OfferVisit,
  kind: OfferKind,
  model?: string | null,
  element: 'sign_in' | 'view_plans' | 'manage_subscription' = kind === 'sign_in' ? 'sign_in' : 'view_plans',
) {
  const settings = visit.fields.page_name === 'settings';
  const signingIn = kind === 'sign_in';
  const pendingKind = signingIn ? 'sign_in' : 'subscription';
  const v2Protocol = isTrackingV2Protocol();
  const pendingEntryId = settings ? peekPendingAttribution(pendingKind)?.entryId : undefined;
  const v2ViewKey = offerV2ViewKey(visit, kind, pendingEntryId);
  const visitCacheKey = v2Protocol ? `${getV2VisitId()}|${v2ViewKey}` : undefined;
  const impressionEntryId = visit.pendingEntryIds.get(kind)
    ?? (visitCacheKey ? v2OfferEntryIdsByVisit.get(visitCacheKey) : undefined);
  // Desktop v1 rotates entry_id per click; v2 keeps repeat clicks paired to the visit's impression.
  if (!v2Protocol) visit.pendingEntryIds.delete(kind);
  const attribution = settings
    ? consumePendingAttribution(pendingKind, signingIn ? 'settings_signin' : 'settings_subscription', impressionEntryId)
    : { hookId: signingIn ? 'studio_generate' as const : 'studio_free_gate' as const, entryId: impressionEntryId ?? newTrackingId() };
  if (v2Protocol) {
    visit.pendingEntryIds.set(kind, attribution.entryId);
    if (visitCacheKey) rememberV2OfferEntryId(visitCacheKey, attribution.entryId);
  }
  const entryFrom = settings ? settingsEntryFrom() : undefined;
  const resolved = resolveSettingsAttribution(attribution);
  const studioId = 'studio_id' in visit.fields ? visit.fields.studio_id : undefined;
  trackV2ElementClicked(
    {
      page: settings ? 'account' : 'studio',
      area: 'offer_card',
      element: signingIn ? 'sign_in' : element,
      ...(signingIn ? {} : { nav_target: 'pricing' }),
      hook_id: normalizeHookId(resolved.hookId),
      entry_id: resolved.entryId,
      work_id: sanitizeV2EntityId(resolved.gameId),
      template_id: sanitizeV2EntityId(resolved.templateId),
    },
    { studio: studioId },
  );
  send('ui_click', { ...visit.fields, element, offer_kind: kind,
    entry_id: attribution.entryId, hook_id: attribution.hookId, ...modelFields(model), ...(entryFrom ? { entry_from: entryFrom } : {}) });
  return attribution;
}
