// Game Studio reports: the try → remix/create → hand off → play → share funnel. Every report is
// page_name=creative_studio with studio_id=game, like the other creative studios. Titles, briefs, prompts,
// instructions and links never leave the browser; only catalogue ids, UUIDs and fixed categories do.
import type { GameCard } from '../../../../shared/game-contract';
import { V2_UUID_RE, sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../../tracking/v2/contract.ts';
import { V2_FILTER_CATEGORIES, type V2Area, type V2Element, type V2FilterCategory, type V2Page, type V2Studio, type V2WorkType } from '../../../../tracking/v2/enums.ts';
import { rememberActiveTemplateAttribution } from '../entitlementAttribution';
import { newTrackingId, optionId, searchKeyword, send, slugField, type Fields } from '../reporting';
import { getV2ActivePageContext, isTrackingV2Protocol, trackV2ElementClicked, trackV2ElementViewed, trackV2SearchFinished } from '../trackingV2';

const FILTER_CATEGORY_SET: ReadonlySet<string> = new Set(V2_FILTER_CATEGORIES);

function toV2FilterCategory(raw?: string): V2FilterCategory | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toLowerCase();
  if (FILTER_CATEGORY_SET.has(normalized)) return normalized as V2FilterCategory;
  return 'other';
}

function mapLegacyGameClickToV2Element(element: string): V2Element | null {
  switch (element) {
    case 'like_game':
    case 'dislike_game':
    case 'like_post':
    case 'react_post':
      return 'like';
    case 'favorite_game':
      return 'favorite';
    case 'remix_game':
    case 'make_mine':
    case 'remix_again':
      return 'remix';
    case 'open_game':
    case 'open_trailer_project':
    case 'open_game_studio':
      return 'open';
    case 'view_all_games':
      return 'view_all';
    case 'play':
    case 'play_game':
    case 'play_new_version':
    case 'random_game':
      return 'play';
    case 'filter_option':
    case 'collection_tab':
    case 'category_select':
    case 'game_option':
      return 'filter';
    case 'sort_option':
      return 'sort';
    case 'promo_video':
    case 'play_promo_video':
      return 'promo_video';
    case 'share_copy':
      return 'share';
    case 'copy_game_link':
      return 'copy_link';
    case 'try_prompt':
      return 'create';
    case 'submit_game':
      return 'submit_game';
    case 'create_trailer':
    case 'regenerate_trailer':
      return 'create_trailer';
    case 'fullscreen_game':
    case 'fullscreen_toggle':
      return 'fullscreen_toggle';
    case 'reload_game':
      return 'preview_refresh';
    case 'game_tab':
      return 'nav_item';
    case 'copy_instruction':
    case 'surprise_me':
    case 'continue_in_agent':
    case 'open_in_codex':
    case 'edit_in_agent':
    case 'share_from_guide':
    case 'dismiss_share_guide':
    case 'play_while_waiting':
    case 'enable_notifications':
    case 'back_to_build':
    case 'play_built_game':
    case 'dismiss_build_notice':
      return element;
    default:
      return null;
  }
}

type Click = Fields<'ui_click'>;
type GameArea = Extract<Click['area'], `game_${string}`>;
type Action = Fields<'game_action_result'>['action'];
type Outcome = Fields<'game_action_result'>['outcome'];
type RemixElement = Extract<Click['element'], 'skin_option' | 'param_slider' | 'reset_params' | 'make_mine' | 'compare_toggle' | 'swap_hero' | 'agent_suggestion' | 'share_copy' | 'remix_again' | 'play_new_version' | 'hero_option' | 'hero_ai_open' | 'hero_ai_generate' | 'hero_ai_keep_current' | 'theme_ai_open' | 'theme_ai_generate' | 'theme_ai_keep_current'>;

const studio = { page_name: 'creative_studio', studio_id: 'game' } as const;
const v2GameContext = { studio: 'game', workType: 'game' } as const;
const gameId = /^[A-Za-z0-9_.-]{1,128}$/;
const gameSource = (game: GameCard) => game.external ? 'community' as const : game.source;
const rememberGameTemplate = (game?: GameCard | null) => {
  if (!game || gameSource(game) === 'mine' || !gameId.test(game.id)) return;
  rememberActiveTemplateAttribution({ gameId: game.id });
};

const v2ClickAreas: Record<GameArea, V2Area> = {
  game_composer: 'composer',
  game_market: 'game_gallery',
  game_sidebar: 'sidebar',
  game_leaderboard: 'game_leaderboard',
  game_community: 'game_community',
  game_detail: 'game_detail',
  game_news: 'game_news',
  game_handoff: 'game_handoff',
  game_build_wait: 'game_build_wait',
  game_remix: 'game_remix',
  game_publish: 'game_publish',
  game_share_guide: 'game_share_guide',
};

function gameTemplateId(game?: GameCard | string | null, workId?: string): string | undefined {
  if (!game || typeof game === 'string') return undefined;
  if (game.source === 'mine') {
    const root = game.rootTemplateId ?? game.remixOf;
    return root && gameId.test(root) && !V2_UUID_RE.test(root)
      ? sanitizeV2EntityId(root)
      : undefined;
  }
  return workId;
}

function gameElementProps(area: V2Area, element: V2Element, game?: GameCard | string | null, option?: string, position?: number) {
  const rawId = typeof game === 'string' ? game : game?.id;
  const workId = rawId && gameId.test(rawId) ? sanitizeV2EntityId(rawId) : undefined;
  const templateId = gameTemplateId(game, workId);
  const optionValue = sanitizeSnakeEnum(option);
  return {
    page: 'studio' as const,
    area,
    element,
    ...(workId ? { work_id: workId } : {}),
    ...(templateId ? { template_id: templateId } : {}),
    ...(optionValue ? { option_value: optionValue } : {}),
    ...(position !== undefined && Number.isInteger(position) && position > 0 ? { position } : {}),
  };
}

/** The bounded description of one game. A malformed id is left out rather than rewritten. */
export function gameFields(game: GameCard) {
  return {
    ...(gameId.test(game.id) ? { game_id: game.id } : {}),
    game_source: gameSource(game),
    ...slugField('game_genre', game.genre),
    game_status: game.status,
    game_orientation: game.orientation === 'portrait' ? 'portrait' as const : 'landscape' as const,
    multiplayer: Boolean(game.multiplayer),
  };
}

export type LeaderboardOrigin = {
  id: NonNullable<Click['leaderboard_id']>;
  data: NonNullable<Click['leaderboard_data']>;
};

export function reportGameClick(area: GameArea, element: Click['element'] | 'play_game', game?: GameCard | null,
  extra: Pick<Click, 'game_option_kind' | 'game_view' | 'selected' | 'position' | 'filter_value' | 'collection_id' | 'hub_id' | 'leaderboard_id' | 'leaderboard_data'> = {}) {
  rememberGameTemplate(game);
  send('ui_click', { ...studio, area, element: element === 'play_game' ? 'play' : element, ...(game ? gameFields(game) : {}), ...extra });
  const v2Element = mapLegacyGameClickToV2Element(element);
  if (v2Element) {
    const optionValue =
      element === 'dislike_game' && typeof extra.selected === 'boolean'
        ? (extra.selected ? 'dislike_add' : 'dislike_remove')
        : v2Element === 'like' && typeof extra.selected === 'boolean'
          ? (extra.selected ? 'like_add' : 'like_remove')
          : v2Element === 'favorite' && typeof extra.selected === 'boolean'
            ? (extra.selected ? 'favorite_add' : 'favorite_remove')
            : [extra.filter_value, extra.collection_id, extra.hub_id, extra.leaderboard_id, extra.game_view, extra.game_option_kind]
                .map(sanitizeSnakeEnum).find(Boolean)
              ?? (element === 'regenerate_trailer' ? 'regenerate' : undefined);
    trackV2ElementClicked(
      gameElementProps(v2ClickAreas[area], v2Element, game, optionValue, extra.position),
      v2GameContext,
    );
  }
}

/** One click in the remix panel (looks, numbers, make it mine, Agent hand-offs). `value` is a look or number id, never free text. */
export function reportGameRemixClick(element: RemixElement, game?: GameCard | string | null, value?: string, position?: number) {
  send('ui_click', { ...studio, area: 'game_remix', element, ...(game && typeof game !== 'string' ? gameFields(game) : {}), ...(value ? optionId(value) : {}), ...(position ? { position } : {}) });
  trackV2ElementClicked(gameElementProps('game_remix', element, game, value, position), v2GameContext);
}

/** A remix-aware game told the Studio it is playable (`remix_ready`, with the time since its frame was asked for) or that a level was cleared. */
export function reportGameRemixResult(action: 'remix_ready' | 'level_clear' | 'hero_ai_generate' | 'hero_ai_sign_in' | 'theme_ai_generate' | 'theme_ai_sign_in', game?: GameCard | string | null, durationMs?: number, outcome: Outcome = 'success', model?: string) {
  const view = action === 'level_clear' || action === 'remix_ready' ? gameElementProps('game_remix', action, game) : null;
  const identity = game && typeof game !== 'string' ? gameFields(game) : view?.work_id ? { game_id: view.work_id } : {};
  send('game_action_result', { ...studio, action, outcome, ...identity, ...(model ? { model_id: model } : {}), ...(durationMs !== undefined ? { duration_ms: Math.max(0, Math.round(durationMs)) } : {}) });
  if (view) trackV2ElementViewed(view, v2GameContext);
}

/** The remix panel became visible beside a template trial or a copy. */
export function reportGameRemixShown(game: GameCard | string) {
  if (typeof game !== 'string') send('surface_view', { ...studio, area: 'game_remix', element: 'detail', ...gameFields(game) });
  trackV2ElementViewed(gameElementProps('game_remix', 'remix_panel', game), v2GameContext);
}

export function reportGameCollectionBannerView(collectionId: string) {
  send('surface_view', {
    ...studio,
    area: 'game_market',
    element: 'banner',
    ...slugField('collection_id', collectionId),
    ...slugField('hub_id', collectionId),
  });
  trackV2ElementViewed(
    gameElementProps('game_gallery', 'banner'),
    { ...v2GameContext, viewKey: sanitizeSnakeEnum(collectionId) },
  );
}

export type GameBrief = { genre: string | null; style: string | null; setting: string | null; orientation: 'landscape' | 'portrait'; multiplayer: boolean; playableAd: boolean; hasPrompt: boolean };

/** One Start building or Remix attempt, reported once the local game service answered (or could not be reached). */
export function reportGameCreate(route: 'brief' | 'remix', result: { game: GameCard; handoff: 'super_agent' | 'detail' } | { error: 'service_unavailable' | 'rejected' },
  input: { brief?: GameBrief; source?: GameCard }) {
  const { brief, source } = input;
  send('game_create_result', {
    ...studio, create_attempt_id: newTrackingId(), create_route: route,
    ...('game' in result ? { outcome: 'success' as const, handoff: result.handoff, ...gameFields(result.game) } : { outcome: 'failure' as const, error_kind: result.error }),
    ...(brief ? {
      ...('game' in result ? {} : { ...slugField('game_genre', brief.genre ?? undefined), game_orientation: brief.orientation, multiplayer: brief.multiplayer }),
      ...slugField('game_style', brief.style ?? undefined), ...slugField('game_setting', brief.setting ?? undefined),
      has_prompt: brief.hasPrompt, playable_ad: brief.playableAd,
    } : {}),
    ...(source ? { ...(gameId.test(source.id) ? { source_game_id: source.id } : {}), source_game_source: gameSource(source) } : {}),
  });
}

export function reportGameAction(action: Action, outcome: Outcome, game: GameCard) {
  rememberGameTemplate(game);
  send('game_action_result', { ...studio, action, outcome, ...gameFields(game) });
  if (action === 'copy_instruction') {
    const option = outcome === 'success' ? 'clipboard_written' : 'manual_fallback_shown';
    trackV2ElementClicked(gameElementProps('game_handoff', 'copy_instruction', game, option), v2GameContext);
  }
}

/** The legacy click records the attempt. V2 records the settled clipboard result once per attempt. */
export function reportGameInstructionCopyAttempt(game: GameCard) {
  if (!isTrackingV2Protocol()) reportGameClick('game_handoff', 'copy_instruction', game);
}

/** Same-tab preview delivery refresh: silent idle swap (`preview_auto_refresh`) or user-accepted refresh pill (`preview_manual_refresh`). */
export function reportGamePreviewRefresh(
  action: 'preview_auto_refresh' | 'preview_manual_refresh',
  game?: GameCard | null,
  fallbackGameId?: string | null,
) {
  rememberGameTemplate(game);
  const id = fallbackGameId && gameId.test(fallbackGameId) ? { game_id: fallbackGameId } : {};
  send('game_action_result', { ...studio, action, outcome: 'success', ...(game ? gameFields(game) : id) });
  trackV2ElementClicked(
    gameElementProps('game_detail', 'preview_refresh', game ?? fallbackGameId, action),
    v2GameContext,
  );
}

export function reportGameDetailShown(game: GameCard) {
  rememberGameTemplate(game);
  send('surface_view', { ...studio, area: 'game_detail', element: 'detail', ...gameFields(game) });
  trackV2ElementViewed(gameElementProps('template_detail', 'detail', game), v2GameContext);
}

export function reportGameHandoffShown(game: GameCard) {
  send('surface_view', { ...studio, area: 'game_handoff', element: 'handoff', ...gameFields(game) });
  trackV2ElementViewed(gameElementProps('game_handoff', 'handoff', game), v2GameContext);
}

export function reportGameAssetClick(element: Extract<Click['element'], 'open_game' | 'view_all_games' | 'open_game_studio'>, game?: GameCard | null) {
  send('ui_click', { page_name: 'assets', area: 'assets_library', element, ...(game ? gameFields(game) : {}) });
  const v2Element: V2Element = element === 'open_game' ? 'open' : element === 'view_all_games' ? 'view_all' : 'nav_item';
  const workId = game && gameId.test(game.id) ? sanitizeV2EntityId(game.id) : undefined;
  trackV2ElementClicked(
    {
      page: 'home',
      scene: 'my_works',
      area: 'assets_library',
      element: v2Element,
      ...(workId ? { work_id: workId } : {}),
      ...(element === 'open_game_studio' ? { nav_target: 'studio' } : {}),
    },
    v2GameContext,
  );
}

/** Wait after the last keystroke before recording an implicit market search. */
export const GAME_SEARCH_SETTLE_MS = 1500;

const CJK_CHAR_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/**
 * Single non-CJK characters (such as a lone Latin letter or digit mid-typing or
 * mid-backspace) are incomplete fragments rather than settled search queries.
 */
export function isReportableGameSearchQuery(query: string): boolean {
  const keyword = searchKeyword(query);
  if (!keyword) return false;
  return keyword.length >= 2 || CJK_CHAR_RE.test(keyword);
}

export function reportGameSearch(searchId: string, query: string, resultCount: number, category?: string) {
  if (!isReportableGameSearchQuery(query)) return;
  const keyword = searchKeyword(query);
  send('game_search_result', {
    ...studio, area: 'game_market', search_id: searchId, search_keyword: keyword,
    query_length: query.trim().length, result_count: resultCount, outcome: 'success',
    ...(category && category !== 'all' ? optionId(category) : {}),
  });
  trackV2SearchFinished(
    {
      search_id: searchId,
      search_scope: 'work',
      query_text: query,
      result_count: resultCount,
      ...(category ? { filter_category: toV2FilterCategory(category) } : {}),
      duration_ms: 0,
    },
    { studio: 'game', workType: 'game' },
  );
}

type Leaderboard = LeaderboardOrigin;

/** One leaderboard column became visible (at least half on screen for a second); reported once per column per visit. */
export function reportLeaderboardShown(board: Leaderboard) {
  send('surface_view', { ...studio, area: 'game_leaderboard', element: 'leaderboard', leaderboard_id: board.id, leaderboard_data: board.data });
  trackV2ElementViewed(gameElementProps('game_leaderboard', 'leaderboard'), { ...v2GameContext, viewKey: sanitizeSnakeEnum(board.id) });
}

/** A game opened from a leaderboard; `position` is its 1-based rank in that column. */
export function reportLeaderboardClick(board: Leaderboard, rank: number, game: GameCard) {
  rememberGameTemplate(game);
  send('ui_click', { ...studio, area: 'game_leaderboard', element: 'open_game', leaderboard_id: board.id, leaderboard_data: board.data, position: rank, ...gameFields(game) });
  const area = board.id === 'trend_board' ? 'trend_board' : 'game_leaderboard';
  trackV2ElementClicked(gameElementProps(area, 'open', game, board.id, rank), v2GameContext);
}

/** The Leaderboards tab of Discover templates was opened; reported once each time the tab is shown. */
export function reportLeaderboardTabShown() {
  send('surface_view', { ...studio, area: 'game_leaderboard', element: 'library' });
  trackV2ElementViewed(gameElementProps('game_leaderboard', 'leaderboard_tab'), v2GameContext);
}

/** A board chip above the leaderboards was pressed to jump to that board. */
export function reportLeaderboardChipClick(board: Leaderboard, position?: number) {
  send('ui_click', { ...studio, area: 'game_leaderboard', element: 'collection_tab', leaderboard_id: board.id, leaderboard_data: board.data });
  trackV2ElementClicked(gameElementProps('game_leaderboard', 'filter', null, board.id, position), v2GameContext);
}

/** Inline Remix pressed directly on a leaderboard row. */
export function reportLeaderboardRemix(board: Leaderboard, rank: number, game: GameCard) {
  rememberGameTemplate(game);
  send('ui_click', { ...studio, area: 'game_leaderboard', element: 'remix_game', leaderboard_id: board.id, leaderboard_data: board.data, position: rank, ...gameFields(game) });
  const area = board.id === 'trend_board' ? 'trend_board' : 'game_leaderboard';
  trackV2ElementClicked(gameElementProps(area, 'remix', game, board.id, rank), v2GameContext);
}

/** Region selector changed on the Leaderboards tab (slug id only, never free text). */
export function reportLeaderboardRegionChange(region: string) {
  send('ui_click', { ...studio, area: 'game_leaderboard', element: 'filter_option', ...slugField('filter_value', region) });
  trackV2ElementClicked(gameElementProps('game_leaderboard', 'filter', null, region), v2GameContext);
}

/** A blue-ocean gameplay opportunity row was used to seed an original game prompt (mechanic slug only, never prompts). */
export function reportLeaderboardOpportunityClick(mechanicId: string, rank: number) {
  send('ui_click', {
    ...studio, area: 'game_leaderboard', element: 'try_prompt',
    leaderboard_id: 'opportunities', leaderboard_data: 'live', position: rank,
    ...slugField('filter_value', mechanicId),
  });
  trackV2ElementClicked(gameElementProps('game_leaderboard', 'create', null, mechanicId, rank), v2GameContext);
}

/** The live global trend board became visible; reported once per visit. */
export function reportTrendBoardShown() {
  send('surface_view', {
    ...studio, area: 'game_leaderboard', element: 'leaderboard',
    leaderboard_id: 'trend_board', leaderboard_data: 'live',
  });
  trackV2ElementViewed(gameElementProps('trend_board', 'trend_board'), v2GameContext);
}

/** A live global trend board row was used to start an original game (desensitized mechanic slug only, never titles). */
export function reportTrendBoardCreateClick(mechanicId: string, rank: number) {
  send('ui_click', {
    ...studio, area: 'game_leaderboard', element: 'try_prompt',
    leaderboard_id: 'trend_board', leaderboard_data: 'live', position: rank,
    ...slugField('filter_value', mechanicId),
  });
  trackV2ElementClicked(gameElementProps('trend_board', 'create', null, mechanicId, rank), v2GameContext);
}

/** The earnings news block in game info became visible; counts only, never names, amounts or links. */
export function reportGameNewsShown(game: GameCard, itemCount: number, sample: boolean) {
  send('surface_view', { ...studio, area: 'game_news', element: 'news', ...gameFields(game), news_item_count: itemCount, news_sample: sample });
  trackV2ElementViewed(gameElementProps('game_news', 'game_news', game), v2GameContext);
}

/** A source link in the earnings news block was opened. */
export function reportGameNewsSourceClick(game: GameCard, item: { id: string; sourceType: 'primary' | 'reported' | 'estimate'; sample?: boolean }, position: number) {
  send('ui_click', {
    ...studio, area: 'game_news', element: 'open_news_source', ...gameFields(game), position,
    ...slugField('news_item_id', item.id), news_source_type: item.sample ? 'sample' : item.sourceType, news_sample: Boolean(item.sample),
  });
  trackV2ElementClicked(gameElementProps('game_news', 'open_news_source', game, item.sample ? 'sample' : item.sourceType, position + 1), v2GameContext);
}

type CommunityItem = { id: string; type: NonNullable<Click['news_type']>; sourceType: 'primary' | 'official' | 'reported' };

export interface CommunityV2RouteContext {
  readonly page: V2Page;
  readonly studio: V2Studio;
  readonly workType: V2WorkType;
  readonly suppressed?: boolean;
}

/**
 * Resolves the canonical v2 route context for `GameCommunityFeed`, which mounts on
 * both `/explore/community` (`page: 'explore', studio: 'none'`) and Game Studio /
 * SuperAgent Game tabs (`page: 'studio' | 'home', studio: 'game' | 'super_agent'`).
 * Preferring the caller's slot-scoped `useV2RouteContext()` avoids reading stale or
 * foreign global active page state inside hidden KeepAlive slots.
 */
function resolveCommunityV2Context(routeContext?: CommunityV2RouteContext): {
  page: V2Page;
  scene: 'community';
  ctx: { studio: V2Studio; workType: V2WorkType };
} | null {
  if (routeContext) {
    if (routeContext.suppressed) return null;
    return {
      page: routeContext.page,
      scene: 'community',
      ctx: { studio: routeContext.studio, workType: routeContext.workType },
    };
  }
  const active = getV2ActivePageContext();
  if (active) {
    return {
      page: active.page,
      scene: 'community',
      ctx: { studio: active.studio, workType: active.workType },
    };
  }
  return {
    page: 'explore',
    scene: 'community',
    ctx: { studio: 'none', workType: 'none' },
  };
}

function communityV2Payload(
  element: V2Element,
  game?: GameCard | string | null,
  option?: string,
  position?: number,
  routeContext?: CommunityV2RouteContext,
) {
  const resolved = resolveCommunityV2Context(routeContext);
  if (!resolved) return null;
  return {
    props: {
      ...gameElementProps('game_community', element, game, option, position),
      page: resolved.page,
      scene: resolved.scene,
    },
    ctx: resolved.ctx,
  };
}

/** The Community tab of Discover templates was opened; reported once each time the tab is shown, with how many items it holds
 * and how many of them arrived since this browser last opened the tab (0 on a first visit). */
export function reportCommunityShown(itemCount: number, newCount: number, routeContext?: CommunityV2RouteContext) {
  if (routeContext?.suppressed) return;
  send('surface_view', { ...studio, area: 'game_community', element: 'library', news_item_count: itemCount, news_new_count: newCount });
  const payload = communityV2Payload('community_post', null, undefined, undefined, routeContext);
  if (payload) trackV2ElementViewed(payload.props, payload.ctx);
}

/** A Community filter changed. `filter_value` is `<kind>-<value>` from fixed lists (for example `type-earnings`, `region-cn`). */
export function reportCommunityFilter(
  kind: 'type' | 'platform' | 'region' | 'scope' | 'topic' | 'board' | 'range',
  value: string,
  routeContext?: CommunityV2RouteContext,
) {
  if (routeContext?.suppressed) return;
  send('ui_click', { ...studio, area: 'game_community', element: 'filter_option', ...slugField('filter_value', `${kind}-${value}`) });
  const payload = communityV2Payload('filter', null, `${kind}_${value}`, undefined, routeContext);
  if (payload) trackV2ElementClicked(payload.props, payload.ctx);
}

/** The original post of a Community item was opened; `position` is its 1-based place in the filtered feed. */
export function reportCommunitySourceClick(
  item: CommunityItem,
  position: number,
  routeContext?: CommunityV2RouteContext,
) {
  if (routeContext?.suppressed) return;
  send('ui_click', {
    ...studio, area: 'game_community', element: 'open_news_source', position,
    ...slugField('news_item_id', item.id), news_type: item.type, news_source_type: item.sourceType,
  });
  const payload = communityV2Payload('open_news_source', null, item.sourceType, position, routeContext);
  if (payload) trackV2ElementClicked(payload.props, payload.ctx);
}

/** "Make one like this" on a Community item seeded the composer. Only the item id and its kind are sent, never the prompt. */
export function reportCommunityCreateClick(
  item: CommunityItem,
  position: number,
  routeContext?: CommunityV2RouteContext,
) {
  if (routeContext?.suppressed) return;
  send('ui_click', {
    ...studio, area: 'game_community', element: 'try_prompt', position,
    ...slugField('news_item_id', item.id), news_type: item.type, news_source_type: item.sourceType,
  });
  const payload = communityV2Payload('create', null, item.type, position, routeContext);
  if (payload) trackV2ElementClicked(payload.props, payload.ctx);
}

/** The next page of the Community feed was requested. */
export function reportCommunityShowMore(routeContext?: CommunityV2RouteContext) {
  if (routeContext?.suppressed) return;
  send('ui_click', { ...studio, area: 'game_community', element: 'load_more' });
  const payload = communityV2Payload('load_more', null, undefined, undefined, routeContext);
  if (payload) trackV2ElementClicked(payload.props, payload.ctx);
}

/** A hot topic was picked from the ranked list; `position` is its 1-based rank. The topic is a fixed catalogue slug. */
export function reportCommunityTopicClick(
  topicId: string,
  position: number,
  routeContext?: CommunityV2RouteContext,
) {
  if (routeContext?.suppressed) return;
  send('ui_click', { ...studio, area: 'game_community', element: 'open_news_topic', position, ...slugField('filter_value', topicId) });
  const payload = communityV2Payload('community_topic', null, topicId, position, routeContext);
  if (payload) trackV2ElementClicked(payload.props, payload.ctx);
}

/** A community was followed (`selected: true`) or unfollowed. The community is a game platform id from a fixed list. */
export function reportCommunityFollow(
  communityId: string,
  followed: boolean,
  routeContext?: CommunityV2RouteContext,
) {
  if (routeContext?.suppressed) return;
  send('ui_click', { ...studio, area: 'game_community', element: 'follow_community', selected: followed, ...slugField('filter_value', communityId) });
  const payload = communityV2Payload('follow_creator', null, `${communityId}_${followed ? 'on' : 'off'}`, undefined, routeContext);
  if (payload) trackV2ElementClicked(payload.props, payload.ctx);
}

/** A post was liked (`selected: true`) or unliked on OpenGame. Only the item id and its kind are sent. */
export function reportCommunityLike(
  item: CommunityItem,
  position: number,
  liked: boolean,
  routeContext?: CommunityV2RouteContext,
) {
  if (routeContext?.suppressed) return;
  send('ui_click', {
    ...studio, area: 'game_community', element: 'like_post', position, selected: liked,
    ...slugField('news_item_id', item.id), news_type: item.type, news_source_type: item.sourceType,
  });
  const payload = communityV2Payload('like', null, liked ? 'like_add' : 'like_remove', position, routeContext);
  if (payload) trackV2ElementClicked(payload.props, payload.ctx);
}

/** A post was opened inside the Community tab; `position` is its 1-based place in the list it was opened from. */
export function reportCommunityPostOpen(
  item: CommunityItem,
  position: number,
  routeContext?: CommunityV2RouteContext,
) {
  if (routeContext?.suppressed) return;
  send('ui_click', {
    ...studio, area: 'game_community', element: 'open_post', position,
    ...slugField('news_item_id', item.id), news_type: item.type, news_source_type: item.sourceType,
  });
  const payload = communityV2Payload('community_post', null, item.type, position, routeContext);
  if (payload) trackV2ElementClicked(payload.props, payload.ctx);
}

/** An emoji reaction was added (`selected: true`) or removed on a post. The reaction is an id from a fixed list. */
export function reportCommunityReaction(
  item: CommunityItem,
  reaction: string,
  on: boolean,
  routeContext?: CommunityV2RouteContext,
) {
  if (routeContext?.suppressed) return;
  send('ui_click', {
    ...studio, area: 'game_community', element: 'react_post', selected: on,
    ...slugField('news_item_id', item.id), news_type: item.type, ...slugField('filter_value', reaction),
  });
  const payload = communityV2Payload('react_post', null, `${reaction}_${on ? 'on' : 'off'}`, undefined, routeContext);
  if (payload) trackV2ElementClicked(payload.props, payload.ctx);
}

/** A game suggested beside a post was opened to play; `position` is its 1-based place in the suggestions. */
export function reportCommunityRelatedGame(
  item: CommunityItem,
  game: GameCard,
  position: number,
  routeContext?: CommunityV2RouteContext,
) {
  if (routeContext?.suppressed) return;
  send('ui_click', {
    ...studio, area: 'game_community', element: 'open_game', position, ...gameFields(game),
    ...slugField('news_item_id', item.id), news_type: item.type,
  });
  const payload = communityV2Payload('open', game, item.type, position, routeContext);
  if (payload) trackV2ElementClicked(payload.props, payload.ctx);
}
