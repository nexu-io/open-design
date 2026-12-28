import { expect, it } from 'vitest';
import { showcaseImages, showcaseVideos } from './signInShowcaseImages';

it('pins each sign-in poster and clip to a unique immutable WebP or MP4 with intrinsic dimensions', () => {
  const images = Object.values(showcaseImages).flat();
  const videos = Object.values(showcaseVideos);
  expect(showcaseImages.games).toHaveLength(16);
  expect(images).toHaveLength(24);
  expect(videos).toHaveLength(4);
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
