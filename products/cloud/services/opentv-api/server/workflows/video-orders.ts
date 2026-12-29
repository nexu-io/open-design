import { outstandingVideoOrder, videoOrderInputKey, videoOrderInputsChanged } from '../../../../packages/opentv-shared/video-order-inputs.ts';
import type { CanvasDocument, CanvasNode, ProjectMetadata, VideoOrder } from '../../../../packages/opentv-shared/types.ts';

export { outstandingVideoOrder, videoOrderInputKey, videoOrderInputsChanged };

// A run only checks the outstanding order while the node requests the same video.
export function restoreOnlyVideoOrder(project: ProjectMetadata, canvas: CanvasDocument, node: CanvasNode) {
  const order = node.type === 'video' ? outstandingVideoOrder(project, canvas.id, node.id) : undefined;
  return order && !videoOrderInputsChanged(order, project, canvas, node) ? order : undefined;
}

// Keep the existing manual recovery requirement for settled guarded downloads.
// A timeout can also be settled if a previous status check failed to download.
export function recoveringJobId(order?: VideoOrder) {
  return order && (order.status === 'pending' || order.waitTimedOut) ? order.jobId ?? order.id : undefined;
}
