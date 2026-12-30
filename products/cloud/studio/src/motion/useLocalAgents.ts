import { useCallback, useEffect, useState } from 'react';
import type { AgentDirectory } from '../../../shared/local-agents';
import { isKnownCloudGuest, useIsKnownCloudGuest } from '../utils/cloudRuntime';
import { gatewayRequest } from './gatewayClient';

let inflightAgents: Promise<AgentDirectory> | null = null;

function loadLocalAgents(): Promise<AgentDirectory> {
  if (inflightAgents) return inflightAgents;
  const run = gatewayRequest<AgentDirectory>('settings/agents').then(value => {
    if (!Array.isArray(value.agents)) throw new Error('Invalid Agent directory');
    return value;
  });
  inflightAgents = run;
  return run.finally(() => {
    if (inflightAgents === run) inflightAgents = null;
  });
}

export const notifyAgentsChanged = () => {
  inflightAgents = null;
  window.dispatchEvent(new Event('motion:agents-changed'));
};
export const openAgentSettings = () => window.dispatchEvent(new Event('motion:agents-open'));
export function useLocalAgents({ enabled = true } = {}) {
  const cloudGuest = useIsKnownCloudGuest();
  const [data, setData] = useState<AgentDirectory | null>(null), [error, setError] = useState(false), [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    if (!enabled) return;
    if (cloudGuest) {
      inflightAgents = null;
      setData(null);
      setError(false);
      return;
    }
    let active = true; setError(false);
    void loadLocalAgents().then(value => { if (active) setData(value); }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [cloudGuest, revision, enabled]);
  useEffect(() => {
    if (!enabled) return;
    const onAccountChanged = () => {
      if (!isKnownCloudGuest()) refresh();
    };
    window.addEventListener('motion:agents-changed', refresh);
    window.addEventListener('motion:account-changed', onAccountChanged);
    return () => {
      window.removeEventListener('motion:agents-changed', refresh);
      window.removeEventListener('motion:account-changed', onAccountChanged);
    };
  }, [refresh, enabled]);
  return { data, error, refresh };
}
