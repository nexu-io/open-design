/**
 * OpenDesign Tracking v2 — product (`attribution_scope`) and workspace attribution.
 *
 * Browser-safe and Node `--experimental-strip-types` compatible (zero Node-only imports).
 */

import type { V2AttributionScope, V2Studio, V2WorkType, V2WorkspaceType } from './enums.ts';

/**
 * Pages (and page scenes) that belong to no work and no studio, mirroring the Studio route
 * registry: Explore outside its template gallery, the asset library (`home`/`work_detail` with
 * `scene=my_works`), settings outside the brand kit, account, pricing and the retired library.
 * The Super Agent home and Explore templates are studio routes and are not listed.
 */
function isV2PlatformPage(page: unknown, scene: unknown): boolean {
  switch (page) {
    case 'explore':
      return scene !== 'templates';
    case 'settings':
      return scene !== 'design';
    case 'home':
    case 'work_detail':
      return scene === 'my_works';
    case 'account':
    case 'pricing':
    case 'library':
      return true;
    default:
      return false;
  }
}

/** Account and billing outcomes that belong to the platform shell rather than a studio. */
const V2_PLATFORM_EVENTS: ReadonlySet<string> = new Set(['signin_finished', 'checkout_finished']);

export interface V2AttributionInput {
  readonly event_name: string;
  readonly studio: V2Studio;
  readonly work_type: V2WorkType;
  readonly page?: unknown;
  readonly scene?: unknown;
  readonly work_id?: unknown;
}

/**
 * Product attribution for OpenDesign v2 events, in order:
 * 1. `work_type` names a work type: the event belongs to that product.
 * 2. `work_type=none` with a `studio`: the event belongs to that studio's product.
 * 3. Otherwise the event is a platform event only when it provably happened outside any work
 *    or studio, and then carries `attribution_scope=platform` explicitly:
 *    - a platform page (`isV2PlatformPage`);
 *    - an account or billing outcome (`V2_PLATFORM_EVENTS`);
 *    - a standalone generation (`generation_finished` without `work_id`).
 * Anything else returns `undefined` and stays visible as an attribution gap.
 */
export function resolveV2AttributionScope(input: V2AttributionInput): V2AttributionScope | undefined {
  if (input.work_type !== 'none' || input.studio !== 'none') return undefined;
  if (input.page !== undefined && input.page !== null) {
    return isV2PlatformPage(input.page, input.scene) ? 'platform' : undefined;
  }
  if (V2_PLATFORM_EVENTS.has(input.event_name)) return 'platform';
  if (input.event_name === 'generation_finished' && !input.work_id) return 'platform';
  return undefined;
}

/** True when an event can be attributed to neither a product nor the platform. */
export function isV2AttributionGap(record: {
  readonly studio?: unknown;
  readonly work_type?: unknown;
  readonly attribution_scope?: unknown;
}): boolean {
  return record.work_type === 'none' && record.studio === 'none' && record.attribution_scope !== 'platform';
}

/** `attribution_scope=platform` is only valid on events with `studio=none` and `work_type=none`. */
export function isV2PlatformScopeConflict(record: Readonly<Record<string, unknown>>): boolean {
  return record.attribution_scope === 'platform' && (record.studio !== 'none' || record.work_type !== 'none');
}

export function normalizeWorkspaceType(raw: string | null | undefined): V2WorkspaceType {
  if (!raw) return 'none';
  const norm = raw.trim().toLowerCase();
  if (norm === 'personal' || norm === 'team' || norm === 'none') return norm;
  if (norm === 'org' || norm === 'organization' || norm === 'enterprise') return 'team';
  return 'personal';
}
