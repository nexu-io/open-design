import assert from "node:assert/strict";
import { it } from "node:test";
import {
  advanceHealth, admitFault, healthBudget, healthDayMs, nextHealthRequest, processFault, retryHealth, terminalHealth,
} from "@open-design/desktop-core";

it("distinguishes a failed child from a crashed host and ignores intentional termination", () => {
  for (const reason of ["clean-exit", "killed", "unknown", "integrity-failure", "raw error"]) {
    assert.equal(processFault("GPU", reason), undefined);
  }
  assert.equal(processFault("GPU", "oom"), "gpu.oom");
  assert.equal(processFault("Utility", "launch-failed"), "utility.launch");
  assert.equal(processFault("renderer", "crashed"), "renderer.crashed");
  assert.equal(processFault("other", "crashed"), undefined);
  assert.equal(terminalHealth("renderer.oom"), undefined);
  assert.equal(terminalHealth("main.crashed"), "crashed");
  assert.equal(terminalHealth("interrupted"), "abnormal");
  assert.equal(terminalHealth("exit"), "exited");
});

it("separates daily fault caps and preserves the sliding request limit through UTC midnight", () => {
  let budget = healthBudget(1);
  for (let i = 0; i < 12; i++) {
    budget = admitFault(budget, String(i), "update.stage");
    assert.ok(budget);
    assert.equal(admitFault(budget, String(i), "update.stage"), undefined);
    if (i < 3) budget = admitFault(budget, String(i), "main.crashed");
  }
  assert.equal(admitFault(budget, "new", "update.stage"), undefined);
  assert.equal(admitFault(budget, "new", "main.crashed"), undefined);
  budget.requests = 60;
  assert.equal(nextHealthRequest(budget), healthDayMs);
  budget.recent = Array(10).fill(healthDayMs - 1);
  const next = healthBudget(healthDayMs, budget);
  assert.equal(next.requests, 0);
  assert.equal(nextHealthRequest(next), healthDayMs + 59_999);
  assert.ok(admitFault(next, "0", "update.stage"));
  assert.equal(nextHealthRequest(healthBudget(healthDayMs + 60_000, next)), 0);
  assert.equal(retryHealth(429, 3, 120_000), 120_000);
  assert.equal(retryHealth(503, 1, 0), 1000);
  assert.equal(retryHealth(0, 2, 0), 2000);
  for (const status of [200, 301, 401, 503, 0]) assert.equal(retryHealth(status, 3, 0), undefined);
});

it("requires both first-window facts and excludes cancellation, recovery and unrelated crashes", () => {
  for (const [one, two] of [["shown", "loaded"], ["loaded", "shown"]]) {
    assert.deepEqual(advanceHealth("pending", one), { phase: one });
    assert.deepEqual(advanceHealth(one, one), { phase: one });
    assert.deepEqual(advanceHealth(one, two), { phase: "running", outcome: "success" });
    for (const fault of ["interrupted", "window-crash", "main.startup", "failed", "main.crashed"]) {
      assert.deepEqual(advanceHealth(one, fault), { outcome: "failure" });
    }
    assert.deepEqual(advanceHealth(one, "exit"), {});
  }
  for (const ignored of ["renderer.oom", "renderer.crashed", "gpu.crashed", "utility.oom", "shown", "loaded", "failed"]) {
    assert.deepEqual(advanceHealth("running", ignored), { phase: "running" });
  }
  assert.deepEqual(advanceHealth("running", "window-crash"), { outcome: "crashed" });
  assert.deepEqual(advanceHealth("running", "interrupted"), { outcome: "abnormal" });
});
