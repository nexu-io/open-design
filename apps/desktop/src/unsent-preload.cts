/// <reference lib="dom" />
// Electron delays main-process script execution until loading finishes. Listen
// before first paint in the sandbox's isolated world. Retain no text and never
// mark page nodes.
const edited = new WeakSet<Element>();
let revision = 0;
let watching: { token: number; resolve: (edited: boolean) => void } | undefined;

function rememberEdit(event: Event): void {
  if (!event.isTrusted) return;
  revision++;
  watching?.resolve(true);
  if (!(event.target instanceof Node)) return;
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

// Editors may consume paste or beforeinput and write their own DOM without
// dispatching input. Observe the original trusted event before page handlers.
const observed = new WeakSet<Document>();
function observe(doc: Document): void {
  if (observed.has(doc) || !doc.defaultView) return;
  observed.add(doc);
  for (const type of ["input", "beforeinput", "paste"]) {
    EventTarget.prototype.addEventListener.call(doc.defaultView, type, rememberEdit, true);
  }
  doc.addEventListener("load", event => {
    const child = (event.target as HTMLIFrameElement | null)?.contentDocument;
    if (child) observe(child);
  }, true);
}
observe(document);

function observeFrames(doc: Document): void {
  for (const frame of doc.querySelectorAll("iframe,frame") as NodeListOf<HTMLIFrameElement>) {
    const child = frame.contentDocument;
    if (!child) continue;
    observe(child);
    observeFrames(child);
  }
}

function visible(el: HTMLElement): boolean {
  return el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    Array.from(el.getClientRects()).some(rect => rect.width > 0 && rect.height > 0);
}

function hasUnsent(doc: Document, updating = false, framesOnly = false): boolean {
  const elements = Document.prototype.querySelectorAll.call(doc, "input,textarea,[contenteditable],iframe,frame");
  for (const el of elements as NodeListOf<HTMLElement>) {
    if (el.matches("iframe,frame")) {
      if (updating || !visible(el)) continue;
      const child = (el as HTMLIFrameElement).contentDocument;
      if (child && hasUnsent(child)) return true;
      continue;
    }
    if (framesOnly) continue;
    // A child may accept input before load or replace its document. Inspect
    // its current controls without relying on event history in that frame.
    if (doc === document && !edited.has(el)) continue;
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
      if ((doc === document || field.value !== field.defaultValue) && field.value.trim()) return true;
    } else if (el.isContentEditable && el.innerText.trim()) return true;
  }
  return false;
}

// A preview can accept edits before load and synchronize its default value.
// Report only the presence of visible editable text, including prefilled text.
function hasPreviewText(doc: Document): boolean {
  for (const frame of Document.prototype.querySelectorAll.call(doc, "iframe,frame") as NodeListOf<HTMLIFrameElement>) {
    const child = frame.contentDocument;
    if (!child || !visible(frame)) continue;
    const fields = Document.prototype.querySelectorAll.call(child, "input:read-write,textarea:read-write,[contenteditable]:read-write");
    for (const el of fields as NodeListOf<HTMLElement>) {
      if (!visible(el) || el.closest('[inert],[aria-readonly="true"],[aria-disabled="true"]')) continue;
      const text = el.matches("input,textarea") ? (el as HTMLInputElement | HTMLTextAreaElement).value : el.innerText;
      if (text.trim()) return true;
    }
    if (hasPreviewText(child)) return true;
  }
  return false;
}

Object.assign(window, {
  editRevision: (includeDraft = false) => {
    observeFrames(document);
    return !includeDraft && hasUnsent(document, true) ? null : revision;
  },
  watchLeave: (expected: number, token: number) => new Promise<boolean>(resolve => {
    watching?.resolve(false);
    watching = { token, resolve };
    if (revision !== expected) resolve(true);
  }),
  releaseLeave: (token: number) => {
    if (watching?.token !== token) return;
    watching.resolve(false);
    watching = undefined;
  },
  hasUnsent: (updating = false, framesOnly = false) => hasUnsent(document, updating, framesOnly),
  hasPreviewText: () => hasPreviewText(document),
});
