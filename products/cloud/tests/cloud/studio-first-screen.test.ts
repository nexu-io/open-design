import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { renderRoutePreloadHints, routePreloadKeyForPath, type RoutePreloadManifest } from '../../src/entrypoints/route-preloads.ts';

const build = new URL('../../studio/build/', import.meta.url);
const index = new URL('index.html', build);

// Source-only test lanes run without a production build.
test('Studio production root preloads only shell and active route assets', {
  skip: !existsSync(index) && 'Run npm run build:studio first',
}, () => {
  const html = readFileSync(index, 'utf8');
  const manifest: RoutePreloadManifest = JSON.parse(readFileSync(new URL('route-preloads.json', build), 'utf8'));
  const options = { opendesignCloud: true, pathname: '/', acceptLanguage: 'en' };
  const route = routePreloadKeyForPath('/', new URLSearchParams(), options);
  const hints = renderRoutePreloadHints(manifest, route, html, options);
  const files = new Set(Array.from(
    (html + hints).matchAll(/<link\b[^>]*rel="(?:modulepreload|preload)"[^>]*href="\/(editor-assets\/[^"]+)"/g),
    match => match[1],
  ));
  assert.ok([...files].some(file => file.startsWith('editor-assets/main-') && file.endsWith('.js')));
  assert.ok([...files].some(file => file.startsWith('editor-assets/SuperAgentWorkspace-') && file.endsWith('.js')));
  for (const prefix of ['meta', 'core-keys']) {
    assert.equal([...files].filter(file => file.startsWith(`editor-assets/${prefix}-`)).length, 1);
  }
  let total = 0;
  for (const file of files) {
    assert.doesNotMatch(file, /\/(?:AccountSettings|AgentSettings|vendor-lexical|gameCatalogRuntime|ModeResourceShowcase|ExploreStudios|provider-registry|locale-)/);
    total += gzipSync(readFileSync(new URL(file, build))).length;
  }
  // OPEND-10015 baseline on next was 46 links and 1,552,831 gzip bytes.
  assert.ok(files.size < 46 && total <= 931_698, `${files.size} preloads, ${total} gzip bytes`);
  const assets = new URL('editor-assets/', build);
  for (const file of readdirSync(assets).filter(name => /^navigationUrls-.*\.js$/.test(name))) {
    const chunk = readFileSync(new URL(file, assets));
    assert.ok(gzipSync(chunk).length <= 175_273, file);
    assert.ok(!chunk.includes('CherryIN'), file);
  }
});
