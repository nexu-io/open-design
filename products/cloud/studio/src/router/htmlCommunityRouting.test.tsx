// @vitest-environment happy-dom
import { createMemoryRouter, matchRoutes } from 'react-router';
import { expect, it, vi } from 'vitest';
import { readWorkspacePage, workspacePageHref } from '../motion/workspacePageRouting';
import { createAppRouteObjects } from './createAppRouter';

it.each([
  [true, true], [false, false], [undefined, false],
] as const)('matches direct community destinations when enabled is %s', (setting, enabled) => {
  const runtime = document.createElement('meta');
  runtime.content = 'cloud-diskless';
  if (setting === false) runtime.dataset.htmlCommunityDisabled = '1';
  vi.stubEnv('HTML_COMMUNITY_ENABLED', setting === undefined ? undefined : String(!setting));
  if (setting !== undefined) document.head.append(runtime);
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  try {
    const routes = createAppRouteObjects(null);
    for (const path of ['/html-explore/tag/webgl', '/zh/html-explore/tag/webgl', '/html/tag/webgl', '/ja/html/tag/webgl', '/html-explore', '/zh/html-explore/orbit', '/html', '/ja/html/category/games', '/profile', '/profile/links']) {
      const matched = matchRoutes(routes, path)?.at(-1)?.route.handle;
      const id = path.startsWith('/profile') ? 'profile' : 'html-community';
      expect(matched?.id, path).toBe(enabled ? id : 'not-found');
      const page = readWorkspacePage('', '', path);
      if (enabled && path.includes('/tag/')) expect(page.htmlCommunityTopic).toBe('webgl');
      expect(page.notFound, path).toBe(!enabled);
      expect(Boolean(page.htmlCommunity || page.profile)).toBe(Boolean(enabled));
    }
    expect(readWorkspacePage('?page=profile', '', '/').notFound).toBe(!enabled);
    expect(readWorkspacePage('?page=html', '', '/').notFound).toBe(!enabled);
    expect(readWorkspacePage('', '', '/account').notFound).toBe(false);
    expect(readWorkspacePage('', '', '/settings/profile').notFound).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally {
    fetchSpy.mockRestore();
    runtime.remove();
    vi.unstubAllEnvs();
  }
});

it.each([
  [undefined, false], ['', false], ['invalid', false], ['false', false], ['true', true], [' ON ', true],
] as const)('uses the standalone build flag %s only without a runtime setting', (value, enabled) => {
  vi.stubEnv('HTML_COMMUNITY_ENABLED', value);
  try {
    expect(readWorkspacePage('', '', '/html-explore').notFound).toBe(!enabled);
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each(['/html-explore', '/zh/html-explore', '/html', '/ja/html'])(
  'opens, navigates to and reloads tags under %s',
  async base => {
    const routes = createAppRouteObjects(null);
    const router = createMemoryRouter(routes, { initialEntries: [base + '/tag/art'] });
    const check = (current: typeof router, topic: string) => {
      expect(current.state.matches.at(-1)?.route.handle.id).toBe('html-community');
      const { search, hash, pathname } = current.state.location;
      expect(readWorkspacePage(search, hash, pathname)).toMatchObject({ htmlCommunity: true, htmlCommunityTopic: topic });
    };
    try {
      check(router, 'art');
      await router.navigate(base + '/tag/games');
      check(router, 'games');
      const refreshed = createMemoryRouter(routes, { initialEntries: [router.state.location] });
      try {
        check(refreshed, 'games');
      } finally {
        refreshed.dispose();
      }
    } finally {
      router.dispose();
    }
  },
);

it.each(['/zh', '/zh-CN', '/ja', ''])('keeps the HTML route prefix %s when opening and closing comments', prefix => {
  const base = `${prefix}/html-explore`;
  const canonical = prefix === '/zh-CN' ? '/zh/html-explore' : base;
  const detail = workspacePageHref(`https://example.org${base}`, { htmlCommunity: true, htmlCommunityItem: 'orbit' });
  expect(new URL(detail, 'https://example.org').pathname).toBe(`${canonical}/orbit`);
  expect(new URL(workspacePageHref(`https://example.org${base}/orbit`, {
    htmlCommunity: true, htmlCommunityItem: null,
  }), 'https://example.org').pathname).toBe(canonical);
});
