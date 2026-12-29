import type { CinemaTemplate } from '../motion/cinemaTemplates';
import type { CuratedAdTemplate } from './curatedAdTemplates';
import { curatedAdTemplates } from './curatedAdTemplates';
import { curatedAdTemplatesExtra } from './curatedAdTemplatesExtra';
import { curatedConversionTemplates } from './curatedConversionTemplates';
import {
  flagshipSuiteTemplates,
  S_TIER_ORDER_INDEX,
  S_TIER_STAGE_BY_ID,
  SQUARE_CURATED_SUITE_IDS,
  WIDE_CURATED_SUITE_IDS,
} from './sTierAdTemplates';
import { marketplaceImageTemplates } from './marketplaceImageTemplates';
import { TIKTOK_UGC_VIDEO_IDS, tiktokUgcVideoTemplates } from './tiktokUgcVideoTemplates';

export type AdsCollectionTabId = 'all' | 'product' | 'landing' | 'ugc' | 'tiktok' | 'promo';

export type CollectionTab = {
  id: AdsCollectionTabId;
  labelKey: string;
};

export const COLLECTION_TABS: readonly CollectionTab[] = [
  { id: 'all', labelKey: 'All' },
  { id: 'ugc', labelKey: 'UGC' },
  { id: 'tiktok', labelKey: 'TikTok' },
  { id: 'product', labelKey: 'Product Shot' },
  { id: 'landing', labelKey: 'Landing & PDP' },
  { id: 'promo', labelKey: 'Promo Ads' },
];

const MODERN_LEGACY_BOOST_IDS = new Set([
  'trend-cyber-sunglasses',
  'trend-te-pocket-synth',
  'trend-chrome-earbuds',
  'trend-glacier-sneaker',
  'trend-foam-cloud',
  'trend-seoul-cushion',
  'trend-jelly-lamp',
  'trend-silk-wind',
  'trend-matcha-cloud',
  'trend-melting-cacao',
  'trend-keycap-macro',
  'trend-gorpcore-shell',
  'trend-glass-smartwatch',
  'trend-trail-pack',
  'trend-ski-goggles',
]);

const DATED_LEGACY_DEMOTE_IDS = new Set([
  'curated-s-lamp-page',
  'suite-solis-page',
  'curated-s-coffee-page',
  'suite-biome-page',
  'suite-aura-page',
  'conv-offer-skincare',
  'conv-offer-perfume',
  'conv-proof-blanket',
  'trend-spatial-glass-ui',
  'suite-solis-detail',
  'suite-biome-detail',
  'curated-s-candle-trio',
  'curated-s-fragrance-duo',
  'curated-noir-gift',
  'curated-s-eyewear-case',
  'curated-s-peptide-cream',
]);

function legacyFreshnessRank(id: string): number {
  if (MODERN_LEGACY_BOOST_IDS.has(id)) return 0;
  if (DATED_LEGACY_DEMOTE_IDS.has(id)) return 2;
  return 1;
}

export const sTierCuratedPool: readonly CuratedAdTemplate[] = [
  ...flagshipSuiteTemplates,
  ...curatedConversionTemplates,
  ...curatedAdTemplatesExtra,
  ...curatedAdTemplates,
]
  .filter(item => S_TIER_STAGE_BY_ID.has(item.id))
  .sort((a, b) => {
    const rankDiff = legacyFreshnessRank(a.id) - legacyFreshnessRank(b.id);
    if (rankDiff !== 0) return rankDiff;
    return (S_TIER_ORDER_INDEX.get(a.id) ?? 999) - (S_TIER_ORDER_INDEX.get(b.id) ?? 999);
  });

export const CURATED_SQUARE_IDS = new Set([
  'curated-ambre-perfume',
  'curated-kaze-tea',
  'curated-lumen-audio',
  'curated-atelier-gift',
  'trend-chrome-earbuds',
  'trend-te-pocket-synth',
  'trend-glass-smartwatch',
  'trend-keycap-macro',
  'trend-glazed-serum',
  'trend-butter-blush',
  'trend-ceramic-home',
  'trend-puffer-bag',
  'trend-jelly-lamp',
  'trend-pastel-tumbler',
]);

export const CURATED_MOBILE_TALL_IDS = new Set([
  'curated-sola-ugc',
  'curated-mia-podcast',
  'trend-mirror-lip-ugc',
  'trend-car-golden-ugc',
  'trend-unboxing-pov',
  'trend-gym-bottle-ugc',
  'trend-desk-pov-reel',
  'trend-street-interview',
  'trend-founder-warehouse',
  'trend-tech-reviewer',
]);

const CURATED_LANDING_IDS = new Set([
  'curated-s-lamp-page',
  'suite-solis-page',
  'curated-s-coffee-page',
  'suite-biome-page',
  'suite-aura-page',
  'trend-spatial-glass-ui',
  'curated-s-perfume-film',
  'curated-s-speaker-film',
  'curated-s-eyewear-film',
  'suite-aura-film',
  'suite-solis-film',
  'suite-biome-film',
]);

const CURATED_UGC_IDS = new Set([
  'trend-unboxing-pov',
  'trend-gym-bottle-ugc',
  'trend-mirror-lip-ugc',
  'curated-s-espresso-pour',
  'curated-s-pour-over',
  'curated-s-pet-carry',
  'conv-proof-blanket',
]);

const CURATED_TIKTOK_IDS = new Set([
  'trend-desk-pov-reel',
  'trend-giant-bag-paris',
  'trend-tokyo-trench',
  'curated-s-linen-editorial',
  'curated-s-court-tote',
  'trend-camp-mug',
  'trend-gorpcore-shell',
]);

const CURATED_PROMO_IDS = new Set([
  'conv-offer-skincare',
  'conv-offer-perfume',
  'curated-s-candle-trio',
  'curated-s-matcha-kit',
  'curated-s-fragrance-duo',
  'curated-s-eyewear-case',
  'curated-s-aluminum-luggage',
  'curated-northline-bag',
  'curated-noir-gift',
  'trend-neo-chinese-tea',
  'trend-glacier-sneaker',
  'trend-cyber-sunglasses',
  'trend-silk-wind',
  'trend-trail-pack',
  'trend-matcha-cloud',
]);

export function classifyCuratedFormatTab(item: CuratedAdTemplate): Exclude<AdsCollectionTabId, 'all'> {
  if (item.ugcTrack === 'ugc' || CURATED_UGC_IDS.has(item.id)) return 'ugc';
  if (item.ugcTrack === 'tiktok' || CURATED_TIKTOK_IDS.has(item.id)) return 'tiktok';
  if (CURATED_LANDING_IDS.has(item.id)) return 'landing';
  if (CURATED_PROMO_IDS.has(item.id)) return 'promo';
  return 'product';
}

export function resolveCuratedTemplateTrackingModality(
  item: CuratedAdTemplate & { formatTab?: string },
): 'image' | 'video' | 'landing' {
  if (item.createModality === 'video' || Boolean(item.previewVideo)) return 'video';
  if (item.formatTab === 'landing' || classifyCuratedFormatTab(item) === 'landing') return 'landing';
  return 'image';
}

export const PRODUCT_CINEMA_IDS = new Set([
  'product-window-light-push-in',
  'product-light-reveal',
]);

export type TemplateFormatSpec = {
  id: 'desktop-16-9' | 'desktop-4-3' | 'square-1-1' | 'mobile-3-4' | 'mobile-9-16';
  aspectNum: number;
  cssAspect: string;
  ratio: '16:9' | '4:3' | '1:1' | '3:4' | '9:16';
  tagEn: string;
  isWide: boolean;
};

const FORMAT_SPECS: Record<TemplateFormatSpec['id'], TemplateFormatSpec> = {
  'desktop-16-9': {
    id: 'desktop-16-9',
    aspectNum: 16 / 9,
    cssAspect: '16 / 9',
    ratio: '16:9',
    tagEn: 'Web 16:9',
    isWide: true,
  },
  'desktop-4-3': {
    id: 'desktop-4-3',
    aspectNum: 4 / 3,
    cssAspect: '4 / 3',
    ratio: '4:3',
    tagEn: 'Web 4:3',
    isWide: true,
  },
  'square-1-1': {
    id: 'square-1-1',
    aspectNum: 1,
    cssAspect: '1 / 1',
    ratio: '1:1',
    tagEn: '1:1 Square',
    isWide: false,
  },
  'mobile-3-4': {
    id: 'mobile-3-4',
    aspectNum: 3 / 4,
    cssAspect: '3 / 4',
    ratio: '3:4',
    tagEn: 'Mobile 3:4',
    isWide: false,
  },
  'mobile-9-16': {
    id: 'mobile-9-16',
    aspectNum: 9 / 16,
    cssAspect: '9 / 16',
    ratio: '9:16',
    tagEn: 'Mobile 9:16',
    isWide: false,
  },
};

export type UnifiedCollectionItem =
  | {
      key: string;
      kind: 'curated';
      badgeEn: string;
      curated: CuratedAdTemplate;
    }
  | {
      key: string;
      kind: 'cinema';
      badgeEn: string;
      cinema: CinemaTemplate;
    };

export type FormattedItem = {
  item: UnifiedCollectionItem;
  format: TemplateFormatSpec;
};

export type JustifiedRow = {
  entries: FormattedItem[];
  ratioSum: number;
  trailingSpacer: number;
};

export function resolveItemFormat(item: UnifiedCollectionItem): TemplateFormatSpec {
  if (item.kind === 'cinema') {
    return item.cinema.aspect === '9:16'
      ? FORMAT_SPECS['mobile-9-16']
      : FORMAT_SPECS['desktop-16-9'];
  }
  if (WIDE_CURATED_SUITE_IDS.has(item.curated.id) || item.curated.aspect === '16:9') {
    return FORMAT_SPECS['desktop-16-9'];
  }
  if (CURATED_SQUARE_IDS.has(item.curated.id) || SQUARE_CURATED_SUITE_IDS.has(item.curated.id) || item.curated.aspect === '1:1') {
    return FORMAT_SPECS['square-1-1'];
  }
  if (CURATED_MOBILE_TALL_IDS.has(item.curated.id) || TIKTOK_UGC_VIDEO_IDS.has(item.curated.id) || item.curated.aspect === '9:16') {
    return FORMAT_SPECS['mobile-9-16'];
  }
  return FORMAT_SPECS['mobile-3-4'];
}

const TARGET_ROW_RATIO_SUM = 3.55;

export function chunkIntoJustifiedRows(entries: readonly FormattedItem[]): JustifiedRow[] {
  const rows: JustifiedRow[] = [];
  let current: FormattedItem[] = [];
  let sum = 0;

  for (const entry of entries) {
    const nextSum = sum + entry.format.aspectNum;
    const shouldBreakBefore =
      current.length >= 2 &&
      (current.length >= 5 ||
        (sum >= 2.75 && Math.abs(nextSum - TARGET_ROW_RATIO_SUM) > Math.abs(sum - TARGET_ROW_RATIO_SUM)));

    if (shouldBreakBefore) {
      rows.push({ entries: current, ratioSum: sum, trailingSpacer: 0 });
      current = [entry];
      sum = entry.format.aspectNum;
      continue;
    }

    current.push(entry);
    sum = nextSum;

    if (sum >= TARGET_ROW_RATIO_SUM || current.length >= 5) {
      rows.push({ entries: current, ratioSum: sum, trailingSpacer: 0 });
      current = [];
      sum = 0;
    }
  }

  if (current.length > 0) {
    const trailingSpacer = sum < TARGET_ROW_RATIO_SUM * 0.78 ? TARGET_ROW_RATIO_SUM - sum : 0;
    rows.push({ entries: current, ratioSum: sum, trailingSpacer });
  }

  return rows;
}

export function interleaveMixedFormats(
  primary: readonly UnifiedCollectionItem[],
  wideAndMulti: readonly UnifiedCollectionItem[],
  squarePool: readonly UnifiedCollectionItem[],
  mobilePool: readonly UnifiedCollectionItem[],
): UnifiedCollectionItem[] {
  const out: UnifiedCollectionItem[] = [];
  const seen = new Set<string>();
  const push = (item?: UnifiedCollectionItem) => {
    if (!item || seen.has(item.key)) return;
    seen.add(item.key);
    out.push(item);
  };

  let pIdx = 0;
  let wIdx = 0;
  let sIdx = 0;
  let mIdx = 0;

  const take = (arr: readonly UnifiedCollectionItem[], getIdx: () => number, setIdx: (v: number) => void) => {
    while (getIdx() < arr.length) {
      const candidate = arr[getIdx()];
      setIdx(getIdx() + 1);
      if (!seen.has(candidate.key)) {
        seen.add(candidate.key);
        out.push(candidate);
        return true;
      }
    }
    return false;
  };

  for (let cycle = 0; cycle < 6; cycle += 1) {
    if (cycle % 2 === 0) {
      take(primary, () => pIdx, v => { pIdx = v; });
      take(primary, () => pIdx, v => { pIdx = v; });
      take(wideAndMulti, () => wIdx, v => { wIdx = v; });
    } else {
      take(wideAndMulti, () => wIdx, v => { wIdx = v; });
      take(squarePool, () => sIdx, v => { sIdx = v; });
      take(mobilePool, () => mIdx, v => { mIdx = v; });
    }
    take(primary, () => pIdx, v => { pIdx = v; });
  }

  for (const item of primary) push(item);
  for (const item of wideAndMulti) push(item);
  for (const item of squarePool) push(item);
  for (const item of mobilePool) push(item);

  return out;
}

const ALL_CURATED_AD_TEMPLATES_BY_ID: ReadonlyMap<string, CuratedAdTemplate> = new Map(
  [
    ...tiktokUgcVideoTemplates,
    ...marketplaceImageTemplates,
    ...flagshipSuiteTemplates,
    ...curatedConversionTemplates,
    ...curatedAdTemplatesExtra,
    ...curatedAdTemplates,
  ].map(item => [item.id, item] as const),
);

export function findCuratedAdTemplateById(id: string | null | undefined): CuratedAdTemplate | null {
  if (!id) return null;
  return ALL_CURATED_AD_TEMPLATES_BY_ID.get(id) ?? null;
}
