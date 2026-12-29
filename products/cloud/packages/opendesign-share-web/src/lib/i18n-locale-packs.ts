export const supportedLocales = [
  'zh-CN',
  'en-US',
  'zh-TW',
  'pt',
  'es',
  'ru',
  'fr',
  'ko',
  'de',
  'ja',
] as const;

export type Locale = (typeof supportedLocales)[number];
export type LocalePack = Record<string, string>;
