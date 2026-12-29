// @vitest-environment happy-dom

import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanupMounted, mountHost } from '../components/ui/mountHost.testHelpers';
import { PromptStarterCard } from './PromptStarterCard';

afterEach(() => {
  cleanupMounted();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps the Motion poster mounted while buffering and after playback fails', () => {
  vi.stubGlobal('IntersectionObserver', undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  const host = mountHost(
    <PromptStarterCard
      coverUrl="/poster.webp"
      title="Launch film"
      film={{ label: 'Launch', covers: ['/poster.webp'] }}
      preview={{ video: '/launch.mp4', aspect: 'landscape' }}
      onClick={vi.fn()}
    >
      Launch
    </PromptStarterCard>,
  );
  const film = host.querySelector('.om-sa-starter-film')!;
  const poster = film.querySelector('img')!;
  const video = film.querySelector('video')!;
  expect(poster.getAttribute('src')).toBe('/poster.webp');
  expect(video.style.visibility).toBe('hidden');
  act(() => { video.dispatchEvent(new Event('playing')); });
  expect(video.style.visibility).toBe('visible');
  act(() => { video.dispatchEvent(new Event('error')); });
  expect(video.style.visibility).toBe('hidden');
  expect(film.querySelector('img')).toBe(poster);
});

it('shows the result on keyboard focus, dismisses on Escape and fills only on click', async () => {
  const onClick = vi.fn();
  const host = mountHost(
    <PromptStarterCard
      title="Browse the product gallery"
      coverUrl="/thumb.webp"
      preview={{ poster: '/page.webp', aspect: 'mobile' }}
      onClick={onClick}
    >
      Product detail page
    </PromptStarterCard>,
  );
  const card = host.querySelector('button')!;
  const preview = () => document.querySelector('[role="tooltip"]');
  expect(card.hasAttribute('title')).toBe(false);
  expect(preview()).toBeNull();
  await act(async () => card.focus());
  expect(card.getAttribute('aria-describedby')).toBe(preview()?.id);
  expect(preview()?.querySelector('img')?.getAttribute('src')).toBe('/page.webp');
  expect(preview()?.textContent).toBe('Product detail page');
  await act(async () => {
    card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(preview()).toBeNull();
  expect(onClick).not.toHaveBeenCalled();
  await act(async () => card.blur());
  await act(async () => card.focus());
  expect(preview()).not.toBeNull();
  await act(async () => card.click());
  expect(onClick).toHaveBeenCalledTimes(1);
  expect(preview()).toBeNull();
});

it('keeps the thumbnail out of the film preview unless playback fails', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  const host = mountHost(
    <PromptStarterCard
      coverUrl="/thumb.webp"
      title="Aesthetics"
      preview={{ video: '/launch.mp4', aspect: 'landscape' }}
      onClick={vi.fn()}
    >
      Product launch film
    </PromptStarterCard>,
  );
  const card = host.querySelector('button')!;
  await act(async () => card.focus());
  const preview = document.querySelector('[role="tooltip"]')!;
  const video = preview.querySelector('video')!;
  expect(card.querySelector('img')?.getAttribute('src')).toBe('/thumb.webp');
  expect(preview.querySelector('img')).toBeNull();
  expect(video.hasAttribute('poster')).toBe(false);
  act(() => { video.dispatchEvent(new Event('playing')); });
  expect(video.style.visibility).toBe('visible');
  expect(preview.querySelector('img')).toBeNull();
  act(() => { video.dispatchEvent(new Event('error')); });
  expect(preview.querySelector('img')?.getAttribute('src')).toBe('/thumb.webp');
});

it('plays the website scroll preview only while hovered without applying it', async () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const onClick = vi.fn();
  const host = mountHost(
    <PromptStarterCard
      coverUrl="/thumb.webp"
      title="Explore the collection"
      preview={{ poster: '/site.webp', video: '/site.mp4', aspect: 'desktop' }}
      onClick={onClick}
    >
      Interactive brand site
    </PromptStarterCard>,
  );
  const card = host.querySelector('button')!;
  expect(play).not.toHaveBeenCalled();
  act(() => {
    card.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    card.dispatchEvent(new MouseEvent('mouseenter'));
    card.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
  const preview = document.querySelector('[role="tooltip"]')!;
  expect(preview.querySelector('img')?.getAttribute('src')).toBe('/site.webp');
  const video = preview.querySelector('video')!;
  expect(video.getAttribute('src')).toBe('/site.mp4');
  expect(video.muted && video.loop).toBe(true);
  expect(play).toHaveBeenCalledTimes(1);
  act(() => { video.dispatchEvent(new Event('playing')); });
  expect(video.style.visibility).toBe('visible');
  expect(onClick).not.toHaveBeenCalled();
  act(() => {
    card.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
    card.dispatchEvent(new MouseEvent('mouseleave'));
  });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(document.querySelector('[role="tooltip"]')).toBeNull();
  expect(pause).toHaveBeenCalled();
  expect(video.hasAttribute('src')).toBe(false);
});

it('shows just the website still when reduced motion is requested', async () => {
  const matchMedia = window.matchMedia.bind(window);
  vi.spyOn(window, 'matchMedia').mockImplementation(query => {
    const media = matchMedia(query);
    if (query === '(prefers-reduced-motion: reduce)') Object.defineProperty(media, 'matches', { value: true });
    return media;
  });
  const host = mountHost(
    <PromptStarterCard
      coverUrl="/thumb.webp"
      title="Explore the collection"
      preview={{ poster: '/site.webp', video: '/site.mp4', aspect: 'desktop' }}
      onClick={vi.fn()}
    >
      Interactive brand site
    </PromptStarterCard>,
  );
  await act(async () => host.querySelector('button')!.focus());
  const preview = document.querySelector('[role="tooltip"]')!;
  expect(preview.querySelector('img')?.getAttribute('src')).toBe('/site.webp');
  expect(preview.querySelector('video')).toBeNull();
});
