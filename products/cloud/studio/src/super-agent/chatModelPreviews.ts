import type { AgentPreviewModel } from '../../../shared/agent-runtimes';
import type { LocalAgent } from '../../../shared/local-agents';

/** Server previews stay locked even if the local session outlives its cookie. */
export function chatModelPreviews(agent: (LocalAgent & { previewModels?: AgentPreviewModel[] }) | undefined) {
  const seen = new Set<string>();
  return (agent?.previewModels ?? []).flatMap(model => {
    const id = `${model.provider}/${model.id}`;
    if (seen.has(id)) return [];
    seen.add(id);
    return [{ ...model, id }];
  });
}

export function matchesChatModel(model: { id: string; label: string }, query: string) {
  return !query || model.label.toLowerCase().includes(query) || model.id.toLowerCase().includes(query);
}
