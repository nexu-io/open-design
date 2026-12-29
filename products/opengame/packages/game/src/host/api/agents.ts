import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { AgentDirectory, LocalAgent } from '../../../../../shared/local-agents.ts';
import { getGameHost } from '../binding.ts';
import { gatewayRequest } from './client.ts';
import { notifyRuntimesChanged, onDirectoryChange } from './runtimes.ts';

export { useAgentRuntimes, useCloudPickerReturns } from './runtimes.ts';

const FRESH_MS = 5_000;

export { notifyRuntimesChanged };
export const notifyAgentsChanged = notifyRuntimesChanged;

export async function openAgentRuntimesSettings() {
  const result = await getGameHost().chrome.openSettings({ section: 'agents' });
  if (!result.ok) throw new Error('Agent settings unavailable');
}

export async function inspectBridgeAgent(runtimeId: string, agentId: string) {
  const bridge = encodeURIComponent(runtimeId.replace(/^bridge:/, ''));
  const agent = await gatewayRequest<LocalAgent>(`agent-runtimes/bridge/${bridge}/inspect/${encodeURIComponent(agentId)}`, 'POST', {});
  notifyRuntimesChanged();
  return agent;
}

export function useLocalAgents() {
  const { account } = getGameHost();
  const owner = useSyncExternalStore(account.subscribe, account.owner);
  const [revision, bump] = useState(0);
  const freshUntil = useRef(0);
  const refresh = useCallback((options?: { force?: boolean }) => {
    if (options?.force === false && Date.now() < freshUntil.current) return;
    bump(value => value + 1);
  }, []);
  const [state, setState] = useState<{ data: AgentDirectory | null; owner: string | null; error: boolean; loading: boolean }>({
    data: null, owner, error: false, loading: !!owner,
  });
  useEffect(() => onDirectoryChange(refresh), [refresh]);
  useEffect(() => {
    if (!owner) {
      setState({ data: null, owner, error: false, loading: false });
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setState(prev => ({ owner, data: prev.owner === owner ? prev.data : null, loading: true, error: false }));
    async function read() {
      try {
        const data = await gatewayRequest<AgentDirectory>('settings/agents', 'GET', undefined, { signal });
        if (!Array.isArray(data?.agents)) throw new Error('Invalid Agent directory');
        if (signal.aborted) return;
        freshUntil.current = Date.now() + FRESH_MS;
        setState({ data, owner, loading: false, error: false });
      } catch {
        if (!signal.aborted) setState(prev => ({ ...prev, loading: false, error: !prev.data }));
      }
    }
    void read();
    return () => controller.abort();
  }, [owner, revision]);
  return { ...state, data: state.owner === owner ? state.data : null, refresh };
}
