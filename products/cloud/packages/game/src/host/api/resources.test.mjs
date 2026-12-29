import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { productApiPrefix } from '@opendesignai/contracts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'vite';
import { CLOUD_API_PREFIX, LEGACY_API_PREFIX } from '../../../../../shared/api-paths.ts';
import * as studioAssets from '../../../../../shared/asset-library.ts';
import * as studioPublish from '../../../../../shared/taptap-publish.ts';
import { resolveHost } from '../../../build/resolve-host.ts';
import { gameLocalePlugin } from '../../locales/plugin.ts';

// Render the real cards and links. Isolate their unrelated editor actions and controls.
const standIns = new Map([
  ['open-design-ui/button', 'export const Button = ({children}) => children'],
  ['open-design-ui/icon-button', 'export const IconButton = () => null'],
  ['open-design-ui/slider', 'export const Slider = () => null'],
  ['@base-ui/react/dialog', 'export const Dialog = { Root: () => null }'],
  ['../components/ui/Menu', 'export const Menu = () => null, MenuItem = () => null'],
  ['../components/ui/VideoFrameThumbnail', 'export const VideoFrameThumbnail = () => null'],
  ['../components/WebPublishPopover', 'export const WebPublishPopover = () => null'],
  ['../motion/game/gameSkins', 'export const resolveRemixOutputRevision = () => null'],
  ['./gameCatalog', 'export const bundledGames = [], gameApi = {}'],
  ['../design/designClient', 'export const designClient = {}'],
  ['../i18n/I18n', 'export const useI18n = () => ({ t: key => key, locale: "en" })'],
  ['../icons/RemixIcons', 'export const RemixIcon = () => null'],
  ['../motion/generationLabels', 'export const modelDisplayLabel = key => key'],
  ['./gamePublish/gamePublishEntry', `
    export const buildGamePublishOpenInput = () => null;
    export const resolveGameCloudTarget = () => null;
    export const resolvePublishableGameId = () => null;
  `],
  ['./gamePublish/gamePublishStore', 'export const gamePublishActions = {}, useGamePublishSession = () => null'],
  ['../utils/cloudRuntime', 'export const isKnownCloudGuest = () => false, useCloudDisklessMode = () => true'],
  ['../utils/platformHost', 'export const getDesktopBridge = () => null'],
  ['../utils/workspaceLink', 'export const openWorkspaceLink = () => null, resolveWorkspaceLink = () => null'],
]);

function checkSharedUrls(assets, publish, prefix) {
  const legacy = new URL('https://game.invalid/api');
  const { origin } = legacy;
  const assetId = 'ab123456-1234-1234-1234-123456789abc';
  const versionId = 'cd123456-1234-1234-1234-123456789abc';
  const path = '/assets/' + assetId + '/versions/' + versionId;
  const file = prefix + path + '/file';
  const thumbnail = prefix + path + '/thumbnail?spec=w640_webp';
  assert.equal(assets.assetMediaUrl(assetId, versionId), file);
  assert.equal(assets.assetDownloadUrl(assetId, versionId, 'a b'), file + '?download=&title=a+b');
  assert.equal(assets.assetThumbnailUrl(assetId, versionId), thumbnail);
  assert.equal(assets.assetImagePreviewUrl(assetId, { id: versionId, mimeType: 'image/png' }), thumbnail);
  assert.equal(assets.assetImagePreviewUrl(assetId, { id: versionId, mimeType: 'image/gif' }), file);
  for (const source of [prefix, LEGACY_API_PREFIX, legacy.pathname]) {
    assert.deepEqual(assets.parseLibraryAssetRef(source + path + '/media'), { assetId, versionId });
    assert.deepEqual(assets.parseLibraryAssetRef(origin + source + path + '/file?download', origin), { assetId, versionId });
  }
  assert.equal(assets.parseLibraryAssetRef('https://other.invalid' + file, origin), null);
  const play = '/games/snow%20day/play/index.html';
  const url = publish.gamePublishPath('snow day', 'play/index.html', 'a+b');
  assert.equal(url, prefix + play + '?revision=a%2Bb');
  assert.equal(publish.gamePublishPath('snow day', 'export'), prefix + '/games/snow%20day/export');
  assert.equal(publish.selectedGameRevision('snow day', url), 'a+b');
  assert.equal(publish.selectedGameRevision('snow day', prefix + '/games/snow%20day/play?rev=b'), 'b');
  assert.equal(publish.selectedGameRevision('another', url), undefined);
  assert.equal(publish.gamePlayUrl('snow day', origin + url, origin).pathname, prefix + play);
  assert.equal(publish.gamePlayUrl('snow day', 'https://other.invalid' + url, origin), undefined);
  for (const source of [LEGACY_API_PREFIX, CLOUD_API_PREFIX, legacy.pathname]) {
    assert.equal(publish.selectedGameRevision('snow day', source + play + '?rev=one'), 'one');
  }
}

test('standalone media and publish builders keep their original URL contract', () => {
  checkSharedUrls(studioAssets, studioPublish, LEGACY_API_PREFIX);
  assert.equal(studioPublish.selectedGameRevision('one', productApiPrefix('game') + '/games/one/play?rev=a'), undefined);
});

test('mounted mixed cards omit foreign covers and retain gateway previews and download links', async t => {
  const root = resolve(import.meta.dirname, '../../..');
  const dir = mkdtempSync(resolve(root, '.game-resources-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entry = resolve(dir, 'entry.ts');
  writeFileSync(entry, `
    export { bindGameHost } from '../src/host/binding';
    export { createGameApi } from '../src/host/api/index';
    export * as assets from '../../../shared/asset-library';
    export * as publish from '../../../shared/taptap-publish';
    export const loadSkins = () => import('../../../studio/src/motion/game/gameSkins');
    export { ArtifactDeliverableCard } from '../../../studio/src/super-agent/ArtifactDeliverableCard';
    export { PreviewLink } from '../../../studio/src/super-agent/PreviewLink';
    export { resolveArtifactMediaUrl } from '../../../studio/src/super-agent/MediaPreviewLightbox';
  `);
  await build({
    configFile: false, root, logLevel: 'silent',
    plugins: [{
      name: 'fixture:card-controls', enforce: 'pre',
      resolveId(id) { if (standIns.has(id)) return '\0' + id; },
      load(id) { if (id.startsWith('\0')) return standIns.get(id.slice(1)); },
    }, await resolveHost(), gameLocalePlugin(resolve(dir, 'assets'))],
    build: {
      outDir: resolve(dir, 'dist'), lib: { entry, formats: ['es'], fileName: () => 'resources.mjs' },
      rolldownOptions: { external: ['react', 'react/jsx-runtime'] },
    },
  });
  const ui = await import(pathToFileURL(resolve(dir, 'dist/resources.mjs')));
  const { signal } = new AbortController();
  const origin = 'https://game.invalid';
  const account = { subscribe: () => () => {}, diskless: () => true, read: () => ({ state: 'signed-out' }) };
  const api = ui.createGameApi({ sdk: {}, signal, origin, account });
  t.after(ui.bindGameHost({ api, signal, account, route: { current: () => new URL('/studios/game', origin) } }));
  const base = productApiPrefix('game');
  checkSharedUrls(ui.assets, ui.publish, base);
  const skins = await ui.loadSkins();
  assert.equal(skins.gamePlayFileUrl('copy 1', 'skins/sea/hero #1.png', 'v+2'),
    base + '/games/copy%201/play/.publication/v%2B2/skins/sea/hero%20%231.png');
  assert.equal(skins.heroPreviewUrl('copy 1', 'heroes/h1.png'), base + '/games/copy%201/play/heroes/h1.png');
  assert.equal(skins.heroPreviewUrl('copy 1', 'data:image/png;base64,AA'), 'data:image/png;base64,AA');
  const card = (kind, path) => renderToStaticMarkup(createElement(ui.ArtifactDeliverableCard, {
    artifact: { kind, id: kind, title: kind, previewUrl: LEGACY_API_PREFIX + path },
  }));
  for (const [kind, path] of [['design-project', '/design/one/cover'], ['motion-project', '/projects/two/preview']]) {
    const html = card(kind, path);
    assert.ok(html.includes('data-kind="' + kind + '"'));
    assert.doesNotMatch(html, /<img|motion-api/);
  }
  const asset = '/assets/art/versions/v1/file';
  assert.ok(card('asset-image', asset).includes('src="' + base + asset + '"'));
  for (const kind of ['asset-image', 'asset-audio', 'asset-video']) {
    assert.equal(ui.resolveArtifactMediaUrl({ kind, assetId: 'art', versionId: 'v1' }), base + asset);
  }
  const link = path => renderToStaticMarkup(createElement(ui.PreviewLink, { href: LEGACY_API_PREFIX + path }, 'open'));
  const download = '/super-agent/uploads/art?download=1';
  assert.ok(link(download).includes('href="' + base + download + '"'));
  assert.doesNotMatch(link('/projects/other'), /href=/);
});
