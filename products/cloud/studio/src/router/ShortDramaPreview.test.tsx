// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it } from 'vitest';
import { renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';
import { ShortDramaPreview } from './ShortDramaPreview';

afterEach(() => {
  document.querySelector('meta[name="od-public-base"]')?.remove();
  resetPublicBaseCache();
});

it.each(['', '/studio', '/studio-assets/game/build'])('uses the preview asset prefix "%s"', assetPrefix => {
  if (assetPrefix) {
    document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta({
      origin: location.origin, pagePrefix: '/studio', apiPrefix: '/studio', authPrefix: '/studio', assetPrefix,
    }));
  }
  resetPublicBaseCache();
  const frame = renderToStaticMarkup(<ShortDramaPreview locale="en" title="Short Drama Studio" />);
  expect(frame).toContain('src="' + assetPrefix + '/short-drama-preview/index.html?lang=en"');
  expect(frame).toContain('sandbox="allow-scripts"');
});

it.each([
  ['zh-CN', 'zh'],
  ['en', 'en'],
  ['ja', 'en'],
] as const)('selects OpenTV copy for %s', (locale, language) => {
  const frame = renderToStaticMarkup(<ShortDramaPreview locale={locale} title="Short Drama Studio" />);
  expect(frame).toContain('/short-drama-preview/index.html?lang=' + language + '"');
});
