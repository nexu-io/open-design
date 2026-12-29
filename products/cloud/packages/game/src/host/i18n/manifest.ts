import { metadata } from 'virtual:game-locale/catalog';
import type { Locale } from '../../../../../studio/src/i18n/manifest.ts';

export const { languages, NON_ENGLISH_LOCALES, I18N_NAMESPACES } = metadata;
export const isLocale = (value: unknown): value is Locale => languages.some(language => language.locale === value);
