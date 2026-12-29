// React 19 ref cleanup cancels the animation and releases the media query.
export function animateSpinner(icon: SVGSVGElement | null) {
  if (!icon?.closest('[data-od-product="opentv"]') || !icon.animate) return;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let animation: Animation | undefined;
  const sync = () => {
    animation?.cancel();
    if (!reduced.matches) {
      animation = icon.animate(
        [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }],
        { duration: 900, iterations: Infinity },
      );
      // Cancellation rejects the finished promise, including during unmount.
      void animation.finished.catch(() => {});
    }
  };
  sync();
  reduced.addEventListener('change', sync);
  return () => {
    reduced.removeEventListener('change', sync);
    animation?.cancel();
  };
}
