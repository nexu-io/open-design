import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export async function verifyStudioClips(studioClips: string[], root = '.') {
  const starters = ['editor-assets/motion-social-reel.mp4', ...[
    'decision-tree', 'nyt-graph', 'starter-arrow', 'starter-audio', 'starter-bold', 'starter-cube', 'starter-halo',
    'starter-highlight', 'starter-pieces', 'starter-salsa', 'starter-serum', 'starter-slides', 'starter-tracks', 'starter-type', 'starter-wallet',
  ].map(id => 'motion-starters/' + id + '.mp4')];
  let bytes = 0;
  for (const file of starters) {
    const built = 'studio/build/' + file;
    assert(studioClips.includes(built), 'Missing starter preview: ' + file);
    const data = await readFile(path.join(root, built));
    assert.deepEqual(data, await readFile('studio/public/' + file));
    bytes += data.length;
  }
  assert(bytes <= 2 * 1024 * 1024, 'Keep offline starter loops within 2 MiB');
  const studioClipSources = [
    ['mcp-gallery', 'studio-editing'],
    ['mcp-gallery', 'template-brief'],
    ['scene-art', 'video-vfx-bullet'],
    ['scene-art', 'video-vfx-liquid'],
    ['scene-art', 'video-vfx-fpv'],
    ['model-hubs/nano-banana-3', 'explore-featured-nano-banana-3'],
    ['model-hubs/hellowan', 'explore-featured-happywan'],
    ['model-hubs/seedance-2-5', 'explore-featured-seedance-2-5'],
    ['model-hubs/seedance-2-6', 'explore-featured-seedance-2-6'],
    ['../super-agent/art', 'home-seedance-2-6'],
  ];
  assert.equal(studioClips.length, studioClipSources.length + starters.length, 'Studio ships only the registered offline video previews');
  for (const [directory, name] of studioClipSources) {
    const built = studioClips.find(file => new RegExp(`^studio/build/editor-assets/${name}-[\\w-]+\\.mp4$`).test(file));
    assert(built, `Missing offline Studio preview: ${name}`);
    assert.deepEqual(await readFile(path.join(root, built)), await readFile(`studio/src/motion/${directory}/${name}.mp4`));
  }
}
