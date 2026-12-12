import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { startServer } from '../src/server.js';
import {
  withinLaunchBudget,
  writeFakeClaude,
} from './helpers/claude-launch-ledger.js';

// Regression suite for #8078: pin the "no Claude relaunch loop" invariant
// as a whole, at the daemon boundary.
//
// The historical symptom — launch Claude, watch it spin with no progress,
// re-send and repeat the same dead cycle — was closed piecemeal by separate
// guards: the same-run safe-retry cap (#3543), the resume-failure
// transparent reseed (#4629), the startup is_error classification (#5159),
// with the post-tool continuation and the first-output watchdog sharing the
// same counters. Each guard has isolated unit coverage; nothing counted
// the physical children the real server spawns across those paths, so a
// refactor that let one path bypass the shared counter would stay green.
//
// These three cases drive the real /api/runs route with a hermetic fake
// Claude CLI and assert totals plus terminal taxonomy — never which
// internal path fired — so legitimate refactors keep them green and only
// an actual loop turns them red, as "spawn count exceeded". Watchdog
// coverage from #7884 pins the failure verdict of a timed-out run; this
// suite is distinct: it pins how many launches happen on the way there,
// and what the turn after a reseed costs.

type StartedServer = {
  url: string;
  server: Server;
  shutdown?: () => Promise<void> | void;
};

type RunStatus = {
  id: string;
  status: string;
  error: string | null;
  errorCode: string | null;
  failureCategory?: string | null;
  failureDetail?: string | null;
  terminalTrigger?: string | null;
  eventsLogPath: string;
};

type RunEvent = { event: string; data?: unknown };

const TELEMETRY_ENV = [
  'POSTHOG_KEY',
  'POSTHOG_HOST',
  'LANGFUSE_PUBLIC_KEY',
  'LANGFUSE_SECRET_KEY',
  'LANGFUSE_BASE_URL',
  'OPEN_DESIGN_TELEMETRY_RELAY_URL',
] as const;

const STARTUP_ERROR_MARKER = 'no-relaunch fixture: Claude failed during startup';

describe('no Claude relaunch loop invariant (#8078)', () => {
  const originalEnv = snapshotEnv();
  let started: StartedServer | null = null;
  let binDir: string | null = null;

  beforeEach(async () => {
    // Plain-reply fixtures: exercise the classic Claude path, no OD Next task.
    process.env.OD_NEXT_STRATEGY_ROLLOUT = 'off';
    for (const key of TELEMETRY_ENV) delete process.env[key];
    binDir = await mkdtemp(path.join(os.tmpdir(), 'od-no-relaunch-'));
  });

  afterEach(async () => {
    await Promise.resolve(started?.shutdown?.());
    if (started?.server) {
      await new Promise<void>((resolve) => started?.server.close(() => resolve()));
    }
    started = null;
    if (binDir) {
      await rm(binDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
    binDir = null;
    restoreEnv(originalEnv);
  });

  it('retries a silent start at most once per run, then terminates with a typed failure', async () => {
    // Every launch hangs before first output: no init frame, no token, no
    // exit. Only the daemon's no-output watchdog can end an attempt, and
    // the watchdog's retry shares the same-run retry counter, so the whole
    // run costs exactly two launches — the attempt and the single retry.
    const fake = await writeFakeClaude(binDir!, 'claude-silent-start', `
setTimeout(() => process.exit(0), 120000);
`);
    // Shrink the inactivity watchdog so the case runs in seconds. Both
    // attempts are silent, so the value bounds only this test's runtime;
    // the launch count cannot race it.
    process.env.OD_CHAT_RUN_INACTIVITY_TIMEOUT_MS = '1000';

    started = await startDaemon(fake.bin);
    const conversation = await createConversation(started.url);

    const { result: run, launches } = await withinLaunchBudget(
      fake.ledgerPath,
      { max: 2, scope: 'one silent-start run' },
      () => sendRunAndWait(started!.url, conversation),
    );
    expect(
      launches,
      'the watchdog retry after a silent start did not fire',
    ).toHaveLength(2);

    // The terminal state is an explicit, typed failure — not a success,
    // not a silent hang.
    expect(run).toMatchObject({
      status: 'failed',
      errorCode: 'AGENT_EXECUTION_FAILED',
      failureCategory: 'timeout',
      terminalTrigger: 'inactivity_watchdog',
    });
    expect(run.error).toMatch(/stalled/i);
  }, 60_000);

  it('reseeds a missing resume target once, and the next turn resumes the reseeded session in exactly one launch', async () => {
    // The first native session a conversation mints is "pruned" as soon as
    // it exists: a later --resume of it fails the way Claude Code fails a
    // deleted session — an is_error result with zero turns, before any API
    // time. Every other launch answers normally and completes its turn.
    const fake = await writeFakeClaude(binDir!, 'claude-pruned-session', `
const prunedPath = path.join(stateDir, 'pruned-session-id');
if (launch.sessionId && !fs.existsSync(prunedPath)) {
  fs.writeFileSync(prunedPath, launch.sessionId);
}
let prunedId = null;
try { prunedId = fs.readFileSync(prunedPath, 'utf8'); } catch {}
const session = launch.sessionId || launch.resumeId;
emit({ type: 'system', subtype: 'init', model: 'claude-no-relaunch-test', session_id: session });
if (launch.resumeId && prunedId && launch.resumeId === prunedId) {
  emit({
    type: 'result',
    subtype: 'error_during_execution',
    is_error: true,
    num_turns: 0,
    duration_ms: 0,
    duration_api_ms: 0,
    stop_reason: null,
    session_id: session,
    errors: ['No conversation found with session ID: ' + launch.resumeId],
  });
  setTimeout(() => process.exit(1), 25);
} else {
  emit({
    type: 'assistant',
    parent_tool_use_id: null,
    message: {
      id: 'msg-' + launch.index,
      content: [{ type: 'text', text: 'Answer ' + launch.index }],
      stop_reason: 'end_turn',
    },
  });
  emit({
    type: 'result',
    subtype: 'success',
    is_error: false,
    num_turns: 1,
    stop_reason: 'end_turn',
    session_id: session,
  });
  setTimeout(() => process.exit(0), 25);
}
`);

    started = await startDaemon(fake.bin);
    const conversation = await createConversation(started.url);

    // Turn 1: a healthy turn mints the native session that is now pruned.
    const turn1 = await withinLaunchBudget(
      fake.ledgerPath,
      { max: 1, scope: 'a healthy first turn' },
      () => sendRunAndWait(started!.url, conversation),
    );
    expect(turn1.result.status).toBe('succeeded');
    const prunedSession = turn1.launches[0]?.sessionId;
    expect(prunedSession).toBeTruthy();

    // Turn 2: the run opens with --resume of the pruned session, which
    // fails. The daemon clears the stale handle and transparently reseeds
    // inside the same run — one dead resume plus one fresh session, never
    // a second reseed — and the turn still succeeds for the user.
    const turn2 = await withinLaunchBudget(
      fake.ledgerPath,
      { max: 2, scope: 'a turn whose --resume target is missing' },
      () => sendRunAndWait(started!.url, conversation),
    );
    expect(turn2.result.status).toBe('succeeded');
    expect(
      turn2.launches,
      'the missing resume target was not reseeded exactly once',
    ).toHaveLength(2);
    const [deadResume, reseed] = turn2.launches;
    expect(deadResume?.resumeId).toBe(prunedSession);
    expect(
      reseed?.resumeId,
      'the reseed must not retry the stale session handle',
    ).toBeNull();
    expect(reseed?.sessionId).toBeTruthy();
    expect(reseed?.sessionId).not.toBe(prunedSession);

    // Turn 3: the conversation now points at the reseeded session, so a
    // follow-up message costs exactly one launch — a direct --resume of
    // the fresh session, with no dead-resume/reseed flap per turn.
    const turn3 = await withinLaunchBudget(
      fake.ledgerPath,
      { max: 1, scope: 'the turn after a reseed' },
      () => sendRunAndWait(started!.url, conversation),
    );
    expect(turn3.result.status).toBe('succeeded');
    expect(turn3.launches).toHaveLength(1);
    expect(turn3.launches[0]?.resumeId).toBe(reseed?.sessionId);
  }, 60_000);

  it('surfaces a startup is_error result as a failed run instead of an empty success', async () => {
    // Every launch dies during startup: an is_error result before any
    // turn, then a non-zero exit, with no assistant output at all — the
    // shape that used to be misread as "succeeded with no output" (#5159).
    const fake = await writeFakeClaude(binDir!, 'claude-startup-is-error', `
const session = launch.sessionId || launch.resumeId;
emit({ type: 'system', subtype: 'init', model: 'claude-no-relaunch-test', session_id: session });
emit({
  type: 'result',
  subtype: 'error_during_execution',
  is_error: true,
  num_turns: 0,
  duration_ms: 0,
  duration_api_ms: 0,
  stop_reason: null,
  session_id: session,
  errors: [${JSON.stringify(STARTUP_ERROR_MARKER)}],
});
setTimeout(() => process.exit(1), 25);
`);

    started = await startDaemon(fake.bin);
    const conversation = await createConversation(started.url);

    const { result: run, launches } = await withinLaunchBudget(
      fake.ledgerPath,
      { max: 2, scope: 'a run whose child fails at startup' },
      () => sendRunAndWait(started!.url, conversation),
    );
    expect(launches.length).toBeGreaterThanOrEqual(1);

    // The terminal classification is a typed failure that carries the
    // child's own cause — visible in the run status and in the event
    // stream the client renders, not swallowed into an empty success.
    expect(run).toMatchObject({
      status: 'failed',
      errorCode: 'AGENT_EXECUTION_FAILED',
    });
    expect(run.failureCategory, 'the startup failure ended untyped').toBeTruthy();
    expect(run.error).toContain(STARTUP_ERROR_MARKER);
    const events = await readRunEvents(run.eventsLogPath);
    const surfaced = events.filter(
      (event) =>
        event.event === 'error' &&
        JSON.stringify(event.data).includes('failed during startup'),
    );
    expect(
      surfaced.length,
      'the startup is_error cause never reached the client as an error event',
    ).toBeGreaterThan(0);
  }, 60_000);
});

async function startDaemon(claudeBin: string): Promise<StartedServer> {
  const server = (await startServer({
    port: 0,
    returnServer: true,
  })) as StartedServer;
  const response = await fetch(`${server.url}/api/app-config`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      agentId: 'claude',
      agentCliEnv: { claude: { CLAUDE_BIN: claudeBin } },
      telemetry: { metrics: true, content: false, artifactManifest: false },
      privacyDecisionAt: Date.now(),
    }),
  });
  expect(response.status).toBe(200);
  return server;
}

type Conversation = { projectId: string; conversationId: string };

async function createConversation(url: string): Promise<Conversation> {
  const projectId = `no_relaunch_${randomUUID()}`;
  const response = await fetch(`${url}/api/projects`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id: projectId,
      name: 'No relaunch loop probe',
      metadata: { kind: 'prototype' },
      skipDiscoveryBrief: true,
    }),
  });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { conversationId: string };
  return { projectId, conversationId: body.conversationId };
}

async function sendRunAndWait(
  url: string,
  conversation: Conversation,
): Promise<RunStatus> {
  const response = await fetch(`${url}/api/runs`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-od-analytics-device-id': 'no-relaunch-test',
      'x-od-analytics-session-id': 'no-relaunch-session',
      'x-od-analytics-client-type': 'web',
    },
    body: JSON.stringify({
      projectId: conversation.projectId,
      conversationId: conversation.conversationId,
      assistantMessageId: `assistant_no_relaunch_${randomUUID()}`,
      clientRequestId: `client_no_relaunch_${randomUUID()}`,
      agentId: 'claude',
      message: 'please do the task',
      currentPrompt: 'please do the task',
    }),
  });
  expect(response.status).toBe(202);
  const { runId } = (await response.json()) as { runId: string };
  const deadline = Date.now() + 30_000;
  for (;;) {
    const statusResponse = await fetch(
      `${url}/api/runs/${encodeURIComponent(runId)}`,
    );
    expect(statusResponse.status).toBe(200);
    const run = (await statusResponse.json()) as RunStatus;
    if (
      run.status === 'failed' ||
      run.status === 'succeeded' ||
      run.status === 'canceled'
    ) {
      return run;
    }
    if (Date.now() > deadline) {
      throw new Error(`run ${runId} did not reach a terminal state`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function readRunEvents(eventsLogPath: string): Promise<RunEvent[]> {
  let raw = '';
  try {
    raw = await readFile(eventsLogPath, 'utf8');
  } catch {
    return [];
  }
  return raw
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as RunEvent);
}

function snapshotEnv(): Record<string, string | undefined> {
  const keys = [
    ...TELEMETRY_ENV,
    'OD_NEXT_STRATEGY_ROLLOUT',
    'OD_CHAT_RUN_INACTIVITY_TIMEOUT_MS',
  ];
  return Object.fromEntries(keys.map((key) => [key, process.env[key]]));
}

function restoreEnv(env: Record<string, string | undefined>): void {
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}
