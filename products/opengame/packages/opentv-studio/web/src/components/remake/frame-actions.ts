import type { CanvasDocument, WorkflowJob } from '../../../../../../packages/opentv-shared/types.ts';

export type FrameChoice = 'redraw' | 'keep';
export interface QueuedFrame {
  number: number;
  choice: FrameChoice;
  correction?: string;
  batchId: string;
  scope: string;
  snapshot: string;
}

// An adjacent take may complete while waiting. Bind the choice to the reviewed
// image, its inputs, the shot and the models, not to the old canvas revision.
export function frameSnapshot(canvas: CanvasDocument, number: number): string | undefined {
  const image = canvas.nodes.find(n => n.id === 'adapt-shot-' + number + '-img');
  const video = canvas.nodes.find(n => n.id === 'adapt-shot-' + number + '-vid');
  const review = video?.data.adaptFrameReview;
  if (!image || !video || image.data.status !== 'completed' || image.data.stale ||
      video.data.status !== 'error' || review?.status !== 'hold' || !review.frameId ||
      review.frameId !== image.data.outputAssets?.[0]?.id) return;
  const production = canvas.nodes.find(n => n.id === 'adapt-editor')?.data.adaptProduction;
  const inputs = canvas.edges.filter(e => e.target === image.id || e.target === video.id).map(e =>
    [e.source, e.target, e.targetHandle, canvas.nodes.find(n => n.id === e.source)?.data.outputAssets?.[0]?.id]);
  return JSON.stringify([canvas.projectId, canvas.id, image.data, video.data, inputs, production]);
}

export function checkFrameChoice(entry: QueuedFrame, canvas: CanvasDocument, jobs: WorkflowJob[], scope: string) {
  if (entry.scope !== scope) return '账号状态已变化，请重新确认。';
  const related = jobs.filter(j => j.projectId === canvas.projectId && (!j.canvasId || j.canvasId === canvas.id));
  const batch = related.find(j => j.kind === 'workflow' && j.id === entry.batchId);
  if (!batch || batch.status === 'cancelled') return '原任务已停止或找不到。';
  if (related.some(j => j.status === 'running' || j.status === 'queued') ||
      canvas.nodes.some(n => n.data.status === 'running' || n.data.status === 'queued')) {
    return '还有其他任务运行，请稍后重试。';
  }
  if (!canvas.revision || frameSnapshot(canvas, entry.number) !== entry.snapshot) {
    return '首帧、拍摄设置或审查建议已变化，请重新确认。';
  }
}

// Some reviewers include shot numbers even though the server already supplies them.
export function frameReason(raw?: string) {
  return raw?.replace(/^首帧待确认[：:]\s*/, '').replace(/第\s*(\d+)\s*镜\s*第\s*\1\s*镜/g, '第 $1 镜');
}
