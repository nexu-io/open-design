// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { I18nProvider, languages, translate } from '../i18n/I18n';
import { SignInShowcase } from './SignInShowcase';
import { modelIcons } from './signInShowcaseImages';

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

it('styles the Wan mark as a glyph until its local tile artwork replaces it', () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(<I18nProvider initialLocale="en"><SignInShowcase /></I18nProvider>));
  const { src, fallback } = modelIcons.find(icon => icon.tile)!;
  const wan = [...host.querySelectorAll<HTMLImageElement>('.om-auth-models img')].find(image => image.getAttribute('src') === src)!;
  expect(wan.hasAttribute('data-tile-icon')).toBe(false);
  act(() => { wan.dispatchEvent(new Event('error')); });
  expect(wan.getAttribute('src')).toBe(fallback);
  expect(wan.hasAttribute('data-tile-icon')).toBe(true);
  act(() => root.unmount());
});
