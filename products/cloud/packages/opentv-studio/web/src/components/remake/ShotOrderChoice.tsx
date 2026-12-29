import { Button } from 'open-design-ui/button';
import VideoGenerate from 'open-design-ui/icons/video-on-ai-line';
import { applyNodeOverrides } from '@shared/node-validation';
import type { CanvasDocument, CanvasNode, ProjectMetadata, VideoOrder, WorkflowJob } from '@shared/types';
import { cloudVideoCheck } from '../../store/videoRecovery';
import { outstandingVideoOrder, videoOrderInputsChanged } from '@shared/video-order-inputs';
import { api, ApiError } from '../../api/client';
import { videoOrders } from '../../i18n/video-orders';
import { useAppStore } from '../../store/useAppStore';

export interface ShotRecovery {
  id: string;
  nodeId: string;
  jobId: string;
  label: string;
  pending: boolean;
  order?: VideoOrder;
  taskId: string;
  errorCode?: string | null;
  project: Pick<ProjectMetadata, 'aspectRatio' | 'entities'>;
}

export function isNodeDone(node?: CanvasNode): boolean {
  if (!node) return false;
  return node.data.status === 'completed' && Boolean(node.data.outputAssets?.length || node.data.outputText);
}

export function nodePrimaryAssetUrl(projectId: string, node?: CanvasNode): string | null {
  const rel = node?.data.outputAssets?.[0]?.relativePath;
  if (!rel) return null;
  const rev = node?.data.takeHistory?.length ?? 1;
  return `${api.getAssetFileUrl(projectId, rel)}&v=${rev}`;
}

/** The order each shot would check on its next run, as the server decides it. */
export function shotRecoveries(project: ProjectMetadata, canvasId: string, nodes: CanvasNode[], jobs: WorkflowJob[]): ShotRecovery[] {
  return nodes.flatMap<ShotRecovery>(node => {
    const check = cloudVideoCheck(jobs.find(j => j.id === node.data.lastJobId && j.projectId === project.id
      && j.canvasId === canvasId && j.nodeId === node.id));
    if (check) return [{
      id: check.id, nodeId: node.id, jobId: node.data.lastJobId ?? check.id, label: node.data.label, pending: true,
      taskId: check.taskId, errorCode: check.errorCode, project,
    }];
    const order = outstandingVideoOrder(project, canvasId, node.id);
    return order ? [{
      id: order.id, nodeId: node.id, jobId: order.jobId ?? order.id, label: node.data.label, pending: order.status === 'pending',
      order, taskId: order.taskId, project: { aspectRatio: project.aspectRatio, entities: project.entities },
    }] : [];
  });
}

/** The production model or shot settings differ from the shot's unconfirmed order. */
export function switchedShotOrder(original: ShotRecovery | undefined, video: CanvasNode | undefined,
  canvas: CanvasDocument | null | undefined, model: string | undefined) {
  if (!original?.pending || !original.order || !video || !canvas) return undefined;
  const overrides = model && model !== video.data.model ? { model } : undefined;
  const node = applyNodeOverrides(video, overrides);
  return videoOrderInputsChanged(original.order, original.project, canvas, node) ? { ...original, order: original.order, overrides } : undefined;
}

/** A run with changed settings only checked the original order, which is still unconfirmed. */
export function switchedOrderError(err: unknown) {
  const body = err instanceof ApiError ? err.body as { code?: string; inputsChanged?: boolean; taskId?: string } | null : null;
  if (body?.code !== 'video_pending' || !body.inputsChanged) return undefined;
  return videoOrders[useAppStore.getState().locale].switchedPending(body.taskId ?? '');
}

interface ShotOrderChoiceProps {
  number: number;
  order: VideoOrder;
  busy: boolean;
  onCheck: () => void;
  onConfirmNew: () => void;
}

/** Check the original order, or confirm one new order with the current settings. */
export function ShotOrderChoice({ number, order, busy, onCheck, onConfirmNew }: ShotOrderChoiceProps) {
  const copy = videoOrders[useAppStore(s => s.locale)];
  const confirm = async () => {
    if (await useAppStore.getState().requestConfirmation(copy.confirmNewOnceWarning(order.taskId))) onConfirmNew();
  };
  return (
    <div data-testid={'adapt-switched-order-' + number}
      style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--od-space-4)', overflowWrap: 'anywhere' }}>
      <span style={{ flexBasis: '100%', fontSize: 'var(--od-text-sm)' }}>{copy.switchedPending(order.taskId)}</span>
      <Button type="button" variant="secondary" size="sm" disabled={busy} data-testid={'adapt-check-original-' + number}
        onClick={onCheck}>
        {copy.checkOriginal}
      </Button>
      <Button type="button" variant="ghost" size="sm" disabled={busy} data-testid={'adapt-confirm-new-' + number}
        icon={<VideoGenerate size={13} aria-hidden="true" />} onClick={() => void confirm()}>
        {copy.confirmNewOnce}
      </Button>
    </div>
  );
}
