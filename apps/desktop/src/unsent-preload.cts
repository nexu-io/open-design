/// <reference lib="dom" />
// Electron delays main-process script execution until loading finishes. Listen
// before first paint in the sandbox's isolated world. Retain no text and never
// mark page nodes.
const edited = new WeakSet<Element>();
let revision = 0;

function rememberEdit(event: Event): void {
  revision++;
  if (!event.isTrusted || !(event.target instanceof Node)) return;
  const target = event.target instanceof Element ? event.target : event.target.parentElement;
  if (!target) return;
  if (target.matches("input,textarea")) {
    edited.add(target);
    return;
  }
  if (!(target instanceof HTMLElement) || !target.isContentEditable) return;
  let host = target;
  while (host.parentElement?.isContentEditable) host = host.parentElement;
  edited.add(host);
}

// Observe trusted edits before page handlers, including intercepted paste.
for (const type of ["input", "beforeinput", "paste"]) {
  EventTarget.prototype.addEventListener.call(window, type, rememberEdit, true);
}

Object.assign(window, {
  editRevision: () => revision,
  hasUnsent: (inspect: (edits: WeakSet<Element>) => boolean) => inspect(edited),
});
