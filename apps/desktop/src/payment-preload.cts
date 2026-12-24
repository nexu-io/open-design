/// <reference lib="dom" />
// A popup's Electron handler has no initiating-frame or user-gesture field.
// Only a trusted click in this document can authorize one external launch.
// This function lives exclusively in the isolated preload world.
if (window === window.top) {
  let clickedAt = -Infinity;
  EventTarget.prototype.addEventListener.call(window, "click", (event: Event) => {
    if (event.isTrusted) clickedAt = performance.now();
  }, true);
  Object.assign(window, {
    takePaymentClick() {
      const recent = performance.now() - clickedAt < 1000;
      clickedAt = -Infinity;
      return recent && !document.activeElement?.matches("iframe,frame");
    },
  });
}
