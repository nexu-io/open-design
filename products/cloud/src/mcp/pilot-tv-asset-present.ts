import { posix } from 'node:path';
import { OPENTV_API_PREFIX, isUnsafeExternalAssetRef, type TvCanvasGraphNode } from '../../packages/opentv-contracts/index.ts';
import { isUuid } from '../../shared/project-validation.ts';
import { ToolInputError } from '../../shared/tool-input-error.ts';
import { CloudError } from '../contracts/errors.ts';
import { getMimeType } from '../studio/etag.ts';
import type { PilotTvActor, PilotTvPort } from '../../gateway/pilot/pilot-tv-kernel.ts';

type OutputGroup = { label?: unknown; assets: unknown };
type CanvasReader = Pick<PilotTvPort, 'getCanvasOutputs' | 'getCanvas'>;

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function mediaMime(filename: string): string | undefined {
  const ext = posix.extname(filename).toLowerCase();
  const mime = ext === '.ogv' ? 'video/ogg' : ext === '.oga' ? 'audio/ogg' : getMimeType(filename);
  return /^(video|image|audio)\//.test(mime) ? mime : undefined;
}

function normalizeRef(value: string): string {
  const ref = value.replace(/^(?:\.\/)*(?:assets\/)?/, '');
  const stem = mediaMime(ref) ? ref.slice(0, -posix.extname(ref).length) : ref;
  return isUuid(stem) ? stem.toLowerCase() : ref;
}

function safeKey(value: string): boolean {
  return !isUnsafeExternalAssetRef(value) && !value.includes('..')
    && !value.split('/').some(segment => !segment || segment === '.');
}

function* graphOutputs(nodes: TvCanvasGraphNode[]): Generator<OutputGroup> {
  for (const { data } of nodes) {
    yield { label: data.label, assets: data.outputAssets };
    for (const history of [data.takes, data.takeHistory]) {
      if (!Array.isArray(history)) continue;
      for (const take of history) yield { label: data.label, assets: take?.outputAssets };
    }
  }
}

function findOutput(groups: Iterable<OutputGroup>, requested: string) {
  const ref = normalizeRef(requested);
  let alias;
  for (const { label, assets } of groups) {
    if (!Array.isArray(assets)) continue;
    for (const raw of assets) {
      // Raw graph takes use id, while the canvas outputs projection exposes assetId.
      const relativePath = text(raw?.relativePath);
      const name = text(raw?.name);
      const assetId = text(raw?.assetId) || text(raw?.id) || relativePath;
      if (!assetId) continue;
      const asset = { assetId, relativePath, name, kind: text(raw.kind), label: text(label) };
      if (assetId === requested) return asset;
      if (!alias && ref && [assetId, relativePath, name].some(value => normalizeRef(value) === ref)) alias = asset;
    }
  }
  return alias;
}

export async function presentTvAsset(
  port: CanvasReader | undefined,
  actor: PilotTvActor,
  projectId: string,
  requested: string,
  canvasId?: string,
) {
  if (!port?.getCanvasOutputs && !port?.getCanvas) {
    throw new CloudError('SERVICE_UNAVAILABLE', 'TV Studio service bridge is not configured.', { status: 503, applied: false });
  }
  const outputs = await port.getCanvasOutputs?.(actor, { projectId, ...(canvasId ? { canvasId } : {}) });
  let resolvedCanvasId = outputs?.canvasId || canvasId;
  let matched = outputs && findOutput(outputs.outputs, requested);
  if (!matched && port.getCanvas) {
    const record = await port.getCanvas(actor, { projectId, ...(resolvedCanvasId ? { canvasId: resolvedCanvasId } : {}) });
    resolvedCanvasId = record.canvasId || resolvedCanvasId;
    matched = findOutput(graphOutputs(record.graph.nodes), requested);
  }
  if (!matched) {
    throw new CloudError('NOT_FOUND', `Output "${requested}" was not found on the TV canvas in project "${projectId}".`, {
      status: 404, applied: false,
    });
  }

  const { assetId, relativePath, name, label } = matched;
  const keys = [relativePath, name, assetId].map(key => key.replace(/^\.\//, '')).filter(safeKey);
  const assetKey = keys[0];
  if (!assetKey) throw new CloudError('INVALID_PATH', 'TV output has no safe asset key.', { applied: false });
  const kind = matched.kind.toLowerCase();
  const declaredKind = kind === 'image' || kind === 'video' || kind === 'audio' ? kind : undefined;
  const filename = keys.find(key => {
    const mime = mediaMime(key);
    return mime && (!declaredKind || mime.startsWith(`${declaredKind}/`));
  });
  const mimeType = filename ? mediaMime(filename) : undefined;
  const modality = declaredKind || mimeType?.split('/')[0];
  if (!modality) throw new ToolInputError('Only TV video, image or audio outputs can be presented.', 'assetId', 'invalid_format');

  const downloadFilename = posix.basename(filename || assetKey);
  const url = `${OPENTV_API_PREFIX}/assets/${encodeURIComponent(projectId)}/${encodeURIComponent(assetKey)}/file`;
  const downloadUrl = `${url}?download=1&filename=${encodeURIComponent(downloadFilename)}`;
  const now = Date.now();
  const identity = { projectId, ...(resolvedCanvasId ? { canvasId: resolvedCanvasId } : {}), assetId };
  const artifact = {
    id: `tv-asset:${projectId}:${assetId}`,
    kind: `asset-${modality}`,
    title: label || downloadFilename,
    subtitle: downloadFilename,
    ...identity,
    ...(mimeType ? { mimeType } : {}),
    url,
    downloadUrl,
    createdAt: now,
    updatedAt: now,
  };
  return {
    workId: projectId,
    result: { presented: true, target: 'artifact', studio: 'tv', ...identity, previewUrl: url, downloadUrl, artifact },
  };
}
