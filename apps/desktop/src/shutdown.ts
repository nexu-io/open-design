import type { KernelEffect } from "@open-design/desktop-core";
import type { DesktopShellRuntime } from "./main.js";

export type FlushResult = "complete" | "busy" | "failed";
const now = (): number => Math.round(performance.now());

export function completeStage(
  runtime: DesktopShellRuntime, attempt: number, stage: "flush-drafts" | "drain-io" | "stop-processes",
): readonly KernelEffect[] {
  return runtime.dispatch({ type: "QUIT_STAGE_COMPLETE", attempt, stage, monotonicNowMs: now() });
}

export function flushDeadline(effects: readonly KernelEffect[], started: number): number {
  const flush = effects.find(effect => effect.type === "FLUSH_SQLITE");
  return started + (flush?.budgetMs ?? 0);
}

export function flushStore(runtime: DesktopShellRuntime, until: number): FlushResult {
  const store = runtime.shellStore;
  const remaining = Math.floor(until - performance.now());
  if (remaining <= 0) return "busy";
  // The legacy no-argument adapter can block for 5s. Keep the committed WAL
  // intact until the budget-aware checkpoint from #10104 is available.
  if (store.checkpointWal.length === 0) return "busy";
  try {
    const checkpoint: (budgetMs: number) => { busy: number } = store.checkpointWal.bind(store);
    return checkpoint(remaining).busy || performance.now() > until ? "busy" : "complete";
  } catch {
    return "failed";
  }
}

// Headless callers have no window, network session or utility processes to drain.
export function shutdownLocal(runtime: DesktopShellRuntime, reason: "user-quit" | "os-session-end"): FlushResult | undefined {
  if (runtime.getState().quit.phase !== "Idle") return;
  const started = now();
  const effects = runtime.dispatch({ type: "QUIT_REQUESTED", reason, webContentsIds: [], monotonicNowMs: started });
  const { attempt } = runtime.getState().quit;
  const result = flushStore(runtime, flushDeadline(effects, started));
  completeStage(runtime, attempt, "flush-drafts");
  completeStage(runtime, attempt, "drain-io");
  completeStage(runtime, attempt, "stop-processes");
  if (runtime.getState().quit.phase === "Terminated") runtime.appScope.dispose("shell_shutdown");
  return result;
}
