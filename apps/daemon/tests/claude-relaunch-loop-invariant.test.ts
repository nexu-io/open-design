import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { startServer } from '../src/server.js';
import { launchesDuring, writeFakeClaude } from './helpers/claude-launch-ledger.js';

// Pins the "no relaunch loop" invariant for Claude as a whole (#8078).
//
// "Launch Claude, spin with no progress, re-sending repeats the dead cycle"
// was closed piecemeal by separate guards: the safe same-run retry cap
// (#3543), the native-session reseed guard (#4629), and the is_error result
// classification (#5159). Each has unit coverage in isolation; nothing proved
// that the real server path, with all of them wired together, stays loop
// free. These specs drive a hermetic fake Claude CLI through the daemon HTTP
// boundary and count the physical children it spawns, so a regression in any
// single guard turns red here as "spawn count exceeded".
//
// The specs assert totals and terminal taxonomy rather than which internal
// path fired, so a legitimate refactor of one path keeps them green.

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

describe('Claude relaunch loop invariant (#8078)', () => {
  const originalEnv = snapshotEnv();
  let started: StartedServer | null = null;
  let binDir: string | null = null;

  beforeEach(async () => {
    // Plain-reply fixtures: exercise the classic Claude path, no OD Next task.
    process.env.OD_NEXT_STRATEGY_ROLLOUT = 'off';
    for (const key of TELEMETRY_ENV) delete process.env[key];
    binDir = await mkdtemp(path.join(os.tmpdir(), 'od-relaunch-invariant-'));
  });

  afterEach(async () => {
    await Promise.resolve(started?.shutdown?.());
    if (started?.server) {
      await new Promise<void>((resolve) => started?.server.close(() => resolve()));
    }
    started = null;
    if (binDir) await rm(binDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    binDir = null;
    restoreEnv(originalEnv);
  });

  it('retries a child that hangs before first output at most once, then fails with a typed timeout', async () => {
    // Every launch is silent: no init frame, no token, it just never answers.
    // The daemon's watchdog is the only thing that can end it.
    const claude = await writeFakeClaude(binDir!, 'claude-silent', `
setTimeout(() => process.exit(0), 120000);
`);
    // Trip the no-output watchdog quickly. Both attempts are silent, so the
    // value only bounds the test's runtime; it is not a race.
    process.env.OD_CHAT_RUN_INACTIVITY_TIMEOUT_MS = '1200';

    started = await startDaemon(claude.bin);
    const conversation = await createConversation(started.url);

    // One first attempt plus the single safe same-run retry, never a third.
    const { result: run, launches } = await launchesDuring(
      claude.ledgerPath,
      () => sendRunAndWait(started!.url, conversation),
      { max: 2, scope: 'one silent run' },
    );
    expect(launches, 'the single same-run retry after a silent start did not fire').toHaveLength(2);

    // The run ends with an explicit, typed failure: not a success, not a hang.
    expect(run).toMatchObject({
      status: 'failed',
      errorCode: 'AGENT_EXECUTION_FAILED',
      failureCategory: 'timeout',
      terminalTrigger: 'inactivity_watchdog',
    });
    expect(run.error).toMatch(/stalled/i);
  });

  it('reseeds a missing --resume target at most once, and the next turn resumes the reseeded session in one launch', async () => {
    // The first native session minted is "pruned" right after turn 1: any
    // later `--resume` of it fails locally, before an API call, exactly as
    // Claude Code does (is_error result, zero turns, zero API time). Every
    // other launch answers normally.
    const claude = await writeFakeClaude(binDir!, 'claude-pruned', `
const prunedPath = path.join(stateDir, 'pruned-session');
if (launch.sessionId && !fs.existsSync(prunedPath)) fs.writeFileSync(prunedPath, launch.sessionId);
const pruned = fs.readFileSync(prunedPath, 'utf8');
const session = launch.sessionId || launch.resumeId;
emit({ type: 'system', subtype: 'init', model: 'claude-relaunch-test', session_id: session });
if (launch.resumeId && launch.resumeId === pruned) {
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
  setTimeout(() => process.exit(1), 20);
} else {
  emit({
    type: 'assistant',
    parent_tool_use_id: null,
    message: { id: 'msg-' + launch.index, content: [{ type: 'text', text: 'Answer ' + launch.index }], stop_reason: 'end_turn' },
  });
  emit({ type: 'result', subtype: 'success', is_error: false, num_turns: 1, stop_reason: 'end_turn', session_id: session });
  setTimeout(() => process.exit(0), 20);
}
`);

    started = await startDaemon(claude.bin);
    const conversation = await createConversation(started.url);

    // Turn 1 mints the native session that is about to be pruned.
    const turn1 = await launchesDuring(
      claude.ledgerPath,
      () => sendRunAndWait(started!.url, conversation),
      { max: 1, scope: 'a healthy first turn' },
    );
    expect(turn1.result.status).toBe('succeeded');
    const prunedSession = turn1.launches[0]?.sessionId;
    expect(prunedSession).toBeTruthy();

    // Turn 2 resumes the pruned session, which fails. The daemon clears the
    // stale handle and transparently reseeds this same turn with a fresh
    // session: one dead resume plus one reseed, never a second reseed.
    const turn2 = await launchesDuring(
      claude.ledgerPath,
      () => sendRunAndWait(started!.url, conversation),
      { max: 2, scope: 'a turn whose --resume target is missing' },
    );
    expect(turn2.result.status).toBe('succeeded');
    expect(turn2.launches, 'the missing resume target was not reseeded').toHaveLength(2);
    const [deadResume, reseed] = turn2.launches;
    expect(deadResume?.resumeId).toBe(prunedSession);
    expect(reseed?.resumeId, 'the reseed must not resume the stale session again').toBeNull();
    expect(reseed?.sessionId).toBeTruthy();
    expect(reseed?.sessionId).not.toBe(prunedSession);
    const turn2Events = await readRunEvents(turn2.result.eventsLogPath);
    expect(turn2Events.filter((event) => event.event === 'error')).toEqual([]);

    // Turn 3 resumes the reseeded session directly: exactly one launch per
    // message, no per-turn flapping between a dead resume and a reseed.
    const turn3 = await launchesDuring(
      claude.ledgerPath,
      () => sendRunAndWait(started!.url, conversation),
      { max: 1, scope: 'the turn after a reseed' },
    );
    expect(turn3.result.status).toBe('succeeded');
    expect(turn3.launches[0]?.resumeId).toBe(reseed?.sessionId);
  });

  it('classifies a startup is_error result as a visible failure, never as an empty success', async () => {
    // Every launch dies at startup: the CLI reports an is_error result before
    // any turn or API call, then exits non-zero. No assistant output at all.
    const claude = await writeFakeClaude(binDir!, 'claude-startup-error', `
const session = launch.sessionId || launch.resumeId;
emit({ type: 'system', subtype: 'init', model: 'claude-relaunch-test', session_id: session });
emit({
  type: 'result',
  subtype: 'error_during_execution',
  is_error: true,
  num_turns: 0,
  duration_ms: 0,
  duration_api_ms: 0,
  stop_reason: null,
  session_id: session,
  errors: ['Relaunch invariant fixture: Claude failed during startup'],
});
setTimeout(() => process.exit(1), 20);
`);

    started = await startDaemon(claude.bin);
    const conversation = await createConversation(started.url);

    const { result: run, launches } = await launchesDuring(
      claude.ledgerPath,
      () => sendRunAndWait(started!.url, conversation),
      { max: 2, scope: 'a run whose child fails at startup' },
    );
    expect(launches.length).toBeGreaterThanOrEqual(1);

    // The terminal state is a typed failure that carries the CLI's own cause.
    expect(run).toMatchObject({ status: 'failed', errorCode: 'AGENT_EXECUTION_FAILED' });
    expect(run.failureCategory, 'the startup failure ended untyped').toBeTruthy();
    expect(run.error).toContain('Relaunch invariant fixture: Claude failed during startup');
    const events = await readRunEvents(run.eventsLogPath);
    const surfaced = events.filter(
      (event) => event.event === 'error'
        && JSON.stringify(event.data).includes('Claude failed during startup'),
    );
    expect(surfaced.length, 'the is_error cause never reached the client as an error event').toBeGreaterThan(0);
  });
});

async function startDaemon(claudeBin: string): Promise<StartedServer> {
  const started = await startServer({ port: 0, returnServer: true }) as StartedServer;
  const response = await fetch(`${started.url}/api/app-config`, {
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
  return started;
}

type Conversation = { projectId: string; conversationId: string };

async function createConversation(url: string): Promise<Conversation> {
  const projectId = `relaunch_invariant_${randomUUID()}`;
  const response = await fetch(`${url}/api/projects`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id: projectId,
      name: 'Relaunch invariant probe',
      metadata: { kind: 'prototype' },
      skipDiscoveryBrief: true,
    }),
  });
  expect(response.status).toBe(200);
  const body = await response.json() as { conversationId: string };
  return { projectId, conversationId: body.conversationId };
}

async function sendRunAndWait(url: string, conversation: Conversation): Promise<RunStatus> {
  const response = await fetch(`${url}/api/runs`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-od-analytics-device-id': 'relaunch-invariant-test',
      'x-od-analytics-session-id': 'relaunch-invariant-session',
      'x-od-analytics-client-type': 'web',
    },
    body: JSON.stringify({
      projectId: conversation.projectId,
      conversationId: conversation.conversationId,
      assistantMessageId: `assistant_relaunch_${randomUUID()}`,
      clientRequestId: `client_relaunch_${randomUUID()}`,
      agentId: 'claude',
      message: 'please do the task',
      currentPrompt: 'please do the task',
    }),
  });
  expect(response.status).toBe(202);
  const { runId } = await response.json() as { runId: string };
  const startedAt = Date.now();
  while (Date.now() - startedAt < 15_000) {
    const statusResponse = await fetch(`${url}/api/runs/${encodeURIComponent(runId)}`);
    expect(statusResponse.status).toBe(200);
    const run = await statusResponse.json() as RunStatus;
    if (run.status === 'failed' || run.status === 'succeeded' || run.status === 'canceled') {
      return run;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`run ${runId} did not reach a terminal state`);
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
  const keys = [...TELEMETRY_ENV, 'OD_NEXT_STRATEGY_ROLLOUT', 'OD_CHAT_RUN_INACTIVITY_TIMEOUT_MS'];
  return Object.fromEntries(keys.map((key) => [key, process.env[key]]));
}

function restoreEnv(env: Record<string, string | undefined>): void {
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}
