import { getTranslations, type TranslationDict } from '../i18n';
import { useAppStore } from './useAppStore';

export function useI18n(): TranslationDict {
  const locale = useAppStore((s) => s.locale);
  return getTranslations(locale);
}
