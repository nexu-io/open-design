import type { CanvasNodeData } from './types.ts';

// A full graph can append takes or select another one, but must retain each
// persisted take and its output references, including the legacy mirror.
type Histories = Pick<CanvasNodeData, 'takes' | 'takeHistory'>;

export function dropsStoredTake(stored?: Histories, incoming?: Histories): boolean {
  for (const field of ['takes', 'takeHistory'] as const) {
    const history = stored?.[field];
    if (!Array.isArray(history) || !history.length) continue;
    const next = incoming?.[field];
    const retained = new Map(Array.isArray(next) ? next.map(take => [take?.id, take]) : []);
    for (const take of history) {
      if (!take?.id) continue;
      const match = retained.get(take.id);
      if (!match) return true;
      if (!Array.isArray(take.outputAssets)) continue;
      const assets = Array.isArray(match.outputAssets) ? match.outputAssets : [];
      if (take.outputAssets.some(asset => asset?.id && !assets.some(item => item?.id === asset.id))) return true;
    }
  }
  return false;
}
