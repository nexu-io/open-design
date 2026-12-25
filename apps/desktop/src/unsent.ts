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

export async function hasUnsent(view: Electron.WebContents, updating = false): Promise<boolean> {
  // 999 is Electron's isolated preload world. Missing or malformed results
  // require consent, just like a rejected or timed-out probe.
  const result: unknown = await view.executeJavaScriptInIsolatedWorld(999, [{ code: updating ? "window.hasUnsent?.(true)" : "window.hasUnsent?.()" }]);
  return result !== false;
}
