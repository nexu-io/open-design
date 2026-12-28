import { collectConsumedNodeMediaRefs } from './node-validation.ts';
import type { CanvasDocument, CanvasNode, ProjectMetadata, VideoOrder } from './types.ts';

type ProjectInputs = Pick<ProjectMetadata, 'aspectRatio' | 'entities'>;

declare module './types.ts' {
  interface CanvasNodeData {
    videoOrderCheck?: { orderId: string; jobId: string };
  }

  interface VideoOrder {
    /** Request settings at submission. See `videoOrderInputKey`. */
    inputKey?: string;
    /** Job ID of a new order the user confirmed while this one was still unconfirmed.
     * This order stays recoverable, but runs no longer check it and its video
     * does not replace the newer result. */
    supersededBy?: string;
  }
}

// The order a run checks for this node. A superseded order stays recoverable
// from Jobs, but runs no longer check it.
export function outstandingVideoOrder(project: Pick<ProjectMetadata, 'videoOrders'>, canvasId: string, nodeId: string) {
  return project.videoOrders?.findLast(order => order.canvasId === canvasId && order.nodeId === nodeId &&
    !order.supersededBy && (order.status === 'pending' || order.status === 'succeeded'));
}

// A workflow can wait on an earlier receipt after the checking job has expired.
export function videoOrderOwner(order: VideoOrder, data: CanvasNode['data']) {
  const check = data.videoOrderCheck;
  return check?.orderId === order.id ? check.jobId : order.jobId ?? order.id;
}

function modelKey(model?: string) {
  return model?.trim().replace(/^opendesign:/i, '').toLowerCase() || undefined;
}

/**
 * Request settings that change what a video order generates: model, mode,
 * duration, resolution, aspect ratio, native audio and the consumed frames or reference media.
 * The prompt is excluded, so a rerun with an edited prompt still only checks the
 * original order. The key is stored on the order and compared on the next run.
 */
export function videoOrderInputKey(project: ProjectInputs, canvas: CanvasDocument | undefined, node: CanvasNode): string {
  const { model, mode, durationSec, resolution, aspectRatio, generateAudio } = node.data;
  const media = collectConsumedNodeMediaRefs(canvas, node, { entities: project.entities })
    .map(ref => [ref.sourceProjectId ?? '', ref.kind, ref.relativePath]);
  return JSON.stringify([
    modelKey(model) ?? '', mode?.trim().toLowerCase() ?? '', durationSec ?? 5, resolution?.trim().toLowerCase() ?? '',
    aspectRatio ?? project.aspectRatio ?? '9:16', media, generateAudio ?? false,
  ]);
}

/**
 * Whether the node now requests something other than the order. Orders created
 * before the key was stored only compare an explicitly selected model.
 */
export function videoOrderInputsChanged(
  order: Pick<VideoOrder, 'inputKey' | 'take'>,
  project: ProjectInputs,
  canvas: CanvasDocument | undefined,
  node: CanvasNode,
): boolean {
  if (order.inputKey) return order.inputKey !== videoOrderInputKey(project, canvas, node);
  const current = modelKey(node.data.model);
  return Boolean(current && current !== modelKey(order.take?.modelId));
}
