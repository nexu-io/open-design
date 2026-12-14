import { describe, expect, it } from 'vitest';
import { LOCALES } from '../../src/i18n/types';
import { communityForLocale } from '../../src/lib/community-links';

describe('community destinations', () => {
  it.each(LOCALES)('routes the %s UI to Discord', (locale) => {
    expect(communityForLocale(locale)).toEqual({
      platform: 'discord',
      href: 'https://discord.gg/mHAjSMV6gz',
    });
  });
});
