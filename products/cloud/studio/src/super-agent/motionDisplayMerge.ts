import type { SuperAgentArtifact, SuperAgentChat } from '../../../shared/super-agent';

export type ChatSnapshotSource = 'snapshot' | 'http-patch';

// A PATCH receipt can come from a gateway with older metadata than the stream for the same write.
export function mergeMotionDisplayFields(
  current: SuperAgentChat | null | undefined,
  next: SuperAgentChat,
  source: ChatSnapshotSource = 'snapshot',
): SuperAgentChat {
  if (current === next || current?.id !== next.id || current.updatedAt !== next.updatedAt) return next;
  if (!Array.isArray(current.artifacts) || !Array.isArray(next.artifacts)) return next;
  const previous = new Map(current.artifacts.map(card => [card.id, card]));
  let changed = false;
  const artifacts = next.artifacts.map(card => {
    if (card.kind !== 'motion-export' && card.kind !== 'asset-video') return card;
    const prior = previous.get(card.id);
    if (!prior || prior.kind !== card.kind || prior.jobId !== card.jobId
      || prior.assetId !== card.assetId || prior.versionId !== card.versionId) return card;
    let merged = card;
    for (const key of ['archiveAssetId', 'archiveVersionId', 'sourceExportJobId', 'durationSec', 'exportAvailable'] as const) {
      if ((source === 'http-patch' || card[key] === undefined) && prior[key] !== undefined && prior[key] !== card[key]) {
        merged = { ...merged, [key]: prior[key] };
        changed = true;
      }
    }
    return merged;
  });
  return changed ? { ...next, artifacts } : next;
}

export function isManualMotionSelection(
  artifacts: readonly SuperAgentArtifact[],
  activeTabId: string,
  source: 'auto' | 'user',
): boolean {
  if (source !== 'user') return false;
  const open = artifacts.find(card => card.id === activeTabId);
  return open?.kind === 'motion-export' || open?.kind === 'motion-project';
}

export function updateFailedExportIds(
  prev: ReadonlySet<string>,
  artifactId: string,
  failed: boolean,
): ReadonlySet<string> {
  if (failed) {
    if (prev.has(artifactId)) return prev;
    const next = new Set(prev);
    next.add(artifactId);
    return next;
  }
  if (!prev.has(artifactId)) return prev;
  const next = new Set(prev);
  next.delete(artifactId);
  return next;
}

export function pruneRecoveredFailedExportIds(
  prev: ReadonlySet<string>,
  prevArtifacts: readonly SuperAgentArtifact[],
  nextArtifacts: readonly SuperAgentArtifact[],
): ReadonlySet<string> {
  if (prev.size === 0 || !Array.isArray(prevArtifacts) || !Array.isArray(nextArtifacts)) return prev;
  const prevById = new Map(prevArtifacts.map(card => [card.id, card]));
  const nextById = new Map(nextArtifacts.map(card => [card.id, card]));
  let next: Set<string> | null = null;
  for (const id of prev) {
    const card = nextById.get(id);
    const prior = prevById.get(id);
    const recovered = !card
      || (prior?.exportAvailable === false && card.exportAvailable === true)
      || (prior && ((prior.url ?? '') !== (card.url ?? '') || (prior.downloadUrl ?? '') !== (card.downloadUrl ?? '')));
    if (recovered) {
      next ??= new Set(prev);
      next.delete(id);
    }
  }
  return next ?? prev;
}
