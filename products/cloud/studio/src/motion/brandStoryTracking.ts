// Brand stories share the template transport, but never masquerade as template cards or Brand Kits.
import type { GalleryTemplate } from '../../../shared/catalog';
import { sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../tracking/v2/contract.ts';
import type { V2Element } from '../../../tracking/v2/enums.ts';
import type { BrandSeries } from './brandStoryData';
import { newTrackingId, optionId, send, slugField, type Fields } from './reporting';
import type { ListContext } from './templateLibraryTracking';
import { trackV2ElementClicked, trackV2ElementViewed } from './trackingV2';

type Click = Fields<'ui_click'>;
export type SeriesContext = Required<Pick<Click, 'series_id' | 'series_list_id' | 'series_placement' | 'series_position' | 'series_rank' | 'series_work_count' | 'ranking_policy'>> & Pick<Click, 'ranking_snapshot' | 'search_id' | 'sort' | 'applied_filter_count'>;
export type SeriesView = SeriesContext & { series_view_id: string };
export type SeriesAttribution = SeriesView & { series_surface: 'timeline' | 'template_detail' };
export type SeriesElement = 'select_work' | 'select_chapter' | 'filter_option' | 'browse_timeline' | 'expand_learning' | 'compare_brands' | 'open_detail' | 'view_repository' | 'close_detail';

/** Stable opaque catalogue grouping identity, including punctuation and Unicode; no display name is transmitted. */
export function seriesId(name: string) {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(name)) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  return 'series-' + hash.toString(16).padStart(16, '0');
}
export function seriesContext(series: BrandSeries, placement: 'top100' | 'discovery', position: number, rank: number, listId: string, list: ListContext): SeriesContext {
  return { series_id: seriesId(series.name), series_placement: placement, series_position: position, series_rank: rank,
    series_work_count: series.items.length, series_list_id: listId,
    ranking_policy: placement === 'discovery' ? 'works59-ctr41-v1' : 'catalog-v1',
    ...(placement === 'discovery' ? { ranking_snapshot: 'ctr-20261118-v2' } : {}),
    sort: list.sort, applied_filter_count: list.filterCount, ...(list.searchId ? { search_id: list.searchId } : {}) };
}
const V2_BRAND_STORY_CONTEXT = { studio: 'motion', workType: 'motion' } as const;

function mapSeriesElementToV2(element: SeriesElement): V2Element {
  switch (element) {
    case 'select_work':
    case 'select_chapter':
      return 'brand_work';
    case 'filter_option':
      return 'filter';
    case 'browse_timeline':
      return 'brand_series';
    case 'expand_learning':
      return 'toggle_options';
    case 'compare_brands':
      return 'compare_toggle';
    case 'open_detail':
      return 'open_detail';
    case 'view_repository':
      return 'view_source';
    case 'close_detail':
      return 'close_detail';
  }
}

export function reportSeriesCard(context: SeriesContext) {
  send('surface_view', { page_name: 'studio', area: 'template_series_card', element: 'card', ...context });
  trackV2ElementViewed(
    {
      page: 'studio',
      area: 'brand_stories',
      element: 'brand_series',
      ...(context.series_position >= 1 ? { position: context.series_position } : {}),
    },
    { ...V2_BRAND_STORY_CONTEXT, viewKey: sanitizeV2EntityId(context.series_id) },
  );
}
export function openSeriesView(context: SeriesContext): SeriesView {
  const view = { ...context, series_view_id: newTrackingId() };
  send('ui_click', { page_name: 'studio', area: 'template_series_card', element: 'open_detail', ...view });
  trackV2ElementClicked(
    {
      page: 'studio',
      area: 'brand_stories',
      element: 'brand_series',
      option_value: sanitizeSnakeEnum(context.series_placement),
      ...(context.series_position >= 1 ? { position: context.series_position } : {}),
    },
    V2_BRAND_STORY_CONTEXT,
  );
  return view;
}
export function reportSeriesShown(view: SeriesView) {
  send('surface_view', { page_name: 'studio', area: 'template_series_detail', element: 'detail', ...view });
  trackV2ElementViewed(
    {
      page: 'studio',
      area: 'brand_stories',
      element: 'detail',
    },
    { ...V2_BRAND_STORY_CONTEXT, viewKey: sanitizeV2EntityId(view.series_view_id) },
  );
}
export function reportSeriesWork(view: SeriesView, template: GalleryTemplate, position: number) {
  send('surface_view', { page_name: 'studio', area: 'template_series_work', element: 'detail', ...view,
    ...slugField('template_id', template.id), series_work_position: position });
  const templateId = sanitizeV2EntityId(template.id);
  trackV2ElementViewed(
    {
      page: 'studio',
      area: 'brand_stories',
      element: 'brand_work',
      ...(templateId ? { template_id: templateId } : {}),
      ...(position >= 1 ? { position } : {}),
    },
    { ...V2_BRAND_STORY_CONTEXT, viewKey: `${view.series_view_id}_${template.id}` },
  );
}
export function reportSeriesClick(view: SeriesView | undefined, element: SeriesElement, template?: GalleryTemplate,
  extra: Pick<Click, 'series_work_position' | 'chapter_index' | 'browse_method' | 'direction' | 'section_id' | 'selected'> & { purpose?: string } = {}) {
  if (!view) return; // Authoring-only scenes have no analytics context.
  const { purpose, ...fields } = extra;
  send('ui_click', { page_name: 'studio', area: 'template_series_detail', element, ...view,
    ...(template ? slugField('template_id', template.id) : {}), ...fields, ...(purpose === undefined ? {} : optionId(purpose)) });
  const templateId = sanitizeV2EntityId(template?.id);
  const rawOption = purpose
    ?? extra.section_id
    ?? extra.browse_method
    ?? (extra.chapter_index !== undefined ? `chapter_${extra.chapter_index}` : undefined);
  const optionValue = sanitizeSnakeEnum(rawOption);
  trackV2ElementClicked(
    {
      page: 'studio',
      area: 'brand_stories',
      element: mapSeriesElementToV2(element),
      ...(templateId ? { template_id: templateId } : {}),
      ...(optionValue ? { option_value: optionValue } : {}),
      ...(extra.series_work_position !== undefined && extra.series_work_position >= 1 ? { position: extra.series_work_position } : {}),
    },
    V2_BRAND_STORY_CONTEXT,
  );
}
