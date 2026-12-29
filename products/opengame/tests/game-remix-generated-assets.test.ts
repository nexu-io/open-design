import assert from 'node:assert/strict';
import test from 'node:test';
import { applyRemixSelection, obsoleteRemixAssetPaths } from '../gateway/game-remix-selection.ts';
import { remixStateCustomization } from '../shared/game-remix-inject.ts';
import type { GameRemixSpec } from '../shared/game-contract.ts';

const png = (seed: number) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from([seed, seed, seed, seed])]);

const spec: GameRemixSpec = {
  skins: [{ id: 'original', name: 'Original', thumb: 'assets/thumb.png', hero: 'assets/hero.png' }],
  params: [],
  heroAsset: 'hero',
  heroAi: { enabled: true },
  themeAi: { enabled: true, parts: [
    { asset: 'scene', role: 'scene', file: 'assets/scene.png' },
    { asset: 'hero', role: 'hero', file: 'assets/hero.png' },
  ] },
};

function copyFiles(extra: Record<string, Buffer> = {}) {
  const files = new Map<string, Buffer>([
    ['index.html', Buffer.from('<!doctype html><html><head></head><body></body></html>')],
    ['assets/scene.png', png(1)],
    ['assets/hero.png', png(2)],
    ...Object.entries(extra),
  ]);
  return {
    files,
    io: {
      async read(path: string) {
        const bytes = files.get(path);
        if (!bytes) throw Object.assign(new Error('Game file not found'), { code: 'ENOENT' });
        return bytes;
      },
      async write(path: string, bytes: Buffer) { files.set(path, bytes); },
      async remove(path: string) { files.delete(path); },
    },
  };
}

test('a drawn theme can use pictures the Agent generated into the copy', async () => {
  const { files, io } = copyFiles({ 'assets/remix/ai-night/scene.png': png(3), 'assets/remix/ai-night/hero.webp': Buffer.from('RIFF0000WEBPVP8 ') });
  const state = await applyRemixSelection(spec, {
    themeId: 'ai-night', images: { scene: 'assets/remix/ai-night/scene.png', hero: 'assets/remix/ai-night/hero.webp' },
  }, io);
  assert.equal(state?.skinId, 'ai-night');
  const scene = state?.assets?.scene?.src;
  const hero = state?.assets?.hero?.src;
  assert.match(scene ?? '', /^remix-assets\/[a-f0-9]{64}\.png$/);
  assert.match(hero ?? '', /^remix-assets\/[a-f0-9]{64}\.webp$/);
  // The game plays the generated pictures in place of the template's own; the drafts moved into the settings.
  assert.deepEqual(files.get('assets/scene.png'), png(3));
  assert.deepEqual(files.get(scene!), png(3));
  assert.equal(files.has('assets/remix/ai-night/scene.png'), false);
  assert.equal(files.has('assets/remix/ai-night/hero.webp'), false);
});

test('drawing again leaves no earlier drafts or pictures behind', async () => {
  const { files, io } = copyFiles({ 'assets/remix/ai-a/scene.png': png(7) });
  const first = await applyRemixSelection(spec, { themeId: 'ai-a', images: { scene: 'assets/remix/ai-a/scene.png' } }, io);
  files.set('assets/remix/ai-b/scene.png', png(8));
  const second = await applyRemixSelection(spec, { themeId: 'ai-b', images: { scene: 'assets/remix/ai-b/scene.png' } }, io, first);
  assert.deepEqual([...files.keys()].filter(path => path.startsWith('assets/remix/')), []);
  assert.deepEqual(obsoleteRemixAssetPaths(first, second), [first!.assets!.scene.src]);
});

test('a hero drawn on top of a drawn theme keeps the theme when saved from the current settings', async () => {
  const { files, io } = copyFiles({ 'assets/remix/ai-night/scene.png': png(3), 'assets/remix/hero-cat.png': png(4) });
  const themed = await applyRemixSelection(spec, { themeId: 'ai-night', images: { scene: 'assets/remix/ai-night/scene.png' } }, io);
  const current = remixStateCustomization(themed, spec);
  assert.deepEqual(current, { skinId: 'original', themeId: 'ai-night', params: {}, images: { scene: themed!.assets!.scene.src } });
  const next = await applyRemixSelection(spec, { ...current, hero: 'assets/remix/hero-cat.png' }, io, themed);
  assert.equal(next?.skinId, 'ai-night');
  assert.equal(next?.assets?.scene.src, themed!.assets!.scene.src);
  assert.match(next?.hero ?? '', /^remix-assets\/[a-f0-9]{64}\.png$/);
  assert.deepEqual(obsoleteRemixAssetPaths(themed, next), []);
  assert.deepEqual(files.get('assets/scene.png'), png(3));
  assert.deepEqual(files.get('assets/hero.png'), png(4));
  // Saving the settings unchanged changes nothing.
  assert.deepEqual(await applyRemixSelection(spec, remixStateCustomization(next, spec), io, next), next);
});

test('a generated hero picture replaces the hero', async () => {
  const { files, io } = copyFiles({ 'assets/remix/hero-cat.png': png(4) });
  const state = await applyRemixSelection(spec, { hero: 'assets/remix/hero-cat.png' }, io);
  assert.match(state?.hero ?? '', /^remix-assets\/[a-f0-9]{64}\.png$/);
  assert.deepEqual(files.get('assets/hero.png'), png(4));
});

test('generated pictures must exist, be images and stay within the size limit', async () => {
  await assert.rejects(applyRemixSelection(spec, { themeId: 'ai-x', images: { scene: 'assets/missing.png' } }, copyFiles().io),
    (error: Error & { status?: number }) => error.status === 400 && /Unknown remix image assets\/missing\.png/.test(error.message));
  await assert.rejects(applyRemixSelection(spec, { themeId: 'ai-x', images: { scene: 'assets/page.png' } }, copyFiles({ 'assets/page.png': Buffer.from('<html>') }).io),
    (error: Error & { status?: number }) => error.status === 400 && /format/.test(error.message));
  const large = Buffer.concat([png(5), Buffer.alloc(4 * 1024 * 1024)]);
  await assert.rejects(applyRemixSelection(spec, { themeId: 'ai-x', images: { scene: 'assets/big.png' } }, copyFiles({ 'assets/big.png': large }).io),
    (error: Error & { status?: number }) => error.status === 400 && /4 MiB/.test(error.message));
});

test('uploaded pictures use the same 4 MiB limit on their decoded bytes', async () => {
  const dataUrl = (bytes: Buffer) => 'data:image/png;base64,' + bytes.toString('base64');
  // About 3.5 MiB decoded: its base64 text is longer than 4 MiB but the picture is within the limit.
  const fits = Buffer.concat([png(9), Buffer.alloc(3.5 * 1024 * 1024)]);
  const { files, io } = copyFiles();
  const state = await applyRemixSelection(spec, { themeId: 'ai-x', images: { scene: dataUrl(fits) } }, io);
  assert.deepEqual(files.get(state!.assets!.scene.src), fits);
  const large = Buffer.concat([png(9), Buffer.alloc(4 * 1024 * 1024)]);
  await assert.rejects(applyRemixSelection(spec, { themeId: 'ai-x', images: { scene: dataUrl(large) } }, copyFiles().io),
    (error: Error & { status?: number }) => error.status === 400 && /4 MiB/.test(error.message));
});

test('a sandbox path says the picture must be named inside the game', async () => {
  await assert.rejects(applyRemixSelection(spec, { themeId: 'ai-x', images: { scene: '/workspace/assets/remix/a.png' } }, copyFiles().io),
    (error: Error & { status?: number }) => error.status === 400 && /paths inside the game, such as assets\/remix\/scene\.png/.test(error.message));
});

test('files outside assets/ are still refused', async () => {
  await assert.rejects(applyRemixSelection(spec, { themeId: 'ai-x', images: { scene: 'index.png' } }, copyFiles({ 'index.png': png(6) }).io),
    (error: Error & { status?: number }) => error.status === 400 && /Unknown remix image/.test(error.message));
});

test('a drawn theme accepts both assets/remix/ and ./assets/remix/ paths generated by Kernel v2 media tools', async () => {
  const { files, io } = copyFiles({ 'assets/remix/ai-solar/scene.png': png(12), 'assets/remix/ai-solar/hero.png': png(13) });
  const state = await applyRemixSelection(spec, {
    themeId: 'ai-solar', images: { scene: './assets/remix/ai-solar/scene.png', hero: './assets/remix/ai-solar/hero.png' },
  }, io);
  assert.equal(state?.skinId, 'ai-solar');
  assert.match(state?.assets?.scene?.src ?? '', /^remix-assets\/[a-f0-9]{64}\.png$/);
  assert.match(state?.assets?.hero?.src ?? '', /^remix-assets\/[a-f0-9]{64}\.png$/);
  assert.deepEqual(files.get('assets/scene.png'), png(12));
  assert.deepEqual(files.get('assets/hero.png'), png(13));
  assert.equal(files.has('assets/remix/ai-solar/scene.png'), false);
  assert.equal(files.has('assets/remix/ai-solar/hero.png'), false);
});

test('a template hero picked after a drawn hero uses the template picture, not the drawing written over it', async () => {
  const skinned: GameRemixSpec = { ...spec, skins: [...spec.skins, { id: 'night', name: 'Night', thumb: 'assets/thumb.png', hero: 'assets/hero-night.png' }] };
  const { files, io } = copyFiles({ 'assets/hero-night.png': png(11), 'assets/remix/hero-cat.png': png(4) });
  const drawn = await applyRemixSelection(skinned, { hero: 'assets/remix/hero-cat.png' }, io);
  // The drawing replaced the template's own hero file.
  assert.deepEqual(files.get('assets/hero.png'), png(4));
  // The original skin's hero is picked for the night skin: its file still holds the drawing at this point.
  const night = await applyRemixSelection(skinned, { skinId: 'night', hero: 'assets/hero.png' }, io, drawn);
  assert.equal(night?.hero, 'assets/hero.png');
  assert.deepEqual(files.get('assets/hero-night.png'), png(2));
  assert.deepEqual(files.get('assets/hero.png'), png(2));
});
