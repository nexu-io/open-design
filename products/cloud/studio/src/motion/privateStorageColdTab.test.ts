// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { getPrivateStorageEpoch, isCurrentPrivateStorageEpoch } from './swrCache';

it('captures the persisted identity before the first operation in a cold tab', () => {
  localStorage.setItem('om:swr:v1:private-scope', 'old-user:old-workspace');
  const epoch = getPrivateStorageEpoch();
  localStorage.removeItem('om:swr:v1:private-scope');
  expect(isCurrentPrivateStorageEpoch(epoch)).toBe(false);
});
