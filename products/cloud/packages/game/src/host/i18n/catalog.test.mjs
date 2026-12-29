import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { test } from 'node:test';
import { createFakeHost } from '@opendesignai/contracts/testing';
import { ShellProvider } from '@opendesignai/shell-sdk/react';
import { Window } from 'happy-dom';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { build } from 'vite';
import { resolveHost } from '../../../build/resolve-host.ts';
import { gameLocalePlugin } from '../../locales/plugin.ts';

test('mounted translations reuse Studio overrides, load by locale and include lazy Game panes', async t => {
  const root = resolve(import.meta.dirname, '../../..');
  const dir = mkdtempSync(resolve(root, '.game-catalog-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entry = resolve(dir, 'entry.ts');
  writeFileSync(entry, `
    export { I18nProvider, useI18n, readLocale, languages, translate, ensureLocaleNamespaces,
      sourceMessage } from '../../../studio/src/i18n/I18n';
    export { systemMessage } from '../../../studio/src/i18n/systemMessages';
    export { subscribe } from '../src/locales/packs';
    export { bindGameHost } from '../src/host/binding';
    export { catalog } from '../src/locales/catalog';
  `);
  const workspace = resolve(dir, 'workspace.ts');
  writeFileSync(workspace, `
    export { isKnownMessage } from '../../../studio/src/i18n/messages';
    export { toastErrorMessage } from '../../../studio/src/components/ui/toastErrorMessage';
    export { errorNoticeMessage } from '../../../studio/src/components/ui/errorNoticeMessage';
    export { loaderFor } from '../../../studio/src/motion/game/gameCommunitySource';
    export { usePublishMarket } from '../../../studio/src/super-agent/gamePublish/usePublishMarket';
  `);
  const [bundle] = await build({
    configFile: false, root, logLevel: 'silent',
    plugins: [await resolveHost(), gameLocalePlugin(resolve(dir, 'assets'))],
    build: {
      outDir: resolve(dir, 'dist'), lib: { entry: { locale: entry, workspace }, formats: ['es'], fileName: (_, name) => name + '.mjs' },
      rolldownOptions: { external: ['react', '@opendesignai/shell-sdk/react'] },
    },
  });
  const modules = bundle.output.flatMap(chunk => Object.keys(chunk.modules ?? {}));
  assert.ok(!modules.some(id => /studio\/src\/i18n\/(?!assetUploadMessages\.ts$)/.test(id)));
  assert.ok(!modules.some(id => id.includes('studioSaveDiagnostics')));
  assert.ok(!bundle.output.some(chunk => chunk.isDynamicEntry));
  const boot = bundle.output.filter(chunk => chunk.fileName !== 'workspace.mjs');
  assert.ok(!boot.some(chunk => Object.keys(chunk.modules ?? {}).some(id => id.endsWith('game-locale/known'))));
  assert.ok(boot.reduce((bytes, chunk) => bytes + gzipSync(chunk.code).length, 0) < 30 * 1024);
  const ui = await import(pathToFileURL(resolve(dir, 'dist/locale.mjs')));
  const manifest = JSON.parse(readFileSync(resolve(dir, 'assets/manifest.json'), 'utf8'));
  for (const asset of manifest.assets) {
    assert.equal(asset.url, '/cloud-api/games/locales/' + asset.file);
    assert.equal(asset.file, asset.sha256 + '.json');
  }
  const requests = [];
  let offline = true;
  const api = { async request(url) {
    requests.push(url);
    assert.match(url, /^\/cloud-api\/games\/locales\/[a-f0-9]{64}\.json$/);
    return offline ? new Response('stale') : new Response(readFileSync(resolve(dir, 'assets', url.split('/').pop())));
  } };
  let market = 'global';
  const listeners = new Set();
  const config = {
    market: () => market,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
  t.after(ui.bindGameHost({ root: { ownerDocument: {} }, signal: new AbortController().signal, api, config }));
  const tools = await import(pathToFileURL(resolve(dir, 'dist/workspace.mjs')));
  assert.equal(ui.readLocale(), 'en');
  const guidance = 'The active project changed. Refresh and try again.';
  assert.equal(tools.isKnownMessage(guidance), true);
  assert.equal(tools.isKnownMessage('Game asset catalog'), true);
  assert.equal(tools.toastErrorMessage(guidance), guidance);
  assert.equal(tools.errorNoticeMessage(guidance), guidance);
  const unknown = 'Unrecognized internal diagnostic';
  assert.equal(tools.isKnownMessage(unknown), false);
  assert.notEqual(tools.toastErrorMessage(unknown), unknown);
  assert.notEqual(tools.errorNoticeMessage(unknown), unknown);
  for (const { locale } of ui.languages) {
    if (locale === 'en') continue;
    const key = 'Account changed. Nothing was sent. Switch back to the original account to retry.';
    assert.notEqual(ui.translate(locale, key), key, locale);
    const workspace = 'Your workspace changed. Refresh the page and send again.';
    assert.notEqual(ui.translate(locale, workspace), workspace, locale);
  }
  assert.equal(ui.translate('zh-CN', 'Game Studio'), '游戏工作室');
  assert.equal(requests.length, 0);
  await ui.catalog.ensureLocaleLoaded('zh-CN');
  assert.equal(ui.catalog.isLocaleLoaded('zh-CN'), false);
  offline = false;
  assert.equal(ui.translate('en', '{count} files', { count: 1 }), '1 file');
  assert.equal(ui.catalog.isLocaleLoaded('zh-CN'), false);
  await ui.catalog.ensureLocaleLoaded('zh-CN');
  assert.equal(ui.catalog.isLocaleLoaded('zh-CN'), true);
  assert.equal(ui.catalog.isLocaleLoaded('ja'), false);
  assert.equal(requests.length, 2);
  assert.equal(ui.translate('zh-CN', 'Game asset catalog'), 'Game asset catalog');
  await ui.ensureLocaleNamespaces('zh-CN', ['super-agent']);
  assert.equal(requests.length, 3);
  assert.equal(ui.translate('zh-CN', 'Game asset catalog'), '游戏素材库');
  await ui.ensureLocaleNamespaces('zh-CN', ['game', 'publish', 'assets', 'editor', 'model-hub', 'settings']);
  for (const [key, expected] of [
    ['Changes pending', '有待发布更新'], ['Up to date', '已是最新'],
    ['Scan to play on phone', '手机扫码直接玩'],
    ['Scan with your phone camera to open directly', '打开手机相机扫一扫，立即在手机上试玩'],
    ['Publish new link', '发布新链接'], ['Live page stopped', '已停止分享在线页面'],
    ['Drag to orbit. Scroll or pinch to zoom.', '拖动可旋转视角，滚动或双指捏合可缩放。'],
    ['Playback speed', '播放速度'], ['Animation position', '动画进度'], ['{value}s', '2秒'],
  ]) {
    assert.equal(ui.translate('zh-CN', key, { value: 2 }), expected, key);
  }
  assert.equal(ui.sourceMessage('游戏素材库', 'zh-CN'), 'Game asset catalog');
  assert.equal(ui.systemMessage('Uploaded 2.', (key, vars) => ui.translate('zh-CN', key, vars)), '已上传 2 个。');
  const toast = message => ui.systemMessage(message, (key, vars) => ui.translate('zh-CN', key, vars));
  assert.equal(toast('2 files were not uploaded: example.png'), '有 2 个文件没有上传：example.png');
  assert.equal(toast('4 files were not uploaded: Game asset catalog, and more'), '有 4 个文件没有上传：Game asset catalog 等');
  assert.equal(toast('A message can carry 30 files; 2 more were not added'), '一条消息最多带 30 个文件，另有 2 个没有添加');
  assert.equal(toast('2 files were not uploaded:'), '2 files were not uploaded:');
  assert.equal(ui.systemMessage('Game asset catalog', key => ui.translate('zh-CN', key)), '游戏素材库');
  for (const { locale } of ui.languages) {
    if (locale === 'en') continue;
    await ui.ensureLocaleNamespaces(locale, ['game', 'super-agent', 'settings', 'assets']);
    for (const [key, file] of [
      ['All games', 'game-studio-ui'], ['Game asset catalog', 'super-agent-ui/' + locale],
      ['Subscription & usage', 'settings-ui'], ['Asset removed', 'assets-ui'],
      ['Could not open project', locale],
      ['Upgrade to Plus to unlock hosted image, video & audio generation', 'entitlement-ui'],
    ]) {
      const original = JSON.parse(readFileSync(resolve(root, '../../studio/src/i18n', file + '.json')));
      const dictionary = file === locale || file.includes('/') ? original : original[locale];
      assert.equal(ui.translate(locale, key), dictionary[key] ?? key, locale + ' ' + key);
    }
  }
  assert.equal(tools.isKnownMessage(guidance), true);
  assert.equal(tools.isKnownMessage(unknown), false);
  const beforeFallback = requests.length;
  for (const locale of ['zh-CN', 'en', '../de', 'constructor']) assert.equal(tools.loaderFor(locale), undefined);
  const loadJapanese = tools.loaderFor('ja');
  assert.equal(requests.length, beforeFallback);
  offline = true;
  await assert.rejects(loadJapanese(), /Stale Game translation/);
  offline = false;
  assert.deepEqual(await loadJapanese(), JSON.parse(readFileSync(resolve(root,
    '../../studio/src/motion/game/community-feed-locales/ja.json'))));
  assert.equal(requests.length, beforeFallback + 2);
  const window = new Window({ url: 'https://game.invalid/studios/game' });
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  t.after(async () => {
    await window.close();
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });
  const host = createFakeHost({ product: 'game', state: { locale: 'en' } });
  const container = window.document.createElement('div');
  const view = createRoot(container);
  function CatalogLabel() {
    const { t, locale, localeExplicit } = ui.useI18n();
    return createElement('span', {
      'data-market': tools.usePublishMarket(locale, localeExplicit),
      'data-explicit': tools.usePublishMarket(locale, true),
      'data-fallback': tools.usePublishMarket(locale, false),
    }, t('Game asset catalog') + ' / ' + t('All regions', {}, 'game community'));
  }
  await act(async () => view.render(createElement(ShellProvider, { context: host.context() },
    createElement(ui.I18nProvider, null, createElement(CatalogLabel)))));
  assert.equal(container.textContent, 'Game asset catalog / All regions');
  const markets = () => container.firstElementChild.dataset;
  assert.equal(markets().market, 'global');
  const before = requests.length;
  const loaded = new Promise(resolve => {
    const off = ui.subscribe(() => { off(); resolve(); });
  });
  await act(async () => host.emit('i18n@1', 'localeChanged', { locale: 'zh-CN' }));
  await act(async () => loaded);
  assert.equal(requests.length, before + 1);
  assert.equal(container.textContent, '游戏素材库 / 全部地区');
  assert.equal(ui.readLocale(), 'zh-CN');
  assert.equal(markets().market, 'cn');
  assert.equal(markets().explicit, 'cn');
  assert.equal(markets().fallback, 'global');
  await act(async () => {
    market = 'cn';
    listeners.forEach(fn => fn());
  });
  assert.equal(markets().fallback, 'cn');
  await act(async () => view.unmount());
  assert.equal(listeners.size, 0);
  assert.equal(ui.readLocale(), 'en');
});
