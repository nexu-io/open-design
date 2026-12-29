// Recompute wall-clock values on return. Pollers with their own wake handler
// can pass null to wait for the next interval instead.
export function visibleInterval(tick: () => void, ms: number, onVisible: (() => void) | null = tick) {
  let timer: number | undefined;
  function sync() {
    window.clearInterval(timer);
    if (document.hidden) return;
    timer = window.setInterval(tick, ms);
    onVisible?.();
  }
  sync();
  document.addEventListener('visibilitychange', sync);
  return () => {
    document.removeEventListener('visibilitychange', sync);
    window.clearInterval(timer);
  };
}
