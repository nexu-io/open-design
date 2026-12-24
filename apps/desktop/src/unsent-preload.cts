/// <reference lib="dom" />
// Electron delays main-process script execution until loading finishes. Listen
// before first paint in the sandbox's isolated world. Retain no text and never
// mark page nodes. contentDocument is null across origins.
const edited = new WeakSet<EventTarget>();
const watched = new WeakSet<Document>();

function watch(doc: Document | null): void {
  if (!doc || watched.has(doc)) return;
  watched.add(doc);
  doc.addEventListener("input", event => {
    if (event.isTrusted && event.target) edited.add(event.target);
  }, true);
  doc.addEventListener("load", event => {
    const frame = event.target as HTMLIFrameElement | null;
    if (frame?.matches?.("iframe,frame")) watch(frame.contentDocument);
  }, true);
  // Focus can enter a child editor while its resources are still loading.
  function watchChildren(): void {
    for (const frame of doc!.querySelectorAll<HTMLIFrameElement>("iframe,frame")) watch(frame.contentDocument);
  }
  doc.defaultView?.addEventListener("blur", watchChildren);
  watchChildren();
}

function visible(el: HTMLElement): boolean {
  return el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    Array.from(el.getClientRects()).some(rect => rect.width > 0 && rect.height > 0);
}

function hasUnsent(doc: Document): boolean {
  if (!watched.has(doc)) return true;
  for (const el of doc.querySelectorAll<HTMLElement>("input,textarea,[contenteditable],iframe,frame")) {
    if (el.matches("iframe,frame")) {
      const child = (el as HTMLIFrameElement).contentDocument;
      if (child && visible(el) && hasUnsent(child)) return true;
      continue;
    }
    if (!edited.has(el) || !visible(el) || el.matches(":disabled") ||
        el.closest('[inert],[aria-readonly="true"],[aria-disabled="true"],[role="search"],[role="searchbox"],search')) continue;
    if ([el.id, el.getAttribute("name"), el.getAttribute("placeholder"), el.getAttribute("aria-label")].some(
      label => /^(search(\b|box|input)|搜索|搜尋)/i.test(label ?? "")
    )) continue;
    if (el.matches("input,textarea")) {
      const field = el as HTMLInputElement | HTMLTextAreaElement;
      if (field.readOnly || !["text", "textarea", "email", "url", "tel"].includes(field.type)) continue;
      if (field.value.trim()) return true;
    } else if (el.isContentEditable && el.innerText.trim()) return true;
  }
  return false;
}

watch(document);
Object.assign(window, { hasUnsent: () => hasUnsent(document) });
