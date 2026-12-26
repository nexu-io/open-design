/// <reference lib="dom" />
// Electron's popup handler does not identify the initiating frame. Keep one
// trusted main-document click in the isolated preload world. Studio can await
// its pending cloud-mode probe before opening plans, so allow up to one second.
if (window === window.top) {
  let click: { at: number; started: number; finished?: number; taskEnd?: number; anchor?: HTMLAnchorElement; button: boolean } | undefined;
  const clear = (): void => { click = undefined; };
  const remember = (event: Event): void => {
    if (!event.isTrusted) return;
    clear();
    if (event.type === "auxclick" && (event as MouseEvent).button !== 1) return;
    const path = event.composedPath();
    const anchor = path.find((node): node is HTMLAnchorElement =>
      node instanceof HTMLAnchorElement && node.hasAttribute("href"));
    const button = path.some(node => node instanceof Element && node.matches('button,[role="button"]'));
    if (!anchor && !button && !path.some(node => node instanceof Element && node.matches('[role="link"]'))) return;
    const pending: NonNullable<typeof click> = {
      at: performance.now(), started: Date.now(), button, ...(anchor && { anchor }),
    };
    click = pending;
    // Register during capture so existing window-level delegates run first.
    const end = (current: Event): void => {
      if (current !== event) return;
      pending.taskEnd = Date.now();
      // A child can answer postMessage in the same millisecond as dispatch.
      // Close this clock tick before yielding to it, only for unbound buttons
      // with child frames. Fail closed if the wall clock stalls.
      if (pending.button && !pending.anchor && window.length) {
        const limit = performance.now() + 2;
        while (Date.now() === pending.taskEnd) {
          if (performance.now() >= limit) { pending.button = false; break; }
        }
      }
    };
    window.addEventListener(event.type, end);
    // window.open synchronously reaches the main handler before this task
    // returns. Keep that boundary for popups with an ambiguous referrer.
    setTimeout(() => {
      window.removeEventListener(event.type, end);
      pending.taskEnd ??= Date.now();
      pending.finished = Date.now();
    }, 0);
  };
  for (const type of ["click", "auxclick"]) {
    EventTarget.prototype.addEventListener.call(window, type, remember, true);
  }
  window.addEventListener("blur", clear);
  window.addEventListener("pagehide", clear);
  document.addEventListener("visibilitychange", clear);
  // A same-tab link reaches beforeunload before Electron's will-navigate.
  // Cancel the default action earlier, then use the same denied-popup path
  // as a target=_blank link. No page data is passed through a new bridge.
  window.navigation.addEventListener("navigate", event => {
    if (!event.isTrusted || !event.cancelable || event.downloadRequest !== null || event.formData) return;
    const destination = new URL(event.destination.url);
    if (destination.protocol !== "https:" || destination.hostname === "apps.open-design.ai") return;
    // Leave Studio navigation, sign-in and billing to their existing handlers.
    if (destination.hostname === "open-design.ai" &&
        /^\/(?:studio(?:\/|$)|(?:[^/]+\/)?pricing\/?$)/i.test(destination.pathname)) return;
    event.preventDefault();
    if (click?.anchor?.href === destination.href && performance.now() - click.at < 1000) {
      window.open(destination.href, "_blank", "noopener,noreferrer");
    }
  });
  Object.assign(window, {
    takeLinkClick() {
      const pending = click;
      clear();
      if (!pending || document.hidden || performance.now() - pending.at >= 1000) return;
      let focused = document.activeElement;
      while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
      if (focused?.matches("iframe,frame")) return;
      // Read after the page's onClick has rewritten the destination.
      return {
        href: pending.anchor?.href, button: pending.button,
        websiteHref: pending.anchor?.hostname === "open-design.ai" ? pending.anchor.getAttribute("href") ?? "" : undefined,
        started: pending.started,
        taskEnd: pending.taskEnd, finished: pending.finished,
      };
    },
  });
}
