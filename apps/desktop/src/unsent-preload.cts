/// <reference lib="dom" />
// Electron delays main-process script execution until loading finishes. Listen
// before first paint in the sandbox's isolated world. Retain no text and never
// mark page nodes.
const edited = new WeakSet<Element>();
let revision = 0;

function rememberEdit(event: Event): void {
  if (event.currentTarget === window) revision++;
  if (!event.isTrusted || !event.target) return;
  // A same-origin child has its own Node and Element constructors.
  const node = event.target as Node;
  const target = node.nodeType === Node.ELEMENT_NODE ? node as HTMLElement : node.parentElement;
  if (!target) return;
  if (target.matches("input,textarea")) {
    edited.add(target);
    return;
  }
  if (!target.isContentEditable) return;
  let host = target;
  while (host.parentElement?.isContentEditable) host = host.parentElement;
  edited.add(host);
}

// Capture edits in readable documents using the same isolated listener.
// Nested documents can finish loading before their containing iframe.
function track(view: Window): void {
  for (const type of ["input", "beforeinput", "paste"]) {
    EventTarget.prototype.addEventListener.call(view, type, rememberEdit, true);
  }
  EventTarget.prototype.addEventListener.call(view.document, "load", loaded, true);
}

function loaded(event: Event): void {
  const frame = event.target as HTMLIFrameElement | null;
  if (frame?.tagName === "IFRAME" || frame?.tagName === "FRAME") trackChild(frame);
}

function trackChild(frame: HTMLIFrameElement): void {
  const doc = frame.contentDocument;
  if (!doc?.defaultView) return;
  track(doc.defaultView);
  for (const child of Document.prototype.querySelectorAll.call(doc, "iframe,frame")) trackChild(child as HTMLIFrameElement);
}
track(window);

function visible(el: HTMLElement): boolean {
  return el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    Array.from(el.getClientRects()).some(rect => rect.width > 0 && rect.height > 0);
}

function hasUnsent(doc: Document, updating = false): boolean {
  const elements = Document.prototype.querySelectorAll.call(doc, "input,textarea,[contenteditable],iframe,frame");
  for (const el of elements as NodeListOf<HTMLElement>) {
    if (el.matches("iframe,frame")) {
      if (!updating && !visible(el)) continue;
      const child = (el as HTMLIFrameElement).contentDocument;
      if (child && hasUnsent(child, updating)) return true;
      continue;
    }
    // Ordinary close retains its existing child default-value rule. During
    // update a controlled field may mirror every edit into its default.
    const useHistory = updating || doc === document;
    if (useHistory && !edited.has(el)) continue;
    if (!visible(el) || el.matches(":disabled") ||
        el.closest('[inert],[aria-readonly="true"],[aria-disabled="true"],[role="search"],[role="searchbox"],search')) continue;
    if ([el.id, el.getAttribute("name"), el.getAttribute("placeholder"), el.getAttribute("aria-label")].some(
      label => /^(search(\b|box|input)|搜索|搜尋)/i.test(label ?? "")
    )) continue;
    if (el.matches("input,textarea")) {
      const field = el as HTMLInputElement | HTMLTextAreaElement;
      if (field.readOnly || !["text", "textarea", "email", "url", "tel"].includes(field.type)) continue;
      if (field.getAttribute("autocomplete")?.split(/\s+/).some(token =>
        ["current-password", "new-password", "one-time-code"].includes(token.toLowerCase()))) continue;
      if ((useHistory || field.value !== field.defaultValue) && field.value.trim()) return true;
    } else if (el.isContentEditable && el.innerText.trim()) return true;
  }
  return false;
}

Object.assign(window, {
  editRevision: () => hasUnsent(document, true) ? null : revision,
  hasUnsent: (updating = false) => hasUnsent(document, updating),
});
