import type { BrowserWindow } from "electron";
import type { DesktopShellRuntime } from "./main.js";
import type { Downloads } from "./downloads.js";

export type Editors = Map<BrowserWindow, Downloads>;

// Account groups change, but installation replaces the whole runtime. Only
// completion signals cross that boundary, never a window, path or identity.
const retained = new WeakMap<DesktopShellRuntime, Set<Promise<void>>>();
export function retainTransfer(runtime: DesktopShellRuntime, task: Promise<void>): void {
  const pending = retained.get(runtime) ?? new Set<Promise<void>>();
  retained.set(runtime, pending);
  const done = Promise.allSettled([task]).then(() => {});
  pending.add(done);
  void done.then(() => pending.delete(done));
}

export function retainTransfers(runtime: DesktopShellRuntime, own: Downloads): void {
  if (own.pending) retainTransfer(runtime, own.pending);
  for (const child of own.children) {
    retainTransfer(runtime, new Promise<void>(resolve => child.once("exit", () => resolve())));
  }
}

// Read live totals at both consent and commit. A save queue includes its current worker.
export function allDownloads(editors: Editors, runtime: DesktopShellRuntime): Downloads {
  const all = () => Array.from(editors.values());
  return {
    get admissions() { return all().reduce((n, d) => n + (d.admissions ?? 0), 0); },
    get directCount() { return all().reduce((n, d) => n + d.directCount, 0); },
    get saveCount() { return all().reduce((n, d) => n + d.saveCount, 0); },
    get children() { return new Set(all().flatMap(d => [...d.children])); },
    get pending() {
      const saves = all().flatMap(d => d.pending ? [d.pending] : []);
      saves.push(...(retained.get(runtime) ?? []));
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
