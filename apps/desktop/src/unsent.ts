import { fileURLToPath } from "node:url";

// Register before the editor's first navigation. Keep the script scoped to
// its partition and remove it when the account window is retired.
export function trackEdits(view: Electron.WebContents): void {
  const session = view.session;
  let id: string;
  try {
    id = session.registerPreloadScript({
      type: "frame", filePath: fileURLToPath(new URL("./unsent-preload.cjs", import.meta.url)),
    });
  } catch {
    // An unavailable preload must still leave the discard dialog usable.
    return;
  }
  view.once("destroyed", () => session.unregisterPreloadScript(id));
}

// This self-contained predicate also runs inside each child's isolated
// world. The child has no preload history, so compare live and default values.
function inspectInputs(edits?: WeakSet<Element>): boolean {
  const elements = Document.prototype.querySelectorAll.call(document, "input,textarea,[contenteditable]");
  for (const el of elements as NodeListOf<HTMLElement>) {
    if (edits && !edits.has(el)) continue;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
        !Array.from(el.getClientRects()).some(rect => rect.width > 0 && rect.height > 0) ||
        el.matches(":disabled") ||
        el.closest('[inert],[aria-readonly="true"],[aria-disabled="true"],[role="search"],[role="searchbox"],search')) continue;
    if ([el.id, el.getAttribute("name"), el.getAttribute("placeholder"), el.getAttribute("aria-label")].some(
      label => /^(search(\b|box|input)|搜索|搜尋)/i.test(label ?? "")
    )) continue;
    if (el.matches("input,textarea")) {
      const field = el as HTMLInputElement | HTMLTextAreaElement;
      if (field.readOnly || !["text", "textarea", "email", "url", "tel"].includes(field.type)) continue;
      if (field.getAttribute("autocomplete")?.split(/\s+/).some(token =>
        ["current-password", "new-password", "one-time-code"].includes(token.toLowerCase()))) continue;
      if ((edits || field.value !== field.defaultValue) && field.value.trim()) return true;
    } else if (el.isContentEditable && el.innerText.trim()) return true;
  }
  return false;
}

export const inputCheck: string = "(" + inspectInputs.toString() + ")";

export async function hasUnsent(view: Electron.WebContents): Promise<boolean> {
  // 999 is Electron's isolated preload world. Missing or malformed results
  // require consent, just like a rejected or timed-out probe.
  const result: unknown = await view.executeJavaScriptInIsolatedWorld(999, [{ code: "window.hasUnsent?.(" + inputCheck + ")" }]);
  return result !== false;
}
