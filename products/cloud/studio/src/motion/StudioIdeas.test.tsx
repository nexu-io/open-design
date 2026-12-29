// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mediaEditorDestination } from './creativeStudios';
import { sceneExamples } from './sceneShowcase';
import { StudioIdeas, videoGuidePresets } from './StudioIdeas';

vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ t: (text: string, values?: Record<string, string>) => text.replace(/\{(\w+)\}/g, (match, key: string) => values?.[key] ?? match) }) }));

let root: Root, container: HTMLDivElement;
beforeEach(() => { container = document.createElement('div'); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('lets Image blend browse all three examples and use the selected one', async () => {
  const onPrompt = vi.fn();
  await act(async () => root.render(<StudioIdeas destination={mediaEditorDestination('image-blend')} onPrompt={onPrompt} />));
  const examples = sceneExamples['image-blend'];
  expect(examples).toHaveLength(3);
  const switcher = container.querySelector('.om-scene-hero-examples')!;
  expect(switcher.getAttribute('aria-label')).toBe('Try an idea');
  expect(container.querySelector('.om-canvas-head + .om-scene-hero-stage')).not.toBeNull();
  const thumbs = [...switcher.querySelectorAll<HTMLButtonElement>('button')];
  expect(thumbs.map(node => node.getAttribute('aria-label'))).toEqual(examples.map(example => example.title));
  expect(thumbs.map(node => node.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
  expect(container.querySelector('.om-canvas-head h2')?.textContent).toBe(examples[0].title);

  await act(async () => thumbs[2].click());
  expect(thumbs.map(node => node.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true']);
  expect(container.querySelector('.om-canvas-head h2')?.textContent).toBe(examples[2].title);
  expect(container.querySelector('.om-canvas-head p')?.textContent).toBe(examples[2].prompt);
  await act(async () => container.querySelector<HTMLButtonElement>('.om-canvas-idea-prompt')!.click());
  expect(onPrompt).toHaveBeenCalledExactlyOnceWith(examples[2].prompt);
});

it('shows one comparison image and no example switcher in the Image edit guide', async () => {
  await act(async () => root.render(<StudioIdeas destination={mediaEditorDestination('image-edit')} onPrompt={vi.fn()} />));
  expect(container.querySelectorAll('.om-scene-comparison img')).toHaveLength(1);
  expect(container.querySelector('.om-scene-hero-examples')).toBeNull();
});

it('renders X-hosted remix video templates in a referrer-safe iframe without a redundant remix button', async () => {
  vi.stubGlobal('IntersectionObserver', undefined);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const clip = 'https://video.twimg.com/amplify_video/12345/vid/avc1/1280x720/sample.mp4';
  await act(async () => root.render(
    <StudioIdeas
      destination={mediaEditorDestination('text-to-video')}
      onPrompt={vi.fn()}
      featuredExample={{
        title: 'Bridge Twin Supercar Drift',
        prompt: 'Twin supercars drifting in sync across a twilight suspension bridge.',
        poster: 'https://pbs.twimg.com/amplify_video_thumb/12345/img/poster.jpg',
        clip,
        posterAspect: 16 / 9,
      }}
    />,
  ));
  const iframe = container.querySelector<HTMLIFrameElement>('iframe.om-hub-lightbox-video')!;
  expect(iframe).not.toBeNull();
  expect(iframe.getAttribute('srcdoc')).toContain('no-referrer');
  expect(iframe.getAttribute('srcdoc')).toContain(clip);
  expect(iframe.getAttribute('srcdoc')).not.toMatch(/<video[^>]+\scontrols(?:\s|>)/);
  expect(container.querySelector('.om-canvas-idea-prompt')).toBeNull();
});

it.each([false, true])('only starts the control-free video guide in view (reduced motion: %s)', async reducedMotion => {
  let onIntersection: IntersectionObserverCallback;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { onIntersection = callback; }
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal('matchMedia', () => ({ matches: reducedMotion }));
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  await act(async () => root.render(<StudioIdeas destination={mediaEditorDestination('text-to-video')} onPrompt={vi.fn()}
    featuredExample={{ title: 'Guide', prompt: 'Create a sample video', poster: '/poster.webp', clip: '/clip.mp4' }} />));
  const video = container.querySelector('video')!;
  expect(video.controls).toBe(false);
  expect(video.muted).toBe(true);
  expect(video.loop).toBe(true);
  expect(video.hasAttribute('playsinline')).toBe(true);
  expect(video.autoplay).toBe(false);
  expect(play).not.toHaveBeenCalled();

  await act(async () => onIntersection!([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
  expect(video.autoplay).toBe(!reducedMotion);
  expect(play).toHaveBeenCalledTimes(reducedMotion ? 0 : 1);
  pause.mockClear();
  await act(async () => onIntersection!([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver));
  expect(video.autoplay).toBe(false);
  expect(pause).toHaveBeenCalled();
});

it.each(['text-to-video', 'video-camera-control', 'video-multi-shot'] as const)('shows the shared walkthrough for %s and copies its illustrated prompt into the composer', async scene => {
  const onPrompt = vi.fn();
  await act(async () => root.render(<StudioIdeas destination={mediaEditorDestination(scene)} onPrompt={onPrompt} />));
  expect([...container.querySelectorAll('ol li > :first-child h3')].map(h => h.textContent)).toEqual([
    '01Add references', '02Enter a prompt', '03Generate in one click',
  ]);
  expect(container.querySelector('.om-video-preset-tabs')).toBeNull();
  const prompt = container.querySelector('li:nth-child(2) p:has(strong)')!;
  expect([...prompt.querySelectorAll('strong')].map(node => node.textContent)).toEqual(['@Character reference', '@Scene reference']);
  expect(prompt.textContent).toBe('The camera orbits @Character reference as raindrops hang over the nighttime city in @Scene reference.');
  const player = container.querySelector('video')!;
  expect(container.querySelector('h2')?.textContent).toBe('Shoot an AI blockbuster in 3 steps');
  expect(player.controls).toBe(false);
  expect(player.muted).toBe(true);
  expect(player.loop).toBe(true);
  expect(player.getAttribute('src')).toContain('video-vfx-bullet.mp4');
  expect(player.getAttribute('poster')).toContain('create-video-poster.webp');
  const remix = container.querySelector<HTMLButtonElement>('button')!;
  expect(remix.textContent).toBe('Recreate this shot');
  expect(remix.querySelector('img')).toBeNull();
  await act(async () => remix.click());
  expect(onPrompt).toHaveBeenCalledExactlyOnceWith(prompt.textContent);
});

it('renders the interactive 3-step AI VFX storyboard, switches presets, and populates the active preset prompt on remix', async () => {
  const onPrompt = vi.fn();
  await act(async () => root.render(<StudioIdeas destination={mediaEditorDestination('image-to-video')} onPrompt={onPrompt} />));
  expect(container.querySelector('.om-video-steps-stage')).not.toBeNull();
  expect(container.querySelectorAll('.om-video-step-card')).toHaveLength(3);
  expect(container.querySelector('video.om-step-output-art')).not.toBeNull();
  expect(container.querySelector('progress, [role="progressbar"]')).toBeNull();

  const presetTabs = [...container.querySelectorAll<HTMLButtonElement>('.om-video-preset-tab')];
  expect(presetTabs).toHaveLength(3);
  expect(presetTabs.map(btn => btn.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);

  await act(async () => presetTabs[1].click());
  expect(presetTabs.map(btn => btn.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);

  const remix = container.querySelector<HTMLButtonElement>('.om-video-remix-bar')!;
  expect(remix).not.toBeNull();
  await act(async () => remix.click());
  expect(onPrompt).toHaveBeenCalledExactlyOnceWith(videoGuidePresets[1].fullPrompt);
});

it('browses image examples separately from applying the prompt on each card', async () => {
  const onPrompt = vi.fn();
  await act(async () => root.render(<StudioIdeas destination={mediaEditorDestination('text-to-image')} onPrompt={onPrompt} />));
  const cards = [...container.querySelectorAll('.om-canvas-card')];
  expect(cards).toHaveLength(5);
  const selectors = cards.map(card => card.querySelector<HTMLButtonElement>('button[aria-pressed]')!);
  expect(selectors[0].getAttribute('aria-pressed')).toBe('true');
  await act(async () => selectors[2].click());
  expect(selectors[2].getAttribute('aria-pressed')).toBe('true');
  expect(onPrompt).not.toHaveBeenCalled();

  const remix = cards[1].querySelector<HTMLButtonElement>('button[aria-label="Remix · Exploding gold powder stage"]')!;
  await act(async () => remix.click());
  expect(selectors[1].getAttribute('aria-pressed')).toBe('true');
  expect(onPrompt).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('an exploding cloud of fine golden dust'));
});
