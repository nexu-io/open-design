// Hiding a pane in the parent page doesn't change the iframe's document.hidden.
// Keep the host signal independent of the browser tab and the frame's geometry.
let hostVisible = true;
let inView = true;
const listeners = new Set<() => void>();
let observer: IntersectionObserver | undefined;

export function isPageVisible() {
  return !document.hidden && hostVisible && inView;
}

function notify() {
  for (const listener of listeners) listener();
}

export function syncHostVisibility(event: MessageEvent) {
  if (!window.parent || window.parent === window || event.source !== window.parent) return;
  const message = event.data;
  const studio = message?.type === 'opentv:host-sync' && event.origin === window.location.origin;
  const dsh = message?.type === 'opentv:visibility' && message.source === 'opentv-dsh';
  if ((!studio && !dsh) || typeof message.visible !== 'boolean' || message.visible === hostVisible) return;
  hostVisible = message.visible;
  notify();
}

export function subscribePageVisibility(listener: () => void) {
  if (!listeners.size) {
    document.addEventListener('visibilitychange', notify);
    if (window.parent && window.parent !== window) {
      window.addEventListener('message', syncHostVisibility);
      // Hosts that only toggle display:none don't send a message.
      if (typeof IntersectionObserver !== 'undefined') {
        observer = new IntersectionObserver((entries, source) => {
          const entry = entries.at(-1);
          if (observer !== source || !entry || inView === entry.isIntersecting) return;
          inView = entry.isIntersecting;
          notify();
        });
        observer.observe(document.documentElement);
      }
    }
  }
  listeners.add(listener);
  return () => {
    if (!listeners.delete(listener) || listeners.size) return;
    document.removeEventListener('visibilitychange', notify);
    window.removeEventListener('message', syncHostVisibility);
    observer?.disconnect();
    observer = undefined;
    inView = true;
  };
}
