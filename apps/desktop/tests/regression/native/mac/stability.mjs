// Keep both attempts, including any first failure. A repeated blocked case
// is a reproducible limitation, never a successful native check.
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expected, groups } from "./expected.mjs";

export function compare(platform, rows) {
  const plan = expected(platform);
  const ids = new Set(plan.map((p) => p.id));
  assert(
    rows.every((r) => ids.has(r.id) && r.platform === platform),
    "Unexpected case or architecture",
  );
  assert(new Set(rows.map((r) => r.commit)).size === 1, "Cannot compare different candidate commits");
  const counts = { pass: 0, fail: 0, blocked: 0, "not-run": 0, invalid: 0 };
  const cases = plan.map(({ id }) => {
    const attempts = rows.filter((r) => r.id === id).sort((a, b) => a.attempt - b.attempt);
    for (const [i, r] of attempts.entries()) {
      assert.equal(r.attempt, i + 1, id);
      if (r.status === "pass") {
        assert(r.steps.length && r.steps.every((s) => s.assertion && s.shot && s.status === "pass"), id);
      } else assert(r.reason, id);
    }
    const [prior, last] = attempts.slice(-2);
    const same =
      !!last &&
      prior.status === last.status &&
      prior.evidence === last.evidence &&
      prior.axes.source === last.axes.source &&
      prior.reason === last.reason &&
      prior.steps[0]?.assertion === last.steps[0]?.assertion;
    const status = attempts.some((r) => r.status === "fail") ? "fail" : (attempts.at(-1)?.status ?? "not-run");
    counts[status]++;
    return {
      id,
      status,
      consistent: same && status !== "not-run" && status !== "invalid",
      flaky: status === "fail" && attempts.some((r) => r.status === "pass"),
      evidence: attempts.at(-1)?.evidence,
      attempts: attempts.map((r) => ({
        attempt: r.attempt,
        status: r.status,
        reason: r.reason,
        shot: r.steps[0]?.shot,
      })),
    };
  });
  const inconsistent = Object.entries({ install: ["install"], ...groups })
    .filter(([, keys]) => keys.some((k) => !cases.find((c) => c.id === "native." + k + "." + platform).consistent))
    .map(([key]) => key);
  return { platform, counts, inconsistent, cases };
}

if (import.meta.main) {
  for (const path of process.argv.slice(2)) {
    const rows = readFileSync(join(path, "results.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    for (const row of rows)
      for (const step of row.steps) if (step.shot) assert(existsSync(join(path, step.shot)), row.id);
    const summary = compare(rows[0].platform, rows);
    writeFileSync(join(path, "stability.json"), JSON.stringify(summary, null, 2) + "\n");
    console.log(summary.platform, summary.counts, "inconsistent groups", summary.inconsistent);
    if (summary.inconsistent.length || summary.counts["not-run"] || summary.counts.invalid) process.exitCode = 1;
  }
}
