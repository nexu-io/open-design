import { attachProfileScript } from "./profile-scripts.js";

// Register before the editor's first navigation. Keep the script scoped to
// its partition and remove it when the account window is retired.
export function trackEdits(view: Electron.WebContents): void {
  try { attachProfileScript(view, "./unsent-preload.cjs"); }
  catch { /* Missing evidence requires explicit discard. */ }
}

// Studio can vouch for its own fields, never for an embedded preview.
export async function hasUnsent(view: Electron.WebContents, updating = false, framesOnly = false): Promise<boolean> {
  // 999 is Electron's isolated preload world. Missing or malformed results
  // require consent, just like a rejected or timed-out probe.
  const result: unknown = await view.executeJavaScriptInIsolatedWorld(999, [{ code: `window.hasUnsent?.(${updating},${framesOnly})` }]);
  if (typeof result !== "boolean") throw Error("Unknown draft state");
  return result;
}
