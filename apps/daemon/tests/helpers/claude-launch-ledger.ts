import { chmod, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Black-box launch ledger for hermetic fake Claude CLIs (#8078).
//
// `writeFakeClaude` materialises a throwaway `claude` executable whose chat
// launches are appended to a JSONL ledger before the scenario body runs.
// A launch is a chat launch exactly when the daemon passes `--session-id`
// (fresh native session) or `--resume` (resumed native session); that is
// the daemon boundary every relaunch path has to cross — the first attempt,
// a watchdog/transient same-run retry, and a resume-failure reseed alike —
// so counting ledger lines counts physical children without reading any run
// internals. Auxiliary daemon invocations (session listing, memory
// extraction, title generation) carry neither flag: the fake answers them
// with an empty payload and they never reach the ledger, matching the other
// fake Claude CLIs in this suite.

export interface RecordedLaunch {
  argv: string[];
  /** Value of `--session-id` on this launch, or null. */
  sessionId: string | null;
  /** Value of `--resume` on this launch, or null. */
  resumeId: string | null;
}

export interface FakeClaudeBin {
  bin: string;
  ledgerPath: string;
}

/**
 * Write a fake Claude CLI named `name` into `dir`.
 *
 * `scenario` is a CommonJS body executed once per chat launch with these
 * bindings in scope:
 *   - `launch`: `{ index, sessionId, resumeId }` — `index` is 0-based across
 *     every chat launch of this binary, in spawn order.
 *   - `emit(frame)`: synchronously write one stream-json line to stdout.
 *   - `stateDir`: the directory holding the binary, for cross-launch state.
 *   - `fs`, `path`: the node builtins.
 */
export async function writeFakeClaude(
  dir: string,
  name: string,
  scenario: string,
): Promise<FakeClaudeBin> {
  const bin = path.join(dir, name);
  const ledgerPath = path.join(dir, `${name}.launches.jsonl`);
  const source = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const argv = process.argv.slice(2);
const stateDir = ${JSON.stringify(dir)};
const ledgerPath = ${JSON.stringify(ledgerPath)};
function emit(frame) { fs.writeSync(1, JSON.stringify(frame) + '\\n'); }
function flagValue(flag) {
  const at = argv.indexOf(flag);
  return at >= 0 ? argv[at + 1] ?? null : null;
}
if (argv.includes('--version')) {
  fs.writeSync(1, 'claude-code 1.0.0-no-relaunch-ledger\\n');
  process.exit(0);
}
if (argv.includes('--help')) {
  fs.writeSync(1, 'Usage: claude -p [--include-partial-messages] [--add-dir DIR]\\n');
  process.exit(0);
}
const sessionId = flagValue('--session-id');
const resumeId = flagValue('--resume');
if (!sessionId && !resumeId) {
  fs.writeSync(1, '{"entries":[]}');
  process.exit(0);
}
let index = 0;
try {
  index = fs.readFileSync(ledgerPath, 'utf8').split('\\n').filter(Boolean).length;
} catch {}
fs.appendFileSync(ledgerPath, JSON.stringify({ argv, sessionId, resumeId }) + '\\n');
const launch = { index, sessionId, resumeId };
${scenario}
`;
  await writeFile(bin, source, 'utf8');
  await chmod(bin, 0o755);
  return { bin, ledgerPath };
}

export async function readRecordedLaunches(ledgerPath: string): Promise<RecordedLaunch[]> {
  let raw = '';
  try {
    raw = await readFile(ledgerPath, 'utf8');
  } catch {
    return [];
  }
  const launches: RecordedLaunch[] = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      launches.push(JSON.parse(line) as RecordedLaunch);
    } catch {
      // A line caught mid-append; the next read sees it whole.
    }
  }
  return launches;
}

export interface LaunchBudget {
  /** Most chat launches the turn may cause, every restart kind included. */
  max: number;
  /** Names the turn in the failure message. */
  scope: string;
}

/**
 * Run `turn` and hold the chat launches it causes to `budget`.
 *
 * The ledger is polled while the turn is in flight, because the failure
 * this guards against — a relaunch loop — never reaches a terminal state:
 * the turn must fail as "spawn count exceeded" the moment the budget is
 * crossed, not as a generic wait timeout. A final count after the turn
 * settles covers launches that landed between the last poll and terminal.
 */
export async function withinLaunchBudget<T>(
  ledgerPath: string,
  budget: LaunchBudget,
  turn: () => Promise<T>,
): Promise<{ result: T; launches: RecordedLaunch[] }> {
  const before = (await readRecordedLaunches(ledgerPath)).length;
  const launchesSoFar = async (): Promise<RecordedLaunch[]> =>
    (await readRecordedLaunches(ledgerPath)).slice(before);

  let settled = false;
  const budgetBreach = new Promise<never>((_resolve, reject) => {
    const poll = async (): Promise<void> => {
      if (settled) return;
      const launches = await launchesSoFar();
      if (settled) return;
      if (launches.length > budget.max) {
        reject(new Error(spawnCountExceeded(launches, budget)));
        return;
      }
      setTimeout(() => void poll(), 25);
    };
    void poll();
  });
  // The watcher is a guard, not the result: never let it surface as an
  // unhandled rejection when the turn wins the race.
  budgetBreach.catch(() => {});

  const pending = turn();
  // If the watcher wins, the abandoned turn promise may still reject later.
  pending.catch(() => {});

  let result: T;
  try {
    result = await Promise.race([pending, budgetBreach]);
  } finally {
    settled = true;
  }
  const launches = await launchesSoFar();
  if (launches.length > budget.max) {
    throw new Error(spawnCountExceeded(launches, budget));
  }
  return { result, launches };
}

/** Failure text names the violated property, not a symptom (#8078). */
export function spawnCountExceeded(launches: RecordedLaunch[], budget: LaunchBudget): string {
  const summary = launches
    .map((launch) => (launch.resumeId ? `--resume ${launch.resumeId}` : `--session-id ${launch.sessionId}`))
    .join(', ');
  return (
    `spawn count exceeded: ${budget.scope} launched ${launches.length} Claude children, ` +
    `the budget is ${budget.max}. A relaunch path is bypassing the shared retry/reseed ` +
    `counter. Launches: ${summary}`
  );
}
