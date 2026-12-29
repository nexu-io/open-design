import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { PilotClient } from '@powerformer-internal/pilot-sdk';
import { createPilotSessions } from '../gateway/cloud/pilot/sessions.ts';
import {
  cancelPilotInput,
  followPilotTurn,
  settlePilotInput,
  type PilotInputClient,
} from '../gateway/cloud/pilot/run.ts';
import type { SuperAgentChat, SuperAgentPilotInput } from '../shared/super-agent.ts';
import { metricsRegistry, resetMetricsForTests } from '../src/observability/metrics.ts';

async function getMetricValue(
  name: string,
  expectedLabels: Record<string, string> = {},
): Promise<number | undefined> {
  const families = await metricsRegistry.getMetricsAsJSON();
  const family = families.find((f) => f.name === name);
  if (!family) return undefined;
  const match = family.values.find((entry) =>
    Object.entries(expectedLabels).every(([k, v]) => entry.labels[k] === v),
  );
  return match?.value;
}

describe('OPEND-6492 Pilot SSE & session/run Prometheus metrics', () => {
  beforeEach(() => {
    resetMetricsForTests();
  });

  it('tracks Pilot SSE active gauge, stream outcomes, and Pilot SDK request metrics in followPilotTurn/cancel/settle/sessions', async () => {
    const controller = new AbortController();
    const client: PilotInputClient = {
      sendInput: () => ({ execute: async () => ({}) }) as ReturnType<PilotInputClient['sendInput']>,
      cancel: () => ({ execute: async () => ({ cancelled: true }) }) as unknown as ReturnType<PilotInputClient['cancel']>,
      getInput: async () =>
        ({
          inputId: 'og-turn:c:1',
          requestId: 'og-turn:c:1',
          state: 'completed',
          finalCursor: 'cur-1',
        }) as unknown as Awaited<ReturnType<PilotInputClient['getInput']>>,
      waitForInput: async () =>
        ({
          inputId: 'og-turn:c:1',
          requestId: 'og-turn:c:1',
          state: 'completed',
          finalCursor: 'cur-1',
        }) as unknown as Awaited<ReturnType<PilotInputClient['waitForInput']>>,
      events: async function* () {
        assert.equal(await getMetricValue('opengame_pilot_sse_active_streams'), 1);
        yield {
          kind: 'settled',
          event: {
            cursor: 'cur-1',
            type: 'assistant_message',
            inputId: 'og-turn:c:1',
            text: 'done',
            createdAt: Date.now(),
          },
        } as unknown as AsyncIterable<never> extends AsyncIterable<infer E> ? E : never;
      },
      readHistory: async () => ({ items: [], next: null }),
    };

    const followed = await followPilotTurn({
      client,
      sessionId: 'sess-1',
      requestId: 'og-turn:c:1',
      after: null,
      onEvent: async () => {},
      signal: controller.signal,
      settleMs: 100,
      resubscribeMs: 10,
      log: () => {},
    });
    assert.equal(followed.cursor, 'cur-1');
    assert.equal(await getMetricValue('opengame_pilot_sse_active_streams'), 0);
    assert.equal(await getMetricValue('opengame_pilot_sse_streams_total', { outcome: 'completed' }), 1);
    assert.equal(
      await getMetricValue('opengame_pilot_requests_total', { op: 'wait_for_input', outcome: 'ok' }),
      1,
    );

    // Aborted SSE stream resets active gauge & records aborted
    const abortCtrl = new AbortController();
    const abortClient: PilotInputClient = {
      ...client,
      waitForInput: async (_sid, _rid, sig) =>
        await new Promise((_, reject) => {
          sig?.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
          setTimeout(() => abortCtrl.abort(new Error('stopped')), 15);
        }),
      events: async function* (_sid, opts) {
        await new Promise<void>((resolve) => {
          opts?.signal?.addEventListener('abort', () => resolve(), { once: true });
        });
      },
    };
    await assert.rejects(() =>
      followPilotTurn({
        client: abortClient,
        sessionId: 'sess-2',
        requestId: 'og-turn:c:2',
        after: null,
        onEvent: async () => {},
        signal: abortCtrl.signal,
        settleMs: 50,
        resubscribeMs: 10,
        log: () => {},
      }),
    );
    assert.equal(await getMetricValue('opengame_pilot_sse_active_streams'), 0);
    assert.equal(await getMetricValue('opengame_pilot_sse_streams_total', { outcome: 'aborted' }), 1);
    assert.equal(
      await getMetricValue('opengame_pilot_requests_total', { op: 'wait_for_input', outcome: 'error' }),
      1,
    );

    // cancelPilotInput + settlePilotInput + sessions
    const record: SuperAgentPilotInput = {
      requestId: 'req-1',
      sessionId: 'sess-1',
      startedAt: Date.now(),
    };
    assert.equal(await cancelPilotInput(client, record), 'sent');
    assert.equal(await getMetricValue('opengame_pilot_requests_total', { op: 'cancel', outcome: 'ok' }), 1);

    const settlement = await settlePilotInput(client, record, { signal: new AbortController().signal });
    assert.equal(settlement.kind, 'completed');
    assert.equal(await getMetricValue('opengame_pilot_requests_total', { op: 'get_input', outcome: 'ok' }), 1);

    const sessions = createPilotSessions({
      workspaceDir: '/tmp',
      persist: async () => {},
      client: () =>
        ({
          createSession: () =>
            ({
              execute: async () => ({ sessionId: 'pilot-sess-1' }),
            }) as unknown as ReturnType<PilotClient['createSession']>,
          getSession: async () => ({ sessionId: 'pilot-sess-1' }),
          sendInput: client.sendInput,
          cancel: client.cancel,
          getInput: client.getInput,
          waitForInput: client.waitForInput,
          events: client.events,
          readHistory: client.readHistory,
        }) as unknown as ReturnType<NonNullable<Parameters<typeof createPilotSessions>[0]['client']>>,
    });
    const chat: SuperAgentChat = {
      id: 'chat-m1',
      title: 't',
      createdAt: 1,
      updatedAt: 1,
      messages: [],
      artifacts: [],
      model: 'openai/gpt-5',
      engine: 'openmotion',
      permissionMode: 'plan',
      state: 'idle',
      approvals: [],
    } as unknown as SuperAgentChat;
    const created = await sessions.ensureSession({ chat });
    assert.equal(created.sessionId, 'pilot-sess-1');
    assert.equal(
      await getMetricValue('opengame_pilot_requests_total', { op: 'create_session', outcome: 'ok' }),
      1,
    );
  });
});
