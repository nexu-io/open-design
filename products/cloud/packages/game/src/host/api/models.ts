import type { ModelCatalog } from '@opendesignai/contracts';
import { PILOT_RUNTIME_ID, PILOT_AGENT_ID, type AgentRuntimeDirectory } from '../../../../../shared/agent-runtimes.ts';
import type { Model } from '../../../../../shared/gateway.ts';
import type { GameHost } from '../types.ts';

export async function shellCatalog(models: GameHost['models'], refresh: boolean) {
  if (!models) return;
  try {
    const result = await models.listModels({ refresh });
    if (result.ok && result.data.status !== 'unavailable') return result.data;
  } catch {
    // fail-open: The Game service also supports deployments without a shared catalog.
  }
}

// Pilot uses provider/modelId, while the bridge uses provider:modelId. Only
// annotate exact matches. The runtime owns reasoning choices and runnable IDs.
export function applyPilotModels(directory: AgentRuntimeDirectory, catalog?: ModelCatalog) {
  if (catalog?.status !== 'ready') return;
  const text = new Map(catalog.models.filter(item => item.kind === 'text')
    .map(item => [item.provider + '/' + item.modelId, item]));
  for (const runtime of directory.runtimes) {
    if (runtime.id !== PILOT_RUNTIME_ID) continue;
    for (const agent of runtime.agents) {
      if (agent.id !== PILOT_AGENT_ID) continue;
      agent.models = agent.models.flatMap(model => {
        const info = text.get(model.id);
        if (!info) return [model];
        return info.enabled ? [{ ...model, label: info.label }] : [];
      });
    }
  }
}

export function mediaModels(details: Model[], catalog?: ModelCatalog) {
  if (!catalog || catalog.status === 'empty') return details;
  if (catalog.status !== 'ready') return [];
  const entries = new Map(catalog.models.map(info => [info.id, info]));
  return details.flatMap(model => {
    const info = entries.get(model.provider + ':' + model.modelId);
    if (!info || info.kind !== model.modality) return [model];
    return info.enabled ? [{ ...model, label: info.label }] : [];
  });
}
