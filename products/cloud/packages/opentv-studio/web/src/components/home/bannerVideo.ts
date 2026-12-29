import { isPageVisible, subscribePageVisibility } from '../../utils/pageVisibility';

export function watchBannerVideo(video: HTMLVideoElement, src: string | undefined, shouldPlay: boolean) {
  function sync() {
    if (!isPageVisible() || !src) {
      if (video.hasAttribute('src')) {
        video.pause();
        video.removeAttribute('src');
        video.load();
      }
      return;
    }
    if (video.getAttribute('src') !== src) video.src = src;
    if (!shouldPlay) {
      video.pause();
      return;
    }
    video.defaultMuted = video.muted = true;
    void video.play().catch((error: unknown) => {
      // Hiding the pane interrupts a pending play(), and autoplay may be blocked.
      if (error instanceof Error && (error.name === 'AbortError' || error.name === 'NotAllowedError')) return;
      console.warn('Banner preview unavailable');
    });
  }
  const stop = subscribePageVisibility(sync);
  sync();
  return stop;
}
