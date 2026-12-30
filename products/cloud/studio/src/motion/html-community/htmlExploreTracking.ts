import type { HtmlCommunityCategory, HtmlCommunityItem } from '../../../../shared/html-community';
import type { V2Studio, V2WorkType } from '../../../../tracking/v2/enums';
import {
  trackV2ElementClicked,
  trackV2SearchFinished,
} from '../trackingV2';

function mapCategoryToWorkType(category?: HtmlCommunityCategory | null): V2WorkType {
  switch (category) {
    case 'games': return 'game';
    case 'decks-reports': return 'ppt';
    case 'motion-3d': return 'motion';
    case 'web-apps': return 'website';
    case 'tools-dashboards': return 'prototype';
    default: return 'other';
  }
}

function mapCategoryToStudio(category?: HtmlCommunityCategory | null): V2Studio {
  if (category === 'games') return 'game';
  if (category === 'motion-3d') return 'motion';
  return 'design';
}

export function trackHtmlExploreAction(
  element: 'detail' | 'remix' | 'like' | 'favorite' | 'share' | 'copy_link' | 'filter' | 'sort' | 'create',
  options: {
    page?: 'explore' | 'work_detail';
    area?: 'explore_feed' | 'explore_tabs' | 'modal' | 'publish_popover';
    item?: Pick<HtmlCommunityItem, 'id' | 'slug' | 'category'> | null;
    target?: string;
    position?: number;
  } = {},
): void {
  const category = options.item?.category ?? null;
  trackV2ElementClicked(
    {
      page: options.page ?? 'explore',
      scene: 'live_artifact',
      area: options.area ?? 'explore_feed',
      element,
      ...(options.item ? { work_id: options.item.slug || options.item.id } : {}),
      ...(typeof options.position === 'number' ? { position: options.position } : {}),
    },
    {
      studio: mapCategoryToStudio(category),
      workType: mapCategoryToWorkType(category),
    },
  );
}

export function trackHtmlExploreSearch(query: string, resultCount: number, durationMs = 0): void {
  const trimmed = query.trim();
  if (!trimmed) return;
  const searchId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `html-search-${Date.now()}`;
  trackV2SearchFinished(
    {
      search_id: searchId,
      search_scope: 'community',
      query_text: trimmed,
      result_count: Math.max(0, resultCount),
      duration_ms: Math.max(0, Math.round(durationMs)),
    },
    {
      studio: 'design',
      workType: 'website',
    },
  );
}
