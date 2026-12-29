import { normalizeHookId } from '../../../tracking/v2/contract.ts';
import type { ResolvedV2RouteContext } from '../router/V2RouteContext';
import { templateTrackingIds } from './entitlementAttribution';
import { entitlementAttributionFields, type EntitlementAttributionContext, type EntitlementHookId } from './entitlementModalBus';
import { trackMotion } from './tracking';
import { trackV2ElementClicked } from './trackingV2';

export function reportEntitlementPrimaryClick(
  isGuest: boolean, hookId: EntitlementHookId, entryId: string,
  attribution: EntitlementAttributionContext | undefined, routeCtx: ResolvedV2RouteContext,
) {
  void trackMotion('ui_click', {
    page_name: 'studio',
    area: 'entitlement_modal',
    element: isGuest ? 'sign_in' : 'view_plans',
    hook_id: hookId,
    entry_id: entryId,
    ...entitlementAttributionFields(attribution),
  });
  trackV2ElementClicked(
    {
      page: routeCtx.page,
      ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
      area: 'entitlement_gate',
      element: isGuest ? 'sign_in' : 'upgrade',
      hook_id: normalizeHookId(hookId),
      entry_id: entryId,
      ...templateTrackingIds(attribution),
    },
    { studio: attribution?.studioId ?? routeCtx.studio, ...(attribution?.workType && { workType: attribution.workType }) },
  );
}
