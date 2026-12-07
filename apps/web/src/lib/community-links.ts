import type { Locale } from '../i18n/types';

export const COMMUNITY_DISCORD_URL = 'https://discord.gg/mHAjSMV6gz';

const DISCORD_COMMUNITY = { platform: 'discord', href: COMMUNITY_DISCORD_URL } as const;

/** All UI locales route community entry points to Discord. */
export function communityForLocale(_locale: Locale) {
  return DISCORD_COMMUNITY;
}
