import { expect, it } from 'vitest';
import { modelIcons, showcaseImages, showcaseVideos } from './signInShowcaseImages';

it('pins each sign-in poster and clip to a unique immutable WebP or MP4 with intrinsic dimensions', () => {
  const images = Object.values(showcaseImages);
  const videos = Object.values(showcaseVideos);
  expect(images).toHaveLength(8);
  expect(videos).toHaveLength(3);
  const hashes = new Set<string>();
  for (const [extension, assets] of [['webp', images], ['mp4', videos]] as const) {
    for (const { url, bytes, sha256, width, height, alt } of assets) {
      expect(sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(url).toBe(`https://releases.open-design.ai/open-game/media/sha256/${sha256}.${extension}`);
      expect(hashes.has(sha256)).toBe(false);
      hashes.add(sha256);
      expect([bytes, width, height].every(value => Number.isSafeInteger(value) && value > 0)).toBe(true);
      expect(alt.trim()).not.toBe('');
    }
  }
});

it('keeps a local fallback for each model and ten distinct content-addressed SVGs', () => {
  expect(modelIcons).toHaveLength(11);
  const remote = modelIcons.filter(icon => icon.src !== icon.fallback);
  expect(new Set(remote.map(icon => icon.src)).size).toBe(10);
  for (const { src } of remote) {
    expect(src).toMatch(/^https:\/\/releases\.open-design\.ai\/open-game\/media\/sha256\/[a-f0-9]{64}\.svg$/);
  }
  for (const { fallback } of modelIcons) expect(fallback).toMatch(/^\/design-system\/providers\/.+\.svg$/);
});
