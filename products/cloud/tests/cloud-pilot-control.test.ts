// Stopping a cloud turn, picking one up after a restart, and failure messages (OPEND-6093). How a turn ends
// is decided by Pilot's state for its input: Stop asks Pilot to cancel, a turn whose process went away is
// continued from the recorded input and event cursor, and an input the conversation no longer follows is
// cancelled before the next one is sent.
import test from 'node:test';
import { tvInteractiveHandoff } from '../shared/tv-interactive-handoff.ts';
import { tvAdaptationHandoff, tvAdaptationSelection } from '../shared/tv-adaptation-handoff.ts';
import assert from 'node:assert/strict';
import {
  APPROVAL_CONNECTION_MESSAGE,
  MockPilotApprovalSdk,
  PilotApprovalLoop,
} from '../gateway/cloud/pilot/approvals.ts';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import type { ModelSelection, SessionSettings, SettledEvent, StreamUpdate } from '@powerformer-internal/pilot-sdk';
import { createPilotClient, type PilotSendInputOptions } from '../gateway/cloud/pilot/client.ts';
import type { PilotAccess } from '../gateway/cloud/pilot/authorization.ts';
import { CloudTurnError } from '../gateway/cloud/pilot/models.ts';
import {
  PILOT_MODEL_SWITCH_MESSAGES,
  pilotModelSwitchRequestId,
} from '../gateway/cloud/pilot/settings.ts';
import { PILOT_DELIVERY_NOTICES, shelfFilesDigest } from '../gateway/cloud/pilot/delivery.ts';
import { chatProjectStoreFor, setPilotWriteAccess } from '../gateway/chat-project-bindings.ts';
import { setGameShelfForTesting, type ShelfClient } from '../gateway/cloud/shelf/client.ts';
import { setLibraryAccess, type LibraryIndexInput } from '../gateway/cloud/shelf/library-index.ts';
import { chatOutputsFileUrl } from '../gateway/cloud/shelf/outputs.ts';
import { gameProjectsFor } from '../game-projects.ts';
import { designProjectsFor } from '../design-projects.ts';
import type { AmrPilotGrant } from '../src/auth/amr-pilot-auth.ts';
import {
  PILOT_MESSAGES,
  PILOT_STOP_CONFIRM_MS,
  pilotFailureMessage,
  pilotInputRequestId,
  resumePilotTurn,
  runPilotTurn,
  setPilotTurnLimitMs,
  settlePilotInput,
  type PilotSessions,
  type PilotTurnDeps,
} from '../gateway/cloud/pilot/run.ts';
import {
  CLUSTER_STOP_CONTROL_TIMEOUT_BUFFER_MS,
  extractActionCardFromTool,
  SuperAgentConversations,
  setConversationStores,
  setPilotTurnStore,
  setSuperAgentCluster,
  setSuperAgentPilotAccessResolver,
} from '../gateway/super-agent.ts';
import {
  clearCloudTrackingActorCacheForTests,
  installCloudTrackingBridgeHooks,
  rememberCloudTrackingActorForDir,
  runWithCloudTrackingActor,
} from '../gateway/cloud-tracking-context.ts';
import type { CloudBridgeWorkUsableEvent, CloudBridgeTurnFinishedEvent, CloudTrackingBridgeActor, CloudTrackingBridgeHooks } from '../shared/cloud-tracking-bridge.ts';
import { readWorkspacePaidGenerationPolicy } from '../gateway/settings-storage.ts';
import { CHAT_SAVE_CONFLICT, CHAT_TURN_HELD_ELSEWHERE } from '../src/contracts/agent-conversations.ts';
import { PILOT_TURN_HOLD_TTL_MS, type PilotTurnStore, type StoredPilotGrant } from '../src/contracts/pilot-turns.ts';
import { turnHolderValue } from '../src/services/agent-turns.ts';
import { metricsRegistry, renderPrometheusMetrics, resetMetricsForTests } from '../src/observability/metrics.ts';
import {
  DEFAULT_CLUSTER_CONTROL_TIMEOUT_MS,
  createMemorySuperAgentClusterHub,
} from '../src/services/super-agent-cluster.ts';
import type { AgentRunEvent } from '../shared/agent-runtimes.ts';
import type { SuperAgentChat, SuperAgentPilotInput, SuperAgentResourceAttachment } from '../shared/super-agent.ts';
import { applyChatPatch, type SuperAgentChatPatch } from '../shared/super-agent-stream.ts';
import { fixture } from './fixtures.ts';
import { sharedConversations } from './shared-conversations.ts';
import { serveTurnMetrics } from './turn-metrics.ts';

const sdkError = (code: string) => Object.assign(new Error(code), { code });
const usage = { input: 1, output: 1, total: 2, cost: 0 };
const reply = (cursor: string, text: string): SettledEvent =>
  ({ v: 1, cursor, type: 'assistant', entryId: Number(cursor), text, calls: [], usage, outcome: 'stop' } as SettledEvent);

type Held = {
  state: 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled';
  reason: string | null;
  finalCursor: string | null;
  error?: { code: string; message: string; retryable: boolean };
  revisions?: Record<string, string>;
};

/** An in-memory Pilot with one session: it holds inputs, keeps the session's events and obeys cancel. */
class FakePilot {
  readonly inputs = new Map<string, Held>();
  readonly sent: string[] = [];
  readonly sentModels: (ModelSelection | undefined)[] = [];
  readonly mediaPolicies: Array<PilotSendInputOptions['mediaPolicy']> = [];
  readonly texts: string[] = [];
  readonly settingsCalls: { sessionId: string; settings: SessionSettings; requestId: string }[] = [];
  settingsErrors: (Error | string)[] = [];
  onSettingsCall?: () => Promise<void> | void;
  models = [{ provider: 'vela', id: 'model-a', label: 'Model A', default: true }];
  sessionConfig?: unknown;
  readonly streamsFrom: (string | null)[] = [];
  events_: SettledEvent[] = [];
  drafts: StreamUpdate[] = [];
  cancels = 0;
  reachable = true;
  /** Whether a cancel ends the inputs Pilot is running. */
  obeysCancel = true;
  /** Optional delay before `cancel().execute()` responds (simulates slow Pilot cancel). */
  cancelDelayMs = 0;
  /** Optional delay after `cancel().execute()` returns before inputs transition to cancelled. */
  cancelTerminalDelayMs = 0;
  initialInputState: 'queued' | 'processing' = 'processing';
  private readonly changed = new Set<() => void>();

  private notify() {
    for (const wake of [...this.changed]) wake();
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

  finish(requestId: string, state: Held['state'], reason: string | null = null, revisions?: Record<string, string>) {
    this.inputs.set(requestId, {
      state, reason, finalCursor: state === 'completed' ? this.events_.at(-1)?.cursor ?? '0' : null, ...(revisions ? { revisions } : {}),
    });
    this.notify();
  }

  async listModels() {
    return { models: this.models };
  }

  async getSession(sessionId: string) {
    this.ask();
    const projects = (this.sessionConfig as { projects?: { shelfProjectId: string; name: string; access: 'rw' | 'ro' }[] }).projects ?? [];
    return {
      sessionId,
      mounts: projects.map(project => ({
        name: project.name,
        shelfProjectId: project.shelfProjectId,
        path: `${project.access === 'rw' ? '/workspace/projects' : '/workspace/refs'}/${project.name}/`,
        writable: project.access === 'rw',
      })),
    };
  }

  createSession(config: unknown, requestId = 'session') {
    this.sessionConfig = config;
    return { requestId, execute: async () => { this.ask(); return { sessionId: 's-1' }; } };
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

  updateSettings(sessionId: string, settings: SessionSettings, requestId = 'settings') {
    return {
      requestId,
      execute: async () => {
        await this.onSettingsCall?.();
        this.settingsCalls.push({ sessionId, settings, requestId });
        this.ask();
        const nextErr = this.settingsErrors.shift();
        if (nextErr) {
          throw typeof nextErr === 'string' ? sdkError(nextErr) : nextErr;
        }
        return { commandId: `cmd-${requestId}` };
      },
    };
  }

  cancel(_sessionId: string, requestId = `cancel-${this.cancels}`) {
    return {
      requestId,
      execute: async (signal?: AbortSignal) => {
        if (this.cancelDelayMs > 0) {
          await delay(this.cancelDelayMs, undefined, { signal, ref: false });
        }
        this.ask();
        this.cancels += 1;
        if (this.obeysCancel) {
          const markCancelled = () => {
            for (const [id, held] of this.inputs) if (held.state === 'processing' || held.state === 'queued') this.finish(id, 'cancelled', 'aborted');
          };
          if (this.cancelTerminalDelayMs > 0) {
            setTimeout(markCancelled, this.cancelTerminalDelayMs).unref();
          } else {
            markCancelled();
          }
        }
        return { commandId: `cmd-${requestId}` };
      },
    };
  }

  async getInput(_sessionId: string, requestId: string) {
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

/** The turn runner against the fake, with the conversation's messages kept the way the conversation keeps them. */
function turnSetup(chat = chatRecord()) {
  const pilot = new FakePilot();
  const controller = new AbortController();
  const shown: AgentRunEvent[] = [];
  const sessions: PilotSessions = {
    ensureSession: async () => ({ sessionId: 's-1', fresh: !chat.remote?.cursor, projects: [] }),
    rebuildSession: async () => ({ sessionId: 's-1', fresh: true, projects: [] }),
    sessionSummary: async () => '',
    createPilotClient: () => pilot as any,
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
const earlierRecord = (): SuperAgentPilotInput => ({ requestId: 'og-turn:chat-1:req-1', sessionId: 's-1', startedAt: 1 });
const settle = async () => { for (let i = 0; i < 5; i += 1) await delay(5); };
/** Waits for something the service does in the background. */
const until = async (done: () => boolean | Promise<boolean>, what: string) => {
  for (let i = 0; i < 400 && !await done(); i += 1) await delay(5);
  assert.ok(await done(), `timed out waiting until ${what}`);
};

test('pilot turn: a stuck queued input fails with recovery guidance, not a fabricated balance error', async () => {
  const { chat, pilot, deps } = turnSetup();
  pilot.initialInputState = 'queued';
  pilot.obeysCancel = false;
  deps.queueDeadlineMs = 20;
  const outcome = await runPilotTurn({ chat }, input, deps);
  assert.deepEqual(outcome, { state: 'failed', error: PILOT_MESSAGES.queueTimeout, terminalCode: 'QUEUE_TIMEOUT' });
  assert.equal(pilot.cancels, 1);
  assert.equal(chat.remote?.activeInput?.requestId, sendId);
  assert.equal(chat.remote?.activeInput?.stopRequested, true, 'cancel acceptance does not establish cancellation');
  assert.deepEqual(pilot.sent, [sendId]);

  // The next user request cannot send a new input while Pilot still holds the earlier one.
  const retry = await runPilotTurn({ chat }, { ...input, requestId: 'retry' }, deps);
  assert.deepEqual(retry, { state: 'failed', error: PILOT_MESSAGES.previousTurnRunning });
  assert.deepEqual(pilot.sent, [sendId]);
});

for (const mode of ['auto', 'ask'] as const) {
  test(`pilot retry: ${mode} to forbid cancels the prior input before using a new ID`, async () => {
    const original = { requestId: sendId, sessionId: 's-1', startedAt: 1, mediaPolicy: { version: 1 as const, mode } };
    const { chat, pilot, deps } = turnSetup(chatRecord({ remote: { activeInput: original } }));
    pilot.inputs.set(sendId, { state: 'queued', reason: null, finalCursor: null });
    const rebound: string[] = [];
    deps.replaceInputRequestId = async (previous, next) => {
      assert.equal(previous, sendId);
      assert.equal(pilot.inputs.get(previous)?.state, 'cancelled');
      rebound.push(next);
      return true;
    };
    const pending = runPilotTurn({ chat }, { ...input, mediaPolicy: { version: 1, mode: 'forbid' } }, deps);
    await until(() => pilot.sent.length === 1, 'replacement input sent');
    const next = pilot.sent[0];
    assert.notEqual(next, sendId);
    assert.deepEqual(rebound, [next]);
    assert.equal(pilot.cancels, 1);
    assert.deepEqual(pilot.mediaPolicies, [{ version: 1, mode: 'forbid' }]);
    assert.equal(chat.remote?.activeInput?.requestId, next);
    assert.equal(chat.remote?.activeInput?.originalRequestId, sendId);
    assert.deepEqual(chat.remote?.activeInput?.mediaPolicy, { version: 1, mode: 'forbid' });
    pilot.emit(reply('1', 'Done.'));
    pilot.finish(next, 'completed');
    assert.deepEqual(await pending, { state: 'idle' });
  });
}

test('pilot retry: tightening cannot replay when cancellation of the prior input is unconfirmed', async () => {
  const original = { requestId: sendId, sessionId: 's-1', startedAt: 1, mediaPolicy: { version: 1 as const, mode: 'auto' as const } };
  const { chat, pilot, deps } = turnSetup(chatRecord({ remote: { activeInput: original } }));
  pilot.inputs.set(sendId, { state: 'processing', reason: null, finalCursor: null });
  pilot.obeysCancel = false;
  assert.deepEqual(await runPilotTurn({ chat }, { ...input, mediaPolicy: { version: 1, mode: 'forbid' } }, deps), {
    state: 'failed', error: PILOT_MESSAGES.mediaPolicyChanged,
  });
  assert.equal(pilot.cancels, 1);
  assert.deepEqual(pilot.sent, []);
  assert.equal(chat.remote?.activeInput?.stopRequested, true);
  assert.deepEqual(chat.remote?.activeInput?.mediaPolicy, { version: 1, mode: 'auto' });
});

for (const outcome of ['running', 'unreachable'] as const) {
  test(`pilot retry: user Stop wins when a tightening cannot settle the old ${outcome} input`, async t => {
    const original = { requestId: sendId, sessionId: 's-1', startedAt: 1, mediaPolicy: { version: 1 as const, mode: 'auto' as const } };
    const { chat, pilot, deps } = turnSetup(chatRecord({ remote: { activeInput: original } }));
    pilot.inputs.set(sendId, { state: 'processing', reason: null, finalCursor: null });
    pilot.obeysCancel = false;
    let userStopping = false;
    deps.isStopRequested = () => userStopping;
    const cancel = pilot.cancel.bind(pilot);
    t.mock.method(pilot, 'cancel', (...args: Parameters<typeof pilot.cancel>) => {
      const command = cancel(...args);
      return { ...command, execute: async () => {
        userStopping = true;
        if (outcome === 'unreachable') pilot.reachable = false;
        return command.execute();
      } };
    });
    assert.deepEqual(await runPilotTurn({ chat }, { ...input, mediaPolicy: { version: 1, mode: 'forbid' } }, deps), { state: 'cancelled' });
    assert.deepEqual(pilot.sent, []);
    assert.equal(chat.remote?.activeInput?.stopRequested, true);
    assert.deepEqual(chat.remote?.activeInput?.mediaPolicy, { version: 1, mode: 'auto' });
  });
}

test('pilot retry: the restricted replacement skips events left by the cancelled input (OPEND-6671)', async () => {
  const original = { requestId: sendId, sessionId: 's-1', startedAt: 1, mediaPolicy: { version: 1 as const, mode: 'auto' as const } };
  const { chat, pilot, deps } = turnSetup(chatRecord({ remote: { activeInput: original, cursor: { sessionId: 's-1', value: '1' } } }));
  pilot.events_ = [reply('1', 'Already shown.'), reply('2', 'Old input, not yet shown.')];
  pilot.inputs.set(sendId, { state: 'processing', reason: null, finalCursor: null });
  const pending = runPilotTurn({ chat }, { ...input, mediaPolicy: { version: 1, mode: 'forbid' } }, deps);
  await until(() => pilot.streamsFrom.length === 1, 'replacement starts following events');
  assert.deepEqual(pilot.streamsFrom, ['2']);
  assert.deepEqual(pilot.mediaPolicies, [{ version: 1, mode: 'forbid' }]);
  const next = pilot.sent[0];
  assert.notEqual(next, sendId);
  pilot.emit(reply('3', 'New answer.'));
  pilot.finish(next, 'completed');
  assert.deepEqual(await pending, { state: 'idle' });
  assert.deepEqual(chat.messages.map(message => message.text), ['New answer.']);
});

test('pilot retry: no restricted replacement is sent if its policy record cannot be saved (OPEND-6664)', async () => {
  const original = { requestId: sendId, sessionId: 's-1', startedAt: 1, mediaPolicy: { version: 1 as const, mode: 'auto' as const } };
  const { chat, pilot, deps } = turnSetup(chatRecord({ remote: { activeInput: original } }));
  pilot.inputs.set(sendId, { state: 'processing', reason: null, finalCursor: null });
  const saveFailed = new Error('Could not save the replacement input.');
  let writes = 0;
  deps.record = async () => {
    writes += 1;
    assert.notEqual(chat.remote?.activeInput?.requestId, sendId);
    assert.deepEqual(chat.remote?.activeInput?.mediaPolicy, { version: 1, mode: 'forbid' });
    throw saveFailed;
  };
  await assert.rejects(runPilotTurn({ chat }, { ...input, mediaPolicy: { version: 1, mode: 'forbid' } }, deps), saveFailed);
  assert.equal(writes, 1);
  assert.equal(pilot.inputs.get(sendId)?.state, 'cancelled');
  assert.deepEqual(pilot.sent, [], 'the unrecorded replacement does not reach Pilot');
});

test('pilot retry: Stop during an uncertain send prevents a policy-tightened replay', async t => {
  const { chat, pilot, deps } = turnSetup();
  let mode: 'auto' | 'forbid' = 'auto';
  deps.resolveMediaPolicy = async () => ({ version: 1, mode });
  deps.replaceInputRequestId = async () => {
    assert.fail('Stop must not rebind the input ID');
  };
  const send = pilot.sendInput.bind(pilot);
  t.mock.method(pilot, 'sendInput', (...args: Parameters<typeof pilot.sendInput>) => {
    const command = send(...args);
    return { ...command, execute: async () => {
      await command.execute();
      mode = 'forbid';
      chat.remote!.activeInput!.stopRequested = true;
      pilot.reachable = false;
      throw sdkError('result_uncertain');
    } };
  });
  assert.deepEqual(await runPilotTurn({ chat }, { ...input, mediaPolicy: { version: 1, mode: 'auto' } }, deps), { state: 'cancelled' });
  assert.deepEqual(pilot.sent, [sendId]);
  assert.deepEqual(pilot.mediaPolicies, [{ version: 1, mode: 'auto' }]);
  assert.equal(chat.remote?.activeInput?.requestId, sendId);
  assert.equal(chat.remote?.activeInput?.stopRequested, true);
  assert.deepEqual(chat.remote?.activeInput?.mediaPolicy, { version: 1, mode: 'auto' });
});

test('pilot retry: a completed uncertain input wins over Stop and policy tightening even after a transient lookup failure', async t => {
  const { chat, pilot, deps } = turnSetup();
  let mode: 'auto' | 'forbid' = 'auto';
  deps.resolveMediaPolicy = async () => ({ version: 1, mode });
  const send = pilot.sendInput.bind(pilot);
  t.mock.method(pilot, 'sendInput', (...args: Parameters<typeof pilot.sendInput>) => {
    const command = send(...args);
    return { ...command, execute: async () => {
      await command.execute();
      pilot.emit(reply('1', 'Completed before Stop.'));
      pilot.finish(sendId, 'completed');
      mode = 'forbid';
      chat.remote!.activeInput!.stopRequested = true;
      throw sdkError('result_uncertain');
    } };
  });
  const getInput = pilot.getInput.bind(pilot);
  let lookups = 0;
  t.mock.method(pilot, 'getInput', async (...args: Parameters<typeof pilot.getInput>) => {
    if (++lookups === 1) throw sdkError('network');
    return getInput(...args);
  });
  assert.deepEqual(await runPilotTurn({ chat }, { ...input, mediaPolicy: { version: 1, mode: 'auto' } }, deps), { state: 'idle' });
  assert.deepEqual(pilot.sent, [sendId]);
  assert.equal(lookups, 2, 'the uncertain send is settled using a fresh lookup');
  assert.equal(chat.remote?.activeInput, undefined);
  assert.deepEqual(chat.messages.map(message => message.text), ['Completed before Stop.']);
});

test('pilot retry: previously completed or stopped inputs are not automatically replayed', async () => {
  for (const stopRequested of [false, true]) {
    const original = {
      requestId: sendId, sessionId: 's-1', startedAt: 1, acceptedAt: 2,
      mediaPolicy: { version: 1 as const, mode: 'auto' as const }, stopRequested,
    };
    const { chat, pilot, deps } = turnSetup(chatRecord({ remote: { activeInput: original } }));
    pilot.inputs.set(sendId, {
      state: stopRequested ? 'processing' : 'completed', reason: null, finalCursor: null,
    });
    const result = await runPilotTurn({ chat }, {
      ...input, mediaPolicy: { version: 1, mode: stopRequested ? 'auto' : 'forbid' },
    }, deps);
    assert.deepEqual(result, stopRequested ? { state: 'cancelled' } : {
      state: 'failed', error: PILOT_MESSAGES.mediaPolicyChanged,
    });
    assert.deepEqual(pilot.sent, []);
    assert.equal(chat.remote?.activeInput, undefined);
  }
});

test('pilot retry: an unconfirmed previous user stop keeps its existing recovery guidance', async () => {
  const original = {
    requestId: sendId, sessionId: 's-1', startedAt: 1, stopRequested: true,
    mediaPolicy: { version: 1 as const, mode: 'auto' as const },
  };
  const { chat, pilot, deps } = turnSetup(chatRecord({ remote: { activeInput: original } }));
  pilot.inputs.set(sendId, { state: 'processing', reason: null, finalCursor: null });
  pilot.obeysCancel = false;
  assert.deepEqual(await runPilotTurn({ chat }, { ...input, mediaPolicy: original.mediaPolicy }, deps), {
    state: 'failed', error: PILOT_MESSAGES.previousTurnRunning,
  });
  assert.deepEqual(pilot.sent, []);
  assert.equal(chat.remote?.activeInput?.stopRequested, true);
});

test('pilot resumed turn: the startup deadline is measured from the recorded input, not from reconnect', async () => {
  const record = earlierRecord();
  const { chat, pilot, deps } = turnSetup(chatRecord({ remote: { activeInput: record } }));
  pilot.inputs.set(record.requestId, { state: 'queued', reason: null, finalCursor: null });
  pilot.obeysCancel = false;
  assert.deepEqual(await resumePilotTurn({ chat }, deps), { state: 'failed', error: PILOT_MESSAGES.queueTimeout, terminalCode: 'QUEUE_TIMEOUT' });
  assert.equal(chat.remote?.activeInput?.stopRequested, true);
  assert.equal(pilot.cancels, 1);
  assert.deepEqual(pilot.sent, []);
});

test('pilot turn: send retries and reconciliation do not consume the accepted input queue budget', async t => {
  const { chat, pilot, deps } = turnSetup();
  let now = 1_000;
  t.mock.method(Date, 'now', () => now);
  pilot.initialInputState = 'queued';
  const sends = pilot.sendInput.bind(pilot);
  t.mock.method(pilot, 'sendInput', (...args: Parameters<typeof pilot.sendInput>) => {
    const command = sends(...args);
    return {
      ...command,
      execute: async () => {
        await command.execute();
        now += 45_000;
        throw sdkError('result_uncertain');
      },
    };
  });
  const lookup = pilot.getInput.bind(pilot);
  t.mock.method(pilot, 'getInput', async (...args: Parameters<typeof pilot.getInput>) => {
    now += 45_000;
    return lookup(...args);
  });
  const writes: SuperAgentPilotInput[] = [];
  deps.persist = async () => {
    if (chat.remote?.activeInput) writes.push(structuredClone(chat.remote.activeInput));
  };
  const following = Promise.withResolvers<void>();
  const wait = pilot.waitForInput.bind(pilot);
  t.mock.method(pilot, 'waitForInput', (...args: Parameters<typeof pilot.waitForInput>) => {
    following.resolve();
    return wait(...args);
  });
  const running = runPilotTurn({ chat }, input, deps);
  await following.promise;
  assert.deepEqual(writes[0], { requestId: sendId, sessionId: 's-1', startedAt: 1_000, mediaPolicy: { version: 1, mode: 'forbid' }, needsSessionSummary: true });
  assert.equal(writes.at(-1)?.acceptedAt, 136_000, 'confirmed acceptance is durable before following the input');
  assert.equal(writes.at(-1)?.startedAt, 1_000, 'the overall turn start is unchanged');
  await delay(20);
  assert.equal(pilot.cancels, 0, 'a freshly confirmed queued input is not immediately cancelled');
  pilot.finish(sendId, 'completed');
  assert.deepEqual(await running, { state: 'idle' });
  assert.deepEqual(pilot.sent, [sendId, sendId]);
});

test('pilot resumed turn: a persisted acceptance timestamp preserves the remaining queue budget', async () => {
  const record = { ...earlierRecord(), acceptedAt: Date.now() };
  const { chat, pilot, deps } = turnSetup(chatRecord({ remote: { activeInput: record } }));
  deps.queueDeadlineMs = 1_000;
  pilot.inputs.set(record.requestId, { state: 'queued', reason: null, finalCursor: null });
  const running = resumePilotTurn({ chat }, deps);
  await delay(20);
  assert.equal(pilot.cancels, 0, 'the old send start does not exhaust the new acceptance budget');
  pilot.finish(record.requestId, 'completed');
  assert.deepEqual(await running, { state: 'idle' });
});

test('pilot resumed turn: an expired accepted input is not given a fresh queue budget', async () => {
  const record = { ...earlierRecord(), acceptedAt: Date.now() - 60_000 };
  const { chat, pilot, deps } = turnSetup(chatRecord({ remote: { activeInput: record } }));
  pilot.initialInputState = 'queued';
  pilot.inputs.set(record.requestId, { state: 'queued', reason: null, finalCursor: null });
  pilot.obeysCancel = false;
  assert.deepEqual(await resumePilotTurn({ chat }, deps), { state: 'failed', error: PILOT_MESSAGES.queueTimeout, terminalCode: 'QUEUE_TIMEOUT' });
  assert.equal(pilot.cancels, 1);
  assert.equal(chat.remote?.activeInput?.acceptedAt, record.acceptedAt);
});

test('pilot turn: a processing input may outlive the queue deadline and still complete', async () => {
  const { chat, pilot, deps, shown } = turnSetup(chatRecord({
    turnActivity: { phase: 'connecting', startedAt: 0, updatedAt: 0 },
  }));
  deps.queueDeadlineMs = 10;
  const running = runPilotTurn({ chat }, input, deps);
  await until(() => shown.some(event => event.type === 'status.update' && event.phase === 'thinking'), 'confirmed processing');
  assert.equal(pilot.cancels, 0);
  pilot.finish(sendId, 'completed');
  assert.deepEqual(await running, { state: 'idle' });
  assert.equal(chat.remote?.activeInput, undefined);
});

test('pilot turn: a known started input does not run an extra startup status request', async () => {
  const { chat, pilot, deps } = turnSetup(chatRecord({
    turnActivity: { phase: 'thinking', startedAt: 0, updatedAt: 0 },
  }));
  deps.queueDeadlineMs = 10;
  pilot.getInput = async () => { throw new Error('Unnecessary startup lookup'); };
  const running = runPilotTurn({ chat }, input, deps);
  await until(() => pilot.inputs.has(sendId), 'accepted input');
  await delay(30);
  pilot.finish(sendId, 'completed');
  assert.deepEqual(await running, { state: 'idle' });
  assert.equal(pilot.cancels, 0);
});

test('pilot turn: a terminal quota rejection at the startup check wins over the queue timeout', async () => {
  const { chat, pilot, deps } = turnSetup();
  pilot.initialInputState = 'queued';
  deps.queueDeadlineMs = 30;
  const running = runPilotTurn({ chat }, input, deps);
  await until(() => pilot.inputs.has(sendId), 'accepted input');
  // The status endpoint can see the refusal before the long poll returns it.
  pilot.inputs.set(sendId, { state: 'failed', reason: 'quota_exceeded', finalCursor: null });
  assert.deepEqual(await running, {
    state: 'failed',
    error: PILOT_MESSAGES.quotaExceeded,
    pilotFailure: { code: 'quota_exceeded', canContinue: false, guidance: 'top_up' },
  });
  assert.equal(chat.remote?.activeInput, undefined);
  assert.equal(pilot.cancels, 0);
});

test('pilot failure messages follow Pilot\'s reason', () => {
  assert.equal(pilotFailureMessage('rate_limited'), PILOT_MESSAGES.rateLimited);
  for (const reason of ['upstream_unavailable', 'timeout', 'network', 'stream_error', 'worker_retry']) {
    assert.equal(pilotFailureMessage(reason), PILOT_MESSAGES.temporarilyUnavailable, reason);
  }
  for (const reason of ['model_not_found', 'no_model']) {
    assert.equal(pilotFailureMessage(reason), PILOT_MESSAGES.modelUnavailable, reason);
  }
  // A model service authorization failure does not establish that the browser session expired.
  assert.equal(pilotFailureMessage('auth_failed', false), 'The cloud model could not be authorized. Contact support if the problem persists.');
  assert.equal(pilotFailureMessage('quota_exceeded', false), PILOT_MESSAGES.quotaExceeded);
  assert.equal(pilotFailureMessage('model_not_entitled', false), PILOT_MESSAGES.modelNotEntitled);
  assert.equal(pilotFailureMessage('turn_limit'), PILOT_MESSAGES.stepLimit);
  for (const reason of ['bad_request', 'restart_limit']) {
    assert.equal(pilotFailureMessage(reason), PILOT_MESSAGES.turnFailed, reason);
  }
  // Reasons that can succeed when sent again, including ones outside Pilot's table.
  for (const reason of ['model_error', 'interrupted', 'something_new', null]) {
    assert.equal(pilotFailureMessage(reason), PILOT_MESSAGES.turnFailedRetry, String(reason));
  }
  // For a reason outside the table, Pilot's retryable flag decides.
  assert.equal(pilotFailureMessage('something_new', false), PILOT_MESSAGES.turnFailed);
  assert.equal(pilotFailureMessage('something_new', true), PILOT_MESSAGES.turnFailedRetry);
});

test('every message a cloud turn can end with is translated in every language', async () => {
  const translations = JSON.parse(await readFile(new URL('../studio/src/i18n/cloud-agent-ui.json', import.meta.url), 'utf8')) as Record<string, Record<string, string>>;
  const shown = [
    PILOT_MESSAGES.turnFailed, PILOT_MESSAGES.turnFailedRetry, PILOT_MESSAGES.saveUnconfirmed, PILOT_MESSAGES.turnCancelled, PILOT_MESSAGES.turnLost,
    PILOT_MESSAGES.rateLimited, PILOT_MESSAGES.temporarilyUnavailable, PILOT_MESSAGES.queueTimeout, PILOT_MESSAGES.stepLimit, PILOT_MESSAGES.modelUnavailable,
    PILOT_MESSAGES.unavailable, PILOT_MESSAGES.previousTurnRunning, PILOT_MESSAGES.mediaPolicyChanged,
    PILOT_MESSAGES.quotaExceeded, PILOT_MESSAGES.authFailed, PILOT_MESSAGES.noWorkspaceAccess, PILOT_MESSAGES.modelNotEntitled,
    PILOT_MODEL_SWITCH_MESSAGES.unavailable,
    PILOT_MODEL_SWITCH_MESSAGES.switchUnavailable, PILOT_MODEL_SWITCH_MESSAGES.sessionNotFound,
    PILOT_MODEL_SWITCH_MESSAGES.switchConflict, PILOT_MODEL_SWITCH_MESSAGES.sessionRequired,
    PILOT_DELIVERY_NOTICES.presentFailed,
    'Could not reach the running conversation right now. Try again in a moment.',
    'Cloud models are temporarily unavailable. Try again in a moment.',
  ];
  for (const [locale, entries] of Object.entries(translations)) {
    for (const message of shown) assert.ok(entries[message], `${locale}: ${message}`);
  }
});

test('settling a recorded input: cancel first when stop was requested, then report Pilot\'s state', async () => {
  const pilot = new FakePilot();
  const signal = new AbortController().signal;
  const record = earlierRecord();
  assert.deepEqual(await settlePilotInput(pilot as any, record, { signal }), { kind: 'absent' });

  pilot.inputs.set(record.requestId, { state: 'processing', reason: null, finalCursor: null });
  assert.deepEqual(await settlePilotInput(pilot as any, record, { signal, waitMs: 20 }), { kind: 'running' });
  assert.equal(pilot.cancels, 0, 'an input nobody asked to stop is not cancelled');

  record.stopRequested = true;
  assert.deepEqual(await settlePilotInput(pilot as any, record, { signal, waitMs: 20 }), { kind: 'cancelled' });
  assert.equal(pilot.cancels, 1);

  pilot.inputs.set(record.requestId, { state: 'completed', reason: null, finalCursor: '7' });
  assert.deepEqual(await settlePilotInput(pilot as any, record, { signal }), { kind: 'completed', finalCursor: '7' });

  pilot.reachable = false;
  assert.deepEqual(await settlePilotInput(pilot as any, record, { signal }), { kind: 'unreachable' });
});

test('pilot turn: blocked links settle recorded inputs before showing upload guidance without a new send', async () => {
  const blocked = { ...input, mode: 'tv' as const, text: '帮我改编短剧 https://v.douyin.com/abc123/' };
  for (const requestId of [earlierRecord().requestId, sendId]) {
    const record = { ...earlierRecord(), requestId };
    const { chat, pilot, shown, deps } = turnSetup(chatRecord({ remote: { activeInput: record } }));
    pilot.inputs.set(requestId, { state: 'processing', reason: null, finalCursor: null });
    const settled: string[] = [];
    deps.onEarlierInputSettled = outcome => settled.push(outcome.state);
    assert.deepEqual(await runPilotTurn({ chat }, blocked, deps), { state: 'idle' });
    assert.equal(pilot.inputs.get(requestId)?.state, 'cancelled');
    assert.equal(chat.remote?.activeInput, undefined);
    assert.deepEqual(settled, requestId === sendId ? [] : ['cancelled']);
    assert.deepEqual(pilot.sent, []);
    assert.ok(shown.some(event => event.type === 'message.complete' && /mp4/i.test(event.text)));
  }

  const { chat, pilot, shown, deps } = turnSetup(chatRecord({ remote: { activeInput: earlierRecord() } }));
  pilot.reachable = false;
  assert.deepEqual(await runPilotTurn({ chat }, blocked, deps), { state: 'failed', error: PILOT_MESSAGES.unavailable });
  assert.equal(chat.remote?.activeInput?.stopRequested, true);
  assert.deepEqual(pilot.sent, []);
  assert.deepEqual(shown, []);
});

test('pilot turn: an earlier input still recorded is cancelled before the next one is sent', async () => {
  const { chat, pilot, deps } = turnSetup(chatRecord({ remote: { activeInput: earlierRecord() } }));
  pilot.inputs.set('og-turn:chat-1:req-1', { state: 'processing', reason: null, finalCursor: null });
  const pending = runPilotTurn({ chat }, input, deps);
  await settle();
  assert.equal(pilot.inputs.get('og-turn:chat-1:req-1')?.state, 'cancelled');
  assert.deepEqual(pilot.sent, [sendId]);
  pilot.finish(sendId, 'completed');
  assert.deepEqual(await pending, { state: 'idle' });
  assert.equal(chat.remote?.activeInput, undefined);
});

for (const ended of ['completed', 'cancelled'] as const) {
  test(`pilot turn: the events an earlier ${ended} input left unshown are not shown in the next turn (OPEND-6671)`, async () => {
    const earlier = earlierRecord();
    const { chat, pilot, deps } = turnSetup(chatRecord({ remote: { activeInput: earlier, cursor: { sessionId: 's-1', value: '1' } } }));
    deps.sessions.ensureSession = async () => ({ sessionId: 's-1', fresh: false, projects: [] });
    // The earlier turn showed event 1; Pilot went on to event 3 while nobody followed it.
    pilot.events_ = [reply('1', 'Shown earlier.'), reply('2', 'Never shown.'), reply('3', 'Also never shown.')];
    pilot.inputs.set(earlier.requestId, ended === 'completed'
      ? { state: 'completed', reason: null, finalCursor: '3' }
      : { state: 'processing', reason: null, finalCursor: null });
    const pending = runPilotTurn({ chat }, input, deps);
    await settle();
    assert.equal(pilot.inputs.get(earlier.requestId)?.state, ended);
    assert.deepEqual(pilot.streamsFrom, ['3'], 'the turn reads on after the earlier input\'s last event');
    pilot.emit(reply('4', 'Boss wave added.'));
    pilot.finish(sendId, 'completed');
    assert.deepEqual(await pending, { state: 'idle' });
    assert.deepEqual(chat.messages.map(message => message.text), ['Boss wave added.']);
    assert.deepEqual(chat.remote?.cursor, { sessionId: 's-1', value: '4' });
  });
}

function cancelledTurnWithCursor() {
  const record = { ...earlierRecord(), stopRequested: true };
  const turn = turnSetup(chatRecord({ remote: { activeInput: record, cursor: { sessionId: 's-1', value: '1' } } }));
  turn.pilot.finish(record.requestId, 'cancelled');
  return turn;
}

for (const legacy of [false, true]) {
  test(`pilot history: a cancelled turn records the last cursor on ${legacy ? 'an empty legacy page' : 'hasMore=false'}`, async t => {
    const { chat, pilot, deps } = cancelledTurnWithCursor();
    // Exercise the installed SDK's JSON handling, including fields absent from its Page type.
    const sdk = createPilotClient({ PILOT_URLS: 'https://pilot.test', PILOT_TICKET: 'test' }, { maxAttempts: 1 })!;
    t.mock.method(pilot, 'readHistory', sdk.readHistory.bind(sdk));
    const requests: URLSearchParams[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string) => {
      const { searchParams } = new URL(url);
      requests.push(searchParams);
      const after = searchParams.get('after');
      const next = after === '1' ? '2' : '3';
      const items = after === '3' ? [] : [reply(next, 'Previous turn')];
      return Response.json({ items, next, hasMore: legacy ? undefined : next === '2' });
    });
    assert.deepEqual(await resumePilotTurn({ chat }, deps), { state: 'cancelled' });
    assert.deepEqual(requests.map(query => query.get('after')), legacy ? ['1', '2', '3'] : ['1', '2']);
    assert.ok(requests.every(query => query.get('limit') === '50'));
    assert.deepEqual(chat.remote?.cursor, { sessionId: 's-1', value: '3' });
  });
}

test('pilot history: an unfinished scan stops at 100 pages without saving a partial cursor', async t => {
  const { chat, pilot, deps } = cancelledTurnWithCursor();
  const read = t.mock.method(pilot, 'readHistory', async (_id, { after }) => {
    const next = String(Number(after) + 1);
    return { items: [reply(next, 'Previous turn')], next, hasMore: true };
  });
  assert.deepEqual(await resumePilotTurn({ chat }, deps), { state: 'cancelled' });
  assert.equal(read.mock.callCount(), 100);
  assert.equal(chat.remote?.cursor?.value, '1');
});

test('pilot turn: when the history cannot be read after an earlier input was cancelled, the recorded cursor stays (OPEND-6671)', async t => {
  const earlier = earlierRecord();
  const { chat, pilot, deps } = turnSetup(chatRecord({ remote: { activeInput: earlier, cursor: { sessionId: 's-1', value: '1' } } }));
  deps.sessions.ensureSession = async () => ({ sessionId: 's-1', fresh: false, projects: [] });
  pilot.events_ = [reply('1', 'Shown earlier.')];
  pilot.inputs.set(earlier.requestId, { state: 'processing', reason: null, finalCursor: null });
  t.mock.method(pilot, 'readHistory', async () => { throw sdkError('network'); });
  const pending = runPilotTurn({ chat }, input, deps);
  await settle();
  assert.deepEqual(chat.remote?.cursor, { sessionId: 's-1', value: '1' }, 'the cursor is never dropped');
  assert.deepEqual(pilot.streamsFrom, ['1']);
  pilot.emit(reply('2', 'Boss wave added.'));
  pilot.finish(sendId, 'completed');
  assert.deepEqual(await pending, { state: 'idle' });
  assert.deepEqual(chat.messages.map(message => message.text), ['Boss wave added.']);
});

test('pilot turn: a stop requested before the send sends nothing and ends the turn as cancelled (OPEND-6671)', async () => {
  const { chat, pilot, deps } = turnSetup();
  // Stop arrives while the send record is being saved.
  deps.persist = async () => {
    if (chat.remote?.activeInput?.requestId === sendId) chat.remote.activeInput.stopRequested = true;
  };
  assert.deepEqual(await runPilotTurn({ chat }, input, deps), { state: 'cancelled' });
  assert.deepEqual(pilot.sent, []);
  assert.equal(chat.remote?.activeInput, undefined);
});

test('pilot turn: an earlier input Pilot never held does not block the next one', async () => {
  const { chat, pilot, deps } = turnSetup(chatRecord({ remote: { activeInput: earlierRecord() } }));
  const pending = runPilotTurn({ chat }, input, deps);
  await settle();
  pilot.finish(sendId, 'completed');
  assert.deepEqual(await pending, { state: 'idle' });
});

test('pilot turn: a nested Shelf failure on an earlier input keeps both its warning and attribution', async t => {
  const earlier = earlierRecord();
  const { chat, pilot, deps } = turnSetup(chatRecord({ remote: { activeInput: earlier } }));
  pilot.inputs.set(earlier.requestId, {
    state: 'failed', reason: 'mount_fenced', finalCursor: null,
    error: { code: 'shelf_commit_failed', message: 'private diagnostic', retryable: false },
  });
  const settled = t.mock.fn();
  deps.onEarlierInputSettled = settled;
  const pending = runPilotTurn({ chat }, input, deps);
  await until(() => pilot.inputs.has(sendId), 'new input accepted');
  pilot.finish(sendId, 'completed');
  assert.deepEqual(await pending, { state: 'idle' });
  assert.deepEqual(settled.mock.calls.map(call => call.arguments), [[{
    state: 'failed', error: PILOT_MESSAGES.saveUnconfirmed, terminalCode: 'SHELF_COMMIT_FAILED',
  }]]);
});

test('pilot turn: settling an earlier input still requires the session binding check before a new send', async () => {
  const earlier = earlierRecord();
  const { chat, pilot, deps } = turnSetup(chatRecord({ remote: { activeInput: earlier } }));
  pilot.inputs.set(earlier.requestId, { state: 'processing', reason: null, finalCursor: null });
  deps.sessions.ensureSession = async () => {
    assert.equal(pilot.inputs.get(earlier.requestId)?.state, 'cancelled');
    throw Object.assign(new Error('The cloud Agent could not confirm the Shelf project for this game.'), {
      code: 'project_binding_unverified',
    });
  };
  assert.deepEqual(await runPilotTurn({ chat }, input, deps), {
    state: 'failed', error: 'The cloud Agent could not confirm the Shelf project for this game.',
  });
  assert.deepEqual(pilot.sent, []);
});

test('pilot turn: nothing is sent while the earlier input cannot be settled', async () => {
  const unreachable = turnSetup(chatRecord({ remote: { activeInput: earlierRecord() } }));
  unreachable.pilot.reachable = false;
  assert.deepEqual(
    await runPilotTurn({ chat: unreachable.chat }, input, unreachable.deps),
    { state: 'failed', error: PILOT_MESSAGES.unavailable },
  );
  assert.deepEqual(unreachable.chat.remote?.activeInput, { ...earlierRecord(), stopRequested: true });

  const stillRunning = turnSetup(chatRecord({ remote: { activeInput: earlierRecord() } }));
  stillRunning.pilot.inputs.set('og-turn:chat-1:req-1', { state: 'processing', reason: null, finalCursor: null });
  stillRunning.pilot.obeysCancel = false;
  assert.deepEqual(
    await runPilotTurn({ chat: stillRunning.chat }, input, stillRunning.deps),
    { state: 'failed', error: PILOT_MESSAGES.previousTurnRunning },
  );
  assert.deepEqual(stillRunning.pilot.sent, []);
  assert.equal(stillRunning.chat.remote?.activeInput?.requestId, 'og-turn:chat-1:req-1');
});

test('pilot turn: a Stop during send acceptance wins over an unreachable follow result', async () => {
  const { chat, pilot, deps } = turnSetup();
  let mode: 'auto' | 'forbid' = 'auto';
  deps.resolveMediaPolicy = async () => ({ version: 1, mode });
  deps.persist = async () => {
    const record = chat.remote?.activeInput;
    if (record?.acceptedAt !== undefined && !record.stopRequested) {
      record.stopRequested = true;
      mode = 'forbid';
      pilot.reachable = false;
    }
  };
  assert.deepEqual(await runPilotTurn({ chat }, { ...input, mediaPolicy: { version: 1, mode: 'auto' } }, deps), { state: 'cancelled' });
  assert.equal(chat.remote?.activeInput?.requestId, sendId, 'the unreachable stopped input remains recorded');
  assert.equal(chat.remote?.activeInput?.stopRequested, true);
  assert.deepEqual(chat.remote?.activeInput?.mediaPolicy, { version: 1, mode: 'auto' });
  assert.deepEqual(pilot.sent, [sendId]);
});

test('pilot turn: after a stop request the turn ends as cancelled on Pilot\'s answer', async () => {
  const { chat, pilot, deps } = turnSetup();
  let queuedWhileResumable = false;
  deps.onCancelled = async () => { queuedWhileResumable = chat.remote?.activeInput?.requestId === sendId; };
  const pending = runPilotTurn({ chat }, input, deps);
  await settle();
  chat.remote!.activeInput!.stopRequested = true;
  await pilot.cancel('s-1').execute();
  assert.deepEqual(await pending, { state: 'cancelled' });
  assert.equal(queuedWhileResumable, true, 'handoff precedes removal of the recoverable input');
  assert.equal(chat.remote?.activeInput, undefined);
});

test('pilot turn: a stop request made before Pilot held the input is repeated once it does', async () => {
  const { chat, pilot, deps } = turnSetup();
  const send = pilot.sendInput.bind(pilot);
  pilot.sendInput = (sessionId: string, text: string, requestId?: string) => {
    const command = send(sessionId, text, requestId);
    return {
      ...command,
      execute: async () => {
        // Stop arrives while the send is in flight; its cancel reaches Pilot before the input does.
        chat.remote!.activeInput!.stopRequested = true;
        await pilot.cancel('s-1').execute();
        return command.execute();
      },
    };
  };
  assert.deepEqual(await runPilotTurn({ chat }, input, deps), { state: 'cancelled' });
  assert.equal(pilot.cancels, 2);
});

test('pilot turn: Pilot completing the input wins over a stop request', async () => {
  const { chat, pilot, deps } = turnSetup();
  const pending = runPilotTurn({ chat }, input, deps);
  await settle();
  chat.remote!.activeInput!.stopRequested = true;
  pilot.emit(reply('1', 'Done.'));
  pilot.finish(sendId, 'completed');
  assert.deepEqual(await pending, { state: 'idle' });
});

test('pilot turn: each shown event moves the recorded cursor and reply count', async () => {
  const { chat, pilot, deps } = turnSetup();
  const pending = runPilotTurn({ chat }, input, deps);
  await settle();
  pilot.emit(reply('1', 'Building.'));
  await settle();
  assert.deepEqual(chat.remote?.cursor, { sessionId: 's-1', value: '1' });
  assert.equal(chat.remote?.activeInput?.settledReplies, 1);
  pilot.emit(reply('2', 'Done.'));
  pilot.finish(sendId, 'completed');
  await pending;
  assert.deepEqual(chat.remote?.cursor, { sessionId: 's-1', value: '2' });
});

test('picking a turn up: it continues after the recorded cursor without repeating or renumbering replies', async () => {
  const record: SuperAgentPilotInput = { requestId: sendId, sessionId: 's-1', startedAt: 1, settledReplies: 1 };
  const { chat, pilot, shown, deps } = turnSetup(chatRecord({
    remote: { activeInput: record, cursor: { sessionId: 's-1', value: '1' } },
    messages: [
      { id: `pilot:${sendId}:0`, role: 'assistant', text: 'Building.', createdAt: 0 },
      { id: `pilot:${sendId}:1`, role: 'assistant', text: 'Almost', createdAt: 0, status: 'streaming' },
    ],
  }));
  pilot.inputs.set(sendId, { state: 'processing', reason: null, finalCursor: null });
  pilot.events_ = [reply('1', 'Building.')];
  pilot.drafts = [{ kind: 'draft', text: 'Almost done', tools: [], reset: false }];
  const pending = resumePilotTurn({ chat }, deps);
  await settle();
  pilot.emit(reply('2', 'Almost done.'));
  pilot.finish(sendId, 'completed');
  assert.deepEqual(await pending, { state: 'idle' });
  assert.deepEqual(pilot.streamsFrom, ['1']);
  assert.deepEqual(chat.messages.map(message => [message.id, message.text]), [
    [`pilot:${sendId}:0`, 'Building.'],
    [`pilot:${sendId}:1`, 'Almost done.'],
  ]);
  assert.deepEqual(shown.find(event => event.type === 'message.delta'), { type: 'message.delta', messageId: `pilot:${sendId}:1`, delta: ' done' });
  assert.equal(chat.remote?.activeInput, undefined);
  assert.deepEqual(chat.remote?.cursor, { sessionId: 's-1', value: '2' });
});

test('picking a turn up: no answer from Pilot concludes nothing; an input Pilot lost fails the turn', async () => {
  const record: SuperAgentPilotInput = { requestId: sendId, sessionId: 's-1', startedAt: 1 };
  const unreachable = turnSetup(chatRecord({ remote: { activeInput: { ...record } } }));
  unreachable.pilot.reachable = false;
  assert.deepEqual(await resumePilotTurn({ chat: unreachable.chat }, unreachable.deps), { state: 'unreachable' });
  assert.equal(unreachable.chat.remote?.activeInput?.requestId, sendId);

  const lost = turnSetup(chatRecord({ remote: { activeInput: { ...record } } }));
  assert.deepEqual(await resumePilotTurn({ chat: lost.chat }, lost.deps), { state: 'failed', error: PILOT_MESSAGES.turnLost, terminalCode: 'TURN_LOST' });
  assert.equal(lost.chat.remote?.activeInput, undefined);

  const stopped = turnSetup(chatRecord({ remote: { activeInput: { ...record, stopRequested: true } } }));
  stopped.pilot.inputs.set(sendId, { state: 'processing', reason: null, finalCursor: null });
  assert.deepEqual(await resumePilotTurn({ chat: stopped.chat }, stopped.deps), { state: 'cancelled' });
});

/** What the fake Pilot authorization was asked to do. */
type PilotGrants = { opened: number; revoked: number; released: number; adopted: string[]; discarded: string[]; signedOut: boolean };

const testGrant = (id: string): AmrPilotGrant => ({
  id,
  token: `amr-grant-${id.padEnd(43, 'x')}`,
  actor: 'actor-1',
  workspace: 'workspace-1',
  expires: '9999-01-01T00:00:00Z',
});

/** The conversation's Pilot grant file (OPEND-6259). */
const grantFile = (store: any, chatId: string) => path.join(store.directory, 'super-agent', 'pilot-grants', `${chatId}.json`);
const readGrantFile = async (store: any, chatId: string) => {
  try {
    return JSON.parse(await readFile(grantFile(store, chatId), 'utf8'));
  } catch {
    return null;
  }
};

/** The conversation service in cloud mode, with every request carrying a credential for the fake Pilot. */
async function cloudService(store: any, pilot: FakePilot, run: (ctx: {
  service: () => SuperAgentConversations;
  restart: () => Promise<void>;
  runtime: any;
  grants: PilotGrants;
}) => Promise<void>, options: SuperAgentConversations['options'] = {}) {
  const saved = { ...process.env };
  process.env.APP_DEPLOYMENT_MODE = 'cloud';
  const grants: PilotGrants = { opened: 0, revoked: 0, released: 0, adopted: [], discarded: [], signedOut: false };
  const lease = (grant: AmrPilotGrant) => ({
    client: pilot as any,
    grant,
    revoke: async () => { grants.revoked += 1; },
    release: () => { grants.released += 1; },
  });
  const pilotAccess: PilotAccess = {
    sessionKey: 'session-1',
    open: async () => {
      grants.opened += 1;
      return lease(testGrant(`grant-${grants.opened}`));
    },
    adopt: async grant => {
      if (grants.signedOut) throw new CloudTurnError(401, 'AMR_SESSION_REQUIRED', 'Sign in again to use cloud models.');
      grants.adopted.push(grant.id);
      return lease(grant);
    },
    discard: async grant => { grants.discarded.push(grant.id); },
  };
  const runtime = { origin: 'http://127.0.0.1:4173', phase1: () => { throw new Error('not used'); }, pilotAccess };
  let current = new SuperAgentConversations(store, { pilotStopConfirmMs: 60, ...options });
  try {
    await run({
      service: () => current,
      restart: async () => {
        await current.close();
        current = new SuperAgentConversations(store, { pilotStopConfirmMs: 60, ...options });
      },
      runtime,
      grants,
    });
  } finally {
    await current.close();
    process.env = saved;
  }
}

const onDisk = async (service: SuperAgentConversations, id: string) => JSON.parse(await readFile(await service.file(id), 'utf8')) as SuperAgentChat;

for (const flag of [undefined, '0', '1'] as const) {
  test(`cloud media approvals: flag ${flag ?? 'unset'} enables approvals by default and respects kill switch 0`, () => fixture(async store => {
    const pilot = new FakePilot();
    const sdk = new MockPilotApprovalSdk();
    let reads = 0;
    const getApprovals = sdk.getTurnApprovals.bind(sdk);
    sdk.getTurnApprovals = (...args) => { reads++; return getApprovals(...args); };
    await cloudService(store, pilot, async ({ service, runtime }) => {
      if (flag === undefined) delete process.env.OPENGAME_PILOT_MEDIA_APPROVALS;
      else process.env.OPENGAME_PILOT_MEDIA_APPROVALS = flag;
      await service().updatePreferences({ paidGenerationPolicy: 'ask' });
      const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
      const text = 'Create one image.\nAsk before spending.';
      const requestId = pilotInputRequestId(chat.id, 'req-1');
      const scope = { sessionId: 's-1', requestId };
      sdk.seed(scope, { approvalsRevision: 1, approvals: [{
        approvalId: 'image-1', status: 'pending', model: 'test-model', quote: { credits: 91 }, expiresAt: Date.now() + 60_000,
      }] });
      await service().start(chat.id, { requestId: 'req-1', text }, runtime);
      await until(() => pilot.inputs.has(requestId), 'input accepted');
      if (flag !== '0') {
        await until(async () => (await service().get(chat.id)).approvals.length === 1, 'approval card');
        const waiting = await service().get(chat.id);
        assert.equal(waiting.state, 'waiting');
        assert.equal(waiting.turnActivity?.phase, 'waiting_approval');
        assert.equal(waiting.approvals[0].estimatedCredits, 91);
        assert.equal(waiting.approvals[0].singleUse, true);
        assert.equal(waiting.remote?.activeInput?.approvalUiEnabled, true);
        assert.equal(waiting.messages.find(msg => msg.role === 'user')?.text, text);
        assert.equal(sdk.decisions.length, 0);
      } else {
        await settle();
        assert.equal(reads, 0);
        assert.equal((await service().get(chat.id)).approvals.length, 0);
        assert.equal((await service().get(chat.id)).state, 'running');
        assert.equal((await service().get(chat.id)).remote?.activeInput?.approvalUiEnabled, undefined);
      }
      assert.deepEqual(pilot.mediaPolicies, [{ version: 1, mode: 'ask' }]);
      assert.equal(sdk.decisions.length, 0);
      pilot.emit(reply('1', 'Done.'));
      pilot.finish(requestId, 'completed');
      assert.equal((await service().waitForChat(chat.id)).state, 'idle');
    }, { pilotApprovals: client => { assert.equal(client, pilot); return sdk; }, pilotApprovalPollMs: 10 });
  }));
}

for (const failure of ['error', 'timeout'] as const) {
  test(`cloud media approvals: transient ${failure} degrades without cancelling and recovers`, () => fixture(async store => {
    const pilot = new FakePilot();
    const sdk = new MockPilotApprovalSdk();
    let failList = false;
    let failDecision = true;
    const getApprovals = sdk.getTurnApprovals.bind(sdk);
    const decide = sdk.decideApproval.bind(sdk);
    const fail = async (): Promise<never> => {
      if (failure === 'timeout') return new Promise(() => {});
      throw new Error('Private upstream details');
    };
    sdk.getTurnApprovals = (...args) => (failList ? fail() : getApprovals(...args));
    sdk.decideApproval = (...args) => {
      if (!failDecision) return decide(...args);
      failList = true;
      return fail();
    };
    await cloudService(store, pilot, async ({ service, runtime }) => {
      await service().updatePreferences({ paidGenerationPolicy: 'ask' });
      const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
      const requestId = pilotInputRequestId(chat.id, 'req-1');
      sdk.seed({ sessionId: 's-1', requestId }, { approvalsRevision: 1, approvals: [{
        approvalId: 'image-1', status: 'pending', model: 'test-model', quote: { credits: 91 }, expiresAt: Date.now() + 60_000,
      }] });
      await service().start(chat.id, { requestId: 'req-1', text: 'Make an image' }, runtime);
      await until(async () => (await service().get(chat.id)).approvals.length === 1, 'first card');
      const card = (await service().get(chat.id)).approvals[0];
      await assert.rejects(service().answer(chat.id, card.id, true), new RegExp('Could not check paid media approvals'));
      assert.equal(sdk.decisions.length, 0);
      await until(async () => (await service().get(chat.id)).turnActivity?.label === APPROVAL_CONNECTION_MESSAGE, 'degraded hint');
      assert.equal((await service().get(chat.id)).approvals.length, 0);
      assert.equal(pilot.inputs.get(requestId)?.state, 'processing');
      failList = false;
      failDecision = false;
      await until(async () => (await service().get(chat.id)).approvals.length === 1, 'recovered card');
      assert.deepEqual((await service().get(chat.id)).approvals, [card]);
      await service().answer(chat.id, card.id, false);
      assert.equal(sdk.decisions.length, 1);
      pilot.emit(reply('1', 'Done.'));
      pilot.finish(requestId, 'completed');
      assert.equal((await service().waitForChat(chat.id)).state, 'idle');
    }, { pilotApprovals: client => { assert.equal(client, pilot); return sdk; }, pilotApprovalPollMs: 10, pilotApprovalTimeoutMs: 50 });
  }));
}

test('cloud media approvals: stale quotes, forbid tightening, lost receipts, and restart while waiting', () => fixture(async store => {
  const pilot = new FakePilot();
  const sdk = new MockPilotApprovalSdk();
  let loseReceipt = true;
  const decide = sdk.decideApproval.bind(sdk);
  sdk.decideApproval = async (...args) => {
    const receipt = await decide(...args);
    if (loseReceipt) {
      loseReceipt = false;
      throw new Error('Response lost after commit');
    }
    return receipt;
  };
  await cloudService(store, pilot, async ({ service, restart, runtime }) => {
    await service().updatePreferences({ paidGenerationPolicy: 'ask' });
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    const requestId = pilotInputRequestId(chat.id, 'req-1');
    const scope = { sessionId: 's-1', requestId };
    const item = { approvalId: 'image-1', revision: 1, status: 'pending' as const, model: 'test-model', quote: { credits: 91 }, expiresAt: Date.now() + 60_000 };
    sdk.seed(scope, { approvalsRevision: 1, approvals: [item] });
    sdk.seed({ sessionId: 'foreign', requestId }, { approvalsRevision: 1, approvals: [item] });
    await service().start(chat.id, { requestId: 'req-1', text: 'Make an image' }, runtime);
    await until(async () => (await service().get(chat.id)).approvals.length === 1, 'initial card');
    const original = (await service().get(chat.id)).approvals[0];
    sdk.seed(scope, { approvalsRevision: 2, approvals: [{ ...item, revision: 2, quote: { credits: 120 } }] });
    await assert.rejects(service().answer(chat.id, original.id, true), /no longer pending/);
    assert.equal(sdk.decisions.length, 0);
    const requoted = (await service().get(chat.id)).approvals[0];
    assert.equal(requoted.estimatedCredits, 120);
    assert.notEqual(requoted.id, original.id);
    await assert.rejects(service().answer(chat.id, 'pilot-approval:foreign', true), /no longer pending/);
    await service().updatePreferences({ paidGenerationPolicy: 'forbid' });
    await assert.rejects(service().answer(chat.id, requoted.id, true), /no longer pending/);
    assert.equal(sdk.decisions.length, 0);
    await until(async () => (await service().get(chat.id)).approvals.length === 0, 'forbidden preference hides the card');
    await service().updatePreferences({ paidGenerationPolicy: 'ask' });
    await until(async () => (await service().get(chat.id)).approvals.length === 1, 'card restored');
    // Restart while waiting: stored waiting state must be resumable, not INTERRUPTED.
    await restart();
    const afterRestart = await service().get(chat.id);
    assert.equal(afterRestart.state, 'waiting');
    await service().resumePilot(chat.id, runtime);
    await until(async () => (await service().get(chat.id)).approvals.length === 1, 'card after resume');
    // First click commits on Pilot but loses the response; second click reconciles idempotently without a duplicate decision.
    await assert.rejects(service().answer(chat.id, requoted.id, true), /Could not check paid media approvals/);
    assert.equal(sdk.decisions.length, 1);
    assert.equal(sdk.decisions[0].body.expectedRevision, 2);
    const settled = await service().answer(chat.id, requoted.id, true);
    assert.equal(settled.approvals.length, 0);
    assert.equal(sdk.decisions.length, 1);
    pilot.emit(reply('1', 'Done.'));
    pilot.finish(requestId, 'completed');
    assert.equal((await service().waitForChat(chat.id)).state, 'idle');
  }, { pilotApprovals: () => sdk, pilotApprovalPollMs: 10 });
}));

test('cloud media approvals: a known decision conflict reconciles other pending operations', () => fixture(async store => {
  const pilot = new FakePilot();
  const sdk = new MockPilotApprovalSdk();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    await service().updatePreferences({ paidGenerationPolicy: 'ask' });
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    const requestId = pilotInputRequestId(chat.id, 'req-1');
    const scope = { sessionId: 's-1', requestId };
    const item = { approvalId: 'image-1', revision: 1, status: 'pending' as const, mediaKind: 'image', model: 'test-model', quote: { credits: 91 }, expiresAt: Date.now() + 60_000 };
    const second = { ...item, approvalId: 'video-1', mediaKind: 'video' };
    sdk.seed(scope, { approvalsRevision: 1, approvals: [item, second] });
    const decide = sdk.decideApproval.bind(sdk);
    sdk.decideApproval = (...args) => {
      sdk.seed(scope, { approvalsRevision: 2, approvals: [{ ...item, revision: 2, status: 'expired' }, second] });
      return decide(...args);
    };
    await service().start(chat.id, { requestId: 'req-1', text: 'Make two images' }, runtime);
    await until(async () => (await service().get(chat.id)).approvals.length === 2, 'two cards');
    const [firstCard, secondCard] = (await service().get(chat.id)).approvals;
    await assert.rejects(service().answer(chat.id, firstCard.id, true), (error: unknown) =>
      error instanceof CloudTurnError && error.status === 409);
    assert.deepEqual((await service().get(chat.id)).approvals, [secondCard]);
    assert.equal(sdk.decisions.length, 0);
    sdk.decideApproval = decide;
    await service().answer(chat.id, secondCard.id, false);
    assert.equal(sdk.decisions.length, 1);
    pilot.emit(reply('1', 'Done.'));
    pilot.finish(requestId, 'completed');
    assert.equal((await service().waitForChat(chat.id)).state, 'idle');
  }, { pilotApprovals: () => sdk, pilotApprovalPollMs: 10 });
}));

test('cloud media approvals: aborting conflict reconciliation never publishes a degraded post-stop view', async () => {
  const sdk = new MockPilotApprovalSdk();
  const scope = { sessionId: 's-1', requestId: 'req-1' };
  const controller = new AbortController();
  sdk.seed(scope, { approvalsRevision: 1, approvals: [{
    approvalId: 'image-1', status: 'pending', model: 'test-model', quote: { credits: 91 }, expiresAt: Date.now() + 60_000,
  }] });
  const getApprovals = sdk.getTurnApprovals.bind(sdk);
  let conflict = false;
  let readingConflict = false;
  sdk.decideApproval = async () => {
    conflict = true;
    throw Object.assign(new Error('approval_conflict'), { code: 'approval_conflict' });
  };
  sdk.getTurnApprovals = (...args) => {
    if (!conflict) return getApprovals(...args);
    readingConflict = true;
    return new Promise(() => {});
  };
  let approvalId: string | undefined;
  const degraded: boolean[] = [];
  const loop = new PilotApprovalLoop({
    sdk, scope, parent: controller.signal, intervalMs: 100,
    mayDecide: async () => true,
    publish: async view => {
      degraded.push(view.unavailable);
      approvalId = view.pending[0]?.id;
    },
  });
  try {
    await until(() => !!approvalId, 'card');
    const answer = assert.rejects(loop.answer(approvalId!, true), /Could not check paid media approvals/);
    await until(() => readingConflict, 'conflict reconciliation');
    controller.abort();
    await answer;
    assert.ok(degraded.length > 0 && degraded.every(value => !value));
    assert.equal(sdk.decisions.length, 0);
  } finally {
    controller.abort();
    await loop.close();
  }
});

test('cloud media approvals: close() lets an in-flight decision complete without aborting it', async () => {
  const sdk = new MockPilotApprovalSdk();
  const scope = { sessionId: 's-1', requestId: 'req-1' };
  const controller = new AbortController();
  sdk.seed(scope, { approvalsRevision: 1, approvals: [{
    approvalId: 'image-1', status: 'pending', model: 'test-model', quote: { credits: 91 }, expiresAt: Date.now() + 60_000,
  }] });
  const decide = sdk.decideApproval.bind(sdk);
  let releaseDecision!: () => void;
  let deciding = false;
  sdk.decideApproval = async (...args) => {
    deciding = true;
    await new Promise<void>(resolve => { releaseDecision = resolve; });
    return decide(...args);
  };
  let approvalId: string | undefined;
  const receipts: string[] = [];
  const loop = new PilotApprovalLoop({
    sdk, scope, parent: controller.signal, intervalMs: 100,
    mayDecide: async () => true,
    publish: async view => {
      approvalId ??= view.pending[0]?.id;
      for (const r of view.receipts) receipts.push(r.id);
    },
  });
  try {
    await until(() => !!approvalId, 'card');
    const answerPromise = loop.answer(approvalId!, true);
    await until(() => deciding, 'decision in flight');
    const closePromise = loop.close(true);
    await delay(10);
    releaseDecision();
    await answerPromise;
    await closePromise;
    assert.equal(sdk.decisions.length, 1);
    assert.ok(receipts.includes(approvalId!));
  } finally {
    controller.abort();
    await loop.close();
  }
});

test('cloud media approvals: answering an approval still reconciles a concurrent second approval on the next poll', async () => {
  const sdk = new MockPilotApprovalSdk();
  const scope = { sessionId: 's-1', requestId: 'req-1' };
  const controller = new AbortController();
  const first = {
    approvalId: 'image-1', revision: 1, status: 'pending' as const, model: 'test-model', quote: { credits: 91 }, expiresAt: Date.now() + 60_000,
  };
  const second = { ...first, approvalId: 'image-2', revision: 1 };
  sdk.seed(scope, { approvalsRevision: 1, approvals: [first] });
  const decide = sdk.decideApproval.bind(sdk);
  sdk.decideApproval = async (...args) => {
    // A concurrent approval arrives on Pilot between the pre-decision read (rev 1) and the decision (rev 3).
    sdk.seed(scope, { approvalsRevision: 2, approvals: [first, second] });
    return decide(...args);
  };
  let latestPending: string[] = [];
  const receipts = new Set<string>();
  const loop = new PilotApprovalLoop({
    sdk, scope, parent: controller.signal, intervalMs: 10,
    mayDecide: async () => true,
    publish: async view => {
      latestPending = view.pending.map(item => item.id);
      for (const r of view.receipts) receipts.add(r.id);
    },
  });
  try {
    await until(() => latestPending.length === 1, 'initial approval card');
    const firstCardId = latestPending[0]!;
    await loop.answer(firstCardId, true);
    assert.ok(receipts.has(firstCardId), 'decided receipt published immediately');
    await until(() => latestPending.length === 1 && latestPending[0] !== firstCardId, 'concurrent second approval card reconciled');
    assert.equal(latestPending.length, 1);
    assert.notEqual(latestPending[0], firstCardId);
  } finally {
    controller.abort();
    await loop.close();
  }
});

test('OPEND-8434: same-turn same-modality approvals merge into one quote-bound batch card and approve in one click', () => fixture(async store => {
  const pilot = new FakePilot();
  const sdk = new MockPilotApprovalSdk();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    await service().updatePreferences({ paidGenerationPolicy: 'ask' });
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    const requestId = pilotInputRequestId(chat.id, 'req-batch');
    const scope = { sessionId: 's-1', requestId };
    const exp = Date.now() + 180_000;
    const sixImages = Array.from({ length: 6 }, (_, i) => ({
      approvalId: `img-${i + 1}`,
      revision: 1,
      status: 'pending' as const,
      mediaKind: 'image',
      model: 'seedream-5.0',
      summary: { title: `Character turnaround #${i + 1}` },
      quote: { credits: 91 },
      expiresAt: exp + i * 1_000,
    }));
    const oneVideo = {
      approvalId: 'vid-1',
      revision: 1,
      status: 'pending' as const,
      mediaKind: 'video',
      model: 'seedance-2.0',
      summary: { prompt: 'Opening pan shot' },
      quote: { credits: 200 },
      expiresAt: exp,
    };
    sdk.seed(scope, { approvalsRevision: 1, approvals: [...sixImages, oneVideo] });

    await service().start(chat.id, { requestId: 'req-batch', text: 'Generate 6 character images and 1 video' }, runtime);
    await until(async () => (await service().get(chat.id)).approvals.length === 2, 'merged image batch + video card');

    const waiting = await service().get(chat.id);
    const batchCard = waiting.approvals.find(a => a.batchCount === 6);
    const videoCard = waiting.approvals.find(a => !a.batchCount);
    assert.ok(batchCard, 'expected 6 image approvals merged into 1 batch card');
    assert.ok(videoCard, 'expected distinct modality video card kept separate');
    assert.equal(batchCard.estimatedCredits, 6 * 91);
    assert.equal(batchCard.estimatedUsd, (6 * 91) / 10_000);
    assert.equal(videoCard.estimatedUsd, 200 / 10_000);
    assert.equal(batchCard.target, '6 × seedream-5.0');
    assert.equal(batchCard.singleUse, true);
    assert.equal(batchCard.batchItems?.length, 6);
    assert.equal(batchCard.batchItems?.[0]?.usd, 91 / 10_000);
    assert.ok(batchCard.expiresAt);
    assert.match(batchCard.detail, /Batch approval \(6 image requests · Total: \$0\.05\)/);
    assert.match(batchCard.detail, /1\. seedream-5\.0 — \$0\.01 — Character turnaround #1/);
    assert.doesNotMatch(batchCard.detail, /\bcredits\b/i);

    // Re-quoting one item invalidates the stale batch card hash (409) and refreshes the live batch card.
    const requoted = sixImages.map((item, i) => (i === 0 ? { ...item, revision: 2, quote: { credits: 100 } } : item));
    sdk.seed(scope, { approvalsRevision: 2, approvals: [...requoted, oneVideo] });
    await assert.rejects(service().answer(chat.id, batchCard.id, true), (err: unknown) =>
      err instanceof CloudTurnError && err.status === 409);
    assert.equal(sdk.decisions.length, 0);

    const refreshed = (await service().get(chat.id)).approvals.find(a => a.batchCount === 6);
    assert.ok(refreshed);
    assert.notEqual(refreshed.id, batchCard.id);
    assert.equal(refreshed.estimatedCredits, 100 + 5 * 91);

    // One single Approve click approves all 6 items, publishes one batch receipt, and leaves only the video card.
    const afterBatch = await service().answer(chat.id, refreshed.id, true);
    assert.equal(sdk.decisions.length, 6);
    assert.equal(afterBatch.approvals.length, 1);
    assert.equal(afterBatch.approvals[0].id, videoCard.id);
    assert.equal(
      afterBatch.messages.filter(m => m.id === refreshed.id && m.toolEvent?.tool === 'paid_media_approval').length,
      1,
    );

    // Idempotent replay of the already-approved batch card succeeds with zero extra SDK calls.
    await service().answer(chat.id, refreshed.id, true);
    assert.equal(sdk.decisions.length, 6);

    // Decline the remaining video card cleanly and finish turn.
    await service().answer(chat.id, videoCard.id, false);
    assert.equal(sdk.decisions.length, 7);
    pilot.emit(reply('1', 'All done.'));
    pilot.finish(requestId, 'completed');
    assert.equal((await service().waitForChat(chat.id)).state, 'idle');
  }, { pilotApprovals: () => sdk, pilotApprovalPollMs: 10 });
}));

test('OPEND-8434: batch approval skips redundant RPCs when Pilot returns batchApprovedIds and never emits upgrade cards on approval expiry', async () => {
  const sdk = new MockPilotApprovalSdk();
  const scope = { sessionId: 's-1', requestId: 'req-server-batch' };
  const controller = new AbortController();
  const exp = Date.now() + 60_000;
  const items = [
    { approvalId: 'a-1', revision: 1, status: 'pending' as const, mediaKind: 'image', model: 'm1', quote: { credits: 50 }, expiresAt: exp },
    { approvalId: 'a-2', revision: 1, status: 'pending' as const, mediaKind: 'image', model: 'm1', quote: { credits: 50 }, expiresAt: exp },
    { approvalId: 'a-3', revision: 1, status: 'pending' as const, mediaKind: 'image', model: 'm1', quote: { credits: 50 }, expiresAt: exp },
  ];
  sdk.seed(scope, { approvalsRevision: 1, approvals: items });
  const baseDecide = sdk.decideApproval.bind(sdk);
  sdk.decideApproval = async (sc, aid, body, signal) => {
    const receipt = await baseDecide(sc, aid, body, signal);
    if (aid === 'a-1' && body.decision === 'approve') {
      const snap = sdk.inputs.get(JSON.stringify([sc.sessionId, sc.requestId]))!;
      sdk.inputs.set(JSON.stringify([sc.sessionId, sc.requestId]), {
        ...snap,
        approvalsRevision: snap.approvalsRevision + 1,
        approvals: snap.approvals.map(r => (r.approvalId === 'a-2' ? { ...r, status: 'approved', revision: r.revision + 1 } : r)),
      });
      return { ...receipt, batchApprovedIds: ['a-2'] };
    }
    return receipt;
  };
  let latestPending: Array<{ id: string; batchCount?: number }> = [];
  const loop = new PilotApprovalLoop({
    sdk, scope, parent: controller.signal, intervalMs: 10,
    mayDecide: async () => true,
    publish: async view => {
      latestPending = view.pending.map(p => ({ id: p.id, batchCount: p.batchCount }));
    },
  });
  try {
    await until(() => latestPending.length === 1 && latestPending[0].batchCount === 3, '3-item batch');
    await loop.answer(latestPending[0].id, true);
    assert.deepEqual(sdk.decisions.map(d => d.approvalId), ['a-1', 'a-3']);
    assert.equal(latestPending.length, 0);
  } finally {
    controller.abort();
    await loop.close();
  }

  // Action card hard-isolation: expired/declined approval must NEVER produce upgrade/sign-in cards.
  assert.equal(
    extractActionCardFromTool(
      'opendesign_capability_run',
      { capabilityId: 'text-to-image' },
      '[media_error:permission_denied] paid_media_approval_expired: The approval expired (requires OpenDesign Plus?)',
      false,
      { isCloudPilot: true, accountPlan: 'free', accountMediaEntitlement: 'not-included' },
    ),
    undefined,
  );
  assert.equal(
    extractActionCardFromTool(
      'opendesign_capability_run',
      { capabilityId: 'text-to-image' },
      { ok: false, code: 'paid_media_approval_declined', error: 'User declined approval' },
      false,
      { isCloudPilot: true, accountPlan: 'go', accountMediaEntitlement: 'not-included' },
    ),
    undefined,
  );
});

test('cloud media approvals: tightening auto -> ask during send retry preserves approvalUiEnabled and uses sendControlledInput', () => fixture(async store => {
  const pilot = new FakePilot();
  const controlledSends: Array<{ requestId: string; mode: string; failFast: boolean }> = [];
  const baseSend = pilot.sendInput.bind(pilot);
  let firstAttempt = true;
  let tightened = false;
  let currentService: SuperAgentConversations | undefined;
  (pilot as any).sendControlledInput = (sessionId: string, text: string, requestId: string, options: any) => {
    controlledSends.push({
      requestId,
      mode: options?.mediaPolicy?.mode,
      failFast: Boolean(options?.mediaPolicy?.failFastOnApproval),
    });
    return {
      requestId,
      execute: async () => {
        const res = await baseSend(sessionId, text, requestId, options).execute();
        return {
          ...res,
          requestId,
          runId: `run-${requestId}`,
          effectiveMediaPolicy: options.mediaPolicy,
          scopeRevisions: { workspace: 0, actor: 0, session: 0 },
          approvalsRevision: 0,
          consentRevision: 0,
        };
      },
    };
  };
  pilot.sendInput = (sessionId, text, requestId = 'input', options) => ({
    requestId,
    execute: async () => {
      if (firstAttempt) {
        firstAttempt = false;
        if (!tightened && currentService) {
          tightened = true;
          await currentService.updatePreferences({ paidGenerationPolicy: 'ask' });
        }
        throw Object.assign(new Error('result_uncertain'), { code: 'result_uncertain', uncertain: true });
      }
      return baseSend(sessionId, text, requestId, options).execute();
    },
  });
  await cloudService(store, pilot, async ({ service, runtime }) => {
    currentService = service();
    await service().updatePreferences({ paidGenerationPolicy: 'auto' });
    const chat = await service().create({ engine: 'codex', permissionMode: 'auto' });
    await service().start(chat.id, { requestId: 'req-tighten', text: 'Create a sprite' }, runtime);
    await until(() => controlledSends.length === 1, 'controlled input sent after auto->ask tighten');
    assert.equal(controlledSends[0].mode, 'ask');
    assert.equal(controlledSends[0].failFast, false);
    const activeReq = controlledSends[0].requestId;
    pilot.emit(reply('1', 'Done.'));
    pilot.finish(activeReq, 'completed');
    assert.equal((await service().waitForChat(chat.id)).state, 'idle');
  });
}));

test('cloud media approvals: cross-replica decisions outlive the ordinary control deadline', () =>
  fixture(async storeA => fixture(async storeB => {
    const pilot = new FakePilot();
    const sdk = new MockPilotApprovalSdk();
    const decide = sdk.decideApproval.bind(sdk);
    sdk.decideApproval = async (...args) => {
      await delay(DEFAULT_CLUSTER_CONTROL_TIMEOUT_MS + 150, undefined, { signal: args[3] });
      return decide(...args);
    };
    await withTwoCloudPods(storeA, storeB, pilot, async ({ replicaA, replicaB, runtimeFor }) => {
      await replicaA.updatePreferences({ paidGenerationPolicy: 'ask' });
      const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
      const requestId = pilotInputRequestId(chat.id, 'req-1');
      sdk.seed({ sessionId: 's-1', requestId }, { approvalsRevision: 1, approvals: [{
        approvalId: 'image-1', status: 'pending', model: 'test-model', quote: { credits: 91 }, expiresAt: Date.now() + 60_000,
      }] });
      await replicaA.start(chat.id, { requestId: 'req-1', text: 'Make an image' }, runtimeFor('sess-a'));
      await until(async () => (await replicaB.get(chat.id)).approvals.length === 1, 'card visible on another replica');
      const card = (await replicaB.get(chat.id)).approvals[0];
      const answered = await replicaB.answer(chat.id, card.id, true);
      assert.equal(answered.approvals.length, 0);
      assert.equal(sdk.decisions.length, 1);
      assert.equal((await replicaB.answer(chat.id, card.id, true)).approvals.length, 0);
      assert.equal(sdk.decisions.length, 1);
      pilot.emit(reply('1', 'Done.'));
      pilot.finish(requestId, 'completed');
      assert.equal((await replicaA.waitForChat(chat.id)).state, 'idle');
    }, { pilotApprovals: () => sdk, pilotApprovalPollMs: 10 });
  })),
);

async function turnSamples(readMetrics = renderPrometheusMetrics) {
  const body = await readMetrics();
  return [...body.matchAll(/^opengame_super_agent_turns_total\{studio="\w+",outcome="(\w+)",reason="(\w+)"\} ([1-9]\d*)$/gm)]
    .map(([, outcome, reason, count]) => [outcome, reason, Number(count)]).sort();
}

test('a resumed Pilot turn counts one lost input or expired queue entry, even after repeated stops', () => fixture(async store => {
  resetMetricsForTests();
  const pilot = new FakePilot();
  pilot.initialInputState = 'queued';
  await cloudService(store, pilot, async ({ service, restart, runtime }) => {
    for (const requestId of ['lost', 'expired']) {
      const { id } = await service().create({ intent: 'game' });
      await service().start(id, { requestId, text: 'Make a game' }, runtime);
      const inputId = pilotInputRequestId(id, requestId);
      await until(() => pilot.inputs.has(inputId), 'Pilot holds the queued input');
      await restart();
      if (requestId === 'lost') {
        pilot.inputs.delete(inputId);
      } else {
        const stored = await onDisk(service(), id);
        stored.remote!.activeInput!.acceptedAt = Date.now() - 90_000;
        await writeFile(await service().file(id), JSON.stringify(stored));
      }
      await Promise.all([service().resumePilot(id, runtime), service().resumePilot(id, runtime)]);
      const done = await service().waitForChat(id);
      assert.equal(done.error, requestId === 'lost' ? PILOT_MESSAGES.turnLost : PILOT_MESSAGES.queueTimeout);
      await service().stop(id);
      await service().resumePilot(id, runtime);
    }
    assert.deepEqual(await turnSamples(), [['lost', 'turn_lost', 1], ['timeout', 'queue_timeout', 1]]);
  });
}));

test('automatic dequeue retries leave the same queued message out of the alert denominator until it ends', t => fixture(async store => {
  resetMetricsForTests();
  const { readMetrics } = await serveTurnMetrics(t, store.directory);
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const { id } = await service().create({ intent: 'game' });
    const error = 'Unable to authorize the cloud Agent.';
    let attempts = 0;
    await service().start(id, { requestId: 'A', text: 'Make a game' }, runtime);
    await until(() => pilot.sent.length === 1, 'Pilot holds A');
    const queued = await service().enqueueMessage(id, { requestId: 'B', text: 'Add a stage' }, {
      ...runtime.pilotAccess, open: async () => { attempts++; throw new Error(error); },
    });
    const queueId = queued.queuedMessages![0].id;
    assert.deepEqual(await turnSamples(readMetrics), []);
    for (const [i, requestId] of ['A', 'C', 'D'].entries()) {
      if (i) await service().start(id, { requestId, text: 'Change the background' }, runtime);
      await until(() => pilot.sent.length === i + 1, 'Pilot holds the new input');
      assert.equal(pilot.sent[i], pilotInputRequestId(id, requestId));
      pilot.emit(reply(String(i + 1), 'Done.'));
      pilot.finish(pilot.sent[i], 'completed');
      await until(async () => (await service().get(id)).state === 'failed', 'the queued message fails to start');
      const chat = await service().get(id);
      assert.equal(chat.error, error);
      assert.equal(attempts, i + 1);
      assert.deepEqual(chat.queuedMessages?.map(item => [item.id, item.requestId]), [[queueId, 'B']]);
      assert.deepEqual(await turnSamples(readMetrics), [['completed', 'none', i + 1]]);
    }
    await service().sendQueuedMessageNow(id, queueId, runtime);
    await until(() => pilot.sent.length === 4, 'Pilot receives B');
    assert.equal(pilot.sent[3], pilotInputRequestId(id, 'B'));
    pilot.emit(reply('4', 'Done.'));
    pilot.finish(pilot.sent[3], 'completed');
    const done = await service().waitForChat(id);
    assert.equal(done.state, 'idle');
    assert.equal(done.queuedMessages?.length ?? 0, 0);
    assert.deepEqual(await turnSamples(readMetrics), [['completed', 'none', 4]]);
  });
}));

test('stopping automatic dequeue during authorization leaves the queued input uncounted', t => fixture(async store => {
  resetMetricsForTests();
  const { readMetrics } = await serveTurnMetrics(t, store.directory);
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const { id } = await service().create({ intent: 'game' });
    const grant = Promise.withResolvers<void>();
    let authorizing = false;
    await service().start(id, { requestId: 'A', text: 'Make a game' }, runtime);
    await until(() => pilot.sent.length === 1, 'Pilot holds A');
    const queued = await service().enqueueMessage(id, { requestId: 'B', text: 'Add a stage' }, {
      ...runtime.pilotAccess,
      open: async () => {
        authorizing = true;
        await grant.promise;
        return runtime.pilotAccess.open();
      },
    });
    pilot.emit(reply('1', 'Done.'));
    pilot.finish(pilot.sent[0], 'completed');
    try {
      await until(() => authorizing, 'B is waiting for authorization');
      assert.deepEqual(await turnSamples(readMetrics), [['completed', 'none', 1]]);
      assert.equal((await service().stop(id)).state, 'idle');
    } finally {
      grant.resolve();
    }
    await until(async () => (await service().get(id)).state === 'failed', 'the aborted start is shown');
    const chat = await service().get(id);
    assert.match(chat.error ?? '', /aborted/);
    assert.deepEqual(pilot.sent, [pilotInputRequestId(id, 'A')]);
    assert.deepEqual(chat.queuedMessages, queued.queuedMessages);
    assert.deepEqual(await turnSamples(readMetrics), [['completed', 'none', 1]]);
    await service().sendQueuedMessageNow(id, queued.queuedMessages![0].id, runtime);
    await until(() => pilot.sent.length === 2, 'Pilot receives B');
    pilot.emit(reply('2', 'Done.'));
    pilot.finish(pilot.sent[1], 'completed');
    assert.equal((await service().waitForChat(id)).state, 'idle');
    assert.deepEqual(await turnSamples(readMetrics), [['completed', 'none', 2]]);
  });
}));

test('automatic dequeue counts a real failure once Pilot has accepted the queued input', t => fixture(async store => {
  resetMetricsForTests();
  const { readMetrics } = await serveTurnMetrics(t, store.directory);
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const { id } = await service().create({ intent: 'game' });
    await service().start(id, { requestId: 'A', text: 'Make a game' }, runtime);
    await until(() => pilot.sent.length === 1, 'Pilot holds A');
    await service().enqueueMessage(id, { requestId: 'B', text: 'Add a stage' }, runtime.pilotAccess);
    pilot.emit(reply('1', 'Done.'));
    pilot.finish(pilot.sent[0], 'completed');
    await until(() => pilot.sent.length === 2, 'Pilot receives B');
    assert.equal(pilot.sent[1], pilotInputRequestId(id, 'B'));
    assert.deepEqual(await turnSamples(readMetrics), [['completed', 'none', 1]]);
    pilot.finish(pilot.sent[1], 'failed', 'network');
    const done = await service().waitForChat(id);
    assert.equal(done.state, 'failed');
    assert.equal(done.queuedMessages?.length ?? 0, 0);
    assert.deepEqual(await turnSamples(readMetrics), [['completed', 'none', 1], ['failed', 'network_error', 1]]);
  });
}));

test('a broken turn counter cannot change the saved result or prevent release', t => fixture(async store => {
  const counter = metricsRegistry.getSingleMetric('opengame_super_agent_turns_total')!;
  const increment = t.mock.method(counter, 'inc', () => { throw new Error('counter unavailable'); });
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const { id } = await service().create({});
    await service().start(id, { requestId: 'first', text: 'Make a game' }, runtime);
    await until(() => pilot.sent.length === 1, 'Pilot holds the first input');
    pilot.emit(reply('1', 'Done.'));
    pilot.finish(pilot.sent[0], 'completed');
    assert.equal((await service().waitForChat(id)).state, 'idle');
    assert.equal((await onDisk(service(), id)).state, 'idle');
    assert.equal(service().active.has(id), false);
    assert.equal(increment.mock.callCount(), 1);
  });
}));

test('cloud turn: Stop cancels the input on Pilot and the conversation can send again', () => fixture(async store => {
  resetMetricsForTests();
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime, grants }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    await service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, 'req-1')), 'Pilot holds the first input');
    const first = pilotInputRequestId(chat.id, 'req-1');
    assert.equal(pilot.inputs.get(first)?.state, 'processing');
    const kept = await readGrantFile(store, chat.id);
    assert.equal(kept?.requestId, first, 'the grant is kept on disk for the input it was issued for');
    assert.equal(kept?.sessionKey, 'session-1');
    assert.equal(kept?.grant.id, 'grant-1');
    assert.ok(!(await readFile(await service().file(chat.id), 'utf8')).includes('amr-grant-'), 'the conversation file never holds the token');

    const stopped = await service().stop(chat.id);
    assert.equal(stopped.state, 'cancelled');
    await service().stop(chat.id);
    assert.deepEqual(await turnSamples(), [['cancelled', 'none', 1]]);
    assert.equal(stopped.error, undefined);
    assert.equal(pilot.inputs.get(first)?.state, 'cancelled', 'Pilot stopped running the input');
    assert.equal(stopped.remote?.activeInput, undefined);
    assert.equal(grants.revoked, grants.opened, 'the credential is given back after Pilot answered');
    await until(async () => await readGrantFile(store, chat.id) === null, 'the ended turn\'s grant file is removed');

    await service().start(chat.id, { requestId: 'req-2', text: 'Add a boss wave' }, runtime);
    await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, 'req-2')), 'Pilot holds the second input');
    pilot.emit(reply('1', 'Added.'));
    pilot.finish(pilotInputRequestId(chat.id, 'req-2'), 'completed');
    assert.equal((await service().waitForChat(chat.id)).state, 'idle');
  });
}));

test('cloud turn: Stop hands the writable outputs project to the queue without indexing an unfinished snapshot', t => fixture(async store => {
  const pilot = new FakePilot();
  const queued: string[] = [];
  const indexed: LibraryIndexInput[] = [];
  setGameShelfForTesting({
    createProject: async () => ({ projectId: 'outputs' }),
    list: async () => ({ revision: 'old', entries: [{ kind: 'file', path: 'assets/old.png', size: 94, etag: 'old' }] }),
  } as unknown as ShelfClient);
  setLibraryAccess(store.directory, {
    index: async input => { indexed.push(input); },
    queueCancelledOutputs: async projectId => { queued.push(projectId); },
    versionFile: async () => null,
  });
  t.after(() => {
    setGameShelfForTesting(undefined);
    setLibraryAccess(store.directory, undefined);
  });
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    await service().start(chat.id, { requestId: 'draw', text: 'Draw a red square' }, runtime);
    await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, 'draw')), 'Pilot holds the input');
    const stopped = await service().stop(chat.id);
    assert.equal(stopped.state, 'cancelled');
    await until(() => queued.length > 0, 'the project was handed to the media worker');
    assert.deepEqual(queued, ['outputs']);
    assert.deepEqual(indexed, []);
    assert.equal(pilot.sent.length, 1);
  });
}));

function trackPilotTurns(
  t: test.TestContext,
  directory: string,
  onGenerationFinished?: CloudTrackingBridgeHooks['onGenerationFinished'],
  usable?: CloudBridgeWorkUsableEvent[],
) {
  const turns: CloudBridgeTurnFinishedEvent[] = [];
  const starts: Array<boolean | undefined> = [];
  installCloudTrackingBridgeHooks({
    onWorkCreated() {},
    onWorkUsableReached(_actor, event) { usable?.push(event); },
    onTurnStarted: async (_actor, event) => {
      starts.push(event.isPilot);
      return { isWorkUsableBeforeTurn: false };
    },
    onTurnFinished: (_actor, event) => { turns.push(event); },
    onGenerationFinished,
    onFeedbackSubmitted() {},
  });
  rememberCloudTrackingActorForDir(directory, { accountId: 'pilot-author', externalWorkspaceId: null, workspaceType: 'personal' });
  t.after(() => {
    installCloudTrackingBridgeHooks(null);
    clearCloudTrackingActorCacheForTests();
    assert.deepEqual(starts, turns.map(() => true));
    assert.ok(turns.every(turn => turn.isPilot));
  });
  return turns;
}

for (const [phase, reason, code] of [
  ['session', 'rate_limited', 'rate_limited'],
  ['session', 'insufficient_balance', 'insufficient_balance'],
  ['session', 'model_not_entitled', 'entitlement_required'],
  ['submit', 'model_not_entitled', 'entitlement_required'],
  ['terminal', 'model_not_entitled', 'entitlement_required'],
] as const) {
  test(`Pilot preserves ${reason} before progress at ${phase}`, t => fixture(async store => {
    const turns = trackPilotTurns(t, store.directory);
    const pilot = new FakePilot();
    await cloudService(store, pilot, async ({ service, runtime }) => {
      const chat = await service().create({ engine: 'codex' });
      const requestId = pilotInputRequestId(chat.id, 'early');
      const reject = async () => { throw sdkError(reason); };
      if (phase === 'session') pilot.createSession = () => ({ requestId, execute: reject });
      if (phase === 'submit') pilot.sendInput = () => ({ requestId, execute: reject });
      if (phase === 'terminal') pilot.finish(requestId, 'failed', reason);
      await service().start(chat.id, { requestId: 'early', text: 'Create a slide deck' }, runtime);
      const chatAfter = await service().waitForChat(chat.id);
      assert.equal(chatAfter.state, 'failed');
      assert.deepEqual(turns.map(turn => [turn.outcome, turn.failureStage, turn.failureCode, turn.failureCategory]),
        [['failure', 'model', code, 'user']]);
      if (reason === 'rate_limited') assert.equal(chatAfter.error, PILOT_MESSAGES.rateLimited);
      if (reason === 'insufficient_balance') assert.equal(chatAfter.pilotFailure?.guidance, 'top_up');
    });
  }));
}

test('rejected Pilot inputs distinguish billing from throttling in tracking and metrics', t => fixture(async store => {
  resetMetricsForTests();
  const turns = trackPilotTurns(t, store.directory);
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    for (const reason of ['quota_exceeded', 'insufficient_balance', 'rate_limited']) {
      const chat = await service().create({ engine: 'codex' });
      pilot.finish(pilotInputRequestId(chat.id, reason), 'failed', reason);
      await service().start(chat.id, { requestId: reason, text: 'Create a slide deck' }, runtime);
      assert.equal((await service().waitForChat(chat.id)).state, 'failed');
      const turn = turns.at(-1);
      assert.equal(turn?.outcome, 'failure');
      assert.deepEqual(turn?.savedDelivery?.kinds, []);
      assert.equal(turn?.failureCode, reason === 'rate_limited' ? 'rate_limited' : 'insufficient_balance');
    }
    assert.equal(turns.length, 3);
    assert.deepEqual(await turnSamples(), [['failed', 'insufficient_balance', 2], ['failed', 'rate_limited', 1]]);
  });
}));

test('saved turns use the same billing and throttle attribution for HTTP failures and display text', t => fixture(async store => {
  resetMetricsForTests();
  const turns = trackPilotTurns(t, store.directory);
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    for (const failure of [Object.assign(new Error('Rate limit'), { status: 402 }), PILOT_MESSAGES.quotaExceeded, 'HTTP 429']) {
      const chat = await service().create({ engine: 'codex' });
      await service().start(chat.id, { requestId: 'failure', text: 'Hello' }, runtime);
      await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, 'failure')), 'Pilot holds the input');
      await service().stop(chat.id, failure, 'failed');
    }
    assert.deepEqual(turns.map(turn => turn.failureCode), ['insufficient_balance', 'insufficient_balance', 'rate_limited']);
    assert.deepEqual(await turnSamples(), [['failed', 'insufficient_balance', 2], ['failed', 'rate_limited', 1]]);
  });
}));

test('Pilot reports the original turn outcome once without saved delivery when the final save fails', t => fixture(async store => {
  resetMetricsForTests();
  const turns = trackPilotTurns(t, store.directory);
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const chat = await service().create({ engine: 'codex' });
    const requestId = pilotInputRequestId(chat.id, 'save-failure');
    await service().start(chat.id, { requestId: 'save-failure', text: 'Hello' }, runtime);
    await until(() => pilot.inputs.has(requestId), 'Pilot holds the input');
    const active = service().active.get(chat.id)!;
    active.runtimeId = undefined; // The original Pilot identity must survive runtime teardown.
    const { chats } = (service() as unknown as { stores: { chats: { save: (chat: SuperAgentChat, opts: unknown) => Promise<unknown> } } }).stores;
    const save = chats.save.bind(chats);
    t.mock.method(chats, 'save', async (snapshot: SuperAgentChat, opts: unknown) => {
      if (snapshot.state === 'idle') throw new Error(CHAT_SAVE_CONFLICT);
      return save(snapshot, opts);
    });
    const { submit, finish } = pilotMediaTurn(pilot);
    submit('lost', 'deliverable', { state: 'completed', path: '/workspace/projects/_outputs/lost.png' });
    finish(requestId, {});
    await active.done;
    assert.deepEqual(turns.map(turn => turn.declaredKinds), [['image']]);
    assert.equal(active.chat.state, 'failed');
    assert.deepEqual(turns.map(turn => [turn.outcome, turn.savedDelivery]), [['success', undefined]]);
    assert.deepEqual(await turnSamples(), [], 'an unsaved turn must stay out of the alert denominator');
  });
}));

function pilotMediaTurn(pilot: FakePilot) {
  let cursor = 0;
  const tool = (name: string, args: unknown, result: unknown, outcome = 'ok') => {
    const id = 'tool-' + cursor;
    pilot.emit({ v: 1, type: 'assistant', cursor: String(++cursor), entryId: cursor, text: '', calls: [{ id, name, arguments: args }], usage, outcome: 'toolUse' } as SettledEvent);
    pilot.emit({ v: 1, type: 'tool', cursor: String(++cursor), entryId: cursor, callId: id, name, outcome, text: JSON.stringify(result) } as SettledEvent);
  };
  const finish = (requestId: string, revisions: Record<string, string>) => {
    pilot.emit(reply(String(++cursor), 'Done.'));
    pilot.finish(requestId, 'completed', null, revisions);
  };
  const submit = (id: string, role?: string, fields = {}, replayed = false) => {
    const job = { id, requestId: 'req-' + id, state: 'queued', createdAt: Date.now(), modality: 'image', outputRole: role, ...fields };
    tool('opendesign_capability_run', { requestId: job.requestId, capabilityId: 'text-to-image', output_role: 'deliverable' },
      { ok: true, replayed, job });
  };
  const highUsageReply = (text = '') => {
    pilot.emit({ ...reply(String(++cursor), text), usage: { ...usage, output: 33_000, total: 33_001 } } as SettledEvent);
  };
  return { tool, finish, submit, highUsageReply };
}

test('Pilot binds declared outputs to submitted jobs across polling, retries and overwrites', t => fixture(async store => {
  resetMetricsForTests();
  const attempts: [number, string][] = [];
  const turns = trackPilotTurns(t, store.directory, (_actor, event) => {
    if (event.generationId === 'pilot:job:retry') attempts.push([event.attemptNo, event.outcome]);
  });
  const pilot = new FakePilot();
  setGameShelfForTesting({ createProject: async () => ({ projectId: 'outputs' }) } as unknown as ShelfClient);
  t.after(() => setGameShelfForTesting(undefined));
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const chat = await service().create({ engine: 'codex' });
    const { tool, finish, submit } = pilotMediaTurn(pilot);
    const complete = (id: string, path = id + '.png') => ({
      id, requestId: 'req-' + id, state: 'completed', modality: 'image', path: '/workspace/projects/_outputs/' + path, bytes: 12,
    });
    const turn = async (req: string, run: () => void, committed = true) => {
      const requestId = pilotInputRequestId(chat.id, req);
      await service().start(chat.id, { requestId: req, text: 'Create' }, runtime);
      await until(() => pilot.inputs.has(requestId), 'Pilot holds the input');
      run();
      finish(requestId, committed ? { outputs: req } : {});
      const done = await service().waitForChat(chat.id);
      assert.equal(done.state, 'idle', done.error);
      const saved = turns.at(-1)?.savedDelivery;
      assert.deepEqual(await turnSamples(), [['completed', 'none', turns.length]], 'count each saved turn once across media retries');
      return [saved?.kinds, turns.at(-1)?.declaredKinds, saved?.confirmedKinds];
    };
    assert.deepEqual(await turn('failed', () => {
      submit('poster', 'deliverable');
      submit('sprite', 'component');
      tool('opendesign_job_read', { action: 'wait_all', jobIds: ['poster', 'sprite'] }, { jobs: [
        complete('sprite'), { id: 'poster', state: 'failed' }, { ...complete('old'), outputRole: 'deliverable' },
      ] });
    }), [[], ['image'], []], 'a successful component and a historical job do not confirm a failed poster');
    assert.deepEqual(await turn('batch', () => {
      submit('jingle', 'deliverable', { modality: 'audio' });
      submit('still', 'component');
      submit('clip', 'deliverable', { modality: 'video' });
      tool('opendesign_job_read', { action: 'wait_all', jobIds: ['jingle', 'still', 'clip'] }, { jobs: [
        { ...complete('clip', 'clip.mp4'), modality: 'video' }, complete('still'),
        { ...complete('jingle', 'jingle.mp3'), modality: 'audio' },
      ] });
    }), [['audio', 'video'], ['audio', 'video'], ['audio', 'video']]);
    assert.deepEqual(await turn('invalid', () => {
      submit('unknown', 'not-a-role', complete('unknown'));
      submit('no-output', 'deliverable');
      tool('opendesign_job_read', { action: 'status', jobId: 'no-output' }, { job: complete('no-output') }, 'failed');
    }), [[], ['image'], []]);
    assert.deepEqual(await turn('overwritten', () => {
      submit('first', 'deliverable', complete('first', 'shared.png'));
      submit('second', 'component', complete('second', 'shared.png'));
    }), [[], ['image'], []]);
    assert.deepEqual(await turn('poll', () => {
      submit('old', 'deliverable', complete('old'), true);
      submit('previous', 'deliverable', { ...complete('previous'), createdAt: 1 });
      tool('opendesign_job_read', { action: 'status', jobId: 'old' }, { job: { ...complete('old'), outputRole: 'deliverable' } });
    }), [[], [], []], 'old results or pure reads are not submissions');
    const recovered = { ...complete('retry'), attemptNo: 3 };
    assert.deepEqual(await turn('retry', () => {
      submit('retry', 'deliverable', { state: 'failed' });
      submit('retry', 'component', {}, true);
      const failed = { id: 'retry', modality: 'image', state: 'failed', attemptNo: 2 };
      tool('opendesign_job_write', { action: 'retry_save', jobId: 'retry' }, { job: failed });
      tool('opendesign_job_read', { action: 'status', jobId: 'retry' }, { job: failed });
      tool('opendesign_job_write', { action: 'retry_save', jobId: 'retry' }, { job: recovered });
      tool('opendesign_job_read', { action: 'wait_all', jobIds: ['retry'] }, { jobs: [recovered] });
    }), [['image'], ['image'], ['image']], 'retry confirms the original job without changing its role');
    assert.deepEqual(attempts, [[1, 'failure'], [2, 'failure'], [3, 'success']]);
    assert.deepEqual(await turn('next-turn-replay', () => {
      submit('retry', 'deliverable', recovered, true);
      tool('opendesign_job_read', { action: 'status', jobId: 'retry' }, { job: recovered });
    }), [[], [], []], 'resuming a job already delivered in an earlier turn cannot declare it again');
    assert.deepEqual(await turn('uncommitted', () => {
      submit('loose', 'deliverable', complete('loose'));
    }, false), [[], ['image'], []]);
    assert.deepEqual(await turn('legacy', () => {
      submit('legacy', undefined, complete('legacy'));
    }), [['image'], [], []], 'request arguments alone do not declare a role');
  });
}));

test('Pilot distinguishes new games from posters and components in the same writable game', t => fixture(async store => {
  const turns = trackPilotTurns(t, store.directory);
  const pilot = new FakePilot();
  const games = gameProjectsFor(store.directory);
  const { game } = await games.create({ prompt: 'Runner', multiplayer: false });
  const entry = { path: 'index.html', size: 1, etag: 'v1' };
  const files = [entry];
  setGameShelfForTesting({
    createProject: async () => ({ projectId: 'outputs' }),
    list: async ({ revision }: { revision: string }) => ({ revision, entries: files.map(file => ({ ...file, kind: 'file' })) }),
  } as unknown as ShelfClient);
  t.after(() => setGameShelfForTesting(undefined));
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const get = games.get.bind(games);
    t.mock.method(games, 'get', async (id: string) => ({
      ...await get(id), shelfProjectId: 'shelf-game', shelfRevision: 'starter', status: 'ready',
    }));
    let digest = shelfFilesDigest([{ ...entry, etag: 'starter' }]);
    t.mock.method(games, 'shelfProject', async () => ({ projectId: 'shelf-game', filesDigest: digest }));
    t.mock.method(games, 'recordShelfDelivery', async (_id: string, next: string) => {
      digest = next;
      return { title: game.title };
    });
    const chat = await service().create({ intent: 'game' });
    const { tool, finish, submit } = pilotMediaTurn(pilot);
    const root = `/workspace/projects/${game.id}/`;
    const media = (id: string, role?: string, path = `assets/${id}.png`, size = 12) => {
      const file = files.find(file => file.path === path);
      if (file) Object.assign(file, { etag: id, size });
      else files.push({ path, size, etag: id });
      const job = { id, state: 'completed', path: root + path, projectPath: path, bytes: 12 };
      submit(id, role);
      tool('opendesign_job_read', { action: 'wait_all', jobIds: [id] }, { jobs: [job] });
    };
    const outcomes: Record<string, unknown> = {};
    const turn = async (id: string, run: () => void | Promise<void>) => {
      const requestId = pilotInputRequestId(chat.id, id);
      await service().start(chat.id, { requestId: id, text: 'Create a poster' }, runtime);
      await until(() => pilot.inputs.has(requestId), 'Pilot holds the input');
      await run();
      files.sort((a, b) => a.path.localeCompare(b.path));
      finish(requestId, { 'shelf-game': id, ...(id === 'first' ? { outputs: 'o1' } : {}) });
      const done = await service().waitForChat(chat.id);
      assert.equal(done.state, 'idle', done.error);
      assert.equal(done.activeArtifactId, `game:${game.id}@${id}`, 'the game preview remains active');
      const saved = turns.at(-1)?.savedDelivery;
      outcomes[id] = [saved?.kinds.slice().sort(), saved?.confirmedKinds];
      return done;
    };
    const oldId = `pilot-asset:${game.id}:assets/old.png`;
    const first = await turn('first', async () => {
      // Legacy cards used the active game's ID for output files. Existing links must keep working.
      service().active.get(chat.id)!.chat.artifacts.push({
        id: oldId, title: 'Old output', kind: 'asset-image', projectId: game.id, filePath: 'assets/old.png',
        url: chatOutputsFileUrl(chat.id, 'assets/old.png') + '&v=old', createdAt: 1, updatedAt: 1,
      });
      // createGame persists a binding and mounts it while the current session still only lists _outputs.
      await chatProjectStoreFor(store.directory).add(chat.id, { studio: 'game', projectId: game.id, shelfProjectId: 'shelf-game', access: 'rw' });
      tool('opendesign_project_write', { studio: 'game', action: 'create' }, {
        studio: 'game', projectId: game.id, mount: { path: root, writable: true }, status: 'draft',
      });
      media('first', 'deliverable');
      media('old', 'deliverable');
      submit('outputs', 'deliverable', { state: 'completed', path: '/workspace/projects/_outputs/assets/first.png', bytes: 13 });
      submit('replace', 'deliverable', { state: 'completed', path: '/workspace/projects/_outputs/assets/old.png', bytes: 9 });
    });
    const second = await turn('poster-and-component', () => {
      media('second', 'deliverable');
      media('bg', 'component');
      submit('stale', 'deliverable', { state: 'completed', projectPath: 'assets/stale.png', path: '/workspace/projects/other/assets/stale.png' });
      submit('mismatch', 'deliverable', { state: 'completed', projectPath: 'assets/mismatch.png', path: root + 'assets/other.png' });
    });
    await turn('component-only', () => media('sprite', 'component'));
    await turn('legacy-only', () => media('legacy'));
    await turn('overwritten', () => {
      media('poster', 'deliverable');
      media('sprite2', 'component', 'assets/poster.png');
    });
    await turn('wrong-size', () => media('unexpected', 'deliverable', 'assets/unexpected.png', 19));
    assert.deepEqual(outcomes, {
      first: [['game', 'image'], ['image']],
      'poster-and-component': [['image'], ['image']],
      'component-only': [[], []],
      'legacy-only': [[], []],
      overwritten: [[], []],
      'wrong-size': [[], []],
    });
    assert.equal(second.artifacts.filter(card => card.kind === 'asset-image').length, 5);
    const old = first.artifacts.find(card => card.id === oldId);
    // The settled turn advances the card to the outputs revision Pilot committed, so a cached mid-turn read is refetched.
    assert.ok(old?.url?.includes('/file-content?') && old.url.endsWith('v=rev-o1'));
    assert.equal(old.projectId, undefined);
    assert.ok(first.artifacts.some(card => card.filePath === 'assets/old.png' && card.projectId === game.id && card.id !== oldId));
    assert.ok(first.artifacts.find(card => card.id === `pilot-asset:${game.id}:assets/first.png`)?.url?.startsWith(`/motion-api/games/${game.id}/play/`));
    const loose = first.artifacts.find(card => card.id === `pilot-asset:${chat.id}:assets/first.png`);
    assert.ok(loose?.url?.includes('/file-content?'));
    assert.equal(loose.projectId, undefined);
  });
}));

test('Pilot presents a Motion draft only after an authored revision and a matching explicit handoff', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const chat = await service().create({ engine: 'codex' });
    const requestId = pilotInputRequestId(chat.id, 'promo');
    await service().start(chat.id, { requestId: 'promo', text: 'Make a promo film' }, runtime);
    await until(() => pilot.inputs.has(requestId), 'Pilot holds the input');
    const live = service().active.get(chat.id)!.chat;
    const { tool, finish } = pilotMediaTurn(pilot);
    const project = { studio: 'motion', projectId: 'promo' };
    const card = () => live.artifacts.find(a => a.id === 'motion:promo');
    const present = (revision: string) => tool('opendesign_present', { ...project, target: 'artifact' }, {
      ...project, revision, presented: true,
      artifact: { kind: 'motion-project', id: 'motion:promo', projectId: 'promo', title: 'Motion Project', revision },
    });
    const write = (path: string, expectedRevision: string, revision: string) => tool('opendesign_file_write',
      { ...project, action: 'write', expectedRevision, files: [{ path, content: '<p>Film</p>' }] },
      { ...project, changedFiles: [path], revision });
    tool('opendesign_project_write', { studio: 'motion', action: 'create', title: 'Promo' }, { ...project, revision: 'r0' });
    await until(() => !!card(), 'the draft is available for manual inspection');
    assert.equal(card()?.presentedAt, undefined);
    present('r0');
    write('motion-assets.json', 'r0', 'r1');
    present('r1');
    write('compositions/intro.html', 'r1', 'r2');
    present('r1');
    await until(() => live.messages.filter(m => m.toolEvent?.status === 'completed').length >= 6, 'stale presentation processed');
    assert.equal(card()?.presentedAt, undefined);
    assert.equal(card()?.revision, 'r2');
    present('r2');
    await until(() => !!card()?.presentedAt, 'explicit preview is available before the turn ends');
    assert.equal(live.activeArtifactId, card()?.id);
    assert.equal(card()?.title, 'Promo');
    const first = card()?.presentedAt;
    write('index.html', 'r2', 'r3');
    present('r3');
    finish(requestId, {});
    const done = await service().waitForChat(chat.id);
    const final = done.artifacts.find(a => a.id === 'motion:promo');
    assert.equal(final?.revision, 'r3');
    assert.equal(final?.presentedAt, first);
  });
}));

test('Pilot counts only authored Motion and independent saved media in a mixed turn', t => fixture(async store => {
  const turns = trackPilotTurns(t, store.directory);
  const pilot = new FakePilot();
  setGameShelfForTesting({ createProject: async () => ({ projectId: 'outputs' }) } as unknown as ShelfClient);
  t.after(() => setGameShelfForTesting(undefined));
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const chat = await service().create({ engine: 'codex' });
    const { tool, finish } = pilotMediaTurn(pilot);
    for (const [req, expected] of Object.entries({
      'motion-and-metadata': ['motion'],
      'scratch-only': [],
      'standalone-after-motion': ['image'],
      'read-only': [],
      'uncommitted': [],
      'project-failed': [],
      'blank-entry': [],
    })) {
      await service().start(chat.id, { requestId: req, text: 'Create' }, runtime);
      const requestId = pilotInputRequestId(chat.id, req);
      await until(() => pilot.inputs.has(requestId), 'Pilot holds the input');
      if (['motion-and-metadata', 'scratch-only', 'blank-entry'].includes(req)) {
        const path = req === 'scratch-only' ? 'scratch.js' : 'index.html';
        const write = { action: 'write', studio: 'motion', projectId: 'm', requestId: req, expectedVersionId: 'v0' };
        tool('opendesign_file_write', { ...write, expectedRevision: 'r0', files: [{ path, content: req === 'blank-entry' ? ' ' : '<p>Film</p>' }] }, {
          projectId: 'm', revision: 'r1', changedFiles: [path],
        });
        tool('opendesign_file_write', { ...write, requestId: req + '-meta', expectedRevision: 'r1', expectedVersionId: 'v1' }, {
          projectId: 'm', revision: 'r2', changedFiles: ['motion-assets.json'],
        });
      }
      if (req === 'project-failed') {
        tool('opendesign_project_write', { studio: 'motion', action: 'create' }, { error: 'Could not create project' }, 'failed');
      }
      const id = 'image-' + req;
      if (req !== 'read-only') {
        tool('opendesign_capability_run', { requestId: id, modality: 'image', capabilityId: 'text-to-image' },
          { job: { id, requestId: id, state: 'queued', modality: 'image' } });
      }
      tool('opendesign_job_read', { action: 'wait_all', jobIds: [id] }, { jobs: [
        { id, requestId: id, state: 'completed', modality: 'image', path: '/workspace/projects/_outputs/poster.png', bytes: 12 },
        { id: 'audio', state: 'completed', modality: 'audio', path: 'assets/music.wav', bytes: 12 },
      ] });
      finish(requestId, req === 'uncommitted' ? {} : { outputs: 'rev-' + req });
      const done = await service().waitForChat(chat.id);
      assert.equal(done.state, 'idle', done.error);
      assert.ok(done.artifacts.some(card => card.id === 'motion:m'));
      assert.ok(done.artifacts.some(card => card.kind === 'asset-image'));
      assert.deepEqual(turns.at(-1)?.savedDelivery?.kinds, expected, req);
    }
  });
}));

for (const [existing, edit] of [
  [false, 'entry'], [false, 'README.md'], [true, 'README.md'], [true, 'scratch.js'], [true, 'entry'],
] as const) {
  test(`Pilot counts an early design save only for a content change (${existing ? 'authored' : 'blank'} deck, ${edit})`, t => fixture(async store => {
    const changed = edit === 'entry';
    const usable: CloudBridgeWorkUsableEvent[] = [];
    const turns = trackPilotTurns(t, store.directory, undefined, usable);
    const pilot = new FakePilot();
    await cloudService(store, pilot, async ({ service, runtime }) => {
      const designs = designProjectsFor(store.directory);
      const project = await designs.create({ requestId: 'early-design', title: 'Launch deck', scenario: 'deck' });
      const directory = designs.projectDir(project.id);
      if (existing) {
        await writeFile(path.join(directory, project.entry), '<h1>Original</h1>');
        assert.ok((await designs.recordAgentChange(project.id)).contentChanged);
      }
      const chat = await service().create({ engine: 'codex' });
      await chatProjectStoreFor(store.directory).add(chat.id, {
        studio: 'design', projectId: project.id, shelfProjectId: 'shelf-d', access: 'rw',
      });
      const requestId = pilotInputRequestId(chat.id, 'early');
      await service().start(chat.id, { requestId: 'early', text: 'Polish the deck' }, runtime);
      await until(() => pilot.inputs.has(requestId), 'Pilot holds the input');
      await writeFile(path.join(directory, changed ? project.entry : edit), '<h1>Launch</h1>');
      const saved = await designs.recordAgentChange(project.id, '', { chatId: chat.id, pilotRequestId: requestId });
      assert.ok(saved.version);
      assert.equal(saved.contentChanged, changed);
      const { tool, finish } = pilotMediaTurn(pilot);
      const id = `design:${project.id}`;
      tool('opendesign_present', { studio: 'design', target: 'artifact', projectId: project.id }, {
        presented: true, artifact: {
          id, kind: 'design-project', projectId: project.id, title: project.title, scenario: 'deck',
          revision: saved.project.revision, url: saved.project.previewUrl,
        },
      });
      const live = service().active.get(chat.id)!.chat;
      await until(() => !!live.artifacts.find(item => item.id === id)?.presentedAt, 'Pilot already showed the card');
      const presentedAt = live.artifacts.find(item => item.id === id)!.presentedAt;
      finish(requestId, { 'shelf-d': saved.project.revision });
      const done = await service().waitForChat(chat.id);
      assert.equal(done.state, 'idle');
      assert.deepEqual(done.artifacts.filter(item => item.id === id).map(item => item.presentedAt), [presentedAt]);
      assert.equal(turns[0]?.isWorkModified, true);
      assert.equal(turns[0]?.isUsableAfterTurn, changed);
      assert.deepEqual(turns[0]?.savedDelivery?.kinds, changed ? ['ppt'] : []);
      assert.deepEqual(usable.map(event => [event.workId, event.workType, event.verification, event.dedupKey]),
        changed ? [[project.id, 'ppt', 'preview_verified', `design:${saved.project.revision}`]] : []);
    });
  }));
}

test('cloud turn: a design project the Agent changed becomes one Agent version and a preview card; an unchanged one adds neither (OPEND-6489)', t => fixture(async store => {
  const turns = trackPilotTurns(t, store.directory);
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const designs = designProjectsFor(store.directory);
    const project = await designs.create({ requestId: 'req-design', title: 'Launch deck', scenario: 'deck' });
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    await chatProjectStoreFor(store.directory).add(chat.id, { studio: 'design', projectId: project.id, shelfProjectId: 'shelf-d', access: 'rw' });
    const versions = async () => (await designs.listVersions(project.id)).versions.length;
    const before = await versions();

    const turn = async (requestId: string, revisions: Record<string, string>) => {
      await service().start(chat.id, { requestId, text: 'Polish the deck' }, runtime);
      await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, requestId)), 'Pilot holds the input');
      pilot.emit(reply(requestId, 'Done.'));
      pilot.finish(pilotInputRequestId(chat.id, requestId), 'completed', null, revisions);
      return service().waitForChat(chat.id);
    };

    await writeFile(path.join(designs.projectDir(project.id), 'README.md'), 'Plan');
    await turn('plan', { 'shelf-d': 'r-docs' });
    await writeFile(path.join(designs.projectDir(project.id), 'scratch.js'), 'console.log(1)');
    await turn('scratch', { 'shelf-d': 'r-scratch' });
    assert.deepEqual(turns.map(turn => turn.savedDelivery?.kinds), [[], []], 'the blank entry is still the initial starter');

    // The Agent edited the mounted files: the turn records them and presents the project.
    await writeFile(path.join(designs.projectDir(project.id), project.entry), '<!doctype html><html><body><h1>Agent edit</h1></body></html>');
    const edited = await turn('req-1', { 'shelf-d': 'r-1' });
    assert.equal(edited.state, 'idle');
    assert.equal(await versions(), before + 3);
    const card = edited.artifacts.find(item => item.id === `design:${project.id}`);
    assert.equal(card?.kind, 'design-project');
    assert.equal(card?.revision, (await designs.get(project.id)).revision);

    // Pilot reported the project again but its files did not change: no version, and the card is not presented again.
    const presentedAt = card?.presentedAt;
    const unchanged = await turn('req-2', { 'shelf-d': 'r-1' });
    assert.equal(await versions(), before + 3);
    assert.equal(turns.at(-1)?.isUsableAfterTurn, false, 'a previous save alone does not count as this turn’s delivery');
    assert.equal(unchanged.artifacts.find(item => item.id === `design:${project.id}`)?.presentedAt, presentedAt);
    assert.deepEqual(turns.map(turn => turn.savedDelivery?.kinds), [[], [], ['ppt'], []]);
    assert.ok(turns[2].savedDelivery!.savedAt >= turns[2].occurredAt!);
  });
}));

test('cloud turn: a design project the Agent created but did not edit is presented once, without a version (OPEND-6489)', t => fixture(async store => {
  const turns = trackPilotTurns(t, store.directory);
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const designs = designProjectsFor(store.directory);
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    let projectId = '';

    const turn = async (requestId: string, during?: () => Promise<void>) => {
      await service().start(chat.id, { requestId, text: 'Use this template as it is' }, runtime);
      await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, requestId)), `Pilot holds input ${requestId}`);
      await during?.();
      pilot.emit(reply(requestId, 'Created.'));
      // Pilot reports no revision: the Agent wrote nothing to the new project.
      pilot.finish(pilotInputRequestId(chat.id, requestId), 'completed', null, {});
      return service().waitForChat(chat.id);
    };

    // The Agent creates the project from a template during the turn and stops there.
    const created = await turn('req-1', async () => {
      const project = await designs.create({ requestId: 'og-agent:template', title: 'Dashboard', templateId: 'dashboard' });
      projectId = project.id;
      await chatProjectStoreFor(store.directory).add(chat.id, { studio: 'design', projectId, shelfProjectId: 'shelf-new', access: 'rw' });
      // The create call mounts it into the running session.
      const config = pilot.sessionConfig as { projects?: { shelfProjectId: string; name: string; access: 'rw' | 'ro' }[] };
      config.projects = [...config.projects ?? [], { shelfProjectId: 'shelf-new', name: projectId, access: 'rw' }];
    });
    const versions = (await designs.listVersions(projectId)).versions.length;
    const card = created.artifacts.find(item => item.id === `design:${projectId}`);
    assert.equal(card?.kind, 'design-project', 'the new project opens in the conversation');
    assert.equal(card?.revision, (await designs.get(projectId)).revision);

    // The next turn changes nothing: the project is already shown, so it is neither presented again nor versioned.
    const next = await turn('req-2');
    assert.equal(next.artifacts.find(item => item.id === `design:${projectId}`)?.presentedAt, card?.presentedAt);
    assert.equal((await designs.listVersions(projectId)).versions.length, versions);
    assert.deepEqual(turns.map(turn => turn.savedDelivery?.kinds), [[], []], 'a pristine template is not authored work');
  });
}));

/** A stand-in for the browser's event stream that keeps the frames the service writes. */
function streamRecorder() {
  const frames: { id?: string; event: string; data: string }[] = [];
  const res = {
    destroyed: false,
    writableLength: 0,
    writeHead() { return res; },
    write(chunk: string) {
      const fields = Object.fromEntries(chunk.trim().split('\n').map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 2)]));
      if (fields.event === 'ping') return true;
      frames.push({ ...(fields.id ? { id: fields.id } : {}), event: fields.event, data: fields.data });
      return true;
    },
    once() { return res; },
    end() { res.destroyed = true; },
  };
  return { res, frames };
}

test('cloud turn: while a reply streams, the conversation stream sends only what changed', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    await service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, 'req-1')), 'Pilot holds the input');

    const first = streamRecorder();
    await service().subscribe(chat.id, first.res as any);
    pilot.emit(reply('1', 'Building the runner.'));
    await until(() => first.frames.some(frame => frame.event === 'chat-patch'), 'a patch is sent');
    // A view that joins now starts from the state the next patch applies to.
    const second = streamRecorder();
    await service().subscribe(chat.id, second.res as any);
    pilot.finish(pilotInputRequestId(chat.id, 'req-1'), 'completed');
    const done = await service().waitForChat(chat.id);
    await settle();

    for (const { frames } of [first, second]) {
      let shown = JSON.parse(frames[0].data) as SuperAgentChat;
      let eventId = frames[0].id ?? '';
      for (const frame of frames.slice(1)) {
        if (frame.event === 'chat') shown = JSON.parse(frame.data) as SuperAgentChat;
        else {
          const patch = JSON.parse(frame.data) as SuperAgentChatPatch;
          assert.equal(patch.base, eventId, 'every patch follows the event before it');
          shown = applyChatPatch(shown, patch)!;
        }
        eventId = frame.id ?? eventId;
      }
      assert.deepEqual(shown, JSON.parse(JSON.stringify(done)));
    }
    assert.ok(second.frames[0].id, 'a view joining a running turn learns which event it starts from');
  });
}));

test('cloud turn: when Pilot does not answer Stop in time, the turn ends here and the next message settles the input first', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    await service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, 'req-1')), 'Pilot holds the first input');
    pilot.reachable = false;
    const stopped = await service().stop(chat.id);
    assert.equal(stopped.state, 'cancelled');
    assert.equal(stopped.remote?.activeInput?.stopRequested, true, 'the input stays recorded as stopped');

    // Pilot is still unreachable: the next message is not sent.
    await service().start(chat.id, { requestId: 'req-2', text: 'Add a boss wave' }, runtime).catch(() => {});
    await service().waitForChat(chat.id);
    assert.deepEqual(pilot.sent, [pilotInputRequestId(chat.id, 'req-1')]);

    pilot.reachable = true;
    await service().start(chat.id, { requestId: 'req-3', text: 'Add a boss wave' }, runtime);
    await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, 'req-3')), 'Pilot holds the third input');
    assert.equal(pilot.inputs.get(pilotInputRequestId(chat.id, 'req-1'))?.state, 'cancelled');
    pilot.emit(reply('1', 'Added.'));
    pilot.finish(pilotInputRequestId(chat.id, 'req-3'), 'completed');
    assert.equal((await service().waitForChat(chat.id)).state, 'idle');
  });
}));

test('cloud turn: a restart leaves the turn running and the next request picks it up to its end', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, restart, runtime, grants }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'auto' });
    await service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, 'req-1')), 'Pilot holds the first input');
    pilot.emit(reply('1', 'Building the runner.'));
    await until(() => service().active.get(chat.id)?.chat.remote?.cursor?.value === '1', 'the first reply is shown');
    const queued = await service().enqueueMessage(chat.id, {
      requestId: 'req-2', text: 'Add a boss wave', paidGenerationPolicy: 'forbid',
      approvalTimeoutMs: 1500, failFastOnApproval: true,
    }, runtime.pilotAccess);
    const queueId = queued.queuedMessages![0].id;
    await service().updateQueuedMessage(chat.id, queueId, { text: 'Add a boss wave', approvalTimeoutMs: 2000, failFastOnApproval: false });
    const item = (await onDisk(service(), chat.id)).queuedMessages![0];
    assert.equal(item.paidGenerationPolicy, 'forbid');
    assert.equal(item.approvalTimeoutMs, 2000);
    assert.equal(item.failFastOnApproval, false);

    await restart();
    const first = pilotInputRequestId(chat.id, 'req-1');
    assert.equal(pilot.inputs.get(first)?.state, 'processing', 'the restart did not cancel the input');
    assert.equal(pilot.cancels, 0);
    assert.deepEqual({ revoked: grants.revoked, released: grants.released }, { revoked: 0, released: 1 },
      'the restart stops renewing the grant Pilot holds but does not revoke it');
    assert.equal((await readGrantFile(store, chat.id))?.grant.id, 'grant-1');
    const kept = await service().get(chat.id);
    assert.equal(kept.state, 'running');
    assert.equal(kept.remote?.activeInput?.requestId, first);

    // Pilot keeps working while nobody follows the turn.
    pilot.emit(reply('2', 'The runner is ready.'));
    await service().resumePilot(chat.id, runtime);
    await service().resumePilot(chat.id, runtime);
    await until(() => service().active.get(chat.id)?.chat.remote?.cursor?.value === '2', 'the picked-up turn shows the second reply');
    assert.deepEqual(grants.adopted, ['grant-1'], 'the picked-up turn adopts the grant Pilot holds, once');
    assert.equal(grants.opened, 1, 'no new grant is issued for it');
    pilot.finish(first, 'completed');

    // The queued message was waiting from before the restart; it goes out once the turn has ended.
    const second = pilotInputRequestId(chat.id, 'req-2');
    await until(() => pilot.sent.length === 2, 'the queued message is sent');
    assert.deepEqual(pilot.sent, [first, second]);
    assert.deepEqual(pilot.mediaPolicies, [{ version: 1, mode: 'auto' }, { version: 1, mode: 'forbid' }]);
    assert.equal(service().active.get(chat.id)?.approvalTimeoutMs, 2000);
    assert.equal(service().active.get(chat.id)?.failFastOnApproval, false);
    pilot.finish(second, 'completed');
    const done = await service().waitForChat(chat.id);
    assert.equal(done.state, 'idle', done.error);
    assert.deepEqual(
      done.messages.filter(message => message.role === 'assistant').map(message => message.text),
      ['Building the runner.', 'The runner is ready.'],
    );
    assert.deepEqual(pilot.streamsFrom.slice(0, 2), [null, '1'], 'the picked-up turn reads on from the recorded cursor');
  });
}));

test('cloud retry: policy tightened after uncertain acceptance rebinds the grant and survives gateway restart', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, restart, runtime, grants }) => {
    const chat = await service().create({ permissionMode: 'auto' });
    const first = pilotInputRequestId(chat.id, 'retry');
    const send = pilot.sendInput.bind(pilot);
    let uncertain = true;
    pilot.sendInput = (...args) => {
      const command = send(...args);
      return {
        ...command,
        execute: async () => {
          const result = await command.execute();
          if (uncertain) {
            uncertain = false;
            await service().updatePreferences({ paidGenerationPolicy: 'forbid' });
            throw sdkError('result_uncertain');
          }
          return result;
        },
      };
    };
    await service().start(chat.id, { requestId: 'retry', text: 'Create an icon' }, runtime);
    await until(() => pilot.sent.length === 2, 'restricted replacement runs');
    const next = pilot.sent[1];
    assert.equal(pilot.sent[0], first);
    assert.notEqual(next, first);
    assert.equal(pilot.inputs.get(first)?.state, 'cancelled');
    assert.deepEqual(pilot.mediaPolicies, [{ version: 1, mode: 'auto' }, { version: 1, mode: 'forbid' }]);
    assert.equal(service().active.get(chat.id)?.pilotRequestId, next);
    const saved = await onDisk(service(), chat.id);
    assert.equal(saved.remote?.activeInput?.requestId, next);
    assert.equal(saved.remote?.activeInput?.originalRequestId, first);
    assert.equal((await readGrantFile(store, chat.id))?.requestId, next);
    await restart();
    await service().resumePilot(chat.id, runtime);
    await until(() => grants.adopted.length === 1, 'the replacement grant is adopted');
    pilot.emit(reply('1', 'Done.'));
    pilot.finish(next, 'completed');
    assert.equal((await service().waitForChat(chat.id)).state, 'idle');
    assert.deepEqual(pilot.sent, [first, next]);
  });
}));

test('cloud retry: Stop while policy tightening cancels the old input prevents grant rebinding and replay', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime, grants }) => {
    const chat = await service().create({ permissionMode: 'auto' });
    const first = pilotInputRequestId(chat.id, 'retry');
    const send = pilot.sendInput.bind(pilot);
    pilot.sendInput = (...args) => {
      const command = send(...args);
      return { ...command, execute: async () => {
        await command.execute();
        await service().updatePreferences({ paidGenerationPolicy: 'forbid' });
        throw sdkError('result_uncertain');
      } };
    };
    const cancelling = Promise.withResolvers<void>();
    const cancel = pilot.cancel.bind(pilot);
    pilot.cancel = (...args) => {
      const command = cancel(...args);
      return { ...command, execute: async () => {
        cancelling.resolve();
        return command.execute();
      } };
    };
    await service().start(chat.id, { requestId: 'retry', text: 'Create an icon' }, runtime);
    await cancelling.promise;
    const stopped = await service().stop(chat.id);
    assert.equal(stopped.state, 'cancelled');
    assert.deepEqual(pilot.sent, [first]);
    assert.deepEqual(pilot.mediaPolicies, [{ version: 1, mode: 'auto' }]);
    assert.equal(pilot.inputs.get(first)?.state, 'cancelled');
    assert.equal(grants.revoked, 1);
    assert.equal(await readGrantFile(store, chat.id), null);
  });
}));

test('queued media policy: current restrictions win over saved auto without overwriting the chat permission', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const chat = await service().create({ permissionMode: 'auto' });
    const first = pilotInputRequestId(chat.id, 'first');
    await service().start(chat.id, { requestId: 'first', text: 'Start' }, runtime);
    await until(() => pilot.inputs.has(first), 'Pilot holds first input');
    const implicit = await service().enqueueMessage(chat.id, { requestId: 'implicit', text: 'Implicit policy' }, runtime.pilotAccess);
    assert.equal(implicit.queuedMessages?.[0]?.permissionMode, undefined);
    assert.equal(implicit.queuedMessages?.[0]?.paidGenerationPolicy, undefined);
    await service().enqueueMessage(chat.id, { requestId: 'explicit', text: 'Explicit auto', permissionMode: 'auto', paidGenerationPolicy: 'auto' }, runtime.pilotAccess);
    await service().enqueueMessage(chat.id, { requestId: 'forbid', text: 'Policy tightened again', permissionMode: 'auto', paidGenerationPolicy: 'auto' }, runtime.pilotAccess);

    await service().updatePreferences({ autoMultimodalGeneration: false });
    // In particular, the explicit auto request is constrained by current paid policy even if the chat is auto.
    pilot.emit(reply('1', 'Started.'));
    pilot.finish(first, 'completed');
    const implicitId = pilotInputRequestId(chat.id, 'implicit');
    await until(() => pilot.inputs.has(implicitId), 'implicit queued input runs');
    assert.deepEqual(pilot.mediaPolicies.at(-1), { version: 1, mode: 'ask' });
    pilot.emit(reply('2', 'Implicit done.'));
    pilot.finish(implicitId, 'completed');
    const explicitId = pilotInputRequestId(chat.id, 'explicit');
    await until(() => pilot.inputs.has(explicitId), 'explicit queued input runs');
    assert.deepEqual(pilot.mediaPolicies.at(-1), { version: 1, mode: 'ask' });
    assert.equal((await service().get(chat.id)).permissionMode, 'auto');

    await service().update(chat.id, { permissionMode: 'on-request' });
    await service().updatePreferences({ paidGenerationPolicy: 'forbid' });
    pilot.emit(reply('3', 'Explicit done.'));
    pilot.finish(explicitId, 'completed');
    const forbidId = pilotInputRequestId(chat.id, 'forbid');
    await until(() => pilot.inputs.has(forbidId), 'forbid queued input runs');
    assert.deepEqual(pilot.mediaPolicies.at(-1), { version: 1, mode: 'forbid' });
    assert.equal((await service().get(chat.id)).permissionMode, 'on-request');
    pilot.emit(reply('4', 'Done.'));
    pilot.finish(forbidId, 'completed');
    assert.equal((await service().waitForChat(chat.id)).state, 'idle');
  });
}));

test('queued media policy: dequeuing an on-request item tightens only that turn without reverting chat.permissionMode, and stricter session/workspace changes still win (OPEND-6792)', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    // Direction 1: queued while on-request -> chat switched to auto -> dequeued runs ask, chat stays auto, next turn runs auto.
    const chat = await service().create({ permissionMode: 'on-request' });
    const turn1 = pilotInputRequestId(chat.id, 'turn-1');
    await service().start(chat.id, { requestId: 'turn-1', text: 'Turn 1' }, runtime);
    await until(() => pilot.inputs.has(turn1), 'Pilot holds turn-1');
    assert.deepEqual(pilot.mediaPolicies.at(-1), { version: 1, mode: 'ask' });

    await service().enqueueMessage(
      chat.id,
      { requestId: 'queued-on-req', text: 'Queued while on-request', permissionMode: 'on-request' },
      runtime.pilotAccess,
    );
    await service().update(chat.id, { permissionMode: 'auto' });
    assert.equal((await service().get(chat.id)).permissionMode, 'auto');

    pilot.emit(reply('1', 'Turn 1 done.'));
    pilot.finish(turn1, 'completed');
    const queuedOnReqId = pilotInputRequestId(chat.id, 'queued-on-req');
    await until(() => pilot.inputs.has(queuedOnReqId), 'queued on-request item dequeued');
    assert.deepEqual(pilot.mediaPolicies.at(-1), { version: 1, mode: 'ask' });
    assert.equal((await service().get(chat.id)).permissionMode, 'auto');
    pilot.emit(reply('2', 'Queued done.'));
    pilot.finish(queuedOnReqId, 'completed');
    assert.equal((await service().waitForChat(chat.id)).state, 'idle');
    assert.equal((await service().get(chat.id)).permissionMode, 'auto');

    // Subsequent new message without explicit permissionMode inherits chat.permissionMode === 'auto'.
    const turnNext = pilotInputRequestId(chat.id, 'turn-next');
    await service().start(chat.id, { requestId: 'turn-next', text: 'Next turn after dequeue' }, runtime);
    await until(() => pilot.inputs.has(turnNext), 'next turn runs');
    assert.deepEqual(pilot.mediaPolicies.at(-1), { version: 1, mode: 'auto' });

    // Also verify sendQueuedMessageNow (steer) does not revert chat.permissionMode back to on-request.
    const steered = await service().enqueueMessage(
      chat.id,
      { requestId: 'queued-steer-on-req', text: 'Promote on-request while chat is auto', permissionMode: 'on-request' },
      runtime.pilotAccess,
    );
    const steeredId = steered.queuedMessages![0].id;
    const promotedReqId = pilotInputRequestId(chat.id, 'queued-steer-on-req');
    await service().sendQueuedMessageNow(chat.id, steeredId, runtime);
    await until(() => pilot.inputs.has(promotedReqId), 'promoted on-request item runs');
    assert.deepEqual(pilot.mediaPolicies.at(-1), { version: 1, mode: 'ask' });
    assert.equal((await service().get(chat.id)).permissionMode, 'auto');
    pilot.emit(reply('3', 'Promoted done.'));
    pilot.finish(promotedReqId, 'completed');
    assert.equal((await service().waitForChat(chat.id)).state, 'idle');
    assert.equal((await service().get(chat.id)).permissionMode, 'auto');

    // Direction 2: queued while auto -> tightened to forbid -> dequeued runs forbid.
    const turnAuto = pilotInputRequestId(chat.id, 'turn-auto');
    await service().start(chat.id, { requestId: 'turn-auto', text: 'Turn auto' }, runtime);
    await until(() => pilot.inputs.has(turnAuto), 'turn-auto runs');
    assert.deepEqual(pilot.mediaPolicies.at(-1), { version: 1, mode: 'auto' });

    await service().enqueueMessage(
      chat.id,
      { requestId: 'queued-auto', text: 'Queued while auto', permissionMode: 'auto', paidGenerationPolicy: 'auto' },
      runtime.pilotAccess,
    );
    await service().updatePreferences({ paidGenerationPolicy: 'forbid' });

    pilot.emit(reply('4', 'Turn auto done.'));
    pilot.finish(turnAuto, 'completed');
    const queuedAutoId = pilotInputRequestId(chat.id, 'queued-auto');
    await until(() => pilot.inputs.has(queuedAutoId), 'queued auto item dequeued under forbid');
    assert.deepEqual(pilot.mediaPolicies.at(-1), { version: 1, mode: 'forbid' });
    pilot.emit(reply('5', 'Queued forbid done.'));
    pilot.finish(queuedAutoId, 'completed');
    assert.equal((await service().waitForChat(chat.id)).state, 'idle');

    // Direction 3: queued while auto -> chat tightened to on-request -> dequeued runs ask and chat stays on-request.
    await service().updatePreferences({ paidGenerationPolicy: 'auto' });
    const turnAuto2 = pilotInputRequestId(chat.id, 'turn-auto-2');
    await service().start(chat.id, { requestId: 'turn-auto-2', text: 'Turn auto 2' }, runtime);
    await until(() => pilot.inputs.has(turnAuto2), 'turn-auto-2 runs');
    await service().enqueueMessage(
      chat.id,
      { requestId: 'queued-auto-tightened', text: 'Queued while auto then chat tightened', permissionMode: 'auto' },
      runtime.pilotAccess,
    );
    await service().update(chat.id, { permissionMode: 'on-request' });
    pilot.emit(reply('6', 'Turn auto 2 done.'));
    pilot.finish(turnAuto2, 'completed');
    const queuedTightenedId = pilotInputRequestId(chat.id, 'queued-auto-tightened');
    await until(() => pilot.inputs.has(queuedTightenedId), 'queued auto item dequeued under on-request');
    assert.deepEqual(pilot.mediaPolicies.at(-1), { version: 1, mode: 'ask' });
    assert.equal((await service().get(chat.id)).permissionMode, 'on-request');
    pilot.emit(reply('7', 'Queued on-request done.'));
    pilot.finish(queuedTightenedId, 'completed');
    assert.equal((await service().waitForChat(chat.id)).state, 'idle');
  });
}));

test('cloud turn: a turn whose end could not be saved is picked up by the next request, which stores its result (OPEND-6664)', () => fixture(async store => {
  resetMetricsForTests();
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime, grants }) => {
    const internals = service() as unknown as {
      options: { turnSaveRetryMs?: number };
      stores: { chats: { save: (...args: unknown[]) => Promise<unknown> } };
      broadcast: (id: string, snapshot: SuperAgentChat) => void;
    };
    internals.options.turnSaveRetryMs = 1;
    const shown: SuperAgentChat[] = [];
    const realBroadcast = internals.broadcast.bind(internals);
    internals.broadcast = (id, snapshot) => { shown.push(structuredClone(snapshot)); realBroadcast(id, snapshot); };
    const chats = internals.stores.chats;
    const realSave = chats.save.bind(chats);
    let storeDown = false;
    chats.save = (...args) => storeDown ? Promise.reject(new Error('connection terminated')) : realSave(...args);

    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    await service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    const first = pilotInputRequestId(chat.id, 'req-1');
    await until(() => pilot.inputs.has(first), 'Pilot holds the input');
    pilot.emit(reply('1', 'Building the runner.'));
    await until(async () => (await onDisk(service(), chat.id)).remote?.cursor?.value === '1', 'the first reply is stored');

    storeDown = true;
    pilot.emit(reply('2', 'The runner is ready.'));
    pilot.finish(first, 'completed');
    await service().waitForChat(chat.id);
    const failed = shown.at(-1);
    assert.equal(failed?.state, 'failed', 'the turn is shown as failed, not finished');
    assert.match(failed?.error ?? '', /could not be saved/);
    assert.equal(grants.revoked, 1, 'the ended turn revokes its grant');

    // The stored conversation still says the turn is running; a read does not turn it into an interruption.
    storeDown = false;
    const stored = await service().get(chat.id);
    assert.equal(stored.state, 'running');
    assert.equal(stored.remote?.activeInput?.requestId, first);
    assert.deepEqual(await turnSamples(), []);

    // The next request picks the turn up with a new grant, and Pilot's answer gives it the result that was lost.
    await service().resumePilot(chat.id, runtime);
    assert.equal(grants.opened, 2, 'a new grant is issued for the turn whose grant was revoked');
    const done = await service().waitForChat(chat.id);
    assert.equal(done.state, 'idle', done.error);
    const saved = await onDisk(service(), chat.id);
    assert.equal(saved.state, 'idle');
    assert.deepEqual(await turnSamples(), [['completed', 'none', 1]]);
    assert.deepEqual(
      saved.messages.filter(message => message.role === 'assistant').map(message => message.text),
      ['Building the runner.', 'The runner is ready.'],
      'the last reply is stored',
    );
  });
}));

test('cloud turn: while Pilot is unreachable a picked-up turn stays running, and Stop still ends it', () => fixture(async store => {
  resetMetricsForTests();
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, restart, runtime }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    await service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, 'req-1')), 'Pilot holds the first input');
    await restart();

    pilot.reachable = false;
    await service().resumePilot(chat.id, runtime);
    await until(() => !service().active.has(chat.id), 'the turn is let go again');
    const waiting = await onDisk(service(), chat.id);
    assert.equal(waiting.state, 'running', 'no answer from Pilot concludes nothing');
    assert.deepEqual(await turnSamples(), []);
    assert.equal(service().active.has(chat.id), false);

    const stopped = await service().stop(chat.id);
    assert.equal(stopped.state, 'cancelled');
    assert.equal(stopped.remote?.activeInput?.stopRequested, true);
    await service().stop(chat.id);
    assert.deepEqual(await turnSamples(), [['cancelled', 'none', 1]]);
  });
}));

test('cloud turn: a send that stays uncertain keeps the turn running with its grant, and the scan reconciles it (OPEND-6671)', () => fixture(async store => {
  resetMetricsForTests();
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime, grants }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    const first = pilotInputRequestId(chat.id, 'req-1');
    // Pilot takes the input, but neither the send nor the follow-up lookup gets an answer back.
    const send = pilot.sendInput.bind(pilot);
    let answering = false;
    pilot.sendInput = (...args) => {
      const command = send(...args);
      return { ...command, execute: async () => {
        await command.execute();
        if (!answering) throw Object.assign(sdkError('result_uncertain'), { uncertain: true });
        return { commandId: 'cmd' };
      } };
    };
    const getInput = pilot.getInput.bind(pilot);
    pilot.getInput = async (sessionId: string, requestId: string) => {
      if (!answering) throw sdkError('network');
      return getInput(sessionId, requestId);
    };
    await service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    await until(() => !service().active.has(chat.id), 'the turn is let go');
    const waiting = await onDisk(service(), chat.id);
    assert.equal(waiting.state, 'running', 'an uncertain send concludes nothing');
    assert.deepEqual(await turnSamples(), []);
    assert.equal(waiting.error, undefined);
    assert.equal(waiting.remote?.activeInput?.requestId, first);
    assert.deepEqual(waiting.remote?.activeInput?.mediaPolicy, { version: 1, mode: 'ask' });
    assert.deepEqual(pilot.mediaPolicies, [{ version: 1, mode: 'ask' }, { version: 1, mode: 'ask' }]);
    assert.equal(grants.revoked, 0, 'the grant Pilot may be using is not revoked');
    assert.equal((await readGrantFile(store, chat.id))?.requestId, first, 'the grant stays kept for the scan');

    // Until the turn is picked up again, a follow-up waits for it instead of cancelling it.
    const second = pilotInputRequestId(chat.id, 'req-2');
    await assert.rejects(service().start(chat.id, { requestId: 'req-2', text: 'Add a boss wave' }, runtime),
      new RegExp(PILOT_MESSAGES.previousTurnRunning.replace(/[.]/g, '\\.')));
    const queued = await service().start(chat.id, { requestId: 'req-2', text: 'Add a boss wave', followUpBehavior: 'queue' }, runtime);
    assert.deepEqual(queued.queuedMessages?.map(item => item.requestId), ['req-2']);
    assert.equal(queued.state, 'running');
    assert.equal(pilot.cancels, 0, 'the turn Pilot may be running is not cancelled');
    assert.equal(grants.revoked, 0);

    // A settings change must not widen or resend the uncertain input; only the queued turn is new.
    await service().updatePreferences({ paidGenerationPolicy: 'auto' });
    await service().update(chat.id, { permissionMode: 'auto' });
    answering = true;
    (service() as any).pilotResumeRetryAt.clear();
    await service().resumeDetachedPilotTurns(() => runtime);
    assert.ok(service().active.has(chat.id), 'the scan picks the turn up');
    assert.deepEqual(grants.adopted, ['grant-1']);
    pilot.emit(reply('1', 'The runner is ready.'));
    pilot.finish(first, 'completed');
    await until(() => pilot.sent.includes(second), 'the queued message goes out once the turn has ended');
    assert.deepEqual(pilot.sent, [first, first, second], 'the first input is never sent as a new one');
    assert.deepEqual(pilot.mediaPolicies, [{ version: 1, mode: 'ask' }, { version: 1, mode: 'ask' }, { version: 1, mode: 'auto' }]);
    pilot.emit(reply('2', 'Boss wave added.'));
    pilot.finish(second, 'completed');
    const done = await service().waitForChat(chat.id);
    assert.equal(done.state, 'idle', done.error);
    assert.deepEqual(done.messages.filter(message => message.role === 'assistant').map(message => message.text), ['The runner is ready.', 'Boss wave added.']);
    assert.deepEqual(await turnSamples(), [['completed', 'none', 2]]);
  });
}));

for (const state of ['processing', 'unreachable', 'completed', 'failed'] as const) {
  test(`steering a detached input respects Pilot's actual answer (${state})`, t => fixture(async store => {
    resetMetricsForTests();
    const { readMetrics } = await serveTurnMetrics(t, store.directory);
    const pilot = new FakePilot();
    await cloudService(store, pilot, async ({ service, restart, runtime }) => {
      const { id } = await service().create({ intent: 'game' });
      await service().start(id, { requestId: 'A', text: 'Make a game' }, runtime);
      const previous = pilotInputRequestId(id, 'A');
      await until(() => pilot.inputs.has(previous), 'Pilot holds A');
      await restart();
      pilot.obeysCancel = false;
      const cancel = pilot.cancel;
      if (state === 'unreachable') pilot.cancel = () => { throw sdkError('network'); };
      if (state === 'completed') pilot.finish(previous, 'completed');
      if (state === 'failed') pilot.finish(previous, 'failed', 'timeout');
      await service().start(id, { requestId: 'B', text: 'Change the game', followUpBehavior: 'steer' }, runtime);
      if (state === 'processing' || state === 'unreachable') {
        const done = await service().waitForChat(id);
        assert.equal(done.error, state === 'processing' ? PILOT_MESSAGES.previousTurnRunning : PILOT_MESSAGES.unavailable);
        assert.deepEqual(pilot.sent, [previous]);
        assert.equal(done.remote?.activeInput?.requestId, previous);
        // Only B failed. A is still running and has no terminal outcome.
        const failure = ['failed', state === 'processing' ? 'turn_failed' : 'runtime_unavailable', 1];
        assert.deepEqual(await turnSamples(readMetrics), [failure]);
        await restart();
        await service().start(id, { requestId: 'retry', text: 'Try again' }, runtime);
        assert.equal((await service().waitForChat(id)).state, 'failed');
        await restart();
        pilot.cancel = cancel;
        pilot.finish(previous, 'failed', 'timeout');
        await service().start(id, { requestId: 'C', text: 'Finish the game' }, runtime);
        await until(() => pilot.sent.length === 2, 'Pilot receives C');
        pilot.emit(reply('1', 'Done.'));
        pilot.finish(pilot.sent[1], 'completed');
        assert.equal((await service().waitForChat(id)).state, 'idle');
        assert.deepEqual(await turnSamples(readMetrics), [
          ['completed', 'none', 1], ['failed', failure[1], 2], ['timeout', 'timeout', 1],
        ]);
        return;
      }
      await until(() => pilot.sent.length === 2, 'Pilot receives B');
      assert.deepEqual(await turnSamples(readMetrics), state === 'completed'
        ? [['completed', 'none', 1]] : [['timeout', 'timeout', 1]]);
      pilot.emit(reply('1', 'Done.'));
      pilot.finish(pilot.sent[1], 'completed');
      assert.equal((await service().waitForChat(id)).state, 'idle');
    });
  }));
}

for (const stopped of [false, true]) {
  for (const result of ['completed', 'timeout', 'cancelled', 'write failure', 'ownership loss', 'legacy'] as const) {
    test(`late Pilot settlement after a failed steer (${stopped ? 'already stopped' : 'detached'}, ${result})`, t => fixture(async store => {
      resetMetricsForTests();
      const { readMetrics } = await serveTurnMetrics(t, store.directory);
      const pilot = new FakePilot();
      await cloudService(store, pilot, async ({ service, restart, runtime }) => {
        const { id } = await service().create({ intent: 'game' });
        const previous = pilotInputRequestId(id, 'A');
        await service().start(id, { requestId: 'A', text: 'Make a game' }, runtime);
        await until(() => pilot.inputs.has(previous), 'Pilot holds A');
        await restart();
        pilot.obeysCancel = false;
        if (stopped) assert.equal((await service().stop(id)).state, 'cancelled');
        const b = { requestId: 'B', text: 'Change the game', followUpBehavior: 'steer' } as const;
        await service().start(id, b, runtime);
        assert.equal((await service().waitForChat(id)).error, PILOT_MESSAGES.previousTurnRunning);
        const before = [['failed', 'turn_failed', 1]];
        if (stopped) before.unshift(['cancelled', 'none', 1]);
        assert.deepEqual(await turnSamples(readMetrics), before);
        const stored = await onDisk(service(), id);
        const input = stored.remote!.activeInput!;
        assert.equal(input.requestId, previous);
        assert.equal(input.stopRequested, true);
        assert.equal('turnMetricPending' in input, !stopped);
        if (result === 'legacy') {
          if ('turnMetricPending' in input) delete input.turnMetricPending;
          await writeFile(await service().file(id), JSON.stringify(stored));
        }
        await restart();
        assert.doesNotMatch(JSON.stringify(await service().start(id, b, runtime)), /turnMetricPending/);
        const stream = closeableStreamRecorder();
        await service().subscribe(id, stream.res as any);
        await service().update(id, { pinned: true });
        assert.ok(stream.frames.length > 0);
        assert.doesNotMatch(JSON.stringify(stream.frames), /turnMetricPending/);
        stream.res.end();
        await restart();
        assert.deepEqual(pilot.sent, [previous]);
        assert.deepEqual(await turnSamples(readMetrics), before);

        const { options, stores } = service() as unknown as {
          options: { turnSaveRetryMs?: number };
          stores: { chats: { save: (chat: SuperAgentChat, ...args: unknown[]) => Promise<unknown> } };
        };
        options.turnSaveRetryMs = 1;
        const save = stores.chats.save.bind(stores.chats);
        let removals = 0;
        stores.chats.save = async (chat, ...args) => {
          if (chat.remote?.activeInput?.requestId !== previous) {
            removals++;
            if (result === 'write failure') throw new Error('synthetic write outage');
            if (result === 'ownership loss') throw new Error(CHAT_TURN_HELD_ELSEWHERE);
            if (removals === 1) throw new Error(CHAT_SAVE_CONFLICT);
          }
          return save(chat, ...args);
        };
        pilot.obeysCancel = true;
        if (result === 'completed') pilot.finish(previous, 'completed');
        else if (result !== 'cancelled') pilot.finish(previous, 'failed', 'timeout');
        const c = { requestId: 'C', text: 'Finish the game' };
        await service().start(id, c, runtime);
        if (result === 'write failure' || result === 'ownership loss') {
          await service().waitForChat(id);
          assert.ok(removals > 0);
          assert.deepEqual(pilot.sent, [previous]);
          const retained = (await onDisk(service(), id)).remote!.activeInput!;
          assert.equal(retained.requestId, previous);
          assert.equal('turnMetricPending' in retained, !stopped);
          assert.deepEqual(await turnSamples(readMetrics), before);
          await restart();
          if (result === 'write failure') {
            await service().resumePilot(id, runtime);
            await service().waitForChat(id);
            if (!stopped) before.push(['timeout', 'timeout', 1]);
          } else {
            await service().stop(id);
            if (!stopped) before.unshift(['cancelled', 'none', 1]);
          }
          await restart();
          await service().stop(id);
          assert.doesNotMatch(JSON.stringify(await onDisk(service(), id)), /turnMetricPending/);
          assert.deepEqual(await turnSamples(readMetrics), before);
          return;
        }
        await until(() => pilot.sent.length === 2, 'Pilot receives C');
        assert.deepEqual(pilot.sent, [previous, pilotInputRequestId(id, 'C')]);
        assert.ok(removals > 1);
        assert.doesNotMatch(JSON.stringify(await onDisk(service(), id)), /turnMetricPending/);
        pilot.emit(reply('1', 'Done.'));
        pilot.finish(pilot.sent[1], 'completed');
        assert.equal((await service().waitForChat(id)).state, 'idle');
        await restart();
        await service().start(id, c, runtime);
        await service().resumePilot(id, runtime);
        const final = await service().get(id);
        assert.equal(final.remote?.activeInput, undefined);
        assert.equal(final.messages.filter(m => m.role === 'user').length, 3);
        assert.equal(pilot.sent.length, 2);
        const expected = [...before, ['completed', 'none', !stopped && result === 'completed' ? 2 : 1]];
        if (!stopped && result === 'timeout') expected.push(['timeout', 'timeout', 1]);
        if (!stopped && result === 'cancelled') expected.push(['cancelled', 'none', 1]);
        assert.deepEqual(await turnSamples(readMetrics), expected.sort());
        assert.doesNotMatch(await readMetrics(), /turnMetricPending/);
      });
    }));
  }
}

for (const { scenario, first, last, released } of [
  { scenario: 'healthy store', first: 0, last: 0 },
  { scenario: 'writes 2-5 fail', first: 2, last: 5 },
  { scenario: 'writes 1-8 fail', first: 1, last: 8 },
  { scenario: 'all writes fail', first: 1, last: Infinity },
  { scenario: 'ownership lost after the first write', first: 2, last: Infinity, released: true },
]) {
  test(`steering a detached input counts cancellation only after saving its replacement (${scenario})`, t => fixture(async store => {
    resetMetricsForTests();
    const { readMetrics } = await serveTurnMetrics(t, store.directory);
    const pilot = new FakePilot();
    await cloudService(store, pilot, async ({ service, restart, runtime }) => {
      const { id } = await service().create({ intent: 'game' });
      await service().start(id, { requestId: 'A', text: 'Make a game' }, runtime);
      const previous = pilotInputRequestId(id, 'A');
      await until(() => pilot.inputs.has(previous), 'Pilot holds A');
      await restart();
      assert.deepEqual(await turnSamples(readMetrics), []);

      const { options, stores } = service() as unknown as {
        options: { turnSaveRetryMs?: number };
        stores: { chats: { save: (...args: unknown[]) => Promise<unknown> } };
      };
      options.turnSaveRetryMs = 1;
      const save = stores.chats.save.bind(stores.chats);
      let writes = 0;
      stores.chats.save = async (...args) => {
        writes++;
        if (writes >= first && writes <= last) throw new Error(released ? CHAT_TURN_HELD_ELSEWHERE : 'synthetic write outage');
        return save(...args);
      };
      await service().start(id, { requestId: 'B', text: 'Make a puzzle instead', followUpBehavior: 'steer' }, runtime);
      if (last === Infinity) {
        await service().waitForChat(id);
        assert.ok(writes >= first);
        assert.deepEqual(pilot.sent, [previous]);
        assert.equal((await onDisk(service(), id)).remote?.activeInput?.requestId, previous);
        assert.deepEqual(await turnSamples(readMetrics), []);
        return;
      }
      await until(() => pilot.sent.length === 2, 'Pilot receives B');
      assert.ok(writes > last);
      assert.equal(pilot.inputs.get(previous)?.state, 'cancelled');
      assert.equal(pilot.sent[1], pilotInputRequestId(id, 'B'));
      pilot.emit(reply('1', 'Done.'));
      pilot.finish(pilot.sent[1], 'completed');
      assert.equal((await service().waitForChat(id)).state, 'idle');
      assert.equal((await onDisk(service(), id)).state, 'idle');
      assert.deepEqual(await turnSamples(readMetrics), [['cancelled', 'none', 1], ['completed', 'none', 1]]);
    });
  }));
}

test('cloud turn: steering a turn released after an uncertain send cancels its input and sends the new message (OPEND-6671)', () => fixture(async store => {
  resetMetricsForTests();
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    const first = pilotInputRequestId(chat.id, 'req-1');
    const send = pilot.sendInput.bind(pilot);
    let answering = false;
    pilot.sendInput = (...args) => {
      const command = send(...args);
      return { ...command, execute: async () => {
        await command.execute();
        if (!answering) throw Object.assign(sdkError('result_uncertain'), { uncertain: true });
        return { commandId: 'cmd' };
      } };
    };
    const getInput = pilot.getInput.bind(pilot);
    pilot.getInput = async (sessionId: string, requestId: string) => {
      if (!answering) throw sdkError('network');
      return getInput(sessionId, requestId);
    };
    await service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    await until(() => !service().active.has(chat.id), 'the turn is let go');

    answering = true;
    await service().start(chat.id, { requestId: 'req-2', text: 'Make a puzzle instead', followUpBehavior: 'steer' }, runtime);
    const second = pilotInputRequestId(chat.id, 'req-2');
    await until(() => pilot.sent.includes(second), 'the new message is sent');
    assert.equal(pilot.inputs.get(first)?.state, 'cancelled', 'the released input is cancelled first');
    assert.deepEqual(pilot.mediaPolicies, [
      { version: 1, mode: 'ask' }, { version: 1, mode: 'ask' }, { version: 1, mode: 'ask' },
    ]);
    pilot.emit(reply('1', 'Puzzle ready.'));
    pilot.finish(second, 'completed');
    assert.equal((await service().waitForChat(chat.id)).state, 'idle');
    assert.deepEqual(await turnSamples(), [['cancelled', 'none', 1], ['completed', 'none', 1]]);
  });
}));

test('cloud turn: after a restart the scan picks a turn up with its grant while nobody has the conversation open', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, restart, runtime, grants }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    await service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    const first = pilotInputRequestId(chat.id, 'req-1');
    await until(() => pilot.inputs.has(first), 'Pilot holds the input');
    await restart();

    const sessions: string[] = [];
    await service().resumeDetachedPilotTurns(sessionKey => {
      sessions.push(sessionKey);
      return runtime;
    });
    assert.deepEqual(sessions, ['session-1'], 'the turn is picked up with the session of the person who started it');
    assert.ok(service().active.has(chat.id));
    assert.deepEqual(grants.adopted, ['grant-1']);
    // A second scan leaves a turn that is already followed alone.
    await service().resumeDetachedPilotTurns(() => runtime);
    assert.deepEqual(grants.adopted, ['grant-1']);

    pilot.emit(reply('1', 'The runner is ready.'));
    pilot.finish(first, 'completed');
    assert.equal((await service().waitForChat(chat.id)).state, 'idle');
    await until(async () => await readGrantFile(store, chat.id) === null, 'the grant file is removed when the turn ends');
    assert.equal(grants.revoked, 1);
  });
}));

test('cloud turn: when the person signed out before the turn is picked up, its grant is revoked and the turn stops', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, restart, runtime, grants }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    await service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, 'req-1')), 'Pilot holds the input');
    await restart();

    grants.signedOut = true;
    await service().resumeDetachedPilotTurns(() => runtime);
    assert.deepEqual(grants.discarded, ['grant-1']);
    assert.equal(await readGrantFile(store, chat.id), null);
    assert.equal(service().active.has(chat.id), false);
    const stopped = await onDisk(service(), chat.id);
    assert.equal(stopped.state, 'cancelled');
    assert.equal(stopped.remote?.activeInput?.stopRequested, true, 'the next message cancels the input on Pilot first');
  });
}));

test('cloud turn: a grant on disk for a turn the conversation does not record is revoked once it is no longer new', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime, grants }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    const stale = (savedAt: number) => mkdir(path.dirname(grantFile(store, chat.id)), { recursive: true })
      .then(() => writeFile(grantFile(store, chat.id), JSON.stringify({
        requestId: pilotInputRequestId(chat.id, 'never-sent'), sessionKey: 'session-1', grant: testGrant('grant-stale'), savedAt,
      })));

    // A turn may still be starting in another process; its grant is left alone for a while.
    await stale(Date.now());
    await service().resumeDetachedPilotTurns(() => runtime);
    assert.deepEqual(grants.discarded, []);
    await access(grantFile(store, chat.id));

    await stale(Date.now() - 10 * 60_000);
    await service().resumeDetachedPilotTurns(() => runtime);
    assert.deepEqual(grants.discarded, ['grant-stale']);
    assert.equal(await readGrantFile(store, chat.id), null);
    assert.deepEqual(grants.adopted, []);
    assert.equal(service().active.has(chat.id), false);
  });
}));

test('cloud turn: a new turn revokes the grant an earlier turn left on disk before replacing it', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime, grants }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    // Left by a turn that could not be picked up yet; the next message starts a turn of its own.
    await mkdir(path.dirname(grantFile(store, chat.id)), { recursive: true });
    await writeFile(grantFile(store, chat.id), JSON.stringify({
      requestId: pilotInputRequestId(chat.id, 'earlier'), sessionKey: 'session-1', grant: testGrant('grant-earlier'), savedAt: Date.now(),
    }));

    await service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, 'req-1')), 'Pilot holds the input');
    assert.equal((await readGrantFile(store, chat.id))?.grant.id, 'grant-1');
    assert.deepEqual(grants.discarded, ['grant-earlier'], 'the replaced grant does not outlive its record');

    pilot.emit(reply('1', 'The runner is ready.'));
    pilot.finish(pilotInputRequestId(chat.id, 'req-1'), 'completed');
    assert.equal((await service().waitForChat(chat.id)).state, 'idle');
    assert.deepEqual(grants.discarded, ['grant-earlier']);
  });
}));

/** Turn holds and grants shared by simulated replicas, as PostgreSQL keeps them in the cloud (OPEND-6399). */
function sharedTurns() {
  const holds = new Map<string, { holder: string; heartbeatAt: number }>();
  const grants = new Map<string, StoredPilotGrant>();
  const holderBase = (value: string) => value.split('#', 1)[0];
  const live = (chatId: string, holder: string, token?: string) => {
    const hold = holds.get(chatId);
    if (!hold || Date.now() - hold.heartbeatAt > PILOT_TURN_HOLD_TTL_MS) return false;
    return token !== undefined && token.length > 0
      ? hold.holder !== turnHolderValue(holder, token)
      : holderBase(hold.holder) !== holder;
  };
  const replica = (holder: string): PilotTurnStore => ({
    hold: async (chatId, token) => {
      const effectiveHolder = turnHolderValue(holder, token);
      const existing = holds.get(chatId);
      if (existing && existing.holder !== effectiveHolder && Date.now() - existing.heartbeatAt <= PILOT_TURN_HOLD_TTL_MS) {
        return false;
      }
      holds.set(chatId, { holder: effectiveHolder, heartbeatAt: Date.now() });
      return true;
    },
    release: async (chatId, token) => {
      const current = holds.get(chatId)?.holder;
      if (!current) return;
      const matches = token !== undefined && token.length > 0
        ? current === turnHolderValue(holder, token)
        : holderBase(current) === holder;
      if (matches) holds.delete(chatId);
    },
    heldElsewhere: async (chatId, token) => live(chatId, holder, token),
    readGrant: async chatId => grants.get(chatId) ?? null,
    saveGrant: async (chatId, stored, token) => {
      if (holds.get(chatId)?.holder !== turnHolderValue(holder, token)) return false;
      grants.set(chatId, stored);
      return true;
    },
    removeGrant: async (chatId, grantId) => { if (grants.get(chatId)?.grant.id === grantId) grants.delete(chatId); },
    listGrants: async () => [...grants.keys()],
  });
  return { holds, grants, replica };
}

test('cloud turn: a turn another replica runs is neither started nor picked up here until that replica stops heartbeating', () => fixture(async store => {
  const pilot = new FakePilot();
  const turns = sharedTurns();
  setPilotTurnStore(store.directory, turns.replica('replica-a'));
  await cloudService(store, pilot, async ({ service, runtime, grants }) => {
    const replicaA = service();
    const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
    await replicaA.start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    const first = pilotInputRequestId(chat.id, 'req-1');
    await until(() => pilot.inputs.has(first), 'Pilot holds the input');
    assert.equal(turns.grants.get(chat.id)?.grant.id, 'grant-1', 'the grant is kept where every replica reads it');

    setPilotTurnStore(store.directory, turns.replica('replica-b'));
    const replicaB = new SuperAgentConversations(store, { pilotStopConfirmMs: 60 });
    try {
      await replicaB.resumePilot(chat.id, runtime);
      await replicaB.resumeDetachedPilotTurns(() => runtime);
      assert.equal(replicaB.active.has(chat.id), false, 'a turn another replica runs is not picked up');
      assert.deepEqual(grants.adopted, []);
      await assert.rejects(replicaB.start(chat.id, { requestId: 'req-2', text: 'Add a boss wave' }, runtime), /running in another window/);
      await assert.rejects(replicaB.start('x'.repeat(300), { requestId: 'req-3', text: 'Hi' }, runtime), /CONVERSATION_NOT_FOUND/);
      assert.equal(turns.holds.size, 1, 'an invalid conversation ID takes no hold');
      assert.equal(pilot.sent.length, 1, 'nothing is sent for a turn another replica runs');

      // Replica A stops heartbeating, so replica B picks the turn up with the grant Pilot holds.
      turns.holds.set(chat.id, { holder: 'replica-a#1', heartbeatAt: Date.now() - PILOT_TURN_HOLD_TTL_MS - 1 });
      await replicaB.resumeDetachedPilotTurns(() => runtime);
      assert.ok(replicaB.active.has(chat.id));
      assert.deepEqual(grants.adopted, ['grant-1']);
      const bHolder = turns.holds.get(chat.id)?.holder;
      assert.match(bHolder ?? '', /^replica-b#\d+$/);

      // Should replica A see the turn end before its next heartbeat, it leaves the grant to replica B.
      const released = grants.released;
      await replicaA.active.get(chat.id)!.pilotGrant!.revoke();
      assert.equal(grants.revoked, 0, 'a process that lost the turn does not revoke the grant');
      assert.equal(turns.grants.get(chat.id)?.grant.id, 'grant-1');
      assert.equal(grants.released, released + 1);

      // Replica A's next heartbeat finds the turn taken over and lets it go without ending it.
      await (replicaA as any).renewHold(chat.id, replicaA.active.get(chat.id));
      assert.equal(replicaA.active.has(chat.id), false);
      assert.equal(grants.released, released + 2, 'replica A stops renewing the grant');
      assert.equal(grants.revoked, 0, 'the grant replica B uses stays valid');
      assert.equal(pilot.cancels, 0, 'the input keeps running on Pilot');
      assert.equal(turns.holds.get(chat.id)?.holder, bHolder, 'replica B keeps its hold');

      pilot.emit(reply('1', 'The runner is ready.'));
      pilot.finish(first, 'completed');
      assert.equal((await replicaB.waitForChat(chat.id)).state, 'idle');
      await until(() => !turns.grants.has(chat.id) && !turns.holds.has(chat.id), 'the turn ends with no hold or grant left');
    } finally {
      await replicaB.close();
    }
  });
}));

test('cloud turn: a rename another replica saves during the turn is kept, and a replica that lost the turn cannot overwrite the conversation', () => fixture(async store => {
  const pilot = new FakePilot();
  const turns = sharedTurns();
  const conversations = sharedConversations(chatId => turns.holds.get(chatId)?.holder);
  setPilotTurnStore(store.directory, turns.replica('replica-a'));
  setConversationStores(store.directory, conversations.replica('replica-a'));
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const replicaA = service();
    const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
    await replicaA.start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, 'req-1')), 'Pilot holds the input');
    await assert.rejects(access(path.join(store.directory, 'super-agent', 'chats', `${chat.id}.json`)), 'the conversation is not kept on the disk');

    setPilotTurnStore(store.directory, turns.replica('replica-b'));
    setConversationStores(store.directory, conversations.replica('replica-b'));
    const replicaB = new SuperAgentConversations(store, { pilotStopConfirmMs: 60 });
    try {
      const listed = await replicaB.list();
      assert.deepEqual(listed.map(item => [item.id, item.state]), [[chat.id, 'running']], 'another replica sees the running turn');
      assert.equal((await replicaB.update(chat.id, { title: 'Runner game', pinned: true })).title, 'Runner game');

      pilot.emit(reply('1', 'Building the runner.'));
      await until(() => conversations.stored(chat.id).messages.some(message => message.text === 'Building the runner.'), 'the reply is saved');
      const saved = conversations.stored(chat.id);
      assert.equal(saved.title, 'Runner game', 'the turn keeps the rename saved meanwhile');
      assert.equal(saved.pinned, true);
      assert.equal(replicaA.active.get(chat.id)?.chat.title, 'Runner game');

      // Replica B has taken the turn over while replica A still runs it: A saves nothing more and lets the turn go.
      turns.holds.set(chat.id, { holder: 'replica-b', heartbeatAt: Date.now() });
      pilot.emit(reply('2', 'Words from a lost turn.'));
      await until(() => !replicaA.active.has(chat.id), 'replica A lets the turn go');
      assert.ok(!conversations.stored(chat.id).messages.some(message => message.text?.includes('lost turn')), 'replica A saved nothing after losing the turn');
      assert.equal(pilot.cancels, 0, 'the input keeps running on Pilot for replica B');
    } finally {
      await replicaB.close();
    }
  });
}));

test('cloud preferences: what one replica saves is what every replica reads next', () => fixture(async store => {
  const conversations = sharedConversations();
  setConversationStores(store.directory, conversations.replica('replica-a'));
  const replicaA = new SuperAgentConversations(store);
  setConversationStores(store.directory, conversations.replica('replica-b'));
  const replicaB = new SuperAgentConversations(store);
  try {
    assert.equal((await replicaA.getPreferences()).paidGenerationPolicy, undefined);
    await replicaB.updatePreferences({ paidGenerationPolicy: 'forbid' });
    assert.equal((await replicaA.getPreferences()).paidGenerationPolicy, 'forbid', 'no replica keeps an older copy');
    assert.equal(await readWorkspacePaidGenerationPolicy(store.directory, {}), 'forbid', 'media generation reads the same preferences');
    await replicaA.updatePreferences({ paidGenerationPolicy: 'auto' });
    assert.equal((await replicaB.getPreferences()).autoMultimodalGeneration, true);
    await assert.rejects(access(path.join(store.directory, 'super-agent', 'preferences.json')), 'nothing is kept on the disk');
  } finally {
    await replicaA.close();
    await replicaB.close();
  }
}));

test('cloud turn: what other replicas save during the turn stays, and the turn\'s own changes stay too', () => fixture(async store => {
  const pilot = new FakePilot();
  const turns = sharedTurns();
  const conversations = sharedConversations(chatId => turns.holds.get(chatId)?.holder);
  setPilotTurnStore(store.directory, turns.replica('replica-a'));
  setConversationStores(store.directory, conversations.replica('replica-a'));
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const replicaA = service();
    const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
    const artifact = (id: string, title: string) =>
      ({ id, kind: 'web', title, url: `https://example.com/${id}`, createdAt: 1, updatedAt: 1 }) as SuperAgentChat['artifacts'][number];
    conversations.saveElsewhere(chat.id, stored => { stored.artifacts = [artifact('art-old', 'Old page')]; });
    await replicaA.start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    const input = pilotInputRequestId(chat.id, 'req-1');
    await until(() => pilot.inputs.has(input), 'Pilot holds the input');

    setPilotTurnStore(store.directory, turns.replica('replica-b'));
    setConversationStores(store.directory, conversations.replica('replica-b'));
    const replicaB = new SuperAgentConversations(store, { pilotStopConfirmMs: 60 });
    try {
      // Requests handled by replica B: a pin, a rating, and an artifact presented in place of another.
      await replicaB.update(chat.id, { pinned: true });
      await replicaB.recordFeedback({ chatId: chat.id, turnId: 'turn-earlier', rating: 'positive' });
      conversations.saveElsewhere(chat.id, stored => {
        stored.artifacts = [artifact('art-new', 'New page')];
        stored.messages.push({ id: 'presentation:art-new', role: 'assistant', text: '', status: 'completed', createdAt: 2, artifactIds: ['art-new'] });
      });

      pilot.emit(reply('1', 'Building the runner.'));
      await until(() => conversations.stored(chat.id).messages.some(message => message.text === 'Building the runner.'), 'the reply is saved');
      const saved = conversations.stored(chat.id);
      assert.equal(saved.pinned, true, 'the pin stays');
      assert.equal(saved.turnFeedback?.['turn-earlier']?.rating, 'positive', 'the rating stays');
      assert.deepEqual(saved.artifacts.map(item => item.id), ['art-new'], 'the removed artifact stays removed and the new one stays');
      assert.ok(saved.messages.some(message => message.id === 'presentation:art-new'), 'the presentation message stays');
      assert.ok(replicaA.active.get(chat.id)!.chat.messages.some(message => message.id === 'presentation:art-new'), 'the turn sees it too');

      // Replica B keeps saving while the turn ends: the turn's final save still lands, with its title and B's unpin.
      conversations.beforeSave.push(
        () => conversations.saveElsewhere(chat.id, stored => { stored.pinned = false; }),
        () => conversations.saveElsewhere(chat.id, stored => { stored.updatedAt += 1; }),
      );
      pilot.finish(input, 'completed');
      assert.equal((await replicaA.waitForChat(chat.id)).state, 'idle');
      const ended = conversations.stored(chat.id);
      assert.equal(ended.state, 'idle', 'the final state is saved');
      assert.equal(ended.pinned, false);
      assert.notEqual(ended.title, 'New conversation', 'the title the turn generated is kept');
      assert.ok(ended.messages.some(message => message.text === 'Building the runner.'));
    } finally {
      await replicaB.close();
    }
  });
}));

test('cloud turn: saves queued while one merges keep what other replicas saved, in order, and the turn keeps its state', () => fixture(async store => {
  const pilot = new FakePilot();
  const turns = sharedTurns();
  const conversations = sharedConversations(chatId => turns.holds.get(chatId)?.holder);
  setPilotTurnStore(store.directory, turns.replica('replica-a'));
  setConversationStores(store.directory, conversations.replica('replica-a'));
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const replicaA = service();
    const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
    const artifact = (id: string) =>
      ({ id, kind: 'web', title: id, url: `https://example.com/${id}`, createdAt: 1, updatedAt: 1 }) as SuperAgentChat['artifacts'][number];
    conversations.saveElsewhere(chat.id, stored => { stored.artifacts = [artifact('a1'), artifact('a2')]; });
    await replicaA.start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    const input = pilotInputRequestId(chat.id, 'req-1');
    await until(() => pilot.inputs.has(input), 'Pilot holds the input');
    const active = replicaA.active.get(chat.id)!;
    await active.writes;

    // Another replica adds artifacts between and after the turn's, pins the conversation, and, reading the turn
    // as interrupted, records it as failed; meanwhile the turn queues two saves.
    conversations.beforeSave.push(() => conversations.saveElsewhere(chat.id, stored => {
      stored.artifacts = [artifact('a1'), artifact('x'), artifact('a2'), artifact('y')];
      stored.pinned = true;
      stored.state = 'failed';
      stored.error = 'Agent session was interrupted. Send a message to continue.';
    }));
    await Promise.all([
      replicaA.update(chat.id, { addArtifact: artifact('a3') }),
      replicaA.update(chat.id, { activeArtifactId: 'a1' }),
    ]);
    await active.writes;
    const saved = conversations.stored(chat.id);
    assert.deepEqual(saved.artifacts.map(item => item.id), ['a1', 'x', 'a2', 'y', 'a3'], 'artifacts added elsewhere keep their places');
    assert.equal(saved.pinned, true, 'the later save keeps the pin');
    assert.equal(saved.state, 'running', 'the turn keeps its state');
    assert.equal(saved.error, undefined);
    assert.equal(active.chat.state, 'running');

    // A change made while the turn's final save runs is saved before the turn is let go.
    let renamed: Promise<SuperAgentChat> | undefined;
    conversations.beforeSave.push(() => { renamed = replicaA.update(chat.id, { title: 'Runner game' }); });
    pilot.finish(input, 'completed');
    assert.equal((await replicaA.waitForChat(chat.id)).state, 'idle');
    assert.ok(renamed, 'the change was made during the final save');
    assert.equal((await renamed).title, 'Runner game');
    assert.equal(conversations.stored(chat.id).title, 'Runner game');
    assert.equal(conversations.stored(chat.id).state, 'idle');
  });
}));

test('cloud turn: a change sent to a replica whose turn another replica took over is saved', () => fixture(async store => {
  const pilot = new FakePilot();
  const turns = sharedTurns();
  const conversations = sharedConversations(chatId => turns.holds.get(chatId)?.holder);
  setPilotTurnStore(store.directory, turns.replica('replica-a'));
  setConversationStores(store.directory, conversations.replica('replica-a'));
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const replicaA = service();
    const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
    await replicaA.start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, 'req-1')), 'Pilot holds the input');
    await replicaA.active.get(chat.id)!.writes;

    turns.holds.set(chat.id, { holder: 'replica-b', heartbeatAt: Date.now() });
    const pinned = await replicaA.update(chat.id, { pinned: true });
    assert.equal(pinned.pinned, true);
    assert.equal(conversations.stored(chat.id).pinned, true, 'the pin is saved although replica A no longer runs the turn');
    await until(() => !replicaA.active.has(chat.id), 'replica A lets the turn go');
    assert.equal(conversations.stored(chat.id).state, 'running', 'the turn keeps running for replica B');
  });
}));

test('cloud turn: a turn whose conversation another replica deleted ends instead of running on', () => fixture(async store => {
  const pilot = new FakePilot();
  const turns = sharedTurns();
  const conversations = sharedConversations(chatId => turns.holds.get(chatId)?.holder);
  setPilotTurnStore(store.directory, turns.replica('replica-a'));
  setConversationStores(store.directory, conversations.replica('replica-a'));
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const replicaA = service();
    const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
    await replicaA.start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, 'req-1')), 'Pilot holds the input');

    setPilotTurnStore(store.directory, turns.replica('replica-b'));
    setConversationStores(store.directory, conversations.replica('replica-b'));
    const replicaB = new SuperAgentConversations(store, { pilotStopConfirmMs: 60 });
    try {
      await replicaB.remove(chat.id);
      pilot.emit(reply('1', 'Building the runner.'));
      await until(() => !replicaA.active.has(chat.id), 'replica A ends the turn');
      assert.equal(pilot.cancels, 1, 'Pilot is asked to stop the input');
      assert.equal(conversations.chats.has(chat.id), false, 'the conversation is not saved back');
    } finally {
      await replicaB.close();
    }
  });
}));

test('cloud conversations: a change is applied again when another replica saves first, and one request ID creates one conversation', () => fixture(async store => {
  const conversations = sharedConversations();
  setConversationStores(store.directory, conversations.replica('replica-a'));
  const replicaA = new SuperAgentConversations(store);
  setConversationStores(store.directory, conversations.replica('replica-b'));
  const replicaB = new SuperAgentConversations(store);
  try {
    const [one, two] = await Promise.all([
      replicaA.create({ engine: 'codex', requestId: 'req-create-1' }),
      replicaB.create({ engine: 'codex', requestId: 'req-create-1' }),
    ]);
    assert.equal(one.id, two.id);
    assert.equal(conversations.chats.size, 1);

    for (const save of [
      () => replicaA.update(one.id, { title: 'Runner game' }),
      () => replicaA.recordFeedback({ chatId: one.id, turnId: 'turn-1', rating: 'negative', note: 'Too slow' }),
      () => replicaA.enqueueMessage(one.id, { requestId: 'req-queued-1', text: 'Then add a boss' }),
    ]) {
      conversations.beforeSave.push(() => conversations.saveElsewhere(one.id, stored => { stored.pinned = !stored.pinned; }));
      await save();
    }
    const saved = conversations.stored(one.id);
    assert.equal(saved.title, 'Runner game');
    assert.equal(saved.turnFeedback?.['turn-1']?.rating, 'negative');
    assert.deepEqual(saved.queuedMessages?.map(item => item.text), ['Then add a boss']);
    assert.equal(saved.pinned, true, 'each change another replica saved in between stays');
  } finally {
    await replicaA.close();
    await replicaB.close();
  }
}));

test('cloud preferences: when they cannot be read, an update fails instead of replacing them', () => fixture(async store => {
  const conversations = sharedConversations();
  setConversationStores(store.directory, conversations.replica('replica-a'));
  const service = new SuperAgentConversations(store);
  try {
    await service.updatePreferences({ paidGenerationPolicy: 'forbid', approvalTimeoutMs: 120_000 });
    conversations.state.failPreferenceReads = true;
    assert.equal((await service.getPreferences()).autoMultimodalGeneration, false, 'reading fails closed');
    await assert.rejects(service.updatePreferences({ cloudModel: 'p/m' }), /connection terminated/);
    assert.deepEqual(conversations.preferences(), { autoMultimodalGeneration: false, paidGenerationPolicy: 'forbid', approvalTimeoutMs: 120_000 });
  } finally {
    await service.close();
  }
}));

test('cloud turn: a conversation that cannot be read right now keeps its grant until it can be', () => fixture(async store => {
  const pilot = new FakePilot();
  const turns = sharedTurns();
  setPilotTurnStore(store.directory, turns.replica('replica-a'));
  await cloudService(store, pilot, async ({ service, restart, runtime, grants }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    await service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    const first = pilotInputRequestId(chat.id, 'req-1');
    await until(() => pilot.inputs.has(first), 'Pilot holds the input');
    await restart();
    assert.equal(turns.holds.has(chat.id), false, 'shutting down lets the turn go');

    // The conversation's storage fails for a moment, long after the grant was saved.
    turns.grants.set(chat.id, { ...turns.grants.get(chat.id)!, savedAt: 0 });
    const unreadable = new SuperAgentConversations(store, { pilotStopConfirmMs: 60 });
    (unreadable as any).readChat = async () => { throw new Error('EIO: i/o error, read'); };
    try {
      await unreadable.resumeDetachedPilotTurns(() => runtime);
      assert.equal(unreadable.active.has(chat.id), false);
      assert.deepEqual({ discarded: grants.discarded, revoked: grants.revoked }, { discarded: [], revoked: 0 });
      assert.equal(turns.grants.get(chat.id)?.grant.id, 'grant-1', 'the grant Pilot uses is kept');
    } finally {
      await unreadable.close();
    }

    await service().resumeDetachedPilotTurns(() => runtime);
    assert.deepEqual(grants.adopted, ['grant-1'], 'once the conversation can be read the turn is picked up');
    pilot.emit(reply('1', 'The runner is ready.'));
    pilot.finish(first, 'completed');
    assert.equal((await service().waitForChat(chat.id)).state, 'idle');
  });
}));

test('cloud turn: deleting a conversation whose turn no process follows revokes its kept grant', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, restart, runtime, grants }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    await service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, 'req-1')), 'Pilot holds the input');
    await restart();

    await service().remove(chat.id, runtime.pilotAccess);
    assert.deepEqual(grants.discarded, ['grant-1']);
    assert.equal(await readGrantFile(store, chat.id), null);
  });
}));

test('cloud turn: deleting a conversation without Pilot access keeps its grant for the scan to revoke', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, restart, runtime, grants }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    await service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, 'req-1')), 'Pilot holds the input');
    await restart();

    await service().remove(chat.id);
    assert.deepEqual(grants.discarded, []);
    assert.equal((await readGrantFile(store, chat.id))?.grant.id, 'grant-1', 'the grant stays until it can be revoked');
  });
}));

test('cloud turn: a kept grant this process cannot open is neither replaced nor revoked when the turn is picked up', () => fixture(async store => {
  const pilot = new FakePilot();
  const turns = sharedTurns();
  const replica = turns.replica('replica-a');
  let unreadable = false;
  setPilotTurnStore(store.directory, {
    ...replica,
    readGrant: async chatId => {
      if (unreadable) throw new Error('PILOT_GRANT_UNREADABLE');
      return replica.readGrant(chatId);
    },
  });
  await cloudService(store, pilot, async ({ service, restart, runtime, grants }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    await service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, 'req-1')), 'Pilot holds the input');
    await restart();

    unreadable = true;
    await service().resumePilot(chat.id, runtime);
    await service().resumeDetachedPilotTurns(() => runtime);
    assert.equal(service().active.has(chat.id), false);
    assert.deepEqual({ opened: grants.opened, discarded: grants.discarded, adopted: grants.adopted }, { opened: 1, discarded: [], adopted: [] });
    assert.equal(turns.grants.get(chat.id)?.grant.id, 'grant-1', 'the grant stays for a process that can open it');
  });
}));

test('cloud turn: a replica whose disk does not have the conversation leaves its grant to the replica that does', () => fixture(async storeA => fixture(async storeB => {
  const pilot = new FakePilot();
  const turns = sharedTurns();
  setPilotTurnStore(storeA.directory, turns.replica('replica-a'));
  setPilotTurnStore(storeB.directory, turns.replica('replica-b'));
  await cloudService(storeA, pilot, async ({ service, restart, runtime, grants }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    await service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    const first = pilotInputRequestId(chat.id, 'req-1');
    await until(() => pilot.inputs.has(first), 'Pilot holds the input');
    await restart();
    assert.equal(turns.holds.has(chat.id), false, 'shutting down lets the turn go');

    // Replica B keeps its conversations on its own disk, so it finds the grant but not the conversation.
    const replicaB = new SuperAgentConversations(storeB, { pilotStopConfirmMs: 60 });
    try {
      await replicaB.resumeDetachedPilotTurns(() => runtime);
      assert.equal(replicaB.active.has(chat.id), false);
      assert.deepEqual({ discarded: grants.discarded, revoked: grants.revoked }, { discarded: [], revoked: 0 });
      assert.equal(turns.grants.get(chat.id)?.grant.id, 'grant-1', 'the grant Pilot uses is kept');
    } finally {
      await replicaB.close();
    }

    await service().resumeDetachedPilotTurns(() => runtime);
    assert.deepEqual(grants.adopted, ['grant-1'], 'the replica that has the conversation picks the turn up');
    pilot.emit(reply('1', 'The runner is ready.'));
    pilot.finish(first, 'completed');
    assert.equal((await service().waitForChat(chat.id)).state, 'idle');
  });
})));

test('cloud turn: a turn whose hold another process took before its grant was kept leaves that process\'s grant alone', () => fixture(async store => {
  const pilot = new FakePilot();
  const turns = sharedTurns();
  const replica = turns.replica('replica-a');
  const theirs: StoredPilotGrant = {
    requestId: 'og-turn:other:req-9',
    sessionKey: 'session-b',
    grant: { id: 'grant-b', token: `amr-grant-${'b'.repeat(43)}`, actor: 'actor', workspace: 'workspace', expires: '9999-01-01T00:00:00Z' },
    savedAt: Date.now(),
  };
  setPilotTurnStore(store.directory, {
    ...replica,
    // Another process takes the turn over and keeps its own grant just before this one keeps its grant.
    saveGrant: async (chatId, stored, token) => {
      turns.holds.set(chatId, { holder: 'replica-b#1', heartbeatAt: Date.now() });
      turns.grants.set(chatId, theirs);
      return replica.saveGrant(chatId, stored, token);
    },
  });
  await cloudService(store, pilot, async ({ service, runtime, grants }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    await assert.rejects(service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime), /running in another window/);
    assert.equal(pilot.sent.length, 0, 'nothing is sent');
    assert.equal(turns.grants.get(chat.id)?.grant.id, 'grant-b', 'the grant the other process keeps stays');
    assert.deepEqual(grants.discarded, [], 'the other process\'s grant is not revoked');
    assert.deepEqual({ opened: grants.opened, revoked: grants.revoked }, { opened: 1, revoked: 1 }, 'this turn\'s own grant is revoked once');
  });
}));

test('cloud turn: a turn whose hold another process took while it was being prepared does not start', () => fixture(async store => {
  const pilot = new FakePilot();
  const turns = sharedTurns();
  const replica = turns.replica('replica-a');
  let holds = 0;
  setPilotTurnStore(store.directory, {
    ...replica,
    // The second hold confirms the first just before the turn starts; another process has it by then.
    hold: async (chatId, token) => {
      holds += 1;
      if (holds === 2) turns.holds.set(chatId, { holder: 'replica-b#1', heartbeatAt: Date.now() });
      return replica.hold(chatId, token);
    },
  });
  await cloudService(store, pilot, async ({ service, runtime, grants }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    await assert.rejects(service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime), /running in another window/);
    assert.equal(pilot.sent.length, 0, 'nothing is sent');
    assert.equal(service().active.has(chat.id), false);
    assert.equal(grants.revoked, 0, 'the grant is left to the process that took the turn');
    assert.equal(turns.holds.get(chat.id)?.holder, 'replica-b#1', 'its hold is kept');
  });
}));

test('cloud turn: a Stop that arrives while the hold is confirmed keeps the turn from starting with its revoked grant (OPEND-6671)', () => fixture(async store => {
  const pilot = new FakePilot();
  const turns = sharedTurns();
  const replica = turns.replica('replica-a');
  let holds = 0;
  let stopNow: ((chatId: string) => void) | undefined;
  setPilotTurnStore(store.directory, {
    ...replica,
    // The second hold confirms the first just before the turn starts; Stop arrives while it is confirmed.
    hold: async (chatId, token) => {
      holds += 1;
      const held = await replica.hold(chatId, token);
      if (holds === 2) stopNow?.(chatId);
      return held;
    },
  });
  await cloudService(store, pilot, async ({ service, runtime, grants }) => {
    stopNow = chatId => { void service().stop(chatId).catch(() => {}); };
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    // The send is a queued message going out; it stays queued with its credential when the turn does not start.
    const queuedPilot = (service() as any).queuedPilot as Map<string, unknown>;
    queuedPilot.set('queued-1', { chatId: chat.id, access: runtime.pilotAccess });
    await assert.rejects((service() as any).start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime, { consumeQueuedId: 'queued-1' }));
    assert.equal(queuedPilot.has('queued-1'), true, 'the queued message can still be sent');
    await settle();
    assert.equal(holds >= 2, true);
    assert.deepEqual(pilot.sent, [], 'nothing is sent');
    assert.equal(service().active.has(chat.id), false);
    assert.ok(grants.revoked >= 1, 'the grant is revoked');
  });
}));

test('cloud turn: a send whose preparation outlasts the hold keeps it renewed and starts', () => fixture(async store => {
  const pilot = new FakePilot();
  const turns = sharedTurns();
  setPilotTurnStore(store.directory, turns.replica('replica-a'));
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    let opening!: () => void;
    const opened = new Promise<void>(resolve => { opening = resolve; });
    let preparing = false;
    const slow = {
      ...runtime,
      pilotAccess: {
        ...runtime.pilotAccess,
        open: async () => {
          preparing = true;
          await opened;
          return runtime.pilotAccess.open();
        },
      },
    };
    const started = service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, slow);
    await until(() => preparing, 'the send is waiting for its grant');

    // The heartbeat renews the hold while the send is prepared, so the cleanup of stale grant-less holds leaves it.
    turns.holds.set(chat.id, { holder: 'replica-a#1', heartbeatAt: Date.now() - PILOT_TURN_HOLD_TTL_MS - 1 });
    await (service() as any).renewHolds();
    for (const [id, hold] of turns.holds) {
      if (!turns.grants.has(id) && Date.now() - hold.heartbeatAt > PILOT_TURN_HOLD_TTL_MS) turns.holds.delete(id);
    }
    assert.equal(turns.holds.get(chat.id)?.holder, 'replica-a#1', 'the hold survives the cleanup');

    opening();
    await started;
    await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, 'req-1')), 'Pilot holds the input');
    assert.equal(turns.grants.get(chat.id)?.grant.id, 'grant-1', 'the grant is kept');
  });
}));

test('cloud turn: a turn whose hold cannot be renewed is let go before the hold lapses', () => fixture(async store => {
  const pilot = new FakePilot();
  const turns = sharedTurns();
  const replica = turns.replica('replica-a');
  let failing = false;
  setPilotTurnStore(store.directory, {
    ...replica,
    hold: async (chatId, token) => {
      if (failing) throw new Error('database unreachable');
      return replica.hold(chatId, token);
    },
  });
  await cloudService(store, pilot, async ({ service, runtime, grants }) => {
    const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
    await service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
    await until(() => pilot.inputs.has(pilotInputRequestId(chat.id, 'req-1')), 'Pilot holds the input');
    const active = service().active.get(chat.id)!;
    failing = true;
    await (service() as any).renewHold(chat.id, active);
    assert.ok(service().active.has(chat.id), 'one failed renewal keeps the turn');
    // Last confirmed so long ago that the hold lapses before the next heartbeat.
    (service() as any).holdRenewedAt.set(active, Date.now() - PILOT_TURN_HOLD_TTL_MS + 15_000);
    await (service() as any).renewHold(chat.id, active);
    assert.equal(service().active.has(chat.id), false, 'the turn is let go before its hold lapses');
    assert.deepEqual({ revoked: grants.revoked, cancels: pilot.cancels }, { revoked: 0, cancels: 0 });
  });
}));

test('cloud turn: the configured turn limit stops the turn and the conversation records that limit', () => fixture(async store => {
  resetMetricsForTests();
  const pilot = new FakePilot();
  setPilotTurnLimitMs(200);
  try {
    await cloudService(store, pilot, async ({ service, runtime }) => {
      const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
      await service().start(chat.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
      const done = await service().waitForChat(chat.id);
      assert.equal(done.errorCode, 'TIMEOUT', done.error);
      assert.equal(done.turnLimitReached, true);
      assert.equal(done.turnLimitMs, 200);
      assert.deepEqual(await turnSamples(), [['timeout', 'turn_limit', 1]]);
      assert.equal(pilot.inputs.get(pilotInputRequestId(chat.id, 'req-1'))?.state, 'cancelled');
    });
  } finally {
    setPilotTurnLimitMs(undefined);
  }
}));

test('picking a turn up: the configured limit counts from the turn\'s original start', () => fixture(async store => {
  const pilot = new FakePilot();
  const limitMs = 60 * 60_000;
  setPilotTurnLimitMs(limitMs);
  try {
    await cloudService(store, pilot, async ({ service, restart, runtime }) => {
      const startedMinutesAgo = async (id: string, minutes: number) => {
        const file = await service().file(id);
        const saved = JSON.parse(await readFile(file, 'utf8')) as SuperAgentChat;
        saved.remote!.activeInput!.startedAt = Date.now() - minutes * 60_000;
        await writeFile(file, JSON.stringify(saved, null, 2));
      };

      // Past the former 30-minute limit but within the configured one: the picked-up turn keeps running.
      const within = await service().create({ engine: 'codex', permissionMode: 'on-request' });
      await service().start(within.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
      await until(() => pilot.inputs.has(pilotInputRequestId(within.id, 'req-1')), 'Pilot holds the input');
      await restart();
      await startedMinutesAgo(within.id, 31);
      await service().resumePilot(within.id, runtime);
      await until(() => service().active.has(within.id), 'the turn is picked up');
      await settle();
      assert.equal((await service().get(within.id)).state, 'running');
      pilot.finish(pilotInputRequestId(within.id, 'req-1'), 'completed');
      assert.equal((await service().waitForChat(within.id)).state, 'idle');

      // Past the configured limit: the picked-up turn is stopped at once.
      const past = await service().create({ engine: 'codex', permissionMode: 'on-request' });
      await service().start(past.id, { requestId: 'req-1', text: 'Make a runner' }, runtime);
      await until(() => pilot.inputs.has(pilotInputRequestId(past.id, 'req-1')), 'Pilot holds the input');
      await restart();
      await startedMinutesAgo(past.id, 61);
      await service().resumePilot(past.id, runtime);
      const stopped = await service().waitForChat(past.id);
      assert.equal(stopped.errorCode, 'TIMEOUT', stopped.error);
      assert.equal(stopped.turnLimitReached, true);
      assert.equal(stopped.turnLimitMs, limitMs);
    });
  } finally {
    setPilotTurnLimitMs(undefined);
  }
}));

test('a text-only interactive TV launch reaches Pilot without a clarification lock', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const chat = await service().create({ title: 'Mystery' });
    const requestId = 'interactive-launch';
    await service().start(chat.id, {
      requestId, text: 'A mystery', mode: 'tv', hiddenInstructions: tvInteractiveHandoff(),
      interactionTrack: 'creative-align', supportsChoiceCard: true,
    }, runtime);
    const id = pilotInputRequestId(chat.id, requestId);
    await until(() => pilot.inputs.has(id), 'Pilot received the interactive launch');
    pilot.emit(reply('1', 'Ready'));
    pilot.finish(id, 'completed');
    const done = await service().waitForChat(chat.id);
    const user = done.messages.find(message => message.role === 'user');
    assert.equal(user?.interactionTrack, 'creative-align');
    assert.equal(user?.supportsChoiceCard, true);
    assert.match(pilot.texts[0], /<default_options>.*<option key="tvScenario">interactive-drama<[/]option>.*<[/]default_options>/s);
    assert.doesNotMatch(pilot.texts[0], /<opendesign_tv_interactive>|adapt_drama|choiceTrigger/);
    assert.doesNotMatch(pilot.texts[0], /<clarification>|<opendesign_tv_adaptation>/);
  });
}));

test('ordinary TV cannot opt into choice cards with client flags alone', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const chat = await service().create({ title: 'Mystery' });
    const requestId = 'ordinary-tv';
    await service().start(chat.id, {
      requestId, text: 'A mystery', mode: 'tv', interactionTrack: 'creative-align', supportsChoiceCard: true,
    }, runtime);
    const id = pilotInputRequestId(chat.id, requestId);
    await until(() => pilot.inputs.has(id), 'Pilot received the ordinary TV launch');
    pilot.emit(reply('1', 'Ready'));
    pilot.finish(id, 'completed');
    const done = await service().waitForChat(chat.id);
    const user = done.messages.find(message => message.role === 'user');
    assert.equal(user?.interactionTrack, 'direct');
    assert.equal(user?.supportsChoiceCard, false);
    assert.match(pilot.texts[0], /<clarification>forbid<\/clarification>/);
  });
}));

test('TV adaptation carries only the selected source, direction and revision into genuine Pilot input', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const chat = await service().create({ title: '改编短剧' });
    const ids = { analysisId: 'adapt-1', runId: 'run-1' };
    const digest = 'f'.repeat(64);
    const turns = [
      ['帮我改编这个短剧', tvAdaptationHandoff({ blobSha256: digest }), digest],
      ['帮我按 16:9 横屏改编这个故事', tvAdaptationHandoff(undefined, '16:9'), '"aspectRatio":"16:9"'],
      ['从女主的视角写', tvAdaptationSelection({ subAction: 'draft_script', ...ids, suggestionId: 'dir-2' }), '"suggestionId":"dir-2"'],
      ['建画布看看报价', tvAdaptationSelection({ subAction: 'build_workflow', ...ids, expectedDraftRevision: 3 }), '"expectedDraftRevision":3'],
      ['继续上次的改编', tvAdaptationHandoff(ids), '"subAction":"get"'],
      ['查看历史', tvAdaptationHandoff({ list: true }), '"subAction":"list"'],
      ['此处不应透传', 'tv:adapt_drama:v1 {"subAction":"stage_produce","quoteId":"untrusted-marker"}', ''],
    ];
    for (const [i, [text, hiddenInstructions, marker]] of turns.entries()) {
      const requestId = 'tv-launch-' + i;
      await service().start(chat.id, { requestId, text, hiddenInstructions, mode: 'tv', interactionTrack: 'direct' }, runtime);
      const id = pilotInputRequestId(chat.id, requestId);
      await until(() => pilot.inputs.has(id), 'Pilot received the adaptation selection');
      const input = pilot.texts[i];
      assert.ok(input.includes(text));
      assert.doesNotMatch(input, /untrusted-marker|tv:adapt_drama:v1/);
      if (marker) {
        assert.match(input, /<opendesign_tv_adaptation>/);
        assert.ok(input.includes(marker), marker);
      } else assert.doesNotMatch(input, /<opendesign_tv_adaptation>/);
      if (i > 0) assert.equal(input.includes(digest), false);
      pilot.emit(reply(String(i + 1), '收到'));
      pilot.finish(id, 'completed');
      const done = await service().waitForChat(chat.id);
      assert.equal(done.state, 'idle', done.error);
      assert.equal(done.messages.filter(msg => msg.role === 'user').at(-1)?.text, text);
    }
  });
}));

test('standalone TapTap publishing mounts the owned Shelf game and preserves its pinned preview after the turn', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const id = 'space-game';
    const dir = path.join(store.directory, 'games', id);
    await mkdir(dir, { recursive: true });
    const key = '1'.repeat(64);
    const game = { id, title: 'Space Game', description: 'Fly home', source: 'mine', status: 'ready',
      shelfProjectId: 'owned-shelf', shelfRevision: '17', shelfRemixReceiptKey: key };
    await writeFile(path.join(dir, 'game.json'), JSON.stringify(game));
    await writeFile(path.join(dir, '..', `.remix-${key}.json`), JSON.stringify({
      fingerprint: key, gameId: id, shelfRequestId: 'create-space-game', result: { game },
    }));
    const url = '/motion-api/games/space-game/play/index.html?revision=17';
    const artifact = { id: 'preview-game', kind: 'game-project' as const, projectId: id, url, title: 'Space Game' };
    const chat = await service().create({ title: artifact.title, initialArtifact: artifact });
    const text = 'Publish Space Game to TapTap';
    await service().start(chat.id, { requestId: 'publish', text, hiddenInstructions: 'local-only-marker',
      attachments: [{ id, title: artifact.title, kind: 'game-project', publishTarget: 'taptap', versionId: '17' }],
    }, { ...runtime, origin: 'https://studio.example' });
    const requestId = pilotInputRequestId(chat.id, 'publish');
    await until(() => pilot.inputs.has(requestId), 'Pilot received the TapTap turn');
    assert.deepEqual((pilot.sessionConfig as { projects: unknown }).projects, [{ shelfProjectId: 'owned-shelf', name: id, access: 'rw' }]);
    assert.match(pilot.texts[0], /<title>Space Game<\/title>/);
    for (const resource of ['files', 'export', 'play/']) {
      assert.ok(pilot.texts[0].includes('https://studio.example/motion-api/games/space-game/' + resource + '?revision=17'));
    }
    assert.match(pilot.texts[0], /exact blocker.*Download H5 package.*Download store art.*Never claim upload success/s);
    assert.match(pilot.texts[0], /three distinct gameplay screenshots/);
    assert.match(pilot.texts[0], /user-provided recording of the selected revision.*15 seconds/);
    assert.doesNotMatch(pilot.texts[0], /local-only-marker/);
    pilot.emit(reply('1', 'The sandbox could not reach TapTap.'));
    pilot.finish(requestId, 'completed');
    const done = await service().waitForChat(chat.id);
    assert.equal(done.state, 'idle', done.error);
    assert.equal(done.remote?.session?.gameId, id);
    assert.equal(done.activeArtifactId, artifact.id);
    assert.deepEqual(done.artifacts.map(item => item.url), [url]);
    assert.deepEqual(done.messages.map(item => item.text), [text, 'The sandbox could not reach TapTap.']);
  });
}));

test('a completed cloud turn delivers every edited game of the conversation at the revision Pilot committed', t => fixture(async store => {
  const turns = trackPilotTurns(t, store.directory);
  const pilot = new FakePilot();
  const listed: Array<[string, string | undefined]> = [];
  setGameShelfForTesting({
    async list(request: { projectId: string; revision?: string }) {
      listed.push([request.projectId, request.revision]);
      const entries = [{ kind: 'file', path: 'index.html', size: 1, etag: request.projectId }];
      if (request.revision === 'poster') entries.push({ kind: 'file', path: 'assets/poster.png', size: 12, etag: 'poster' });
      return { revision: request.revision ?? 'latest', entries };
    },
  } as unknown as ShelfClient);
  t.after(() => setGameShelfForTesting(undefined));
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const games = gameProjectsFor(store.directory);
    for (const id of ['game-a', 'game-b', 'game-c']) {
      await mkdir(path.join(store.directory, 'games', id), { recursive: true });
      await writeFile(path.join(store.directory, 'games', id, 'game.json'), JSON.stringify({ id, title: id, source: 'mine', status: 'draft' }));
    }
    let posterTurn = false;
    t.mock.method(games, 'shelfProject', async (id: string) => ({
      projectId: `shelf-${id}`,
      ...(posterTurn ? { filesDigest: shelfFilesDigest([{ path: 'index.html', size: 1, etag: `shelf-${id}` }]) } : {}),
    }));
    const get = games.get.bind(games);
    t.mock.method(games, 'get', async (id: string) => ({
      ...await get(id), shelfProjectId: `shelf-${id}`, shelfRevision: 'starter', status: 'ready',
    }));
    const recorded: Array<[string, string]> = [];
    t.mock.method(games, 'recordShelfDelivery', async (id: string, _digest: string, _playable: boolean, revision: string) => {
      recorded.push([id, revision]);
      return { title: id };
    });
    const chat = await service().create({ title: 'Games' });
    const projects = chatProjectStoreFor(store.directory);
    await projects.add(chat.id, { studio: 'game', projectId: 'game-b', shelfProjectId: 'shelf-game-b', access: 'rw' });
    await projects.add(chat.id, { studio: 'game', projectId: 'game-c', shelfProjectId: 'shelf-game-c', access: 'ro' });
    await service().start(chat.id, { requestId: 'edit', text: 'Edit both', attachments: [{ id: 'game-a', kind: 'game-project', title: 'A' }] }, runtime);
    const requestId = pilotInputRequestId(chat.id, 'edit');
    await until(() => pilot.inputs.has(requestId), 'Pilot received the turn');
    assert.deepEqual((pilot.sessionConfig as { projects: unknown }).projects, [
      { shelfProjectId: 'shelf-game-b', name: 'game-b', access: 'rw' },
      { shelfProjectId: 'shelf-game-c', name: 'game-c', access: 'ro' },
      { shelfProjectId: 'shelf-game-a', name: 'game-a', access: 'rw' },
    ]);
    pilot.emit(reply('1', 'Done.'));
    pilot.finish(requestId, 'completed', null, { 'shelf-game-a': 'ra', 'shelf-game-b': 'rb', 'shelf-game-c': 'rc' });
    const done = await service().waitForChat(chat.id);
    assert.equal(done.state, 'idle', done.error);
    assert.deepEqual(recorded, [['game-a', 'ra'], ['game-b', 'rb']]);
    assert.deepEqual(listed, [['shelf-game-a', 'ra'], ['shelf-game-b', 'rb']]);
    assert.deepEqual(turns.map(turn => turn.savedDelivery?.kinds), [['game']], 'two committed ready games count as one kind');

    await service().start(chat.id, { requestId: 'again', text: 'Show them again' }, runtime);
    const again = pilotInputRequestId(chat.id, 'again');
    await until(() => pilot.inputs.has(again), 'Pilot received the next turn');
    pilot.emit(reply('2', 'Done.'));
    pilot.finish(again, 'completed', null, { 'shelf-game-a': 'ra', 'shelf-game-b': 'starter' });
    await service().waitForChat(chat.id);
    assert.deepEqual(turns[1].savedDelivery?.kinds, [], 'an old revision and a starter are not new games');
    posterTurn = true;
    await service().start(chat.id, { requestId: 'poster', text: 'Create a poster for B',
      attachments: [{ id: 'game-a', kind: 'game-project', title: 'A' }] }, runtime);
    const poster = pilotInputRequestId(chat.id, 'poster');
    await until(() => pilot.inputs.has(poster), 'Pilot received the poster turn');
    const active = service().active.get(chat.id)!;
    assert.equal(active.chat.remote?.session?.gameId, 'game-a');
    active.chat.artifacts = active.chat.artifacts.filter(card => card.projectId !== 'game-b');
    const { submit, finish } = pilotMediaTurn(pilot);
    submit('non-active', 'deliverable', { state: 'completed', path: '/workspace/projects/game-b/assets/poster.png',
      projectPath: 'assets/poster.png', bytes: 12 });
    finish(poster, { 'shelf-game-b': 'poster' });
    const result = await service().waitForChat(chat.id);
    assert.deepEqual(turns.at(-1)?.savedDelivery?.kinds, ['image']);
    assert.ok(result.artifacts.some(card => card.projectId === 'game-b' && card.url?.startsWith('/motion-api/games/game-b/play/assets/poster.png')));
    assert.equal(result.remote?.session?.gameId, 'game-a');
  });
}));

function publishTurn(target: SuperAgentResourceAttachment['publishTarget'], action: SuperAgentResourceAttachment['publishAction']) {
  const attachment: SuperAgentResourceAttachment = { id: 'space-game', title: 'Space Game', kind: 'game-project',
    versionId: '17', publishTarget: target, publishAction: action, publishChecks: ['Entry', 'browser-only-marker'] };
  const setup = turnSetup(chatRecord({ messages: [{ id: 'user-1', role: 'user', text: 'Help with this package', createdAt: 1, attachments: [attachment] }] }));
  setup.deps.sessions.ensureSession = async () => ({ sessionId: 's-1', fresh: true, game: { gameId: 'space-game', shelfProjectId: 'owned-shelf' }, projects: [] });
  setup.deps.readGame = async () => ({ title: 'Space Game', description: '', remixOf: null, genre: 'casual', style: 'pixel', setting: 'space', status: 'ready', updatedAt: '2026-12-07' });
  setup.deps.appOrigin = 'https://studio.example';
  setup.deps.readPublishRevision = async id => { assert.equal(id, 'owned-shelf'); return '17'; };
  const send = () => runPilotTurn({ chat: setup.chat, turnUserMessageId: 'user-1' }, { ...input, hiddenInstructions: 'browser-only-marker' }, setup.deps);
  return { ...setup, send, attachment };
}

for (const [target, guide, manual] of [
  ['crazygames', 'crazygames', 'Developer Portal'], ['xiaohongshu', 'xiaohongshu-minitool', 'Builder Hub'],
  ['openpaas', 'openpaas-runtime3', 'HelloPinK'], ['playgama', 'playgama', 'Playgama QA Tool'],
] as const) {
  test(`Pilot receives server-owned ${target} repair guidance for the selected game and revision`, async () => {
    const { pilot, send } = publishTurn(target, 'fix');
    const pending = send();
    await until(() => pilot.inputs.has(sendId), 'Pilot received the repair');
    assert.ok(pilot.texts[0].includes(`Use the publish Skill reference references/${guide}.md`));
    assert.match(pilot.texts[0], /<opendesign_publish_context>\n[^]*\n<\/opendesign_publish_context>/);
    assert.ok(pilot.texts[0].includes(manual));
    assert.match(pilot.texts[0], /space-game\/play\/\?revision=17/);
    assert.match(pilot.texts[0], /Studio flagged these checks: Entry/);
    assert.doesNotMatch(pilot.texts[0], /browser-only-marker|opendesign_file_write|opendesign_catalog/);
    pilot.finish(sendId, 'completed');
    assert.equal((await pending).state, 'idle');
  });
}

test('CrazyGames help can inspect a historical build while SDK edits require its current mount', async () => {
  for (const action of ['guide', 'sdk'] as const) {
    const { pilot, send, deps } = publishTurn('crazygames', action);
    if (action === 'guide') deps.readPublishRevision = async () => '18';
    const pending = send();
    await until(() => pilot.inputs.has(sendId), 'Pilot received the panel action');
    assert.ok(pilot.texts[0].includes(action === 'guide' ? 'Keep the game files as they are' : 'SDK.init()'));
    pilot.finish(sendId, 'completed');
    assert.equal((await pending).state, 'idle');
  }
});

test('a wrong game, stale revision or unsupported channel action never reaches Pilot', async () => {
  for (const invalid of ['game', 'revision', 'action', 'bound game'] as const) {
    const { attachment, pilot, send, deps, chat } = publishTurn('playgama', 'fix');
    if (invalid === 'game') attachment.id = 'other';
    if (invalid === 'revision') deps.readPublishRevision = async () => '18';
    if (invalid === 'action') attachment.publishAction = 'sdk';
    if (invalid === 'bound game') chat.remote = { session: { gameId: 'other' } as NonNullable<SuperAgentChat['remote']>['session'] };
    assert.equal((await send()).state, 'failed');
    assert.equal(pilot.texts.length, 0);
  }
});

test('Round 3 Fix 2: recordFeedback fails closed when chatId is missing or unreadable in cloud tracking mode', () => fixture(async store => {
  const feedbackCalls: Array<Record<string, unknown>> = [];
  const hooks: CloudTrackingBridgeHooks = {
    onWorkCreated: () => {},
    onWorkUsableReached: async () => {},
    onTurnStarted: async () => ({ isWorkUsableBeforeTurn: false }),
    onTurnFinished: () => {},
    onFeedbackSubmitted: (_actor, event) => {
      feedbackCalls.push(event as unknown as Record<string, unknown>);
    },
  };
  const actor: CloudTrackingBridgeActor = {
    accountId: 'acct_fb_missing_chat',
    externalWorkspaceId: 'ws_ext_fb_missing',
    workspaceType: 'personal',
    email: 'missing@example.test',
  };
  installCloudTrackingBridgeHooks(hooks);
  const service = new SuperAgentConversations(store);
  try {
    await runWithCloudTrackingActor(actor, store.directory, async () => {
      await assert.rejects(
        () => service.recordFeedback({ chatId: 'nonexistent-chat-id', turnId: 'turn-1', rating: 'negative' }),
      );
      await assert.rejects(
        () => service.recordFeedback({ turnId: 'turn-1', rating: 'negative' }),
        /Chat not found/,
      );
      // Round 4 Fix 2: existing chat with unknown turnId must reject instead of writing unverified feedback.
      const existingChat = await service.create({ engine: 'codex', permissionMode: 'on-request' });
      await assert.rejects(
        () => service.recordFeedback({ chatId: existingChat.id, turnId: 'forged-unknown-turn-id', rating: 'negative' }),
        /Turn not found in chat/,
      );
    });
    assert.equal(feedbackCalls.length, 0, 'Failed chat/turn verification must emit 0 feedback_submitted events');
  } finally {
    await service.close();
    installCloudTrackingBridgeHooks(null);
    clearCloudTrackingActorCacheForTests();
  }
}));

test('Round 3 Fix 6: background Pilot restart recovery restores tracking actor identity and emits turn_finished', () => fixture(async store => {
  const pilot = new FakePilot();
  const finishedTurns: Array<{ actor: CloudTrackingBridgeActor; turnId: string; outcome: string; isPilot?: boolean }> = [];
  const hooks: CloudTrackingBridgeHooks = {
    onWorkCreated: () => {},
    onWorkUsableReached: async () => {},
    onTurnStarted: async () => ({ isWorkUsableBeforeTurn: false }),
    onTurnFinished: (actor, event) => {
      finishedTurns.push({ actor, turnId: event.turnId, outcome: event.outcome, isPilot: event.isPilot });
    },
    onFeedbackSubmitted: () => {},
  };
  const recoveredActor: CloudTrackingBridgeActor = {
    accountId: 'acct_restart_recovery_1',
    externalWorkspaceId: 'ws_ext_restart_recovery_1',
    workspaceType: 'team',
    email: 'restart@example.test',
    caller: 'user',
  };

  installCloudTrackingBridgeHooks(hooks);
  try {
    await cloudService(store, pilot, async ({ service, restart, runtime }) => {
      const chat = await service().create({ engine: 'codex', permissionMode: 'on-request' });
      await runWithCloudTrackingActor(recoveredActor, store.directory, () =>
        service().start(chat.id, { requestId: 'req-recover-1', text: 'Build a puzzle game' }, runtime));
      const first = pilotInputRequestId(chat.id, 'req-recover-1');
      await until(() => pilot.inputs.has(first), 'Pilot holds the input before restart');

      // Simulate cold process restart: recreate service and clear in-memory actorByDir cache.
      await restart();
      clearCloudTrackingActorCacheForTests();

      // Simulate cloud-bridge background scan resolving owner tracking identity before resuming detached Pilot turns.
      rememberCloudTrackingActorForDir(store.directory, recoveredActor);
      await runWithCloudTrackingActor(recoveredActor, store.directory, () =>
        service().resumeDetachedPilotTurns(() => runtime));
      assert.ok(service().active.has(chat.id));

      pilot.emit(reply('1', 'Puzzle game is complete.'));
      pilot.finish(first, 'completed');
      assert.equal((await service().waitForChat(chat.id)).state, 'idle');

      assert.equal(finishedTurns.length, 1, 'Recovered Pilot turn must emit turn_finished after restart');
      assert.equal(finishedTurns[0]!.actor.accountId, 'acct_restart_recovery_1');
      assert.equal(finishedTurns[0]!.actor.externalWorkspaceId, 'ws_ext_restart_recovery_1');
      assert.equal(finishedTurns[0]!.turnId, first);
      assert.equal(finishedTurns[0]!.outcome, 'success');
      assert.equal(finishedTurns[0]!.isPilot, true);
    });
  } finally {
    installCloudTrackingBridgeHooks(null);
    clearCloudTrackingActorCacheForTests();
  }
}));

const CLUSTER_TEST_OWNER = {
  workspaceId: '00000000-0000-4000-8000-0000000000a1',
  userId: '00000000-0000-4000-8000-0000000000b1',
};

function closeableStreamRecorder() {
  const frames: { id?: string; event: string; data: string }[] = [];
  const listeners = new Map<string, Array<() => void>>();
  const res = {
    destroyed: false,
    writableLength: 0,
    writeHead() { return res; },
    write(chunk: string) {
      const fields = Object.fromEntries(
        chunk.trim().split('\n').map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 2)]),
      );
      if (fields.event === 'ping') return true;
      frames.push({ ...(fields.id ? { id: fields.id } : {}), event: fields.event, data: fields.data });
      return true;
    },
    once(event: string, fn: () => void) {
      const list = listeners.get(event) ?? [];
      list.push(fn);
      listeners.set(event, list);
      return res;
    },
    end() {
      if (res.destroyed) return;
      res.destroyed = true;
      for (const fn of listeners.get('close') ?? []) fn();
    },
  };
  return { res, frames };
}

function foldStreamFrames(frames: ReadonlyArray<{ id?: string; event: string; data: string }>): SuperAgentChat {
  assert.ok(frames.length > 0, 'expected at least one SSE frame');
  let shown = JSON.parse(frames[0].data) as SuperAgentChat;
  let eventId = frames[0].id ?? '';
  for (const frame of frames.slice(1)) {
    if (frame.event === 'chat') {
      shown = JSON.parse(frame.data) as SuperAgentChat;
    } else {
      assert.equal(frame.event, 'chat-patch');
      const patch = JSON.parse(frame.data) as SuperAgentChatPatch;
      assert.equal(patch.base, eventId, 'every chat-patch follows the preceding eventId');
      const patched = applyChatPatch(shown, patch);
      assert.ok(patched, 'applyChatPatch succeeded without diverging from mirror base');
      shown = patched;
    }
    eventId = frame.id ?? eventId;
  }
  return shown;
}

async function withTwoCloudPods(
  storeA: any,
  storeB: any,
  pilot: FakePilot,
  run: (ctx: {
    replicaA: SuperAgentConversations;
    replicaB: SuperAgentConversations;
    clusterA: ReturnType<ReturnType<typeof createMemorySuperAgentClusterHub>['replica']>;
    clusterB: ReturnType<ReturnType<typeof createMemorySuperAgentClusterHub>['replica']>;
    hub: ReturnType<typeof createMemorySuperAgentClusterHub>;
    turns: ReturnType<typeof sharedTurns>;
    conversations: ReturnType<typeof sharedConversations>;
    runtimeFor: (sessionKey: string) => any;
    grants: PilotGrants & { openedSessions: string[]; adoptedSessions: string[] };
  }) => Promise<void>,
  options: SuperAgentConversations['options'] = {},
) {
  const savedEnv = { ...process.env };
  process.env.APP_DEPLOYMENT_MODE = 'cloud';
  const turns = sharedTurns();
  const conversations = sharedConversations(chatId => turns.holds.get(chatId)?.holder);
  const hub = createMemorySuperAgentClusterHub();
  const clusterA = hub.replica('replica-a');
  const clusterB = hub.replica('replica-b');

  const grants = {
    opened: 0,
    revoked: 0,
    released: 0,
    adopted: [] as string[],
    discarded: [] as string[],
    signedOut: false,
    openedSessions: [] as string[],
    adoptedSessions: [] as string[],
  };
  const lease = (grant: AmrPilotGrant) => ({
    client: pilot as any,
    grant,
    revoke: async () => { grants.revoked += 1; },
    release: () => { grants.released += 1; },
  });
  const accessFor = (sessionKey: string): PilotAccess => ({
    sessionKey,
    open: async () => {
      if (grants.signedOut) throw new CloudTurnError(401, 'AMR_SESSION_REQUIRED', 'Sign in again to use cloud models.');
      grants.opened += 1;
      grants.openedSessions.push(sessionKey);
      return lease(testGrant(`grant-${grants.opened}`));
    },
    adopt: async grant => {
      if (grants.signedOut) throw new CloudTurnError(401, 'AMR_SESSION_REQUIRED', 'Sign in again to use cloud models.');
      grants.adopted.push(grant.id);
      grants.adoptedSessions.push(sessionKey);
      return lease(grant);
    },
    discard: async grant => { grants.discarded.push(grant.id); },
  });
  const runtimeFor = (sessionKey: string) => ({
    origin: 'http://127.0.0.1:4173',
    phase1: () => { throw new Error('not used'); },
    pilotAccess: accessFor(sessionKey),
  });

  setPilotTurnStore(storeA.directory, turns.replica('replica-a'));
  setConversationStores(storeA.directory, conversations.replica('replica-a'));
  setSuperAgentCluster(storeA.directory, clusterA.forOwner(CLUSTER_TEST_OWNER));
  setSuperAgentPilotAccessResolver(storeA.directory, accessFor);

  setPilotTurnStore(storeB.directory, turns.replica('replica-b'));
  setConversationStores(storeB.directory, conversations.replica('replica-b'));
  setSuperAgentCluster(storeB.directory, clusterB.forOwner(CLUSTER_TEST_OWNER));
  setSuperAgentPilotAccessResolver(storeB.directory, accessFor);

  const replicaA = new SuperAgentConversations(storeA, { pilotStopConfirmMs: 60, ...options });
  const replicaB = new SuperAgentConversations(storeB, { pilotStopConfirmMs: 60, ...options });
  try {
    await run({ replicaA, replicaB, clusterA, clusterB, hub, turns, conversations, runtimeFor, grants });
  } finally {
    await replicaA.close();
    await replicaB.close();
    await clusterA.close();
    await clusterB.close();
    process.env = savedEnv;
  }
}

test('multi-replica (OPEND-6159): single Pilot stream, live cross-replica SSE chat-patch streaming, and mid-turn subscriber resync across isolated pod directories', () =>
  fixture(async storeA => fixture(async storeB => {
    const pilot = new FakePilot();
    await withTwoCloudPods(storeA, storeB, pilot, async ({ replicaA, replicaB, runtimeFor }) => {
      const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });

      // Browser 1 connects to Replica B's SSE endpoint before Replica A even starts the turn.
      const subBefore = closeableStreamRecorder();
      await replicaB.subscribe(chat.id, subBefore.res as any);

      await replicaA.start(chat.id, { requestId: 'req-1', text: 'Build a space shooter' }, runtimeFor('sess-a'));
      const firstReq = pilotInputRequestId(chat.id, 'req-1');
      await until(() => pilot.inputs.has(firstReq), 'Pilot holds the turn on Replica A');

      // Concurrent reads on Replica B see the running turn without starting a second Pilot stream.
      assert.equal((await replicaB.get(chat.id)).state, 'running');
      assert.equal(replicaB.active.has(chat.id), false);
      assert.equal(pilot.streamsFrom.length, 1, 'only Replica A opens a Pilot event stream');

      const startedEmitAt = Date.now();
      pilot.emit(reply('1', 'Stage 1 ready.'));
      await until(
        () => subBefore.frames.some(frame => frame.event === 'chat-patch' && frame.data.includes('Stage 1 ready.')),
        'Replica B streams incremental chat-patch from Replica A immediately over Redis Pub/Sub',
      );
      assert.ok(Date.now() - startedEmitAt < 800, 'cross-replica SSE arrives live without waiting for 1s DB polling');

      // Browser 2 joins Replica B mid-turn while the turn is running on Replica A.
      const subMidTurn = closeableStreamRecorder();
      await replicaB.subscribe(chat.id, subMidTurn.res as any);

      pilot.emit(reply('2', 'Boss ship spawned.'));
      await until(
        () => subMidTurn.frames.some(frame => frame.event === 'chat-patch' && frame.data.includes('Boss ship spawned.')),
        'Mid-turn subscriber on Replica B syncs snapshot and receives subsequent chat-patch deltas',
      );

      pilot.finish(firstReq, 'completed');
      const doneOnA = await replicaA.waitForChat(chat.id);
      assert.equal(doneOnA.state, 'idle');
      await until(
        () => foldStreamFrames(subBefore.frames).state === 'idle' && foldStreamFrames(subMidTurn.frames).state === 'idle',
        'Both Replica B SSE subscribers fold cleanly to the final idle state',
      );

      const expectedB = await replicaB.get(chat.id);
      for (const recorder of [subBefore, subMidTurn]) {
        const folded = foldStreamFrames(recorder.frames);
        assert.equal(folded.state, 'idle');
        assert.deepEqual(
          folded.messages.map(m => m.text),
          expectedB.messages.map(m => m.text),
        );
      }
      assert.equal(pilot.streamsFrom.length, 1, 'still only a single Pilot stream across the entire turn');

      subBefore.res.end();
      subMidTurn.res.end();
      assert.equal((replicaB as any).remoteMirrors.size, 0, 'closing all local SSE listeners releases the Redis stream subscription');
    });
  })));

test('multi-replica (OPEND-6672): a subscriber that joined while idle learns how the turn ended after the holder\'s packets stop', () =>
  fixture(async storeA => fixture(async storeB => {
    const pilot = new FakePilot();
    await withTwoCloudPods(storeA, storeB, pilot, async ({ replicaA, replicaB, runtimeFor }) => {
      const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
      // The browser subscribes on Replica B while the conversation is idle.
      const sub = closeableStreamRecorder();
      await replicaB.subscribe(chat.id, sub.res as any);

      await replicaA.start(chat.id, { requestId: 'req-1', text: 'Build a maze' }, runtimeFor('sess-a'));
      const req = pilotInputRequestId(chat.id, 'req-1');
      await until(() => pilot.inputs.has(req), 'Replica A holds the turn');
      pilot.emit(reply('1', 'Maze ready.'));
      await until(
        () => foldStreamFrames(sub.frames).state === 'running' && sub.frames.some(frame => frame.data.includes('Maze ready.')),
        'Replica B mirrors the running turn',
      );

      // The Redis subscription drops: Replica A's later packets, including the final one, never reach Replica B.
      const mirror = (replicaB as any).remoteMirrors.get(chat.id);
      await (await mirror.unsubscribePromise)();
      pilot.finish(req, 'completed');
      assert.equal((await replicaA.waitForChat(chat.id)).state, 'idle');

      await until(
        () => foldStreamFrames(sub.frames).state === 'idle',
        'Replica B reads the finished turn from the stored conversation instead of showing it running forever',
      );
      sub.res.end();
    }, { clusterReconcileMs: 100 });
  })));

test('multi-replica (OPEND-6672): after the Pub/Sub connection comes back, a subscriber that missed a whole turn reads it from storage', () =>
  fixture(async storeA => fixture(async storeB => {
    const pilot = new FakePilot();
    await withTwoCloudPods(storeA, storeB, pilot, async ({ replicaA, replicaB, hub, runtimeFor }) => {
      const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
      const sub = closeableStreamRecorder();
      await replicaB.subscribe(chat.id, sub.res as any);

      // Replica B loses its Pub/Sub connection before Replica A publishes anything for this turn.
      const mirror = (replicaB as any).remoteMirrors.get(chat.id);
      await (await mirror.unsubscribePromise)();
      await replicaA.start(chat.id, { requestId: 'req-1', text: 'Build a maze' }, runtimeFor('sess-a'));
      const req = pilotInputRequestId(chat.id, 'req-1');
      await until(() => pilot.inputs.has(req), 'Replica A holds the turn');
      pilot.emit(reply('1', 'Maze ready.'));
      pilot.finish(req, 'completed');
      assert.equal((await replicaA.waitForChat(chat.id)).state, 'idle');
      await delay(300);
      assert.ok(!sub.frames.some(frame => frame.data.includes('Maze ready.')), 'nothing reached Replica B while disconnected');

      hub.reconnect();
      await until(
        () => foldStreamFrames(sub.frames).messages.some(message => message.text.includes('Maze ready.')),
        'Replica B shows the turn it missed once the connection is back',
      );
      assert.equal(foldStreamFrames(sub.frames).state, 'idle');
      sub.res.end();
    }, { clusterReconcileMs: 100 });
  })));

test('multi-replica (OPEND-6672): a browser that leaves while the conversation is read leaves no subscription behind', () =>
  fixture(async storeA => fixture(async storeB => {
    const pilot = new FakePilot();
    await withTwoCloudPods(storeA, storeB, pilot, async ({ replicaA, replicaB }) => {
      const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
      const sub = closeableStreamRecorder();
      const subscribed = replicaB.subscribe(chat.id, sub.res as any);
      sub.res.end();
      await subscribed;
      assert.equal(sub.frames.length, 0);
      assert.equal((replicaB as any).listeners.has(chat.id), false);
      assert.equal((replicaB as any).remoteReconcilers.has(chat.id), false);
      assert.equal((replicaB as any).remoteMirrors.has(chat.id), false);
    });
  })));

test('multi-replica (OPEND-6159): 20 mid-turn queued messages across replicas lose zero items and auto-drain with cross-replica session keys', () =>
  fixture(async storeA => fixture(async storeB => {
    const pilot = new FakePilot();
    await withTwoCloudPods(storeA, storeB, pilot, async ({ replicaA, replicaB, runtimeFor, grants }) => {
      const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
      await replicaA.start(chat.id, { requestId: 'req-0', text: 'Initial prompt' }, runtimeFor('sess-pod-a'));
      const req0 = pilotInputRequestId(chat.id, 'req-0');
      await until(() => pilot.inputs.has(req0), 'Turn 0 running on Replica A');

      // Send 20 queued messages mid-turn across Replica B and Replica A (including concurrent waves and start(..., followUpBehavior: 'queue')).
      for (let batch = 0; batch < 4; batch += 1) {
        const base = batch * 5;
        await Promise.all([
          replicaB.enqueueMessage(chat.id, { requestId: `q-${base + 1}`, text: `Msg ${base + 1}` }, runtimeFor(`sess-b-${base + 1}`).pilotAccess),
          replicaB.start(chat.id, { requestId: `q-${base + 2}`, text: `Msg ${base + 2}`, followUpBehavior: 'queue' }, runtimeFor(`sess-b-${base + 2}`)),
          replicaA.enqueueMessage(chat.id, { requestId: `q-${base + 3}`, text: `Msg ${base + 3}` }, runtimeFor(`sess-a-${base + 3}`).pilotAccess),
          replicaB.enqueueMessage(chat.id, { requestId: `q-${base + 4}`, text: `Msg ${base + 4}` }, runtimeFor(`sess-b-${base + 4}`).pilotAccess),
          replicaB.start(chat.id, { requestId: `q-${base + 5}`, text: `Msg ${base + 5}`, followUpBehavior: 'queue' }, runtimeFor(`sess-b-${base + 5}`)),
        ]);
      }

      // Also exercise cross-Pod updateQueuedMessage and removeQueuedMessage on an extra temporary 21st queued item.
      const withExtra = await replicaB.enqueueMessage(
        chat.id,
        { requestId: 'q-temp', text: 'Temporary draft' },
        runtimeFor('sess-b-temp').pilotAccess,
      );
      const extraItem = withExtra.queuedMessages?.find(item => item.requestId === 'q-temp');
      assert.ok(extraItem, 'temporary 21st item queued');
      const editedExtra = await replicaB.updateQueuedMessage(chat.id, extraItem.id, {
        requestId: 'q-temp',
        text: 'Temporary draft edited',
      });
      assert.equal(editedExtra.queuedMessages?.find(item => item.id === extraItem.id)?.text, 'Temporary draft edited');
      const afterRemove = await replicaB.removeQueuedMessage(chat.id, extraItem.id);
      assert.equal(afterRemove.queuedMessages?.length, 20, 'all 20 target queued messages remain intact (0 lost)');

      const expectedTexts = new Set(Array.from({ length: 20 }, (_, i) => `Msg ${i + 1}`));
      const queuedBeforeDrain = (await replicaB.get(chat.id)).queuedMessages ?? [];
      assert.equal(queuedBeforeDrain.length, 20);
      assert.deepEqual(new Set(queuedBeforeDrain.map(item => item.text)), expectedTexts);
      const orderedQueuedRequestIds = queuedBeforeDrain.map(item => item.requestId!);

      // Complete Turn 0 and each auto-drained queued turn in order on Pilot.
      pilot.emit(reply('1', 'Reply 0'));
      pilot.finish(req0, 'completed');

      for (let idx = 0; idx < orderedQueuedRequestIds.length; idx += 1) {
        const nextPilotReq = pilotInputRequestId(chat.id, orderedQueuedRequestIds[idx]);
        await until(() => pilot.inputs.has(nextPilotReq), `Auto-drained queued turn ${idx + 1}/20 (${orderedQueuedRequestIds[idx]})`);
        pilot.emit(reply(String(idx + 2), `Reply ${idx + 1}`));
        pilot.finish(nextPilotReq, 'completed');
      }

      await until(
        async () => {
          const latest = await replicaB.get(chat.id);
          return latest.state === 'idle' && (latest.queuedMessages?.length ?? 0) === 0 && !replicaA.active.has(chat.id);
        },
        'All 20 queued messages drained to idle with 0 lost',
      );

      const finalChat = await replicaB.get(chat.id);
      assert.equal(finalChat.state, 'idle', finalChat.error);
      assert.equal(finalChat.queuedMessages?.length ?? 0, 0);
      assert.equal(pilot.sent.length, 21, '1 initial turn + 20 queued turns executed on Pilot');
      assert.deepEqual(
        pilot.sent,
        [req0, ...orderedQueuedRequestIds.map(reqId => pilotInputRequestId(chat.id, reqId))],
        'queued turns drained in exact FIFO queue order',
      );
      for (let batch = 0; batch < 4; batch += 1) {
        const base = batch * 5;
        assert.ok(grants.openedSessions.includes(`sess-b-${base + 1}`), `resolved cross-Pod sessionKey sess-b-${base + 1}`);
        assert.ok(grants.openedSessions.includes(`sess-b-${base + 2}`), `resolved cross-Pod sessionKey sess-b-${base + 2}`);
      }
    });
  })));

test('multi-replica (OPEND-6159): stop, approve, steer, sendQueuedMessageNow, compact guard, remove, and crashed-holder stop fallback work from any replica', () =>
  fixture(async storeA => fixture(async storeB => {
    const pilot = new FakePilot();
    await withTwoCloudPods(storeA, storeB, pilot, async ({ replicaA, replicaB, turns, conversations, runtimeFor }) => {
      const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
      await replicaA.start(chat.id, { requestId: 'req-1', text: 'First turn on A' }, runtimeFor('sess-a'));
      const req1 = pilotInputRequestId(chat.id, 'req-1');
      await until(() => pilot.inputs.has(req1), 'Turn 1 running on Replica A');

      // 1. Compact on Replica B is refused while Replica A holds the turn.
      await assert.rejects(replicaB.compact(chat.id), /Cannot compact while the Agent is running/);

      // 2. Approval arriving on Replica B routes to Replica A's active turn handler.
      const activeA = replicaA.active.get(chat.id)!;
      const approvalPromise = (replicaA as any).requestApproval(
        activeA,
        'command',
        'Run build verification',
        'npm test',
      ) as Promise<{ accepted: boolean; reason: string }>;
      await until(async () => ((await replicaB.get(chat.id)).approvals?.length ?? 0) === 1, 'Approval visible on Replica B');
      const pendingApprovalId = (await replicaB.get(chat.id)).approvals[0].id;

      const approvedFromB = await replicaB.answer(chat.id, pendingApprovalId, true);
      assert.deepEqual(await approvalPromise, { accepted: true });
      assert.equal(approvedFromB.state, 'running');
      assert.deepEqual(approvedFromB.approvals, []);

      // 3. Cross-Pod stop from Replica B cancels Turn 1 on Replica A and leaves queued messages paused.
      await replicaB.enqueueMessage(chat.id, { requestId: 'q-paused', text: 'Keep queued on user stop' }, runtimeFor('sess-b').pilotAccess);
      const stoppedFromB = await replicaB.stop(chat.id, undefined, 'cancelled', { userCancelled: true });
      assert.equal(stoppedFromB.state, 'cancelled');
      await until(() => !replicaA.active.has(chat.id) && !turns.holds.has(chat.id), 'Replica A released Turn 1');
      assert.equal(pilot.inputs.get(req1)?.state, 'cancelled');
      assert.equal((await replicaB.get(chat.id)).queuedMessages?.length, 1, 'user-cancelled turn does not auto-drain');

      // Clear the paused queue item and start Turn 2 on Replica A, then steer from Replica B!
      const pausedId = (await replicaB.get(chat.id)).queuedMessages![0].id;
      await replicaB.removeQueuedMessage(chat.id, pausedId);

      await replicaA.start(chat.id, { requestId: 'req-2', text: 'Second turn on A' }, runtimeFor('sess-a'));
      const req2 = pilotInputRequestId(chat.id, 'req-2');
      await until(() => pilot.inputs.has(req2), 'Turn 2 running on Replica A');

      // 4. Steer on Replica B stops Replica A's turn and starts Turn 3 on Replica B.
      await replicaB.start(chat.id, { requestId: 'req-steer', text: 'Steer from B', followUpBehavior: 'steer' }, runtimeFor('sess-b'));
      const reqSteer = pilotInputRequestId(chat.id, 'req-steer');
      await until(() => pilot.inputs.has(reqSteer), 'Steered turn running on Replica B');
      assert.equal(pilot.inputs.get(req2)?.state, 'cancelled');
      assert.equal(replicaA.active.has(chat.id), false);
      assert.equal(replicaB.active.has(chat.id), true);

      // 5. sendQueuedMessageNow on Replica A stops Replica B's turn and promotes the queued message immediately on Replica A.
      const queuedOnA = await replicaA.enqueueMessage(chat.id, { requestId: 'req-now', text: 'Promote now from A' }, runtimeFor('sess-a').pilotAccess);
      const promoteId = queuedOnA.queuedMessages![0].id;
      await replicaA.sendQueuedMessageNow(chat.id, promoteId, runtimeFor('sess-a'));
      const reqNow = pilotInputRequestId(chat.id, 'req-now');
      await until(() => pilot.inputs.has(reqNow), 'Promoted queued message running on Replica A');
      assert.equal(pilot.inputs.get(reqSteer)?.state, 'cancelled');
      assert.equal(replicaB.active.has(chat.id), false);
      assert.equal(replicaA.active.has(chat.id), true);

      // 6. Cross-Pod remove on Replica B stops Replica A's active turn, cancels Pilot, and deletes the conversation cleanly.
      await replicaB.remove(chat.id, runtimeFor('sess-b').pilotAccess);
      await until(() => !replicaA.active.has(chat.id), 'Replica A ended deleted turn');
      assert.equal(pilot.inputs.get(reqNow)?.state, 'cancelled');
      assert.equal(conversations.chats.has(chat.id), false);
      assert.equal(turns.grants.has(chat.id), false);

      // 7a. Crashed-holder HTTP stop takeover: Replica A dies ungracefully (control bus silent + hold expired) ->
      // Replica B's resumePilot + stop (matching POST /api/super-agent/chats/:id/stop) adopts the sealed grant,
      // cancels Pilot directly, and cleans up the grant.
      const chat2 = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
      await replicaA.start(chat2.id, { requestId: 'req-crash', text: 'Turn before ungraceful crash' }, runtimeFor('sess-a'));
      const reqCrash = pilotInputRequestId(chat2.id, 'req-crash');
      await until(() => pilot.inputs.has(reqCrash), 'Crash test turn running on Replica A');

      // Simulate ungraceful kill of Replica A: unregister its control handler, abort its dead socket, and expire its lease.
      const crashedActive = replicaA.active.get(chat2.id)!;
      await crashedActive.releaseControl?.();
      crashedActive.releaseControl = undefined;
      turns.holds.set(chat2.id, { holder: turns.holds.get(chat2.id)!.holder, heartbeatAt: Date.now() - PILOT_TURN_HOLD_TTL_MS - 1 });

      await replicaB.resumePilot(chat2.id, runtimeFor('sess-b'));
      // If frozen Replica A wakes up after lease takeover, renewHold fences and detaches it locally without touching B's hold.
      await (replicaA as unknown as { renewHold(id: string, active: unknown): Promise<void> }).renewHold(chat2.id, crashedActive);
      const stoppedAfterCrash = await replicaB.stop(chat2.id, undefined, 'cancelled', { userCancelled: true });
      assert.equal(stoppedAfterCrash.state, 'cancelled');
      assert.equal(pilot.inputs.get(reqCrash)?.state, 'cancelled', 'Replica B stopped the taken-over Pilot turn via sealed grant');
      assert.equal(turns.grants.has(chat2.id), false, 'sealed grant was cleaned up');

      // 7b. Crashed-holder detached stop fallback when Pilot cannot be picked up (stopDetachedPilot marks stopRequested).
      const chat3 = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
      await replicaA.start(chat3.id, { requestId: 'req-crash-offline', text: 'Turn before offline stop' }, runtimeFor('sess-a'));
      const reqCrashOffline = pilotInputRequestId(chat3.id, 'req-crash-offline');
      await until(() => pilot.inputs.has(reqCrashOffline), 'Offline crash test turn running on Replica A');
      const crashedOffline = replicaA.active.get(chat3.id)!;
      await crashedOffline.releaseControl?.();
      crashedOffline.releaseControl = undefined;
      turns.holds.set(chat3.id, { holder: turns.holds.get(chat3.id)!.holder, heartbeatAt: Date.now() - PILOT_TURN_HOLD_TTL_MS - 1 });

      const detachedStopped = await replicaB.stop(chat3.id, undefined, 'cancelled', { userCancelled: true });
      assert.equal(detachedStopped.state, 'cancelled');
      assert.equal(detachedStopped.remote?.activeInput?.stopRequested, true);
      await (replicaA as unknown as { renewHold(id: string, active: unknown): Promise<void> }).renewHold(chat3.id, crashedOffline);
      pilot.finish(reqCrashOffline);

      // 7c. Lost control ack while remote lease is still fresh must NOT cancel locally (returns retryable 503):
      // stop uses a single long-wait request without retrying, while non-stop controls (e.g. approve) retry once.
      const chat4 = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
      await replicaA.start(chat4.id, { requestId: 'req-live-lost-ack', text: 'Turn with transient/persistent lost ack' }, runtimeFor('sess-a'));
      const reqLiveLostAck = pilotInputRequestId(chat4.id, 'req-live-lost-ack');
      await until(() => pilot.inputs.has(reqLiveLostAck), 'Lost-ack test turn running on Replica A');

      const ownerClusterB = (replicaB as unknown as {
        cluster: { requestChatControl: (chatId: string, cmd: unknown, timeoutMs?: number) => Promise<unknown> };
      }).cluster;
      const realRequestControl = ownerClusterB.requestChatControl.bind(ownerClusterB);

      // Persistent lost ack on stop while Replica A's lease heartbeat is fresh -> single attempt, 503 TURN_CONTROL_UNAVAILABLE, chat stays running.
      let stopAttempts = 0;
      ownerClusterB.requestChatControl = async () => {
        stopAttempts += 1;
        return null;
      };
      await assert.rejects(
        replicaB.stop(chat4.id, undefined, 'cancelled', { userCancelled: true }),
        (err: unknown) => err instanceof CloudTurnError && err.status === 503 && err.code === 'TURN_CONTROL_UNAVAILABLE',
      );
      assert.equal(stopAttempts, 1, 'stop sends a single long-wait control request without retrying');
      const stillRunning = await replicaB.get(chat4.id);
      assert.equal(stillRunning.state, 'running', 'conversation must not be marked cancelled locally while remote turn still holds lease');
      assert.notEqual(stillRunning.remote?.activeInput?.stopRequested, true);
      assert.equal(pilot.inputs.get(reqLiveLostAck)?.state, 'processing');
      assert.equal(replicaA.active.has(chat4.id), true);

      // Single transient lost ack on a non-stop control (approve) retries once and succeeds.
      const activeA4 = replicaA.active.get(chat4.id)!;
      const approval4 = (replicaA as any).requestApproval(
        activeA4,
        'command',
        'Verify retry on non-stop control',
        'echo ok',
      ) as Promise<{ accepted: boolean; reason: string }>;
      await until(async () => ((await replicaB.get(chat4.id)).approvals?.length ?? 0) === 1, 'Approval visible on Replica B');
      const approval4Id = (await replicaB.get(chat4.id)).approvals[0].id;
      let approveAttempts = 0;
      ownerClusterB.requestChatControl = async (targetChatId, cmd, timeoutMs) => {
        approveAttempts += 1;
        if (approveAttempts === 1) return null;
        return realRequestControl(targetChatId, cmd, timeoutMs);
      };
      try {
        const retriedApprove = await replicaB.answer(chat4.id, approval4Id, true);
        assert.equal(approveAttempts, 2, 'retried non-stop requestChatControl once after lost ack');
        assert.deepEqual(await approval4, { accepted: true });
        assert.equal(retriedApprove.state, 'running');
      } finally {
        ownerClusterB.requestChatControl = realRequestControl;
      }

      const stoppedChat4 = await replicaB.stop(chat4.id, undefined, 'cancelled', { userCancelled: true });
      assert.equal(stoppedChat4.state, 'cancelled');
      assert.equal(pilot.inputs.get(reqLiveLostAck)?.state, 'cancelled');
      await until(() => !replicaA.active.has(chat4.id), 'Replica A active turn ended after subsequent stop');
    });
  })));

test('multi-replica (OPEND-6159): graceful replica close broadcasts turn-detached for immediate takeover and fences stale turn tokens', () =>
  fixture(async storeA => fixture(async storeB => {
    const pilot = new FakePilot();
    await withTwoCloudPods(storeA, storeB, pilot, async ({ replicaA, replicaB, clusterB, turns, conversations, runtimeFor, grants }) => {
      // Subscribe Replica B to turn-detached events just as CloudBridge does.
      const detachedEvents: string[] = [];
      const unsubDetached = await clusterB.subscribeTurnDetached((owner, chatId) => {
        if (owner.workspaceId === CLUSTER_TEST_OWNER.workspaceId && owner.userId === CLUSTER_TEST_OWNER.userId) {
          detachedEvents.push(chatId);
          void replicaB.resumePilot(chatId, runtimeFor('sess-a'));
        }
      });

      try {
        const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
        await replicaA.start(chat.id, { requestId: 'req-rollout', text: 'Survive RollingUpdate' }, runtimeFor('sess-a'));
        const reqRollout = pilotInputRequestId(chat.id, 'req-rollout');
        await until(() => pilot.inputs.has(reqRollout), 'Turn running on Replica A before SIGTERM');

        // Same-Pod fencing check before shutdown: a stale token ('999') on Replica A cannot overwrite the grant or save turn state.
        const staleGrantSaved = await turns.replica('replica-a').saveGrant(
          chat.id,
          { ...turns.grants.get(chat.id)!, requestId: 'stale' },
          '999',
        );
        assert.equal(staleGrantSaved, false, 'same-Pod stale turn token cannot overwrite the active grant');
        await assert.rejects(
          conversations.replica('replica-a').chats.save(conversations.stored(chat.id), { version: 1, turn: '999' }),
          /CHAT_TURN_HELD_ELSEWHERE/,
          'same-Pod stale turn token is fenced out of PostgreSQL chat writes',
        );

        // Simulate RollingUpdate SIGTERM on Pod A: replicaA.close() detaches without cancelling Pilot and broadcasts turn-detached.
        const closeStartedAt = Date.now();
        await replicaA.close();
        await until(() => replicaB.active.has(chat.id), 'Replica B picked up the detached turn immediately via turn-detached');
        assert.ok(Date.now() - closeStartedAt < 1000, 'takeover happened immediately instead of waiting for 60s scan');
        assert.deepEqual(detachedEvents, [chat.id]);
        assert.equal(pilot.cancels, 0, 'Pilot input kept running uninterrupted across Pod A shutdown');
        assert.deepEqual(grants.adopted, ['grant-1']);

        pilot.emit(reply('1', 'Completed seamlessly on Replica B.'));
        pilot.finish(reqRollout, 'completed');
        const done = await replicaB.waitForChat(chat.id);
        assert.equal(done.state, 'idle');
        assert.ok(done.messages.some(m => m.text === 'Completed seamlessly on Replica B.'));
      } finally {
        await unsubDetached();
      }
    });
  })));

test('OPEND-6456: cloud steer rejects before appending a follow-up when Pilot has not confirmed stopping the earlier turn', () => fixture(async store => {
  const pilot = new FakePilot();
  pilot.obeysCancel = false;
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const chat = await service().create({ title: 'Dog Battle' });
    await service().start(chat.id, { requestId: 'turn-1', text: 'Make a dog battle game' }, runtime);
    const req1 = pilotInputRequestId(chat.id, 'turn-1');
    await until(() => pilot.inputs.has(req1), 'Pilot received turn 1');

    await assert.rejects(
      () => service().start(chat.id, { requestId: 'turn-2', text: '1', followUpBehavior: 'steer' }, runtime),
      { message: PILOT_MESSAGES.previousTurnRunning },
    );

    const saved = await service().get(chat.id);
    assert.notEqual(saved.state, 'failed');
    assert.deepEqual(
      saved.messages.filter(msg => msg.role === 'user').map(msg => msg.text),
      ['Make a dog battle game'],
    );
  });
}));

test('OPEND-6617 A: cross-replica Stop waits past 5s for slow Pilot cancel + terminal state within pilotStopConfirmMs instead of returning 503', () =>
  fixture(async storeA => fixture(async storeB => {
    const pilot = new FakePilot();
    pilot.cancelDelayMs = 6_000;
    pilot.cancelTerminalDelayMs = 3_000;
    await withTwoCloudPods(storeA, storeB, pilot, async ({ replicaA, replicaB, turns, runtimeFor }) => {
      const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
      await replicaA.start(chat.id, { requestId: 'req-1', text: 'Build a platformer' }, runtimeFor('sess-a'));
      const req1 = pilotInputRequestId(chat.id, 'req-1');
      await until(() => pilot.inputs.has(req1), 'Turn 1 running on Replica A');

      const startedAt = Date.now();
      const stopped = await replicaB.stop(chat.id, undefined, 'cancelled', { userCancelled: true });
      const elapsedMs = Date.now() - startedAt;

      assert.equal(stopped.state, 'cancelled');
      assert.equal(stopped.remote?.activeInput, undefined, 'Pilot confirmation clears activeInput');
      assert.equal(pilot.inputs.get(req1)?.state, 'cancelled');
      assert.equal(pilot.cancels, 1);
      assert.ok(elapsedMs >= 8_500 && elapsedMs < 15_000, `expected 9s slow stop to succeed within budget, got ${elapsedMs}ms`);
      assert.equal(replicaA.active.has(chat.id), false);
      assert.equal(turns.holds.has(chat.id), false);
    }, { pilotStopConfirmMs: PILOT_STOP_CONFIRM_MS });
  })));

test('OPEND-6617 B: cross-replica Stop returns cancelled with activeInput kept when Pilot accepts cancel but never reports terminal state', () =>
  fixture(async storeA => fixture(async storeB => {
    const pilot = new FakePilot();
    pilot.obeysCancel = false;
    const confirmMs = 120;
    await withTwoCloudPods(storeA, storeB, pilot, async ({ replicaA, replicaB, turns, runtimeFor }) => {
      const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
      await replicaA.start(chat.id, { requestId: 'req-1', text: 'Build a shooter' }, runtimeFor('sess-a'));
      const req1 = pilotInputRequestId(chat.id, 'req-1');
      await until(() => pilot.inputs.has(req1), 'Turn 1 running on Replica A');

      const ownerClusterB = (replicaB as any).cluster;
      const realRequestControl = ownerClusterB.requestChatControl.bind(ownerClusterB);
      const calls: Array<{ kind: string; timeoutMs?: number }> = [];
      ownerClusterB.requestChatControl = (chatId: string, cmd: { kind: string }, timeoutMs?: number) => {
        calls.push({ kind: cmd.kind, timeoutMs });
        return realRequestControl(chatId, cmd, timeoutMs);
      };

      const startedAt = Date.now();
      const stopped = await replicaB.stop(chat.id, undefined, 'cancelled', { userCancelled: true });
      const elapsedMs = Date.now() - startedAt;

      assert.equal(stopped.state, 'cancelled');
      assert.equal(stopped.remote?.activeInput?.requestId, req1);
      assert.equal(stopped.remote?.activeInput?.stopRequested, true);
      assert.equal(pilot.cancels, 1);
      assert.deepEqual(calls, [{ kind: 'stop', timeoutMs: confirmMs + CLUSTER_STOP_CONTROL_TIMEOUT_BUFFER_MS }]);
      assert.ok(PILOT_STOP_CONFIRM_MS + CLUSTER_STOP_CONTROL_TIMEOUT_BUFFER_MS <= 15_000);
      assert.ok(elapsedMs < 15_000, `expected stop to return promptly after confirm window, got ${elapsedMs}ms`);
      assert.equal(replicaA.active.has(chat.id), false);
      assert.equal(turns.holds.has(chat.id), false);
    }, { pilotStopConfirmMs: confirmMs });
  })));

test('OPEND-6617 C: cross-replica Stop returns 503 TURN_CONTROL_UNAVAILABLE once the long timeout expires when holder never acks', () =>
  fixture(async storeA => fixture(async storeB => {
    const pilot = new FakePilot();
    const confirmMs = 60;
    await withTwoCloudPods(storeA, storeB, pilot, async ({ replicaA, replicaB, runtimeFor }) => {
      const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
      await replicaA.start(chat.id, { requestId: 'req-1', text: 'Build a puzzle' }, runtimeFor('sess-a'));
      const req1 = pilotInputRequestId(chat.id, 'req-1');
      await until(() => pilot.inputs.has(req1), 'Turn 1 running on Replica A');

      // Detach Replica A's control handler while keeping its hold fresh so it never receives/acks stop.
      const activeA = replicaA.active.get(chat.id)!;
      await activeA.releaseControl?.();
      activeA.releaseControl = undefined;

      const ownerClusterB = (replicaB as any).cluster;
      const realRequestControl = ownerClusterB.requestChatControl.bind(ownerClusterB);
      const calls: Array<{ kind: string; timeoutMs?: number }> = [];
      ownerClusterB.requestChatControl = (chatId: string, cmd: { kind: string }, timeoutMs?: number) => {
        calls.push({ kind: cmd.kind, timeoutMs });
        return realRequestControl(chatId, cmd, timeoutMs);
      };

      const expectedTimeoutMs = confirmMs + CLUSTER_STOP_CONTROL_TIMEOUT_BUFFER_MS;
      const startedAt = Date.now();
      await assert.rejects(
        () => replicaB.stop(chat.id, undefined, 'cancelled', { userCancelled: true }),
        (err: unknown) => err instanceof CloudTurnError && err.status === 503 && err.code === 'TURN_CONTROL_UNAVAILABLE',
      );
      const elapsedMs = Date.now() - startedAt;

      assert.deepEqual(calls, [{ kind: 'stop', timeoutMs: expectedTimeoutMs }], 'only one long-wait stop control request is sent');
      assert.ok(elapsedMs >= expectedTimeoutMs - 100 && elapsedMs < 15_000, `expected timeout ~${expectedTimeoutMs}ms, got ${elapsedMs}ms`);
      const stillRunning = await replicaB.get(chat.id);
      assert.equal(stillRunning.state, 'running');
      assert.notEqual(stillRunning.remote?.activeInput?.stopRequested, true);
      assert.equal(pilot.inputs.get(req1)?.state, 'processing');
      assert.equal(replicaA.active.has(chat.id), true);
    }, { pilotStopConfirmMs: confirmMs });
  })));

test('OPEND-6617 D: approve and remove keep the default 2.5s timeout and 2 attempts while stop uses the longer single-attempt timeout', () =>
  fixture(async storeA => fixture(async storeB => {
    const pilot = new FakePilot();
    await withTwoCloudPods(storeA, storeB, pilot, async ({ replicaA, replicaB, runtimeFor }) => {
      assert.equal(DEFAULT_CLUSTER_CONTROL_TIMEOUT_MS, 2_500);
      const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
      await replicaA.start(chat.id, { requestId: 'req-1', text: 'Build a racer' }, runtimeFor('sess-a'));
      const req1 = pilotInputRequestId(chat.id, 'req-1');
      await until(() => pilot.inputs.has(req1), 'Turn 1 running on Replica A');

      const activeA = replicaA.active.get(chat.id)!;
      const pendingApproval = (replicaA as any).requestApproval(activeA, 'command', 'Run check', 'npm test');
      await until(async () => ((await replicaB.get(chat.id)).approvals?.length ?? 0) === 1, 'Approval visible on Replica B');
      const approvalId = (await replicaB.get(chat.id)).approvals[0].id;

      const ownerClusterB = (replicaB as any).cluster;
      const realRequestControl = ownerClusterB.requestChatControl.bind(ownerClusterB);
      const calls: Array<{ kind: string; timeoutMs?: number }> = [];
      ownerClusterB.requestChatControl = async (_chatId: string, cmd: { kind: string }, timeoutMs?: number) => {
        calls.push({ kind: cmd.kind, timeoutMs });
        return null;
      };
      try {
        await assert.rejects(
          () => replicaB.answer(chat.id, approvalId, true),
          (err: unknown) => err instanceof CloudTurnError && err.status === 503 && err.code === 'TURN_CONTROL_UNAVAILABLE',
        );
        assert.deepEqual(calls, [
          { kind: 'approve', timeoutMs: undefined },
          { kind: 'approve', timeoutMs: undefined },
        ]);

        calls.length = 0;
        await assert.rejects(
          () => replicaB.remove(chat.id, runtimeFor('sess-b').pilotAccess),
          (err: unknown) => err instanceof CloudTurnError && err.status === 503 && err.code === 'TURN_CONTROL_UNAVAILABLE',
        );
        assert.deepEqual(calls, [
          { kind: 'remove', timeoutMs: undefined },
          { kind: 'remove', timeoutMs: undefined },
        ]);

        calls.length = 0;
        await assert.rejects(
          () => replicaB.stop(chat.id, undefined, 'cancelled', { userCancelled: true }),
          (err: unknown) => err instanceof CloudTurnError && err.status === 503 && err.code === 'TURN_CONTROL_UNAVAILABLE',
        );
        assert.deepEqual(calls, [
          { kind: 'stop', timeoutMs: PILOT_STOP_CONFIRM_MS + CLUSTER_STOP_CONTROL_TIMEOUT_BUFFER_MS },
        ]);
      } finally {
        ownerClusterB.requestChatControl = realRequestControl;
      }

      await replicaB.stop(chat.id, undefined, 'cancelled', { userCancelled: true });
      await pendingApproval;
    }, { pilotStopConfirmMs: PILOT_STOP_CONFIRM_MS });
  })));

test('OPEND-6617 E: cross-replica steer rejects with previousTurnRunning without appending a user message or leaking hold when Pilot does not confirm cancel', () =>
  fixture(async storeA => fixture(async storeB => {
    const pilot = new FakePilot();
    pilot.obeysCancel = false;
    await withTwoCloudPods(storeA, storeB, pilot, async ({ replicaA, replicaB, clusterA, turns, runtimeFor }) => {
      const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
      await replicaA.start(chat.id, { requestId: 'req-1', text: 'Make a dog battle game' }, runtimeFor('sess-a'));
      const req1 = pilotInputRequestId(chat.id, 'req-1');
      await until(() => pilot.inputs.has(req1), 'Turn 1 running on Replica A');

      await assert.rejects(
        () => replicaB.start(chat.id, { requestId: 'req-2', text: 'Switch to a racing game', followUpBehavior: 'steer' }, runtimeFor('sess-b')),
        { message: PILOT_MESSAGES.previousTurnRunning },
      );

      const saved = await replicaB.get(chat.id);
      assert.equal(saved.state, 'cancelled');
      assert.deepEqual(
        saved.messages.filter(msg => msg.role === 'user').map(msg => msg.text),
        ['Make a dog battle game'],
      );
      assert.equal(saved.remote?.activeInput?.requestId, req1);
      assert.equal(saved.remote?.activeInput?.stopRequested, true);
      assert.deepEqual(pilot.sent, [req1], 'no follow-up turn was sent to Pilot');
      assert.equal(replicaA.active.has(chat.id), false);
      assert.equal(replicaB.active.has(chat.id), false);
      assert.equal(turns.holds.has(chat.id), false, 'hold is released after rejecting cross-replica steer');
      assert.equal((replicaB as any).preparingHoldTokens.has(chat.id), false);
      assert.equal(
        await clusterA.forOwner(CLUSTER_TEST_OWNER).requestChatControl(chat.id, { kind: 'stop' }, 40),
        null,
        'control subscription on Replica B is released after rejecting cross-replica steer',
      );

      // Once Pilot confirms stopping Turn 1, a follow-up send starts normally.
      pilot.obeysCancel = true;
      pilot.finish(req1, 'cancelled', 'aborted');
      await replicaB.start(chat.id, { requestId: 'req-3', text: 'Switch to a racing game' }, runtimeFor('sess-b'));
      const req3 = pilotInputRequestId(chat.id, 'req-3');
      await until(() => pilot.inputs.has(req3), 'Turn 3 accepted after Turn 1 settled');
      pilot.emit(reply('1', 'Racing game ready.'));
      pilot.finish(req3, 'completed');
      const done = await replicaB.waitForChat(chat.id);
      assert.equal(done.state, 'idle');
      assert.deepEqual(
        done.messages.filter(msg => msg.role === 'user').map(msg => msg.text),
        ['Make a dog battle game', 'Switch to a racing game'],
      );
    }, { pilotStopConfirmMs: 60 });
  })));

test('OPEND-6617 F: cross-replica steer starts the new turn normally when Pilot confirms cancel', () =>
  fixture(async storeA => fixture(async storeB => {
    const pilot = new FakePilot();
    await withTwoCloudPods(storeA, storeB, pilot, async ({ replicaA, replicaB, runtimeFor }) => {
      const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
      await replicaA.start(chat.id, { requestId: 'req-1', text: 'Make a dog battle game' }, runtimeFor('sess-a'));
      const req1 = pilotInputRequestId(chat.id, 'req-1');
      await until(() => pilot.inputs.has(req1), 'Turn 1 running on Replica A');

      await replicaB.start(chat.id, { requestId: 'req-2', text: 'Switch to a puzzle game', followUpBehavior: 'steer' }, runtimeFor('sess-b'));
      const req2 = pilotInputRequestId(chat.id, 'req-2');
      await until(() => pilot.inputs.has(req2), 'Turn 2 running on Replica B');
      assert.equal(pilot.inputs.get(req1)?.state, 'cancelled');
      assert.equal(replicaA.active.has(chat.id), false);
      assert.equal(replicaB.active.has(chat.id), true);

      pilot.emit(reply('1', 'Puzzle game ready.'));
      pilot.finish(req2, 'completed');
      const done = await replicaB.waitForChat(chat.id);
      assert.equal(done.state, 'idle');
      assert.equal(done.remote?.activeInput, undefined);
      assert.deepEqual(
        done.messages.filter(msg => msg.role === 'user').map(msg => msg.text),
        ['Make a dog battle game', 'Switch to a puzzle game'],
      );
    }, { pilotStopConfirmMs: 60 });
  })));

test('OPEND-6617 G: cross-replica steer when the holder is gone (no ack and no remote hold) still settles the earlier input via run.ts', () =>
  fixture(async storeA => fixture(async storeB => {
    const pilot = new FakePilot();
    await withTwoCloudPods(storeA, storeB, pilot, async ({ replicaA, replicaB, turns, runtimeFor }) => {
      const chat = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
      await replicaA.start(chat.id, { requestId: 'req-1', text: 'Turn before holder vanished' }, runtimeFor('sess-a'));
      const req1 = pilotInputRequestId(chat.id, 'req-1');
      await until(() => pilot.inputs.has(req1), 'Turn 1 running on Replica A');

      const crashedActive = replicaA.active.get(chat.id)!;
      await crashedActive.releaseControl?.();
      crashedActive.releaseControl = undefined;

      // Holder still holds the lease at initial hold check, then vanishes before control ack returns.
      const ownerClusterB = (replicaB as any).cluster;
      const realRequestControl = ownerClusterB.requestChatControl.bind(ownerClusterB);
      ownerClusterB.requestChatControl = async () => {
        const currentHold = turns.holds.get(chat.id);
        if (currentHold) {
          turns.holds.set(chat.id, { holder: currentHold.holder, heartbeatAt: Date.now() - PILOT_TURN_HOLD_TTL_MS - 1 });
        }
        return null;
      };
      try {
        await replicaB.start(chat.id, { requestId: 'req-2', text: 'Continue after holder gone', followUpBehavior: 'steer' }, runtimeFor('sess-b'));
      } finally {
        ownerClusterB.requestChatControl = realRequestControl;
      }

      const req2 = pilotInputRequestId(chat.id, 'req-2');
      await until(() => pilot.inputs.has(req2), 'run.ts settled Turn 1 and started Turn 2 on Replica B');
      assert.equal(pilot.inputs.get(req1)?.state, 'cancelled');
      pilot.emit(reply('1', 'Recovered cleanly.'));
      pilot.finish(req2, 'completed');
      const done = await replicaB.waitForChat(chat.id);
      assert.equal(done.state, 'idle');
      assert.equal(done.remote?.activeInput, undefined);
      await (replicaA as unknown as { renewHold(id: string, active: unknown): Promise<void> }).renewHold(chat.id, crashedActive);
    }, { pilotStopConfirmMs: 60 });
  })));

test('OPEND-6402: idle cloud model switch updates only chat.model, sends model once on the next turn, and omits it afterwards', () => fixture(async store => {
  const pilot = new FakePilot();
  pilot.models = [
    { provider: 'vela', id: 'model-a', label: 'Model A', default: true },
    { provider: 'vela', id: 'model-b', label: 'Model B', default: false },
  ];
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const chat = await service().create({ title: 'Idle switch' });
    await service().start(chat.id, { requestId: 'turn-1', text: 'First turn' }, runtime);
    const req1 = pilotInputRequestId(chat.id, 'turn-1');
    await until(() => pilot.inputs.has(req1), 'Turn 1 started');
    pilot.emit(reply('1', 'Done 1'));
    pilot.finish(req1, 'completed');
    const afterTurn1 = await service().waitForChat(chat.id);
    assert.equal(afterTurn1.state, 'idle');
    assert.equal(afterTurn1.model, 'vela/model-a');
    assert.equal(afterTurn1.remote?.session?.modelId, 'model-a');
    assert.equal(pilot.sentModels[0], undefined);

    // Reject unlisted model without changing chat.model.
    await assert.rejects(
      service().switchModel(chat.id, { model: 'vela/retired' }, runtime),
      (err: unknown) => err instanceof CloudTurnError && err.status === 400 && err.code === 'MODEL_UNAVAILABLE',
    );
    assert.equal((await service().get(chat.id)).model, 'vela/model-a');

    // Switch while idle: updates chat.model only; session record stays on model-a; updateSettings is not called.
    const switched = await service().switchModel(chat.id, { model: 'vela/model-b' }, runtime);
    assert.equal(switched.model, 'vela/model-b');
    assert.equal(switched.remote?.session?.modelProvider, 'vela');
    assert.equal(switched.remote?.session?.modelId, 'model-a');
    assert.equal(pilot.settingsCalls.length, 0);

    // Next turn sends model once and updates session record on acceptance.
    await service().start(chat.id, { requestId: 'turn-2', text: 'Second turn' }, runtime);
    const req2 = pilotInputRequestId(chat.id, 'turn-2');
    await until(() => pilot.inputs.has(req2), 'Turn 2 started');
    assert.deepEqual(pilot.sentModels[1], { provider: 'vela', id: 'model-b' });
    pilot.emit(reply('2', 'Done 2'));
    pilot.finish(req2, 'completed');
    const afterTurn2 = await service().waitForChat(chat.id);
    assert.equal(afterTurn2.state, 'idle');
    assert.equal(afterTurn2.model, 'vela/model-b');
    assert.equal(afterTurn2.remote?.session?.modelProvider, 'vela');
    assert.equal(afterTurn2.remote?.session?.modelId, 'model-b');

    // Third turn on the same model does not pass model again.
    await service().start(chat.id, { requestId: 'turn-3', text: 'Third turn' }, runtime);
    const req3 = pilotInputRequestId(chat.id, 'turn-3');
    await until(() => pilot.inputs.has(req3), 'Turn 3 started');
    assert.equal(pilot.sentModels[2], undefined);
    pilot.emit(reply('3', 'Done 3'));
    pilot.finish(req3, 'completed');
    await service().waitForChat(chat.id);
  });
}));

test('OPEND-6402: active cloud turn switch uses turn grant, persists requestId before sending, handles errors without mutating records, and reuses requestId on retry', () => fixture(async store => {
  const pilot = new FakePilot();
  pilot.models = [
    { provider: 'vela', id: 'model-a', label: 'Model A', default: true },
    { provider: 'vela', id: 'model-b', label: 'Model B', default: false },
    { provider: 'vela', id: 'model-c', label: 'Model C', default: false },
  ];
  await cloudService(store, pilot, async ({ service, runtime, grants }) => {
    const chat = await service().create({ title: 'Mid-turn switch' });
    await service().start(chat.id, { requestId: 'turn-1', text: 'Long running turn' }, runtime);
    const req1 = pilotInputRequestId(chat.id, 'turn-1');
    await until(() => pilot.inputs.has(req1), 'Turn 1 running');
    const grantsBeforeSwitch = grants.opened;

    // 1. Network failure keeps pending requestId and leaves model/session unchanged; retrying reuses the exact same requestId.
    let persistedBeforeFirstCall: SuperAgentChat | null = null;
    pilot.onSettingsCall = async () => {
      if (!persistedBeforeFirstCall) persistedBeforeFirstCall = await onDisk(service(), chat.id);
    };
    // Fail only this settings request so the running input's event stream and status poll stay connected.
    pilot.settingsErrors.push('network');
    await assert.rejects(
      service().switchModel(chat.id, { model: 'vela/model-b' }, runtime),
      (err: unknown) => err instanceof CloudTurnError && err.status === 503 && err.code === 'PILOT_UNAVAILABLE',
    );
    assert.equal(grants.opened, grantsBeforeSwitch, 'active-turn switch reuses the running turn grant');
    assert.equal(
      persistedBeforeFirstCall?.remote?.modelSwitch?.pending?.requestId,
      pilotModelSwitchRequestId(chat.id, 1),
      'requestId is persisted on disk before calling Pilot',
    );
    const afterNetworkFail = await onDisk(service(), chat.id);
    assert.equal(afterNetworkFail.model, 'vela/model-a');
    assert.equal(afterNetworkFail.remote?.session?.modelId, 'model-a');
    assert.equal(afterNetworkFail.remote?.modelSwitch?.pending?.requestId, pilotModelSwitchRequestId(chat.id, 1));

    // Retrying the same model reuses og-model:<chatId>:1 and updates both chat.model and remote.session.
    const switched = await service().switchModel(chat.id, { model: 'vela/model-b' }, runtime);
    assert.equal(grants.opened, grantsBeforeSwitch, 'retry also reuses the running turn grant');
    assert.equal(pilot.settingsCalls.length, 2);
    assert.equal(pilot.settingsCalls[0].requestId, pilotModelSwitchRequestId(chat.id, 1));
    assert.equal(pilot.settingsCalls[1].requestId, pilotModelSwitchRequestId(chat.id, 1));
    assert.deepEqual(pilot.settingsCalls[1].settings, { model: { provider: 'vela', id: 'model-b' } });
    assert.equal(switched.model, 'vela/model-b');
    assert.equal(switched.remote?.session?.modelProvider, 'vela');
    assert.equal(switched.remote?.session?.modelId, 'model-b');
    assert.equal(switched.remote?.modelSwitch?.pending, undefined);

    // 2. Terminal Pilot errors leave records intact and clear pending.
    const errorCases = [
      ['unknown_model', 400, 'MODEL_UNAVAILABLE', PILOT_MODEL_SWITCH_MESSAGES.modelUnavailable],
      ['invalid_request', 400, 'MODEL_SWITCH_UNAVAILABLE', PILOT_MODEL_SWITCH_MESSAGES.switchUnavailable],
      ['unauthorized', 401, 'AMR_SESSION_REQUIRED', PILOT_MODEL_SWITCH_MESSAGES.sessionRequired],
      ['ticket_expired', 401, 'AMR_SESSION_REQUIRED', PILOT_MODEL_SWITCH_MESSAGES.sessionRequired],
      ['model_not_entitled', 403, 'MODEL_NOT_ENTITLED', PILOT_MODEL_SWITCH_MESSAGES.modelNotEntitled],
      ['workspace_forbidden', 403, 'NO_WORKSPACE_ACCESS', PILOT_MODEL_SWITCH_MESSAGES.noWorkspaceAccess],
      ['not_found', 404, 'SESSION_NOT_FOUND', PILOT_MODEL_SWITCH_MESSAGES.sessionNotFound],
    ] as const;
    for (const [pilotCode, expectedStatus, expectedCode, expectedMessage] of errorCases) {
      pilot.settingsErrors.push(pilotCode);
      await assert.rejects(
        service().switchModel(chat.id, { model: 'vela/model-c' }, runtime),
        (err: unknown) => err instanceof CloudTurnError
          && err.status === expectedStatus
          && err.code === expectedCode
          && err.message === expectedMessage,
        pilotCode,
      );
      const current = await onDisk(service(), chat.id);
      assert.equal(current.model, 'vela/model-b', `${pilotCode}: chat.model stays unchanged`);
      assert.equal(current.remote?.session?.modelId, 'model-b', `${pilotCode}: session record stays unchanged`);
      assert.equal(current.remote?.modelSwitch?.pending, undefined, `${pilotCode}: terminal refusal clears pending`);
    }

    // 2a. Repeated request_conflict (after one automatic sequence bump) fails with 409 MODEL_SWITCH_CONFLICT and clears pending.
    pilot.settingsErrors.push('request_conflict', 'request_conflict');
    await assert.rejects(
      service().switchModel(chat.id, { model: 'vela/model-c' }, runtime),
      (err: unknown) => err instanceof CloudTurnError
        && err.status === 409
        && err.code === 'MODEL_SWITCH_CONFLICT'
        && err.message === PILOT_MODEL_SWITCH_MESSAGES.switchConflict,
    );
    const afterConflict = await onDisk(service(), chat.id);
    assert.equal(afterConflict.model, 'vela/model-b');
    assert.equal(afterConflict.remote?.modelSwitch?.pending, undefined);

    // 2b. Rate limit (429) leaves records intact and retains pending requestId for retry.
    pilot.settingsErrors.push('rate_limited');
    await assert.rejects(
      service().switchModel(chat.id, { model: 'vela/model-c' }, runtime),
      (err: unknown) => err instanceof CloudTurnError
        && err.status === 429
        && err.code === 'RATE_LIMITED'
        && err.message === PILOT_MODEL_SWITCH_MESSAGES.rateLimited,
    );
    const afterRateLimit = await onDisk(service(), chat.id);
    assert.equal(afterRateLimit.model, 'vela/model-b');
    assert.ok(afterRateLimit.remote?.modelSwitch?.pending?.requestId, 'rate_limited retains pending requestId');
    const retainedRequestId = afterRateLimit.remote!.modelSwitch!.pending!.requestId;

    // Subsequent successful switch to model-c reuses the retained requestId from the 429 retry.
    const switchedToC = await service().switchModel(chat.id, { model: 'vela/model-c' }, runtime);
    assert.equal(switchedToC.model, 'vela/model-c');
    assert.equal(switchedToC.remote?.session?.modelId, 'model-c');
    const lastCall = pilot.settingsCalls.at(-1)!;
    assert.equal(lastCall.requestId, retainedRequestId);
    assert.notEqual(lastCall.requestId, pilotModelSwitchRequestId(chat.id, 1));
    assert.deepEqual(lastCall.settings, { model: { provider: 'vela', id: 'model-c' } });

    pilot.emit(reply('1', 'Completed after switches'));
    pilot.finish(req1, 'completed');
    await service().waitForChat(chat.id);
  });
}));

test('OPEND-6402 multi-replica: mid-turn switch on Replica B uses Replica A turn grant, survives holder crash via stored grant, and guards lost cluster acks', () =>
  fixture(async storeA => fixture(async storeB => {
    const pilot = new FakePilot();
    pilot.models = [
      { provider: 'vela', id: 'model-a', label: 'Model A', default: true },
      { provider: 'vela', id: 'model-b', label: 'Model B', default: false },
      { provider: 'vela', id: 'model-c', label: 'Model C', default: false },
    ];
    await withTwoCloudPods(storeA, storeB, pilot, async ({ replicaA, replicaB, turns, runtimeFor, grants }) => {
      // 1. Live cross-Pod switch: Replica A owns turn, HTTP request lands on Replica B.
      const chat = await replicaA.create({ title: 'Cross-pod switch' });
      await replicaA.start(chat.id, { requestId: 'req-1', text: 'Run on A' }, runtimeFor('sess-a'));
      const req1 = pilotInputRequestId(chat.id, 'req-1');
      await until(() => pilot.inputs.has(req1), 'Turn 1 running on Replica A');
      const grantsAfterStart = grants.opened;

      const fromB = await replicaB.switchModel(chat.id, { model: 'vela/model-b' }, runtimeFor('sess-b'));
      assert.equal(grants.opened, grantsAfterStart, 'Replica B routes to Replica A and reuses its turn grant');
      assert.equal(fromB.model, 'vela/model-b');
      assert.equal(fromB.remote?.session?.modelId, 'model-b');
      assert.equal((await replicaA.get(chat.id)).model, 'vela/model-b');
      assert.equal(pilot.settingsCalls.length, 1);
      assert.deepEqual(pilot.settingsCalls[0].settings, { model: { provider: 'vela', id: 'model-b' } });

      // 2. Pilot refusal across replicas propagates the exact HTTP status & code without changing records.
      pilot.settingsErrors.push('model_not_entitled');
      await assert.rejects(
        replicaB.switchModel(chat.id, { model: 'vela/model-c' }, runtimeFor('sess-b')),
        (err: unknown) => err instanceof CloudTurnError && err.status === 403 && err.code === 'MODEL_NOT_ENTITLED',
      );
      assert.equal((await replicaA.get(chat.id)).model, 'vela/model-b');
      assert.equal((await replicaB.get(chat.id)).remote?.session?.modelId, 'model-b');

      // 3. Persistent lost cluster ack while Replica A's lease is fresh returns 503 TURN_CONTROL_UNAVAILABLE without mutating state.
      const ownerClusterB = (replicaB as unknown as { cluster: { requestChatControl: (chatId: string, cmd: unknown, timeoutMs?: number) => Promise<unknown> } }).cluster;
      const realRequestControl = ownerClusterB.requestChatControl.bind(ownerClusterB);
      ownerClusterB.requestChatControl = async () => null;
      try {
        await assert.rejects(
          replicaB.switchModel(chat.id, { model: 'vela/model-c' }, runtimeFor('sess-b')),
          (err: unknown) => err instanceof CloudTurnError && err.status === 503 && err.code === 'TURN_CONTROL_UNAVAILABLE',
        );
        assert.equal((await replicaA.get(chat.id)).model, 'vela/model-b');
      } finally {
        ownerClusterB.requestChatControl = realRequestControl;
      }

      // 4. Crashed-holder takeover: Replica A crashes (control handler gone + hold expired) -> Replica B adopts stored grant and switches model.
      const crashedActive = replicaA.active.get(chat.id)!;
      await crashedActive.releaseControl?.();
      crashedActive.releaseControl = undefined;
      turns.holds.set(chat.id, { holder: turns.holds.get(chat.id)!.holder, heartbeatAt: Date.now() - PILOT_TURN_HOLD_TTL_MS - 1 });

      const afterCrash = await replicaB.switchModel(chat.id, { model: 'vela/model-c' }, runtimeFor('sess-b'));
      assert.equal(afterCrash.model, 'vela/model-c');
      assert.equal(afterCrash.remote?.session?.modelId, 'model-c');
      assert.ok(grants.adopted.includes('grant-1'), 'Replica B adopted the turn grant from shared turn storage');
      await (replicaA as unknown as { renewHold(id: string, active: unknown): Promise<void> }).renewHold(chat.id, crashedActive);

      pilot.emit(reply('1', 'Finished on B'));
      pilot.finish(req1, 'completed');
      await replicaB.waitForChat(chat.id);
    });
  })));

test('OPEND-6402 HTTP route: POST /cloud-api/super-agent/chats/:id/model returns 200, maps error codes, and rejects unknown chat IDs with 404', () => fixture(async store => {
  const { handler, service: serverContext } = await import('../server.ts');
  const { superAgentConversations } = await import('../gateway/super-agent.ts');
  const pilot = new FakePilot();
  pilot.models = [
    { provider: 'vela', id: 'model-a', label: 'Model A', default: true },
    { provider: 'vela', id: 'model-b', label: 'Model B', default: false },
  ];
  const saved = { ...process.env };
  process.env.APP_DEPLOYMENT_MODE = 'cloud';
  const pilotAccess: PilotAccess = {
    sessionKey: 'http-sess-1',
    open: async () => ({
      client: pilot as any,
      grant: testGrant('http-grant-1'),
      revoke: async () => {},
      release: () => {},
    }),
    adopt: async grant => ({
      client: pilot as any,
      grant,
      revoke: async () => {},
      release: () => {},
    }),
    discard: async () => {},
  };
  const srv = createServer((req, res) => { void handler(req, res, store, serverContext, pilotAccess); });
  await new Promise<void>(resolve => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  const post = (urlPath: string, body: unknown) =>
    fetch(`${baseUrl}${urlPath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
      },
      body: JSON.stringify(body),
    });
  const conversations = superAgentConversations(store);
  try {
    const chat = await conversations.create({ title: 'HTTP model switch' });

    // Idle switch via HTTP.
    const idleRes = await post(`/cloud-api/super-agent/chats/${chat.id}/model`, { model: 'vela/model-b' });
    assert.equal(idleRes.status, 200);
    const idleJson = await idleRes.json() as { conversation: SuperAgentChat };
    assert.equal(idleJson.conversation.model, 'vela/model-b');

    // Unlisted model returns 400 MODEL_UNAVAILABLE.
    const badRes = await post(`/cloud-api/super-agent/chats/${chat.id}/model`, { model: 'vela/unknown' });
    assert.equal(badRes.status, 400);
    assert.equal((await badRes.json() as { code: string }).code, 'MODEL_UNAVAILABLE');

    // Unknown / unowned conversation ID returns 404.
    const missingRes = await post('/cloud-api/super-agent/chats/00000000-0000-4000-8000-000000000099/model', { model: 'vela/model-a' });
    assert.equal(missingRes.status, 404);

    // Active turn switch via HTTP, including 403 model_not_entitled mapping.
    const turnRes = await post(`/cloud-api/super-agent/chats/${chat.id}/turn`, { requestId: 'http-turn-1', text: 'Build game' });
    assert.equal(turnRes.status, 200);
    const req1 = pilotInputRequestId(chat.id, 'http-turn-1');
    await until(() => pilot.inputs.has(req1), 'HTTP turn running');

    pilot.settingsErrors.push('model_not_entitled');
    const deniedRes = await post(`/cloud-api/super-agent/chats/${chat.id}/model`, { model: 'vela/model-a' });
    assert.equal(deniedRes.status, 403);
    const deniedJson = await deniedRes.json() as { code: string; error: string };
    assert.equal(deniedJson.code, 'MODEL_NOT_ENTITLED');
    assert.equal(deniedJson.error, PILOT_MODEL_SWITCH_MESSAGES.modelNotEntitled);

    const activeRes = await post(`/cloud-api/super-agent/chats/${chat.id}/model`, { model: 'vela/model-a' });
    assert.equal(activeRes.status, 200);
    const activeJson = await activeRes.json() as { conversation: SuperAgentChat };
    assert.equal(activeJson.conversation.model, 'vela/model-a');
    assert.equal(activeJson.conversation.remote?.session?.modelId, 'model-a');

    pilot.emit(reply('1', 'Done'));
    pilot.finish(req1, 'completed');
    await conversations.waitForChat(chat.id);
  } finally {
    await conversations.close();
    await new Promise<void>(resolve => srv.close(() => resolve()));
    process.env = saved;
  }
}));

test('OPEND-6402: model switch while a cloud turn is still preparing past the wait window returns 503 TURN_CONTROL_UNAVAILABLE instead of mutating idle state', () => fixture(async store => {
  const pilot = new FakePilot();
  pilot.models = [
    { provider: 'vela', id: 'model-a', label: 'Model A', default: true },
    { provider: 'vela', id: 'model-b', label: 'Model B', default: false },
  ];
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const chat = await service().create({ title: 'Slow prepare switch', model: 'vela/model-a' });
    let enteredOpen!: () => void;
    const openEntered = new Promise<void>(resolve => { enteredOpen = resolve; });
    let releaseOpen!: () => void;
    const openGate = new Promise<void>(resolve => { releaseOpen = resolve; });

    const originalAccess = runtime.pilotAccess!;
    const slowRuntime = {
      ...runtime,
      pilotAccess: {
        ...originalAccess,
        open: async (...args: Parameters<PilotAccess['open']>) => {
          enteredOpen();
          await openGate;
          return originalAccess.open(...args);
        },
      },
    };

    const startPromise = service().start(chat.id, { requestId: 'prep-turn-1', text: 'Slow startup' }, slowRuntime);
    await openEntered;

    // While start() holds preparingHoldTokens / starting past the 1s wait loop, switchModel must fail with 503 and NOT take the idle branch.
    await assert.rejects(
      service().switchModel(chat.id, { model: 'vela/model-b' }, runtime),
      (err: unknown) => err instanceof CloudTurnError && err.status === 503 && err.code === 'TURN_CONTROL_UNAVAILABLE',
    );
    assert.equal((await onDisk(service(), chat.id)).model, 'vela/model-a', 'preparing turn model on disk must not be mutated');
    assert.equal(pilot.settingsCalls.length, 0);

    // Once preparation completes, the turn starts cleanly on model-a and can then switch mid-turn.
    releaseOpen();
    await startPromise;
    const req1 = pilotInputRequestId(chat.id, 'prep-turn-1');
    await until(() => pilot.inputs.has(req1), 'Slow-prepare turn became active');
    assert.equal((await service().get(chat.id)).model, 'vela/model-a');

    const switched = await service().switchModel(chat.id, { model: 'vela/model-b' }, runtime);
    assert.equal(switched.model, 'vela/model-b');
    assert.equal(pilot.settingsCalls.length, 1);

    pilot.emit(reply('1', 'Done'));
    pilot.finish(req1, 'completed');
    await service().waitForChat(chat.id);
  });
}));

test('OPEND-6402: queued cloud messages follow the latest switched model across drainNextQueued, retired old models, legacy stored item.model, and sendQueuedMessageNow', () => fixture(async store => {
  const pilot = new FakePilot();
  pilot.models = [
    { provider: 'vela', id: 'model-a', label: 'Model A', default: true },
    { provider: 'vela', id: 'model-b', label: 'Model B', default: false },
  ];
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const chat = await service().create({ title: 'Queued model switch', model: 'vela/model-a' });

    // 1. Enqueue while Turn 1 runs on model-a (even if caller passes model-a), edit with model-a, then switch mid-turn to model-b.
    await service().start(chat.id, { requestId: 'q-turn-1', text: 'Turn 1' }, runtime);
    const req1 = pilotInputRequestId(chat.id, 'q-turn-1');
    await until(() => pilot.inputs.has(req1), 'Turn 1 started');

    const queued1 = await service().enqueueMessage(
      chat.id,
      { requestId: 'q-msg-1', text: 'Follow up after switch', model: 'vela/model-a' },
      runtime.pilotAccess,
    );
    assert.equal(queued1.queuedMessages?.length, 1);
    assert.equal(queued1.queuedMessages?.[0]?.model, undefined, 'cloud enqueueMessage must not pin item.model');
    const q1Id = queued1.queuedMessages![0].id;

    const edited1 = await service().updateQueuedMessage(chat.id, q1Id, {
      text: 'Edited follow up after switch',
      model: 'vela/model-a',
    });
    assert.equal(edited1.queuedMessages?.[0]?.model, undefined, 'cloud updateQueuedMessage must not pin item.model');

    const switched1 = await service().switchModel(chat.id, { model: 'vela/model-b' }, runtime);
    assert.equal(switched1.model, 'vela/model-b');
    assert.equal(switched1.remote?.session?.modelId, 'model-b');

    // Finish Turn 1 -> drainNextQueued starts q-msg-1 and keeps model-b without reverting to model-a.
    pilot.emit(reply('1', 'Turn 1 done'));
    pilot.finish(req1, 'completed');
    const reqQ1 = pilotInputRequestId(chat.id, 'q-msg-1');
    await until(() => pilot.inputs.has(reqQ1), 'Queued message 1 drained');
    assert.equal(pilot.sentModels[1], undefined, 'drained queued message must not send stale model-a');
    pilot.emit(reply('2', 'Queued 1 done'));
    pilot.finish(reqQ1, 'completed');
    const afterQ1 = await service().waitForChat(chat.id);
    assert.equal(afterQ1.state, 'idle');
    assert.equal(afterQ1.model, 'vela/model-b');
    assert.equal(afterQ1.remote?.session?.modelId, 'model-b');
    assert.equal(afterQ1.queuedMessages?.length ?? 0, 0);

    // 2. Old model retired after queueing (including legacy stored item.model on disk): switching to model-a lets drainNextQueued succeed.
    await service().start(chat.id, { requestId: 'q-turn-2', text: 'Turn 2 on model-b' }, runtime);
    const req2 = pilotInputRequestId(chat.id, 'q-turn-2');
    await until(() => pilot.inputs.has(req2), 'Turn 2 started');

    const queued2 = await service().enqueueMessage(
      chat.id,
      { requestId: 'q-msg-2', text: 'Queued before model-b retirement' },
      runtime.pilotAccess,
    );
    const q2Id = queued2.queuedMessages![0].id;
    // Simulate a legacy queued item saved with model-b by an older build/replica.
    const liveTurn2 = service().active.get(chat.id)!;
    liveTurn2.chat.queuedMessages![0].model = 'vela/model-b';
    const rawOnDisk = await onDisk(service(), chat.id);
    rawOnDisk.queuedMessages![0].model = 'vela/model-b';
    await writeFile(await service().file(chat.id), JSON.stringify(rawOnDisk));

    // Retire model-b from the catalog and switch mid-turn to model-a.
    pilot.models = [{ provider: 'vela', id: 'model-a', label: 'Model A', default: true }];
    const switched2 = await service().switchModel(chat.id, { model: 'vela/model-a' }, runtime);
    assert.equal(switched2.model, 'vela/model-a');
    assert.equal(switched2.remote?.session?.modelId, 'model-a');
    assert.equal(q2Id, queued2.queuedMessages![0].id);

    pilot.emit(reply('3', 'Turn 2 done'));
    pilot.finish(req2, 'completed');
    const reqQ2 = pilotInputRequestId(chat.id, 'q-msg-2');
    await until(() => pilot.inputs.has(reqQ2), 'Queued message 2 drained despite retired legacy item.model');
    assert.equal(pilot.sentModels[3], undefined, 'drained legacy item must ignore retired item.model');
    pilot.emit(reply('4', 'Queued 2 done'));
    pilot.finish(reqQ2, 'completed');
    const afterQ2 = await service().waitForChat(chat.id);
    assert.equal(afterQ2.state, 'idle');
    assert.equal(afterQ2.error, undefined);
    assert.equal(afterQ2.model, 'vela/model-a');
    assert.equal(afterQ2.remote?.session?.modelId, 'model-a');
    assert.equal(afterQ2.queuedMessages?.length ?? 0, 0);

    // 3. sendQueuedMessageNow also ignores legacy stored item.model and stays on the newly switched model.
    pilot.models = [
      { provider: 'vela', id: 'model-a', label: 'Model A', default: true },
      { provider: 'vela', id: 'model-b', label: 'Model B', default: false },
    ];
    await service().start(chat.id, { requestId: 'q-turn-3', text: 'Turn 3 on model-a' }, runtime);
    const req3 = pilotInputRequestId(chat.id, 'q-turn-3');
    await until(() => pilot.inputs.has(req3), 'Turn 3 started');

    const queued3 = await service().enqueueMessage(
      chat.id,
      { requestId: 'q-msg-3', text: 'Promote now after switch' },
      runtime.pilotAccess,
    );
    const q3Id = queued3.queuedMessages![0].id;
    service().active.get(chat.id)!.chat.queuedMessages![0].model = 'vela/model-a';

    await service().switchModel(chat.id, { model: 'vela/model-b' }, runtime);
    await service().sendQueuedMessageNow(chat.id, q3Id, runtime);

    const reqQ3 = pilotInputRequestId(chat.id, 'q-msg-3');
    await until(() => pilot.inputs.has(reqQ3), 'Promoted queued message 3 started');
    assert.equal(pilot.inputs.get(req3)?.state, 'cancelled');
    assert.equal(pilot.sentModels[5], undefined, 'sendQueuedMessageNow must not revert to legacy item.model');
    pilot.emit(reply('5', 'Promoted done'));
    pilot.finish(reqQ3, 'completed');
    const afterQ3 = await service().waitForChat(chat.id);
    assert.equal(afterQ3.state, 'idle');
    assert.equal(afterQ3.model, 'vela/model-b');
    assert.equal(afterQ3.remote?.session?.modelId, 'model-b');
    assert.equal(afterQ3.queuedMessages?.length ?? 0, 0);
  });
}));

test('OPEND-8648: isSilentEmptyCappedPilotTurn catches 32k-token silent blank turns without affecting normal or mock idle turns', async () => {
  const { isSilentEmptyCappedPilotTurn } = await import('../gateway/super-agent.ts');
  const u1 = { id: 'u-1', role: 'user' as const, text: 'Build a 3D WebGL tourbillon', createdAt: 1 };

  // Model exhausted 32,000 output tokens in hidden reasoning with zero assistant text, tools, or artifacts -> true
  assert.equal(
    isSilentEmptyCappedPilotTurn({ messages: [u1], lastTurnUsage: { inputTokens: 12362, outputTokens: 32000, totalTokens: 48458 } }, 'u-1', new Set()),
    true,
  );
  // Mock / zero-usage empty completion -> false
  assert.equal(
    isSilentEmptyCappedPilotTurn({ messages: [u1], lastTurnUsage: undefined }, 'u-1', new Set()),
    false,
  );
  // Non-empty assistant reply -> false
  assert.equal(
    isSilentEmptyCappedPilotTurn(
      { messages: [u1, { id: 'a-1', role: 'assistant', text: 'Done', createdAt: 2 }], lastTurnUsage: { outputTokens: 32000 } },
      'u-1',
      new Set(),
    ),
    false,
  );
  // Legacy tool messages without structured metadata cannot prove a read-only tail.
  assert.equal(
    isSilentEmptyCappedPilotTurn(
      { messages: [u1, { id: 't-1', role: 'tool', text: 'write', createdAt: 2 }], lastTurnUsage: { outputTokens: 32000 } },
      'u-1',
      new Set(),
    ),
    false,
  );
  // Artifact produced -> false
  assert.equal(
    isSilentEmptyCappedPilotTurn(
      { messages: [u1], lastTurnUsage: { outputTokens: 32000 } },
      'u-1',
      new Set(['design:p1']),
    ),
    false,
  );
});

test('capped Pilot turns distinguish setup reads from saved files, presentations and replies', async () => {
  const { isSilentEmptyCappedPilotTurn, classifySilentPilotIdleFailure } = await import('../gateway/super-agent.ts');
  const user = { id: 'u', role: 'user' as const, text: 'Build a site', createdAt: 1 };
  const tool = (name: string, status: 'failed' | 'completed' = 'completed') => ({
    id: name, role: 'tool' as const, text: name, createdAt: 2,
    toolEvent: { tool: name, callId: name, label: name, status, startedAt: 2 },
  });
  const reply = { id: 'a', role: 'assistant' as const, text: 'Here is the website.', createdAt: 3 };
  const setup = [user, tool('read_skill'), tool('opendesign_project_write'), { ...tool('read'), text: 'read index.html' }];
  const capped = (messages: SuperAgentChat['messages'], outputTokens = 33_000) =>
    isSilentEmptyCappedPilotTurn({ messages, lastTurnUsage: { outputTokens } }, user.id);
  assert.equal(capped([...setup, { ...reply, text: '  ' }, { ...reply, role: 'reasoning' }]), true);
  assert.equal(capped([user, { ...reply, phase: 'commentary' }, ...setup.slice(1)], 16_000), true);
  assert.equal(capped(setup, 15_999), false);
  assert.equal(capped([...setup, reply]), false);
  assert.equal(capped([...setup, tool('opendesign_present'), tool('read')]), false);
  assert.equal(capped([...setup, tool('mcp__opendesign__opendesign_present')]), false);
  assert.equal(capped([...setup, tool('write'), tool('read')]), false);
  assert.equal(capped([...setup, tool('edit')]), false);
  assert.equal(capped([...setup, tool('opendesign_file_write')]), false);
  assert.equal(isSilentEmptyCappedPilotTurn({ messages: setup, lastTurnUsage: { outputTokens: 33_000 } }, user.id, new Set(['design:1'])), false);
  assert.equal(classifySilentPilotIdleFailure({
    messages: [...setup, tool('write', 'failed')], lastTurnUsage: { outputTokens: 33_000 },
  }, user.id)?.terminalCode, 'WRITE_TRUNCATED_EMPTY_TURN');
});

for (const failure of ['WRITE_TRUNCATED_EMPTY_TURN', 'EMPTY_LENGTH_CAPPED_TURN'] as const) {
  for (const result of ['recovered', 'truncated again'] as const) {
    test(`Pilot continues ${failure} once in the same session: ${result}`, () => fixture(async store => {
      const pilot = new FakePilot();
      await cloudService(store, pilot, async ({ service, runtime, restart, grants }) => {
        const chat = await service().create({ engine: 'codex' });
        const first = pilotInputRequestId(chat.id, 'req-site');
        const { tool, highUsageReply } = pilotMediaTurn(pilot);
        await service().start(chat.id, { requestId: 'req-site', text: 'Build a site' }, runtime);
        await until(() => pilot.inputs.has(first), 'first input accepted');
        const truncate = (requestId: string) => {
          if (failure === 'WRITE_TRUNCATED_EMPTY_TURN') {
            tool('write', {}, { error: 'Incomplete arguments' }, 'error');
          } else {
            highUsageReply();
          }
          pilot.finish(requestId, 'completed');
        };
        if (failure === 'EMPTY_LENGTH_CAPPED_TURN') {
          tool('read_skill', { name: 'prototype' }, {});
          tool('opendesign_project_write', { studio: 'design', action: 'create', scenario: 'prototype' }, { projectId: 'blank-site' });
          tool('read', { path: 'index.html' }, { text: 'starter' });
        }
        truncate(first);
        await until(() => pilot.sent.length === 2, 'continuation accepted');
        const next = pilot.sent[1];
        assert.notEqual(next, first);
        const running = await service().get(chat.id);
        assert.equal(running.remote?.activeInput?.sessionId, 's-1');
        assert.equal(running.remote?.activeInput?.originalRequestId, first);
        assert.equal(running.remote?.activeInput?.requestId, next);
        assert.equal(grants.opened, 1);
        assert.deepEqual(pilot.mediaPolicies[1], pilot.mediaPolicies[0]);
        assert.match(pilot.texts[1], /token limit.*one write per file.*opendesign_present/s);
        if (result === 'recovered') {
          pilot.emit(reply(String(pilot.events_.length + 1), 'Website ready.'));
          pilot.finish(next, 'completed');
        } else {
          if (failure === 'WRITE_TRUNCATED_EMPTY_TURN') {
            await restart();
            await service().resumeDetachedPilotTurns(() => runtime);
          }
          truncate(next);
        }
        await until(async () => pilot.sent.length > 2 || (await service().get(chat.id)).state !== 'running', 'continuation settled');
        assert.equal(pilot.sent.length, 2);
        const done = await service().waitForChat(chat.id);
        assert.equal(done.messages.filter(m => m.role === 'user').length, 1);
        assert.equal(done.remote?.activeInput, undefined);
        if (result === 'recovered') {
          assert.equal(done.state, 'idle', done.error);
          assert.equal(done.messages.at(-1)?.text, 'Website ready.');
          assert.equal(done.lastTurnUsage?.outputTokens, failure === 'EMPTY_LENGTH_CAPPED_TURN' ? 33_004 : 2);
        } else {
          assert.equal(done.state, 'failed');
          assert.match(done.error ?? '', failure === 'EMPTY_LENGTH_CAPPED_TURN' ? /token limit/ : /writing was interrupted/);
        }
      });
    }));
  }
}

test('Pilot accepts a final answer, a completed present or a saved file after high usage without continuing', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const chat = await service().create({ engine: 'codex' });
    const { tool, highUsageReply } = pilotMediaTurn(pilot);
    for (const completion of ['reply', 'present', 'write']) {
      await service().start(chat.id, { requestId: completion, text: 'Update the site' }, runtime);
      const id = pilotInputRequestId(chat.id, completion);
      await until(() => pilot.inputs.has(id), 'input accepted');
      tool('read', { path: 'index.html' }, { text: 'starter' });
      if (completion === 'present') tool('opendesign_present', { target: 'artifact' }, { presented: true });
      if (completion === 'write') tool('write', { path: 'index.html' }, { ok: true });
      highUsageReply(completion === 'reply' ? 'Done.' : '');
      pilot.finish(id, 'completed');
      await until(async () => pilot.sent.at(-1) !== id || (await service().get(chat.id)).state === 'idle', 'normal idle');
      assert.equal(pilot.sent.at(-1), id);
    }
    assert.equal(pilot.sent.length, 3);
  });
}));

test('Pilot checks the continuation independently of an earlier successful CSS write', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime }) => {
    const chat = await service().create({ engine: 'codex' });
    const { tool, highUsageReply } = pilotMediaTurn(pilot);
    await service().start(chat.id, { requestId: 'site', text: 'Build a site' }, runtime);
    await until(() => pilot.sent.length === 1, 'first input');
    tool('write', { path: 'assets/main.css', content: 'body{}' }, { ok: true });
    tool('write', {}, { error: 'Incomplete arguments' }, 'error');
    pilot.finish(pilot.sent[0], 'completed');
    await until(() => pilot.sent.length === 2, 'continuation');
    tool('read', { path: 'index.html' }, { text: 'starter' });
    highUsageReply();
    pilot.finish(pilot.sent[1], 'completed');
    const done = await service().waitForChat(chat.id);
    assert.equal(done.state, 'failed');
    assert.match(done.error ?? '', /token limit/);
    assert.equal(pilot.sent.length, 2);
  });
}));

test('Pilot preserves turn and attempt usage through restarts without charging old usage twice', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime, restart }) => {
    const chat = await service().create({ engine: 'codex' });
    const { tool, highUsageReply } = pilotMediaTurn(pilot);
    await service().start(chat.id, { requestId: 'site', text: 'Build a site' }, runtime);
    await until(() => pilot.sent.length === 1, 'first input');
    highUsageReply();
    pilot.finish(pilot.sent[0], 'completed');
    await until(() => pilot.sent.length === 2, 'continuation');
    highUsageReply();
    await until(async () => (await service().get(chat.id)).lastTurnUsage?.outputTokens === 66_000, 'both capped replies');
    for (const total of [66_001, 66_002]) {
      await restart();
      await service().resumeDetachedPilotTurns(() => runtime);
      tool('read', { path: 'index.html' }, { text: 'starter' });
      await until(async () => (await service().get(chat.id)).remote?.cursor?.value === pilot.events_.at(-1)?.cursor, 'read settled');
      const running = await service().get(chat.id);
      assert.equal(running.lastTurnUsage?.outputTokens, total);
      assert.equal(running.threadUsage?.outputTokens, total);
      assert.equal(running.turnActivity?.usage?.outputTokens, total);
      assert.equal(running.turnUsageDeltas?.['1']?.outputTokens, total);
    }
    pilot.finish(pilot.sent[1], 'completed');
    const done = await service().waitForChat(chat.id);
    assert.equal(done.state, 'failed');
    assert.match(done.error ?? '', /token limit/);
    assert.equal(done.lastTurnUsage?.outputTokens, 66_002);
    assert.equal(pilot.sent.length, 2);
  });
}));

test('Pilot continuation and pickup keep the original deadline and do not reuse the first cap', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime, restart }) => {
    const chat = await service().create({ engine: 'codex' });
    const { tool, highUsageReply } = pilotMediaTurn(pilot);
    await service().start(chat.id, { requestId: 'site', text: 'Build a site' }, runtime);
    await until(() => pilot.sent.length === 1, 'first input');
    const first = service().active.get(chat.id)!;
    const startedAt = first.turnStartedAt;
    const deadline = first.turnDeadlineAt;
    highUsageReply();
    pilot.finish(pilot.sent[0], 'completed');
    await until(() => pilot.sent.length === 2, 'continuation');
    await restart();
    assert.equal((await onDisk(service(), chat.id)).remote?.activeInput?.startedAt, startedAt);
    await service().resumeDetachedPilotTurns(() => runtime);
    const resumed = service().active.get(chat.id)!;
    assert.equal(resumed.turnStartedAt, startedAt);
    assert.equal(resumed.turnDeadlineAt, deadline);
    tool('read', { path: 'index.html' }, { text: 'starter' });
    pilot.finish(pilot.sent[1], 'completed');
    const done = await service().waitForChat(chat.id);
    assert.equal(done.lastTurnUsage?.outputTokens, 33_001);
    assert.equal(done.state, 'idle', 'the resumed input only used one output token');
  });
}));

test('Pilot cancels an unfinished continuation at the original time limit after restart', () => fixture(async store => {
  const pilot = new FakePilot();
  const limitMs = 2_400;
  setPilotTurnLimitMs(limitMs);
  try {
    await cloudService(store, pilot, async ({ service, runtime, restart }) => {
      const chat = await service().create({ engine: 'codex' });
      await service().start(chat.id, { requestId: 'site', text: 'Build a site' }, runtime);
      await until(() => pilot.sent.length === 1, 'initial input');
      const started = service().active.get(chat.id)!.turnStartedAt;
      await delay(Math.max(0, started + 1_300 - Date.now()));
      pilotMediaTurn(pilot).highUsageReply();
      pilot.finish(pilot.sent[0], 'completed');
      await until(() => pilot.sent.length === 2, 'continuation');
      await restart();
      await service().resumeDetachedPilotTurns(() => runtime);
      assert.equal(service().active.get(chat.id)?.turnDeadlineAt, started + limitMs);
      const done = await service().waitForChat(chat.id);
      assert.equal(done.errorCode, 'TIMEOUT');
      assert.equal(done.turnLimitMs, limitMs);
      assert.equal(pilot.inputs.get(pilot.sent[1])?.state, 'cancelled');
      assert.equal(pilot.sent.length, 2);
    });
  } finally {
    setPilotTurnLimitMs(undefined);
  }
}));

test('Pilot keeps a read-only cap retryable without sending write instructions or reporting lost access', () => fixture(async store => {
  const pilot = new FakePilot();
  setPilotWriteAccess(store.directory, async () => false);
  try {
    await cloudService(store, pilot, async ({ service, runtime }) => {
      const chat = await service().create({ engine: 'codex' });
      await service().start(chat.id, { requestId: 'read', text: 'Explain the layout' }, runtime);
      await until(() => pilot.sent.length === 1, 'first input');
      pilotMediaTurn(pilot).highUsageReply();
      pilot.finish(pilot.sent[0], 'completed');
      const done = await service().waitForChat(chat.id);
      assert.match(done.error ?? '', /token limit/);
      assert.equal(pilot.sent.length, 1);
    });
  } finally {
    setPilotWriteAccess(store.directory, undefined);
  }
}));

test('Pilot recognizes prefixed interrupted writes but never retries a denied complete write', async () => {
  const { classifySilentPilotIdleFailure } = await import('../gateway/super-agent.ts');
  const user = { id: 'user', role: 'user' as const, text: 'Edit the site', createdAt: 1 };
  const write = (inputPreview: string, outputPreview: string) => ({
    id: 'tool', role: 'tool' as const, text: 'Write', createdAt: 2,
    toolEvent: { tool: 'mcp__opendesign__opendesign_file_write', callId: 'w', label: 'Write', status: 'failed' as const,
      startedAt: 2, inputPreview, outputPreview },
  });
  const truncated = write('{}', 'Incomplete arguments');
  assert.equal(classifySilentPilotIdleFailure({ messages: [user, truncated] }, user.id)?.terminalCode, 'WRITE_TRUNCATED_EMPTY_TURN');
  const denied = write('{"path":"index.html","content":"hello"}', 'Permission denied');
  for (const tool of ['write', 'edit', denied.toolEvent.tool]) {
    const message = { ...denied, toolEvent: { ...denied.toolEvent, tool } };
    assert.equal(classifySilentPilotIdleFailure({ messages: [user, message], lastTurnUsage: { outputTokens: 33_000 } }, user.id), undefined);
  }
});

test('Pilot Stop cancels the continuation and releases its grant without another send', () => fixture(async store => {
  const pilot = new FakePilot();
  await cloudService(store, pilot, async ({ service, runtime, grants }) => {
    const chat = await service().create({ engine: 'codex' });
    await service().start(chat.id, { requestId: 'req-site', text: 'Build a site' }, runtime);
    await until(() => pilot.sent.length === 1, 'initial input accepted');
    pilot.emit({ ...reply('1', ''), calls: [{ id: 'unsettled', name: 'write', arguments: {} }], outcome: 'toolUse' } as SettledEvent);
    pilot.finish(pilot.sent[0], 'completed');
    await until(() => pilot.sent.length === 2, 'continuation accepted');
    assert.equal((await readGrantFile(store, chat.id))?.requestId, pilot.sent[1]);
    assert.equal((await service().stop(chat.id)).state, 'cancelled');
    assert.equal(pilot.inputs.get(pilot.sent[1])?.state, 'cancelled');
    assert.equal(pilot.sent.length, 2);
    assert.equal(grants.revoked, 1);
  });
}));

test('OPEND-8706: classifySilentPilotIdleFailure turns interrupted mid-write turns into retryable failures without affecting recovered turns', async () => {
  const { classifySilentPilotIdleFailure, isInterruptedPilotWriteTurn } = await import('../gateway/super-agent.ts');
  const u1 = { id: 'u-1', role: 'user' as const, text: 'Build a multi-file dashboard prototype', createdAt: 1 };
  const created = {
    id: 't-create',
    role: 'tool' as const,
    text: 'opendesign_project_write',
    createdAt: 2,
    toolEvent: { id: 'tc-1', tool: 'opendesign_project_write', label: 'Create project', status: 'completed' as const, startedAt: 2, finishedAt: 3 },
  };
  const runningWrite = {
    id: 't-write',
    role: 'tool' as const,
    text: 'write',
    createdAt: 4,
    toolEvent: { id: 'tc-2', tool: 'write', label: 'Write index.html', status: 'running' as const, startedAt: 4 },
  };

  // Truncated mid-write ending abruptly at tail -> retryable WRITE_TRUNCATED_EMPTY_TURN
  const truncated = classifySilentPilotIdleFailure({ messages: [u1, created, runningWrite], lastTurnUsage: undefined }, 'u-1', new Set(['design:p1']));
  assert.equal(truncated?.terminalCode, 'WRITE_TRUNCATED_EMPTY_TURN');
  assert.equal(truncated?.reason, 'write_truncated_turn');
  assert.match(truncated?.error ?? '', /Click Retry/);

  // Model recovered later in the same turn with a completed present + assistant reply -> stays idle
  const recovered = classifySilentPilotIdleFailure(
    {
      messages: [
        u1,
        created,
        runningWrite,
        {
          id: 't-present',
          role: 'tool' as const,
          text: 'opendesign_present',
          createdAt: 5,
          toolEvent: { id: 'tc-3', tool: 'opendesign_present', label: 'Present', status: 'completed' as const, startedAt: 5, finishedAt: 6 },
        },
        { id: 'a-1', role: 'assistant' as const, text: 'Rebuilt and live in preview.', createdAt: 7 },
      ],
      lastTurnUsage: undefined,
    },
    'u-1',
    new Set(['design:p1']),
  );
  assert.equal(recovered, undefined);

  // Completed write + assistant reply (normal turn) -> false
  assert.equal(
    isInterruptedPilotWriteTurn(
      {
        messages: [
          u1,
          { ...runningWrite, toolEvent: { ...runningWrite.toolEvent, status: 'completed' as const, finishedAt: 5 } },
          { id: 'a-2', role: 'assistant' as const, text: 'Done.', createdAt: 6 },
        ],
      },
      'u-1',
    ),
    false,
  );

  // Prior turn's unsettled write does not poison a fresh clean turn -> false
  const u2 = { id: 'u-2', role: 'user' as const, text: 'Just answer a quick question', createdAt: 10 };
  assert.equal(
    isInterruptedPilotWriteTurn(
      { messages: [u1, runningWrite, u2, { id: 'a-3', role: 'assistant' as const, text: 'Sure!', createdAt: 11 }] },
      'u-2',
    ),
    false,
  );

  // Truncated empty-args write that Pilot settled as `failed` at turn tail with no assistant reply -> retryable WRITE_TRUNCATED_EMPTY_TURN
  const failedTruncatedWrite = {
    id: 't-write-failed',
    role: 'tool' as const,
    text: 'write',
    createdAt: 5,
    toolEvent: {
      id: 'tc-4',
      tool: 'write',
      label: 'Write file',
      status: 'failed' as const,
      inputPreview: '{}',
      startedAt: 5,
      finishedAt: 6,
    },
  };
  const failedAtTail = classifySilentPilotIdleFailure(
    { messages: [u1, created, failedTruncatedWrite], lastTurnUsage: undefined },
    'u-1',
    new Set(['design:p1']),
  );
  assert.equal(failedAtTail?.terminalCode, 'WRITE_TRUNCATED_EMPTY_TURN');

  // Policy-blocked write (read-only project) is NOT misclassified as truncated write -> false
  const blockedWrite = {
    ...failedTruncatedWrite,
    toolEvent: { ...failedTruncatedWrite.toolEvent, status: 'blocked' as const },
  };
  assert.equal(
    isInterruptedPilotWriteTurn({ messages: [u1, created, blockedWrite] }, 'u-1'),
    false,
  );

  // Failed write followed by an assistant explanation -> stays idle (false)
  assert.equal(
    isInterruptedPilotWriteTurn(
      { messages: [u1, created, failedTruncatedWrite, { id: 'a-4', role: 'assistant' as const, text: 'Could not write because path was invalid.', createdAt: 7 }] },
      'u-1',
    ),
    false,
  );
});

test('OPEND-8724: refreshDesignArtifactPreviewUrls re-signs expired om_dpt_ tokens on read and strips stale tokens without signer', async () => {
  const { refreshDesignArtifactPreviewUrls } = await import('../gateway/super-agent.ts');
  const makeToken = (iatSec: number, expSec: number, sig: string) =>
    `om_dpt_${Buffer.from(JSON.stringify({ typ: 'om_design_preview', iat: iatSec, exp: expSec })).toString('base64url')}.${sig}`;

  const nowMs = Date.UTC(2026, 11, 23, 12, 0, 0);
  const nowSec = Math.floor(nowMs / 1000);
  const projectId = 'cb02aaf6-648a-5198-819c-a149f809bc04';
  const expiredTok = makeToken(nowSec - 18_000, nowSec - 14_400, 'expiredsig');
  const freshTok = makeToken(nowSec, nowSec + 3600, 'freshsig');
  const freshBase = `https://preview.example.test/motion-api/design/raw/${projectId}/~t/${freshTok}/`;

  // 1. Expired persisted om_dpt_ token is re-signed in place (preserving entry + rev)
  const expiredChat = {
    artifacts: [
      {
        id: `design:${projectId}`,
        kind: 'design-project' as const,
        title: 'Kai Wen Portfolio',
        projectId,
        entry: 'index.html',
        revision: '1',
        url: `https://preview.example.test/motion-api/design/raw/${projectId}/~t/${expiredTok}/index.html?rev=1`,
        createdAt: 1,
        updatedAt: 2,
      },
    ],
  };
  const refreshed = refreshDesignArtifactPreviewUrls(expiredChat, () => freshBase, nowMs);
  assert.equal(refreshed, true);
  assert.equal(expiredChat.artifacts[0].url, `${freshBase}index.html?rev=1`);

  // 2. Still-valid token (>5 min left) stays untouched when forceRefresh is false, and rotates when forceRefresh is true
  const validTok = makeToken(nowSec - 600, nowSec + 3000, 'validsig');
  const validUrl = `https://preview.example.test/motion-api/design/raw/${projectId}/~t/${validTok}/index.html?rev=2`;
  const validChat = {
    artifacts: [
      { ...expiredChat.artifacts[0], revision: '2', url: validUrl },
    ],
  };
  assert.equal(refreshDesignArtifactPreviewUrls(validChat, () => freshBase, nowMs), false);
  assert.equal(validChat.artifacts[0].url, validUrl);
  assert.equal(refreshDesignArtifactPreviewUrls(validChat, () => freshBase, nowMs, { forceRefresh: true }), true);
  assert.equal(validChat.artifacts[0].url, `${freshBase}index.html?rev=2`);

  // 3. Without a cloud signer, expired om_dpt_ token is stripped back to local raw route (never serves dead token)
  const localChat = {
    artifacts: [
      {
        ...expiredChat.artifacts[0],
        url: `https://preview.example.test/motion-api/design/raw/${projectId}/~t/${expiredTok}/index.html?rev=1`,
      },
    ],
  };
  assert.equal(refreshDesignArtifactPreviewUrls(localChat, () => undefined, nowMs), true);
  assert.equal(localChat.artifacts[0].url, `/motion-api/design/raw/${projectId}/index.html?rev=1`);
  assert.doesNotMatch(localChat.artifacts[0].url ?? '', /om_dpt_/);
});

test('TV adaptation presents only the validated built canvas even if Pilot skips or repeats present', () => fixture(async store => {
  for (const explicit of [false, true]) {
    const pilot = new FakePilot();
    await cloudService(store, pilot, async ({ service, runtime }) => {
      const chat = await service().create({ title: 'TV' });
      const requestId = 'tv-build-' + Number(explicit);
      await service().start(chat.id, { requestId, text: 'Build the approved script', mode: 'tv', interactionTrack: 'direct' }, runtime);
      const id = pilotInputRequestId(chat.id, requestId);
      await until(() => pilot.inputs.has(id), 'Pilot received the build request');
      const { tool, finish } = pilotMediaTurn(pilot);
      const studio = { studio: 'tv', action: 'adapt_drama' };
      const args = { ...studio, params: { subAction: 'build_workflow' } };
      const ids = { projectId: 'project-1', canvasId: 'canvas-1' };
      const embedPath = '/opentv-app/projects/project-1/canvas/canvas-1?cloud=1&embed=studio';
      const saved = { ...studio, ...ids, subAction: 'build_workflow', status: 'succeeded', phase: 'workflow', embedPath,
        workflow: { ...ids, adaptedTitle: 'The letter', shots: [{ title: 'Letter' }] } };
      tool('opendesign_studio_action', args, { ...saved, projectId: 'wrong' });
      tool('opendesign_studio_action', args, { ...saved, embedPath: 'https://example.org/other' });
      tool('opendesign_studio_action', args, { ...saved, status: 'failed' });
      tool('mcp__opendesign__opendesign_studio_action', args, saved);
      if (explicit) tool('opendesign_present', { target: 'artifact', studio: 'tv', ...ids }, {
        artifact: { id: 'tv:project-1:canvas-1', ...ids, title: 'The letter', kind: 'web', url: embedPath },
      });
      finish(id, {});
      const done = await service().waitForChat(chat.id);
      assert.equal(done.state, 'idle', done.error);
      assert.equal(done.artifacts.length, 1);
      assert.equal(done.artifacts[0].id, 'tv:project-1:canvas-1');
      assert.equal(done.artifacts[0].url, embedPath);
      assert.ok(done.artifacts[0].presentedAt);
    });
  }
}));
