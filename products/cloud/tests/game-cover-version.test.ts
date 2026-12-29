import assert from 'node:assert/strict';
import test from 'node:test';
import { gameCardUrls, versionedPlayAssetUrl } from '../shared/game-gallery.ts';

const clean = (file: string) => file;

test('own game covers carry the content version so a new version gets a new URL', () => {
  const before = gameCardUrls('star', '/motion-api', 'assets/cover.png', clean, undefined, '2026-12-09T04:00:00.000Z');
  const after = gameCardUrls('star', '/motion-api', 'assets/cover.png', clean, undefined, '2026-12-09T04:01:04.000Z');
  assert.equal(before.cover, '/motion-api/games/star/play/assets/cover.png?updatedAt=2026-12-09T04%3A00%3A00.000Z');
  assert.notEqual(before.cover, after.cover);
  assert.equal(before.playUrl, '/motion-api/games/star/play/index.html');
});

test('cover versions never use the reserved revision pin parameters', () => {
  const { cover } = gameCardUrls('star', '/motion-api', 'cover.png', clean, undefined, 'v1');
  const params = new URL(cover!, 'https://example.test').searchParams;
  assert.equal(params.get('rev'), null);
  assert.equal(params.get('revision'), null);
  assert.equal(params.get('updatedAt'), 'v1');
});

test('publication, absolute and missing covers stay unchanged', () => {
  assert.equal(
    gameCardUrls('tpl', '/motion-api', 'cover.webp', clean, 'pub-1', '2026-12-09T04:00:00.000Z').cover,
    '/motion-api/games/tpl/play/.publication/pub-1/cover.webp',
  );
  assert.equal(gameCardUrls('ext', '/motion-api', 'https://cdn.example/cover.png', clean, undefined, 'v1').cover, 'https://cdn.example/cover.png');
  assert.equal(gameCardUrls('none', '/motion-api', null, clean, undefined, 'v1').cover, null);
  assert.equal(gameCardUrls('old', '/motion-api', 'cover.png', clean).cover, '/motion-api/games/old/play/cover.png');
});

test('versionedPlayAssetUrl appends to an existing query', () => {
  assert.equal(versionedPlayAssetUrl('/a.png?x=1', 'v 2'), '/a.png?x=1&updatedAt=v%202');
  assert.equal(versionedPlayAssetUrl('/a.png', undefined), '/a.png');
});
