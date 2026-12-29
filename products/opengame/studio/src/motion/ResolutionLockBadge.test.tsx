import { describe, expect, it } from 'vitest';
import { isResolutionLockedForComposer, normalizeBareModelId } from './ResolutionLockBadge';
import type { CloudAccountSummary } from './AccountSettings';

function signedInAccount(plan: string): CloudAccountSummary {
  return { state: 'signed-in', plan, billingUnavailable: false } as CloudAccountSummary;
}

describe('ResolutionLockBadge resolution cap rules', () => {
  it('strips provider prefixes when normalizing bare model IDs', () => {
    expect(normalizeBareModelId('account:gpt-image-2')).toBe('gpt-image-2');
    expect(normalizeBareModelId('opendesign:gpt-image-2.0')).toBe('gpt-image-2.0');
    expect(normalizeBareModelId('gpt-image-2')).toBe('gpt-image-2');
    expect(normalizeBareModelId(undefined)).toBeUndefined();
  });

  it('allows 2K and locks 4K for Plus users on account:gpt-image-2', () => {
    const plus = signedInAccount('plus');
    expect(isResolutionLockedForComposer('1k', 'image', plus, 'account:gpt-image-2', 'plus', false, true)).toBe(false);
    expect(isResolutionLockedForComposer('2k', 'image', plus, 'account:gpt-image-2', 'plus', false, true)).toBe(false);
    expect(isResolutionLockedForComposer('4k', 'image', plus, 'account:gpt-image-2', 'plus', false, true)).toBe(true);
    expect(isResolutionLockedForComposer('2k', 'image', null, 'gpt-image-2', 'plus', false, true)).toBe(false);
    expect(isResolutionLockedForComposer('4k', 'image', null, 'gpt-image-2', 'plus', false, true)).toBe(true);
  });

  it('locks 2K and 4K for Plus users on other image models, and respects Pro/Max/video caps', () => {
    const plus = signedInAccount('plus');
    const pro = signedInAccount('pro');
    const max = signedInAccount('max');
    const free = signedInAccount('free');

    expect(isResolutionLockedForComposer('1k', 'image', plus, 'account:seedream-5.5', 'plus', false, true)).toBe(false);
    expect(isResolutionLockedForComposer('2k', 'image', plus, 'account:seedream-5.5', 'plus', false, true)).toBe(true);
    expect(isResolutionLockedForComposer('4k', 'image', plus, 'account:seedream-5.5', 'plus', false, true)).toBe(true);

    expect(isResolutionLockedForComposer('2k', 'image', pro, 'account:seedream-5.5', 'pro', false, false)).toBe(false);
    expect(isResolutionLockedForComposer('4k', 'image', pro, 'account:seedream-5.5', 'pro', false, false)).toBe(true);

    expect(isResolutionLockedForComposer('4k', 'image', max, 'account:seedream-5.5', 'max', false, false)).toBe(false);
    expect(isResolutionLockedForComposer('2k', 'image', free, 'account:gpt-image-2', 'free', false, true)).toBe(true);
    expect(isResolutionLockedForComposer('2k', 'video', plus, 'account:seedance-2', 'plus', false, true)).toBe(true);
  });
});
