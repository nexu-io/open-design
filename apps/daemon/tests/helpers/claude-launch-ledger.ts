import { chmod, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from 'vitest';

// Black-box launch counter for a hermetic fake Claude CLI (#8078).
//
// The fake binary appends one ledger line per chat launch BEFORE it runs its
// scenario, so the count covers every physical child the daemon spawns for a
// turn: the first attempt, a watchdog or transient same-run retry, and a
// resume-failure reseed alike. Nothing here reads run internals; a relaunch
// path added later cannot hide from the ledger.
//
// Auxiliary daemon invocations (memory extraction, title generation) carry
// neither `--session-id` nor `--resume`. They answer with an empty payload and
// stay out of the ledger, as in the other fake Claude CLIs in this suite.

export interface ClaudeChatLaunch {
  argv: string[];
  /** Value of `--session-id` (a fresh native session), if any. */
  sessionId: string | null;
  /** Value of `--resume` (a resumed native session), if any. */
  resumeId: string | null;
}

export interface FakeClaude {
  bin: string;
  ledgerPath: string;
}

/**
 * Write a fake Claude CLI into `dir`. `scenario` is the CommonJS body that
 * runs once per chat launch. It sees:
 *   - `launch`: `{ index, sessionId, resumeId }` (index is 0-based across
 *     every chat launch of this binary),
 *   - `emit(frame)`: writes one stream-json line synchronously,
 *   - `stateDir`: a scratch directory for cross-launch state,
 *   - `fs`, `path`.
 */
export async function writeFakeClaude(
  dir: string,
  name: string,
  scenario: string,
): Promise<FakeClaude> {
  const bin = path.join(dir, name);
  const ledgerPath = path.join(dir, `${name}-launches.jsonl`);
  await writeFile(bin, `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const argv = process.argv.slice(2);
const stateDir = ${JSON.stringify(dir)};
const ledgerPath = ${JSON.stringify(ledgerPath)};
function emit(frame) { fs.writeSync(1, JSON.stringify(frame) + '\\n'); }
function flag(name) {
  const at = argv.indexOf(name);
  return at >= 0 ? argv[at + 1] ?? null : null;
}
if (argv.includes('--version')) { fs.writeSync(1, 'claude-code 1.0.0-relaunch-invariant\\n'); process.exit(0); }
if (argv.includes('--help')) { fs.writeSync(1, 'Usage: claude -p [--include-partial-messages] [--add-dir DIR]\\n'); process.exit(0); }
const sessionId = flag('--session-id');
const resumeId = flag('--resume');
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
`, 'utf8');
  await chmod(bin, 0o755);
  return { bin, ledgerPath };
}

export async function readChatLaunches(ledgerPath: string): Promise<ClaudeChatLaunch[]> {
  let raw = '';
  try {
    raw = await readFile(ledgerPath, 'utf8');
  } catch {
    return [];
  }
  return raw
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as ClaudeChatLaunch);
}

export interface LaunchBudget {
  /** Most chat launches the turn may cause, every restart kind included. */
  max: number;
  /** Names the turn in the failure message. */
  scope: string;
}

/**
 * Run `turn`, enforce `budget` on the chat launches it causes, and return
 * them. The run is terminal by the time `turn` resolves, so every attempt it
 * made is already in the ledger.
 *
 * The ledger is also watched while the turn is in flight: a relaunch loop
 * never reaches a terminal state, and it must fail as "spawn count exceeded"
 * as soon as it crosses the budget instead of as a generic wait timeout.
 */
export async function launchesDuring<T>(
  ledgerPath: string,
  turn: () => Promise<T>,
  budget: LaunchBudget,
): Promise<{ result: T; launches: ClaudeChatLaunch[] }> {
  const before = (await readChatLaunches(ledgerPath)).length;
  const launchedSoFar = async () => (await readChatLaunches(ledgerPath)).slice(before);
  let settled = false;
  const overBudget = new Promise<never>((_, reject) => {
    const tick = async () => {
      if (settled) return;
      try {
        const launches = await launchedSoFar();
        if (!settled && launches.length > budget.max) {
          reject(new Error(spawnCountExceeded(launches, budget)));
          return;
        }
      } catch {
        // A line still being appended does not parse yet; read it next tick.
      }
      setTimeout(tick, 50);
    };
    void tick();
  });
  overBudget.catch(() => {});
  const pending = turn();
  // If the watcher wins, the abandoned wait keeps polling until teardown.
  pending.catch(() => {});
  let result: T;
  try {
    result = await Promise.race([pending, overBudget]);
  } finally {
    settled = true;
  }
  const launches = await launchedSoFar();
  expect(launches.length, spawnCountExceeded(launches, budget)).toBeLessThanOrEqual(budget.max);
  return { result, launches };
}

/** Names the violated property, not a symptom. */
function spawnCountExceeded(launches: ClaudeChatLaunch[], budget: LaunchBudget): string {
  return (
    `spawn count exceeded: ${budget.scope} launched ${launches.length} Claude children, ` +
    `the budget is ${budget.max}. A relaunch path is bypassing the shared retry/reseed ` +
    `counter. Launches: ${launches.map(describeLaunch).join(', ')}`
  );
}

function describeLaunch(launch: ClaudeChatLaunch): string {
  return launch.resumeId ? `--resume ${launch.resumeId}` : `--session-id ${launch.sessionId}`;
}
