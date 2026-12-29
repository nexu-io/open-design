import { describe, expect, it } from 'vitest';
import { gameGenres } from '../../../../shared/game-contract';
import { bundledGames, communityGames, genreCovers, genreFigures, genreLabels } from './gameCatalog';
import { buildGameSearchCreatePrompt, popularGameSearchTopics, searchGamesWithFallback } from './gameSearch';

const zhLabels: Record<string, string> = {
  Shooter: '射击',
  Platformer: '平台跳跃',
  'Visual novel': '视觉小说',
  Casual: '超休闲',
  Racing: '竞速',
  Horror: '恐怖',
  Strategy: '策略塔防',
};

const tZh = (key: string) => zhLabels[key] ?? key;

describe('strategy genre and template classification', () => {
  it('registers strategy in gameGenres with artwork and reclassified tower defense templates', () => {
    expect(gameGenres).toContain('strategy');
    expect(genreLabels.strategy).toBe('Strategy');
    expect(genreCovers.strategy).toBeTruthy();
    expect(genreFigures.strategy).toBeTruthy();

    const strategyTemplates = bundledGames.filter(g => g.genre === 'strategy');
    expect(strategyTemplates.length).toBeGreaterThanOrEqual(20);
    const ids = strategyTemplates.map(g => g.id);
    expect(ids).toEqual(expect.arrayContaining([
      'base-defense-battle',
      'plants-vs-zombies',
      'haunted-dorm-clash',
      'lane-turret',
      'village-defense',
      'zombie-siege-3d',
    ]));

    const strategyCommunity = communityGames.filter(g => g.genre === 'strategy');
    expect(strategyCommunity.length).toBeGreaterThanOrEqual(2);
  });
});

describe('searchGamesWithFallback', () => {
  const allPublished = [...communityGames, ...bundledGames].filter(g => g.status === 'published');

  it('matches real user queries that previously produced zero results (Traditional Chinese, mini-game, TD, racing)', () => {
    for (const query of ['鐵路', '迷你', '塔防', '策略塔防', '3D 赛车', '肉鸽', '螺丝', '地铁']) {
      const res = searchGamesWithFallback(allPublished, allPublished, query, {
        locale: 'zh-CN',
        t: tZh,
        isFilteredCategory: false,
      });
      expect(res.matches.length, `expected matches for "${query}"`).toBeGreaterThan(0);
      expect(res.fallbackKind).toBe('none');
    }
  });

  it('falls back to cross-category matches when searching inside a mismatched genre tab', () => {
    const racingOnly = allPublished.filter(g => g.genre === 'racing');
    const res = searchGamesWithFallback(racingOnly, allPublished, '塔防', {
      locale: 'zh-CN',
      t: tZh,
      isFilteredCategory: true,
    });
    expect(res.matches).toHaveLength(0);
    expect(res.fallbackKind).toBe('cross-category');
    expect(res.fallbackGames.length).toBeGreaterThan(0);
    expect(res.fallbackGames.some(g => g.genre === 'strategy')).toBe(true);
  });

  it('falls back to similar games for non-exact compound queries', () => {
    const res = searchGamesWithFallback(allPublished, allPublished, '太空机甲防线守卫战', {
      locale: 'zh-CN',
      t: tZh,
      isFilteredCategory: false,
    });
    expect(res.matches.length + res.fallbackGames.length).toBeGreaterThan(0);
    if (res.matches.length === 0) {
      expect(['similar', 'popular']).toContain(res.fallbackKind);
      expect(res.fallbackGames.length).toBeGreaterThan(0);
    }
  });

  it('falls back to diverse popular games for completely unseen queries and builds an AI prompt', () => {
    const res = searchGamesWithFallback(allPublished, allPublished, 'qxvzlkj-blorf', {
      locale: 'zh-CN',
      t: tZh,
      isFilteredCategory: false,
    });
    expect(res.matches).toHaveLength(0);
    expect(res.fallbackKind).toBe('popular');
    expect(res.fallbackGames.length).toBe(6);
    expect(new Set(res.fallbackGames.map(g => g.genre)).size).toBeGreaterThanOrEqual(3);
    expect(popularGameSearchTopics('zh-CN')).toContain('策略塔防');
    expect(popularGameSearchTopics('en')).toContain('Tower Defense');
    expect(buildGameSearchCreatePrompt('修仙开奶茶店', 'zh-CN')).toContain('修仙开奶茶店');
  });

  it('aligns search topics and auto-composed search create prompts across zh, en, and non-zh/en locales while preserving raw query text', () => {
    for (const zhLocale of ['zh-CN', 'zh', 'ZH_cn', 'zh-Hans']) {
      expect(popularGameSearchTopics(zhLocale)).toContain('策略塔防');
      const prompt = buildGameSearchCreatePrompt('Neon Drift', zhLocale);
      expect(prompt).toContain('帮我做一款');
      expect(prompt).toContain('Neon Drift');
    }
    expect(popularGameSearchTopics('ja')).toContain('Tower Defense');
    expect(popularGameSearchTopics('ar')).toContain('Tower Defense');

    expect(buildGameSearchCreatePrompt('修仙开奶茶店', 'en')).toBe(
      'Create a playable "修仙开奶茶店" game with crisp controls, clear goals, and polished visuals.',
    );
    expect(buildGameSearchCreatePrompt('Dungeon Chef', 'ja-JP')).toContain('「Dungeon Chef」');
    expect(buildGameSearchCreatePrompt('Dungeon Chef', 'ja-JP')).toContain('ミニゲーム');
    expect(buildGameSearchCreatePrompt('Dungeon Chef', 'pt-br')).toContain('Crie um jogo jogável');
    expect(buildGameSearchCreatePrompt('Dungeon Chef', 'ar')).toContain('Create a playable "Dungeon Chef" game');
  });
});
