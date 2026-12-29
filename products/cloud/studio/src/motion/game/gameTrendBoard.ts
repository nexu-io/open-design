// Dynamic client store, multi-axis filtering/sorting/pagination, cross-linking, and IP-safe
// multi-axis creation brief builder for OpenGame's live market trend board (`game-trend-board.json`)
// and live market trends snapshot (`game-market-trends.json`).
import { useEffect, useSyncExternalStore } from 'react';
import { getGameFetch } from '../../gameHostBoundary/api';
import { isChineseLocale } from '../../../../shared/studio-locale';
import type { GameCard, GameGenre } from '../../../../shared/game-contract';
import { EXTERNAL_PLAYABLE_PROVIDER_HOSTS } from '../../../../shared/external-playable-feed';
import {
  emptyProductTrendBoardCatalog,
  parseProductTrendBoardCatalog,
  TREND_BOARD_TIERS,
  type ProductTrendBoardCatalog,
  type ProductTrendBoardItem,
  type ProductTrendBoardTier,
} from '../../../../shared/trend-board-feed';
import { getExternalPlayableMetaById } from './externalPlayableGames';
import { isMarketGame } from './gameCatalogRuntime';
import { LEADERBOARD_IP_EXCLUDED } from './gameLeaderboardData';
import {
  bundledMarketTrendsSnapshot,
  MECHANIC_DESCRIPTORS,
  parseMarketTrendsSnapshot,
  type MarketTrendRegion,
  type MarketTrendsSnapshot,
  type MechanicId,
} from './gameMarketTrends';

export {
  emptyProductTrendBoardCatalog,
  parseProductTrendBoardCatalog,
  TREND_BOARD_TIERS,
  type ProductTrendBoardCatalog,
  type ProductTrendBoardItem,
  type ProductTrendBoardTier,
};

export const TREND_BOARD_FEED_ENDPOINT = '/motion-api/games/trend-board';
export const MARKET_TRENDS_FEED_ENDPOINT = '/motion-api/games/market-trends';
export const DEFAULT_TREND_BOARD_PAGE_SIZE = 20;

const CLIENT_FEED_TTL_MS = 5 * 60 * 1000;
const CLIENT_FEED_RETRY_TTL_MS = 30 * 1000;

export const TREND_BOARD_REGION_OPTIONS = ['all', 'cn', 'us-eu', 'jp-kr', 'global-h5'] as const;
export type TrendBoardRegionFilter = (typeof TREND_BOARD_REGION_OPTIONS)[number];

export const TREND_BOARD_REGION_LABELS: Record<TrendBoardRegionFilter, string> = {
  all: 'All regions',
  cn: 'China',
  'us-eu': 'US & Europe',
  'jp-kr': 'Japan & Korea',
  'global-h5': 'Global H5',
};

export const TREND_BOARD_SORTS = ['momentum', 'rising', 'today', 'multi_platform', 'new_entry'] as const;
export type TrendBoardSortId = (typeof TREND_BOARD_SORTS)[number];

export const TREND_BOARD_SORT_LABELS: Record<TrendBoardSortId, string> = {
  momentum: 'Top trending',
  rising: 'Fastest rising',
  today: 'Rising today',
  multi_platform: 'Multi-platform',
  new_entry: 'New entries',
};

export const TREND_BOARD_MONETIZATION_OPTIONS = ['all', 'iaa', 'iap', 'hybrid'] as const;
export type TrendBoardMonetizationFilter = (typeof TREND_BOARD_MONETIZATION_OPTIONS)[number];
export type TrendBoardMonetization = 'iaa' | 'iap' | 'hybrid';

export const TREND_BOARD_MONETIZATION_LABELS: Record<TrendBoardMonetizationFilter, string> = {
  all: 'All models',
  iaa: 'Ad-supported',
  iap: 'In-app purchases',
  hybrid: 'Hybrid',
};

export const TREND_BOARD_COMPLEXITY_OPTIONS = ['buildable', 'all', 'light', 'medium', 'heavy'] as const;
export type TrendBoardComplexityFilter = (typeof TREND_BOARD_COMPLEXITY_OPTIONS)[number];
export type TrendBoardComplexity = 'light' | 'medium' | 'heavy';

export const TREND_BOARD_COMPLEXITY_LABELS: Record<TrendBoardComplexityFilter, string> = {
  buildable: 'Light & medium',
  all: 'All scopes',
  light: 'Light',
  medium: 'Medium',
  heavy: 'Heavy',
};

const PLATFORM_LABELS: Record<string, string> = {
  poki: 'Poki',
  crazygames: 'CrazyGames',
  playgama: 'Playgama',
  gamedistribution: 'GameDistribution',
  onlinegames: 'OnlineGames',
  famobi: 'Famobi',
  steam: 'Steam',
  'ios-us': 'App Store US',
  'ios-cn': 'App Store CN',
  'ios-jp': 'App Store JP',
  'ios-kr': 'App Store KR',
  'google-play': 'Google Play',
  'google-play-us': 'Google Play US',
  'google-play-gb': 'Google Play UK',
  'google-play-jp': 'Google Play JP',
  'google-play-kr': 'Google Play KR',
  wechat: 'WeChat',
  douyin: 'Douyin',
  taptap: 'TapTap',
  itch: 'itch.io',
};

const MECHANIC_TO_GAME_GENRE: Record<MechanicId, GameGenre> = {
  'stone-gacha': 'casual',
  'organizing-unpack': 'casual',
  'parking-sort': 'racing',
  'screw-puzzle': 'casual',
  'match-merge': 'casual',
  'roguelike-td': 'shooter',
  simulation: 'casual',
  'puzzle-casual': 'casual',
  'action-arcade': 'racing',
  'rpg-idle': 'platformer',
  'word-trivia': 'story',
  'slg-sim': 'strategy',
};

/** Broad genre labels for external trend-board games. */
export const TREND_BOARD_GENRE_LABELS: Record<MechanicId, string> = {
  'puzzle-casual': 'Casual & Puzzle',
  'action-arcade': 'Action & Arcade',
  simulation: 'Simulation',
  'match-merge': 'Match & Merge',
  'roguelike-td': 'Tower Defense & Roguelike',
  'rpg-idle': 'RPG & Idle',
  'word-trivia': 'Trivia & Board',
  'slg-sim': 'Strategy & War',
  'screw-puzzle': 'Screw Puzzle',
  'parking-sort': 'Traffic & Sort',
  'organizing-unpack': 'Cozy Organizing',
  'stone-gacha': 'Blind Box & Appraisal',
};

// Allowlisted fine-grained mechanic blueprints (strictly IP-free generic gameplay descriptions).
const MECHANIC_TAG_BRIEFS: Record<string, { label: string; en: string; zh: string }> = {
  'screw-pull': {
    label: 'Screw unbolting',
    en: 'a 2D physics screw-unbolting puzzle where colored bolts release overlapping plates into matching trays',
    zh: '一款物理拆螺丝解谜小游戏：拧下彩色螺丝放入对应收纳盒，让多层木板/亚克力板在重力下依次脱落',
  },
  'block-fit': {
    label: 'Block placement',
    en: 'a crisp grid block-placement puzzle with tactile piece previews, full-line clears, and combo streak multipliers',
    zh: '一款网格积木放置消除小游戏：拖拽多边形积木填满行列触发连锁清行与连击倍分',
  },
  'idle-tycoon': {
    label: 'Idle tycoon',
    en: 'a bite-sized idle tycoon management game with fast resource collection, station upgrades, and automated helpers',
    zh: '一款轻度模拟经营放置小游戏：短局内完成资源采集、设施升级与自动帮手解锁的正反馈循环',
  },
  'wave-defense': {
    label: 'Wave defense',
    en: 'an auto-firing wave defense game with 1-of-3 skill upgrades between waves, punchy hitstop, and escalating swarms',
    zh: '一款波次肉鸽防守小游戏：自动攻击抵御递增怪潮，每波三选一技能构筑爽快流派',
  },
  'physics-merge': {
    label: 'Physics merge',
    en: 'a physics-driven drop-and-merge puzzle where matching objects bounce, collide, and evolve into higher tiers',
    zh: '一款物理碰撞合成小游戏：投放物件在重力下滚动碰撞，相同元素合并升级并触发连锁加分',
  },
  'tile-stack': {
    label: 'Tile stacking',
    en: 'a layered 3-match tile-clearing puzzle with tray slot tension, undo/shuffle helpers, and escalating board depth',
    zh: '一款多层牌堆三消小游戏：点击表层卡牌凑齐三连消除，结合槽位紧张感与撤回/洗牌道具',
  },
  'arena-shooter': {
    label: 'Arena shooter',
    en: 'a fast-paced top-down arena action shooter with snappy movement, weapon pickups, and quick-restart rounds',
    zh: '一款快节奏竞技场动作射击小游戏：走位闪避、拾取武器强化、短局爽快对战与零等待重开',
  },
  'tidy-asmr': {
    label: 'ASMR tidy',
    en: 'a cozy ASMR organizing and unpacking puzzle with crisp magnetic snapping, satisfying sound cues, and clean compartments',
    zh: '一款治愈系 ASMR 收纳整理小游戏：将物品按形状颜色精准摆齐，配有清脆吸附反馈与解压音效',
  },
  'spot-riddle': {
    label: 'Brain riddle',
    en: 'a clever visual logic and lateral-thinking riddle game with interactive scene clues and instant hints',
    zh: '一款趣味脑洞观察解谜小游戏：通过互动场景线索与反套路推理破解短局谜题，支持提示道具',
  },
  'traffic-unblock': {
    label: 'Traffic unblock',
    en: 'a 1-tap directional traffic-escape and color-queue sorting puzzle with tight spatial jams and extra-slot helpers',
    zh: '一款单手点击挪车与方向疏通解谜小游戏：依次规划行进顺序清空堵塞队列，内置临时槽位与洗牌道具',
  },
  'survivor-horde': {
    label: 'Horde survivor',
    en: 'an auto-attacking horde-survival roguelite with XP gem magnets, weapon evolutions, and crisp screen-clearing combos',
    zh: '一款割草生存肉鸽小游戏：走位拾取经验升级武器进化，体验高密度清屏爽感',
  },
  'card-rogue': {
    label: 'Card roguelite',
    en: 'a lightweight tactical card-drafting roguelite with quick turns, synergy combos, and escalating stage bosses',
    zh: '一款轻策略卡牌构筑肉鸽小游戏：短回合出牌连携、局内选牌构筑与递增关卡挑战',
  },
  'match-3': {
    label: 'Match-3 combo',
    en: 'a juicy match-3 board puzzle with chain cascades, special boosters, and bite-sized move-limited levels',
    zh: '一款爽快三消连锁小游戏：限定步数内完成目标，触发特效道具与大面积连锁消除',
  },
  'merge-2': {
    label: 'Grid merge',
    en: 'a cozy drag-to-merge grid puzzle fulfilling customer orders and unlocking higher-tier workshop chains',
    zh: '一款网格拖拽二合一小游戏：两两合成高阶物品完成订单，解锁新图鉴与工坊区域',
  },
  'endless-run': {
    label: 'Endless runner',
    en: 'a high-tempo lane-switching runner with tight obstacle timing, boost gates, and instant restarts',
    zh: '一款快节奏无尽跑酷小游戏：敏捷闪避障碍、穿越增益门并支持零等待一键重开',
  },
  'drawing-puzzle': {
    label: 'Draw-to-solve',
    en: 'a physics draw-a-line puzzle where player-sketched shields or bridges solve playful environmental hazards',
    zh: '一款物理划线解谜小游戏：手绘挡板或桥梁化解机关危机，短局有趣易上手',
  },
};

// Neutral genre-level core descriptions (avoiding over-specific mismatches when a fine mechanic tag is absent).
const NEUTRAL_GENRE_BRIEFS: Record<MechanicId, { en: string; zh: string }> = {
  'puzzle-casual': {
    en: 'a clean, tactile casual logic puzzle mini-game with crisp feedback, escalating bite-sized stages, and instant hints',
    zh: '一款手感清脆的休闲益智解谜小游戏，包含渐进式短局关卡、清晰交互反馈与提示道具',
  },
  'action-arcade': {
    en: 'a fast-paced arcade action mini-game with tight controls, escalating hazards or stages, combo scoring, and instant retries',
    zh: '一款快节奏动作街机小游戏，要求操控灵敏、关卡/障碍节奏递增、连击计分且支持零等待重开',
  },
  simulation: {
    en: 'a lightweight tactile simulation & progression mini-game with satisfying tool upgrades, clear visual progress, and bite-sized 2-minute loops',
    zh: '一款轻度模拟互动与成长升级小游戏，要求操作手感解压、进度视觉反馈清晰、2 分钟内形成爽快正反馈循环',
  },
  'match-merge': {
    en: 'a juicy match-and-merge puzzle mini-game with chain cascades, tier evolutions, and smooth one-hand controls',
    zh: '一款消除合成休闲小游戏，包含爽快连锁反应、高阶合成进化与流畅单手操控',
  },
  'roguelike-td': {
    en: 'a roguelike wave-defense mini-game with auto-targeting units, 1-of-3 build upgrades between waves, and punchy hit feedback',
    zh: '一款肉鸽塔防割草小游戏，包含自动战斗、每波三选一流派构筑与强烈打击感',
  },
  'rpg-idle': {
    en: 'a lightweight idle adventure RPG mini-game with snappy combat progression, gear upgrades, and satisfying prestige milestones',
    zh: '一款轻度放置冒险 RPG 小游戏，包含爽快的数值成长、装备/技能升级与清晰阶段目标',
  },
  'word-trivia': {
    en: 'a clean tabletop strategy, logic, or trivia brainteaser mini-game with crisp turn feedback, smart difficulty scaling, and daily challenges',
    zh: '一款精致的棋牌逻辑或脑洞益智小游戏，要求规则直观、回合反馈干脆并配有渐进难度与每日挑战',
  },
  'slg-sim': {
    en: 'a lightweight tactical squad-deployment strategy mini-game with unit counters, quick 90-second skirmishes, and unit merging',
    zh: '一款轻策略兵团布阵小游戏，90 秒短局内调配克制单位、占领据点并合成升级队列',
  },
  'screw-puzzle': {
    en: 'a 2D physics screw-unbolting puzzle with swinging layered plates, color-matched trays, and tactile rotation feedback',
    zh: '一款物理拆螺丝解谜小游戏，多层板材在重力下摆动掉落，按颜色拧下螺丝装入对应收纳盒',
  },
  'parking-sort': {
    en: 'a 1-tap directional traffic-escape and color-queue sorting puzzle with tight spatial jams and undo/shuffle helpers',
    zh: '一款单手点击挪车与方向排序解谜小游戏，疏通交错队列并支持撤回/临时槽位道具',
  },
  'organizing-unpack': {
    en: 'a cozy ASMR unpacking and tidy-sorting puzzle with crisp magnetic snapping and escalating compartment layouts',
    zh: '一款治愈系 ASMR 整理收纳小游戏，将物品按空间颜色摆齐并配有清脆吸附音效与渐进关卡',
  },
  'stone-gacha': {
    en: 'a tactile gem-appraisal and mystery blind-box workshop mini-game where players slice geodes, appraise rarity, and upgrade tools',
    zh: '一款开石鉴宝与盲盒估价休闲小游戏，玩家切石抛光、鉴定稀有度并升级工坊工具',
  },
};

const THEME_LABELS: Record<string, { label: string; en: string; zh: string }> = {
  'abstract-minimal': { label: 'Minimal geometric', en: 'a clean geometric & colorful minimalist theme', zh: '简洁明快的几何极简主题' },
  'vehicle-sports': { label: 'Vehicles & sports', en: 'a vibrant vehicles & motion-sports theme', zh: '动感载具与竞速运动主题' },
  'cute-pet': { label: 'Cute pets', en: 'a charming cute-pets & cozy companions theme', zh: '可爱萌宠陪伴主题' },
  'daily-life': { label: 'Cozy daily life', en: 'a relatable cozy everyday-life workshop theme', zh: '轻松治愈的日常生活主题' },
  'fantasy-xianxia': { label: 'Stylized fantasy', en: 'an original stylized fantasy adventure theme', zh: '原创奇幻冒险主题' },
  'zombie-apocalypse': { label: 'Cartoon survival', en: 'a stylized cartoon wave-survival theme', zh: '卡通末日生存主题' },
  'scifi-cyber': { label: 'Sci-fi neon', en: 'an original stylized sci-fi neon theme', zh: '原创科幻霓虹主题' },
  'food-cooking': { label: 'Food & kitchen', en: 'a vibrant culinary & food-craft theme', zh: '明快治愈的美食制作主题' },
  'nature-garden': { label: 'Botanical garden', en: 'a sunlit botanical & garden-craft theme', zh: '阳光植物与花园主题' },
};

const ART_STYLE_LABELS: Record<string, { label: string; en: string; zh: string }> = {
  'cute-2d': { label: 'Cute 2D', en: 'bright, readable cute 2D vector art', zh: '明快圆润的可爱 2D 美术' },
  'clean-3d': { label: 'Clean 3D', en: 'clean stylized 3D shading and tactile depth', zh: '清爽精致的风格化 3D 质感' },
  pixel: { label: 'Pixel art', en: 'crisp retro pixel art with expressive animations', zh: '精致像素风与灵动动画' },
  anime: { label: 'Stylized anime', en: 'vibrant cel-shaded anime-inspired original art', zh: '明快赛璐璐二次元原创美术' },
  'voxel-block': { label: 'Voxel', en: 'playful blocky voxel visuals', zh: '明快的体素方块视觉风格' },
  realistic: { label: 'Textured modern', en: 'polished modern tactile visual materials', zh: '精致现代拟物材质表现' },
};

const VIEW_CONTROL_LABELS: Record<string, { label: string; en: string; zh: string }> = {
  'portrait-onehand': { label: 'Portrait one-hand', en: 'portrait one-hand tap/drag controls', zh: '竖屏单手点击/拖拽操作' },
  'landscape-control': { label: 'Landscape controls', en: 'responsive landscape keyboard/mouse and touch controls', zh: '横屏键鼠与触屏双适配操作' },
  'top-down-2d': { label: 'Top-down 2D', en: 'clear top-down 2D framing', zh: '清晰的 2D 俯视角构图' },
  'third-first-3d': { label: '3D camera', en: 'smooth 3D camera perspective', zh: '流畅的 3D 视角体验' },
};

const VIRAL_HOOK_LABELS: Record<string, { label: string; en: string; zh: string }> = {
  'asmr-satisfaction': { label: 'ASMR tactile', en: 'juicy ASMR snap/pop audio-visual satisfaction', zh: '解压清脆的 ASMR 触感与音效反馈' },
  'power-fantasy': { label: 'Power fantasy', en: 'rapid snowballing power-fantasy upgrades', zh: '快速滚雪球式的爽感成长爆发' },
  'ocd-near-miss': { label: 'Near-miss tension', en: 'tight near-miss spatial tension that makes players want one more try', zh: '差一点就过关的强迫症空间张力与“再来一局”冲动' },
  'social-party': { label: 'Quick competition', en: 'snappy score-chasing rounds built for sharing and quick retries', zh: '适合冲榜与好友比拼的短局竞技节奏' },
  'meme-absurd': { label: 'Playful humor', en: 'playful, expressive comedy moments and surprising physics reactions', zh: '轻松搞怪的趣味演出与意想不到的物理反馈' },
  'gacha-reveal': { label: 'Surprise reveal', en: 'suspenseful rare-tier reveals and collection progression', zh: '充满悬念的稀有开箱揭晓与图鉴收集反馈' },
};

const MONETIZATION_PROMPT_HINTS: Record<TrendBoardMonetization, { en: string; zh: string }> = {
  iaa: {
    en: 'Design bite-sized IAA-friendly stages with optional hint, undo, or revive loops.',
    zh: '关卡节奏适配轻度 IAA 激励（如提示、撤回、复活或加槽位循环）。',
  },
  hybrid: {
    en: 'Support quick repeatable runs with cosmetic/tool upgrades and optional helper boosts.',
    zh: '兼顾短局复玩与轻度局外成长升级，保留可选辅助增益循环。',
  },
  iap: {
    en: 'Focus on crisp progression milestones, unlockable upgrades, and deep replayable loops.',
    zh: '强调清晰的阶段成长目标、装备/工具解锁与长线可复玩深度。',
  },
};

const CURATED_MECHANIC_KEYWORDS = new Map<MechanicId, readonly string[]>(
  [...bundledMarketTrendsSnapshot.regions.global, ...bundledMarketTrendsSnapshot.opportunities]
    .map(entry => [entry.mechanicId, entry.seoKeywords] as const),
);

const LANDSCAPE_DEFAULT_PLATFORMS = new Set(['poki', 'crazygames', 'playgama', 'gamedistribution', 'onlinegames', 'steam']);

function ownLookup<T>(dict: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : undefined;
}

export function formatTrendPlatformLabel(platform: string): string {
  const key = platform.trim().toLowerCase();
  if (!key) return 'Web';
  const mapped = ownLookup(PLATFORM_LABELS, key);
  if (mapped) return mapped;
  return key
    .split(/[-_]+/)
    .filter(Boolean)
    .map(part => (part.length <= 2 ? part.toUpperCase() : part.charAt(0).toUpperCase() + part.slice(1)))
    .join(' ');
}

export function mapMarketRegionToTrendBoardRegion(region: MarketTrendRegion): TrendBoardRegionFilter {
  switch (region) {
    case 'global': return 'all';
    case 'cn': return 'cn';
    case 'us': return 'us-eu';
    case 'jp-kr': return 'jp-kr';
    case 'h5': return 'global-h5';
  }
}

export function itemMatchesRegionFilter(item: ProductTrendBoardItem, region: TrendBoardRegionFilter): boolean {
  if (region === 'all') return true;
  const regions = item.regions;
  switch (region) {
    case 'cn':
      return regions.some(r => r === 'cn' || r === 'china');
    case 'us-eu':
      return regions.some(r => r === 'us-eu' || r === 'us' || r === 'eu');
    case 'jp-kr':
      return regions.some(r => r === 'jp-kr' || r === 'jp' || r === 'kr');
    case 'global-h5':
      return regions.some(r => r === 'global-h5' || r === 'h5');
  }
}

export function getTrendBoardComplexity(item: ProductTrendBoardItem): TrendBoardComplexity | null {
  const raw = item.tags.build_complexity?.[0];
  if (raw === 'light' || raw === 'medium' || raw === 'heavy') return raw;
  return null;
}

export function getTrendBoardMonetization(item: ProductTrendBoardItem): TrendBoardMonetization | null {
  const raw = item.tags.monetization?.[0];
  if (raw === 'iaa' || raw === 'iap' || raw === 'hybrid') return raw;
  return null;
}

export function itemMatchesComplexityFilter(
  item: ProductTrendBoardItem,
  filter: TrendBoardComplexityFilter,
): boolean {
  if (filter === 'all') return true;
  const complexity = getTrendBoardComplexity(item);
  if (filter === 'buildable') {
    // Exclude heavy PC/AAA titles by default; items without the tag stay visible for graceful degradation.
    return complexity !== 'heavy';
  }
  return complexity === filter;
}

export function itemMatchesMonetizationFilter(
  item: ProductTrendBoardItem,
  filter: TrendBoardMonetizationFilter,
): boolean {
  if (filter === 'all') return true;
  return getTrendBoardMonetization(item) === filter;
}

export function resolveTrendBoardMechanicId(item: ProductTrendBoardItem): MechanicId {
  const candidates = [
    ...(item.tags.genre ?? []),
    ...(item.tags.mechanic ?? []),
  ];
  for (const candidate of candidates) {
    if (Object.prototype.hasOwnProperty.call(MECHANIC_DESCRIPTORS, candidate)) {
      return candidate as MechanicId;
    }
  }
  return 'puzzle-casual';
}

export function resolveTrendBoardOrientation(item: ProductTrendBoardItem, mechanicId: MechanicId): 'portrait' | 'landscape' {
  const viewTags = item.tags.view_control ?? [];
  if (viewTags.includes('portrait-onehand')) return 'portrait';
  if (viewTags.includes('landscape-control')) return 'landscape';
  if (LANDSCAPE_DEFAULT_PLATFORMS.has(item.primaryPlatform) && (mechanicId === 'action-arcade' || mechanicId === 'slg-sim')) {
    return 'landscape';
  }
  return 'portrait';
}

/**
 * Extract human-readable DNA chip labels (strictly from allowlisted local dictionaries) for detail display.
 */
export function getTrendBoardDnaLabels(item: ProductTrendBoardItem): string[] {
  const labels: string[] = [];
  const seen = new Set<string>();
  const push = (label: string | undefined) => {
    if (!label || seen.has(label)) return;
    seen.add(label);
    labels.push(label);
  };
  for (const slug of item.tags.mechanic ?? []) push(ownLookup(MECHANIC_TAG_BRIEFS, slug)?.label);
  for (const slug of item.tags.theme ?? []) push(ownLookup(THEME_LABELS, slug)?.label);
  for (const slug of item.tags.art_style ?? []) push(ownLookup(ART_STYLE_LABELS, slug)?.label);
  for (const slug of item.tags.view_control ?? []) push(ownLookup(VIEW_CONTROL_LABELS, slug)?.label);
  for (const slug of item.tags.viral_hook ?? []) push(ownLookup(VIRAL_HOOK_LABELS, slug)?.label);
  return labels.slice(0, 6);
}

/**
 * Determine whether to show a `New` badge on a row.
 * Prevents half-board badge fatigue when 50%+ of daily items are flagged `isNewEntry`:
 * - In `new_entry` sort mode, all shown items are new entries.
 * - In other sort modes, show `New` only for top-30 newcomers that do not already carry a non-zero rank delta.
 */
export function shouldShowNewBadge(
  item: ProductTrendBoardItem,
  globalRank: number,
  sort: TrendBoardSortId,
): boolean {
  if (!item.isNewEntry) return false;
  if (sort === 'new_entry') return true;
  if (item.rankDelta7d !== null && item.rankDelta7d !== 0) return false;
  return globalRank <= 30;
}

function normalizeMatchKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9\p{L}]+/gu, '');
}

const KNOWN_EXTERNAL_PROVIDERS = Object.keys(EXTERNAL_PLAYABLE_PROVIDER_HOSTS).sort((a, b) => b.length - a.length);
const MIN_CROSS_MATCH_KEY_LENGTH = 4;

function extractExternalProvider(game: GameCard): { provider: string; slug: string } | null {
  const meta = getExternalPlayableMetaById(game.id);
  if (meta) return { provider: meta.provider, slug: meta.slug };
  for (const provider of KNOWN_EXTERNAL_PROVIDERS) {
    const prefix = `ext-${provider}-`;
    if (game.id.startsWith(prefix)) {
      return { provider, slug: game.id.slice(prefix.length) };
    }
  }
  return null;
}

/**
 * Cross-match a live trend-board entry against verified external playable H5 games, scoped strictly
 * by provider overlap so mobile/Steam entries sharing a generic title never link to an unrelated H5 embed.
 */
export function buildExternalPlayableLookup(externalGames: readonly GameCard[]): ReadonlyMap<string, GameCard> {
  const map = new Map<string, GameCard>();
  for (const game of externalGames) {
    if (!game.external?.embeddable) continue;
    const info = extractExternalProvider(game);
    if (!info) continue;
    const titleKey = normalizeMatchKey(game.title);
    if (titleKey.length >= MIN_CROSS_MATCH_KEY_LENGTH) {
      const composite = `${info.provider}\0${titleKey}`;
      if (!map.has(composite)) map.set(composite, game);
    }
    const slugKey = normalizeMatchKey(info.slug);
    if (slugKey.length >= MIN_CROSS_MATCH_KEY_LENGTH) {
      const composite = `${info.provider}\0${slugKey}`;
      if (!map.has(composite)) map.set(composite, game);
    }
  }
  return map;
}

export function matchPlayableExternalGame(
  item: ProductTrendBoardItem,
  lookup: ReadonlyMap<string, GameCard>,
): GameCard | null {
  if (lookup.size === 0) return null;
  const titleKey = normalizeMatchKey(item.title);
  const idKey = normalizeMatchKey(item.canonicalId);
  const providers = item.platforms.length > 0 ? item.platforms : [item.primaryPlatform];
  for (const provider of providers) {
    if (titleKey.length >= MIN_CROSS_MATCH_KEY_LENGTH) {
      const byTitle = lookup.get(`${provider}\0${titleKey}`);
      if (byTitle) return byTitle;
    }
    if (idKey.length >= MIN_CROSS_MATCH_KEY_LENGTH) {
      const byId = lookup.get(`${provider}\0${idKey}`);
      if (byId) return byId;
    }
  }
  return null;
}

/**
 * Find up to `limit` IP-clean OpenGame playable templates related to a trend-board entry's gameplay
 * direction so creators inspecting a row can immediately play or remix an existing close template.
 */
export function findRelatedTemplatesForTrendItem(
  item: ProductTrendBoardItem,
  games: readonly GameCard[],
  snapshot: MarketTrendsSnapshot = bundledMarketTrendsSnapshot,
  limit = 3,
): GameCard[] {
  const mechanicId = resolveTrendBoardMechanicId(item);
  const eligible = games.filter(game => isMarketGame(game) && !game.external && !LEADERBOARD_IP_EXCLUDED.has(game.id));
  if (eligible.length === 0) return [];
  const byId = new Map(eligible.map(game => [game.id, game]));

  const trendRecord = snapshot.regions.global.find(entry => entry.mechanicId === mechanicId)
    ?? snapshot.opportunities.find(entry => entry.mechanicId === mechanicId);
  const picked: GameCard[] = [];
  const used = new Set<string>();

  for (const id of trendRecord?.recommendedTemplateIds ?? []) {
    const match = byId.get(id);
    if (!match || used.has(match.id)) continue;
    used.add(match.id);
    picked.push(match);
    if (picked.length >= limit) return picked;
  }

  const targetGenre = MECHANIC_TO_GAME_GENRE[mechanicId] ?? 'casual';
  for (const game of eligible) {
    if (used.has(game.id) || game.genre !== targetGenre) continue;
    used.add(game.id);
    picked.push(game);
    if (picked.length >= limit) break;
  }
  return picked;
}

/**
 * Build an accurate, 100% IP-free original game creation brief from a trend-board item using ONLY
 * allowlisted local dictionaries over recovered multi-axis tags (mechanic, genre, theme, art_style,
 * view_control, monetization, viral_hook). Never passes third-party titles or unallowlisted remote text.
 */
export function trendBoardItemToOpportunity(
  item: ProductTrendBoardItem,
  locale: string,
): {
  mechanicId: MechanicId;
  title: string;
  gameGenre: GameGenre;
  orientation: 'portrait' | 'landscape';
  prompt: string;
  seoKeywords: string[];
} {
  const mechanicId = resolveTrendBoardMechanicId(item);
  const descriptor = MECHANIC_DESCRIPTORS[mechanicId];
  const gameGenre = MECHANIC_TO_GAME_GENRE[mechanicId] ?? 'casual';
  const orientation = resolveTrendBoardOrientation(item, mechanicId);
  const isZh = isChineseLocale(locale);

  const specificMechanicSlug = (item.tags.mechanic ?? []).find(slug => Boolean(ownLookup(MECHANIC_TAG_BRIEFS, slug)));
  const specificMechanic = specificMechanicSlug ? ownLookup(MECHANIC_TAG_BRIEFS, specificMechanicSlug) ?? null : null;
  const themeEntry = (item.tags.theme ?? []).map(slug => ownLookup(THEME_LABELS, slug)).find(Boolean);
  const artEntry = (item.tags.art_style ?? []).map(slug => ownLookup(ART_STYLE_LABELS, slug)).find(Boolean);
  const viewEntry = (item.tags.view_control ?? []).map(slug => ownLookup(VIEW_CONTROL_LABELS, slug)).find(Boolean);
  const hookEntry = (item.tags.viral_hook ?? []).map(slug => ownLookup(VIRAL_HOOK_LABELS, slug)).find(Boolean);
  const monetization = getTrendBoardMonetization(item);
  const curatedKeywords = [...(CURATED_MECHANIC_KEYWORDS.get(mechanicId) ?? [])].slice(0, 3);

  const core = specificMechanic
    ? (isZh ? specificMechanic.zh : specificMechanic.en)
    : (isZh ? NEUTRAL_GENRE_BRIEFS[mechanicId].zh : NEUTRAL_GENRE_BRIEFS[mechanicId].en);

  let prompt: string;
  if (isZh) {
    const orientText = orientation === 'landscape' ? '横屏' : '竖屏';
    const clauses: string[] = [`制作一款 100% 原创的${orientText}游戏方向：${core}。`];
    const visualParts = [
      themeEntry ? `采用${themeEntry.zh}` : '',
      artEntry ? `搭配${artEntry.zh}` : '',
      viewEntry ? `支持${viewEntry.zh}` : '',
    ].filter(Boolean);
    if (visualParts.length) clauses.push(`${visualParts.join('，')}。`);
    if (hookEntry) clauses.push(`核心爽点突出${hookEntry.zh}。`);
    if (monetization) clauses.push(MONETIZATION_PROMPT_HINTS[monetization].zh);
    clauses.push('要求角色、命名、关卡与美术完全原创，不借鉴任何第三方 IP。');
    if (curatedKeywords.length) clauses.push(`\n推荐自然玩法关键词：${curatedKeywords.join('、')}`);
    prompt = clauses.join('');
  } else {
    const orientText = orientation === 'landscape' ? 'landscape' : 'portrait';
    const clauses: string[] = [`Create a 100% original ${orientText} game built around ${core}.`];
    const visualParts = [
      themeEntry ? themeEntry.en : '',
      artEntry ? artEntry.en : '',
      viewEntry ? viewEntry.en : '',
    ].filter(Boolean);
    if (visualParts.length) clauses.push(`Use ${visualParts.join(', ')}.`);
    if (hookEntry) clauses.push(`Highlight ${hookEntry.en}.`);
    if (monetization) clauses.push(MONETIZATION_PROMPT_HINTS[monetization].en);
    clauses.push('Keep all characters, titles, levels, and artwork completely original with zero third-party IP.');
    if (curatedKeywords.length) clauses.push(`\nSuggested generic gameplay keywords: ${curatedKeywords.join(', ')}`);
    prompt = clauses.join(' ').replace(' \n', '\n');
  }

  return {
    mechanicId,
    title: specificMechanic?.label ?? TREND_BOARD_GENRE_LABELS[mechanicId] ?? descriptor.title,
    gameGenre,
    orientation,
    prompt,
    seoKeywords: curatedKeywords,
  };
}

export interface TrendBoardFilterState {
  tier: ProductTrendBoardTier | 'all';
  region: TrendBoardRegionFilter;
  sort?: TrendBoardSortId;
  monetization?: TrendBoardMonetizationFilter;
  complexity?: TrendBoardComplexityFilter;
  /** Exclude entries missing cover artwork by default so charts never render empty letter boxes. */
  requireCover?: boolean;
  query: string;
  page: number;
  pageSize?: number;
}

export interface RankedTrendBoardItem {
  /** Global 1-based rank in the full feed. */
  rank: number;
  /** 1-based position within the currently sorted/filtered view. */
  viewRank: number;
  item: ProductTrendBoardItem;
}

export interface TrendBoardPageResult {
  totalItems: number;
  filteredCount: number;
  tierCounts: Record<ProductTrendBoardTier | 'all', number>;
  regionCounts: Record<TrendBoardRegionFilter, number>;
  monetizationCounts: Record<TrendBoardMonetizationFilter, number>;
  complexityCounts: Record<TrendBoardComplexityFilter, number>;
  sortCounts: Record<TrendBoardSortId, number>;
  page: number;
  pageSize: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
  items: RankedTrendBoardItem[];
}

function itemMatchesQuery(item: ProductTrendBoardItem, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  if (item.title.toLowerCase().includes(normalizedQuery)) return true;
  if (item.canonicalId.toLowerCase().includes(normalizedQuery)) return true;
  if (item.primaryPlatform.toLowerCase().includes(normalizedQuery)) return true;
  if (formatTrendPlatformLabel(item.primaryPlatform).toLowerCase().includes(normalizedQuery)) return true;
  if (item.platforms.some(p => p.toLowerCase().includes(normalizedQuery) || formatTrendPlatformLabel(p).toLowerCase().includes(normalizedQuery))) {
    return true;
  }
  if (item.regions.some(r => r.toLowerCase().includes(normalizedQuery))) return true;
  const mechanicId = resolveTrendBoardMechanicId(item);
  const genreTitle = (TREND_BOARD_GENRE_LABELS[mechanicId] ?? '').toLowerCase();
  if (genreTitle && genreTitle.includes(normalizedQuery)) return true;
  const mechanicTitle = MECHANIC_DESCRIPTORS[mechanicId]?.title.toLowerCase() ?? '';
  if (mechanicTitle && mechanicTitle.includes(normalizedQuery)) return true;
  for (const label of getTrendBoardDnaLabels(item)) {
    if (label.toLowerCase().includes(normalizedQuery)) return true;
  }
  for (const values of Object.values(item.tags)) {
    if (values.some(tag => tag.toLowerCase().includes(normalizedQuery))) return true;
  }
  return false;
}

function applySortMode(entries: RankedTrendBoardItem[], sort: TrendBoardSortId): RankedTrendBoardItem[] {
  switch (sort) {
    case 'momentum':
      return entries;
    case 'rising':
      return entries
        .filter(entry => entry.item.rankDelta7d !== null && entry.item.rankDelta7d > 0)
        .sort((a, b) =>
          (b.item.rankDelta7d ?? 0) - (a.item.rankDelta7d ?? 0)
          || b.item.trendScore7d - a.item.trendScore7d
          || a.rank - b.rank);
    case 'today':
      return [...entries].sort((a, b) =>
        (b.item.trendScore1d ?? -1) - (a.item.trendScore1d ?? -1)
        || b.item.trendScore7d - a.item.trendScore7d
        || a.rank - b.rank);
    case 'multi_platform':
      return entries
        .filter(entry => entry.item.platforms.length >= 2)
        .sort((a, b) =>
          b.item.platforms.length - a.item.platforms.length
          || b.item.trendScore7d - a.item.trendScore7d
          || a.rank - b.rank);
    case 'new_entry':
      return entries
        .filter(entry => entry.item.isNewEntry)
        .sort((a, b) =>
          b.item.trendScore7d - a.item.trendScore7d
          || a.rank - b.rank);
  }
}

function itemMatchesSortFilter(item: ProductTrendBoardItem, sort: TrendBoardSortId): boolean {
  switch (sort) {
    case 'momentum':
    case 'today':
      return true;
    case 'rising':
      return item.rankDelta7d !== null && item.rankDelta7d > 0;
    case 'multi_platform':
      return item.platforms.length >= 2;
    case 'new_entry':
      return item.isNewEntry;
  }
}

export function filterAndPaginateTrendBoard(
  items: readonly ProductTrendBoardItem[],
  filter: TrendBoardFilterState,
): TrendBoardPageResult {
  const pageSize = Math.max(1, Math.min(100, Math.trunc(filter.pageSize ?? DEFAULT_TREND_BOARD_PAGE_SIZE)));
  const normalizedQuery = filter.query.trim().toLowerCase();
  const sort: TrendBoardSortId = filter.sort ?? 'momentum';
  const monetization: TrendBoardMonetizationFilter = filter.monetization ?? 'all';
  const complexity: TrendBoardComplexityFilter = filter.complexity ?? 'buildable';
  const requireCover = filter.requireCover !== false;

  const eligibleItems = requireCover ? items.filter(item => Boolean(item.iconUrl)) : items;
  const ranked = eligibleItems.map((item, index): RankedTrendBoardItem => ({ rank: index + 1, viewRank: index + 1, item }));
  const queryMatched = normalizedQuery
    ? ranked.filter(entry => itemMatchesQuery(entry.item, normalizedQuery))
    : ranked;

  const regionCounts: Record<TrendBoardRegionFilter, number> = {
    all: queryMatched.length,
    cn: 0,
    'us-eu': 0,
    'jp-kr': 0,
    'global-h5': 0,
  };
  for (const entry of queryMatched) {
    if (itemMatchesRegionFilter(entry.item, 'cn')) regionCounts.cn += 1;
    if (itemMatchesRegionFilter(entry.item, 'us-eu')) regionCounts['us-eu'] += 1;
    if (itemMatchesRegionFilter(entry.item, 'jp-kr')) regionCounts['jp-kr'] += 1;
    if (itemMatchesRegionFilter(entry.item, 'global-h5')) regionCounts['global-h5'] += 1;
  }

  const regionMatched = filter.region === 'all'
    ? queryMatched
    : queryMatched.filter(entry => itemMatchesRegionFilter(entry.item, filter.region));

  // Faceted counts: each popover facet applies all OTHER active predicates (including the active
  // sort filter predicate) while leaving only its own dimension free, so counts match real results.
  const sortMatchedBase = regionMatched.filter(entry => itemMatchesSortFilter(entry.item, sort));

  const forComplexity = sortMatchedBase.filter(entry =>
    itemMatchesMonetizationFilter(entry.item, monetization)
    && (filter.tier === 'all' || entry.item.tier === filter.tier));
  const complexityCounts: Record<TrendBoardComplexityFilter, number> = {
    all: forComplexity.length,
    buildable: 0,
    light: 0,
    medium: 0,
    heavy: 0,
  };
  for (const entry of forComplexity) {
    const level = getTrendBoardComplexity(entry.item);
    if (level !== 'heavy') complexityCounts.buildable += 1;
    if (level === 'light') complexityCounts.light += 1;
    else if (level === 'medium') complexityCounts.medium += 1;
    else if (level === 'heavy') complexityCounts.heavy += 1;
  }

  const forMonetization = sortMatchedBase.filter(entry =>
    itemMatchesComplexityFilter(entry.item, complexity)
    && (filter.tier === 'all' || entry.item.tier === filter.tier));
  const monetizationCounts: Record<TrendBoardMonetizationFilter, number> = {
    all: forMonetization.length,
    iaa: 0,
    iap: 0,
    hybrid: 0,
  };
  for (const entry of forMonetization) {
    const model = getTrendBoardMonetization(entry.item);
    if (model) monetizationCounts[model] += 1;
  }

  const forTier = sortMatchedBase.filter(entry =>
    itemMatchesComplexityFilter(entry.item, complexity)
    && itemMatchesMonetizationFilter(entry.item, monetization));
  const tierCounts: Record<ProductTrendBoardTier | 'all', number> = {
    all: forTier.length,
    S: 0,
    A: 0,
    B: 0,
    C: 0,
  };
  for (const entry of forTier) {
    tierCounts[entry.item.tier] += 1;
  }

  const tierMatched = regionMatched.filter(entry =>
    itemMatchesComplexityFilter(entry.item, complexity)
    && itemMatchesMonetizationFilter(entry.item, monetization)
    && (filter.tier === 'all' || entry.item.tier === filter.tier));

  const sortCounts: Record<TrendBoardSortId, number> = {
    momentum: tierMatched.length,
    rising: tierMatched.filter(entry => entry.item.rankDelta7d !== null && entry.item.rankDelta7d > 0).length,
    today: tierMatched.length,
    multi_platform: tierMatched.filter(entry => entry.item.platforms.length >= 2).length,
    new_entry: tierMatched.filter(entry => entry.item.isNewEntry).length,
  };

  const sorted = applySortMode(tierMatched, sort).map((entry, idx) => ({
    ...entry,
    viewRank: idx + 1,
  }));

  const filteredCount = sorted.length;
  const totalPages = Math.max(1, Math.ceil(filteredCount / pageSize));
  const safePage = Math.max(1, Math.min(totalPages, Math.trunc(filter.page) || 1));
  const startIndex = filteredCount === 0 ? 0 : (safePage - 1) * pageSize;
  const endIndex = Math.min(filteredCount, startIndex + pageSize);

  return {
    totalItems: eligibleItems.length,
    filteredCount,
    tierCounts,
    regionCounts,
    monetizationCounts,
    complexityCounts,
    sortCounts,
    page: safePage,
    pageSize,
    totalPages,
    startIndex,
    endIndex,
    items: sorted.slice(startIndex, endIndex),
  };
}

// ---------------------------------------------------------------------------
// Trend board client store (useSyncExternalStore)
// ---------------------------------------------------------------------------

export type TrendBoardLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface TrendBoardStoreSnapshot {
  catalog: ProductTrendBoardCatalog;
  status: TrendBoardLoadStatus;
}

let trendBoardState: TrendBoardStoreSnapshot = {
  catalog: emptyProductTrendBoardCatalog(),
  status: 'idle',
};
let trendBoardNextFetchAt = 0;
let trendBoardStoreEpoch = 0;
let trendBoardSeededForTest = false;
let inflightTrendBoardFetch: Promise<ProductTrendBoardCatalog> | null = null;
const trendBoardListeners = new Set<() => void>();

function emitTrendBoardChange() {
  for (const listener of trendBoardListeners) listener();
}

function subscribeTrendBoard(listener: () => void): () => void {
  trendBoardListeners.add(listener);
  return () => {
    trendBoardListeners.delete(listener);
  };
}

export function getProductTrendBoardSnapshot(): TrendBoardStoreSnapshot {
  return trendBoardState;
}

function canFetchRelativeEndpoint(endpointUrl: string, fetcher: typeof fetch): boolean {
  if (!endpointUrl.startsWith('/')) return true;
  if (fetcher !== globalThis.fetch) return true;
  if (typeof (fetcher as unknown as { mock?: unknown }).mock === 'object') return true;
  if (import.meta.env?.MODE === 'test') return false;
  const origin = typeof window === 'undefined' ? undefined : window.location?.origin;
  return typeof window === 'undefined' || (!!origin && origin !== 'null');
}

export function canAutoFetchProductTrendBoard(): boolean {
  const fetcher = getGameFetch();
  return !trendBoardSeededForTest && !!fetcher && canFetchRelativeEndpoint(TREND_BOARD_FEED_ENDPOINT, fetcher);
}

export async function fetchProductTrendBoardCatalog(
  endpointUrl = TREND_BOARD_FEED_ENDPOINT,
  fetcher: typeof fetch = getGameFetch()!,
): Promise<ProductTrendBoardCatalog> {
  const isDefault = endpointUrl === TREND_BOARD_FEED_ENDPOINT && fetcher === getGameFetch();
  if (isDefault) {
    if (trendBoardSeededForTest) return trendBoardState.catalog;
    if (trendBoardNextFetchAt > 0 && Date.now() < trendBoardNextFetchAt) {
      return trendBoardState.catalog;
    }
    if (inflightTrendBoardFetch) return inflightTrendBoardFetch;
  }
  if (!canFetchRelativeEndpoint(endpointUrl, fetcher)) {
    return trendBoardState.catalog;
  }

  const epoch = trendBoardStoreEpoch;
  if (isDefault && trendBoardState.status === 'idle') {
    trendBoardState = { catalog: trendBoardState.catalog, status: 'loading' };
    emitTrendBoardChange();
  }

  const task = (async () => {
    try {
      const response = await fetcher(endpointUrl, { headers: { Accept: 'application/json' } });
      if (!response.ok) {
        if (isDefault && epoch === trendBoardStoreEpoch) {
          trendBoardNextFetchAt = Date.now() + CLIENT_FEED_RETRY_TTL_MS;
          trendBoardState = {
            catalog: trendBoardState.catalog,
            status: trendBoardState.catalog.items.length > 0 ? 'ready' : 'error',
          };
          emitTrendBoardChange();
        }
        return trendBoardState.catalog;
      }
      const parsed = parseProductTrendBoardCatalog(await response.json());
      if (!parsed) {
        if (isDefault && epoch === trendBoardStoreEpoch) {
          trendBoardNextFetchAt = Date.now() + CLIENT_FEED_RETRY_TTL_MS;
          trendBoardState = {
            catalog: trendBoardState.catalog,
            status: trendBoardState.catalog.items.length > 0 ? 'ready' : 'error',
          };
          emitTrendBoardChange();
        }
        return trendBoardState.catalog;
      }
      if (isDefault) {
        if (epoch !== trendBoardStoreEpoch) return parsed;
        if (parsed.items.length === 0 && trendBoardState.catalog.items.length > 0) {
          // Preserve previously populated remote data across transient empty offline responses.
          trendBoardNextFetchAt = Date.now() + CLIENT_FEED_RETRY_TTL_MS;
          return trendBoardState.catalog;
        }
        trendBoardNextFetchAt = Date.now() + (parsed.items.length > 0 ? CLIENT_FEED_TTL_MS : CLIENT_FEED_RETRY_TTL_MS);
        trendBoardState = { catalog: parsed, status: 'ready' };
        emitTrendBoardChange();
      }
      return parsed;
    } catch {
      if (isDefault && epoch === trendBoardStoreEpoch) {
        trendBoardNextFetchAt = Date.now() + CLIENT_FEED_RETRY_TTL_MS;
        trendBoardState = {
          catalog: trendBoardState.catalog,
          status: trendBoardState.catalog.items.length > 0 ? 'ready' : 'error',
        };
        emitTrendBoardChange();
      }
      return trendBoardState.catalog;
    }
  })();

  if (isDefault) {
    inflightTrendBoardFetch = task;
    void task.finally(() => {
      if (inflightTrendBoardFetch === task) inflightTrendBoardFetch = null;
    });
  }
  return task;
}

export function useProductTrendBoardCatalog(enabled = true): TrendBoardStoreSnapshot {
  const snapshot = useSyncExternalStore(
    subscribeTrendBoard,
    getProductTrendBoardSnapshot,
    getProductTrendBoardSnapshot,
  );
  useEffect(() => {
    if (!enabled) return;
    void fetchProductTrendBoardCatalog();
  }, [enabled]);
  return snapshot;
}

export function seedProductTrendBoardCatalogForTest(catalog: ProductTrendBoardCatalog | null): void {
  trendBoardStoreEpoch += 1;
  trendBoardSeededForTest = Boolean(catalog);
  trendBoardNextFetchAt = catalog ? Date.now() + CLIENT_FEED_TTL_MS : 0;
  inflightTrendBoardFetch = null;
  trendBoardState = {
    catalog: catalog ?? emptyProductTrendBoardCatalog(),
    status: catalog ? 'ready' : 'idle',
  };
  emitTrendBoardChange();
}

// ---------------------------------------------------------------------------
// Live market trends snapshot client store (falls back to bundled snapshot)
// ---------------------------------------------------------------------------

let liveMarketTrendsState: MarketTrendsSnapshot = bundledMarketTrendsSnapshot;
let marketTrendsNextFetchAt = 0;
let marketTrendsStoreEpoch = 0;
let marketTrendsSeededForTest = false;
let inflightMarketTrendsFetch: Promise<MarketTrendsSnapshot> | null = null;
const marketTrendsListeners = new Set<() => void>();

function emitMarketTrendsChange() {
  for (const listener of marketTrendsListeners) listener();
}

function subscribeMarketTrends(listener: () => void): () => void {
  marketTrendsListeners.add(listener);
  return () => {
    marketTrendsListeners.delete(listener);
  };
}

function getLiveMarketTrendsSnapshot(): MarketTrendsSnapshot {
  return liveMarketTrendsState;
}

export async function fetchLiveMarketTrendsSnapshot(
  endpointUrl = MARKET_TRENDS_FEED_ENDPOINT,
  fetcher: typeof fetch = getGameFetch()!,
): Promise<MarketTrendsSnapshot> {
  const isDefault = endpointUrl === MARKET_TRENDS_FEED_ENDPOINT && fetcher === getGameFetch();
  if (isDefault) {
    if (marketTrendsSeededForTest) return liveMarketTrendsState;
    if (marketTrendsNextFetchAt > 0 && Date.now() < marketTrendsNextFetchAt) {
      return liveMarketTrendsState;
    }
    if (inflightMarketTrendsFetch) return inflightMarketTrendsFetch;
  }
  if (!canFetchRelativeEndpoint(endpointUrl, fetcher)) {
    return liveMarketTrendsState;
  }

  const epoch = marketTrendsStoreEpoch;
  const task = (async () => {
    try {
      const response = await fetcher(endpointUrl, { headers: { Accept: 'application/json' } });
      if (!response.ok || response.status === 204) {
        if (isDefault && epoch === marketTrendsStoreEpoch) {
          marketTrendsNextFetchAt = Date.now() + CLIENT_FEED_RETRY_TTL_MS;
        }
        return liveMarketTrendsState;
      }
      const parsed = parseMarketTrendsSnapshot(await response.json());
      if (!parsed) {
        if (isDefault && epoch === marketTrendsStoreEpoch) {
          marketTrendsNextFetchAt = Date.now() + CLIENT_FEED_RETRY_TTL_MS;
        }
        return liveMarketTrendsState;
      }
      if (isDefault) {
        if (epoch !== marketTrendsStoreEpoch) return parsed;
        marketTrendsNextFetchAt = Date.now() + CLIENT_FEED_TTL_MS;
        liveMarketTrendsState = parsed;
        emitMarketTrendsChange();
      }
      return parsed;
    } catch {
      if (isDefault && epoch === marketTrendsStoreEpoch) {
        marketTrendsNextFetchAt = Date.now() + CLIENT_FEED_RETRY_TTL_MS;
      }
      return liveMarketTrendsState;
    }
  })();

  if (isDefault) {
    inflightMarketTrendsFetch = task;
    void task.finally(() => {
      if (inflightMarketTrendsFetch === task) inflightMarketTrendsFetch = null;
    });
  }
  return task;
}

export function useLiveMarketTrendsSnapshot(enabled = true): MarketTrendsSnapshot {
  const snapshot = useSyncExternalStore(
    subscribeMarketTrends,
    getLiveMarketTrendsSnapshot,
    getLiveMarketTrendsSnapshot,
  );
  useEffect(() => {
    if (!enabled) return;
    void fetchLiveMarketTrendsSnapshot();
  }, [enabled]);
  return snapshot;
}

export function seedLiveMarketTrendsSnapshotForTest(snapshot: MarketTrendsSnapshot | null): void {
  marketTrendsStoreEpoch += 1;
  marketTrendsSeededForTest = Boolean(snapshot);
  marketTrendsNextFetchAt = snapshot ? Date.now() + CLIENT_FEED_TTL_MS : 0;
  inflightMarketTrendsFetch = null;
  liveMarketTrendsState = snapshot ?? bundledMarketTrendsSnapshot;
  emitMarketTrendsChange();
}
