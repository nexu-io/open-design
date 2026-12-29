// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { I18nProvider, languages, translate } from '../i18n/I18n';
import { SignInShowcase } from './SignInShowcase';

it('renders the collage labels in order in every supported language', () => {
  const labels = ['Remix Viral Videos', 'Brand Ads', 'AAA Worlds', 'Hit Games', 'UI Systems', 'Prototypes', 'Generate Images'];
  for (const { locale } of languages) {
    const root = document.createElement('div');
    root.innerHTML = renderToStaticMarkup(<I18nProvider initialLocale={locale}><SignInShowcase /></I18nProvider>);
    const actual = Array.from(root.querySelectorAll('.om-auth-tile span'), span => span.textContent);
    const expected = labels.map(label => translate(locale, label));
    expect(actual, locale).toEqual(expected);
    if (locale !== 'en') expect(actual.some((label, index) => label === labels[index])).toBe(false);
  }
});
