// @vitest-environment happy-dom
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { assert, expect, it, vi } from 'vitest';
import type { TemplatePlaybackStore } from '../motion/useTemplatePlayback';
import { MotionTemplatePreview, motionHoverClip } from './MotionTemplatePreview';
import { motionCards } from './motionStarterCards';
import clips from '../../../shared/motion-hover-clips.json';

const source = 'https://r.open-design.ai/files/4564758acd84fd2f95e35213799473c4811bead609a4ba11f846cd580c561beb';

it('only uses bundled excerpts for matching catalog videos', () => {
  expect(motionHoverClip(source, false)).toBeUndefined();
  expect(motionHoverClip(source)).toBe('/motion-hover/4564758acd84fd2f.mp4');
  expect(motionHoverClip(source.replace('4564', '0000'))).toBeUndefined();
  expect(motionHoverClip(source.replace('r.open-design.ai', 'example.org'))).toBeUndefined();
  const files = Object.keys(import.meta.glob('../../public/motion-hover/*.mp4'));
  expect(files.map(file => file.split('/').pop()).sort()).toEqual(clips.map(key => key + '.mp4'));
});

it('backs every Motion scene chip with real posters, film frames and preview files', () => {
  for (const card of motionCards) {
    const files = new Set([card.coverUrl, ...(card.filmFrames ?? [])]);
    if (card.preview?.poster) files.add(card.preview.poster);
    const video = card.preview?.video;
    assert.isDefined(video, card.id);
    if (video.startsWith('/')) {
      files.add(video);
    } else {
      // The portrait Cash App project uses the original catalog video's preview.
      const id = card.projectTemplate.id === 'starter-cash-app'
        ? 'motion-55c5fe84-fe5f-4be0-aadf-42fbb1c9b9db' : card.projectTemplate.id;
      const template = join(import.meta.dirname, '../../../library/templates/catalog', id, 'template.json');
      expect(video, card.id).toBe(JSON.parse(readFileSync(template, 'utf8')).entry.previewUrl);
      const clip = motionHoverClip(video, true);
      assert.isDefined(clip, card.id);
      files.add(clip);
    }
    for (const file of files) {
      expect(file, card.id).toMatch(/^\/(motion-starters|motion-hover|editor-assets)\/[\w.-]+$/);
      const asset = statSync(join(import.meta.dirname, '../../public', file));
      expect(asset.isFile(), file).toBe(true);
      expect(asset.size, file).toBeGreaterThan(0);
    }
  }
});

it('plays the opening while the original loads, hands off and releases playback on leave', () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  const root = createRoot(host);
  const playback: TemplatePlaybackStore = {
    isPlaying: () => true, subscribe: () => () => {}, getSnapshot: () => new Set(), setPriority: vi.fn(),
  };
  // happy-dom fires canplay synchronously when assigning src. Drive it explicitly.
  vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(() => {});
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  try {
    act(() => root.render(<MotionTemplatePreview id="bolt" src={source} active playback={playback} />));
    const [intro, full] = host.querySelectorAll('video');
    expect(play).toHaveBeenCalledOnce();
    act(() => intro.dispatchEvent(new Event('playing')));
    expect(intro.style.opacity).toBe('1');
    expect(full.style.opacity).toBe('0');
    Object.defineProperty(full, 'duration', { value: 20 });
    intro.currentTime = 1.5;
    act(() => full.dispatchEvent(new Event('canplay')));
    expect(full.currentTime).toBe(1.5);
    expect(play).toHaveBeenCalledTimes(2);
    act(() => full.dispatchEvent(new Event('playing')));
    expect(full.style.opacity).toBe('1');
    expect(intro.style.opacity).toBe('0');
    act(() => root.render(null));
    expect(pause.mock.contexts).toContain(full);
    expect(host.querySelector('video')).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.restoreAllMocks();
  }
});
