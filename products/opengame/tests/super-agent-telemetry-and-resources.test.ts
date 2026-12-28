import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startAgentBridge } from '../gateway/agent-bridge.ts';
import type { AssetAgentRpc } from '../gateway/asset-chat.ts';
import {
  MAX_SUPER_AGENT_TOKEN_COUNT,
  SuperAgentConversations,
  addSuperAgentUsage,
  computeTurnUsageDelta,
  normalizeSuperAgentUsage,
} from '../gateway/super-agent.ts';
import { clearWorkspaceResourceCache, collectWorkspaceResources } from '../gateway/super-agent-resources.ts';
import { pluginRoot } from '../hyperframes.ts';
import { Phase1Service } from '../phase1.ts';
import { startServer } from '../server.ts';
import { AGENT_RUNTIMES_API } from '../shared/agent-runtimes.ts';
import {
  SUPER_AGENT_TOOL_CALL_HEAD_LIMIT,
  SUPER_AGENT_TOOL_CALL_MAX_RETAINED,
  SUPER_AGENT_TOOL_CALL_TAIL_LIMIT,
  recordSuperAgentTurnTrace,
} from '../shared/super-agent-session-tracking.ts';
import type { SuperAgentChat, SuperAgentMessage } from '../shared/super-agent.ts';
import { saveTrackingPreference } from '../shared/tracking.ts';
import { createTracker, validProperties, type PendingEvent } from '../tracking/core.ts';
import { omEvents } from '../tracking/events.ts';
import { TurnTiming } from '../gateway/super-agent-timing.ts';
import { fixture } from './fixtures.ts';

test('turn timing sums generation gaps and excludes overlapping tools and approval waits once', () => {
  const timing = new TurnTiming();
  timing.startedAt = 100;
  assert.equal(timing.modelDurationMs(), undefined);
  timing.finishedAt = 200;
  timing.recordWait('tool:second', 130, 160);
  timing.recordWait('tool:first', 110, 145);
  timing.recordWait('approval:one', 125, 135);
  timing.recordWait('approval:two', 170, 180);
  assert.equal(timing.modelDurationMs(), 40);
  timing.recordWait('tool:unfinished', 190);
  assert.equal(timing.modelDurationMs(), undefined);
  timing.recordWait('tool:unfinished', 190, 210);
  assert.equal(timing.modelDurationMs(), 30);
  timing.providerDurationMs = 0;
  assert.equal(timing.modelDurationMs(), 0);
});

test('provider cache aliases preserve zero, absence and inclusive input across bridge hops', () => {
  const expected = { inputTokens: 90, cachedInputTokens: 50, cacheWriteInputTokens: 10, outputTokens: 6, totalTokens: 96 };
  for (const raw of [
    { input_tokens: 30, cache_read_input_tokens: 50, cache_creation_input_tokens: 10, output_tokens: 6 },
    { inputTokens: 90, cachedReadTokens: 50, cachedWriteTokens: 10, outputTokens: 6 },
    { inputTokens: 30, cacheReadTokens: 50, cacheWriteTokens: 10, outputTokens: 6, totalTokens: 96 },
    { inputTokens: 90, cacheReadInputTokens: 50, cacheCreationInputTokens: 10, outputTokens: 6 },
    { input_tokens: 90, input_tokens_details: { cached_tokens: 50 }, cache_write_input_tokens: 10, output_tokens: 6 },
    { prompt_tokens: 90, prompt_tokens_details: { cached_tokens: 50 }, cacheWriteInputTokens: 10, completion_tokens: 6 },
  ]) {
    const usage = normalizeSuperAgentUsage(raw);
    assert.deepEqual(usage, expected);
    assert.deepEqual(normalizeSuperAgentUsage(usage), expected);
  }
  assert.deepEqual(normalizeSuperAgentUsage({ prompt_tokens: 90, prompt_cache_hit_tokens: 50, prompt_cache_miss_tokens: 40 }),
    { inputTokens: 90, cachedInputTokens: 50 });
  assert.deepEqual(normalizeSuperAgentUsage({ cachedReadTokens: 0, cachedWriteTokens: 0 }),
    { cachedInputTokens: 0, cacheWriteInputTokens: 0 });
  assert.deepEqual(normalizeSuperAgentUsage({ total_tokens: 10 }), { totalTokens: 10 });
  assert.deepEqual(normalizeSuperAgentUsage({ cache_creation_input_tokens: 0 }), { cacheWriteInputTokens: 0 });
  assert.deepEqual(addSuperAgentUsage({ cacheWriteInputTokens: 5 }, { cacheWriteInputTokens: 3 }), { cacheWriteInputTokens: 8 });
  assert.deepEqual(computeTurnUsageDelta({ totalTokens: 12 }, expected), { totalTokens: 12 });
  assert.deepEqual(computeTurnUsageDelta({ totalTokens: 102 }, expected), { totalTokens: 6 });
});

test('usage normalization and delta helpers capture cached/reasoning tokens, multi-turn deltas, resets, and >86.4M counts', () => {
  const normalized = normalizeSuperAgentUsage({
    inputTokens: 120_000_000,
    cachedInputTokens: 90_000_000,
    outputTokens: 15_000_000,
    reasoningOutputTokens: 8_000_000,
    totalTokens: 135_000_000,
  });
  assert.deepEqual(normalized, {
    inputTokens: 120_000_000,
    cachedInputTokens: 90_000_000,
    outputTokens: 15_000_000,
    reasoningOutputTokens: 8_000_000,
    thoughtTokens: 8_000_000,
    totalTokens: 135_000_000,
  });

  // Snake-case / Claude cache_read_input_tokens also normalize cleanly and clamp only at MAX_SUPER_AGENT_TOKEN_COUNT.
  const snake = normalizeSuperAgentUsage({
    input_tokens: 95_000_000,
    cache_read_input_tokens: 40_000_000,
    output_tokens: 5_000_000,
    reasoning_output_tokens: 2_000_000,
  });
  assert.deepEqual(snake, {
    inputTokens: 135_000_000,
    cachedInputTokens: 40_000_000,
    outputTokens: 5_000_000,
    reasoningOutputTokens: 2_000_000,
    thoughtTokens: 2_000_000,
    totalTokens: 140_000_000,
  });

  const capped = normalizeSuperAgentUsage({ inputTokens: MAX_SUPER_AGENT_TOKEN_COUNT + 500 });
  assert.equal(capped?.inputTokens, MAX_SUPER_AGENT_TOKEN_COUNT);
  assert.equal(normalizeSuperAgentUsage({
    inputTokens: MAX_SUPER_AGENT_TOKEN_COUNT - 1, outputTokens: 2,
  })?.totalTokens, MAX_SUPER_AGENT_TOKEN_COUNT);

  // Per-turn delta subtraction across turns on the same thread.
  const turn1 = {
    inputTokens: 100_000_000,
    cachedInputTokens: 60_000_000,
    outputTokens: 10_000_000,
    reasoningOutputTokens: 4_000_000,
    thoughtTokens: 4_000_000,
    totalTokens: 110_000_000,
  };
  const turn2Cumulative = {
    inputTokens: 165_000_000,
    cachedInputTokens: 110_000_000,
    outputTokens: 18_000_000,
    reasoningOutputTokens: 7_500_000,
    thoughtTokens: 7_500_000,
    totalTokens: 183_000_000,
  };
  const turn2Delta = computeTurnUsageDelta(turn2Cumulative, turn1);
  assert.deepEqual(turn2Delta, {
    inputTokens: 65_000_000,
    cachedInputTokens: 50_000_000,
    outputTokens: 8_000_000,
    reasoningOutputTokens: 3_500_000,
    thoughtTokens: 3_500_000,
    totalTokens: 73_000_000,
  });

  // Thread counter reset (cumulative smaller than baseline) treats the new reading as a fresh turn.
  const resetReading = { inputTokens: 1200, outputTokens: 300, totalTokens: 1500 };
  assert.deepEqual(computeTurnUsageDelta(resetReading, turn2Cumulative), resetReading);

  // Additive accumulation helper for per-turn engines (Claude / ACP).
  assert.deepEqual(
    addSuperAgentUsage(
      { inputTokens: 1000, cachedInputTokens: 400, outputTokens: 200, totalTokens: 1200 },
      { inputTokens: 500, cachedInputTokens: 300, outputTokens: 100, totalTokens: 600 },
    ),
    { inputTokens: 1500, cachedInputTokens: 700, outputTokens: 300, totalTokens: 1800 },
  );
});

test('SuperAgentConversations tracks multi-turn Codex usage deltas, >86.4M tokens, cached/reasoning tokens, and real compaction counts', () =>
  fixture(async store => {
    const phase1 = new Phase1Service(store, pluginRoot, {
      origin: () => 'http://127.0.0.1:4173',
      nativeUrl: () => undefined,
      openProject: async () => {},
      mutation: async fn => fn(),
      cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
    });
    const tracked: PendingEvent[] = [];
    const tracking = createTracker({
      registry: omEvents,
      entrypoint: 'worker',
      enabled: true,
      flushIntervalMs: 0,
      send: async batch => {
        tracked.push(...batch);
        return 'accepted';
      },
    });

    let turnCounter = 0;
    class MultiTurnTelemetryCodexRpc {
      private onMessage: (m: any) => void;
      constructor(_bin: string, _cwd: string, onMessage: (m: any) => void) {
        this.onMessage = onMessage;
      }
      send() {}
      async request(method: string) {
        if (method === 'initialize') return { userAgent: 'codex-cli 0.166.0' };
        if (method === 'model/list') return { data: [] };
        if (method === 'thread/start' || method === 'thread/resume') {
          return { thread: { id: 'codex-telemetry-thread-1' }, model: 'gpt-5.3-codex' };
        }
        if (method === 'turn/start') {
          turnCounter += 1;
          const currentTurn = turnCounter;
          setImmediate(() => {
            if (currentTurn === 1) {
              // Turn 1 exceeds the legacy 86_400_000 duration cap and experiences 2 compactions (1 item + 1 notification).
              this.onMessage({
                method: 'item/completed',
                params: { item: { id: 'cmp-1', type: 'contextCompaction' } },
              });
              // Duplicate item id must not double-count.
              this.onMessage({
                method: 'thread/compacted',
                params: { itemId: 'cmp-1' },
              });
              this.onMessage({
                method: 'context_compacted',
                params: { threadId: 'codex-telemetry-thread-1' },
              });
              this.onMessage({
                method: 'thread/tokenUsage/updated',
                params: {
                  tokenUsage: {
                    total: {
                      inputTokens: 100_000_000,
                      cachedInputTokens: 60_000_000,
                      cacheWriteInputTokens: 500,
                      outputTokens: 20_000_000,
                      reasoningOutputTokens: 5_000_000,
                      totalTokens: 120_000_000,
                    },
                  },
                },
              });
              this.onMessage({ method: 'item/completed', params: { item: { id: 'a1', type: 'agentMessage', text: 'Turn 1 done.' } } });
              this.onMessage({ method: 'turn/completed', params: { turn: { id: 't1', status: 'completed' } } });
            } else {
              // Turn 2 emits cumulative thread totals; gateway must compute per-turn delta instead of overwriting with cumulative.
              this.onMessage({
                method: 'codex/event/context_compacted',
                params: { threadId: 'codex-telemetry-thread-1' },
              });
              this.onMessage({
                method: 'thread/tokenUsage/updated',
                params: {
                  tokenUsage: {
                    total: {
                      inputTokens: 145_000_000,
                      cachedInputTokens: 92_000_000,
                      cacheWriteInputTokens: 500,
                      outputTokens: 32_000_000,
                      reasoningOutputTokens: 9_000_000,
                      totalTokens: 177_000_000,
                    },
                  },
                },
              });
              this.onMessage({ method: 'thread/tokenUsage/updated', params: { tokenUsage: { total: { totalTokens: 177_000_000 } } } });
              this.onMessage({ method: 'item/completed', params: { item: { id: 'a2', type: 'agentMessage', text: 'Turn 2 done.' } } });
              this.onMessage({ method: 'turn/completed', params: { turn: { id: 't2', status: 'completed' } } });
            }
          });
          return { turn: { id: `t${currentTurn}` } };
        }
        return {};
      }
      close() {}
    }

    const conversations = new SuperAgentConversations(store, {
      tracking,
      resolve: async () => '/usr/local/bin/codex',
      rpc: MultiTurnTelemetryCodexRpc as any,
    });

    const chat = await conversations.create({ engine: 'codex', title: 'Telemetry check' });
    const runtime = { origin: 'http://127.0.0.1:4173', phase1: () => phase1 };

    await conversations.start(chat.id, { requestId: 'req-tel-1', text: 'First turn' }, runtime);
    const afterTurn1 = await conversations.waitForChat(chat.id);
    assert.ok(afterTurn1.modelDurationMs! >= 0);
    assert.deepEqual(afterTurn1.lastTurnUsage, {
      inputTokens: 100_000_000,
      cachedInputTokens: 60_000_000,
      cacheWriteInputTokens: 500,
      outputTokens: 20_000_000,
      reasoningOutputTokens: 5_000_000,
      thoughtTokens: 5_000_000,
      totalTokens: 120_000_000,
    });
    assert.deepEqual(afterTurn1.threadUsage, afterTurn1.lastTurnUsage);
    assert.deepEqual(afterTurn1.turnUsageDeltas?.['1'], afterTurn1.lastTurnUsage);

    await conversations.start(chat.id, { requestId: 'req-tel-2', text: 'Second turn' }, runtime);
    const afterTurn2 = await conversations.waitForChat(chat.id);
    assert.deepEqual(afterTurn2.lastTurnUsage, {
      inputTokens: 45_000_000,
      cachedInputTokens: 32_000_000,
      cacheWriteInputTokens: 0,
      outputTokens: 12_000_000,
      reasoningOutputTokens: 4_000_000,
      thoughtTokens: 4_000_000,
      totalTokens: 57_000_000,
    });
    assert.deepEqual(afterTurn2.threadUsage, {
      inputTokens: 145_000_000,
      cachedInputTokens: 92_000_000,
      cacheWriteInputTokens: 500,
      outputTokens: 32_000_000,
      reasoningOutputTokens: 9_000_000,
      thoughtTokens: 9_000_000,
      totalTokens: 177_000_000,
    });
    assert.equal(afterTurn2.turnUsageDeltas?.['1']?.totalTokens, 120_000_000);
    assert.deepEqual(afterTurn2.turnUsageDeltas?.['2'], afterTurn2.lastTurnUsage);

    await tracking.flush();
    const turnEvents = tracked.filter(e => e.event === 'super_agent_turn_result');
    assert.equal(turnEvents.length, 2);
    for (const ev of turnEvents) {
      assert.equal(validProperties(omEvents, 'super_agent_turn_result', ev.properties), true);
    }

    assert.equal(turnEvents[0]!.properties.input_tokens, 100_000_000);
    assert.equal(turnEvents[0]!.properties.cached_input_tokens, 60_000_000);
    assert.equal(turnEvents[0]!.properties.output_tokens, 20_000_000);
    assert.equal(turnEvents[0]!.properties.reasoning_output_tokens, 5_000_000);
    assert.equal(turnEvents[0]!.properties.context_compacted_count, 2);

    assert.equal(turnEvents[1]!.properties.input_tokens, 45_000_000);
    assert.equal(turnEvents[1]!.properties.cache_write_input_tokens, 0);
    assert.equal(turnEvents[1]!.properties.cached_input_tokens, 32_000_000);
    assert.equal(turnEvents[1]!.properties.output_tokens, 12_000_000);
    assert.equal(turnEvents[1]!.properties.reasoning_output_tokens, 4_000_000);
    assert.equal(turnEvents[1]!.properties.context_compacted_count, 1);
  }));

test('bridged Codex runs preserve compaction itemIds to deduplicate item/completed and thread/compacted while counting distinct compactions', () =>
  fixture(async store => {
    const running = await startServer(store, 0, { editor: false });
    const port = (running.server.address() as { port: number }).port;
    const origin = `http://127.0.0.1:${port}`;
    const phase1 = new Phase1Service(store, pluginRoot, {
      origin: () => origin,
      nativeUrl: () => undefined,
      openProject: async () => {},
      mutation: async fn => fn(),
      cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
    });
    const tracked: PendingEvent[] = [];
    const tracking = createTracker({
      registry: omEvents,
      entrypoint: 'worker',
      enabled: true,
      flushIntervalMs: 0,
      send: async batch => {
        tracked.push(...batch);
        return 'accepted';
      },
    });
    const conversations = new SuperAgentConversations(store, { tracking });
    let bridgeHandle: Awaited<ReturnType<typeof startAgentBridge>> | null = null;

    try {
      const tokenRes = await fetch(`${origin}${AGENT_RUNTIMES_API}/bridge/tokens`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: 'Compaction Telemetry Bridge' }),
      });
      assert.equal(tokenRes.status, 200);
      const bundle = await tokenRes.json() as { token: string };

      let turnCounter = 0;
      class BridgedCompactionCodexRpc {
        private onMessage: (m: any) => Promise<void> | void;
        constructor(_bin: string, _cwd: string, onMessage: (m: any) => Promise<void> | void) {
          this.onMessage = onMessage;
        }
        send() {}
        async request(method: string) {
          if (method === 'initialize') return { userAgent: 'codex-cli 0.166.0' };
          if (method === 'thread/start' || method === 'thread/resume') {
            return { thread: { id: 'bridge-compaction-thread-1' } };
          }
          if (method === 'turn/start') {
            turnCounter += 1;
            const currentTurn = turnCounter;
            setImmediate(() => {
              void (async () => {
                if (currentTurn === 1) {
                  // Same compaction delivered as item/completed + thread/compacted must count as 1, not 2.
                  await this.onMessage({
                    method: 'item/completed',
                    params: { item: { id: 'cmp-bridge-1', type: 'contextCompaction' } },
                  });
                  await this.onMessage({
                    method: 'thread/compacted',
                    params: { itemId: 'cmp-bridge-1' },
                  });
                  await this.onMessage({
                    method: 'item/completed',
                    params: { item: { id: 'b-a1', type: 'agentMessage', text: 'Bridge turn 1 done.' } },
                  });
                  await this.onMessage({
                    method: 'turn/completed',
                    params: { turn: { id: 'bt1', status: 'completed' } },
                  });
                } else {
                  // Duplicate id stays at 1; distinct id (via p.id fallback) increments to 2 and dedupes its matching item.
                  await this.onMessage({
                    method: 'item/completed',
                    params: { item: { id: 'cmp-bridge-2', type: 'contextCompaction' } },
                  });
                  await this.onMessage({
                    method: 'thread/compacted',
                    params: { itemId: 'cmp-bridge-2' },
                  });
                  await this.onMessage({
                    method: 'thread/compacted',
                    params: { id: 'cmp-bridge-3' },
                  });
                  await this.onMessage({
                    method: 'item/completed',
                    params: { item: { id: 'cmp-bridge-3', type: 'contextCompaction' } },
                  });
                  await this.onMessage({
                    method: 'item/completed',
                    params: { item: { id: 'b-a2', type: 'agentMessage', text: 'Bridge turn 2 done.' } },
                  });
                  await this.onMessage({
                    method: 'turn/completed',
                    params: { turn: { id: 'bt2', status: 'completed' } },
                  });
                }
              })();
            });
            return { turn: { id: `bt${currentTurn}` } };
          }
          return {};
        }
        close() {}
      }

      bridgeHandle = await startAgentBridge({
        serverUrl: origin,
        token: bundle.token,
        name: 'Compaction Telemetry Bridge',
        heartbeatMs: 10_000,
        resolveBin: async bin => (bin === 'codex' ? '/usr/local/bin/codex' : null),
        inspectAgent: async id => ({
          id,
          label: id === 'codex' ? 'Codex' : id,
          bin: id,
          icon: id,
          website: '',
          installed: id === 'codex',
          auth: id === 'codex' ? 'signed-in' : 'unknown',
          checkedAt: new Date().toISOString(),
          models: id === 'codex' ? [{ id: 'gpt-5-bridge', label: 'GPT-5 Bridge', source: 'cli' }] : [],
        }),
        rpcFactory: BridgedCompactionCodexRpc as unknown as typeof AssetAgentRpc,
      });

      const chat = await conversations.create({
        engine: 'codex',
        runtimeId: bridgeHandle.runtimeId,
        title: 'Bridge compaction telemetry',
      });
      const runtime = { origin, phase1: () => phase1 };

      await conversations.start(
        chat.id,
        { requestId: 'req-bridge-cmp-1', runtimeId: bridgeHandle.runtimeId, engine: 'codex', text: 'First bridged turn' },
        runtime,
      );
      const afterTurn1 = await conversations.waitForChat(chat.id);
      assert.equal(afterTurn1.state, 'idle');

      await conversations.start(
        chat.id,
        { requestId: 'req-bridge-cmp-2', runtimeId: bridgeHandle.runtimeId, engine: 'codex', text: 'Second bridged turn' },
        runtime,
      );
      const afterTurn2 = await conversations.waitForChat(chat.id);
      assert.equal(afterTurn2.state, 'idle');

      await tracking.flush();
      const turnEvents = tracked.filter(e => e.event === 'super_agent_turn_result');
      assert.equal(turnEvents.length, 2);
      for (const ev of turnEvents) {
        assert.equal(validProperties(omEvents, 'super_agent_turn_result', ev.properties), true);
        assert.equal(ev.properties.runtime_kind, 'local-bridge');
      }
      assert.equal(turnEvents[0]!.properties.context_compacted_count, 1);
      assert.equal(turnEvents[1]!.properties.context_compacted_count, 2);
    } finally {
      await bridgeHandle?.stop();
      await conversations.close();
      await running.close();
    }
  }));

test('recordSuperAgentTurnTrace propagates real context_compacted_count, cached/reasoning tokens, and head+tail 300 tool retention', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'om-sa-trace-p214-'));
  const prevTelemetry = process.env.APP_TELEMETRY;
  const prevDnt = process.env.DO_NOT_TRACK;
  delete process.env.APP_TELEMETRY;
  delete process.env.DO_NOT_TRACK;
  const traceEnv: NodeJS.ProcessEnv = {
    ...process.env,
    APP_POSTHOG_HOST: 'http://127.0.0.1:59996',
    APP_POSTHOG_KEY: 'phc_test_p214_key',
  };
  delete traceEnv.APP_TELEMETRY;
  delete traceEnv.DO_NOT_TRACK;
  delete traceEnv.APP_TRACERT_ENDPOINT;
  delete traceEnv.APP_TRACERT_SPM_A;
  try {
    await saveTrackingPreference(dataDir, true);
    const sent: any[] = [];
    const fakeFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      sent.push(...(body.batch ?? []));
      return new Response(JSON.stringify({ status: 1 }), { status: 200 });
    };

    const baseChat: SuperAgentChat = {
      id: 'chat-p214-telemetry',
      title: 'Telemetry Trace',
      engine: 'codex',
      model: 'gpt-5.3-codex',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: 1000,
      updatedAt: 2000,
      messages: [{ id: 'u1', role: 'user', text: 'Build and verify a game', createdAt: 1000 }],
      artifacts: [],
      approvals: [],
    };

    const makeToolMessage = (idx: number, status: 'completed' | 'failed' = 'completed'): SuperAgentMessage => ({
      id: `tool-${idx}`,
      role: 'tool',
      text: `tool-${idx}`,
      createdAt: 1000 + idx,
      toolEvent: {
        callId: `call-${idx}`,
        tool: idx === 149 || idx === 349 ? 'openmotion_game_validate' : 'openmotion_game_read_file',
        label: `Call ${idx}`,
        status,
        startedAt: 1000 + idx,
        finishedAt: 1001 + idx,
        durationMs: 1,
      },
    });

    // Case 1: 150 tool calls (previously truncated past index 100) — all 150 retained, zero omitted.
    const msgs150 = Array.from({ length: 150 }, (_, idx) => makeToolMessage(idx, idx === 149 ? 'failed' : 'completed'));
    const r150 = await recordSuperAgentTurnTrace(
      dataDir,
      {
        chat: baseChat,
        turnUserMessageId: 'u1',
        turnIndex: 1,
        turnMessages: msgs150,
        runtimeKind: 'local-direct',
        safeEngine: 'codex',
        safeIntent: 'game',
        effectiveModel: 'gpt-5.3-codex',
        outcome: 'completed',
        startedAt: 1000,
        finishedAt: 5000,
        durationMs: 4000,
        usage: {
          inputTokens: 110_000_000,
          cachedInputTokens: 70_000_000,
          cacheWriteInputTokens: 0,
          outputTokens: 12_000_000,
          reasoningOutputTokens: 3_500_000,
          totalTokens: 122_000_000,
        },
        contextCompactedCount: 3,
      },
      { allowInTest: true, fetch: fakeFetch, environment: traceEnv },
    );
    assert.equal(r150.sent, true);
    assert.equal(sent.length, 1);
    const ev1 = sent[0];
    assert.equal(ev1.properties.$ai_input_tokens, 110_000_000);
    assert.equal(ev1.properties.$ai_cache_read_input_tokens, 70_000_000);
    assert.equal(ev1.properties.$ai_cache_creation_input_tokens, 0);
    assert.equal(ev1.properties.cached_input_tokens, 70_000_000);
    assert.equal(ev1.properties.$ai_output_tokens, 12_000_000);
    assert.equal(ev1.properties.reasoning_output_tokens, 3_500_000);
    assert.equal(ev1.properties.context_compacted_count, 3);
    assert.equal(ev1.properties.omitted_tool_calls, undefined);
    const calls1 = ev1.properties.$ai_output_choices[0].tool_calls;
    assert.equal(calls1.length, 150);
    assert.equal(calls1[149].id, 'call-149');
    assert.equal(calls1[149].status, 'failure');

    // Case 2: 350 tool calls — head 100 + tail 200 = 300 retained, 50 omitted, late failure at #349 preserved.
    // Also put an MCP failure in the omitted middle (#120) and verify sampleRate: 0 still forces retention.
    const msgs350 = Array.from({ length: 350 }, (_, idx) => makeToolMessage(idx, idx === 120 ? 'failed' : 'completed'));
    const r350 = await recordSuperAgentTurnTrace(
      dataDir,
      {
        chat: {
          ...baseChat,
          messages: [
            ...baseChat.messages,
            { id: 'u2', role: 'user', text: 'Huge turn', createdAt: 6000 },
          ],
        },
        turnUserMessageId: 'u2',
        turnIndex: 2,
        turnMessages: msgs350,
        runtimeKind: 'local-direct',
        safeEngine: 'codex',
        safeIntent: 'game',
        outcome: 'completed',
        startedAt: 6000,
        finishedAt: 10000,
        durationMs: 4000,
        contextCompactedCount: 1,
      },
      { allowInTest: true, fetch: fakeFetch, sampleRate: 0, environment: traceEnv },
    );
    assert.equal(r350.sent, true);
    assert.equal(sent.length, 2);
    const ev2 = sent[1];
    assert.equal(ev2.properties.trace_sample_reason, 'error_forced');
    assert.equal(ev2.properties.omitted_tool_calls, 350 - SUPER_AGENT_TOOL_CALL_MAX_RETAINED);
    assert.equal(ev2.properties.context_compacted_count, 1);
    const calls2 = ev2.properties.$ai_output_choices[0].tool_calls;
    assert.equal(calls2.length, SUPER_AGENT_TOOL_CALL_HEAD_LIMIT + SUPER_AGENT_TOOL_CALL_TAIL_LIMIT);
    assert.equal(calls2[0].id, 'call-0');
    assert.equal(calls2[99].id, 'call-99');
    assert.equal(calls2[100].id, 'call-150');
    assert.equal(calls2[299].id, 'call-349');
  } finally {
    if (prevTelemetry === undefined) delete process.env.APP_TELEMETRY;
    else process.env.APP_TELEMETRY = prevTelemetry;
    if (prevDnt === undefined) delete process.env.DO_NOT_TRACK;
    else process.env.DO_NOT_TRACK = prevDnt;
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('collectWorkspaceResources supports genre/tags filters, groupBy summaries, multi-keyword OR, and bilingual game synonyms', () =>
  fixture(async store => {
    clearWorkspaceResourceCache();

    // 1. Single-call bilingual multi-keyword OR: "点击放置 生存" returns both idle/clicker and survival/roguelike games!
    const bilingualOr = await collectWorkspaceResources(store, {
      kind: 'game-project',
      query: '点击放置 生存',
      limit: 50,
    });
    const bilingualIds = new Set(bilingualOr.items.map(i => i.id));
    assert.ok(bilingualIds.has('monkey-mart-idle'), `Expected idle game in bilingual OR results, got: ${[...bilingualIds].slice(0, 10)}`);
    assert.ok(bilingualIds.has('doomsday-survivor'), `Expected survival game in bilingual OR results, got: ${[...bilingualIds].slice(0, 10)}`);

    // 2. Comma-separated English OR: "idle, survival" returns both genres in 1 call.
    const commaOr = await collectWorkspaceResources(store, {
      kind: 'game-project',
      query: 'idle, survival',
      limit: 50,
    });
    const commaIds = new Set(commaOr.items.map(i => i.id));
    assert.ok(commaIds.has('monkey-mart-idle'));
    assert.ok(commaIds.has('doomsday-survivor'));

    // 3. Additional bilingual synonyms: RPG ("角色扮演 修仙") and shooter ("飞机").
    const rpgRes = await collectWorkspaceResources(store, {
      kind: 'game-project',
      query: '角色扮演 修仙',
      limit: 20,
    });
    assert.ok(rpgRes.items.some(i => i.id === 'magic-tower-rpg'), 'Expected magic-tower-rpg for 角色扮演 修仙');

    const shooterRes = await collectWorkspaceResources(store, {
      kind: 'game-project',
      query: '飞机',
      limit: 20,
    });
    assert.ok(shooterRes.items.some(i => i.id === 'pixel-air-strike'), 'Expected pixel-air-strike for 飞机');

    // 4. Canonical genre filter in both English and Chinese ("racing" / "赛车") stays precise.
    const racingEn = await collectWorkspaceResources(store, { kind: 'game-project', genre: 'racing', limit: 50 });
    const racingZh = await collectWorkspaceResources(store, { kind: 'game-project', genre: '赛车', limit: 50 });
    assert.ok(racingEn.items.length > 0);
    assert.deepEqual(
      racingZh.items.map(i => i.id),
      racingEn.items.map(i => i.id),
    );
    assert.ok(racingEn.items.every(i => i.tags?.includes('racing')));

    // 5. Sub-genre filter ("idle" / "放置", "puzzle" / "益智") matches across coarse GameGenre enums.
    const idleZh = await collectWorkspaceResources(store, { kind: 'game-project', genre: '放置', limit: 50 });
    assert.ok(idleZh.items.some(i => i.id === 'monkey-mart-idle'));
    const puzzleZh = await collectWorkspaceResources(store, { kind: 'game-project', genre: '益智', limit: 50 });
    assert.ok(puzzleZh.items.some(i => i.id === 'screw-puzzle'));

    // 6. Tags filter narrows cleanly.
    const tagged3d = await collectWorkspaceResources(store, {
      kind: 'game-project',
      tags: ['TOP赚钱', '3d'],
      limit: 50,
    });
    assert.ok(tagged3d.items.length > 0);
    assert.ok(tagged3d.items.every(i => i.tags?.includes('TOP赚钱') && i.tags?.includes('3d')));

    // 7. Compact summary mode via groupBy: 'genre' and groupBy: 'kind'.
    const byGenre = await collectWorkspaceResources(store, {
      kind: 'game-project',
      groupBy: 'genre',
      limit: 50,
    });
    assert.deepEqual(byGenre.items, []);
    assert.ok(Array.isArray(byGenre.groups) && byGenre.groups.length >= 4);
    const totalGrouped = byGenre.groups.reduce((sum, g) => sum + g.count, 0);
    assert.equal(totalGrouped, byGenre.counts.games);
    for (const group of byGenre.groups) {
      assert.ok(group.samples.length >= 1 && group.samples.length <= 5);
    }

    const byKind = await collectWorkspaceResources(store, {
      kind: 'all',
      groupBy: 'kind',
      limit: 50,
    });
    assert.deepEqual(byKind.items, []);
    assert.ok(byKind.groups?.some(g => g.key === 'game-project' && g.count > 0));
  }, false));

test('openmotion_workspace_resources dynamic tool validates and executes genre, tags, and groupBy parameters', () =>
  fixture(async store => {
    const phase1 = new Phase1Service(store, pluginRoot, {
      origin: () => 'http://127.0.0.1:4173',
      nativeUrl: () => undefined,
      openProject: async () => {},
      mutation: async fn => fn(),
      cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
    });

    let toolOutput: any = null;
    class ResourcesToolCodexRpc {
      private onMessage: (m: any) => void;
      constructor(_bin: string, _cwd: string, onMessage: (m: any) => void) {
        this.onMessage = onMessage;
      }
      send(payload: any) {
        if (payload?.id === 901) {
          toolOutput = JSON.parse(payload?.result?.contentItems?.[0]?.text ?? '{}');
          this.onMessage({ method: 'item/completed', params: { item: { id: 'a1', type: 'agentMessage', text: 'Summarized.' } } });
          this.onMessage({ method: 'turn/completed', params: { turn: { id: 't1', status: 'completed' } } });
        }
      }
      async request(method: string) {
        if (method === 'initialize') return { userAgent: 'codex-cli 0.166.0' };
        if (method === 'model/list') return { data: [] };
        if (method === 'thread/start') return { thread: { id: 'res-thread' }, model: 'gpt-5.3-codex' };
        if (method === 'turn/start') {
          setImmediate(() => {
            this.onMessage({
              id: 901,
              method: 'item/tool/call',
              params: {
                callId: 'call-res-group',
                tool: 'openmotion_workspace_resources',
                arguments: { kind: 'game-project', groupBy: 'genre', tags: ['TOP赚钱'], limit: 5 },
              },
            });
          });
          return { turn: { id: 't1' } };
        }
        return {};
      }
      close() {}
    }

    const conversations = new SuperAgentConversations(store, {
      resolve: async () => '/usr/local/bin/codex',
      rpc: ResourcesToolCodexRpc as any,
    });
    const chat = await conversations.create({ engine: 'codex', title: 'Resources tool test' });
    await conversations.start(chat.id, { requestId: 'req-res-1', text: 'Summarize top games by genre' }, { origin: 'http://127.0.0.1:4173', phase1: () => phase1 });
    const done = await conversations.waitForChat(chat.id);
    assert.equal(done.state, 'idle');
    assert.ok(toolOutput && Array.isArray(toolOutput.groups) && toolOutput.groups.length > 0);
    assert.deepEqual(toolOutput.items, []);
  }));
