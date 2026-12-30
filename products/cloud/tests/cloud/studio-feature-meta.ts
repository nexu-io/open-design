import assert from 'node:assert/strict';
import { apiUrl } from '../../shared/api-paths.ts';
import type { createApiFixture } from './api-integration.test.ts';

export async function assertStudioFeatureMeta(spaHtml: string, fixture: typeof createApiFixture) {
  assert.doesNotMatch(spaHtml, /cloud-features|data-game-shell/);
  assert.match(spaHtml, /data-html-community-disabled="1"/);
  await assertHidden(fixture({ config: {} }));
  for (const value of ['', 'invalid', 'false']) {
    await assertHidden(fixture({ config: { HTML_COMMUNITY_ENABLED: value } }));
  }
  await assertEnabled(fixture({ config: { HTML_COMMUNITY_ENABLED: 'true' } }));

  const withGames = fixture({ config: { APP_DATA_DIR: '/tmp/workspace-data', APP_GAME_SHELL_ENABLED: 'true' } });
  const withGamesHtml = await (await withGames.app.request('/editor/client-route')).text();
  assert.match(withGamesHtml, /<meta name="cloud-features" content="gameStudio">/);
  assert.match(withGamesHtml, /<meta name="openmotion-runtime" [^>]*data-game-shell="1">/);
}

async function assertEnabled(enabled: ReturnType<typeof createApiFixture>) {
  const enabledHtml = await (await enabled.app.request('/editor/client-route')).text();
  assert.doesNotMatch(enabledHtml, /data-html-community-disabled/);
  assert.match(enabledHtml, /<meta name="openmotion-runtime" content="cloud-diskless" data-editor-open="1" data-file-source="query">/);
  assert.equal((await enabled.app.request('/html')).status, 301);
  assert.equal((await enabled.app.request(apiUrl('html-community/workspace-projects'))).status, 200);
  for (const path of ['/html-explore', '/profile', '/zh/html-explore', '/sitemap-html-explore.xml', '/html-explore/sitemap.xml']) {
    assert.equal((await enabled.app.request(path)).status, 200, path);
  }
}

async function assertHidden(withoutCommunity: ReturnType<typeof createApiFixture>) {
  const withoutCommunityHtml = await (await withoutCommunity.app.request('/editor/client-route')).text();
  assert.match(withoutCommunityHtml, /data-html-community-disabled="1"/);
  assert.doesNotMatch(withoutCommunityHtml, /data-html-community-enabled/);
  for (const path of ['/html-explore', '/profile', '/profile/links', '/html', '/zh/html-explore/orbit', '/ja/html',
    '/?page=html', '/?page=profile', '/sitemap-html-explore.xml', '/html-explore/sitemap.xml', apiUrl('html-community/feed'), apiUrl('html-community/workspace-projects')]) {
    assert.equal((await withoutCommunity.app.request(path)).status, 404, path);
  }
  for (const path of ['/account', '/settings/profile']) {
    assert.equal((await withoutCommunity.app.request(path)).status, 200, path);
  }
}
