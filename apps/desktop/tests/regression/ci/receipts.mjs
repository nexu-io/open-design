import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const key = row => "PASS " + row.attempt + " " + row.id;

// Emitted by the producer only after its assertions. A crash between the two
// writes must leave a visible discrepancy, never a successful receipt.
export function emitResult(file, row) {
  appendFileSync(file, JSON.stringify(row) + "\n");
  if (row.status === "pass") appendFileSync(join(dirname(file), "passes.log"), key(row) + "\n");
}

export function verifyReceipts(dir, rows) {
  const plan = JSON.parse(readFileSync(join(dir, "expected.json"), "utf8"));
  const ids = (plan.cases ?? plan).map(c => c.id ?? c);
  const expected = new Set(ids);
  if (!ids.length || ids.length !== expected.size) throw Error("Empty or duplicate registration");
  const file = join(dir, "passes.log");
  const receipts = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
  const remaining = new Set(receipts);
  if (remaining.size !== receipts.length) throw Error("Duplicate PASS");
  const attempts = new Map();
  for (const row of rows) {
    if (row.status === "invalid" && !expected.has(row.id)) continue;
    const next = (attempts.get(row.id) ?? 0) + 1;
    if (!expected.has(row.id) || row.attempt !== next) throw Error("Unexpected case or attempt " + row.id);
    attempts.set(row.id, next);
    if (row.status === "pass" && !remaining.delete(key(row))) throw Error("Missing PASS " + row.id);
  }
  if (remaining.size || attempts.size !== ids.length) throw Error("Unmatched PASS or incomplete case plan");
  // Any non-pass result also fails the gate in the caller, independently of receipts.
}
