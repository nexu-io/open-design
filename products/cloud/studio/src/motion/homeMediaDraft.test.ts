import { expect, it } from 'vitest';
import type { AssetReferenceRole } from '../../../shared/asset-library';
import { asFramePair } from './homeMediaDraft';

function item(name: string, role?: AssetReferenceRole) {
  return { name, reference: { assetId: name, versionId: 'v1', role } };
}

it('assigns frame slots without changing the reference draft', () => {
  const input = [item('a', 'reference'), item('b', 'reference')];
  expect(asFramePair(input)).toEqual([item('a', 'first_frame'), item('b', 'last_frame')]);
  expect(input.map(row => row.reference.role)).toEqual(['reference', 'reference']);
});

it('preserves a lone end frame and respects explicit frame roles', () => {
  const end = item('b', 'last_frame');
  expect(asFramePair([end])).toEqual([end]);
  expect(asFramePair([end, item('a')])).toEqual([item('a', 'first_frame'), end]);
});

it('keeps extra references available for removal instead of discarding them', () => {
  const input = [item('a'), item('b'), item('c')];
  expect(asFramePair(input)).toEqual(input);
});
