import test from 'node:test';
import assert from 'node:assert/strict';
import { createPublicBase } from '../../../shared/public-base.ts';
import { tvPublicHost, tvPublicHref, tvRoute } from '../../../shared/tv-route.ts';
import { buildWorkspacePath, buildTemplatePreviewPath, HOME_TAB_PATHS } from '../web/src/router/paths.ts';

const mount = '/opentv-app';
const host = '/studios/tv';
const routes = {
  'project card': buildWorkspacePath('p'),
  'recent project': buildWorkspacePath('recent'),
  'adaptation source': '/remake?session=s%26x&run=r',
  'project tab': buildWorkspacePath('p', 'canvas', 'c'),
  'workspace storyboard': buildWorkspacePath('p', 'storyboard', 'c') + '?from=remake&session=s&run=r',
  'interactive story': buildWorkspacePath('p', 'interactive', 'c') + '?story=story_01&mode=play',
  'template preview': buildTemplatePreviewPath('t'),
  'copied template': '/featured?template=%E6%A8%A1%E6%9D%BF%2B%26%3F',
  'plugin skills': '/skills',
  'not found recovery': '/projects',
  ...HOME_TAB_PATHS,
};
for (const [name, path] of Object.entries(routes)) {
  test(name + ' exposes a public href and preserves its target under both direct and merged hosts', () => {
    const mergedBase = createPublicBase({
      origin: 'https://open-design.ai',
      pagePrefix: '/studio',
      apiPrefix: '/studio',
      authPrefix: '/studio',
      assetPrefix: '/studio',
    })!;
    assert.equal(tvPublicHost(null), '/studios/tv');
    assert.equal(tvPublicHost(mergedBase), '/studio/tv/');

    for (const [prefix, resolvedHost] of [['', tvPublicHost(null)], ['/studio', tvPublicHost(mergedBase)]] as const) {
      const href = tvPublicHref(prefix + mount + path, prefix + mount, resolvedHost);
      const hostBase = resolvedHost.endsWith('/') ? resolvedHost.slice(0, -1) : resolvedHost;
      const expected = path === '/' ? resolvedHost : hostBase + path;
      assert.equal(href, expected);
      assert.ok(!href.includes('//'), `unexpected double slash in ${href}`);
      assert.equal(tvRoute(href.slice(hostBase.length) || '/').path, path);
    }
  });
}

test('legacy links drop host controls and never interpret a destination as a redirect', () => {
  const controls = 'workspaceId=other&effectiveWriteAccess=writable&cloud=1&embed=studio&pane=1&theme=light&locale=en&returnTo=https://example.test';
  assert.equal(tvPublicHref(mount + '?' + controls, mount, host), host);
  assert.equal(tvPublicHref(mount + '/featured?template=t&' + controls, mount, host), host + '/featured?template=t');
  assert.equal(tvPublicHref(mount + '//example.test', mount, host), host);
  for (const path of ['/projects/p', '/opentv-app2', '/studios/tv', '/api/export', '/share/story']) {
    assert.equal(tvPublicHref(path, mount, host), path);
  }
});

test('interactive links validate story and mode before publishing or reporting the route', () => {
  const path = '/projects/p/interactive/c';
  for (const [query, expected] of [
    ['?story=ab&mode=unknown', ''],
    ['?story=bad%2Fid&mode=SPLIT', '?mode=split'],
    ['?story=story_01&mode=EDIT&workspaceId=other', '?story=story_01&mode=edit'],
  ]) {
    assert.equal(tvRoute(path + query).path, path + expected);
    assert.equal(tvPublicHref(mount + path + query, mount, host), host + path + expected);
  }
});
