// Earnings news shown in a game's info card: public, sourced reports of who earned how much with this game
// (or the same gameplay). Every item carries a source link; items without one, or not checked against the
// source, are never shown. Sample items are placeholders for the future OpenGame creator cases and only
// appear when the page is opened with ?earnings=sample.
//
// TODO(backend): serve these from `GET /motion-api/games/:id/earnings` so operations can add, verify and
// retire items without a Studio release. Until then the bundled list below is the whole data source.
import type { GameCard } from '../../../../shared/game-contract';
import earningsData from './game-earnings.json';

export type GameEarningRelation = 'original' | 'similar' | 'opengame';
export type GameEarningSourceType = 'primary' | 'reported' | 'estimate';
export type GameEarningQualifier = 'exact' | 'about' | 'over' | 'per_day' | 'per_month' | 'per_year';

/** One news item. Field names match the planned API response. */
export type GameEarningItem = {
  id: string;
  gameId: string;
  /** original: this game's original; similar: the same gameplay; opengame: a game made with OpenGame. */
  relation: GameEarningRelation;
  /** The person or team who earned the money, as named by the source. */
  entity: string;
  amount: number;
  /** ISO 4217 code. */
  currency: string;
  qualifier: GameEarningQualifier;
  /** The period the amount covers, in the source's terms (for example "first 90 days"). */
  period: { en: string; 'zh-CN': string };
  /** When the source was published (YYYY-MM-DD). */
  publishedAt: string;
  platform: string;
  sourceUrl: string;
  sourceName: string;
  sourceType: GameEarningSourceType;
  /** True only after someone read the source and confirmed the amount, entity and date. */
  verified: boolean;
  headline: { en: string; 'zh-CN': string };
  /** Placeholder content that must never be read as a real result. */
  sample?: boolean;
};

const items = earningsData as GameEarningItem[];

/** Whether an item may be shown: it needs a link, and real items need a confirmed source. */
export function isDisplayableEarning(item: GameEarningItem): boolean {
  if (!/^https:\/\//.test(item.sourceUrl)) return false;
  return item.sample === true || item.verified === true;
}

export function sampleEarningsEnabled(search = typeof location === 'undefined' ? '' : location.search): boolean {
  return new URLSearchParams(search).get('earnings') === 'sample';
}

const SAMPLE_ITEM: Omit<GameEarningItem, 'id' | 'gameId'> = {
  relation: 'opengame',
  entity: 'Sample creator',
  amount: 100_000,
  currency: 'USD',
  qualifier: 'over',
  period: { en: 'sample period', 'zh-CN': '示例时间段' },
  publishedAt: '2026-11-30',
  platform: 'WeChat Mini Game',
  sourceUrl: 'https://github.com/nexu-io/opengame',
  sourceName: 'Sample data',
  sourceType: 'primary',
  verified: false,
  headline: {
    en: 'Sample: a creator remixed this game and earned $100K+',
    'zh-CN': '示例：有创作者做了同款，赚到 10 万美元以上',
  },
  sample: true,
};

/** Items for one game, newest first; sorted real items before the optional sample. */
export function earningsForGame(game: Pick<GameCard, 'id'>, options: { sample?: boolean } = {}): GameEarningItem[] {
  const real = items
    .filter(item => item.gameId === game.id && !item.sample && isDisplayableEarning(item))
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  if (!options.sample) return real;
  return [...real, { ...SAMPLE_ITEM, id: `sample-${game.id}`.slice(0, 120), gameId: game.id }];
}

/** A compact amount in the item's own currency, such as "$50K" or "US$5万". */
export function formatEarningAmount(item: Pick<GameEarningItem, 'amount' | 'currency'>, locale: string): string {
  return new Intl.NumberFormat(locale === 'zh-CN' ? 'zh-CN' : 'en-US', {
    style: 'currency', currency: item.currency, notation: 'compact', maximumFractionDigits: 1,
  }).format(item.amount);
}
