import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import type { ModelSelection, SettledEvent, StreamUpdate } from '@powerformer-internal/pilot-sdk';
import type { PilotSendInputOptions } from '../gateway/cloud/pilot/client.ts';
import {
  PILOT_MESSAGES,
  pilotInputRequestId,
  runPilotTurn,
  type PilotSessions,
  type PilotTurnDeps,
} from '../gateway/cloud/pilot/run.ts';
import type { AgentRunEvent } from '../shared/agent-runtimes.ts';
import type { SuperAgentChat } from '../shared/super-agent.ts';

const sdkError = (code: string) => Object.assign(new Error(code), { code });
const usage = { input: 1, output: 1, total: 2, cost: 0 };
const reply = (cursor: string, text: string): SettledEvent =>
  ({ v: 1, cursor, type: 'assistant', entryId: Number(cursor), text, calls: [], usage, outcome: 'stop' } as SettledEvent);

type Held = {
  state: 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled';
  reason: string | null;
  finalCursor: string | null;
  revisions?: Record<string, string>;
};

class FakePilot {
  readonly inputs = new Map<string, Held>();
  readonly sent: string[] = [];
  readonly sentModels: (ModelSelection | undefined)[] = [];
  readonly mediaPolicies: Array<PilotSendInputOptions['mediaPolicy']> = [];
  readonly texts: string[] = [];
  readonly streamsFrom: (string | null)[] = [];
  events_: SettledEvent[] = [];
  drafts: StreamUpdate[] = [];
  cancels = 0;
  reachable = true;
  obeysCancel = true;
  initialInputState: 'queued' | 'processing' = 'processing';
  getTurnApprovals?: () => Promise<unknown>;
  private readonly changed = new Set<() => void>();

  private notify() {
    for (const wake of Array.from(this.changed)) wake();
  }

  private next(signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
      const wake = () => { this.changed.delete(wake); resolve(); };
      this.changed.add(wake);
      signal?.addEventListener('abort', () => { this.changed.delete(wake); reject(sdkError('aborted')); }, { once: true });
    });
  }

  private ask() {
    if (!this.reachable) throw sdkError('network');
  }

  emit(event: SettledEvent) {
    this.events_.push(event);
    this.notify();
  }

  emitDraft(text: string, tools: unknown[] = [], reset = false, thinking?: string) {
    this.drafts.push({ kind: 'draft', text, tools: tools as any, reset, thinking });
    this.notify();
  }

  finish(requestId: string, state: Held['state'], reason: string | null = null, revisions?: Record<string, string>) {
    this.inputs.set(requestId, {
      state, reason, finalCursor: state === 'completed' ? this.events_.at(-1)?.cursor ?? '0' : null, ...(revisions ? { revisions } : {}),
    });
    this.notify();
  }

  sendInput(_sessionId: string, text: string, requestId = 'input', options?: PilotSendInputOptions) {
    return {
      requestId,
      execute: async () => {
        this.ask();
        this.sent.push(requestId);
        this.sentModels.push(options?.model);
        this.mediaPolicies.push(options?.mediaPolicy);
        this.texts.push(text);
        if (!this.inputs.has(requestId)) this.inputs.set(requestId, { state: this.initialInputState, reason: null, finalCursor: null });
        return { commandId: `cmd-${requestId}` };
      },
    };
  }

  cancel(_sessionId: string, requestId = `cancel-${this.cancels}`) {
    return {
      requestId,
      execute: async () => {
        this.ask();
        this.cancels += 1;
        if (this.obeysCancel) {
          for (const [id, held] of this.inputs) {
            if (held.state === 'processing' || held.state === 'queued') this.finish(id, 'cancelled', 'aborted');
          }
        }
        return { commandId: `cmd-${requestId}` };
      },
    };
  }

  async getInput(_sessionId: string, requestId: string, _signal?: AbortSignal) {
    this.ask();
    const held = this.inputs.get(requestId);
    if (!held) throw sdkError('not_found');
    return { requestId, ...held };
  }

  async waitForInput(_sessionId: string, requestId: string, signal?: AbortSignal) {
    for (;;) {
      this.ask();
      const held = this.inputs.get(requestId);
      if (!held) throw sdkError('not_found');
      if (held.state !== 'processing' && held.state !== 'queued') return { requestId, ...held };
      await this.next(signal);
    }
  }

  async *events(_sessionId: string, { after, signal }: { after?: string | null; signal?: AbortSignal } = {}) {
    this.ask();
    this.streamsFrom.push(after ?? null);
    let index = after ? this.events_.findIndex(event => event.cursor === after) + 1 : 0;
    for (const draft of this.drafts.splice(0)) yield draft;
    for (;;) {
      while (index < this.events_.length) yield { kind: 'settled' as const, event: this.events_[index++] };
      for (const draft of this.drafts.splice(0)) yield draft;
      try {
        await this.next(signal);
      } catch {
        // fail-open: fake SSE stream exits cleanly when aborted
        return;
      }
    }
  }

  async readHistory(_sessionId: string, { after }: { after?: string | null } = {}) {
    this.ask();
    const start = after ? this.events_.findIndex(event => event.cursor === after) + 1 : 0;
    return { items: this.events_.slice(start), next: null };
  }
}

function chatRecord(overrides: Partial<SuperAgentChat> = {}): SuperAgentChat {
  return {
    id: 'chat-1', title: 'Game', engine: 'pilot', permissionMode: 'default', createdAt: 0, updatedAt: 0,
    state: 'running', messages: [], artifacts: [], approvals: [], ...overrides,
  } as SuperAgentChat;
}

function turnSetup(chat = chatRecord()) {
  const pilot = new FakePilot();
  const controller = new AbortController();
  const shown: AgentRunEvent[] = [];
  const sessions: PilotSessions = {
    ensureSession: async () => ({ sessionId: 's-1', fresh: !chat.remote?.cursor, projects: [] }),
    rebuildSession: async () => ({ sessionId: 's-1', fresh: true, projects: [] }),
    sessionSummary: async () => '',
    createPilotClient: () => pilot as any,
    mountAttachments: async () => {},
  };
  const deps: PilotTurnDeps = {
    sessions,
    readGame: async () => { throw new Error('no game'); },
    persist: async () => {},
    signal: controller.signal,
    onEvent: event => {
      shown.push(event);
      if (event.type !== 'message.delta' && event.type !== 'message.complete') return;
      const existing = chat.messages.find(message => message.id === event.messageId);
      const text = event.type === 'message.delta' ? (existing?.text ?? '') + event.delta : event.text;
      if (existing) existing.text = text;
      else chat.messages.push({ id: event.messageId!, role: 'assistant', text, createdAt: 0 });
    },
    stopConfirmMs: 40,
    streamSettleMs: 40,
  };
  return { chat, pilot, controller, shown, deps };
}

const input = { requestId: 'req-2', text: 'Add a boss wave' };
const sendId = pilotInputRequestId('chat-1', 'req-2');
const until = async (done: () => boolean | Promise<boolean>, what: string) => {
  for (let i = 0; i < 400 && !await done(); i += 1) await delay(5);
  assert.ok(await done(), `timed out waiting until ${what}`);
};

test('pilot turn: a silently stalled processing input is cancelled and fails with TIMEOUT (OPEND-7590)', async () => {
  const { chat, pilot, deps } = turnSetup();
  pilot.initialInputState = 'processing';
  pilot.obeysCancel = false;
  deps.processingIdleTimeoutMs = 50;
  const outcome = await runPilotTurn({ chat }, input, deps);
  assert.deepEqual(outcome, { state: 'failed', error: PILOT_MESSAGES.temporarilyUnavailable, terminalCode: 'TIMEOUT' });
  assert.equal(pilot.cancels, 1);
  assert.equal(chat.remote?.activeInput?.stopRequested, true);
});

test('pilot turn: active SSE progress resets the processing idle watchdog (OPEND-7590)', async () => {
  const { chat, pilot, deps } = turnSetup();
  pilot.initialInputState = 'processing';
  deps.processingIdleTimeoutMs = 90;
  const running = runPilotTurn({ chat }, input, deps);
  await until(() => pilot.sent.length === 1, 'input sent');
  await delay(45);
  pilot.emit(reply('1', 'Working...'));
  await delay(45);
  pilot.emit(reply('2', 'Almost done...'));
  await delay(45);
  pilot.finish(sendId, 'completed');
  assert.deepEqual(await running, { state: 'idle' });
  assert.equal(pilot.cancels, 0);
});

test('pilot turn: active pending user approval pauses the processing idle watchdog, while expired approvals still time out (OPEND-7590)', async () => {
  const { chat, pilot, deps } = turnSetup();
  pilot.initialInputState = 'processing';
  deps.processingIdleTimeoutMs = 40;
  let pendingApproval = true;
  pilot.getTurnApprovals = async () => ({
    approvals: pendingApproval
      ? [{ status: 'pending', expiresAt: new Date(Date.now() + 60_000).toISOString() }]
      : [{ status: 'approved' }],
  });
  const running = runPilotTurn({ chat }, input, deps);
  await until(() => pilot.sent.length === 1, 'input sent');
  await delay(100);
  assert.equal(pilot.cancels, 0);
  pendingApproval = false;
  pilot.emit(reply('1', 'Approved and done.'));
  pilot.finish(sendId, 'completed');
  assert.deepEqual(await running, { state: 'idle' });

  const expiredSetup = turnSetup();
  expiredSetup.pilot.initialInputState = 'processing';
  expiredSetup.pilot.obeysCancel = false;
  expiredSetup.deps.processingIdleTimeoutMs = 40;
  expiredSetup.pilot.getTurnApprovals = async () => ({
    approvals: [{ status: 'pending', expiresAt: new Date(Date.now() - 1_000).toISOString() }],
  });
  const expiredOutcome = await runPilotTurn({ chat: expiredSetup.chat }, input, expiredSetup.deps);
  assert.deepEqual(expiredOutcome, { state: 'failed', error: PILOT_MESSAGES.temporarilyUnavailable, terminalCode: 'TIMEOUT' });
  assert.equal(expiredSetup.pilot.cancels, 1);
});

test('pilot turn: transient getTurnApprovals failure does not prematurely cancel a processing turn (OPEND-7590)', async () => {
  const { chat, pilot, deps } = turnSetup();
  pilot.initialInputState = 'processing';
  deps.processingIdleTimeoutMs = 40;
  let probeCalls = 0;
  pilot.getTurnApprovals = async () => {
    probeCalls += 1;
    throw new Error('transient approval endpoint error');
  };
  const running = runPilotTurn({ chat }, input, deps);
  await until(() => probeCalls >= 2, 'approval probe failed at least twice without cancelling');
  assert.equal(pilot.cancels, 0);
  pilot.emit(reply('1', 'Recovered.'));
  pilot.finish(sendId, 'completed');
  assert.deepEqual(await running, { state: 'idle' });
});

test('pilot turn: SSE progress arriving during the idle probe prevents false cancellation (OPEND-7590)', async () => {
  const { chat, pilot, deps } = turnSetup();
  pilot.initialInputState = 'processing';
  deps.processingIdleTimeoutMs = 45;
  const origGetInput = pilot.getInput.bind(pilot);
  let injectedDuringProbe = false;
  pilot.getInput = async (sessionId, requestId, signal) => {
    const res = await origGetInput(sessionId, requestId, signal);
    if (!injectedDuringProbe && res.state === 'processing') {
      injectedDuringProbe = true;
      pilot.emit(reply('1', 'Progress during probe'));
      await delay(20);
    }
    return res;
  };
  const running = runPilotTurn({ chat }, input, deps);
  await until(() => injectedDuringProbe, 'SSE progress injected during getInput probe');
  await delay(15);
  assert.equal(pilot.cancels, 0, 'progress during probe must prevent cancellation');
  pilot.finish(sendId, 'completed');
  assert.deepEqual(await running, { state: 'idle' });
});

test('pilot turn: disables processing idle watchdog when no SSE stream is attached (after=undefined) (OPEND-7590)', async () => {
  const { chat, pilot, deps } = turnSetup(chatRecord());
  deps.sessions.ensureSession = async () => ({ sessionId: 's-1', fresh: false, projects: [] });
  pilot.initialInputState = 'processing';
  deps.processingIdleTimeoutMs = 40;
  pilot.readHistory = async () => {
    throw new Error('history unreadable');
  };
  let sseSubscribes = 0;
  const origEvents = pilot.events.bind(pilot);
  pilot.events = (sessionId, options) => {
    sseSubscribes += 1;
    return origEvents(sessionId, options);
  };
  const running = runPilotTurn({ chat }, input, deps);
  await until(() => pilot.sent.length === 1, 'input sent');
  await delay(120);
  assert.equal(sseSubscribes, 0, 'no SSE consumer should be attached when startCursor is undefined');
  assert.equal(pilot.cancels, 0, 'healthy processing turn without SSE tracking must not be cancelled');
  pilot.finish(sendId, 'completed');
  assert.deepEqual(await running, { state: 'idle' });
});

test('pilot turn: synthetic SDK reconnect-reset drafts do not defeat the processing idle watchdog (OPEND-7590)', async () => {
  const { chat, pilot, deps } = turnSetup();
  pilot.initialInputState = 'processing';
  deps.processingIdleTimeoutMs = 60;
  const running = runPilotTurn({ chat }, input, deps);
  await until(() => pilot.sent.length === 1, 'input sent');
  const resetTimer = setInterval(() => {
    pilot.emitDraft('', [], true);
  }, 15);
  try {
    const outcome = await running;
    assert.deepEqual(outcome, { state: 'failed', error: PILOT_MESSAGES.temporarilyUnavailable, terminalCode: 'TIMEOUT' });
    assert.equal(pilot.cancels, 1, 'stalled turn must still be cancelled despite empty reconnect reset drafts');
  } finally {
    clearInterval(resetTimer);
  }
});

for (const field of ['text', 'thinking']) {
  test('pilot turn: changing ' + field + ' keeps the input active', async () => {
    const { chat, pilot, deps } = turnSetup();
    pilot.initialInputState = 'processing';
    deps.processingIdleTimeoutMs = 80;
    const running = runPilotTurn({ chat }, input, deps);
    await until(() => pilot.sent.length === 1, 'input sent');
    for (let i = 1; i <= 4; i += 1) {
      await delay(30);
      if (field === 'text') pilot.emitDraft('Generating ' + i);
      else pilot.emitDraft('', [], true, 'Thinking ' + i);
    }
    assert.equal(pilot.cancels, 0, 'changing draft tokens must keep resetting the idle watchdog');
    pilot.finish(sendId, 'completed');
    assert.deepEqual(await running, { state: 'idle' });
  });
}

test('pilot turn: definitive no-approval errors (404 not_found / 403 approval_actor_forbidden / 4xx http_error) cancel stalled auto-mode turns immediately instead of resetting idle timer (OPEND-8683)', async () => {
  for (const err of [
    sdkError('not_found'),
    sdkError('approval_actor_forbidden'),
    Object.assign(new Error('HTTP 404'), { code: 'http_error', retryable: false }),
    Object.assign(new Error('Not found'), { status: 404 }),
  ]) {
    const { chat, pilot, deps } = turnSetup();
    pilot.initialInputState = 'processing';
    pilot.obeysCancel = false;
    deps.processingIdleTimeoutMs = 40;
    let probeCalls = 0;
    pilot.getTurnApprovals = async () => {
      probeCalls += 1;
      throw err;
    };
    const outcome = await runPilotTurn({ chat }, input, deps);
    assert.deepEqual(outcome, { state: 'failed', error: PILOT_MESSAGES.temporarilyUnavailable, terminalCode: 'TIMEOUT' });
    assert.equal(probeCalls, 1, `definitive error ${String((err as { code?: string }).code ?? err.message)} must fail after 1 probe`);
    assert.equal(pilot.cancels, 1);
  }
});

test('pilot turn: persistent unknown getTurnApprovals errors (including 401 authentication and per-probe aborted timeouts) cap at 3 probes without infinite keepalive (OPEND-8683)', async () => {
  for (const err of [
    Object.assign(new Error('probe timed out'), { code: 'aborted', retryable: false }),
    Object.assign(new Error('HTTP 401'), { code: 'authentication', retryable: false, status: 401 }),
  ]) {
    const { chat, pilot, deps } = turnSetup();
    pilot.initialInputState = 'processing';
    pilot.obeysCancel = false;
    deps.processingIdleTimeoutMs = 35;
    let probeCalls = 0;
    pilot.getTurnApprovals = async () => {
      probeCalls += 1;
      throw err;
    };
    const outcome = await runPilotTurn({ chat }, input, deps);
    assert.deepEqual(outcome, { state: 'failed', error: PILOT_MESSAGES.temporarilyUnavailable, terminalCode: 'TIMEOUT' });
    assert.equal(probeCalls, 3, `unknown probes must retry boundedly and terminate at 3 consecutive failures (${String((err as { code?: string }).code)})`);
    assert.equal(pilot.cancels, 1);
  }
});
