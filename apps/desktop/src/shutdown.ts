import type { KernelEffect } from "@open-design/desktop-core";
import type { DesktopShellRuntime } from "./main.js";

export function quitAttempt(runtime: DesktopShellRuntime): number {
  const { quit } = runtime.getState();
  return "attempt" in quit && typeof quit.attempt === "number" ? quit.attempt : 0;
}

export function completeStage(
  runtime: DesktopShellRuntime, attempt: number, stage: "flush-drafts" | "drain-io" | "stop-processes",
): readonly KernelEffect[] {
  const input = { type: "QUIT_STAGE_COMPLETE" as const, attempt, stage, monotonicNowMs: Math.round(performance.now()) };
  return runtime.dispatch(input);
}

// Headless callers have no window, network session or utility processes to drain.
export function shutdownLocal(runtime: DesktopShellRuntime, reason: "user-quit" | "os-session-end"): void {
  if (runtime.getState().quit.phase !== "Idle") return;
  runtime.dispatch({ type: "QUIT_REQUESTED", reason, webContentsIds: [], monotonicNowMs: Math.round(performance.now()) });
  const attempt = quitAttempt(runtime);
  try {
    if (runtime.shellStore.checkpointWal().busy) throw new Error("Checkpoint busy");
  } finally {
    completeStage(runtime, attempt, "flush-drafts");
    completeStage(runtime, attempt, "drain-io");
    completeStage(runtime, attempt, "stop-processes");
    if (runtime.getState().quit.phase === "Terminated") runtime.appScope.dispose("shell_shutdown");
  }
}
