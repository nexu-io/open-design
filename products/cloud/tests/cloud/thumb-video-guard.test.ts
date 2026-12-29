import assert from 'node:assert/strict';
import test from 'node:test';
import { injectThumbPerfGuard, serveDesignCatalog } from '../../shared/design-catalog-http.ts';

test('injectThumbPerfGuard defers static <video> streams and preserves data-src attributes', () => {
  const rawHtml = [
    '<!doctype html><html><head><title>Test</title></head><body>',
    '<video autoplay loop muted src="https://cdn.example.com/hero.mp4" data-src="keep-me" poster="poster.webp"></video>',
    '</body></html>',
  ].join('\n');

  const guarded = injectThumbPerfGuard(Buffer.from(rawHtml, 'utf8')).toString('utf8');

  assert.match(guarded, /data-om-thumb-guard/);
  assert.match(guarded, /data-om-thumb-src="https:\/\/cdn\.example\.com\/hero\.mp4"/);
  assert.match(guarded, /data-om-thumb-autoplay="1"/);
  assert.match(guarded, /preload="none"/);
  assert.match(guarded, /data-src="keep-me"/);
  assert.match(guarded, /poster="poster\.webp"/);
  assert.doesNotMatch(guarded, /<video[^>]*\s+src=/i);
  assert.doesNotMatch(guarded, /<video[^>]*\s+autoplay\b/i);
});

test('injectThumbPerfGuard injects runtime HTMLMediaElement video deferral for dynamically created videos', () => {
  const rawHtml = '<!doctype html><html><head></head><body><script>const v = document.createElement("video"); v.src = "https://cdn.example.com/clip.mp4";</script></body></html>';
  const guarded = injectThumbPerfGuard(Buffer.from(rawHtml, 'utf8')).toString('utf8');

  assert.match(guarded, /HTMLMediaElement\.prototype,'src'/);
  assert.match(guarded, /hydrateVideos\(\)/);
  assert.match(guarded, /disposeVideos\(\)/);
});

test('serveDesignCatalog guards velar-luxury-real-estate preview HTML only when thumb=1 is requested', async () => {
  const thumbRes = await serveDesignCatalog(
    'GET',
    'catalog/templates/velar-luxury-real-estate/preview/example.html',
    new URLSearchParams({ thumb: '1' }),
  );
  assert.ok(thumbRes);
  assert.equal(thumbRes.status, 200);
  const thumbHtml = thumbRes.body?.toString('utf8') ?? '';
  assert.match(thumbHtml, /data-om-thumb-guard/);
  assert.match(thumbHtml, /HTMLMediaElement\.prototype,'src'/);

  const fullRes = await serveDesignCatalog(
    'GET',
    'catalog/templates/velar-luxury-real-estate/preview/example.html',
    new URLSearchParams(),
  );
  assert.ok(fullRes);
  assert.equal(fullRes.status, 200);
  const fullHtml = fullRes.body?.toString('utf8') ?? '';
  assert.doesNotMatch(fullHtml, /data-om-thumb-guard/);
});

test('injectThumbPerfGuard shims sandboxed Web Storage and adds a DOMContentLoaded ready fallback when notifyReady is true', () => {
  const guarded = injectThumbPerfGuard(Buffer.from('<!doctype html><html><head></head><body></body></html>', 'utf8'), true).toString('utf8');
  assert.match(guarded, /tryShimStorage\('localStorage'\)/);
  assert.match(guarded, /tryShimStorage\('sessionStorage'\)/);
  assert.match(guarded, /DOMContentLoaded/);
  assert.match(guarded, /om:thumb-ready/);
});

test('injectThumbPerfGuard fast-forwards paused CSS entrance animations past frame 0 to avoid blank thumbnails', () => {
  const guarded = injectThumbPerfGuard(Buffer.from('<!doctype html><html><head></head><body><h1>AURA 01</h1></body></html>', 'utf8')).toString('utf8');
  assert.match(guarded, /animation-play-state:paused!important;animation-delay:-9999\.37s!important;transition:none!important;/);
});
