import { isUnconfirmedGeneration } from '@shared/generation-outcome';
import { isSettledTransferPendingJob } from '@/api/cloudJobs';
import React, { useMemo, useState } from 'react';
import RiBox3Line from 'open-design-ui/icons/box-3-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiErrorWarningLine from 'open-design-ui/icons/error-warning-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiImageLine from 'open-design-ui/icons/image-line';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiMusic2Line from 'open-design-ui/icons/music-2-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import RiStopFill from 'open-design-ui/icons/stop-fill';
import RiTimeLine from 'open-design-ui/icons/time-line';
import { Button } from 'open-design-ui/button';
import { cn } from 'open-design-ui/cn';
import { PopoverTitle } from 'open-design-ui/popover';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { mediaLimitMessage } from '@shared/media-limit';
import type { AgentTaskSummary, CanvasDocument, CanvasNode, ProjectMetadata, WorkflowJob } from '@shared/types';
import { getTaskQueueCopy } from '@/i18n/task-queue';
import { formatQueuedReason, pendingOrderNotice, queueCopy, videoOrders } from '@/i18n/video-orders';
import { cloudVideoCheck } from '@/store/videoRecovery';
import type { Locale } from '@/i18n/locale';
import {
  buildQueueDisplayModel,
  collectRetryableFailedNodeIds,
  formatQueueJobError,
  formatRelativeJobTime,
  isSkippedUpstreamJob,
  type CanvasTaskProjection,
  type QueueMediaFilter,
  type QueueMediaType,
  type QueueStatusFilter,
  type TaskQueueJob,
} from '@/store/taskQueueEngine';
import { useAppStore } from '@/store/useAppStore';
import { useI18n } from '@/store/useI18n';
import { trackUiClick } from '@/tracking/tracert';
import { classifyNodeError } from '@/utils/monetization';
import { displayNodeLabel } from '@/utils/nodeVisuals';
import { ExportJobActions, exportStage } from '../common/ExportJobActions';
import { resolveTrackedSmoothProgress, useSmoothProgressClock } from '../common/useSmoothProgress';
import { focusCanvasNode } from '../drawers/NodeListDrawer';

const INITIAL_VISIBLE_LIMIT = 50;
const PAGE_STEP = 50;

const STATUS_FILTERS: readonly QueueStatusFilter[] = ['all', 'active', 'completed', 'failed'];

function MediaTypeIcon({ type, size = 12 }: { type: QueueMediaType; size?: number }) {
  switch (type) {
    case 'image':
      return <RiImageLine size={size} aria-hidden="true" />;
    case 'video':
      return <RiFilmLine size={size} aria-hidden="true" />;
    case 'audio':
      return <RiMusic2Line size={size} aria-hidden="true" />;
    case '3d':
      return <RiBox3Line size={size} aria-hidden="true" />;
    case 'other':
      return <RiSparkling2Line size={size} aria-hidden="true" />;
  }
}

const jobBadgeClass: Partial<Record<WorkflowJob['status'], string>> = {
  running: 'otv-badge-cyan',
  completed: 'otv-badge-success',
  error: 'otv-badge-danger',
};

export interface TaskQueuePopoverProps {
  project: ProjectMetadata;
  activeCanvasId: string | null;
  loadedCanvases: Record<string, CanvasDocument>;
  jobs: readonly WorkflowJob[];
  projection: CanvasTaskProjection;
  agentTasks: readonly AgentTaskSummary[];
  locale: Locale;
  isZh: boolean;
  workspaceReadOnly: boolean;
  agentTasksHeading: string;
  stopTaskLabel: string;
  onClose: () => void;
}

export const TaskQueuePopover: React.FC<TaskQueuePopoverProps> = ({
  project,
  activeCanvasId,
  loadedCanvases,
  jobs,
  projection,
  agentTasks,
  locale,
  isZh,
  workspaceReadOnly,
  agentTasksHeading,
  stopTaskLabel,
  onClose,
}) => {
  const t = useI18n();
  const qCopy = queueCopy[locale];
  const tqCopy = getTaskQueueCopy(locale);
  const videoCopy = videoOrders[locale];

  const openAgentTask = useAppStore((s) => s.openAgentTask);
  const stopAgentSession = useAppStore((s) => s.stopAgentSession);
  const cancelJob = useAppStore((s) => s.cancelJob);
  const recoverVideoOrder = useAppStore((s) => s.recoverVideoOrder);
  const runNode = useAppStore((s) => s.runNode);
  const retryFailedNodes = useAppStore((s) => s.retryFailedNodes);
  const selectNode = useAppStore((s) => s.selectNode);

  const [statusFilter, setStatusFilter] = useState<QueueStatusFilter>('all');
  const [mediaFilter, setMediaFilter] = useState<QueueMediaFilter>('all');
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_LIMIT);
  const [recovering, setRecovering] = useState<string>();
  const [retryingNodeId, setRetryingNodeId] = useState<string | null>(null);
  const [retryingAll, setRetryingAll] = useState(false);

  const activeCanvas = activeCanvasId ? loadedCanvases[`${project.id}:${activeCanvasId}`] : undefined;

  const projectJobs = useMemo(
    () => jobs.filter((job) => job.projectId === project.id && job.status !== 'waiting'),
    [jobs, project.id],
  );
  const activeJobs = useMemo(
    () => projectJobs.filter((j) => !j.finishedAt && (j.status === 'running' || j.status === 'queued')),
    [projectJobs],
  );
  const hasRunningJobs = useMemo(
    () => activeJobs.some((j) => j.status === 'running'),
    [activeJobs],
  );
  const nowMs = useSmoothProgressClock(hasRunningJobs);

  const activeWorkflowJobs = useMemo(
    () => projectJobs.filter((j) => j.kind === 'workflow' && !j.finishedAt && (j.status === 'running' || j.status === 'queued')),
    [projectJobs],
  );
  const settledTransferJobIds = useMemo(
    () => new Set(activeJobs.filter((job) => isSettledTransferPendingJob(job)).map((job) => job.id)),
    [activeJobs],
  );
  const recoverable = useMemo(() => {
    const local = project.videoOrders?.filter(o => o.canvasId === activeCanvasId &&
      (o.status === 'pending' || o.status === 'succeeded') &&
      (o.status === 'succeeded' || settledTransferJobIds.has(o.jobId ?? o.id)
        || !activeJobs.some(job => job.id === (o.jobId ?? o.id)))) ?? [];
    const cloud = projectJobs.flatMap(job => {
      const order = cloudVideoCheck(job);
      return order && order.canvasId === activeCanvasId && activeCanvas?.nodes.some(n => n.id === order.nodeId && n.type === 'video')
        && !local.some(o => (o.jobId ?? o.id) === order.id) ? [{ ...order, jobId: job.id }] : [];
    });
    return [...local, ...cloud];
  }, [project.videoOrders, activeCanvasId, activeCanvas, activeJobs, projectJobs, settledTransferJobIds]);
  const recoverableJobIds = useMemo(
    () => new Set(recoverable.map((o) => o.jobId ?? o.id)),
    [recoverable],
  );

  const localizeJobKind = (kind: WorkflowJob['kind']): string => qCopy.jobKind[kind] ?? kind;

  const displayModel = useMemo(() => {
    const resolveJobTitle = (job: TaskQueueJob, node?: CanvasNode): string => {
      if (node) return displayNodeLabel(node.data);
      return qCopy.jobKind[job.kind] ?? job.kind;
    };
    return buildQueueDisplayModel({
      projectId: project.id,
      activeCanvasId,
      loadedCanvases,
      jobs: projectJobs,
      projection,
      statusFilter,
      mediaFilter,
      resolveJobTitle,
    });
  }, [project.id, activeCanvasId, loadedCanvases, projectJobs, projection, statusFilter, mediaFilter, qCopy]);

  // If the currently chosen media filter no longer has any entries, gracefully fall back to 'all'.
  const effectiveMediaFilter: QueueMediaFilter =
    mediaFilter === 'all' || displayModel.presentMediaTypes.includes(mediaFilter)
      ? mediaFilter
      : 'all';

  const effectiveModel = useMemo(() => {
    if (effectiveMediaFilter === mediaFilter) return displayModel;
    const resolveJobTitle = (job: TaskQueueJob, node?: CanvasNode): string => {
      if (node) return displayNodeLabel(node.data);
      return qCopy.jobKind[job.kind] ?? job.kind;
    };
    return buildQueueDisplayModel({
      projectId: project.id,
      activeCanvasId,
      loadedCanvases,
      jobs: projectJobs,
      projection,
      statusFilter,
      mediaFilter: effectiveMediaFilter,
      resolveJobTitle,
    });
  }, [effectiveMediaFilter, mediaFilter, displayModel, project.id, activeCanvasId, loadedCanvases, projectJobs, projection, statusFilter, qCopy]);

  const retryableBatch = useMemo(
    () => collectRetryableFailedNodeIds(projection, activeCanvas),
    [projection, activeCanvas],
  );

  const handleFocusNode = (nodeId: string) => {
    selectNode(nodeId);
    focusCanvasNode(nodeId);
    onClose();
  };

  const handleRetrySingle = async (nodeId: string) => {
    if (workspaceReadOnly || retryingNodeId === nodeId || retryingAll) return;
    setRetryingNodeId(nodeId);
    try {
      await runNode(nodeId);
    } finally {
      setRetryingNodeId((current) => (current === nodeId ? null : current));
    }
  };

  const handleRetryAllFailed = async () => {
    if (workspaceReadOnly || retryingAll || retryableBatch.allIds.length === 0) return;
    setRetryingAll(true);
    try {
      await retryFailedNodes();
    } finally {
      setRetryingAll(false);
    }
  };

  const formatJobStatus = (job: TaskQueueJob, mediaType: QueueMediaType): { label: string; smoothPct: number } => {
    switch (job.status) {
      case 'queued':
        return { label: qCopy.queued, smoothPct: 0 };
      case 'running': {
        if (isSettledTransferPendingJob(job)) {
          return { label: videoCopy.settledTransferBadge, smoothPct: 95 };
        }
        const smooth = resolveTrackedSmoothProgress(job, mediaType, nowMs);
        if (job.kind === 'stitch' || job.kind === 'export') {
          const stage = exportStage(job, t.exportTask);
          return { label: `${stage} · ${smooth.percent}%`, smoothPct: smooth.percent };
        }
        return { label: `${qCopy.running} · ${smooth.percent}%`, smoothPct: smooth.percent };
      }
      case 'completed':
        return { label: qCopy.done, smoothPct: 100 };
      case 'waiting':
        return { label: videoCopy.pending, smoothPct: 0 };
      case 'cancelled':
        return { label: qCopy.cancelled, smoothPct: 0 };
      case 'error':
        return { label: qCopy.failed, smoothPct: 0 };
    }
  };

  const formatRowMessage = (job: TaskQueueJob): string | undefined => {
    if (isSkippedUpstreamJob(job)) return tqCopy.skippedUpstream;
    if (isSettledTransferPendingJob(job)) return videoCopy.settledTransferNotice;
    if (job.cloudStatus && isUnconfirmedGeneration(job.errorCode, job.cloudStatus)) return t.cloud.confirmUncertain;
    if ((job.kind === 'stitch' || job.kind === 'export') && job.status !== 'error') return undefined;
    if (job.status === 'queued') return formatQueuedReason(job, isZh);
    if (job.videoDispatch?.status === 'stopped') {
      return videoCopy.stoppedDuringSubmit(job.videoDispatch.workspaceId || videoCopy.original);
    }
    if (job.videoTask && job.status === 'cancelled') return videoCopy.stopped;
    if (job.status === 'error') {
      return formatQueueJobError(job, locale);
    }
    const raw = job.message;
    if (!raw || raw === 'running' || raw === 'submitting' || raw === 'queued' || raw === 'succeeded') {
      return undefined;
    }
    const code = classifyNodeError(raw);
    if (code) {
      const friendly = mediaLimitMessage(code, isZh);
      if (friendly) return friendly;
    }
    return raw;
  };

  const showMediaFilters = effectiveModel.presentMediaTypes.length >= 2;
  const visibleRows = effectiveModel.filteredRows.slice(0, visibleLimit);
  const hiddenRowCount = Math.max(0, effectiveModel.filteredRows.length - visibleRows.length);
  const isFiltered = statusFilter !== 'all' || effectiveMediaFilter !== 'all';
  const hasAnyContent =
    effectiveModel.pinnedFailures.length > 0 ||
    visibleRows.length > 0 ||
    activeWorkflowJobs.length > 0 ||
    recoverable.length > 0;

  return (
    <div className="otv-tq-root" data-testid="task-queue-popover">
      {agentTasks.length > 0 && (
        <div className="otv-tq-section">
          <PopoverTitle className="otv-tq-section-title">{agentTasksHeading}</PopoverTitle>
          <div className="otv-tq-stack">
            {agentTasks.slice(0, 5).map((task) => (
              <div key={`${task.projectId}:${task.id}`} className="otv-queue-row otv-tq-agent-row">
                <Button
                  type="button"
                  variant="plain"
                  className="otv-tq-title-btn"
                  onClick={() => {
                    onClose();
                    void openAgentTask(task.projectId, task.id);
                  }}
                >
                  <span className="otv-tq-row-title">{task.title}</span>
                  <span className="otv-muted otv-tq-row-sub">
                    {task.projectName ? `${task.projectName} · ` : ''}
                    {task.agentId} · {task.state}
                  </span>
                </Button>
                {task.state === 'running' && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => void stopAgentSession(task.projectId, task.id)}
                    title={stopTaskLabel}
                    aria-label={stopTaskLabel}
                    icon={<RiStopFill size={14} aria-hidden="true" />}
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="otv-tq-header">
        <PopoverTitle className="otv-tq-title">{tqCopy.title}</PopoverTitle>
      </div>

      {effectiveModel.totalUnfilteredCount > 0 && (
        <div className="otv-tq-filters">
          <Tabs
            variant="text"
            size="mini"
            value={statusFilter}
            onValueChange={(value) => {
              setStatusFilter(value as QueueStatusFilter);
              setVisibleLimit(INITIAL_VISIBLE_LIMIT);
            }}
          >
            <TabsList className="otv-tq-seg-tray" aria-label={tqCopy.title}>
              {STATUS_FILTERS.map((tab) => {
                const count = effectiveModel.statusCounts[tab];
                const isSelected = statusFilter === tab;
                return (
                  <TabsTrigger
                    key={tab}
                    value={tab}
                    data-testid={`queue-status-tab-${tab}`}
                    className={cn('otv-tq-seg-btn', isSelected && 'is-active')}
                  >
                    <span>{tqCopy.statusTabs[tab]}</span>
                    {tab !== 'all' && count > 0 && (
                      <span
                        className={cn(
                          'otv-tq-seg-count',
                          tab === 'failed' && 'is-danger',
                        )}
                      >
                        {count}
                      </span>
                    )}
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </Tabs>

          {showMediaFilters && (
            <div className="otv-tq-media-rail" data-testid="queue-media-filters">
              <Button
                type="button"
                variant="plain"
                data-active={effectiveMediaFilter === 'all' ? 'true' : undefined}
                data-testid="queue-media-chip-all"
                className={cn('otv-tq-media-chip', effectiveMediaFilter === 'all' && 'is-active')}
                onClick={() => {
                  setMediaFilter('all');
                  setVisibleLimit(INITIAL_VISIBLE_LIMIT);
                }}
              >
                {tqCopy.mediaTypes.all}
              </Button>
              {effectiveModel.presentMediaTypes.map((media) => {
                const isSelected = effectiveMediaFilter === media;
                return (
                  <Button
                    key={media}
                    type="button"
                    variant="plain"
                    data-active={isSelected ? 'true' : undefined}
                    data-testid={`queue-media-chip-${media}`}
                    className={cn('otv-tq-media-chip', isSelected && 'is-active')}
                    onClick={() => {
                      setMediaFilter(media);
                      setVisibleLimit(INITIAL_VISIBLE_LIMIT);
                    }}
                  >
                    <MediaTypeIcon type={media} size={11} />
                    <span>{tqCopy.mediaTypes[media]}</span>
                  </Button>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="otv-tq-scroll">
        {recoverable.map((order) => {
          const isSettledTransfer = order.status === 'succeeded' || settledTransferJobIds.has(order.jobId ?? order.id);
          return (
          <div key={order.id} className="otv-queue-row otv-tq-recoverable">
            <div className="otv-tq-row-title">
              {order.workspaceId || videoCopy.original} · {order.taskId}
            </div>
            <div className="otv-muted otv-tq-row-sub">
              {order.status === 'failed' ? t.videoRecovery.check(order.taskId)
                : isSettledTransfer ? videoCopy.settledTransferNotice
                : order.status === 'pending'
                  ? pendingOrderNotice(videoCopy, order.waitTimedOut)
                  : videoCopy.ready}
              {order.actualCostUsd !== undefined && ` · $${order.actualCostUsd}`}
              {order.supersededBy && ` · ${videoCopy.superseded}`}
            </div>
            <Button
              type="button"
              size="xs"
              variant="plain"
              className="otv-tq-tonal-btn"
              data-testid="recover-video-order"
              disabled={!!recovering}
              onClick={async () => {
                setRecovering(order.id);
                try {
                  if (order.status === 'failed') await recoverVideoOrder(order.id);
                  else await recoverVideoOrder(order.id, order.canvasId);
                } finally {
                  setRecovering(undefined);
                }
              }}
            >
              {order.status === 'failed' ? videoCopy.checkOriginal : isSettledTransfer || order.status !== 'pending' ? videoCopy.recover : videoCopy.query}
            </Button>
          </div>
          );
        })}

        {effectiveModel.pinnedFailures.length > 0 && (
          <div className="otv-tq-failed-banner" data-testid="queue-pinned-failures">
            <div className="otv-tq-failed-head">
              <span className="otv-tq-failed-label">
                <RiErrorWarningLine size={13} aria-hidden="true" />
                <span>{tqCopy.failedSectionTitle(effectiveModel.pinnedFailures.length)}</span>
              </span>
              {!workspaceReadOnly && retryableBatch.allIds.length >= 2 && (
                <Button
                  type="button"
                  variant="plain"
                  className="otv-tq-retry-all-btn"
                  data-testid="queue-retry-all-failed"
                  disabled={retryingAll}
                  onClick={() => void handleRetryAllFailed()}
                >
                  <RiRefreshLine size={12} className={retryingAll ? 'otv-spin' : undefined} aria-hidden="true" />
                  <span>{retryingAll ? tqCopy.retrying : tqCopy.retryAll(retryableBatch.allIds.length)}</span>
                </Button>
              )}
            </div>

            <div className="otv-tq-failed-list">
              {effectiveModel.pinnedFailures.map((item) => {
                const isItemRetrying = retryingNodeId === item.nodeId || retryingAll;
                return (
                  <div
                    key={item.key}
                    className="otv-tq-failed-item"
                    data-testid={`queue-failed-row-${item.nodeId}`}
                  >
                    <div className="otv-tq-row-head">
                      <Button
                        type="button"
                        variant="plain"
                        className="otv-tq-focus-btn"
                        title={`${item.title} — ${tqCopy.locateNode}`}
                        onClick={() => handleFocusNode(item.nodeId)}
                      >
                        <span className={cn('otv-tq-media-icon', `is-${item.mediaType}`)}>
                          <MediaTypeIcon type={item.mediaType} size={12} />
                        </span>
                        <span className="otv-tq-row-title">{item.title}</span>
                      </Button>
                      <span className={cn('otv-tq-media-tag', `is-${item.mediaType}`)}>
                        {tqCopy.mediaTypes[item.mediaType]}
                      </span>
                      {item.canRetry && !workspaceReadOnly && (
                        <Button
                          type="button"
                          variant="plain"
                          className="otv-tq-retry-btn"
                          data-testid={`queue-retry-node-${item.nodeId}`}
                          disabled={isItemRetrying}
                          onClick={() => void handleRetrySingle(item.nodeId)}
                        >
                          <RiRefreshLine
                            size={11}
                            className={isItemRetrying ? 'otv-spin' : undefined}
                            aria-hidden="true"
                          />
                          <span>{isItemRetrying ? tqCopy.retrying : tqCopy.retry}</span>
                        </Button>
                      )}
                    </div>
                    <span className="otv-tq-failed-reason" title={item.errorMessage}>
                      {item.errorMessage}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {activeWorkflowJobs.map((wf) => {
          const wfChildren = activeJobs.filter((j) => j.workflowJobId === wf.id);
          const wfRunning = wfChildren.filter((j) => j.status === 'running').length;
          const wfQueued = wfChildren.filter((j) => j.status === 'queued').length;
          const summaryParts: string[] = [];
          if (wfRunning > 0) summaryParts.push(qCopy.runningCount(wfRunning));
          if (wfQueued > 0) summaryParts.push(qCopy.queuedCount(wfQueued));
          const summaryText =
            summaryParts.length > 0
              ? summaryParts.join(' · ')
              : wf.status === 'queued'
                ? qCopy.queued
                : qCopy.workflowRunning;
          return (
            <div key={wf.id} className="otv-queue-row otv-tq-workflow-row">
              <div className="otv-tq-workflow-meta">
                <span className="otv-tq-row-title">{localizeJobKind('workflow')}</span>
                <span className="otv-muted otv-tq-row-sub">{summaryText}</span>
              </div>
              {wf.cancellable !== false && (
                <Button
                  type="button"
                  variant="plain"
                  className="otv-tq-tonal-btn"
                  data-testid={`cancel-job-${wf.id}`}
                  onClick={() => {
                    trackUiClick('canvas_run', 'cancel_job', {
                      option_value: wf.kind,
                      ...(project.id ? { work_id: project.id } : {}),
                    });
                    void cancelJob(wf.id);
                  }}
                >
                  {qCopy.stopAll}
                </Button>
              )}
            </div>
          );
        })}

        {!hasAnyContent ? (
          <div className="otv-tq-empty" data-testid="task-queue-empty">
            <span className="otv-subtle">{isFiltered ? tqCopy.emptyFiltered : tqCopy.empty}</span>
            {isFiltered && (
              <Button
                type="button"
                variant="plain"
                className="otv-tq-tonal-btn"
                data-testid="queue-reset-filters"
                onClick={() => {
                  setStatusFilter('all');
                  setMediaFilter('all');
                  setVisibleLimit(INITIAL_VISIBLE_LIMIT);
                }}
              >
                {tqCopy.resetFilters}
              </Button>
            )}
          </div>
        ) : (
          <div className="otv-tq-stack" data-testid="task-queue-list">
            {visibleRows.map((entry) => {
              const { job, mediaType, title, canRetry, canFocusNode } = entry;
              const isQueuedRow = job.status === 'queued';
              const isRunningRow = !job.finishedAt && job.status === 'running';
              const isSettledTransferRow = isRunningRow && isSettledTransferPendingJob(job);
              const isCompletedRow = job.status === 'completed';
              const { label: statusLabel, smoothPct } = formatJobStatus(job, mediaType);
              const jobMessage = formatRowMessage(job);
              const relativeTime = formatRelativeJobTime(job.finishedAt ?? job.startedAt, nowMs, locale);
              const isItemRetrying = Boolean(job.nodeId && (retryingNodeId === job.nodeId || retryingAll));
              const matchedRecoverableOrder = isSettledTransferRow
                ? project.videoOrders?.find((o) => (o.jobId ?? o.id) === job.id)
                : undefined;

              return (
                <div
                  key={entry.key}
                  className={cn(
                    'otv-queue-row otv-tq-row',
                    isRunningRow && 'is-running',
                    job.status === 'error' && 'is-error',
                  )}
                  data-testid={`queue-job-row-${job.id}`}
                  data-media-type={mediaType}
                  data-job-status={job.status}
                >
                  <div className="otv-tq-row-head">
                    {canFocusNode && job.nodeId ? (
                      <Button
                        type="button"
                        variant="plain"
                        className="otv-tq-focus-btn"
                        title={`${title} — ${tqCopy.locateNode}`}
                        onClick={() => handleFocusNode(job.nodeId!)}
                      >
                        <span className={cn('otv-tq-media-icon', `is-${mediaType}`)}>
                          <MediaTypeIcon type={mediaType} size={12} />
                        </span>
                        <span className="otv-tq-row-title">{title}</span>
                      </Button>
                    ) : (
                      <span className="otv-tq-static-identity" title={title}>
                        <span className={cn('otv-tq-media-icon', `is-${mediaType}`)}>
                          <MediaTypeIcon type={mediaType} size={12} />
                        </span>
                        <span className="otv-tq-row-title">{title}</span>
                      </span>
                    )}

                    <div className="otv-tq-row-right">
                      <span className={cn('otv-tq-media-tag', `is-${mediaType}`)}>
                        {tqCopy.mediaTypes[mediaType]}
                      </span>
                      <span
                        className={cn(
                          'otv-badge otv-tq-status-pill',
                          isSettledTransferRow ? 'otv-badge-warning' : jobBadgeClass[job.status],
                        )}
                        data-testid={`queue-job-status-${job.id}`}
                      >
                        {isSettledTransferRow ? (
                          <RiErrorWarningLine size={10} aria-hidden="true" />
                        ) : (
                          isRunningRow && <RiLoader4Line size={10} className="otv-spin" aria-hidden="true" />
                        )}
                        {isQueuedRow && <RiTimeLine size={10} aria-hidden="true" />}
                        {isCompletedRow && <RiCheckLine size={10} aria-hidden="true" />}
                        <span>{statusLabel}</span>
                      </span>
                      {isSettledTransferRow && !workspaceReadOnly && !recoverableJobIds.has(job.id) && (
                        <Button
                          type="button"
                          size="xs"
                          variant="plain"
                          className="otv-tq-tonal-btn"
                          data-testid="recover-video-order"
                          disabled={!!recovering}
                          onClick={async () => {
                            const targetOrderId = matchedRecoverableOrder?.id ?? job.id;
                            setRecovering(targetOrderId);
                            try {
                              await recoverVideoOrder(targetOrderId, job.canvasId);
                            } finally {
                              setRecovering(undefined);
                            }
                          }}
                        >
                          {videoCopy.recover}
                        </Button>
                      )}
                      {job.cancellable !== false && !isSettledTransferRow && (isRunningRow || isQueuedRow) && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => {
                            trackUiClick('canvas_run', 'cancel_job', {
                              option_value: job.kind,
                              ...(project.id ? { work_id: project.id } : {}),
                            });
                            void cancelJob(job.id);
                          }}
                          title={isQueuedRow ? qCopy.cancelQueue : t.workspace.cancelJob}
                          aria-label={isQueuedRow ? qCopy.cancelQueue : t.workspace.cancelJob}
                          icon={<RiStopFill size={13} aria-hidden="true" />}
                          data-testid={`cancel-job-${job.id}`}
                        />
                      )}
                      {canRetry && job.nodeId && !workspaceReadOnly && (
                        <Button
                          type="button"
                          variant="plain"
                          className="otv-tq-retry-btn"
                          data-testid={`queue-retry-job-${job.id}`}
                          disabled={isItemRetrying}
                          onClick={() => void handleRetrySingle(job.nodeId!)}
                        >
                          <RiRefreshLine
                            size={11}
                            className={isItemRetrying ? 'otv-spin' : undefined}
                            aria-hidden="true"
                          />
                          <span>{isItemRetrying ? tqCopy.retrying : tqCopy.retry}</span>
                        </Button>
                      )}
                      {(job.kind === 'stitch' || job.kind === 'export') && <ExportJobActions job={job} />}
                    </div>
                  </div>

                  {isRunningRow && (
                    <div className="otv-tq-progress-track" aria-hidden="true">
                      <div
                        className="otv-tq-progress-fill"
                        style={{ width: `${smoothPct}%` }}
                        data-testid={`queue-job-progress-${job.id}`}
                      />
                    </div>
                  )}

                  {!isQueuedRow && job.videoDispatch?.status === 'submitting' && (
                    <span className="otv-muted otv-tq-row-sub">
                      {job.videoDispatch.workspaceId || videoCopy.original} · {videoCopy.cancelRisk}
                    </span>
                  )}
                  {job.videoTask && (
                    <span className="otv-tq-row-sub">
                      {job.videoTask.workspaceId || videoCopy.original} · {job.videoTask.taskId}
                      {job.videoTask.actualCostUsd !== undefined && ` · $${job.videoTask.actualCostUsd}`}
                      {!isQueuedRow && job.videoTask.status === 'pending' && !job.finishedAt && ` · ${videoCopy.cancelRisk}`}
                    </span>
                  )}

                  {(jobMessage || relativeTime) && (
                    <div className="otv-tq-row-meta">
                      {jobMessage && (
                        <span
                          className={cn(
                            'otv-tq-row-msg',
                            job.status === 'error' ? 'is-error' : 'otv-muted',
                          )}
                          title={jobMessage}
                        >
                          {jobMessage}
                        </span>
                      )}
                      {relativeTime && (
                        <span className="otv-subtle otv-tq-row-time">{relativeTime}</span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {hiddenRowCount > 0 && (
              <Button
                type="button"
                variant="plain"
                className="otv-tq-show-more"
                data-testid="queue-show-more"
                onClick={() => setVisibleLimit((prev) => prev + PAGE_STEP)}
              >
                {tqCopy.showMore(hiddenRowCount)}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
