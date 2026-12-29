import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { bindGameHost } from '../binding.ts';
import { gameFetch, gameResourceUrl } from './boundary.ts';
import { createGameApi } from './index.ts';
import { applyHostApiPrefix, apiRelativePath, apiUrl, CLOUD_API_PREFIX, LEGACY_API_PREFIX } from './paths.ts';
import { assetMediaUrl } from '../../../../../shared/asset-library.ts';
import { CLOUD_API_PREFIX as STUDIO_CLOUD_PREFIX, LEGACY_API_PREFIX as STUDIO_LEGACY_PREFIX } from '../../../../../shared/api-paths.ts';
import { productApiPrefix } from '@opendesignai/contracts';

// The prefix is fixed for the lifetime of a document, so every case that applies a prefix other
// than the one this file uses runs in its own Node process.
const base = productApiPrefix('game');
const studio = '/studio/_api/game';

function isolated(source) {
  const paths = new URL('./paths.ts', import.meta.url).href;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
    `import * as paths from ${JSON.stringify(paths)};\nconst run = ${source};\nconsole.log(JSON.stringify(run(paths)));`],
  { encoding: 'utf8' }));
}

function mount(t, fetch, openStream) {
  const origin = 'https://game.invalid';
  const controller = new AbortController();
  const account = { owner: () => 'owner', subscribe: () => () => {} };
  const api = createGameApi({ sdk: { fetch }, origin, account, signal: controller.signal, openStream });
  const route = { current: () => new URL('/studio/game', origin) };
  bindGameHost({ api, signal: controller.signal, account, route, root: { ownerDocument: { defaultView: new EventTarget() } } });
  t.after(() => controller.abort());
  return api;
}

test('invalid host API prefixes are refused before any prefix is fixed', () => {
  for (const prefix of [null, '', '/', 'studio/_api/game', '/studio/_api/game/', '/studio/../api', '//evil.invalid/api', 7]) {
    assert.throws(() => applyHostApiPrefix(prefix), /Invalid Game API prefix/);
    assert.equal(CLOUD_API_PREFIX, base);
  }
});

test('a host API prefix routes every gateway path through it for the document lifetime', async t => {
  applyHostApiPrefix(studio);
  applyHostApiPrefix(studio);
  assert.equal(CLOUD_API_PREFIX, studio);
  assert.equal(LEGACY_API_PREFIX, studio);
  assert.throws(() => applyHostApiPrefix(undefined), /cannot change/);
  assert.throws(() => applyHostApiPrefix('/other/_api/game'), /cannot change/);
  assert.equal(CLOUD_API_PREFIX, studio);
  const requests = [];
  const streams = [];
  const api = mount(t, async url => {
    requests.push(String(url));
    return new Response('ok');
  }, url => {
    streams.push(String(url));
    return Object.assign(new EventTarget(), { close() {} });
  });
  for (const [service, path] of [
    ['game', 'games/a/card?details=play#stage'], ['game', 'games/locales/' + 'b'.repeat(64) + '.json'],
    ['agent', 'super-agent/chats/a/events'], ['agent', 'settings/agents'], ['agent', 'agent-runtimes'],
    ['media', 'assets/a/versions/b/file'], ['media', 'brand-kits/catalog'], ['media', 'exports/x'],
    ['catalog', 'model-catalog/import'], ['catalog', 'models/status'], ['catalog', 'template-catalog'],
    ['publish', 'publish/wechat/state'], ['publish', 'web-publish/game/a'],
  ]) {
    const expected = studio + '/' + path;
    assert.equal(apiUrl(path), expected);
    assert.equal(api.url(service, path).pathname, expected.split(/[?#]/)[0]);
    assert.equal(apiRelativePath(expected), '/' + path);
    // URLs captured with the default or legacy prefixes are mapped onto the host prefix.
    for (const legacy of [base, STUDIO_CLOUD_PREFIX, STUDIO_LEGACY_PREFIX]) {
      assert.equal(apiUrl(legacy + '/' + path), expected);
      assert.equal(gameResourceUrl(legacy + '/' + path), expected);
      await gameFetch(legacy + '/' + path);
      assert.equal(requests.pop(), 'https://game.invalid' + expected);
    }
  }
  api.events('https://game.invalid' + base + '/super-agent/chats/a/events', () => {}, () => {});
  assert.deepEqual(streams, ['https://game.invalid' + studio + '/super-agent/chats/a/events']);
  assert.equal(gameResourceUrl(assetMediaUrl('asset', 'version')), studio + '/assets/asset/versions/version/file');
  await assert.rejects(gameFetch(studio + '/projects'), /mapping/);
});

test('without a host API prefix the product default is fixed for the document', () => {
  const result = isolated(`paths => {
    paths.applyHostApiPrefix(undefined);
    let changed = null;
    try { paths.applyHostApiPrefix(${JSON.stringify(studio)}); } catch (error) { changed = error.message; }
    return { prefix: paths.CLOUD_API_PREFIX, legacy: paths.LEGACY_API_PREFIX, url: paths.apiUrl('games/a/card'), changed };
  }`);
  assert.deepEqual(result, {
    prefix: base, legacy: base, url: base + '/games/a/card', changed: 'Game API prefix cannot change within a document',
  });
});

test('a host prefix shorter than the product default never shadows it', () => {
  // For example `/api` beside the product default `/api/game`.
  const short = base.slice(0, base.indexOf('/', 1));
  const result = isolated(`paths => {
    paths.applyHostApiPrefix(${JSON.stringify(short)});
    return [paths.apiRelativePath(${JSON.stringify(base + '/games/a')}), paths.apiUrl(${JSON.stringify(base + '/games/a')}),
      paths.apiUrl(${JSON.stringify(short + '/games/a')})];
  }`);
  assert.deepEqual(result, ['/games/a', short + '/games/a', short + '/games/a']);
});
