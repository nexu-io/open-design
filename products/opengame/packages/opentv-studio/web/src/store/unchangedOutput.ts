import type { CanvasNodeData } from '@shared/types';

export function unchangedOutput(before: CanvasNodeData, after: CanvasNodeData): boolean {
  if (before.status !== 'completed' || after.status !== 'completed') return false;
  if (before.outputText !== after.outputText) return false;
  if (JSON.stringify(before.scriptShots) !== JSON.stringify(after.scriptShots)) return false;
  if (before.outputAssets?.length || after.outputAssets?.length) {
    const prior = before.takeHistory?.[before.activeTakeIndex ?? before.takeHistory.length - 1];
    if (!prior || !before.outputAssets?.length || !after.outputAssets?.length) return false;
    const previous = prior.outputDigest ?? after.takeHistory?.find(take => take.id === prior.id)?.outputDigest;
    const current = after.takeHistory?.[after.activeTakeIndex ?? after.takeHistory.length - 1]?.outputDigest;
    return Boolean(previous && previous === current);
  }
  return Boolean(before.outputText?.trim() || before.scriptShots?.length);
}
