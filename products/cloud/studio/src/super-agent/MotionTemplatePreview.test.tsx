// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { TemplatePlaybackStore } from '../motion/useTemplatePlayback';
import { MotionTemplatePreview, motionHoverClip } from './MotionTemplatePreview';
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
