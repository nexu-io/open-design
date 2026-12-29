// Reports for Explore, the top creative navigation and the creative Studio pages (Design, Cinema, Sound,
// Motion landing and model overview). They follow the page_name + area + element convention of the
// other page reporters. Destinations are catalogue ids only; prompts, example copy and model labels never leave the browser.
import type { GameCard } from '../../../shared/game-contract';
import { normalizeHookId, sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../tracking/v2/contract.ts';
import type { ResolvedV2RouteContext } from '../router/V2RouteContext';
import type { V2Page } from '../../../tracking/v2/enums.ts';
import type { StudioDestination } from './creativeStudios';
import type { YearEndFields } from './yearEndTracking';
import { gameFields } from './game/gameTracking';
import { embeddedView, modelFields, newTrackingId, optionId, send, slugField, type Fields } from './reporting';
import { trackV2ElementClicked, trackV2ElementViewed } from './trackingV2';
import { studioPathname } from '../utils/publicBase';

type Click = Fields<'ui_click'>;
export type CreativePage = NonNullable<Click['page_name']>;
export type CreativeArea = Extract<Click['area'], 'asset_create' | 'creative_nav' | 'explore_tabs' | 'explore_spotlight' | 'explore_featured' | 'explore_feed' | 'explore_collection' | 'capability_index' | 'studio_bar' | 'model_overview'>;
type Medium = NonNullable<Click['medium']>;
/** The primary navigation this build renders. Sent with navigation clicks and creative page views so the top bar and the sidebar can be compared. */
export const NAV_LAYOUT: NonNullable<Click['nav_layout']> = 'sidebar';

/** What a click or view is about, as catalogue ids. Values that are not bounded slugs are left out. */
export type CreativeTarget = {
  studio?: string; scene?: string; model?: string | null; skill?: string; template?: string; community?: string | null;
  navTarget?: string; slide?: string; collection?: string; medium?: Medium | null; position?: number; inOverflow?: boolean;
  client?: Click['mcp_client']; expanded?: boolean; selected?: boolean;
};

export const destinationTarget = (destination: StudioDestination | null | undefined): CreativeTarget =>
  destination ? { studio: destination.studio.id, scene: destination.scene.id, model: destination.model } : {};

function targetFields(target: CreativeTarget) {
  return {
    ...slugField('studio_id', target.studio), ...slugField('scene_id', target.scene), ...modelFields(target.model),
    ...slugField('skill_id', target.skill), ...slugField('template_id', target.template), ...slugField('explore_community', target.community ?? undefined),
    ...slugField('nav_target', target.navTarget), ...slugField('slide_id', target.slide), ...slugField('collection_id', target.collection),
    ...(target.medium ? { medium: target.medium } : {}), ...(target.position === undefined ? {} : { position: target.position }),
    ...(target.inOverflow === undefined ? {} : { in_overflow: target.inOverflow }), ...(target.client ? { mcp_client: target.client } : {}),
    ...(target.expanded === undefined ? {} : { expanded: target.expanded }), ...(target.selected === undefined ? {} : { selected: target.selected }),
  };
}

function creativePageV2(page: CreativePage): V2Page {
  switch (page) {
    case 'home':
    case 'settings':
    case 'studio':
    case 'explore':
      return page;
    case 'mcp':
    case 'brand_kit':
      return 'settings';
    case 'skills':
      return 'explore';
    case 'assets':
      return 'home';
    case 'model_hub':
    case 'model_overview':
      return 'explore';
    default:
      return 'studio';
  }
}

export function reportCreativeClick(
  page: CreativePage,
  area: CreativeArea,
  element: Click['element'],
  target: CreativeTarget = {},
  attribution?: { hookId?: Click['hook_id']; entryId?: string; hook_id?: Click['hook_id']; entry_id?: string; gameId?: string; templateId?: string },
  options?: { v2Only?: boolean; rail?: ResolvedV2RouteContext; position?: number },
) {
  const hookId = attribution?.hook_id ?? attribution?.hookId;
  const entryId = attribution?.entry_id ?? attribution?.entryId;
  const { model_id: modelId } = modelFields(target.model);
  const option = target.client ?? target.skill ?? target.slide ?? modelId?.replace(/\//g, '-') ?? target.scene ?? target.collection ?? target.community ?? target.medium ?? target.studio;
  const rail = options?.rail;
  if (!rail?.suppressed) trackV2ElementClicked({
    page: rail?.page ?? creativePageV2(page), ...(rail?.scene && { scene: rail.scene }),
    area: rail ? 'workspace_rail' : area, element,
    position: options?.position ?? target.position,
    option_value: sanitizeSnakeEnum(option), nav_target: sanitizeSnakeEnum(target.navTarget),
    template_id: sanitizeV2EntityId(target.template ?? attribution?.templateId), work_id: sanitizeV2EntityId(attribution?.gameId),
    hook_id: normalizeHookId(hookId), entry_id: sanitizeV2EntityId(entryId),
  });
  if (options?.v2Only) return;
  send('ui_click', {
    page_name: page,
    area,
    element,
    ...(area === 'creative_nav' ? { nav_layout: NAV_LAYOUT } : {}),
    ...targetFields(target),
    ...(hookId ? { hook_id: hookId } : {}),
    ...(entryId ? { entry_id: entryId } : {}),
  });
}

/**
 * The navigation the viewed page actually renders, matching WorkspaceFrame: on wide screens the Explore home,
 * Community, MCP, Skills and the Image/Video create pages use the top bar; everything else the sidebar.
 */
function pageNavLayout(page: string, community: string | null | undefined, medium: string | null | undefined): NonNullable<Click['nav_layout']> {
  if (typeof window === 'undefined' || window.innerWidth < 768) return NAV_LAYOUT;
  const path = studioPathname().replace(/\/$/, '');
  if (page === 'explore' && !community && (!medium || medium === 'all')) return 'top';
  if (path.startsWith('/create/') || path.startsWith('/skills') || path.startsWith('/plugins') || path === '/explore/community') return 'top';
  return NAV_LAYOUT;
}

type ViewPage = Extract<CreativePage, 'explore' | 'creative_studio' | 'model_overview'>;
export function reportCreativePageView(page: ViewPage, hasProject: boolean, target: CreativeTarget & { landing?: boolean } = {}) {
  const { studio, scene, model, community, medium, landing } = target;
  const navLayout = pageNavLayout(page, community, medium);
  send('page_view', { page_name: page, view_id: newTrackingId(), embedded: embeddedView(), has_project: hasProject,
    ...slugField('studio_id', studio), ...slugField('scene_id', scene), ...modelFields(model),
    ...slugField('explore_community', community ?? undefined), ...(medium ? { medium } : {}), ...(landing === undefined ? {} : { landing }), nav_layout: navLayout });
}



export function reportExploreCollectionBannerView(collectionId: string) {
  trackV2ElementViewed({ page: 'explore', area: 'explore_collection', element: 'banner' }, { viewKey: sanitizeSnakeEnum(collectionId) });
  send('surface_view', {
    page_name: 'explore',
    area: 'explore_collection',
    element: 'banner',
    ...slugField('collection_id', collectionId),
    ...slugField('hub_id', collectionId),
  });
}

// ---------- Model hub ----------
type HubArea = Extract<Click['area'], `hub_${string}`>;
/** A model hub click. Video titles, creators and search text never become fields; a scene filter is sent as a stable id. */
export function reportHubClick(hub: string, area: HubArea, element: Click['element'],
  fields: {
    video?: string; template?: string; position?: number; model?: string; signedIn?: boolean; filter?: string;
    remixSource?: Click['remix_source'];
    action?: Click['template_action']; hookId?: Click['hook_id']; entryId?: string;
    campaignId?: Click['campaign_id']; promptEdited?: boolean; copyStatus?: Click['copy_status'];
    collection?: string; game?: GameCard | null; destination?: Click['destination'];
    interactionMethod?: Click['interaction_method'];
    /** Year-End touchpoint fields (yearEndTracking.ts); they carry their own campaign_id. v1 only. */
    yearEnd?: YearEndFields;
  } = {}) {
  const { video, template, position, model, signedIn, filter, action, hookId, entryId, campaignId, promptEdited, copyStatus, interactionMethod, collection, game, destination, yearEnd } = fields;
  const filterId = filter === undefined ? {} : optionId(filter);
  const { model_id: modelId } = modelFields(model);
  trackV2ElementClicked({
    // The v2 dictionary names a campaign claim `cta_primary`, as on the campaign banner.
    page: 'explore', area, element: element === 'claim_offer' ? 'cta_primary' : element,
    position,
    option_value: sanitizeSnakeEnum(fields.remixSource ?? filter ?? action ?? copyStatus ?? modelId?.replace(/\//g, '-') ?? video ?? collection ?? hub),
    template_id: sanitizeV2EntityId(template), work_id: sanitizeV2EntityId(game?.id),
    hook_id: normalizeHookId(hookId), entry_id: sanitizeV2EntityId(entryId),
  });
  send('ui_click', { page_name: 'model_hub', area, element, ...slugField('hub_id', hub), ...slugField('hub_video_id', video), ...slugField('collection_id', collection), ...(game ? gameFields(game) : {}), ...(destination ? { destination } : {}), ...slugField('template_id', template), ...modelFields(model),
    ...(position === undefined ? {} : { position }), ...(signedIn === undefined ? {} : { signed_in: signedIn }), ...filterId, ...(action ? { template_action: action } : {}),
    ...(hookId ? { hook_id: hookId } : {}), ...(entryId ? { entry_id: entryId } : {}), ...(campaignId ? { campaign_id: campaignId } : {}),
    ...(fields.remixSource ? { remix_source: fields.remixSource } : {}),
    ...(promptEdited === undefined ? {} : { prompt_edited: promptEdited }), ...(copyStatus ? { copy_status: copyStatus } : {}),
    ...(interactionMethod ? { interaction_method: interactionMethod } : {}), ...yearEnd });
}
/** The model hub's campaign pill was shown (v2). Its v1 surface_view stays in ModelHub; clicks go through reportHubClick. */
export function reportHubPromoPillViewV2(hub: string, entryId: string) {
  trackV2ElementViewed({
    page: 'explore', area: 'hub_header', element: 'banner',
    hook_id: normalizeHookId('model_hub_bf_pill'), entry_id: sanitizeV2EntityId(entryId),
  }, { viewKey: sanitizeSnakeEnum(`${hub}_${entryId}`) });
}
export function reportHubCardImpression(hub: string, template: string, position: number, signedIn: boolean, filter?: string) {
  const filterId = filter === undefined ? {} : optionId(filter);
  trackV2ElementViewed({ page: 'explore', area: 'hub_videos', element: 'card', template_id: sanitizeV2EntityId(template), position }, { viewKey: sanitizeSnakeEnum(hub) });
  send('surface_view', {
    page_name: 'model_hub',
    area: 'hub_videos',
    element: 'card',
    ...slugField('hub_id', hub),
    ...slugField('template_id', template),
    position,
    signed_in: signedIn,
    ...filterId,
  });
}
export function reportHubPageView(hub: string, hasProject: boolean, signedIn: boolean) {
  send('page_view', { page_name: 'model_hub', view_id: newTrackingId(), embedded: embeddedView(), has_project: hasProject, ...slugField('hub_id', hub), signed_in: signedIn });
}
