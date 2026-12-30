import { expect, it } from 'vitest';
import { translate, type Locale, type Translate } from '../../i18n/messages';
import { HtmlCommunityApiError, htmlPublicationError } from './htmlCommunityClient';

const locales: Locale[] = ['zh-CN', 'ja', 'ko', 'fr', 'de', 'es', 'it', 'pt-BR', 'ru', 'tr'];

it.each(locales)('formats the current publication limits in %s', locale => {
  const t: Translate = (message, values) => translate(locale, message, values);
  const en: Translate = (message, values) => translate('en', message, values);
  for (const [code, status, details, amount] of [
    ['PUBLIC_LINK_QUOTA_EXCEEDED', 402, { limit: 27 }, '27'],
    ['DAILY_DEPLOY_QUOTA_EXCEEDED', 429, { limit: 12 }, '12'],
    ['BUNDLE_TOO_LARGE', 413, { maxBundleBytes: 18 * 1024 * 1024 }, '18'],
    ['PAYLOAD_TOO_LARGE', 413, {}, ''],
  ] as const) {
    const error = new HtmlCommunityApiError('Server message', status, code, undefined, details);
    const message = htmlPublicationError(error, t, 'Fallback');
    expect(message).not.toBe(htmlPublicationError(error, en, 'Fallback'));
    expect(message).toContain(amount);
    expect(message).not.toMatch(/[{}]/);
  }
});
