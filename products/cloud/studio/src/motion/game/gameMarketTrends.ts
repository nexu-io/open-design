// Desensitized global and regional gameplay trend signals for the Leaderboards tab.
//
// Compliance boundary: this module and its bundled JSON snapshot contain ONLY aggregated
// gameplay-mechanic statistics, brand-free generic keywords, OpenGame template IDs, and
// official portal directory links. Third-party commercial game titles, trademarks, store
// descriptions, and copyrighted artwork are never stored or re-hosted here.
import { gameGenres, type GameGenre, type GameSetting } from '../../../../shared/game-contract';
import { isChineseLocale } from '../../../../shared/studio-locale';
import rawSnapshot from './game-market-trends.json';

const VALID_GAME_GENRES = new Set<string>(gameGenres);

export const MARKET_TREND_REGIONS = ['global', 'cn', 'us', 'jp-kr', 'h5'] as const;
export type MarketTrendRegion = (typeof MARKET_TREND_REGIONS)[number];

export type MechanicId =
  | 'match-merge'
  | 'screw-puzzle'
  | 'parking-sort'
  | 'roguelike-td'
  | 'organizing-unpack'
  | 'simulation'
  | 'puzzle-casual'
  | 'action-arcade'
  | 'rpg-idle'
  | 'word-trivia'
  | 'slg-sim'
  | 'stone-gacha';

export interface DesensitizedMechanicTrend {
  mechanicId: MechanicId;
  gameGenre: GameGenre;
  orientation: 'portrait' | 'landscape';
  heat: number;
  marketHits: number;
  templateCount: number;
  crowdingLevel: 'opportunity' | 'balanced' | 'crowded';
  opportunityScore: number;
  platformCount: number;
  seoKeywords: string[];
  recommendedTemplateIds: string[];
}

export interface MarketTrendsSnapshot {
  schemaVersion: 1;
  generatedAt: string;
  sampleSize: number;
  activeSources: number;
  regionSamples: Record<MarketTrendRegion, number>;
  regions: Record<MarketTrendRegion, DesensitizedMechanicTrend[]>;
  opportunities: DesensitizedMechanicTrend[];
}

export const REGION_LABELS: Record<MarketTrendRegion, string> = {
  global: 'All regions',
  cn: 'China',
  us: 'United States',
  'jp-kr': 'Japan & Korea',
  h5: 'Global H5',
};

export interface MechanicDescriptor {
  title: string;
  coverKind: { kind: 'genre'; key: GameGenre } | { kind: 'setting'; key: GameSetting };
  promptEn: string;
  promptZh: string;
}

/**
 * Display labels, OpenGame-owned cover artwork references, and IP-free original game briefs
 * for each gameplay mechanic on the trend and blue-ocean opportunity boards.
 */
export const MECHANIC_DESCRIPTORS: Record<MechanicId, MechanicDescriptor> = {
  'stone-gacha': {
    title: 'Gem Appraisal & Blind Box',
    coverKind: { kind: 'setting', key: 'fantasy' },
    promptEn: 'Create a 100% original portrait casual workshop game about cutting raw mineral geodes, appraising crystal clarity, and auctioning rare pieces. Use original studio-crafted art, tactile slicing feedback, progressive appraisal orders, and short IAA-friendly levels with zero third-party IP.',
    promptZh: '制作一款 100% 原创的竖屏开石鉴宝与盲盒估价休闲小游戏：玩家挑选原石、切石抛光、鉴定成色并在工坊拍卖升级工具。要求原创美术与角色、爽快触感反馈、短局关卡与激励广告复活/提示节奏，不借鉴任何第三方 IP。',
  },
  'organizing-unpack': {
    title: 'Cozy Unpacking & Tidy',
    coverKind: { kind: 'setting', key: 'modern' },
    promptEn: 'Create an original portrait ASMR organizing and cozy unpacking puzzle game where players sort handcrafted stationery, camping gear, and bento items into neat compartments with crisp snap feedback and escalating spatial layouts. Keep all visuals and themes completely original.',
    promptZh: '制作一款原创竖屏治愈收纳与强迫症整理小游戏：将露营装备、文具盒或便当盒里的物品按空间与颜色精准摆齐，配有清脆吸附音效、渐进式关卡与短局提示道具，整体美术与主题 100% 原创。',
  },
  'parking-sort': {
    title: 'Traffic & Arrow Sort',
    coverKind: { kind: 'genre', key: 'racing' },
    promptEn: 'Create an original portrait directional traffic-escape and color-queue puzzle game where players clear tangled shuttle lanes and match waiting passengers by color. Include clean 1-tap controls, tight spatial puzzles, undo/extra-slot powerups, and fully original visual design.',
    promptZh: '制作一款原创竖屏挪车与箭头消除解谜小游戏：玩家点击疏通交错的穿梭车流并按颜色匹配登车队列，要求单手点击流畅、关卡由浅入深、内置临时车位/洗牌等激励道具，美术与命名完全原创。',
  },
  'screw-puzzle': {
    title: 'Physics Screw Puzzle',
    coverKind: { kind: 'setting', key: 'retro' },
    promptEn: 'Create an original portrait 2D physics screw-unbolting puzzle game with layered wooden and acrylic plates that swing and drop under gravity as colored bolts are sorted into matching trays. Include tactile rotation feedback, 5 handcrafted escalating levels, and original UI art.',
    promptZh: '制作一款原创竖屏物理拆螺丝解谜小游戏：多层木板与亚克力板在重力下摆动掉落，玩家按颜色拧下螺丝装入对应收纳盒。要求物理手感顺滑、5 个递增难度关卡、支持加孔位/锤子道具，美术风格 100% 原创。',
  },
  'match-merge': {
    title: 'Match & Merge Puzzle',
    coverKind: { kind: 'genre', key: 'casual' },
    promptEn: 'Create an original portrait match-and-merge puzzle game set in a sunlit botanical workshop where combining matching curios unlocks higher-tier creations and combo cascades. Include clear onboarding, juicy chain reactions, and original artwork.',
    promptZh: '制作一款原创竖屏消除合成休闲小游戏：在阳光植物工坊中三消或拖拽合成高阶藏品，触发爽快连锁消除与订单解锁。要求上手即玩、单手操作流畅、美术与命名 100% 原创。',
  },
  'roguelike-td': {
    title: 'Roguelike Tower Defense',
    coverKind: { kind: 'genre', key: 'shooter' },
    promptEn: 'Create an original portrait roguelike wave-defense game where an auto-firing bastion chooses 1-of-3 elemental skill upgrades between waves to hold back escalating clockwork swarms. Include punchy hitstop, crisp synergies, and completely original characters and art.',
    promptZh: '制作一款原创竖屏肉鸽塔防割草小游戏：自动射击据点迎战波次机械虫潮，每波三选一元素技能构筑流派（分裂、连锁、冰冻等），要求打击感强烈、数值成长爽快、美术与角色 100% 原创。',
  },
  simulation: {
    title: 'Shop & Kitchen Tycoon',
    coverKind: { kind: 'setting', key: 'modern' },
    promptEn: 'Create an original portrait cozy shop-and-kitchen management game where players serve quirky neighborhood customers, upgrade counters, automate helpers, and expand themed stalls in bite-sized 2-minute sessions with original art.',
    promptZh: '制作一款原创竖屏模拟经营与轻度开店小游戏：经营一家深夜小食铺，接单制作、升级厨具、招募帮手并解锁新摊位。要求 2 分钟内有清晰正反馈循环、适配竖屏单手游玩，美术完全原创。',
  },
  'puzzle-casual': {
    title: 'Block & Logic Puzzle',
    coverKind: { kind: 'genre', key: 'casual' },
    promptEn: 'Create an original portrait block-placement and line-clearing brainteaser with tactile piece previews, combo multipliers, and a daily challenge board. Keep the visual palette clean, modern, and 100% original.',
    promptZh: '制作一款原创竖屏方块放置与逻辑消除益智小游戏：拖拽多边形积木填满行列触发连击倍分，配清晰的落点预览与每日挑战模式，视觉清爽现代、100% 原创。',
  },
  'action-arcade': {
    title: 'Arcade Drift & Dash',
    coverKind: { kind: 'setting', key: 'cyberpunk' },
    promptEn: 'Create an original high-tempo arcade drift and arena-dash game with tight one-button boost turns, combo gates, instant retries, and an original stylized neon-track aesthetic.',
    promptZh: '制作一款原创快节奏街机漂移与竞技冲刺小游戏：极简操控完成弯道漂移加速、穿越连击门并支持零等待重开，赛道与载具设计 100% 原创。',
  },
  'rpg-idle': {
    title: 'Idle Adventure RPG',
    coverKind: { kind: 'genre', key: 'platformer' },
    promptEn: 'Create an original portrait idle adventure RPG where a tiny expedition squad auto-battles through stylized biomes, collects forged relics, and unlocks satisfying prestige upgrades with original character designs.',
    promptZh: '制作一款原创竖屏放置挂机冒险小游戏：迷你探险小队自动闯关打怪、收集锻造遗物并解锁爽快的数值成长与转生升级，角色与世界观 100% 原创。',
  },
  'word-trivia': {
    title: 'Word & Trivia Pairing',
    coverKind: { kind: 'genre', key: 'story' },
    promptEn: 'Create an original portrait word-association and category-card sorting puzzle where players group related clues into clean stacks before running out of moves. Support instant hints and crisp card animations.',
    promptZh: '制作一款原创竖屏文字联想与词图分类益智小游戏：在限定步数内将线索卡片归类成组，触发连消奖励并支持提示道具，题库与界面完全原创。',
  },
  'slg-sim': {
    title: 'Squad Tactics SLG',
    coverKind: { kind: 'setting', key: 'medieval' },
    promptEn: 'Create an original portrait light-strategy squad tactics game where players deploy counter-matching units, capture resource outposts, and merge battalions across short 90-second skirmishes with original heraldry and art.',
    promptZh: '制作一款原创竖屏轻策略兵团布阵小游戏：90 秒短局内调配克制兵种、占领资源据点并合成高阶队列，旗帜、角色与战场美术 100% 原创。',
  },
};

export const bundledMarketTrendsSnapshot: MarketTrendsSnapshot = rawSnapshot as MarketTrendsSnapshot;

const CHINA_TIME_ZONES = new Set([
  'Asia/Shanghai',
  'Asia/Chongqing',
  'Asia/Chungking',
  'Asia/Harbin',
  'Asia/Urumqi',
  'Asia/Kashgar',
  'Asia/Hong_Kong',
  'Asia/Macau',
  'Asia/Macao',
  'PRC',
  'Hongkong',
]);

const JP_KR_TIME_ZONES = new Set([
  'Asia/Tokyo',
  'Asia/Seoul',
  'Japan',
  'ROK',
]);

const US_TIME_ZONES = new Set([
  'America/New_York',
  'America/Detroit',
  'America/Kentucky/Louisville',
  'America/Kentucky/Monticello',
  'America/Indiana/Indianapolis',
  'America/Indiana/Vincennes',
  'America/Indiana/Winamac',
  'America/Indiana/Marengo',
  'America/Indiana/Petersburg',
  'America/Indiana/Vevay',
  'America/Indiana/Tell_City',
  'America/Indiana/Knox',
  'America/Chicago',
  'America/Menominee',
  'America/North_Dakota/Center',
  'America/North_Dakota/New_Salem',
  'America/North_Dakota/Beulah',
  'America/Denver',
  'America/Boise',
  'America/Phoenix',
  'America/Los_Angeles',
  'America/Anchorage',
  'America/Juneau',
  'America/Sitka',
  'America/Metlakatla',
  'America/Yakutat',
  'America/Nome',
  'America/Adak',
  'Pacific/Honolulu',
  'EST5EDT',
  'CST6CDT',
  'MST7MDT',
  'PST8PDT',
]);

const GENERIC_UTC_ZONES = new Set(['UTC', 'Etc/UTC', 'Etc/GMT', 'GMT', 'Etc/Universal', 'Etc/Zulu', 'Universal', 'Zulu']);

function trendRegionFromTimeZone(timeZone: string | null | undefined): MarketTrendRegion | null {
  const tz = timeZone?.trim();
  if (!tz || GENERIC_UTC_ZONES.has(tz)) return null;
  if (CHINA_TIME_ZONES.has(tz)) return 'cn';
  if (JP_KR_TIME_ZONES.has(tz)) return 'jp-kr';
  if (US_TIME_ZONES.has(tz) || tz.startsWith('US/')) return 'us';
  // Any other explicit geographic IANA zone (e.g. Europe/Berlin, Asia/Singapore) maps to global trends.
  return tz.includes('/') ? 'global' : null;
}

function trendRegionFromCountryCode(country: string): MarketTrendRegion {
  const code = country.toUpperCase();
  if (code === 'CN' || code === 'HK' || code === 'MO') return 'cn';
  if (code === 'US') return 'us';
  if (code === 'JP' || code === 'KR') return 'jp-kr';
  return 'global';
}

function extractBcp47Region(tag: string): string | null {
  const parts = tag.trim().split(/[-_]/);
  for (let i = 1; i < parts.length; i += 1) {
    if (/^[a-z]{2}$/i.test(parts[i])) return parts[i].toUpperCase();
  }
  return null;
}

export function defaultTrendRegionForLocale(locale: string): MarketTrendRegion {
  if (locale === 'zh-CN') return 'cn';
  if (locale === 'ja' || locale === 'ko') return 'jp-kr';
  return 'global';
}

/**
 * Infer the user's default trend region locally with zero network requests:
 * 1. System IANA timezone (physical region independent of UI language).
 * 2. Browser BCP-47 region subtag (`navigator.languages`, e.g. `en-US`, `zh-CN`, `ja-JP`).
 * 3. UI locale fallback (`defaultTrendRegionForLocale`).
 */
export function detectDefaultTrendRegion(
  locale: string,
  env?: { timeZone?: string | null; languages?: readonly string[] | null },
): MarketTrendRegion {
  let timeZone = env?.timeZone;
  if (timeZone === undefined) {
    try {
      timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      timeZone = null;
    }
  }
  const byZone = trendRegionFromTimeZone(timeZone);
  if (byZone) return byZone;

  const languages = env?.languages !== undefined
    ? env.languages
    : (typeof navigator !== 'undefined'
        ? (navigator.languages?.length ? navigator.languages : (navigator.language ? [navigator.language] : []))
        : []);
  if (languages) {
    for (const tag of languages) {
      const country = extractBcp47Region(tag);
      if (country) return trendRegionFromCountryCode(country);
    }
  }

  return defaultTrendRegionForLocale(locale);
}

const MAX_SEO_KEYWORDS = 6;
const MAX_SEO_KEYWORD_LENGTH = 32;
const MAX_RECOMMENDED_TEMPLATES = 12;
const SAFE_TEMPLATE_ID_RE = /^[a-z0-9][a-z0-9-]{0,127}$/;
// Allow only plain words, spaces, hyphens, and middle dots so remote keywords cannot smuggle
// URLs, role prefixes, punctuation, or Unicode line/bidi control characters.
const SAFE_SEO_KEYWORD_RE = /^[\p{L}\p{N}][\p{L}\p{N} \-·]{0,31}$/u;

function sanitizeSeoKeyword(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length > MAX_SEO_KEYWORD_LENGTH) return null;
  if (!SAFE_SEO_KEYWORD_RE.test(cleaned)) return null;
  return cleaned;
}

function sanitizeSeoKeywords(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const cleaned = sanitizeSeoKeyword(item);
    if (!cleaned) continue;
    const dedupeKey = cleaned.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push(cleaned);
    if (out.length >= MAX_SEO_KEYWORDS) break;
  }
  return out;
}

function sanitizeRecommendedTemplateIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const normalized = item.trim().toLowerCase();
    if (!SAFE_TEMPLATE_ID_RE.test(normalized) || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
    if (out.length >= MAX_RECOMMENDED_TEMPLATES) break;
  }
  return out;
}

const BUNDLED_SEO_KEYWORDS_BY_MECHANIC = new Map<MechanicId, readonly string[]>(
  [...bundledMarketTrendsSnapshot.regions.global, ...bundledMarketTrendsSnapshot.opportunities]
    .map(entry => [entry.mechanicId, sanitizeSeoKeywords(entry.seoKeywords)] as const),
);

export function opportunityPromptForLocale(mechanicId: MechanicId, locale: string, _seoKeywords?: string[]): string {
  const spec = MECHANIC_DESCRIPTORS[mechanicId];
  const isZh = isChineseLocale(locale);
  const base = isZh ? spec.promptZh : spec.promptEn;
  // Auto-sent prompts always draw keywords exclusively from OpenGame's local curated snapshot,
  // never forwarding untrusted remote keyword strings into Agent instructions.
  const safeKeywords = BUNDLED_SEO_KEYWORDS_BY_MECHANIC.get(mechanicId) ?? [];
  const kwLine = safeKeywords.length
    ? isZh
      ? `\n推荐自然玩法关键词：${safeKeywords.join('、')}`
      : `\nSuggested generic gameplay keywords: ${safeKeywords.join(', ')}`
    : '';
  return `${base}${kwLine}`;
}

function isKnownMechanic(id: unknown): id is MechanicId {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(MECHANIC_DESCRIPTORS, id);
}

function normalizeTrendEntry(raw: unknown): DesensitizedMechanicTrend | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<DesensitizedMechanicTrend>;
  if (!isKnownMechanic(item.mechanicId)) return null;
  const descriptor = MECHANIC_DESCRIPTORS[item.mechanicId];
  const fallbackGenre: GameGenre = descriptor.coverKind.kind === 'genre' ? descriptor.coverKind.key : 'casual';
  const gameGenre: GameGenre = typeof item.gameGenre === 'string' && VALID_GAME_GENRES.has(item.gameGenre)
    ? (item.gameGenre as GameGenre)
    : fallbackGenre;
  const orientation = item.orientation === 'landscape' ? 'landscape' : 'portrait';
  const crowdingLevel = item.crowdingLevel === 'opportunity' || item.crowdingLevel === 'crowded' ? item.crowdingLevel : 'balanced';
  return {
    mechanicId: item.mechanicId,
    gameGenre,
    orientation,
    heat: Number.isFinite(item.heat) ? Number(item.heat) : 50,
    marketHits: Number.isFinite(item.marketHits) ? Number(item.marketHits) : 0,
    templateCount: Number.isFinite(item.templateCount) ? Number(item.templateCount) : 0,
    crowdingLevel,
    opportunityScore: Number.isFinite(item.opportunityScore) ? Number(item.opportunityScore) : 50,
    platformCount: Number.isFinite(item.platformCount) ? Number(item.platformCount) : 1,
    seoKeywords: sanitizeSeoKeywords(item.seoKeywords),
    recommendedTemplateIds: sanitizeRecommendedTemplateIds(item.recommendedTemplateIds),
  };
}

/**
 * Validate and normalize a remote Prism or backend trends JSON payload, falling back cleanly
 * to the bundled desensitized snapshot if the remote payload is missing or malformed.
 */
export function parseMarketTrendsSnapshot(payload: unknown): MarketTrendsSnapshot | null {
  if (!payload || typeof payload !== 'object') return null;
  const candidate = payload as Partial<MarketTrendsSnapshot>;
  if (candidate.schemaVersion !== 1) return null;
  if (!candidate.regions || typeof candidate.regions !== 'object') return null;
  if (!candidate.regionSamples || typeof candidate.regionSamples !== 'object') return null;
  if (!Array.isArray(candidate.opportunities)) return null;

  const regions = {} as Record<MarketTrendRegion, DesensitizedMechanicTrend[]>;
  const regionSamples = {} as Record<MarketTrendRegion, number>;
  for (const region of MARKET_TREND_REGIONS) {
    const rawList = (candidate.regions as Record<string, unknown>)[region];
    regions[region] = Array.isArray(rawList)
      ? rawList.map(normalizeTrendEntry).filter((entry): entry is DesensitizedMechanicTrend => Boolean(entry))
      : [];
    const sample = (candidate.regionSamples as Record<string, unknown>)[region];
    regionSamples[region] = typeof sample === 'number' && Number.isFinite(sample) ? sample : 0;
  }
  if (regions.global.length === 0) return null;

  const opportunities = candidate.opportunities
    .map(normalizeTrendEntry)
    .filter((entry): entry is DesensitizedMechanicTrend => Boolean(entry));

  return {
    schemaVersion: 1,
    generatedAt: typeof candidate.generatedAt === 'string' ? candidate.generatedAt : bundledMarketTrendsSnapshot.generatedAt,
    sampleSize: typeof candidate.sampleSize === 'number' && Number.isFinite(candidate.sampleSize) ? candidate.sampleSize : regionSamples.global,
    activeSources: typeof candidate.activeSources === 'number' && Number.isFinite(candidate.activeSources) ? candidate.activeSources : 0,
    regionSamples,
    regions,
    opportunities,
  };
}

export async function loadMarketTrendsSnapshot(
  endpointUrl?: string,
  fetcher: typeof fetch = fetch,
): Promise<MarketTrendsSnapshot> {
  if (!endpointUrl) return bundledMarketTrendsSnapshot;
  try {
    const response = await fetcher(endpointUrl, { headers: { Accept: 'application/json' } });
    if (!response.ok) return bundledMarketTrendsSnapshot;
    const parsed = parseMarketTrendsSnapshot(await response.json());
    return parsed ?? bundledMarketTrendsSnapshot;
  } catch {
    return bundledMarketTrendsSnapshot;
  }
}
