import { describe, expect, it } from 'vitest';
import {
  YEAR_END_UNLIMITED_FLAGSHIP_COUNT,
  YEAR_END_UNLIMITED_MODELS,
  isUltraPlanTier,
  isYearEndUnlimitedModel,
  normalizePlanTier,
} from './yearEndFlagships';

describe('yearEndFlagships', () => {
  it('lists all 10 unlimited flagship models aligned with Pricing', () => {
    expect(YEAR_END_UNLIMITED_FLAGSHIP_COUNT).toBe(10);
    expect(YEAR_END_UNLIMITED_MODELS).toEqual([
      'Nano Banana 3',
      'Magi-2',
      'HappyWan',
      'GLM-5.4',
      'MiniMax M4',
      'Muse Ember 1.1',
      'DeepSeek V4.1 Flash',
      'DeepSeek V4.1 Flash Eco',
      'Seedream 5.5',
      'Seedream 5.0',
    ]);
  });

  it('matches all 10 unlimited models by id and display label', () => {
    const cases: Array<[string, string]> = [
      ['google/nano-banana-3', 'Nano Banana 3'],
      ['sand-ai/magi-2', 'Magi-2'],
      ['opendesign/happywan', 'HappyWan'],
      ['zhipu/glm-5.4', 'GLM-5.4'],
      ['minimax/minimax-m4', 'MiniMax M4'],
      ['muse/muse-ember-1.1', 'Muse Ember 1.1'],
      ['deepseek/deepseek-v4.1-flash', 'DeepSeek V4.1 Flash'],
      ['deepseek/deepseek-v4.1-flash-eco', 'DeepSeek V4.1 Flash Eco'],
      ['bytedance/seedream-5.5', 'Seedream 5.5'],
      ['bytedance/seedream-5.0', 'Seedream 5.0'],
    ];
    for (const [id, label] of cases) {
      expect(isYearEndUnlimitedModel(id), `id=${id}`).toBe(true);
      expect(isYearEndUnlimitedModel(undefined, label), `label=${label}`).toBe(true);
    }
    // Dash-separated pricing IDs also match
    for (const pricingId of [
      'nano-banana-3',
      'magi-2',
      'happywan',
      'glm-5-4',
      'minimax-m4',
      'muse-ember-1-1',
      'deepseek-v4-1-flash',
      'deepseek-v4-1-flash-eco',
      'seedream-5-5',
      'seedream-5-0',
    ]) {
      expect(isYearEndUnlimitedModel(pricingId), `pricingId=${pricingId}`).toBe(true);
    }
  });

  it('excludes models removed from or outside the 10-model unlimited roster', () => {
    for (const excluded of [
      'minimax-h3',
      'MiniMax H3',
      'gpt-image-2.6-flare',
      'GPT Image 2.6 Flare',
      'gpt-image-2.6-sunburst',
      'nano-banana-2',
      'deepseek-v4-flash',
      'deepseek-v4-pro',
      'muse-spark-1.3',
      'glm-5.3-flash',
      'minimax-m3.1-flash',
      'seedance-2.5',
      'wan-2.7',
    ]) {
      expect(isYearEndUnlimitedModel(excluded), `excluded=${excluded}`).toBe(false);
    }
  });

  it('normalizes credit-suffixed tier slugs like ultra_400 and max_200 (OPEND-8286)', () => {
    expect(normalizePlanTier('ultra_400')).toBe('ultra');
    expect(normalizePlanTier('ultra-400-annual')).toBe('ultra');
    expect(isUltraPlanTier('ultra_400')).toBe(true);
    expect(normalizePlanTier('max_200')).toBe('max');
    expect(normalizePlanTier('pro_100_monthly')).toBe('pro');
  });
});
