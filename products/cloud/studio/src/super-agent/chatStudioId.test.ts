import { expect, it } from 'vitest';
import {
  resolveMonetizationStudioId,
  resolvePickerStudioId,
  toV2MonetizationStudio,
} from './chatStudioId';

it.each([
  ['super_agent', null, 'chat'],
  ['game', 'game', 'game'],
  ['tv', 'tv', 'tv'],
  ['motion', 'motion', 'video'],
  ['design', 'design', 'design'],
  ['design', 'website', 'website'],
  ['design', 'deck', 'slides'],
  ['design', 'document', 'document'],
  ['design', 'image', 'image'],
  ['design', 'poster', 'poster'],
  ['motion', 'audio', 'audio'],
  ['motion', 'media', 'video'],
  ['super_agent', 'coding', 'coding'],
  ['super_agent', 'research', 'research'],
  ['super_agent', 'visualization', 'visualization'],
] as const)('attributes new and restored conversations to %s for mode %s', (studioId, mode, intent) => {
  expect(resolvePickerStudioId(mode)).toBe(studioId);
  expect(resolvePickerStudioId(null, { intent })).toBe(studioId);
});

it('uses the explicit route before restored workspace intent', () => {
  const chat = { projectKind: 'workspace', intent: 'document' } as const;
  expect(resolvePickerStudioId(null, chat)).toBe('design');
  expect(resolvePickerStudioId('media', chat)).toBe('motion');
});

it('attributes Ads / Marketing scenarios (including real ScenarioIds and categories) to ads while mapping cleanly to V2 motion studio', () => {
  expect(resolveMonetizationStudioId(null, { isAds: true })).toBe('ads');
  expect(resolveMonetizationStudioId(null, { scenarioId: 'black-friday' })).toBe('ads');
  expect(resolveMonetizationStudioId(null, { scenarioId: 'ai-influencer' })).toBe('ads');
  expect(resolveMonetizationStudioId(null, { scenarioId: 'motion-full-chain' })).toBe('ads');
  expect(resolveMonetizationStudioId(null, { scenarioId: 'design-full-chain' })).toBe('ads');
  expect(resolveMonetizationStudioId(null, { scenarioId: 'gemini-4-neon' })).toBe('ads');
  expect(resolveMonetizationStudioId(null, { scenarioCategory: 'campaign' })).toBe('ads');
  expect(resolveMonetizationStudioId(null, { scenarioId: 'product-ads-video' })).toBe('ads');
  expect(resolveMonetizationStudioId(null, { scenarioId: 'marketing-launch' })).toBe('ads');
  expect(resolveMonetizationStudioId({ intent: 'game' })).toBe('game');
  expect(toV2MonetizationStudio('ads')).toBe('marketing');
  expect(toV2MonetizationStudio('tv')).toBe('tv');
  expect(toV2MonetizationStudio('design')).toBe('design');
});
