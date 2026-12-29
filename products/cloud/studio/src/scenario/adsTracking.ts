// Tracking reporters for Ads Studio (/studios/ads, /scenarios, recreate modal and 3-step workbench).
// Follows OpenMotion's closed-schema page_name + area + element convention (see tracking/INTEGRATION.md).
// Never sends prompts, product URLs, brand names, selling points, file names, or raw error messages.
import { embeddedView, newTrackingId, optionId, send, slugField, type Fields } from '../motion/reporting';
import {
  trackV2ElementClicked,
  trackV2ElementViewed,
  trackV2SearchFinished,
} from '../motion/trackingV2';
import { sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../tracking/v2/contract';
import type { V2WorkType } from '../../../tracking/v2/enums';

type Click = Fields<'ui_click'>;
export type AdsArea = Extract<
  Click['area'],
  'ads_hero' | 'ads_kits' | 'ads_templates' | 'ads_recreate' | 'ads_workbench'
>;

const ADS_PAGE = { page_name: 'creative_studio', studio_id: 'ads' } as const;
const ADS_V2_STUDIO = 'motion' as const;

export type AdsWorkTypeHint = {
  workTypeHint?: 'image' | 'video' | 'landing';
  modality?: Click['modality'] | 'landing' | 'all';
  filterValue?: string;
  sceneId?: string;
  workType?: V2WorkType;
};

function classifyAdsV2WorkTypeTag(raw?: string): V2WorkType | null {
  const tag = raw?.trim().toLowerCase();
  if (!tag) return null;
  if (tag === 'landing' || tag.includes('landing') || tag.includes('website') || tag.includes('shopify')) return 'website';
  if (tag === 'video' || tag === 'motion-full-chain' || tag === 'gemini-4-neon' || tag.includes('video') || tag.includes('reel') || tag.includes('cinema') || tag.includes('motion')) return 'motion';
  if (tag === 'image' || tag.includes('poster') || tag.includes('photo') || tag.includes('image') || tag.includes('design')) return 'design';
  return null;
}

export function resolveAdsV2WorkType(hints: AdsWorkTypeHint = {}): V2WorkType {
  if (hints.workType) return hints.workType;
  const hint = hints.workTypeHint ?? hints.modality;
  if (hint === 'landing') return 'website';
  if (hint === 'image') return 'design';
  if (hint === 'video') return 'motion';
  if (hint === 'audio') return 'other';
  return classifyAdsV2WorkTypeTag(hints.filterValue) ?? classifyAdsV2WorkTypeTag(hints.sceneId) ?? 'none';
}

function adsV2Context(hints: AdsWorkTypeHint = {}): { studio: typeof ADS_V2_STUDIO; workType: V2WorkType } {
  return { studio: ADS_V2_STUDIO, workType: resolveAdsV2WorkType(hints) };
}

const ADS_V2_OPTION_ALIASES: Readonly<Record<string, string>> = {
  'bf-studio': 'style_studio',
  bf_studio: 'style_studio',
  'bf-luxury': 'style_luxury',
  bf_luxury: 'style_luxury',
  'bf-bold': 'style_bold',
  bf_bold: 'style_bold',
  'bf-lifestyle': 'style_lifestyle',
  bf_lifestyle: 'style_lifestyle',
  'black-friday': 'marketing_campaign',
  black_friday: 'marketing_campaign',
};

function toAdsV2Option(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().toLowerCase();
  const mapped = ADS_V2_OPTION_ALIASES[trimmed] ?? raw;
  return sanitizeSnakeEnum(mapped);
}

/** One page_view per Ads Studio hub activation (v2 page_viewed is centralized in WorkspaceFrame.tsx). */
export function reportAdsHubPageView(hasProject: boolean): void {
  send('page_view', {
    ...ADS_PAGE,
    view_id: newTrackingId(),
    embedded: embeddedView(),
    has_project: hasProject,
  });
}

/** One page_view per Ads Studio 3-step workbench activation, tagged with the scenario slug. */
export function reportAdsWorkbenchPageView(scenarioId: string, hasProject: boolean): void {
  send('page_view', {
    ...ADS_PAGE,
    view_id: newTrackingId(),
    embedded: embeddedView(),
    has_project: hasProject,
    ...slugField('scene_id', scenarioId),
  });
}

const ADS_V2_AREA_MAP: Record<AdsArea, string> = {
  ads_hero: 'hero',
  ads_kits: 'workflow_hub',
  ads_templates: 'template_library',
  ads_recreate: 'template_detail',
  ads_workbench: 'studio_toolbar',
};

const ADS_V2_ELEMENT_MAP: Partial<Record<Click['element'], string>> = {
  copy_prompt: 'copy_brief',
  download_asset: 'download_resource',
  open_in_studio: 'open_in_editor',
  open_editor: 'open_in_editor',
  open_studio: 'open_in_editor',
  open_asset: 'open_detail',
  select_work: 'select_result',
  filter_option: 'filter',
  upload: 'upload_asset',
  expand_preview: 'fullscreen_toggle',
  restore_preview: 'fullscreen_toggle',
  recent_session: 'select_task',
  open_scene: 'workflow_card',
  create_asset: 'create',
};

function resolveAdsV2Element(area: AdsArea, element: Click['element']): string {
  if (element === 'start_use') {
    return area === 'ads_recreate' ? 'recreate_template' : 'start_entry';
  }
  if (area === 'ads_recreate' && element === 'open_studio') {
    return 'recreate_template';
  }
  if (element === 'expand_preview' && area === 'ads_workbench') {
    return 'open_detail';
  }
  return ADS_V2_ELEMENT_MAP[element] ?? sanitizeSnakeEnum(element) ?? 'other';
}

export type AdsDismissReason = 'close_button' | 'backdrop' | 'escape_key';

/** Pure OpenDesign 2.0 dismissal event for Marketing Studio dialogs/lightboxes. */
export function reportAdsDismiss(
  area: 'template_detail' | 'modal',
  reason: AdsDismissReason,
  fields: { templateId?: string } & AdsWorkTypeHint = {},
): void {
  const templateId = sanitizeV2EntityId(fields.templateId);
  trackV2ElementClicked({
    page: area === 'template_detail' ? 'template_detail' : 'studio',
    area,
    element: 'dismiss',
    option_value: reason,
    ...(templateId ? { template_id: templateId } : {}),
  }, adsV2Context(fields));
}

/** Pure OpenDesign 2.0 local template search settlement for Marketing Studio. */
export function reportAdsTemplateSearch(
  queryText: string,
  resultCount: number,
  durationMs = 0,
  workType: V2WorkType = 'none',
): void {
  trackV2SearchFinished({
    search_id: newTrackingId(),
    search_scope: 'template',
    query_text: queryText,
    result_count: resultCount,
    filter_category: 'marketing',
    duration_ms: durationMs,
  }, { studio: ADS_V2_STUDIO, workType });
}

/** Pure OpenDesign 2.0 filter clear event for Marketing Studio template collection. */
export function reportAdsTemplateFilterClear(workType: V2WorkType = 'none'): void {
  trackV2ElementClicked({
    page: 'studio',
    area: 'template_library',
    element: 'filter_clear',
  }, { studio: ADS_V2_STUDIO, workType });
}

/** One surface_view when the "Recreate this template" modal opens for a curated template slug. */
export function reportAdsRecreateModalShown(
  templateId: string,
  modalityOrOptions?: Click['modality'] | 'landing' | 'all' | AdsWorkTypeHint,
): void {
  const hints: AdsWorkTypeHint = typeof modalityOrOptions === 'string'
    ? { modality: modalityOrOptions }
    : (modalityOrOptions ?? {});
  send('surface_view', {
    ...ADS_PAGE,
    area: 'ads_recreate',
    element: 'modal',
    ...slugField('template_id', templateId),
  });
  const validTemplateId = sanitizeV2EntityId(templateId);
  trackV2ElementViewed({
    page: 'template_detail',
    area: 'template_detail',
    element: 'detail',
    ...(validTemplateId ? { template_id: validTemplateId } : {}),
  }, {
    viewKey: `ads_recreate:${validTemplateId ?? 'default'}`,
    ...adsV2Context(hints),
  });
}

/** One surface_view when an OpenAds workbench modal or preview detail opens (closed slug only). */
export function reportAdsWorkbenchSurfaceShown(
  element: 'modal' | 'detail',
  filterValue?: string,
  sceneId?: string,
  modalityOrOptions?: Click['modality'] | 'landing' | 'all' | AdsWorkTypeHint,
): void {
  const hints: AdsWorkTypeHint = typeof modalityOrOptions === 'string'
    ? { modality: modalityOrOptions }
    : (modalityOrOptions ?? {});
  send('surface_view', {
    ...ADS_PAGE,
    area: 'ads_workbench',
    element,
    ...slugField('scene_id', sceneId),
    ...(filterValue === undefined ? {} : optionId(filterValue)),
  });
  const inferredModality = hints.modality ?? (filterValue === 'video' || filterValue === 'image' ? filterValue : undefined);
  trackV2ElementViewed({
    page: 'studio',
    area: 'modal',
    element: element === 'detail' ? 'detail' : 'open',
  }, {
    viewKey: `ads_workbench:${element}:${sanitizeSnakeEnum(sceneId) ?? 'default'}:${sanitizeSnakeEnum(filterValue) ?? 'default'}`,
    ...adsV2Context({
      filterValue,
      sceneId,
      ...hints,
      ...(inferredModality ? { modality: inferredModality } : {}),
    }),
  });
}

export type AdsClickFields = {
  sceneId?: string;
  templateId?: string;
  filter?: string;
  filterValue?: string;
  position?: number;
  chapterIndex?: number;
  modality?: Click['modality'];
  workType?: V2WorkType;
  workTypeHint?: 'image' | 'video' | 'landing';
  templateAction?: Click['template_action'];
  promptEdited?: boolean;
};

/** Intentional Ads Studio UI interaction, limited to catalogue slugs, indices, and booleans. */
export function reportAdsClick(
  area: AdsArea,
  element: Click['element'],
  fields: AdsClickFields = {},
): void {
  const {
    sceneId,
    templateId,
    filter,
    filterValue,
    position,
    chapterIndex,
    modality,
    workType,
    workTypeHint,
    templateAction,
    promptEdited,
  } = fields;
  const resolvedFilter = filterValue ?? filter;
  send('ui_click', {
    ...ADS_PAGE,
    area,
    element,
    ...slugField('scene_id', sceneId),
    ...slugField('template_id', templateId),
    ...(resolvedFilter === undefined ? {} : optionId(resolvedFilter)),
    ...(position === undefined ? {} : { position: Math.max(0, Math.floor(position)) }),
    ...(chapterIndex === undefined ? {} : { chapter_index: Math.max(0, Math.floor(chapterIndex)) }),
    ...(modality ? { modality } : {}),
    ...(templateAction ? { template_action: templateAction } : {}),
    ...(promptEdited === undefined ? {} : { prompt_edited: promptEdited }),
  });
  const v2Area = area === 'ads_hero' && element === 'try_prompt' ? 'composer' : ADS_V2_AREA_MAP[area];
  const v2Element = resolveAdsV2Element(area, element);
  const validTemplateId = sanitizeV2EntityId(templateId);
  const isHeroPinToggle = area === 'ads_hero' && (element === 'expand_preview' || element === 'restore_preview');
  const optionValue = isHeroPinToggle
    ? (element === 'expand_preview' ? 'on' : 'off')
    : toAdsV2Option(resolvedFilter ?? templateAction ?? sceneId);
  const v2Position = typeof position === 'number' && Number.isFinite(position)
    ? Math.max(0, Math.floor(position)) + 1
    : undefined;
  trackV2ElementClicked({
    page: area === 'ads_recreate' ? 'template_detail' : 'studio',
    area: v2Area,
    element: v2Element,
    ...(validTemplateId ? { template_id: validTemplateId } : {}),
    ...(optionValue ? { option_value: optionValue } : {}),
    ...(v2Position !== undefined ? { position: v2Position } : {}),
  }, adsV2Context({ workType, workTypeHint, modality, filterValue: resolvedFilter, sceneId }));
}

/** Direct v2 interaction helper for Marketing Studio hero composer controls. */
export function reportAdsComposerV2Click(
  element: 'filter' | 'upload_asset' | 'dismiss',
  optionValue?: string,
): void {
  const option = toAdsV2Option(optionValue);
  trackV2ElementClicked(
    {
      page: 'studio',
      area: 'composer',
      element,
      ...(option ? { option_value: option } : {}),
    },
    { studio: 'motion' },
  );
}

/** Direct v2 interaction helper for Marketing Studio template recreate dialog controls. */
export function reportAdsRecreateV2Click(
  templateId: string,
  element: 'upload_asset' | 'dismiss' | 'toggle_instruction' | 'copy_brief' | 'open_template',
  optionValue?: string,
  hints: AdsWorkTypeHint = {},
): void {
  const validTemplateId = sanitizeV2EntityId(templateId);
  const option = sanitizeSnakeEnum(optionValue);
  trackV2ElementClicked(
    {
      page: 'template_detail',
      area: 'template_detail',
      element,
      ...(validTemplateId ? { template_id: validTemplateId } : {}),
      ...(option ? { option_value: option } : {}),
    },
    adsV2Context(hints),
  );
}

/** Observed reference upload outcome in Ads Studio recreate modal or 3-step workbench. */
export function reportAdsReferenceUpload(requested: number, added: number): void {
  const safeRequested = Math.max(0, Math.floor(requested));
  const safeAdded = Math.max(0, Math.min(safeRequested, Math.floor(added)));
  const failed = Math.max(0, safeRequested - safeAdded);
  if (safeRequested === 0) return;
  send('studio_asset_import_result', {
    entry_point: 'template_reference',
    outcome: safeAdded === 0 ? 'failure' : failed > 0 ? 'partial' : 'success',
    requested_count: safeRequested,
    added_count: safeAdded,
    failed_count: failed,
  });
}
