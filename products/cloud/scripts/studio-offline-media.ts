// Motion renders these local starter loops and first frames while waiting for
// the full template video. Include only the named clips from the built Studio.
const motionLoops = new Set([
  'editor-assets/motion-social-reel.mp4',
  ...['decision-tree', 'nyt-graph', 'starter-arrow', 'starter-audio', 'starter-bold', 'starter-cube', 'starter-halo', 'starter-highlight', 'starter-pieces', 'starter-salsa', 'starter-serum', 'starter-slides', 'starter-tracks', 'starter-type', 'starter-wallet']
    .map(id => 'motion-starters/' + id + '.mp4'),
]);

export function isOfflineStudioMedia(file: string): boolean {
  if (file.startsWith('studio/build/') && motionLoops.has(file.slice('studio/build/'.length))) return true;
  // Vite fingerprints the welcome soundtrack used by the Studio music example and the
  // Sound Studio template previews (sceneShowcase.ts), which play offline on its home page.
  if (/^studio\/build\/editor-assets\/(?:soundtrack|score|reveal-cues|flight-effects|sfx-(?:pad|chime|success|click|whoosh|impact|riser|typing))-[\w-]+\.m4a$/.test(file)) return true;
  // Vite fingerprints bundled voice audition samples used by Sound Studio Speech (Kokoro-82M Apache-2.0 and BytePlus Vivi).
  if (/^studio\/build\/editor-assets\/(?:kokoro-(?:af|am)_[a-z]+|byteplus-[a-z0-9_]+)-[\w-]+\.m4a$/.test(file)) return true;
  // The local MCP handbook plays these two bundled editing demonstrations offline.
  if (/^studio\/build\/editor-assets\/(?:studio-editing|template-brief)-[\w-]+\.mp4$/.test(file)) return true;
  // Video Studio hero banner and three-step guide loop these three bundled VFX showcase clips offline.
  if (/^studio\/build\/editor-assets\/video-vfx-(?:bullet|liquid|fpv)-[\w-]+\.mp4$/.test(file)) return true;
  // Featured model cards can play their short previews in offline Studio workspaces.
  if (/^studio\/build\/editor-assets\/(?:explore-featured-(?:nano-banana-3|happywan|seedance-2-[56])|home-seedance-2-6)-[\w-]+\.mp4$/.test(file)) return true;
  return false;
}

export function isPublicMotionLoop(file: string): boolean {
  return file.startsWith('studio/public/') && motionLoops.has(file.slice('studio/public/'.length));
}
