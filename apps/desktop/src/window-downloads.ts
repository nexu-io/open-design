import type { BrowserWindow } from "electron";
import type { Downloads } from "./downloads.js";

export type Editors = Map<BrowserWindow, Downloads>;

// Read live totals at both consent and commit. A save queue includes its current worker.
export function allDownloads(editors: Editors): Downloads {
  const all = () => Array.from(editors.values());
  return {
    get admissions() { return all().reduce((n, d) => n + (d.admissions ?? 0), 0); },
    get directCount() { return all().reduce((n, d) => n + d.directCount, 0); },
    get saveCount() { return all().reduce((n, d) => n + d.saveCount, 0); },
    get children() { return new Set(all().flatMap(d => [...d.children])); },
    get pending() {
      const saves = all().flatMap(d => d.pending ? [d.pending] : []);
      return saves.length ? Promise.all(saves).then(() => {}) : undefined;
    },
    get closing() { return all().some(d => d.closing); },
    set closing(value) { for (const d of editors.values()) d.closing = value; },
    suspend() { for (const d of editors.values()) d.suspend(); },
    restore() { for (const d of editors.values()) d.restore(); },
    disposeFeedback() { for (const d of editors.values()) d.disposeFeedback(); },
    offerInterruptedDownload() { return all().some(d => d.offerInterruptedDownload()); },
  };
}
