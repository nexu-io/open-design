import { describe, expect, it } from 'vitest';
import earningsData from './game-earnings.json';
import { earningsForGame, formatEarningAmount, isDisplayableEarning, sampleEarningsEnabled, type GameEarningItem } from './gameEarnings';

const items = earningsData as GameEarningItem[];

describe('game earnings news', () => {
  it('ships only verified items with an https source and every required field', () => {
    const ids = new Set<string>();
    for (const item of items) {
      expect(item.verified, item.id).toBe(true);
      expect(item.sample, item.id).not.toBe(true);
      expect(item.sourceUrl, item.id).toMatch(/^https:\/\//);
      expect(item.id, item.id).toMatch(/^[a-z0-9-]{1,120}$/);
      expect(ids.has(item.id), item.id).toBe(false);
      ids.add(item.id);
      expect(item.amount, item.id).toBeGreaterThan(0);
      expect(item.currency, item.id).toMatch(/^[A-Z]{3}$/);
      expect(item.publishedAt, item.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      for (const text of [item.entity, item.platform, item.sourceName, item.headline.en, item.headline['zh-CN'], item.period.en, item.period['zh-CN']]) {
        expect(text.trim().length, item.id).toBeGreaterThan(0);
      }
    }
  });

  it('hides unverified or unsourced items and adds the sample only on request', () => {
    const base = { ...items[0], id: 'x', gameId: 'g' } as GameEarningItem;
    expect(isDisplayableEarning({ ...base, verified: true, sourceUrl: 'https://example.com' })).toBe(true);
    expect(isDisplayableEarning({ ...base, verified: false, sourceUrl: 'https://example.com' })).toBe(false);
    expect(isDisplayableEarning({ ...base, verified: true, sourceUrl: '' })).toBe(false);
    expect(earningsForGame({ id: 'no-such-game' })).toEqual([]);
    const withSample = earningsForGame({ id: 'no-such-game' }, { sample: true });
    expect(withSample).toHaveLength(1);
    expect(withSample[0]).toMatchObject({ sample: true, relation: 'opengame' });
    expect(sampleEarningsEnabled('?earnings=sample')).toBe(true);
    expect(sampleEarningsEnabled('?game=x')).toBe(false);
  });

  it('formats compact amounts in the item currency', () => {
    expect(formatEarningAmount({ amount: 50_000, currency: 'USD' }, 'en')).toBe('$50K');
  });
});
