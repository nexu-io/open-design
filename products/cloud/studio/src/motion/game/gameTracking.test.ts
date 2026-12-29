// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameCard } from '../../../../shared/game-contract';
import { buildBrowserTrackingRuntimeConfig } from '../../../../shared/tracking-runtime-config';
import { validProperties } from '../../../../tracking/core.ts';
import { studioEvents } from '../../../../tracking/events.ts';
import { attributedGameIdFor } from './gameAttribution';
import { configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests, syncV2ActivePageContext } from '../trackingV2';

const sent: { event: string; properties: Record<string, unknown> }[] = [];
vi.mock('../tracking', () => ({ trackMotion: vi.fn(async (event: string, properties: Record<string, unknown>) => { sent.push({ event, properties }); return 'queued'; }) }));

const tracking = await import('./gameTracking');
await (await import('../reporting')).loadReportingTransport();

const card = (patch: Partial<GameCard> = {}): GameCard => ({
  id: 'tennis-go-wild', title: 'Secret Title', description: 'A private brief', genre: 'casual', style: 'pixel', setting: 'modern', multiplayer: false,
  maxPlayers: 1, status: 'published', cover: null, playUrl: '/motion-api/games/tennis-go-wild/play', plays: 3, likes: 0, dislikes: 0,
  reaction: 0, favorite: false, source: 'template', createdAt: '2026-11-20T00:00:00.000Z', updatedAt: '2026-11-20T00:00:00.000Z', ...patch,
} as GameCard);

const of = (event: string) => sent.filter(row => row.event === event).map(row => row.properties);
function expectAdmitted() {
  for (const row of sent) expect(validProperties(studioEvents, row.event, row.properties), `${row.event} ${JSON.stringify(row.properties)}`).toBe(true);
  expect(JSON.stringify(sent)).not.toMatch(/Secret Title|private brief|\/motion-api\//);
}

beforeEach(() => { sent.length = 0; });

it('reports the Game Studio funnel with catalogue ids and fixed categories only', () => {
  const template = card();
  const mine = card({ id: '3f1c2a4b-5d6e-4f70-8a9b-0c1d2e3f4a5b', source: 'mine', status: 'draft', orientation: 'portrait', title: 'Make a Secret Title' });
  tracking.reportGameClick('game_composer', 'game_option', null, { game_option_kind: 'genre', selected: true, filter_value: 'shooter' });
  tracking.reportGameClick('game_composer', 'submit_game');
  tracking.reportGameCreate('brief', { game: mine, handoff: 'super_agent' },
    { brief: { genre: 'shooter', style: 'pixel', setting: null, orientation: 'portrait', multiplayer: false, playableAd: true, hasPrompt: true } });
  tracking.reportGameClick('game_market', 'open_game', template, { position: 2 });
  tracking.reportGameAction('play', 'success', template);
  tracking.reportGameClick('game_detail', 'remix_game', template);
  tracking.reportGameCreate('remix', { error: 'service_unavailable' }, { source: template });
  tracking.reportGameAction('copy_link', 'unavailable', mine);

  expect(of('game_create_result')).toEqual([
    expect.objectContaining({ page_name: 'creative_studio', studio_id: 'game', create_route: 'brief', outcome: 'success', handoff: 'super_agent',
      game_id: mine.id, game_source: 'mine', game_status: 'draft', game_orientation: 'portrait', game_style: 'pixel', playable_ad: true, has_prompt: true }),
    expect.objectContaining({ create_route: 'remix', outcome: 'failure', error_kind: 'service_unavailable', source_game_id: 'tennis-go-wild', source_game_source: 'template' }),
  ]);
  expect(of('game_create_result')[0]).not.toHaveProperty('game_setting');
  expect(of('game_action_result')).toEqual([
    expect.objectContaining({ action: 'play', outcome: 'success', game_id: 'tennis-go-wild', game_genre: 'casual', game_source: 'template' }),
    expect.objectContaining({ action: 'copy_link', outcome: 'unavailable', game_source: 'mine' }),
  ]);
  expect(of('ui_click').map(row => row.element)).toEqual(['game_option', 'submit_game', 'open_game', 'remix_game']);
  expectAdmitted();
});

it('labels external community games and drops ids the schema cannot admit', () => {
  tracking.reportGameAction('play', 'failure', card({ id: 'has spaces/and slashes', source: 'community', external: { postUrl: 'https://x.com/a', author: 'a', model: 'm', embeddable: false } } as Partial<GameCard>));
  expect(of('game_action_result')[0]).toMatchObject({ game_source: 'community', outcome: 'failure' });
  expect(of('game_action_result')[0]).not.toHaveProperty('game_id');
  expectAdmitted();
});

it('admits every cloud-share result shape', () => {
  const entryId = crypto.randomUUID();
  for (const properties of [
    { publish_target: 'game', action: 'publish', outcome: 'success', copied: true, publish_attempt_id: crypto.randomUUID(), account_state: 'signed_in', is_guest: false },
    { publish_target: 'game', action: 'publish', outcome: 'success', copied: true, publish_attempt_id: crypto.randomUUID(), account_state: 'signed_out', is_guest: true },
    { publish_target: 'design', action: 'resume', outcome: 'failure', error_kind: 'auth_required', publish_attempt_id: crypto.randomUUID(), account_state: 'reauth_required', is_guest: true },
    { publish_target: 'html', action: 'sign_in', outcome: 'cancelled', publish_attempt_id: crypto.randomUUID(), account_state: 'authorizing', is_guest: false },
    { publish_target: 'game', action: 'sign_in', outcome: 'success', publish_attempt_id: crypto.randomUUID(), account_state: 'unknown', hook_id: 'game_publish_signin', entry_id: entryId },
  ]) expect(validProperties(studioEvents, 'web_publish_result', properties)).toBe(true);
  expect(validProperties(studioEvents, 'web_publish_result', { publish_target: 'game', action: 'publish', outcome: 'success', publish_attempt_id: crypto.randomUUID(), url: 'https://example.com' })).toBe(false);
  expect(validProperties(studioEvents, 'web_publish_result', { publish_target: 'game', action: 'publish', outcome: 'success', publish_attempt_id: crypto.randomUUID(), account_state: 'guest' })).toBe(false);
  expect(validProperties(studioEvents, 'ui_click', { page_name: 'creative_studio', area: 'web_publish', element: 'open_publish', publish_target: 'motion' })).toBe(true);
  expect(validProperties(studioEvents, 'surface_view', { page_name: 'creative_studio', area: 'entitlement_gate', element: 'gate_card', hook_id: 'game_publish_signin', publish_target: 'game' })).toBe(true);
  expect(validProperties(studioEvents, 'entitlement_refresh_result', { page_name: 'settings', hook_id: 'settings_subscription', entry_id: entryId, outcome: 'success', plan_changed: true })).toBe(true);
});

it('reports Game detail/handoff exposures, trailer actions, and Assets game entries', () => {
  const mine = card({ id: '3f1c2a4b-5d6e-4f70-8a9b-0c1d2e3f4a5b', source: 'mine', status: 'ready' });
  tracking.reportGameDetailShown(mine);
  tracking.reportGameHandoffShown(mine);
  tracking.reportGameClick('game_detail', 'create_trailer', mine);
  tracking.reportGameAction('start_trailer', 'success', mine);
  tracking.reportGameClick('game_detail', 'regenerate_trailer', mine);
  tracking.reportGameAction('regenerate_trailer', 'failure', mine);
  tracking.reportGameClick('game_detail', 'open_trailer_project', mine);
  tracking.reportGameAction('open_trailer_project', 'success', mine);
  tracking.reportGameAssetClick('open_game', mine);
  tracking.reportGameAssetClick('view_all_games');
  tracking.reportGameAssetClick('open_game_studio');
  const searchId = crypto.randomUUID();
  tracking.reportGameSearch(searchId, '  snake  ', 0, 'arcade');
  tracking.reportGameSearch(crypto.randomUUID(), '   ', 10, 'all');
  tracking.reportGameSearch(crypto.randomUUID(), 'a', 0, 'all');
  const cjkSearchId = crypto.randomUUID();
  tracking.reportGameSearch(cjkSearchId, '车', 4, 'all');

  expect(of('surface_view')).toEqual([
    expect.objectContaining({ page_name: 'creative_studio', studio_id: 'game', area: 'game_detail', element: 'detail', game_id: mine.id }),
    expect.objectContaining({ page_name: 'creative_studio', studio_id: 'game', area: 'game_handoff', element: 'handoff', game_id: mine.id }),
  ]);
  expect(of('game_search_result')).toEqual([
    expect.objectContaining({ page_name: 'creative_studio', studio_id: 'game', area: 'game_market', search_id: searchId, search_keyword: 'snake', query_length: 5, result_count: 0, outcome: 'success', filter_value: 'arcade' }),
    expect.objectContaining({ page_name: 'creative_studio', studio_id: 'game', area: 'game_market', search_id: cjkSearchId, search_keyword: '车', query_length: 1, result_count: 4, outcome: 'success' }),
  ]);
  expect(of('game_action_result').map(row => [row.action, row.outcome])).toEqual([
    ['start_trailer', 'success'],
    ['regenerate_trailer', 'failure'],
    ['open_trailer_project', 'success'],
  ]);
  expect(of('ui_click').filter(row => row.page_name === 'assets').map(row => row.element)).toEqual([
    'open_game', 'view_all_games', 'open_game_studio',
  ]);
  expectAdmitted();
});

it('reports leaderboard exposure and clicks with the board, data source and rank', () => {
  sent.length = 0;
  tracking.reportLeaderboardShown({ id: 'social', data: 'live' });
  tracking.reportLeaderboardClick({ id: 'hot', data: 'mock' }, 3, card());
  expect(of('surface_view')).toEqual([expect.objectContaining({ area: 'game_leaderboard', element: 'leaderboard', leaderboard_id: 'social', leaderboard_data: 'live' })]);
  const [click] = of('ui_click');
  expect(click).toEqual(expect.objectContaining({ area: 'game_leaderboard', element: 'open_game', leaderboard_id: 'hot', leaderboard_data: 'mock', position: 3, game_id: 'tennis-go-wild' }));
  expect(JSON.stringify(click)).not.toContain('Secret Title');
  tracking.reportLeaderboardTabShown();
  tracking.reportLeaderboardChipClick({ id: 'monetize', data: 'curated' });
  tracking.reportLeaderboardRemix({ id: 'market_trends', data: 'live' }, 1, card());
  tracking.reportGameClick('game_detail', 'remix_game', card(), { leaderboard_id: 'social', leaderboard_data: 'live' });
  tracking.reportLeaderboardRegionChange('cn');
  tracking.reportLeaderboardOpportunityClick('stone-gacha', 1);
  expect(of('surface_view').at(-1)).toEqual(expect.objectContaining({ area: 'game_leaderboard', element: 'library' }));
  expect(of('ui_click').slice(-5)).toEqual([
    expect.objectContaining({ area: 'game_leaderboard', element: 'collection_tab', leaderboard_id: 'monetize', leaderboard_data: 'curated' }),
    expect.objectContaining({ area: 'game_leaderboard', element: 'remix_game', leaderboard_id: 'market_trends', leaderboard_data: 'live', position: 1, game_id: 'tennis-go-wild' }),
    expect.objectContaining({ area: 'game_detail', element: 'remix_game', leaderboard_id: 'social', leaderboard_data: 'live', game_id: 'tennis-go-wild' }),
    expect.objectContaining({ area: 'game_leaderboard', element: 'filter_option', filter_value: 'cn' }),
    expect.objectContaining({ area: 'game_leaderboard', element: 'try_prompt', leaderboard_id: 'opportunities', leaderboard_data: 'live', position: 1, filter_value: 'stone-gacha' }),
  ]);
  expectAdmitted();
});

it('reports the earnings news exposure and source clicks without names, amounts or links', () => {
  const template = card({ id: 'flappy-pixel-bird' });
  tracking.reportGameNewsShown(template, 2, false);
  tracking.reportGameNewsSourceClick(template, { id: 'flappy-bird-dong-nguyen-2014', sourceType: 'reported' }, 0);
  tracking.reportGameNewsSourceClick(template, { id: 'sample-flappy-pixel-bird', sourceType: 'primary', sample: true }, 1);
  expect(of('surface_view')).toEqual([
    expect.objectContaining({ area: 'game_news', element: 'news', game_id: 'flappy-pixel-bird', news_item_count: 2, news_sample: false }),
  ]);
  expect(of('ui_click')).toEqual([
    expect.objectContaining({ area: 'game_news', element: 'open_news_source', news_item_id: 'flappy-bird-dong-nguyen-2014', news_source_type: 'reported', news_sample: false, position: 0 }),
    expect.objectContaining({ news_item_id: 'sample-flappy-pixel-bird', news_source_type: 'sample', news_sample: true, position: 1 }),
  ]);
  expectAdmitted();
});

describe('Game Studio tracking v2', () => {
  const events: { event_name: string; properties: Record<string, unknown>; studio: string; work_type: string }[] = [];
  const context = { studio: 'game', work_type: 'game' };
  const properties = (eventName: string) => events.filter(event => event.event_name === eventName).map(event => event.properties);

  beforeEach(() => {
    events.length = 0;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      events.push(...JSON.parse(String(init?.body)).events);
      return Response.json({ ok: true });
    }));
    configureTrackingV2(buildBrowserTrackingRuntimeConfig({
      protocol: 'v2', posthogEnabled: true, allowlistEnabled: true, env: 'test', surface: 'cloud_web', appVersion: '2.0.0', appCommit: '1234567',
    }));
  });

  afterEach(() => {
    resetTrackingV2ForTests();
    vi.unstubAllGlobals();
  });

  it('counts one detail and handoff exposure and one settled result per clipboard attempt', async () => {
    const game = card();
    tracking.reportGameDetailShown(game);
    tracking.reportGameDetailShown(game);
    tracking.reportGameDetailShown(card({ id: 'https://example.com/game' }));
    tracking.reportGameHandoffShown(game);
    for (const outcome of ['success', 'failure', 'failure'] as const) {
      tracking.reportGameInstructionCopyAttempt(game);
      tracking.reportGameAction('copy_instruction', outcome, game);
    }

    expect(await flushTrackingV2()).toBe('accepted');
    expect(properties('element_viewed')).toEqual([
      { page: 'studio', area: 'template_detail', element: 'detail', work_id: game.id, template_id: game.id },
      { page: 'studio', area: 'template_detail', element: 'detail' },
      { page: 'studio', area: 'game_handoff', element: 'handoff', work_id: game.id, template_id: game.id },
    ]);
    expect(properties('element_clicked')).toEqual(['clipboard_written', 'manual_fallback_shown', 'manual_fallback_shown'].map(option_value => ({
      page: 'studio', area: 'game_handoff', element: 'copy_instruction', work_id: game.id, template_id: game.id, option_value,
    })));
    expect(of('ui_click')).toHaveLength(0);
    for (const event of events) expect(event).toMatchObject(context);
  });

  it('reports every remix action and gameplay milestone without client AI results', async () => {
    const game = card();
    const elements = [
      'skin_option', 'param_slider', 'reset_params', 'make_mine', 'compare_toggle', 'swap_hero', 'agent_suggestion', 'share_copy', 'remix_again',
      'play_new_version', 'hero_option', 'hero_ai_open', 'hero_ai_generate', 'hero_ai_keep_current', 'theme_ai_open', 'theme_ai_generate', 'theme_ai_keep_current',
    ] as const;
    tracking.reportGameRemixShown(game);
    for (const [index, element] of elements.entries()) tracking.reportGameRemixClick(element, game, 'Catalog--Option.1', index + 1);
    tracking.reportGameRemixClick('skin_option', game, 'https://example.com/private');
    tracking.reportGameRemixResult('remix_ready', game, 140);
    tracking.reportGameRemixResult('level_clear', game);
    tracking.reportGameRemixResult('hero_ai_generate', game, 734);
    tracking.reportGameRemixResult('theme_ai_generate', game, 527);

    expect(await flushTrackingV2()).toBe('accepted');
    expect(properties('element_viewed')).toEqual(['remix_panel', 'remix_ready', 'level_clear'].map(element => ({
      page: 'studio', area: 'game_remix', element, work_id: game.id, template_id: game.id,
    })));
    expect(properties('element_clicked')).toEqual([
      ...elements.map((element, index) => ({
        page: 'studio', area: 'game_remix', element, work_id: game.id, template_id: game.id, option_value: 'catalog_option_1', position: index + 1,
      })),
      { page: 'studio', area: 'game_remix', element: 'skin_option', work_id: game.id, template_id: game.id },
    ]);
    expect(events.every(event => event.event_name === 'element_viewed' || event.event_name === 'element_clicked')).toBe(true);
  });

  it('deduplicates board exposures independently and records board, region and rank on interactions', async () => {
    const game = card();
    const hot = { id: 'hot', data: 'live' } as const;
    const social = { id: 'social', data: 'live' } as const;
    tracking.reportLeaderboardTabShown();
    tracking.reportLeaderboardShown(hot);
    tracking.reportLeaderboardShown(hot);
    tracking.reportLeaderboardShown(social);
    tracking.reportTrendBoardShown();
    tracking.reportGameNewsShown(game, 2, false);
    tracking.reportLeaderboardClick(hot, 3, game);
    tracking.reportLeaderboardRemix(social, 4, game);
    tracking.reportLeaderboardClick({ id: 'trend_board', data: 'live' }, 2, game);
    tracking.reportLeaderboardRemix({ id: 'trend_board', data: 'live' }, 6, game);
    tracking.reportLeaderboardChipClick(social, 2);
    tracking.reportLeaderboardRegionChange('North-America');
    tracking.reportLeaderboardOpportunityClick('Stone-Gacha', 1);
    tracking.reportTrendBoardCreateClick('Brick.Breaker', 5);
    tracking.reportGameNewsSourceClick(game, { id: 'named-person', sourceType: 'reported' }, 0);

    expect(await flushTrackingV2()).toBe('accepted');
    expect(properties('element_viewed').map(({ area, element }) => [area, element])).toEqual([
      ['game_leaderboard', 'leaderboard_tab'], ['game_leaderboard', 'leaderboard'], ['game_leaderboard', 'leaderboard'],
      ['trend_board', 'trend_board'], ['game_news', 'game_news'],
    ]);
    expect(properties('element_clicked')).toMatchObject([
      { area: 'game_leaderboard', element: 'open', option_value: 'hot', position: 3, work_id: game.id, template_id: game.id },
      { area: 'game_leaderboard', element: 'remix', option_value: 'social', position: 4, work_id: game.id, template_id: game.id },
      { area: 'trend_board', element: 'open', option_value: 'trend_board', position: 2, work_id: game.id, template_id: game.id },
      { area: 'trend_board', element: 'remix', option_value: 'trend_board', position: 6, work_id: game.id, template_id: game.id },
      { area: 'game_leaderboard', element: 'filter', option_value: 'social', position: 2 },
      { area: 'game_leaderboard', element: 'filter', option_value: 'north_america' },
      { area: 'game_leaderboard', element: 'create', option_value: 'stone_gacha', position: 1 },
      { area: 'trend_board', element: 'create', option_value: 'brick_breaker', position: 5 },
      { area: 'game_news', element: 'open_news_source', option_value: 'reported', position: 1, work_id: game.id, template_id: game.id },
    ]);
    expect(JSON.stringify(events)).not.toContain('named-person');
  });

  it('distinguishes open and play and preserves the surface and safe catalog option', async () => {
    const game = card();
    const clicks = [
      ['game_market', 'open_game', 'game_gallery', 'open'],
      ['game_market', 'play_game', 'game_gallery', 'play'],
      ['game_market', 'surprise_me', 'game_gallery', 'surprise_me'],
      ['game_market', 'category_select', 'game_gallery', 'filter'],
      ['game_handoff', 'continue_in_agent', 'game_handoff', 'continue_in_agent'],
      ['game_handoff', 'open_in_codex', 'game_handoff', 'open_in_codex'],
      ['game_detail', 'edit_in_agent', 'game_detail', 'edit_in_agent'],
      ['game_detail', 'copy_game_link', 'game_detail', 'copy_link'],
      ['game_share_guide', 'share_from_guide', 'game_share_guide', 'share_from_guide'],
      ['game_share_guide', 'dismiss_share_guide', 'game_share_guide', 'dismiss_share_guide'],
      ['game_build_wait', 'play_while_waiting', 'game_build_wait', 'play_while_waiting'],
      ['game_build_wait', 'enable_notifications', 'game_build_wait', 'enable_notifications'],
      ['game_build_wait', 'back_to_build', 'game_build_wait', 'back_to_build'],
      ['game_build_wait', 'play_built_game', 'game_build_wait', 'play_built_game'],
      ['game_build_wait', 'dismiss_build_notice', 'game_build_wait', 'dismiss_build_notice'],
    ] as const;
    for (const [area, element] of clicks) tracking.reportGameClick(area, element, game, { filter_value: 'Top-Earning', position: 2 });
    tracking.reportGameClick('game_market', 'open_game', game, { filter_value: 'person@example.com', collection_id: 'Top.Games' });
    tracking.reportGameClick('game_market', 'open_game', game, { hub_id: 'Game--Hub' });

    expect(await flushTrackingV2()).toBe('accepted');
    expect(properties('element_clicked')).toEqual([
      ...clicks.map(([, , area, element]) => ({ page: 'studio', area, element, option_value: 'top_earning', position: 2, work_id: game.id, template_id: game.id })),
      { page: 'studio', area: 'game_gallery', element: 'open', option_value: 'top_games', work_id: game.id, template_id: game.id },
      { page: 'studio', area: 'game_gallery', element: 'open', option_value: 'game_hub', work_id: game.id, template_id: game.id },
    ]);
  });

  it('populates template_id for catalog/community games and template-derived remixes, never for blank or UUID-parent user games', async () => {
    const templateGame = card({ id: 'plants-vs-zombies', source: 'template' });
    const communityGame = card({
      id: 'community-hit-1',
      source: 'community',
      external: { postUrl: 'https://x.com/a/1', author: 'creator', model: 'm', embeddable: true },
    } as Partial<GameCard>);
    const remixedFromTemplate = card({
      id: '11111111-2222-4333-8444-555555555555',
      source: 'mine',
      remixOf: 'plants-vs-zombies',
    });
    const remixedFromUserWork = card({
      id: '22222222-3333-4444-8555-666666666666',
      source: 'mine',
      remixOf: '11111111-2222-4333-8444-555555555555',
    });
    const blankMine = card({
      id: '33333333-4444-4555-8666-777777777777',
      source: 'mine',
      remixOf: null,
    });
    const mineWithExternalMeta = card({
      id: '44444444-5555-4666-8777-888888888888',
      source: 'mine',
      remixOf: null,
      external: { url: 'https://example.com/g', postUrl: 'https://x.com/a/2', author: 'me', model: 'm', embeddable: true },
    });
    const nestedRemixWithPersistedRoot = card({
      id: '55555555-6666-4777-8888-999999999999',
      source: 'mine',
      remixOf: '11111111-2222-4333-8444-555555555555',
      rootTemplateId: 'plants-vs-zombies',
    });

    tracking.reportGameClick('game_market', 'open_game', templateGame, { position: 1 });
    tracking.reportGameClick('game_market', 'open_game', communityGame, { position: 2 });
    tracking.reportGameClick('game_detail', 'remix_game', remixedFromTemplate);
    tracking.reportGameClick('game_detail', 'remix_game', remixedFromUserWork);
    tracking.reportGameClick('game_detail', 'remix_game', blankMine);
    tracking.reportGameClick('game_detail', 'remix_game', mineWithExternalMeta);
    tracking.reportGameClick('game_detail', 'remix_game', nestedRemixWithPersistedRoot);

    expect(await flushTrackingV2()).toBe('accepted');
    expect(properties('element_clicked')).toEqual([
      { page: 'studio', area: 'game_gallery', element: 'open', work_id: 'plants-vs-zombies', template_id: 'plants-vs-zombies', position: 1 },
      { page: 'studio', area: 'game_gallery', element: 'open', work_id: 'community-hit-1', template_id: 'community-hit-1', position: 2 },
      { page: 'studio', area: 'game_detail', element: 'remix', work_id: remixedFromTemplate.id, template_id: 'plants-vs-zombies' },
      { page: 'studio', area: 'game_detail', element: 'remix', work_id: remixedFromUserWork.id },
      { page: 'studio', area: 'game_detail', element: 'remix', work_id: blankMine.id },
      { page: 'studio', area: 'game_detail', element: 'remix', work_id: mineWithExternalMeta.id },
      { page: 'studio', area: 'game_detail', element: 'remix', work_id: nestedRemixWithPersistedRoot.id, template_id: 'plants-vs-zombies' },
    ]);
    expect(attributedGameIdFor(templateGame)).toBe('plants-vs-zombies');
    expect(attributedGameIdFor(remixedFromTemplate)).toBe('plants-vs-zombies');
    expect(attributedGameIdFor(remixedFromUserWork)).toBeUndefined();
    expect(attributedGameIdFor(nestedRemixWithPersistedRoot)).toBe('plants-vs-zombies');
  });

  it('bridges preview refresh, collection banner, assets clicks, and all community helpers in v2', async () => {
    const game = card({ id: 'game-v2-1' });
    const communityItem = { id: 'post-42', type: 'earnings' as const, sourceType: 'reported' as const };

    tracking.reportGamePreviewRefresh('preview_auto_refresh', game);
    tracking.reportGamePreviewRefresh('preview_manual_refresh', null, 'game-v2-2');
    tracking.reportGamePreviewRefresh('preview_manual_refresh', null, 'invalid/id with spaces');
    tracking.reportGameCollectionBannerView('top-picks');
    tracking.reportGameCollectionBannerView('top-picks');
    tracking.reportGameAssetClick('open_game', game);
    tracking.reportGameAssetClick('view_all_games');
    tracking.reportGameAssetClick('open_game_studio');

    tracking.reportCommunityShown(12, 3);
    tracking.reportCommunityFilter('type', 'earnings');
    tracking.reportCommunitySourceClick(communityItem, 1);
    tracking.reportCommunityCreateClick(communityItem, 2);
    tracking.reportCommunityShowMore();
    tracking.reportCommunityTopicClick('mini-games', 3);
    tracking.reportCommunityFollow('wechat', true);
    tracking.reportCommunityLike(communityItem, 4, true);
    tracking.reportCommunityPostOpen(communityItem, 5);
    tracking.reportCommunityReaction(communityItem, 'fire', true);
    tracking.reportCommunityRelatedGame(communityItem, game, 6);

    expect(await flushTrackingV2()).toBe('accepted');
    expect(properties('element_viewed')).toEqual([
      { page: 'studio', area: 'game_gallery', element: 'banner' },
      { page: 'explore', scene: 'community', area: 'game_community', element: 'community_post' },
    ]);
    expect(properties('element_clicked')).toEqual([
      { page: 'studio', area: 'game_detail', element: 'preview_refresh', work_id: 'game-v2-1', template_id: 'game-v2-1', option_value: 'preview_auto_refresh' },
      { page: 'studio', area: 'game_detail', element: 'preview_refresh', work_id: 'game-v2-2', option_value: 'preview_manual_refresh' },
      { page: 'studio', area: 'game_detail', element: 'preview_refresh', option_value: 'preview_manual_refresh' },
      { page: 'home', scene: 'my_works', area: 'assets_library', element: 'open', work_id: 'game-v2-1' },
      { page: 'home', scene: 'my_works', area: 'assets_library', element: 'view_all' },
      { page: 'home', scene: 'my_works', area: 'assets_library', element: 'nav_item', nav_target: 'studio' },
      { page: 'explore', scene: 'community', area: 'game_community', element: 'filter', option_value: 'type_earnings' },
      { page: 'explore', scene: 'community', area: 'game_community', element: 'open_news_source', option_value: 'reported', position: 1 },
      { page: 'explore', scene: 'community', area: 'game_community', element: 'create', option_value: 'earnings', position: 2 },
      { page: 'explore', scene: 'community', area: 'game_community', element: 'load_more' },
      { page: 'explore', scene: 'community', area: 'game_community', element: 'community_topic', option_value: 'mini_games', position: 3 },
      { page: 'explore', scene: 'community', area: 'game_community', element: 'follow_creator', option_value: 'wechat_on' },
      { page: 'explore', scene: 'community', area: 'game_community', element: 'like', option_value: 'like_add', position: 4 },
      { page: 'explore', scene: 'community', area: 'game_community', element: 'community_post', option_value: 'earnings', position: 5 },
      { page: 'explore', scene: 'community', area: 'game_community', element: 'react_post', option_value: 'fire_on' },
      { page: 'explore', scene: 'community', area: 'game_community', element: 'open', work_id: 'game-v2-1', template_id: 'game-v2-1', option_value: 'earnings', position: 6 },
    ]);
    const communityEvents = events.filter(event => event.properties.area === 'game_community');
    expect(communityEvents).toHaveLength(11);
    for (const event of communityEvents) {
      expect(event).toMatchObject({ studio: 'none', work_type: 'none' });
    }
  });

  it('adapts reportCommunity* v2 page, studio, and work_type to the synced active route context', async () => {
    const communityItem = { id: 'post-99', type: 'earnings' as const, sourceType: 'reported' as const };

    // 1. Explore community route (/explore/community or /zh-CN/explore/community) -> explore / none
    syncV2ActivePageContext({ page: 'explore', scene: 'community', studio: 'none', workType: 'none' });
    tracking.reportCommunityShown(5, 1);
    tracking.reportCommunityFilter('type', 'earnings');

    // 2. Game Studio active route -> studio / game
    syncV2ActivePageContext({ page: 'studio', scene: 'game', studio: 'game', workType: 'game' });
    tracking.reportCommunityShown(5, 1);
    tracking.reportCommunityPostOpen(communityItem, 2);

    expect(await flushTrackingV2()).toBe('accepted');
    const communityEvents = events.filter(event => event.properties.area === 'game_community');
    expect(communityEvents).toHaveLength(4);
    expect(communityEvents[0]).toMatchObject({
      event_name: 'element_viewed',
      studio: 'none',
      work_type: 'none',
      properties: { page: 'explore', scene: 'community', area: 'game_community', element: 'community_post' },
    });
    expect(communityEvents[1]).toMatchObject({
      event_name: 'element_clicked',
      studio: 'none',
      work_type: 'none',
      properties: { page: 'explore', scene: 'community', area: 'game_community', element: 'filter', option_value: 'type_earnings' },
    });
    expect(communityEvents[2]).toMatchObject({
      event_name: 'element_viewed',
      studio: 'game',
      work_type: 'game',
      properties: { page: 'studio', scene: 'community', area: 'game_community', element: 'community_post' },
    });
    expect(communityEvents[3]).toMatchObject({
      event_name: 'element_clicked',
      studio: 'game',
      work_type: 'game',
      properties: { page: 'studio', scene: 'community', area: 'game_community', element: 'community_post', position: 2 },
    });
  });

  it('prefers explicit CommunityV2RouteContext over global active context and skips suppressed slots', async () => {
    const communityItem = { id: 'post-slot', type: 'earnings' as const, sourceType: 'reported' as const };
    syncV2ActivePageContext({ page: 'explore', scene: 'gallery', studio: 'none', workType: 'none' });

    // Hidden KeepAlive slot (`suppressed: true`) emits neither legacy surface_view nor v2 element_viewed.
    tracking.reportCommunityShown(5, 1, {
      page: 'studio',
      studio: 'game',
      workType: 'game',
      suppressed: true,
    });
    expect(of('surface_view')).toHaveLength(0);

    // Active slot context overrides foreign global active page context.
    tracking.reportCommunityShown(5, 1, {
      page: 'studio',
      studio: 'game',
      workType: 'game',
      suppressed: false,
    });
    tracking.reportCommunityPostOpen(communityItem, 1, {
      page: 'studio',
      studio: 'game',
      workType: 'game',
      suppressed: false,
    });

    expect(await flushTrackingV2()).toBe('accepted');
    const communityEvents = events.filter(event => event.properties.area === 'game_community');
    expect(communityEvents).toHaveLength(2);
    expect(communityEvents[0]).toMatchObject({
      event_name: 'element_viewed',
      studio: 'game',
      work_type: 'game',
      properties: { page: 'studio', scene: 'community', area: 'game_community', element: 'community_post' },
    });
    expect(communityEvents[1]).toMatchObject({
      event_name: 'element_clicked',
      studio: 'game',
      work_type: 'game',
      properties: { page: 'studio', scene: 'community', area: 'game_community', element: 'community_post', position: 1 },
    });
  });
});

it('reports same-tab preview auto-refresh and manual refresh actions under game_action_result', () => {
  const mine = card({ id: '3f1c2a4b-5d6e-4f70-8a9b-0c1d2e3f4a5b', source: 'mine', status: 'ready' });
  tracking.reportGamePreviewRefresh('preview_auto_refresh', mine);
  tracking.reportGamePreviewRefresh('preview_manual_refresh', null, mine.id);
  tracking.reportGamePreviewRefresh('preview_manual_refresh', null, 'invalid/id with spaces');
  expect(of('game_action_result')).toEqual([
    expect.objectContaining({ page_name: 'creative_studio', studio_id: 'game', action: 'preview_auto_refresh', outcome: 'success', game_id: mine.id, game_source: 'mine', game_status: 'ready' }),
    expect.objectContaining({ page_name: 'creative_studio', studio_id: 'game', action: 'preview_manual_refresh', outcome: 'success', game_id: mine.id }),
    expect.objectContaining({ page_name: 'creative_studio', studio_id: 'game', action: 'preview_manual_refresh', outcome: 'success' }),
  ]);
  expect(of('game_action_result')[2]).not.toHaveProperty('game_id');
  expectAdmitted();
});
