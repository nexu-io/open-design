// @vitest-environment happy-dom
import { createMemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { createPublicBase, renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';
import { apiUrl } from '../../../shared/api-paths';
import { isNotFoundSpaPath, isSpaRoutePath } from '../../../shared/spa-routes';
import { createAppRouteObjects } from './createAppRouter';

afterEach(() => {
  vi.unstubAllGlobals();
  document.head.querySelector('meta[name="od-public-base"]')?.remove();
  resetPublicBaseCache();
});

const tracking = '&tracking_context=11111111-1111-4111-8111-111111111111';
const motionFlags = '&hostChrome=1&embed=1&sidebar=0&conversation=0' + tracking;
const gameFlags = '&hostChrome=1&embed=0&sidebar=0&conversation=1' + tracking;

for (const basename of ['', '/studio']) {
  it.each([
    ['motion', 'openmotion-welcome', '/studios/motion?template=openmotion-welcome', '/templates/openmotion-welcome'],
    ['game', 'ace-archer-3d', '/studios/game?game=ace-archer-3d', '/games/ace-archer-3d/card'],
    ['motion', 'welcome', '/studios/motion?template=welcome' + motionFlags, '/templates/welcome', motionFlags],
    ['game', 'demo', '/studios/game?game=demo' + gameFlags, '/games/demo/card', gameFlags],
    ['motion', 'example', '/studios/motion?template=example&hostChrome=1', '/templates/example', '&tracking_context=invalid&hostChrome=1'],
    ['motion', 'missing', '/404', '/templates/missing'],
    ['other', 'demo', '/404', null],
    ['game', '', '/404', null],
    ['motion', '  ', '/404', null],
    ['motion', '../demo', '/404', null],
  ])(`${basename}/open resolves %s template "%s" once`, async (type, slug, href, endpoint, flags = '') => {
    const search = '?type=' + type + (slug ? '&slug=' + encodeURIComponent(slug) : '') + flags
      + (flags ? '&template=other&game=other&session=private&unexpected=drop' : '');
    expect(isSpaRoutePath('/open')).toBe(true);
    expect(isNotFoundSpaPath('/open', search)).toBe(!endpoint);
    expect(isNotFoundSpaPath('/open/extra', search)).toBe(true);
    if (basename) {
      const base = createPublicBase({
        origin: location.origin, pagePrefix: basename, apiPrefix: basename, authPrefix: basename, assetPrefix: basename,
      })!;
      document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta(base));
      resetPublicBaseCache();
    }
    const fetcher = vi.fn(async () => Response.json({ id: slug }, { status: slug === 'missing' ? 404 : 200 }));
    vi.stubGlobal('fetch', fetcher);
    const router = createMemoryRouter(createAppRouteObjects(null), {
      basename: basename || '/',
      initialEntries: [basename + '/open' + search],
    });
    try {
      await vi.waitFor(() => expect(router.state.initialized).toBe(true), { timeout: 4000 });
      const { pathname, search: query } = router.state.location;
      const expected = basename ? href!.replace('/studios/game?', '/game/?').replace('/studios/motion?', '/motion/?') : href;
      expect(pathname + query).toBe(basename + expected);
      expect(router.state.historyAction).toBe('REPLACE');
      expect(fetcher).toHaveBeenCalledTimes(endpoint ? 1 : 0);
      if (endpoint) expect(fetcher).toHaveBeenCalledWith(apiUrl(endpoint), expect.anything());
    } finally {
      router.dispose();
    }
  });
}
