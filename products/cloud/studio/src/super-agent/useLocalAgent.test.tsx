// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanupMounted, mountHost } from '../components/ui/mountHost.testHelpers';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { useLocalAgent } from './useLocalAgent';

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
