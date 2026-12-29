import { expect, it } from 'vitest';
import { loadStudioProviders, studioProviders } from './studioProviders';
import { providerDisplayName, providerRank } from './imageMenuModels';

it('loads compatible presets only for local pickers and preserves built-in ordering', async () => {
  await loadStudioProviders(true);
  const rank = providerRank('fal');
  expect(studioProviders().some(provider => provider.integration === 'compatible')).toBe(false);
  expect(providerDisplayName('opendesign')).toBe('OpenDesign Cloud');
  await loadStudioProviders(false);
  expect(providerDisplayName('cherryin')).toBe('CherryIN');
  expect(providerRank('fal')).toBe(rank);
  expect(providerRank('cherryin')).toBeLessThan(providerRank('silicon'));
});
