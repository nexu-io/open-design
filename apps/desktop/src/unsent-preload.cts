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

// Editors may consume paste or beforeinput and write their own DOM without
// dispatching input. Observe the original trusted event before page handlers.
for (const type of ["input", "beforeinput", "paste"]) {
  EventTarget.prototype.addEventListener.call(window, type, rememberEdit, true);
}

function visible(el: HTMLElement): boolean {
  return el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    Array.from(el.getClientRects()).some(rect => rect.width > 0 && rect.height > 0);
}

function hasUnsent(doc: Document, scan?: { documents: number }): boolean {
  if (scan) scan.documents++;
  const elements = Document.prototype.querySelectorAll.call(doc, "input,textarea,[contenteditable],iframe,frame");
  for (const el of elements as NodeListOf<HTMLElement>) {
    if (el.matches("iframe,frame")) {
      if (!scan && !visible(el)) continue;
      const child = (el as HTMLIFrameElement).contentDocument;
      if (!child && scan) return true;
      if (child && hasUnsent(child, scan)) return true;
      continue;
    }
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

// For updates, account for every frame reported by Chromium, including
// frames outside the document query (e.g. shadow trees). An unreadable
// document has no trustworthy draft evidence. Ordinary close is unchanged.
function editRevision(frames: number): number | null {
  const scan = { documents: 0 };
  return hasUnsent(document, scan) || scan.documents !== frames ? null : revision;
}

Object.assign(window, { editRevision, hasUnsent: () => hasUnsent(document) });
