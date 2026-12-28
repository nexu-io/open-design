// Only stable codes cross the diagnostic boundary. Electron's raw reason, the
// error object and any URL/command that produced it stay with the caller.
export const healthFaults = [
  "main.crashed", "main.startup", "studio.load",
  "renderer.crashed", "renderer.oom", "renderer.launch",
  "gpu.crashed", "gpu.oom", "gpu.launch", "utility.crashed", "utility.oom", "utility.launch",
  "update.stage", "update.prepare", "update.expired", "update.install",
] as const;
export type HealthFault = typeof healthFaults[number];

export function processFault(role: string, reason: string): HealthFault | undefined {
  const name = role === "GPU" ? "gpu" : role === "Utility" ? "utility" : role === "renderer" ? role : undefined;
  if (!name) return;
  if (reason === "crashed" || reason === "abnormal-exit") return `${name}.crashed`;
  if (reason === "oom") return `${name}.oom`;
  if (reason === "launch-failed") return `${name}.launch`;
}

export function terminalHealth(fault: HealthFault | "exit" | "interrupted"): "crashed" | "exited" | "abnormal" | undefined {
  if (fault === "exit") return "exited";
  if (fault === "interrupted") return "abnormal";
  if (fault === "main.crashed" || fault === "main.startup") return "crashed";
}

export const healthDayMs: number = 86_400_000;

// Reserve 12 ordinary and 3 fatal fingerprints. Forty result items cover
// ten complete starts (launch log, session init, end and end log). Retries
// spend the same wire budget. A crash loop cannot borrow the other bucket.
export const dailyFaultLimit = 15;
export const dailyResultLimit = 40;

export interface HealthBudget {
  faultAttempts: number;
  resultItems: number;
  resultAttempts: number;
  day: number;
  ordinary: string[];
  fatal: string[];
  requests: number;
  recent: number[];
  retryAt: number;
}

export function healthBudget(now: number, prior?: HealthBudget): HealthBudget {
  const day = Math.floor(now / healthDayMs);
  const recent = prior?.recent.filter(at => at + 60_000 > now) ?? [];
  if (prior && day <= prior.day) return { ...prior, recent };
  return { day, faultAttempts: 0, resultItems: 0, resultAttempts: 0, ordinary: [], fatal: [], requests: 0, recent, retryAt: prior?.retryAt ?? 0 };
}

// Count session errors even when the corresponding event is suppressed.
export function admitFault(budget: HealthBudget, version: string, fault: HealthFault): HealthBudget | undefined {
  const fatal = terminalHealth(fault) === "crashed";
  const bucket = fatal ? "fatal" : "ordinary";
  const key = version + ":" + fault;
  const seen = budget[bucket];
  if (seen.includes(key) || seen.length >= (fatal ? 3 : 12)) return;
  return { ...budget, [bucket]: [...seen, key] };
}

export function nextHealthRequest(budget: HealthBudget): number {
  return Math.max(budget.retryAt, budget.requests >= 60 ? (budget.day + 1) * healthDayMs : 0,
    budget.recent.length >= 10 ? budget.recent[0]! + 60_000 : 0);
}

export function retryHealth(status: number, attempt: number, retryAfterMs: number): number | undefined {
  if (status === 429) return Math.max(60_000, retryAfterMs);
  if ((status === 0 || status >= 500) && attempt < 3) return 1000 * 2 ** (attempt - 1);
}

export type WindowFact = "shown" | "loaded" | "failed" | "window-crash";
export type LaunchPhase = "pending" | "shown" | "loaded" | "running";
export type StabilityOutcome = "success" | "failure" | "exited" | "crashed" | "abnormal";

// Only the first window supplies launch facts. A terminal transition drops
// the phase, so later recovery, account replacement or quit cannot revise it.
export function advanceHealth(phase: LaunchPhase, fact: WindowFact | HealthFault | "exit" | "interrupted"):
{ phase?: LaunchPhase; outcome?: StabilityOutcome } {
  const end = fact === "window-crash" ? "crashed" :
    fact === "shown" || fact === "loaded" || fact === "failed" ? undefined : terminalHealth(fact);
  if (phase === "running") return end ? { outcome: end } : { phase };
  if (fact === "exit") return {};
  if (end || fact === "failed") return { outcome: "failure" };
  if (fact !== "shown" && fact !== "loaded") return { phase };
  if (phase === "pending" || phase === fact) return { phase: fact };
  return { phase: "running", outcome: "success" };
}

// Only a later process can settle a handoff. An unrelated installation
// replacing both versions cannot tell us whether the installer succeeded.
export const updateFacts = [
  "download-success", "download-failure", "download-cancelled", "download-offline",
  "upgrade-later", "upgrade-cancelled", "upgrade-offline", "upgrade-failure", "handoff",
] as const;
export type UpdateFact = typeof updateFacts[number];
export type UpdateResult = Exclude<UpdateFact, "handoff"> | "upgrade-success" | "upgrade-different";

export function stageResult(stage: "download" | "upgrade", cancelled: boolean, offline: boolean): UpdateFact {
  if (cancelled) return `${stage}-cancelled`;
  return offline ? `${stage}-offline` : `${stage}-failure`;
}

// A terminal session and its log need two free slots in the same window.
export function hourlyWait(items: readonly number[], cost: number, limit: number): number {
  const last = items[items.length + cost - limit - 1];
  return last === undefined ? 0 : last + 3_600_000;
}
