import assert from 'node:assert/strict';
import { apiUrl } from '../../shared/api-paths.ts';
import type { createApiFixture } from './api-integration.test.ts';

export async function assertStudioFeatureMeta(spaHtml: string, fixture: typeof createApiFixture) {
  assert.doesNotMatch(spaHtml, /cloud-features|data-game-shell/);
  assert.match(spaHtml, /data-html-community-disabled="1"/);
  const withoutCommunity = fixture();
  const withoutCommunityHtml = await (await withoutCommunity.app.request('/editor/client-route')).text();
  assert.match(withoutCommunityHtml, /<meta name="openmotion-runtime" [^>]*data-html-community-disabled="1"/);
  for (const path of ['/html-explore', '/profile', '/profile/links', '/html', '/zh/html-explore/orbit', '/ja/html',
    '/?page=html', '/?page=profile', '/sitemap-html-explore.xml', '/html-explore/sitemap.xml', apiUrl('html-community/feed')]) {
    assert.equal((await withoutCommunity.app.request(path)).status, 404, path);
  }
  for (const path of ['/account', '/settings/profile']) {
    assert.equal((await withoutCommunity.app.request(path)).status, 200, path);
  }
  const enabled = fixture({ config: { HTML_COMMUNITY_ENABLED: 'true' } });
  assert.equal((await enabled.app.request('/html')).status, 301);
  for (const path of ['/html-explore', '/profile', '/zh/html-explore', '/sitemap-html-explore.xml', '/html-explore/sitemap.xml']) {
    assert.equal((await enabled.app.request(path)).status, 200, path);
  }
  const withGames = fixture({ config: { APP_DATA_DIR: '/tmp/workspace-data', APP_GAME_SHELL_ENABLED: 'true' } });
  const withGamesHtml = await (await withGames.app.request('/editor/client-route')).text();
  assert.match(withGamesHtml, /<meta name="cloud-features" content="gameStudio">/);
  assert.match(withGamesHtml, /<meta name="openmotion-runtime" [^>]*data-game-shell="1">/);
}
