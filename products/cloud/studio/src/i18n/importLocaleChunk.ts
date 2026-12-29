import type { Message, NonEnglishLocale } from './manifest';

export async function importLocaleChunk(locale: NonEnglishLocale): Promise<Readonly<Record<string, Message>>> {
  switch (locale) {
    case 'zh-CN': return (await import('virtual:openmotion-i18n/locale/zh-CN/core')).default;
    case 'ja': return (await import('virtual:openmotion-i18n/locale/ja/core')).default;
    case 'ko': return (await import('virtual:openmotion-i18n/locale/ko/core')).default;
    case 'de': return (await import('virtual:openmotion-i18n/locale/de/core')).default;
    case 'fr': return (await import('virtual:openmotion-i18n/locale/fr/core')).default;
    case 'ru': return (await import('virtual:openmotion-i18n/locale/ru/core')).default;
    case 'es': return (await import('virtual:openmotion-i18n/locale/es/core')).default;
    case 'pt-BR': return (await import('virtual:openmotion-i18n/locale/pt-BR/core')).default;
    case 'it': return (await import('virtual:openmotion-i18n/locale/it/core')).default;
    case 'tr': return (await import('virtual:openmotion-i18n/locale/tr/core')).default;
  }
}
