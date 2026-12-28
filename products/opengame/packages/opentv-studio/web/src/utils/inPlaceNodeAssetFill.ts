/**
 * Pure helpers for in-place asset drop fill on existing compatible canvas nodes (OPEND-8432 FE slice).
 *
 * Preserves existing node metadata (label, prompt, model, aspectRatio) and all canvas edges,
 * appends a NodeTake into both `takeHistory` and legacy `takes` so server `writeTake` never
 * clobbers dropped outputs, and relies on `useAppStore`'s `STALE_TRIGGER_KEYS` (`outputAssets`)
 * for automatic downstream stale propagation.
 */
import type { AssetItem, AssetKind, AssetRef, CanvasNode, CanvasNodeData, NodeTake } from '@shared/types';

export type InPlaceMediaKind = 'image' | 'video' | 'audio';

let activeDraggedInternalAssetKind: AssetKind | null = null;

export function setDraggedInternalAssetKind(kind: AssetKind | null): void {
  activeDraggedInternalAssetKind = kind;
}

export function getDraggedInternalAssetKind(): AssetKind | null {
  return activeDraggedInternalAssetKind;
}

export function isInPlaceMediaKind(kind: unknown): kind is InPlaceMediaKind {
  return kind === 'image' || kind === 'video' || kind === 'audio';
}

/**
 * Returns true when `node` can safely accept an in-place asset drop of `assetKind`
 * without corrupting an in-flight generation job.
 */
export function isCompatibleInPlaceDropNode(
  node: Pick<CanvasNode, 'type' | 'data'> | null | undefined,
  assetKind: AssetKind | null | undefined,
): boolean {
  if (!node || !assetKind) return false;
  const status = node.data?.status;
  if (status === 'running' || status === 'queued') return false;
  if (assetKind === 'model3d') return node.type === 'stage3d';
  if (isInPlaceMediaKind(assetKind)) return node.type === assetKind;
  return false;
}

/**
 * Best-effort kind inference during HTML5 `dragover` (where `dataTransfer.getData()` is empty).
 * Returns the asset kind when a single compatible file or stashed internal asset is being dragged.
 */
export function inferDraggedKindForHover(dt: DataTransfer | null): AssetKind | null {
  if (activeDraggedInternalAssetKind) return activeDraggedInternalAssetKind;
  if (!dt?.items || dt.items.length !== 1) return null;
  const item = dt.items[0];
  if (!item || item.kind !== 'file') return null;
  const mime = (item.type || '').toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime === 'model/gltf-binary' || mime === 'model/gltf+json') return 'model3d';
  return null;
}

/**
 * Preserves descriptive metadata from the source AssetItem after cloud `copyAsset`,
 * since `POST /projects/:project/assets/copy` only returns an extensionless `assetId`
 * which would otherwise degrade `kind` to `'other'`.
 */
export function mergeCopiedAssetMetadata(source: AssetItem, copied: AssetItem): AssetItem {
  return {
    ...source,
    ...copied,
    crossStudio: undefined,
    kind: copied.kind && copied.kind !== 'other' ? copied.kind : source.kind,
    name: source.name || copied.name,
    mimeType: copied.mimeType || source.mimeType,
    width: copied.width ?? source.width,
    height: copied.height ?? source.height,
    durationSec: copied.durationSec ?? source.durationSec,
    category: copied.category ?? source.category,
  };
}

function makeDropTakeId(asset: AssetRef, index: number): string {
  const base = (asset.id || asset.relativePath || asset.name || 'asset').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
  return `drop-${base || 'media'}-${Date.now().toString(36)}-${index}`;
}

/**
 * Builds an atomic node data patch that fills `existingNode` with `asset` in place.
 * - Preserves `label`, `prompt`, `model`, `aspectRatio`, and all edges.
 * - Preserves prior takes (including a pre-existing `outputAssets` with no `takeHistory`).
 * - Syncs both `takeHistory` and legacy `takes` so server `writeTake` (`COALESCE(takes, takeHistory)`)
 *   never discards the dropped take on a later regeneration.
 */
export function buildInPlaceMediaFillPatch(
  existingNode: Pick<CanvasNode, 'id' | 'type' | 'data'>,
  asset: AssetRef,
  nowIso: string = new Date().toISOString(),
): Partial<CanvasNodeData> {
  const existingData = existingNode.data ?? ({} as CanvasNodeData);
  const existingHistory: NodeTake[] = Array.isArray(existingData.takeHistory) && existingData.takeHistory.length > 0
    ? [...existingData.takeHistory]
    : Array.isArray(existingData.takes) && existingData.takes.length > 0
      ? [...existingData.takes]
      : [];

  // Preserve an existing output asset as Take 1 before appending the replacement take.
  if (
    existingHistory.length === 0
    && Array.isArray(existingData.outputAssets)
    && existingData.outputAssets.length > 0
  ) {
    existingHistory.push({
      id: existingData.lastJobId || makeDropTakeId(existingData.outputAssets[0], 0),
      createdAt: existingData.outputAssets[0].createdAt || nowIso,
      modelId: existingData.model,
      providerId: existingData.providerId,
      prompt: existingData.prompt ?? '',
      outputAssets: [...existingData.outputAssets],
    });
  }

  const nextTake: NodeTake = {
    id: makeDropTakeId(asset, existingHistory.length),
    createdAt: asset.createdAt || nowIso,
    prompt: existingData.prompt ?? '',
    outputAssets: [asset],
  };
  const nextHistory = [...existingHistory, nextTake];

  return {
    status: 'completed',
    uploadState: undefined,
    errorMessage: undefined,
    errorCode: undefined,
    stale: false,
    staleReason: undefined,
    staleSince: undefined,
    outputAssets: [asset],
    takeHistory: nextHistory,
    takes: nextHistory,
    activeTakeIndex: nextHistory.length - 1,
    ...(existingNode.type === 'audio' && asset.durationSec ? { durationSec: asset.durationSec } : {}),
  };
}

/**
 * Builds the cleanup patch when an in-place local file upload fails.
 * Always clears `uploadState`, and restores `priorStatus` only if the node is still
 * drop-compatible and still holds that exact pre-drop status (never overwriting concurrent
 * transitions to `running`, `queued`, `completed`, or `error`).
 */
export function buildInPlaceUploadFailurePatch(
  latestNode: Pick<CanvasNode, 'type' | 'data'>,
  assetKind: AssetKind | null | undefined,
  priorStatus: CanvasNodeData['status'],
): Partial<CanvasNodeData> {
  const currentStatus = latestNode.data?.status ?? 'idle';
  if (
    isCompatibleInPlaceDropNode(latestNode, assetKind)
    && currentStatus === priorStatus
  ) {
    return {
      uploadState: undefined,
      status: priorStatus,
    };
  }
  return {
    uploadState: undefined,
  };
}
