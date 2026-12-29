// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { resetPublicBaseCache } from '../../../shared/public-base';
import { publicUrl } from '../utils/publicBase';
import './createAppRouter';

afterEach(() => {
  document.head.querySelectorAll('meta[name="od-public-base"]').forEach(node => node.remove());
  resetPublicBaseCache();
});

it('the router limits the merged-site page prefix to Studio routes', () => {
  document.head.insertAdjacentHTML('beforeend', `<meta name="od-public-base" content="/studio" data-origin="${location.origin}"`
    + ' data-api="/studio/_api/site" data-auth="/studio/_api/game" data-assets="/studio-assets/game/b1">');
  resetPublicBaseCache();
  expect(publicUrl('/explore')).toBe('/studio/explore');
  expect(publicUrl('/editor/p1')).toBe('/studio/editor/p1');
  expect(publicUrl('/studios/tv')).toBe('/studio/tv/');
  expect(publicUrl('/studios/tv/projects/p1/canvas/c1')).toBe('/studio/tv/projects/p1/canvas/c1');
  expect(publicUrl('/pricing')).toBe('/pricing');
  expect(publicUrl('/pricing/')).toBe('/pricing/');
  expect(publicUrl('/pricing/team')).toBe('/pricing/team');
  expect(publicUrl('/ja/pricing')).toBe('/ja/pricing');
  expect(publicUrl('/ja/pricing/team')).toBe('/ja/pricing/team');
  expect(publicUrl('/zh-cn/pricing')).toBe('/zh-cn/pricing');
  expect(publicUrl('/zh-cn/pricing/team')).toBe('/zh-cn/pricing/team');
  expect(publicUrl('/terms')).toBe('/terms');
  expect(publicUrl('/about/')).toBe('/about/');
});
