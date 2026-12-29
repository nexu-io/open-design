import { describe, expect, it } from 'vitest';
import feedData from '../../../../shared/game-community-feed.json';
import type { CommunityFeedItem } from './gameCommunityFeedData';
import {
  communityLanguageAvailable,
  communityPackFor,
  communityText,
  formatCommunitySourceName,
  type CommunityLocalePack,
} from './gameCommunityText';

const item = {
  id: 'post',
  title: { en: 'English title', 'zh-CN': '中文标题' },
  summary: { en: 'English summary', 'zh-CN': '中文摘要' },
  keyPoints: { en: ['one', 'two'], 'zh-CN': ['一', '二'] },
  topicId: 'steam-rules',
} as unknown as CommunityFeedItem;

const pack: CommunityLocalePack = {
  locale: 'ja',
  items: { post: { title: '日本語のタイトル', summary: '日本語の要約', keyPoints: ['一つ目', '二つ目'] } },
  topics: { 'steam-rules': 'Steam の審査待ちと新ルール' },
};

const NON_LATIN_OR_FULLWIDTH = /[\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\uff00-\uffef]/;

describe('community text by language', () => {
  it('reads Chinese and English from the item itself', () => {
    expect(communityText('zh-CN', null).title(item)).toBe('中文标题');
    expect(communityText('en', null).summary(item)).toBe('English summary');
    expect(communityText('zh-CN', null).keyPoints(item)).toEqual(['一', '二']);
  });

  it('uses the language file for other locales and says which language the text is in', () => {
    const text = communityText('ja', pack);
    expect(text.title(item)).toBe('日本語のタイトル');
    expect(text.keyPoints(item)).toEqual(['一つ目', '二つ目']);
    expect(text.topic('steam-rules')).toBe('Steam の審査待ちと新ルール');
    expect(text.lang(item)).toBe('ja');
  });

  it('falls back to English while the file loads, for missing items, and for key points that do not line up', () => {
    expect(communityText('ja', null).title(item)).toBe('English title');
    expect(communityText('ja', null).lang(item)).toBe('en');
    const other = { ...item, id: 'unknown' } as CommunityFeedItem;
    expect(communityText('ja', pack).title(other)).toBe('English title');
    const short: CommunityLocalePack = { ...pack, items: { post: { ...pack.items.post, keyPoints: ['一つ目'] } } };
    expect(communityText('ja', short).keyPoints(item)).toEqual(['one', 'two']);
  });

  it('knows English and Chinese are always available', () => {
    expect(communityLanguageAvailable('en')).toBe(true);
    expect(communityLanguageAvailable('zh-CN')).toBe(true);
  });

  it('never shows one language\'s text under another locale', () => {
    // Switching from Japanese to French while the French pack loads: the Japanese pack is still held, and must not count.
    const japanese = { locale: 'ja', items: { post: { title: '日本語のタイトル' } } } as unknown as CommunityLocalePack;
    expect(communityPackFor('ja', japanese)).toBe(japanese);
    expect(communityPackFor('fr', japanese)).toBeNull();
    const french = communityText('fr', communityPackFor('fr', japanese));
    expect(french.title(item)).toBe('English title');
    expect(french.lang(item)).toBe('en');
  });

  it('localizes bundled and hosted remote feed source names cleanly with zero Chinese leakage in English mode', () => {
    const cases: readonly [Partial<CommunityFeedItem> & { sourceName: string }, string][] = [
      [{ lang: 'en', sourceSite: 'steam', sourceName: 'Steam · Probably Stolen 开发团队公告' }, 'Steam · Probably Stolen Dev Team'],
      [{ lang: 'en', sourceSite: 'official', sourceName: 'Roblox DevForum · 官方公告' }, 'Roblox DevForum'],
      [{ lang: 'en', sourceSite: 'official', sourceName: 'Roblox 开发者论坛官方公告' }, 'Roblox DevForum'],
      [{ lang: 'en', sourceSite: 'official', sourceName: 'Steamworks 官方公告与平台规则' }, 'Steamworks'],
      [{ lang: 'en', sourceSite: 'steam', sourceName: 'Steamworks Development 官方公告' }, 'Steamworks Development'],
      [{ lang: 'en', sourceSite: 'official', sourceName: 'Astrocade 官方博客' }, 'Astrocade Blog'],
      [{ lang: 'en', sourceSite: 'official', sourceName: 'Godot 引擎官方博客' }, 'Godot Engine Blog'],
      [{ lang: 'en', sourceSite: 'media', sourceName: 'GamesIndustry.biz 行业数据与平台政策报道' }, 'GamesIndustry.biz'],
      [{ lang: 'en', sourceSite: 'media', sourceName: 'MobileGamer.biz 行业数据与收入报道' }, 'MobileGamer.biz'],
      [{ lang: 'en', sourceSite: 'hn', sourceName: 'Hacker News 游戏与小游戏高热帖' }, 'Hacker News'],
      [{ lang: 'en', sourceSite: 'substack', sourceName: 'GameDiscoverCo 公开数据分析专栏' }, 'GameDiscoverCo'],
      [{ lang: 'en', sourceSite: 'blog', sourceName: 'How To Market A Game 专栏' }, 'How To Market A Game'],
      [{ lang: 'en', sourceSite: 'official', sourceName: 'Poki 官方博客（仅博客文章，不抓游戏列表）' }, 'Poki Blog'],
      [{ lang: 'en', sourceSite: 'official', sourceName: 'Poki 官方博客 · Will Freeman' }, 'Poki Blog · Will Freeman'],
      [{ lang: 'en', sourceSite: 'official', sourceName: 'Telegram Bot API 更新日志' }, 'Telegram Bot API Changelog'],
      [{ lang: 'en', sourceSite: 'official', sourceName: 'TikTok for Developers 官方文档' }, 'TikTok for Developers Docs'],
      [{ lang: 'en', sourceSite: 'official', sourceName: 'Phaser 官方新闻' }, 'Phaser News'],
      [{ lang: 'en', sourceSite: 'steam', sourceName: 'Steam 公告 · OPNeon Games（Ding）' }, 'Steam · OPNeon Games (Ding)'],
      [{ lang: 'en', sourceSite: 'official', sourceName: 'js13kGames 官方博客（Medium）' }, 'js13kGames Blog (Medium)'],
      [{ lang: 'en', sourceSite: 'steam', sourceName: 'Steam 公告 · Lefto Studio' }, 'Steam · Lefto Studio'],
      [{ lang: 'zh', sourceSite: 'gcores', sourceName: '机核游戏开发/行业观察文章' }, 'GCORES'],
      [{ lang: 'zh', sourceSite: 'gcores', sourceName: '机核 · BlasinRee' }, 'GCORES · BlasinRee'],
      [{ lang: 'zh', sourceSite: 'bilibili', sourceName: '哔哩哔哩 · 原作追踪' }, 'Bilibili · Original Trace'],
      [{ lang: 'zh', sourceSite: 'bilibili', sourceName: '哔哩哔哩 · Jeffrey_art' }, 'Bilibili · Jeffrey_art'],
      [{ lang: 'zh', sourceSite: 'bilibili', sourceName: '哔哩哔哩 · 小狗弗里茨' }, 'Bilibili'],
      [{ lang: 'zh', sourceSite: 'official', sourceName: '微信小游戏官方文档' }, 'WeChat Mini Games Docs'],
      [{ lang: 'zh', sourceSite: 'official', sourceName: '微信小游戏官方文档更新监测' }, 'WeChat Mini Games Docs'],
      [{ lang: 'zh', sourceSite: 'official', sourceName: '抖音开放平台 · 小游戏官方文档' }, 'Douyin Open Platform Docs'],
      [{ lang: 'zh', sourceSite: 'official', sourceName: '抖音开放平台小游戏文档' }, 'Douyin Open Platform Docs'],
      [{ lang: 'zh', sourceSite: 'official', sourceName: '抖音开放平台 · 小游戏T+1提现能力开通' }, 'Douyin Open Platform'],
      [{ lang: 'zh', sourceSite: 'official', sourceName: '国家新闻出版署国产网络游戏版号审批' }, 'NPPA'],
      [{ lang: 'zh', sourceSite: 'taptap', sourceName: 'TapTap 制造 / 聚光灯官方帖' }, 'TapTap Maker / Spotlight'],
      [{ lang: 'zh', sourceSite: 'forum', sourceName: 'TapTap 制造论坛 · 超级陈丽' }, 'TapTap Maker Forum'],
      [{ lang: 'zh', sourceSite: 'official', sourceName: 'TapTap 开发者服务 · 官方公告' }, 'TapTap Developer Services'],
      [{ lang: 'zh', sourceSite: 'forum', sourceName: 'Cocos 中文社区 · llsansun（COCOS官方团队）' }, 'Cocos Community · llsansun (Cocos Official Team)'],
      [{ lang: 'zh', sourceSite: 'media', sourceName: '游戏陀螺' }, 'Youxituoluo'],
      [{ lang: 'zh', sourceSite: 'news', sourceName: '读佳（36氪转载）' }, '36Kr'],
      [{ lang: 'zh', sourceSite: 'juejin', sourceName: '本山德彪（掘金）' }, 'Juejin'],
      [{ lang: 'zh', sourceSite: 'x', sourceName: '本山德彪 @benshandebiao' }, '@benshandebiao on X'],
      [{ lang: 'ko', sourceSite: 'official', sourceName: '韩国 Toss Apps-in-Toss 官方博客' }, 'Toss Apps-in-Toss Blog'],
      [{ lang: 'ko', sourceSite: 'official', sourceName: '앱인토스 공식 블로그（Toss）' }, 'Apps in Toss Blog'],
      [{ lang: 'ko', sourceSite: 'official', sourceName: '토스피드（Toss 공식）' }, 'Toss Feed'],
      [{ lang: 'ja', sourceSite: 'qiita', sourceName: 'Qiita · kitao（北尾 崇）' }, 'Qiita · kitao'],
      [{ lang: 'ja', sourceSite: 'zenn', sourceName: 'Zenn · 91works Tech Blog（Kan）' }, 'Zenn · 91works Tech Blog (Kan)'],
      [{ lang: 'zh', sourceSite: 'media', sourceUrl: 'https://www.newmedia.example.cn/post/1', sourceName: '某全新中文媒体 · 游戏数据观察' }, 'newmedia.example.cn'],
    ];

    for (const [patch, expected] of cases) {
      const sample = { ...item, ...patch } as CommunityFeedItem;
      const en = communityText('en', null).sourceName(sample);
      expect(en, patch.sourceName).toBe(expected);
      expect(en, patch.sourceName).not.toMatch(NON_LATIN_OR_FULLWIDTH);
      expect(communityText('zh-CN', null).sourceName(sample), patch.sourceName).toBe(patch.sourceName);
    }

    // Native Japanese and Korean sources stay native in their own locales unless they embed Chinese editorial text.
    expect(formatCommunitySourceName({ sourceName: 'Qiita · kitao（北尾 崇）', lang: 'ja' }, 'ja')).toBe('Qiita · kitao（北尾 崇）');
    expect(formatCommunitySourceName({ sourceName: '앱인토스 공식 블로그（Toss）', lang: 'ko' }, 'ko')).toBe('앱인토스 공식 블로그（Toss）');
    expect(formatCommunitySourceName({ sourceName: '韩国 Toss Apps-in-Toss 官方博客', lang: 'ko' }, 'ko')).toBe('Toss Apps-in-Toss Blog');
  });

  it('never leaks Chinese, Hangul, or fullwidth characters for any shipped feed item in English mode', () => {
    const enText = communityText('en', null);
    for (const entry of feedData as CommunityFeedItem[]) {
      const label = enText.sourceName(entry);
      expect(label.trim().length, entry.id).toBeGreaterThan(0);
      expect(label, `${entry.id} (${entry.sourceName})`).not.toMatch(NON_LATIN_OR_FULLWIDTH);
    }
  });
});
