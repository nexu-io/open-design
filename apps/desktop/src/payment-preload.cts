/// <reference lib="dom" />
// Electron's popup handler does not identify the initiating frame. Keep one
// trusted main-document click in the isolated preload world. Studio can await
// its pending cloud-mode probe before opening plans, so allow up to one second.
if (window === window.top) {
  let click: { at: number; finished?: number; anchor?: HTMLAnchorElement } | undefined;
  const clear = (): void => { click = undefined; };
  EventTarget.prototype.addEventListener.call(window, "click", (event: Event) => {
    if (!event.isTrusted) return;
    clear();
    const control = event.composedPath().find(node => node instanceof Element &&
      node.matches('a[href],button,[role="button"],[role="link"]'));
    if (!control) return;
    const pending: NonNullable<typeof click> = {
      at: performance.now(), ...(control instanceof HTMLAnchorElement && { anchor: control }),
    };
    click = pending;
    // window.open synchronously reaches the main handler before this task
    // returns. Keep that boundary for popups with an ambiguous referrer.
    setTimeout(() => { pending.finished = Date.now(); }, 0);
  }, true);
  window.addEventListener("blur", clear);
  window.addEventListener("pagehide", clear);
  document.addEventListener("visibilitychange", clear);
  Object.assign(window, {
    takePaymentClick(requireAnchor: boolean, ambiguousPopupAt?: number) {
      const pending = click;
      clear();
      if (!pending || document.hidden || performance.now() - pending.at >= 1000) return false;
      let focused = document.activeElement;
      while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
      if (focused?.matches("iframe,frame")) return false;
      // Read after the page's onClick has rewritten the destination.
      if (requireAnchor || (ambiguousPopupAt !== undefined && pending.finished !== undefined &&
          ambiguousPopupAt > pending.finished)) return pending.anchor?.href;
      return true;
    },
  });
}
