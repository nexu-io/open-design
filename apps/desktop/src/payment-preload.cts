/// <reference lib="dom" />
// Electron's popup handler does not identify the initiating frame. Keep one
// trusted main-document click in the isolated preload world. Studio can await
// its pending cloud-mode probe before opening plans, so allow up to one second.
if (window === window.top) {
  let click: { at: number; finished?: number; anchor?: HTMLAnchorElement; button?: number } | undefined;
  let sequence = 0;
  const observers = new Map<string, (id: number) => void>();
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
      at: performance.now(), ...(anchor && { anchor }),
    };
    click = pending;
    // Resolve both outstanding isolated-world reads around dispatch. A
    // missing observer or interrupted event cannot grant a button popup.
    const start = observers.get("start");
    const end = observers.get("end");
    if (button && !anchor && start && end) {
      observers.clear();
      const id = ++sequence;
      start(id);
      const finish = (current: Event): void => {
        if (current !== event) return;
        pending.button = id;
        end(id);
      };
      window.addEventListener(event.type, finish);
      setTimeout(() => {
        window.removeEventListener(event.type, finish);
        end(id);
      }, 0);
    }
    setTimeout(() => {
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
    const same = destination.origin === window.location?.origin;
    if (destination.protocol !== "https:" && !same) return;
    // Stop same-tab file links before beforeunload. The main process still
    // decides which Studio destinations can leave the editor.
    const file = (same || destination.hostname === "apps.open-design.ai" || destination.hostname === "open-design.ai") &&
      /^\/(?:studio\/)?api\/projects\/[^/]+\/(?:raw|powered)(?:\/|$)/.test(destination.pathname);
    if (!file) {
      if (same && destination.hostname !== "open-design.ai") return;
      if (destination.hostname === "apps.open-design.ai") return;
      if (destination.hostname === "open-design.ai" &&
          /^\/(?:studio(?:\/|$)|(?:[^/]+\/)?pricing\/?$)/i.test(destination.pathname)) return;
    }
    event.preventDefault();
    if (click && performance.now() - click.at < 1000 &&
        (click.anchor?.href === destination.href || (file && !click.anchor && click.button === undefined))) {
      window.open(destination.href, "_blank", "noopener,noreferrer");
    }
  });
  Object.assign(window, {
    nextButtonBoundary(edge: string) {
      return new Promise<number>(resolve => observers.set(edge, resolve));
    },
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
        finished: pending.finished,
      };
    },
  });
}
