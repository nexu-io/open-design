import type { BrowserWindow } from "electron";
import type { Downloads } from "./downloads.js";

export type Editors = Map<BrowserWindow, Downloads>;

// A closed editor's worker can outlive the stop deadline.
const retired = new WeakMap<Editors, Set<Promise<void>>>();
export function retainTransfers(editors: Editors, own: Downloads): void {
  const pending = retired.get(editors) ?? new Set<Promise<void>>();
  retired.set(editors, pending);
  const exits = Array.from(own.children, child => new Promise<void>(resolve => child.once("exit", () => resolve())));
  for (const task of [...exits, own.pending, ...(own.cleaning ?? [])]) {
    if (!task) continue;
    pending.add(task);
    const release = () => pending.delete(task);
    void task.then(release, release);
  }
}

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
      saves.push(...(retired.get(editors) ?? []));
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
