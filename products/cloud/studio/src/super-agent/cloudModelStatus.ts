import type { AgentRuntimeInfo } from '../../../shared/agent-runtimes';
import type { useI18n } from '../i18n/I18n';

export function cloudModelStatus(pilotRuntime: AgentRuntimeInfo | undefined, t: ReturnType<typeof useI18n>['t']) {
  const readyAgents = pilotRuntime && pilotRuntime.status === 'online'
    ? pilotRuntime.agents.filter(item => item.installed && item.auth !== 'signed-out')
    : [];
  const modelCount = readyAgents.reduce((total, agent) => total + agent.models.length, 0);
  if (pilotRuntime?.emptyModelGrant) {
    return { label: t('Cloud models'), detail: t('No cloud models on your current plan.'), ready: false, count: 0, loading: false };
  }
  return modelCount > 0
    ? { label: t('Cloud models'), detail: t('{count} models available', { count: modelCount }), ready: true, count: readyAgents.length, loading: false }
    : { label: t('Cloud models'), detail: t('Cloud models are temporarily unavailable.'), ready: false, count: 0, loading: false };
}
