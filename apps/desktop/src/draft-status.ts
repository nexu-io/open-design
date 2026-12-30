import { DraftStatusSchema, type DraftStatus } from "@open-design/bridge-contract";
import { draftAnswer } from "@open-design/desktop-core";
import type { WebContents } from "electron";
import { isStudioSite } from "./project-route.js";

// Ask only the committed top-level Studio page. Previews and older Studio
// versions have no answer, and the shell then inspects the page itself.
async function ask(view: WebContents, code: string, budgetMs: number): Promise<unknown> {
  if (view.isDestroyed() || !isStudioSite(view.getURL())) return null;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), budgetMs); });
  // Frame calls also answer while the close probe is still loading.
  try { return await Promise.race([view.mainFrame.executeJavaScript(code), timeout]); }
  catch {
    // fail-open: no answer never counts as saved, the shell inspects the page.
    return null;
  }
  finally { clearTimeout(timer); }
}

export async function readDrafts(view: WebContents): Promise<DraftStatus | null> {
  return DraftStatusSchema.safeParse(await ask(view, "window.odDraftsV1?.status() ?? null", 1000)).data ?? null;
}

// The page may ignore its deadline. Its reply is not evidence: read again.
export async function flushDrafts(view: WebContents, budgetMs: number): Promise<void> {
  const budget = Math.round(Math.min(5000, budgetMs));
  if (budget > 0) await ask(view, `window.odDraftsV1?.flush(${budget}).then(() => null) ?? null`, budget);
}

export async function settleDrafts(view: WebContents, budgetMs: number, switching = false): Promise<DraftStatus | null> {
  const status = await readDrafts(view);
  if (draftAnswer(status, switching) !== "unsaved") return status;
  await flushDrafts(view, budgetMs);
  // The page scan cannot see an attachment. Losing the answer keeps the known risk.
  return await readDrafts(view) ?? status;
}
