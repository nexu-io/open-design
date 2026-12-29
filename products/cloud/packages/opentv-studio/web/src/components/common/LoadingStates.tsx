import { visibleInterval } from '@/utils/visibleInterval';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import RiBox3Line from 'open-design-ui/icons/box-3-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiFocus3Line from 'open-design-ui/icons/focus-3-line';
import RiStopFill from 'open-design-ui/icons/stop-fill';
import RiTimeLine from 'open-design-ui/icons/time-line';
import { cn } from 'open-design-ui/cn';
import { Button } from 'open-design-ui/button';
import type { NodeStatus, NodeType, WorkflowJob } from '@shared/types';
import { formatQueuedReason, getQueueCopy } from '@/i18n/video-orders';
import { classifyJobMediaType } from '@/store/taskQueueEngine';
import { useAppStore } from '@/store/useAppStore';
import { resolveTrackedSmoothProgress, useSmoothProgressClock } from './useSmoothProgress';
import '@/styles/loading.css';

export interface OpenTvBrandLoaderProps {
  label?: string;
  size?: 'sm' | 'md' | 'lg';
  compact?: boolean;
  minimal?: boolean;
  className?: string;
}

export const OpenTvBrandLoader: React.FC<OpenTvBrandLoaderProps> = ({
  label,
  size = 'md',
  compact = false,
  minimal = false,
  className,
}) => (
  <div
    className={cn(
      'otv-brand-loader',
      `otv-brand-loader--${size}`,
      compact && 'otv-brand-loader--compact',
      minimal && 'otv-brand-loader--minimal',
      className,
    )}
  >
    <div className="otv-brand-loader-emblem" aria-hidden="true">
      {!minimal && <span className="otv-brand-loader-ring" />}
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="-16 -16 323 323"
        className="otv-brand-loader-svg"
      >
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M145.5 0C225.857 0 291 65.1426 291 145.5C291 225.857 225.857 291 145.5 291H19.3581C8.64385 291 0.000681982 282.358 0.000616442 271.644C0.000417939 239.193 1.50624e-09 174.523 0 145.5C0 65.1426 65.1426 5.2069e-06 145.5 0ZM145.501 29.1004C81.2147 29.1004 29.1004 81.2147 29.1004 145.501C29.1005 209.786 81.2147 261.9 145.501 261.9C209.786 261.9 261.9 209.786 261.9 145.501C261.9 81.2147 209.786 29.1004 145.501 29.1004Z"
          fill="currentColor"
        />
        <path
          d="M116.4 92L199.6 139.5Q210 145.5 199.6 151.5L116.4 199Q106 205 106 193V98Q106 86 116.4 92Z"
          fill="currentColor"
        />
      </svg>
    </div>
    {!minimal && (
      <div className="otv-brand-loader-bar" aria-hidden="true">
        <div className="otv-brand-loader-shimmer" />
      </div>
    )}
    {!minimal && label && <span className="otv-brand-loader-label">{label}</span>}
  </div>
);

function formatElapsed(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function renderModalityKinetic(nodeType: NodeType): React.ReactNode {
  switch (nodeType) {
    case 'video':
      return (
        <div className="otv-gen-video-frame" aria-hidden="true">
          <RiFilmLine size={20} />
          <span className="otv-gen-video-scan" />
        </div>
      );
    case 'image':
      return (
        <div className="otv-gen-image-canvas" aria-hidden="true">
          <RiFocus3Line size={22} />
        </div>
      );
    case 'audio':
      return (
        <div className="otv-gen-eq" aria-hidden="true">
          {Array.from({ length: 7 }).map((_, idx) => (
            <span key={idx} className="otv-eq-bar" />
          ))}
        </div>
      );
    case 'editor':
      return (
        <div className="otv-gen-editor-tracks" aria-hidden="true">
          <span className="otv-gen-editor-lane" />
          <span className="otv-gen-editor-lane" />
          <span className="otv-gen-editor-lane" />
          <span className="otv-gen-editor-sweep" />
        </div>
      );
    case 'stage3d':
      return (
        <div className="otv-gen-stage3d-cube" aria-hidden="true">
          <RiBox3Line size={28} />
        </div>
      );
    case 'script':
    case 'director':
    case 'text':
    default:
      return (
        <div className="otv-gen-draft-lines" aria-hidden="true">
          <span className="otv-skeleton-line" style={{ width: '88%' }} />
          <span className="otv-skeleton-line" style={{ width: '70%' }} />
          <span className="otv-skeleton-line" style={{ width: '50%' }} />
        </div>
      );
  }
}

export interface NodeGenerationOverlayProps {
  nodeId: string;
  nodeType: NodeType;
  status: NodeStatus;
  activeJob?: WorkflowJob;
  isZh: boolean;
}

export const NodeGenerationOverlay: React.FC<NodeGenerationOverlayProps> = ({
  nodeId,
  nodeType,
  status,
  activeJob,
  isZh,
}) => {
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const activeCanvasId = useAppStore((s) => s.activeCanvasId);
  const jobs = useAppStore((s) => s.jobs);
  const cancelJob = useAppStore((s) => s.cancelJob);

  const job = useMemo(
    () =>
      activeJob ??
      jobs.find(
        (j) =>
          j.nodeId === nodeId &&
          (!activeProjectId || j.projectId === activeProjectId) &&
          (!activeCanvasId || j.canvasId === activeCanvasId) &&
          !j.finishedAt &&
          (j.status === 'running' || j.status === 'queued'),
      ),
    [activeJob, jobs, nodeId, activeProjectId, activeCanvasId],
  );

  const effectiveStatus = job?.status ?? status;
  const isQueued = effectiveStatus === 'queued';
  const nowMs = useSmoothProgressClock(!isQueued);

  const [fallbackStartMs] = useState<number>(() => Date.now());
  const [enteredRunningAt, setEnteredRunningAt] = useState<number | null>(null);
  const wasQueuedRef = useRef<boolean>(isQueued);

  useEffect(() => {
    if (wasQueuedRef.current && !isQueued) {
      setEnteredRunningAt(Date.now());
    } else if (isQueued) {
      setEnteredRunningAt(null);
    }
    wasQueuedRef.current = isQueued;
  }, [isQueued]);

  const startMs = useMemo(() => {
    if (job?.runningStartedAt) {
      const parsed = Date.parse(job.runningStartedAt);
      if (Number.isFinite(parsed)) return parsed;
    }
    if (enteredRunningAt !== null) return enteredRunningAt;
    if (job?.startedAt) {
      const parsed = Date.parse(job.startedAt);
      if (Number.isFinite(parsed)) return parsed;
    }
    return fallbackStartMs;
  }, [job?.runningStartedAt, job?.startedAt, enteredRunningAt, fallbackStartMs]);

  const [elapsedSec, setElapsedSec] = useState(() =>
    isQueued ? 0 : Math.max(0, Math.floor((Date.now() - startMs) / 1000)),
  );

  useEffect(() => {
    if (isQueued) {
      setElapsedSec(0);
      return;
    }
    return visibleInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    }, 1000);
  }, [startMs, isQueued]);

  const qCopy = getQueueCopy(isZh);
  const rawJobMsg = job?.message;
  const stageMessage = isQueued
    ? formatQueuedReason(job, isZh)
    : rawJobMsg && rawJobMsg !== 'running' && rawJobMsg !== 'submitting' && rawJobMsg !== 'queued'
      ? rawJobMsg
      : qCopy.generating;

  const mediaType = classifyJobMediaType(
    job ?? {
      id: `node:${nodeId}`,
      projectId: activeProjectId ?? '',
      canvasId: activeCanvasId ?? '',
      nodeId,
      kind: nodeType === 'editor' ? 'stitch' : 'node',
      status: isQueued ? 'queued' : 'running',
      progress: 1,
      startedAt: new Date(startMs).toISOString(),
    },
    { type: nodeType },
  );

  const smooth = isQueued
    ? { percent: 0, isSimulated: false, stage: 'queued' as const }
    : resolveTrackedSmoothProgress(
        job ?? {
          id: `node:${nodeId}`,
          status: 'running',
          progress: 1,
          startedAt: new Date(startMs).toISOString(),
          runningStartedAt: new Date(startMs).toISOString(),
        },
        mediaType,
        nowMs,
      );

  const hasDeterminateProgress = !isQueued && smooth.percent > 0;
  const pct = hasDeterminateProgress ? smooth.percent : 0;

  return (
    <div
      className="otv-node-gen-overlay nodrag"
      role="status"
      aria-live="polite"
      data-status={isQueued ? 'queued' : 'running'}
      data-testid={`node-gen-overlay-${nodeId}`}
    >
      {!isQueued && (
        <>
          <div className="otv-gen-sheen" aria-hidden="true" />
          <span className="otv-gen-reticle otv-gen-reticle-tl" aria-hidden="true" />
          <span className="otv-gen-reticle otv-gen-reticle-tr" aria-hidden="true" />
          <span className="otv-gen-reticle otv-gen-reticle-bl" aria-hidden="true" />
          <span className="otv-gen-reticle otv-gen-reticle-br" aria-hidden="true" />
        </>
      )}

      <div className="otv-gen-header">
        {isQueued ? (
          <span className="otv-gen-queued-pill">
            <RiTimeLine size={11} aria-hidden="true" />
            <span>{qCopy.queued}</span>
          </span>
        ) : (
          <span className="otv-gen-elapsed">{formatElapsed(elapsedSec)}</span>
        )}
        {job && job.cancellable !== false && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="nodrag"
            aria-label={isQueued ? qCopy.cancelQueue : qCopy.cancelGeneration}
            title={isQueued ? qCopy.cancelQueue : qCopy.cancelShort}
            icon={<RiStopFill size={14} aria-hidden="true" />}
            data-testid={`node-cancel-job-${job.id}`}
            onClick={(e) => {
              e.stopPropagation();
              void cancelJob(job.id);
            }}
          />
        )}
      </div>

      <div className="otv-gen-kinetic">
        {isQueued ? (
          <div className="otv-gen-queued-badge" aria-hidden="true">
            <RiTimeLine size={20} />
          </div>
        ) : (
          renderModalityKinetic(nodeType)
        )}
      </div>

      <div className="otv-gen-footer">
        <div className="otv-gen-status-row">
          <span className="otv-gen-stage-msg" title={stageMessage}>
            {stageMessage}
          </span>
          {hasDeterminateProgress && <span className="otv-gen-pct">{pct}%</span>}
        </div>
        <div className="otv-gen-progress-track" aria-hidden="true">
          {isQueued ? (
            <div className="otv-gen-progress-queued" />
          ) : hasDeterminateProgress ? (
            <div className="otv-gen-progress-fill" style={{ width: `${pct}%` }} />
          ) : (
            <div className="otv-gen-progress-indeterminate" />
          )}
        </div>
      </div>
    </div>
  );
};
