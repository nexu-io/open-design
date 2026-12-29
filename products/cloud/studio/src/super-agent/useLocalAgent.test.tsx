// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanupMounted, mountHost, trackedRoot } from '../components/ui/mountHost.testHelpers';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import type { SuperAgentChat } from '../../../shared/super-agent';
import type { LocalTurnEvent } from '../../../shared/local-agent-turn';
import { assertLocalAttachments, useLocalAgent } from './useLocalAgent';

const { read } = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('./superAgentClient', () => ({ getSuperAgentChat: read }));

let agent: ReturnType<typeof useLocalAgent>;
const apply = vi.fn();
function Fixture() {
  agent = useLocalAgent(true, 'workspace', null, apply);
  return null;
}
afterEach(() => {
  cleanupMounted();
  vi.useRealTimers();
  setCloudFeatureOverridesForTest(null);
  delete window.odLocalAgentV1;
  vi.clearAllMocks();
});

it('requires both the cloud flag and a usable Codex driver before offering a local turn', async () => {
  const invoke = vi.fn().mockResolvedValue({ ok: true, data: { features: ['localAgent.v1'], localAgents: [] } });
  window.odLocalAgentV1 = { invoke, subscribe: () => () => {} };
  setCloudFeatureOverridesForTest({ localAgentV1: false });
  mountHost(<Fixture />);
  expect(invoke).not.toHaveBeenCalled();
  expect(agent.picker).toBeUndefined();
  cleanupMounted();
  setCloudFeatureOverridesForTest({ localAgentV1: true });
  mountHost(<Fixture />);
  await act(async () => {});
  expect(invoke).toHaveBeenCalledWith('host.info', {});
  expect(agent.picker).toBeUndefined();
});

it('sends the desktop Codex contract and applies only the saved conversation', async () => {
  const invoke = vi.fn()
    .mockResolvedValueOnce({ ok: true, data: { features: ['localAgent.v1'], localAgents: [{ id: 'codex' }] } })
    .mockResolvedValueOnce({ ok: true, data: { turnId: 'local-test' } });
  window.odLocalAgentV1 = { invoke, subscribe: () => () => {} };
  setCloudFeatureOverridesForTest({ localAgentV1: true });
  mountHost(<Fixture />);
  await act(async () => {});
  act(() => agent.picker!.select(true));
  expect(agent.selected).toBe(true);
  const input = { chatId: 'chat', requestId: 'request', prompt: 'Review this project' };
  const conversation = { id: input.chatId };
  read.mockResolvedValueOnce({ conversation });
  await act(async () => agent.start(input));
  expect(invoke).toHaveBeenCalledWith('localAgent.v1.start', { ...input, engine: 'codex', attachments: undefined });
  expect(read).toHaveBeenCalledWith(input.chatId, { fresh: true });
  expect(apply).toHaveBeenCalledWith(conversation);
  invoke.mockResolvedValueOnce({ ok: false, error: { code: 'LOCAL_AGENT_BUSY' } });
  await expect(agent.start(input)).rejects.toThrow('Codex is running in another conversation on this device.');
  expect(read).toHaveBeenCalledTimes(1);
});

const input = { chatId: 'created', requestId: 'request', prompt: 'Review this project' };
const address = { chatId: input.chatId, turnId: 'local-start' };
const blank = { id: input.chatId, messages: [], approvals: [], state: 'idle' } as unknown as SuperAgentChat;
const active = { ...blank, state: 'running', localTurn: {
  turnId: address.turnId, engine: 'codex', requestId: input.requestId, status: 'running', seq: 0, leaseExpiresAt: 100000,
} } as const;

function Session({ chat, guest }: { chat: SuperAgentChat | null; guest?: boolean }) {
  agent = useLocalAgent(!guest, guest ? 'guest' : 'owner', chat, apply);
  return null;
}

async function desktop(chat: SuperAgentChat | null = null, replay?: Promise<unknown>) {
  setCloudFeatureOverridesForTest({ localAgentV1: true });
  const root = trackedRoot(document.createElement('div'));
  const invoke = vi.fn(async (name: string) => {
    if (name === 'host.info') return { ok: true, data: { features: ['localAgent.v1'], localAgents: [{ id: 'codex' }] } };
    if (name === 'localAgent.v1.start') return { ok: true, data: address };
    return { ok: true, data: await replay ?? { events: [], ackSeq: 0, pending: null } };
  });
  let emit: (event: LocalTurnEvent) => void;
  window.odLocalAgentV1 = { invoke, subscribe: listener => { emit = listener; return () => {}; } };
  await act(async () => root.render(<Session chat={chat} />));
  return { invoke, root, emit: (event: LocalTurnEvent) => emit(event) };
}

it('stops an owned turn through the original connection when the signed-in owner becomes a guest', async () => {
  const { root, invoke } = await desktop(active);
  delete window.odLocalAgentV1;
  await act(async () => root.render(<Session chat={null} guest />));
  expect(invoke).toHaveBeenCalledWith('localAgent.v1.stop', address);
  expect(agent.picker).toBeUndefined();
});

it('keeps Codex selected when the first send creates a chat but the host is busy', async () => {
  const { root, invoke } = await desktop();
  act(() => agent.picker!.select(true));
  invoke.mockRejectedValueOnce(new Error('LOCAL_AGENT_BUSY'));
  await act(async () => {
    root.render(<Session chat={blank} />);
    await expect(agent.start(input)).rejects.toThrow('LOCAL_AGENT_BUSY');
  });
  expect(agent.selected).toBe(true);
});

it('retries a failed then stale first read without resending the accepted draft', async () => {
  vi.useFakeTimers();
  const { root, invoke } = await desktop(blank);
  act(() => agent.picker!.select(true));
  read.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ conversation: blank })
    .mockResolvedValueOnce({ conversation: active });
  await act(async () => agent.start(input));
  expect(agent.running).toBe(true);
  await act(async () => vi.advanceTimersByTimeAsync(3000).then(() => {}));
  expect(apply).toHaveBeenCalledWith(active);
  await act(async () => root.render(<Session chat={active} />));
  expect(agent.picker?.readOnly).toBe(false);
  expect(invoke).toHaveBeenCalledWith('localAgent.v1.replay', { ...address, afterSeq: 0 });
  expect(invoke.mock.calls.filter(([method]) => method === 'localAgent.v1.start')).toHaveLength(1);
});

it('ignores a stale pending snapshot after a live approval', async () => {
  const replay = Promise.withResolvers<unknown>();
  const { emit } = await desktop(active, replay.promise);
  act(() => emit({ turnId: address.turnId, seq: 1, event: {
    type: 'approval.requested', approvalId: 'live', summary: 'Edit file', kind: 'file',
  } }));
  await act(async () => replay.resolve({ events: [], ackSeq: 0, pending: null }));
  expect(agent.chat?.approvals.map(item => item.id)).toEqual(['live']);
});

it('rejects incompatible selections before chat creation and accepts an asset', () => {
  for (const kind of ['brand-kit', 'design-template', 'tv-project', 'browser-annotation'] as const) {
    expect(() => assertLocalAttachments([{ kind, id: 'item', title: 'One' }])).toThrow('unsupported');
  }
  const asset = { kind: 'asset', id: 'asset', title: 'One' } as const;
  expect(() => assertLocalAttachments([asset])).not.toThrow();
  expect(() => assertLocalAttachments(Array(17).fill(asset))).toThrow('unsupported');
  expect(() => assertLocalAttachments([{ ...asset, versionId: 'bad/id' }])).toThrow('unsupported');
});
