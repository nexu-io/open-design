import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { test } from 'node:test';

const dist = new URL('../dist/', import.meta.url);
const base = '/design-share/';

test('production shell loads its favicon, scripts and styles from the Design prefix', async () => {
  const html = await readFile(new URL('index.html', dist), 'utf8');
  const urls = Array.from(html.matchAll(/\b(?:href|src)=["']([^"']+)["']/gi), match => match[1]);
  assert.ok(urls.includes('/design-share/favicon.svg'));
  assert.ok(urls.some(url => url.endsWith('.js')));
  assert.ok(urls.some(url => url.endsWith('.css')));
  for (const url of urls) {
    assert.ok(url.startsWith(base), url);
    const file = new URL(url.slice(base.length), dist);
    assert.ok(file.href.startsWith(dist.href) && (await stat(file)).isFile(), url);
  }
});

test('production chunks use Design auth and avoid unprefixed asset URLs', async () => {
  const assets = new URL('assets/', dist);
  const files = await readdir(assets);
  const scripts = [];
  for (const file of files) {
    if (!/\.(js|css)$/.test(file)) continue;
    const source = await readFile(new URL(file, assets), 'utf8');
    assert.doesNotMatch(source, /["'`(]\/(?:assets\/|favicon\.|api\/share-auth)/);
    if (file.endsWith('.js')) scripts.push(source);
    if (file.endsWith('.css')) assert.doesNotMatch(source, /url\(\s*["']?\/(?!design-share\/)/i);
  }
  assert.ok(scripts.some(source => source.includes('/api/design/share-auth')));
});
