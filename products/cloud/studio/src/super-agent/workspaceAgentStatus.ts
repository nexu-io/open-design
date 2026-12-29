import { PILOT_RUNTIME_ID, type AgentRuntimeDirectory, type AgentRuntimeInfo } from '../../../shared/agent-runtimes';
import type { Translate } from '../i18n/I18n';
import type { AgentSelection } from './ConversationStream';

export function workspaceAgentStatus(
  isCloudOnly: boolean, runtimesLoading: boolean, runtimesDir: AgentRuntimeDirectory | null,
  availableRuntimes: AgentRuntimeInfo[], agentsLoaded: boolean, selection: AgentSelection, t: Translate,
) {
  if (isCloudOnly) {
    if (runtimesLoading && !runtimesDir) {
      return { label: t('Cloud models'), detail: t('Loading cloud models…'), ready: false, count: 0, loading: true };
    }
    const pilotRuntime = availableRuntimes.find(rt => rt.id === PILOT_RUNTIME_ID);
    const readyAgents = pilotRuntime && pilotRuntime.status === 'online'
      ? pilotRuntime.agents.filter(item => item.installed && item.auth !== 'signed-out')
      : [];
    const modelCount = readyAgents.reduce((total, agent) => total + agent.models.length, 0);
    return modelCount > 0
      ? { label: t('Cloud models'), detail: t('{count} models available', { count: modelCount }), ready: true, count: readyAgents.length, loading: false }
      : { label: t('Cloud models'), detail: t('Cloud models are temporarily unavailable.'), ready: false, count: 0, loading: false };
  }
  if (!agentsLoaded) {
    return { label: t('Local Agents'), detail: t('Checking Agent runtimes…'), ready: false, count: 0, loading: true };
  }
  const readyOnlineRuntimes = availableRuntimes.filter(rt => rt.status === 'online' && rt.runnableAgentIds.length > 0);
  const selectedRuntime = availableRuntimes.find(rt => rt.id === selection.runtimeId && rt.status === 'online');
  const targetRuntime = selectedRuntime ?? readyOnlineRuntimes[0] ?? availableRuntimes.find(rt => rt.status === 'online');
  const readyAgents = targetRuntime
    ? targetRuntime.agents.filter(item => item.installed && item.auth !== 'signed-out')
    : [];

  if (targetRuntime?.id === PILOT_RUNTIME_ID || runtimesDir?.deploymentMode === 'cloud') {
    // The cloud has one runtime (Pilot); report its models rather than Agents and machines (OPEND-5964).
    const modelCount = readyAgents.reduce((total, agent) => total + agent.models.length, 0);
    return modelCount > 0
      ? { label: t('Cloud models'), detail: t('{count} models available', { count: modelCount }), ready: true, count: readyAgents.length, loading: false }
      : { label: t('Cloud models'), detail: t('Cloud models are temporarily unavailable.'), ready: false, count: 0, loading: false };
  }
  if (readyOnlineRuntimes.length > 0 && readyAgents.length > 0) {
    const activeFirst = [
      ...readyAgents.filter(item => item.id === selection.engine),
      ...readyAgents.filter(item => item.id !== selection.engine),
    ];
    const label = activeFirst.length <= 2
      ? activeFirst.map(a => a.label).join(' · ')
      : `${activeFirst[0].label} · +${activeFirst.length - 1}`;
    const detail =
      readyOnlineRuntimes.length > 1
        ? t('{count} runtimes connected', { count: readyOnlineRuntimes.length })
        : targetRuntime?.kind === 'local-bridge'
          ? t('Bridge · {name}', { name: targetRuntime.name })
          : targetRuntime?.kind === 'remote-service'
            ? t('Hosted · {name}', { name: targetRuntime.name })
            : t('Local Agent connected');
    return {
      label,
      detail,
      ready: true,
      count: readyAgents.length,
      loading: false,
    };
  }

  return {
    label: t('No Agent connected'),
    detail: runtimesDir && !runtimesDir.localDirectAvailable
      ? t('Connect local machine or service')
      : t('Configure Local Agent'),
    ready: false,
    count: 0,
    loading: false,
  };
}
