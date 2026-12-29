// Post and topic text in the reader's language. English and Simplified Chinese live with each item; the other
// Studio languages are separate files under `community-feed-locales/`, loaded only for the language in use, so a
// reader never downloads the others. Anything a language file lacks falls back to English.
import { useEffect, useMemo, useState } from 'react';
import { communityGamePlatformLabels, communityTopics, type CommunityFeedItem } from './gameCommunityFeedData';

import { loaderFor, pagedCommunity } from './gameCommunitySource';
import { useCommunityServer } from './gameCommunityServer';
import type { CommunityLocalePack } from '../../../../shared/game-community-page';
export type { CommunityLocalePack } from '../../../../shared/game-community-page';

const cache = new Map<string, CommunityLocalePack>();

/** Whether posts can be shown in this language (English and Simplified Chinese always can). */
export function communityLanguageAvailable(locale: string): boolean {
  return locale === 'en' || locale === 'zh-CN' || Boolean(loaderFor(locale));
}

export type CommunitySourceMeta = {
  sourceName: string;
  lang?: string;
  sourceSite?: string;
  sourceUrl?: string;
  gamePlatform?: CommunityFeedItem['gamePlatform'];
};

export type CommunityText = {
  /** The language the post text is in, for `lang` attributes; may differ from the reader's locale on fallback. */
  lang: (item: CommunityFeedItem) => string;
  title: (item: CommunityFeedItem) => string;
  summary: (item: CommunityFeedItem) => string;
  keyPoints: (item: CommunityFeedItem) => string[];
  topic: (topicId: string) => string;
  sourceName: (item: CommunityFeedItem) => string;
};

const NON_LATIN_OR_FULLWIDTH = /[\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\uff00-\uffef]/;
const HAN_CHAR = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const CHINESE_EDITORIAL_SUFFIX = /(?:官方博客|引擎官方博客|官方公告|官方文档|官方新闻|更新日志|开发团队公告|开发者论坛|行业数据与|公开数据分析专栏|高热帖|高热讨论帖)/;

const SITE_FALLBACK_LABELS: Record<string, string> = {
  bilibili: 'Bilibili',
  bluesky: 'Bluesky',
  cocos: 'Cocos Community',
  douyin: 'Douyin',
  gcores: 'GCORES',
  hn: 'Hacker News',
  juejin: 'Juejin',
  qiita: 'Qiita',
  reddit: 'Reddit',
  steam: 'Steam',
  taptap: 'TapTap',
  v2ex: 'V2EX',
  wechat: 'WeChat',
  weibo: 'Weibo',
  x: 'X',
  xiaohongshu: 'Xiaohongshu',
  zenn: 'Zenn',
  zhihu: 'Zhihu',
};

const HOST_FALLBACK_LABELS: Record<string, string> = {
  '36kr.com': '36Kr',
  'bilibili.com': 'Bilibili',
  'developer.open-douyin.com': 'Douyin Open Platform',
  'developers.weixin.qq.com': 'WeChat Mini Games',
  'forum.cocos.org': 'Cocos Community',
  'gcores.com': 'GCORES',
  'juejin.cn': 'Juejin',
  'nppa.gov.cn': 'NPPA',
  'taptap.cn': 'TapTap',
  'toss.im': 'Toss',
  'youxituoluo.com': 'Youxituoluo',
};

const SOURCE_REWRITES: readonly (readonly [RegExp, string])[] = [
  // Full-string / prefix publication names from bundled and remote hosted feed catalogs.
  [/^韩国\s+/, ''],
  [/^앱인토스\s*공식\s*블로그\s*\(\s*Toss\s*\)/, 'Apps in Toss Blog'],
  [/^토스피드\s*\(\s*Toss\s*공식\s*\)$/, 'Toss Feed'],
  [/^Roblox\s*开发者论坛(?:\s*·?\s*官方公告)?$/, 'Roblox DevForum'],
  [/^Godot\s*引擎官方博客$/, 'Godot Engine Blog'],
  [/^Steamworks\s*官方公告与平台规则$/, 'Steamworks'],
  [/^GamesIndustry\.biz\s*行业数据与平台政策报道$/, 'GamesIndustry.biz'],
  [/^MobileGamer\.biz\s*行业数据与收入报道$/, 'MobileGamer.biz'],
  [/^Hacker News\s*游戏与小游戏高热帖$/, 'Hacker News'],
  [/^GameDiscoverCo\s*公开数据分析专栏$/, 'GameDiscoverCo'],
  [/^How To Market A Game\s*专栏$/, 'How To Market A Game'],
  [/^Cocos\s*中文社区官方与高热讨论帖$/, 'Cocos Community'],
  [/^Cocos\s*中文社区(?=\s*·|$)/, 'Cocos Community'],
  [/^机核游戏开发\/行业观察文章$/, 'GCORES'],
  [/^机核(?=\s*·|$)/, 'GCORES'],
  [/^哔哩哔哩(?=\s*·|$)/, 'Bilibili'],
  [/^国家新闻出版署(?:国产网络游戏版号审批)?$/, 'NPPA'],
  [/^微信小游戏官方文档(?:更新监测)?$/, 'WeChat Mini Games Docs'],
  [/^抖音开放平台\s*·?\s*小游戏(?:官方)?文档$/, 'Douyin Open Platform Docs'],
  [/^抖音开放平台(?=\s*·|$)/, 'Douyin Open Platform'],
  [/^游戏陀螺$/, 'Youxituoluo'],
  [/^读佳\s*\(\s*36氪转载\s*\)$/, '36Kr'],
  [/^.*\(\s*掘金\s*\)$/, 'Juejin'],
  [/^TapTap\s*制造\s*\/\s*聚光灯官方帖$/, 'TapTap Maker / Spotlight'],
  [/^TapTap\s*制造论坛(?=\s*·|$)/, 'TapTap Maker Forum'],
  [/^TapTap\s*·\s*TapTap\s*制造官方论坛$/, 'TapTap · TapTap Maker Forum'],
  [/^TapTap\s*·\s*聚光灯游戏创作挑战(?:官方)?$/, 'TapTap · Spotlight Game Jam'],
  [/^TapTap\s*开发者服务\s*\(\s*TapTap\s*制造论坛\s*\)$/, 'TapTap Developer Services (TapTap Maker Forum)'],
  [/^TapTap\s*开发者服务(?=\s*·|$)/, 'TapTap Developer Services'],
  // Editorial prefixes, known segment labels, and generic Chinese suffixes on any source.
  [/^Steam\s*公告(?=\s*·)/, 'Steam'],
  [/\s*\(\s*COCOS官方团队\s*\)/g, ' (Cocos Official Team)'],
  [/COCOS官方团队/g, 'Cocos Official Team'],
  [/TapTap制造/g, 'TapTap Maker'],
  [/原作追踪/g, 'Original Trace'],
  [/平台规则解读/g, 'Platform Rules'],
  [/开发者实践分享/g, 'Developer Stories'],
  [/\s*·?\s*开发团队公告/g, ' Dev Team'],
  [/\s*·?\s*官方公告(?:与平台规则)?/g, ''],
  [/\s*引擎官方博客/g, ' Engine Blog'],
  [/\s*官方博客/g, ' Blog'],
  [/\s*官方文档(?:更新监测)?/g, ' Docs'],
  [/\s*官方新闻/g, ' News'],
  [/\s*更新日志/g, ' Changelog'],
  [/\s*开发者论坛/g, ' DevForum'],
  [/\s*行业数据与(?:平台政策|收入)报道/g, ''],
  [/\s*(?:公开数据分析)?专栏/g, ''],
  [/\s*游戏与小游戏高热帖/g, ''],
];

function cleanSourceSegments(text: string): string {
  return text
    .split('·')
    .map(part => part.replace(/\s{2,}/g, ' ').replace(/\s+\)/g, ')').replace(/\(\s+/g, '(').trim())
    .filter(Boolean)
    .join(' · ');
}

function fallbackEnglishSourceName(meta: CommunitySourceMeta): string {
  const site = meta.sourceSite?.toLowerCase();
  if (site && SITE_FALLBACK_LABELS[site]) return SITE_FALLBACK_LABELS[site];
  if (meta.sourceUrl) {
    try {
      const host = new URL(meta.sourceUrl).hostname.replace(/^www\./i, '').toLowerCase();
      if (HOST_FALLBACK_LABELS[host]) return HOST_FALLBACK_LABELS[host];
      if (host) return host;
    } catch { /* Ignore invalid URLs and continue to platform fallback. */ }
  }
  if (meta.gamePlatform && communityGamePlatformLabels[meta.gamePlatform]) {
    return communityGamePlatformLabels[meta.gamePlatform];
  }
  return 'Community source';
}

/**
 * Localize community feed source labels for non-Chinese locales so neither bundled nor
 * hosted remote feed items leak Chinese editorial suffixes, crawler catalog descriptions,
 * or mixed-language publisher names in English UI surfaces.
 */
export function formatCommunitySourceName(
  source: string | CommunitySourceMeta,
  locale: string,
  lang?: string,
): string {
  const meta: CommunitySourceMeta = typeof source === 'string'
    ? { sourceName: source, lang }
    : source;
  const raw = meta.sourceName;
  const itemLang = meta.lang ?? lang;

  if (locale === 'zh-CN' || !NON_LATIN_OR_FULLWIDTH.test(raw)) {
    return raw;
  }
  if (locale === 'ja' && itemLang === 'ja' && !CHINESE_EDITORIAL_SUFFIX.test(raw)) {
    return raw;
  }
  if (locale === 'ko' && itemLang === 'ko' && !HAN_CHAR.test(raw)) {
    return raw;
  }

  let normalized = raw
    .replace(/（/g, ' (')
    .replace(/）/g, ')')
    .replace(/【/g, ' [')
    .replace(/】/g, ']')
    .replace(/[，、]/g, ', ')
    .replace(/：/g, ': ')
    .replace(/；/g, '; ')
    .replace(/\s*·\s*/g, ' · ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  for (const [pattern, replacement] of SOURCE_REWRITES) {
    normalized = normalized.replace(pattern, replacement);
  }

  // Drop parenthetical annotations that still contain non-Latin scripts (e.g. crawler filter notes or native-script glosses).
  normalized = normalized.replace(/\s*\([^)]*[\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\uff00-\uffef][^)]*\)/g, '');
  normalized = cleanSourceSegments(normalized);

  if (!NON_LATIN_OR_FULLWIDTH.test(normalized) && normalized.length > 0) {
    return normalized;
  }

  const handle = normalized.match(/@[A-Za-z0-9_.-]+/);
  if (handle) {
    return meta.sourceSite?.toLowerCase() === 'x' ? `${handle[0]} on X` : handle[0];
  }

  const cleanSegments = normalized
    .split('·')
    .map(part => part.trim())
    .filter(part => part.length > 0 && !NON_LATIN_OR_FULLWIDTH.test(part));
  if (cleanSegments.length > 0) {
    return cleanSegments.join(' · ');
  }

  return fallbackEnglishSourceName(meta);
}

/** Text lookups for one locale and its loaded pack (null while it loads, or for English and Chinese). */
export function communityText(locale: string, pack: CommunityLocalePack | null): CommunityText {
  if (locale === 'zh-CN') {
    return {
      lang: () => 'zh-CN',
      title: item => item.title['zh-CN'],
      summary: item => item.summary['zh-CN'],
      keyPoints: item => item.keyPoints?.['zh-CN'] ?? [],
      topic: id => communityTopics[id]?.['zh-CN'] ?? id,
      sourceName: item => item.sourceName,
    };
  }
  const local = (item: CommunityFeedItem) => pack?.items[item.id];
  return {
    lang: item => (local(item) ? locale : 'en'),
    title: item => local(item)?.title || item.title.en,
    summary: item => local(item)?.summary || item.summary.en,
    keyPoints: item => {
      const translated = local(item)?.keyPoints;
      const english = item.keyPoints?.en ?? [];
      return translated && translated.length === english.length ? translated : english;
    },
    topic: id => pack?.topics[id] || communityTopics[id]?.en || id,
    sourceName: item => formatCommunitySourceName(item, locale),
  };
}

/** Post text in the reader's language; renders English first and switches once the language file has loaded. */
/** Only the pack for the current language counts: after a switch, the old one never stands in for the new. */
export function communityPackFor(locale: string, pack: CommunityLocalePack | null): CommunityLocalePack | null {
  return pack?.locale === locale ? pack : null;
}

export function useCommunityText(locale: string, pagePack?: CommunityLocalePack): CommunityText {
  const server = useCommunityServer();
  const fallback = !pagedCommunity || (server.status === 'ready' && !server.page);
  const [pack, setPack] = useState<CommunityLocalePack | null>(() => cache.get(locale) ?? null);
  useEffect(() => {
    if (!fallback || locale === 'en' || locale === 'zh-CN') { setPack(null); return; }
    const cached = cache.get(locale);
    if (cached) { setPack(cached); return; }
    const load = loaderFor(locale);
    if (!load) { setPack(null); return; }
    let live = true;
    void load().then(value => {
      cache.set(locale, value);
      if (live) setPack(value);
    }).catch(() => { /* Without the file the English text stays. */ });
    return () => { live = false; };
  }, [locale, fallback]);
  return useMemo(() => communityText(locale, communityPackFor(locale, pagePack ?? (fallback ? pack : null))), [locale, pack, pagePack, fallback]);
}
