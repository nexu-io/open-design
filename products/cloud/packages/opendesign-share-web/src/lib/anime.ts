export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function animateWithMotion(
  target: HTMLElement,
  params: { translateX?: number[]; duration?: number; ease?: string },
): { cancel: () => void } | undefined {
  if (prefersReducedMotion() || typeof target.animate !== 'function') return undefined;
  const xs = params.translateX ?? [0];
  const keyframes = xs.map(x => ({ transform: `translateX(${x}px)` }));
  const animation = target.animate(keyframes, {
    duration: params.duration ?? 300,
    easing: 'cubic-bezier(0.25, 0.46, 0.45, 0.94)',
  });
  return {
    cancel() {
      animation.cancel();
    },
  };
}
