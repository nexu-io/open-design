// @vitest-environment happy-dom
import { matchRoutes } from 'react-router';
import { expect, it, vi } from 'vitest';
import { readWorkspacePage, workspacePageHref } from '../motion/workspacePageRouting';
import { createAppRouteObjects } from './createAppRouter';

it.each([true, false])('matches direct community destinations when enabled is %s', enabled => {
  const runtime = document.createElement('meta');
  runtime.dataset.htmlCommunityDisabled = enabled ? '0' : '1';
  document.head.append(runtime);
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
      expect(Boolean(page.htmlCommunity || page.profile)).toBe(enabled);
    }
    expect(readWorkspacePage('?page=profile', '', '/').notFound).toBe(!enabled);
    expect(readWorkspacePage('?page=html', '', '/').notFound).toBe(!enabled);
    expect(readWorkspacePage('', '', '/account').notFound).toBe(false);
    expect(readWorkspacePage('', '', '/settings/profile').notFound).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally {
    fetchSpy.mockRestore();
    runtime.remove();
  }
});

it.each(['/zh', '/zh-CN', '/ja', ''])('keeps the HTML route prefix %s when opening and closing comments', prefix => {
  const base = `${prefix}/html-explore`;
  const canonical = prefix === '/zh-CN' ? '/zh/html-explore' : base;
  const detail = workspacePageHref(`https://example.org${base}`, { htmlCommunity: true, htmlCommunityItem: 'orbit' });
  expect(new URL(detail, 'https://example.org').pathname).toBe(`${canonical}/orbit`);
  expect(new URL(workspacePageHref(`https://example.org${base}/orbit`, {
    htmlCommunity: true, htmlCommunityItem: null,
  }), 'https://example.org').pathname).toBe(canonical);
});
