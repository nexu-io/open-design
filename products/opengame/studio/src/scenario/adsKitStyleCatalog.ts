import type { CuratedAdTemplate } from './curatedAdTemplates';

export type KitIndustryCategoryId =
  | 'all'
  | 'beauty'
  | 'tech'
  | 'food'
  | 'fashion';

export const KIT_INDUSTRY_OPTIONS: readonly {
  id: KitIndustryCategoryId;
  labelKey: string;
}[] = [
  { id: 'all', labelKey: 'All categories' },
  { id: 'beauty', labelKey: 'Beauty & Fragrance' },
  { id: 'tech', labelKey: 'Tech & Audio' },
  { id: 'food', labelKey: 'Food & Beverage' },
  { id: 'fashion', labelKey: 'Fashion & Gear' },
];

const INDUSTRY_BY_ID: Record<string, Exclude<KitIndustryCategoryId, 'all'>> = {
  'conv-offer-skincare': 'beauty',
  'suite-solis-page': 'beauty',
  'suite-solis-detail': 'beauty',
  'suite-solis-film': 'beauty',
  'curated-s-perfume-film': 'beauty',
  'curated-s-peptide-cream': 'beauty',
  'curated-s-fragrance-duo': 'beauty',
  'curated-ambre-perfume': 'beauty',
  'trend-glazed-serum': 'beauty',
  'trend-honey-oil-drip': 'beauty',
  'trend-butter-blush': 'beauty',
  'trend-mirror-lip-ugc': 'beauty',
  'trend-seoul-cushion': 'beauty',
  'trend-foam-cloud': 'beauty',
  'conv-offer-perfume': 'beauty',
  'curated-noir-gift': 'beauty',

  'curated-s-camera-macro': 'tech',
  'curated-s-smart-ring': 'tech',
  'curated-s-speaker-film': 'tech',
  'suite-aura-page': 'tech',
  'suite-aura-detail': 'tech',
  'suite-aura-film': 'tech',
  'trend-chrome-earbuds': 'tech',
  'trend-te-pocket-synth': 'tech',
  'trend-glass-smartwatch': 'tech',
  'trend-desk-pov-reel': 'tech',
  'trend-keycap-macro': 'tech',
  'trend-spatial-glass-ui': 'tech',

  'curated-s-lamp-page': 'tech',
  'curated-s-candle-trio': 'beauty',
  'suite-biome-page': 'beauty',
  'suite-biome-detail': 'beauty',
  'suite-biome-film': 'beauty',
  'trend-ceramic-home': 'beauty',
  'trend-gym-bottle-ugc': 'food',
  'trend-unboxing-pov': 'tech',
  'trend-jelly-lamp': 'tech',
  'conv-proof-blanket': 'fashion',
  'curated-s-titanium-flask': 'fashion',
  'curated-s-pet-carry': 'fashion',

  'curated-s-espresso-pour': 'food',
  'curated-s-coffee-page': 'food',
  'curated-s-matcha-kit': 'food',
  'curated-s-olive-oil': 'food',
  'curated-s-pour-over': 'food',
  'trend-neo-chinese-tea': 'food',
  'curated-kaze-tea': 'food',
  'trend-camp-mug': 'food',
  'trend-melting-cacao': 'food',
  'trend-matcha-cloud': 'food',

  'curated-s-aluminum-luggage': 'fashion',
  'curated-s-linen-editorial': 'fashion',
  'curated-s-eyewear-film': 'fashion',
  'curated-s-court-tote': 'fashion',
  'curated-s-eyewear-case': 'fashion',
  'curated-northline-bag': 'fashion',
  'trend-giant-bag-paris': 'fashion',
  'trend-tokyo-trench': 'fashion',
  'trend-glacier-sneaker': 'fashion',
  'trend-cyber-sunglasses': 'fashion',
  'trend-gorpcore-shell': 'fashion',
  'trend-silk-wind': 'fashion',
  'trend-ski-goggles': 'fashion',
  'trend-trail-pack': 'fashion',
};

export function classifyTemplateIndustry(item: CuratedAdTemplate): Exclude<KitIndustryCategoryId, 'all'> {
  const direct = INDUSTRY_BY_ID[item.id];
  if (direct) return direct;
  const hay = `${item.id} ${item.titleEn} ${item.subEn}`.toLowerCase();
  if (/perfume|serum|cream|lip|blush|skincare|fragrance|cleanser/.test(hay)) return 'beauty';
  if (/audio|speaker|camera|ring|watch|earbud|keyboard|synth|tech/.test(hay)) return 'tech';
  if (/coffee|espresso|matcha|tea|olive|cacao|chocolate/.test(hay)) return 'food';
  if (/bag|tote|linen|eyewear|sunglass|sneaker|luggage|trench|scarf|shell/.test(hay)) return 'fashion';
  return 'beauty';
}

/** Curated Kit-style titles for flagship openers so cards read as cohesive brand-kit directions, not single shots. */
const KIT_STYLE_TITLE_OVERRIDE: Record<string, string> = {
  'conv-offer-skincare': 'Warm Sand Gift Kit',
  'curated-s-camera-macro': 'Brushed Metal 3C Kit',
  'curated-s-lamp-page': 'Bauhaus Warm Light Kit',
  'curated-s-perfume-film': 'Basalt Noir Fragrance Kit',
  'curated-s-aluminum-luggage': 'Travertine Travel Kit',
  'curated-s-smart-ring': 'Titanium Wearable Kit',
  'curated-s-espresso-pour': 'Milanese Espresso Kit',
  'curated-s-speaker-film': 'Architectural Hi-Fi Kit',
  'curated-s-candle-trio': 'Travertine Candle Kit',
  'suite-aura-detail': 'Obsidian Audio Kit',
  'suite-solis-page': 'Sunlit Stone Skincare Kit',
  'curated-s-linen-editorial': 'Mediterranean Linen Kit',
  'curated-s-peptide-cream': 'Velvet Cream Texture Kit',
  'curated-s-coffee-page': 'Specialty Roastery Kit',
  'curated-s-matcha-kit': 'Ceremonial Matcha Kit',
  'curated-s-eyewear-film': 'Concrete Eyewear Kit',
  'curated-s-titanium-flask': 'Volcanic Slate Flask Kit',
  'curated-s-court-tote': 'Clay Court Club Kit',
  'curated-s-fragrance-duo': 'Day & Night Scent Kit',
};

function stripBrandPrefix(raw: string): string {
  const parts = raw.split(/\s*[·|]\s*/);
  if (parts.length >= 2) {
    const tail = parts.slice(1).join(' · ').trim();
    if (tail.length >= 4) return tail;
  }
  return raw.trim();
}

export function formatKitStyleTitle(item: CuratedAdTemplate, t: (key: string) => string): string {
  const overrideKey = KIT_STYLE_TITLE_OVERRIDE[item.id];
  if (overrideKey) return t(overrideKey);

  const translated = t(item.titleEn);
  if (translated !== item.titleEn) return translated;

  const base = stripBrandPrefix(item.titleEn);
  const cleanedEn = base
    .replace(/\b(16:9|DTC Hero Page|DTC Page|Launch Page|Film Still|Commercial Still|Still|Film|Page|Macro|Lookbook)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleanedEn) return `${base} Kit`;
  return /\bkit\b/i.test(cleanedEn) ? cleanedEn : `${cleanedEn} Kit`;
}
