import { cloudErrorCode, failureMessage, nodeActionCode, nodeKey } from '@/store/cloudFailures';
import { quoteSpecCode } from '@shared/quote-spec';
import { failureGuide, localizeWorkflowSummary, warningCount } from '@/i18n/workflow-failure';
import { cloudEnabled, cloudNodeBusy, isCloud } from '@/api/cloud';
import { isSettledTransferPendingJob } from '@/api/cloudJobs';
import { mediaLimitMessage, sanitizeUserErrorMessage } from '@shared/media-limit';
import { displayNodeLabel } from '@/utils/nodeVisuals';
import { animateSpinner } from '@/utils/animateSpinner';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Handle, Position, useStore, useUpdateNodeInternals } from '@xyflow/react';
import RiAlertLine from 'open-design-ui/icons/alert-line';
import RiArrowRightUpLine from 'open-design-ui/icons/arrow-right-up-line';
import RiErrorWarningLine from 'open-design-ui/icons/error-warning-line';
import RiKey2Line from 'open-design-ui/icons/key-2-line';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiLoginBoxLine from 'open-design-ui/icons/login-box-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import RiStackLine from 'open-design-ui/icons/stack-line';
import RiTimeLine from 'open-design-ui/icons/time-line';
import { Button } from 'open-design-ui/button';
import { cn } from 'open-design-ui/cn';
import {
  canNodesConnect,
  canvasPortMode,
  getNodeInputPorts,
  getNodeOutputPorts,
} from '@shared/canvas-ports';
import { validateCanvasNodeMediaHealth } from '@shared/node-validation';
import type { CanvasNodeData, NodeType } from '@shared/types';
import { membership } from '@/i18n/membership';
import { getTaskQueueCopy } from '@/i18n/task-queue';
import { isPaidMultimodalPlan } from '@/utils/monetization';
import { classifyJobMediaType, projectNodeTaskState } from '@/store/taskQueueEngine';
import { isCloudWorkspaceReadOnly, planLabel, useAppStore } from '@/store/useAppStore';
import { useI18n } from '@/store/useI18n';
import { formatUserError, isContentSafetyError } from '@/utils/errorDisplay';
import { AttributedOutboundLink } from '../../common/AttributedOutboundLink';
import { createTrackingEntryId, trackUiClick } from '@/tracking/tracert';
import { useElementViewed } from '@/tracking/useElementViewed';
import { NodeGenerationOverlay } from '../../common/LoadingStates';
import { resolveTrackedSmoothProgress, useSmoothProgressClock } from '../../common/useSmoothProgress';
import { focusCanvasNode, getNodeTypeIcon } from '../../drawers/NodeListDrawer';
import { useCanvasInteraction } from '../CanvasInteractionContext';
import { getScriptToAnchorViolation } from '../canvasGuardrails';
import { useNodeRunAvailability } from '../useMissingAccountModel';
import { NodeActions } from './NodeActions';
import { RecoverableMedia } from './RecoverableMedia';

interface NodeFrameProps {
  id: string;
  nodeType: NodeType;
  data: CanvasNodeData;
  selected?: boolean;
  wide?: boolean;
  mediaFrameless?: boolean;
  widthOverride?: number;
  layoutSignature?: string;
  eyebrowRight?: string;
  eyebrowAlert?: {
    label: string;
    title: string;
    testId?: string;
  };
  onPreview?: () => void;
  retryPreview?: () => void;
  children: React.ReactNode;
}

export const NodeFrame: React.FC<NodeFrameProps> = ({
  id,
  nodeType,
  data,
  selected,
  wide,
  mediaFrameless = false,
  widthOverride,
  layoutSignature,
  eyebrowRight,
  eyebrowAlert,
  onPreview,
  retryPreview,
  children,
}) => {
  const safeData = (data && typeof data === 'object' ? data : {}) as CanvasNodeData;
  const outcome = useAppStore(s => s.cloudOutcomes.get(nodeKey(s.activeProjectId, s.activeCanvasId, id)));
  const locale = useAppStore((s) => s.locale);
  // The graph can lag a retry or arrive before the first job snapshot.
  const cloud = isCloud();
  const latest = outcome ?? safeData;
  const failure = cloud && latest.status === 'error' ? latest : undefined;
  const cloudError = failure && failureMessage(failure, locale);
  const unconfirmed = failure && cloudErrorCode(failure) === 'generation_result_unconfirmed';
  data = safeData;
  if (failure) {
    data = { ...safeData, status: 'error', errorCode: nodeActionCode(failure), errorMessage: cloudError };
  } else if (cloud && (safeData.status === 'error' || safeData.errorCode || safeData.errorMessage)) {
    const status = outcome?.status;
    data = { ...safeData, errorCode: undefined, errorMessage: undefined,
      status: safeData.status !== 'error' ? safeData.status
        : status === 'running' || status === 'queued' || status === 'completed' ? status : 'idle' };
  }
  const displayLabel = displayNodeLabel(data);
  const errorNumber = useAppStore(s => s.workflowErrors?.numbers.get(id));
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const activeCanvas = useAppStore((s) =>
    s.activeProjectId && s.activeCanvasId
      ? s.canvases[`${s.activeProjectId}:${s.activeCanvasId}`]
      : undefined,
  );
  const activeEntities = useAppStore((s) =>
    s.activeProjectId
      ? s.projects.find((p) => p.id === s.activeProjectId)?.entities
      : undefined,
  );
  const canvasMediaHealth = useAppStore((s) =>
    s.activeProjectId && s.activeCanvasId
      ? s.canvasMediaHealth[`${s.activeProjectId}:${s.activeCanvasId}`]
      : undefined,
  );
  const openSettings = useAppStore((s) => s.openSettings);
  const canLogin = useAppStore(s => s.canLogin);
  const t = useI18n();
  const tqCopy = getTaskQueueCopy(locale);
  const jobs = useAppStore((s) => s.jobs);
  const workspaceReadOnly = useAppStore((s) => isCloudWorkspaceReadOnly(s.accountStatus));
  const loginOpenDesign = useAppStore((s) => s.loginOpenDesign);
  const [hovered, setHovered] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [readyPreview, setReadyPreview] = useState('');
  const asset = retryPreview ? data.outputAssets?.[0] : undefined;
  const previewKey = asset && activeCanvas ? JSON.stringify([
    activeCanvas.projectId, activeCanvas.id, asset.id, asset.relativePath, asset.sourceProjectId, asset.url,
    data.takeHistory?.at(data.activeTakeIndex ?? -1)?.id,
  ]) : '';
  const isMultiSelect = useAppStore((s) => s.selectedNodeIds.length > 1);
  const active = useAppStore((s) => s.selectedNodeIds.length === 1 && s.selectedNodeId === id);
  const runNode = useAppStore((s) => s.runNode);
  const selectNodeTake = useAppStore((s) => s.selectNodeTake);
  const takes = data.takeHistory ?? [];
  const takeCount = takes.length;
  const activeTakeIdx =
    takeCount > 0
      ? Math.max(0, Math.min(data.activeTakeIndex ?? takeCount - 1, takeCount - 1))
      : 0;
  const { activeConnect, pendingConnect, directorBranches, onPortQuickAdd } = useCanvasInteraction();
  const updateNodeInternals = useUpdateNodeInternals();
  const nodeRootRef = useRef<HTMLDivElement | null>(null);
  const leftHandleRef = useRef<HTMLDivElement | null>(null);
  const rightHandleRef = useRef<HTMLDivElement | null>(null);
  const leftZoneRef = useRef<HTMLDivElement | null>(null);
  const rightZoneRef = useRef<HTMLDivElement | null>(null);
  const handleDownRef = useRef<{ x: number; y: number; dragged: boolean; side: 'left' | 'right' } | null>(null);
  const cleanupDragListenersRef = useRef<(() => void) | null>(null);
  const isZh = locale === 'zh-CN';
  const branchLabel = directorBranches?.other.size && directorBranches.current.has(id)
    ? (isZh ? '当前' : 'Current')
    : directorBranches?.other.has(id) ? (isZh ? '其他分支' : 'Other branch') : undefined;
  const title = branchLabel ? `${branchLabel} · ${displayLabel}` : displayLabel;

  useEffect(() => {
    return () => {
      cleanupDragListenersRef.current?.();
    };
  }, []);

  const nodeSnapshot = useMemo(
    () => ({ id, type: nodeType, position: { x: 0, y: 0 }, data }),
    [id, nodeType, data],
  );
  const nodeTaskState = useMemo(
    () =>
      projectNodeTaskState({
        node: nodeSnapshot,
        projectId: activeProjectId,
        canvasId: activeCanvas?.id,
        jobs,
        locale,
        workspaceReadOnly,
        isCloudMode: isCloud(),
        canRunDirector: cloudEnabled('CanvasDirector'),
      }),
    [nodeSnapshot, activeProjectId, activeCanvas?.id, jobs, locale, workspaceReadOnly],
  );

  const isSettledTransferPending = isSettledTransferPendingJob(nodeTaskState.activeJob);
  const isActive = nodeTaskState.effectiveStatus === 'running' && !isSettledTransferPending;
  const isQueued = nodeTaskState.effectiveStatus === 'queued';
  const isBusy = isActive || isQueued;
  const isUploading = data.uploadState === 'uploading';
  const isError = nodeTaskState.effectiveStatus === 'error';
  const effectiveErrorCode = nodeTaskState.errorCode ?? data.errorCode;
  const smoothClockNow = useSmoothProgressClock(isActive);
  const eyebrowProgressPct = useMemo(() => {
    if (!isActive) return 0;
    const targetJob = nodeTaskState.activeJob ?? {
      id: `node:${id}`,
      status: 'running' as const,
      progress: 1,
      startedAt: new Date(smoothClockNow).toISOString(),
      runningStartedAt: new Date(smoothClockNow).toISOString(),
    };
    const mediaType = classifyJobMediaType(
      nodeTaskState.activeJob ?? {
        id: `node:${id}`,
        projectId: activeProjectId ?? '',
        canvasId: activeCanvas?.id ?? '',
        nodeId: id,
        kind: nodeType === 'editor' ? 'stitch' : 'node',
        status: 'running',
        progress: 1,
        startedAt: targetJob.startedAt,
      },
      { type: nodeType },
    );
    return resolveTrackedSmoothProgress(targetJob, mediaType, smoothClockNow).percent;
  }, [isActive, nodeTaskState.activeJob, id, activeProjectId, activeCanvas?.id, nodeType, smoothClockNow]);

  const batchWarning = isError && data.batchWarning && warningCount(data.batchCount);
  const pricingEnabled = useAppStore(s => s.runtimeConfig.featureFlags.pricingPageEnabled);
  const errorHookId =
    effectiveErrorCode === 'insufficient_balance'
      ? 'node_402_topup'
      : effectiveErrorCode === 'tier_limit_exceeded'
        ? 'node_403_upgrade'
        : effectiveErrorCode === 'auth_expired'
          ? 'session_expired_401'
          : null;
  const [errorEntryId, setErrorEntryId] = useState<string>(() => createTrackingEntryId());
  useElementViewed(
    Boolean(isError && errorHookId) && (pricingEnabled || effectiveErrorCode === 'auth_expired'),
    isError && errorHookId ? `node_err:${id}:${errorHookId}` : null,
    'canvas_node_error',
    effectiveErrorCode === 'auth_expired' ? 'signin_cta' : 'paywall_cta',
    errorHookId
      ? {
          hook_id: errorHookId,
          entry_id: errorEntryId,
          node_type: nodeType,
          ...(activeProjectId ? { work_id: activeProjectId } : {}),
        }
      : undefined,
  );
  const tierFailure = effectiveErrorCode === 'tier_limit_exceeded';
  const currentPlan = useAppStore(s => tierFailure && s.accountStatus?.signedIn ? planLabel(s) : undefined);
  const showTierUpgrade = currentPlan && !isPaidMultimodalPlan(currentPlan);
  const errorMessage = cloudError ?? (tierFailure
    ? membership[locale].tierFailure
    : nodeTaskState.failedJob
      ? nodeTaskState.errorMessage
      : mediaLimitMessage(effectiveErrorCode, isZh) ?? sanitizeUserErrorMessage(data.errorMessage, isZh));
  const failedJob = nodeTaskState.failedJob;
  const failureCode = failure?.errorCode ?? failedJob?.errorCode ?? effectiveErrorCode;
  // Public job snapshots omit diagnostics. Only reuse details from the same canvas attempt.
  const job = outcome ?? failedJob;
  const savedDetail = !job || job.id === safeData.lastJobId ? safeData.errorMessage : undefined;
  const failureDetail = job?.errorMessage || savedDetail || failedJob?.error || failedJob?.message || '';
  const policyStage = failureCode?.toUpperCase() === 'CONTENT_POLICY_VIOLATION' &&
    (failureDetail === 'output_policy_rejected' || failureDetail === 'input_policy_rejected')
    ? failureDetail : undefined;
  const policyError = policyStage && failureMessage({ errorCode: policyStage }, locale);
  const rejectedInput = isError && (nodeType === 'video' || nodeType === 'image') &&
    (policyStage ? policyStage === 'input_policy_rejected' : failure ? cloudErrorCode(failure) === 'input_policy_rejected'
      : isContentSafetyError(failureDetail, failureCode));
  const hasOpenOrder = useAppStore(s => rejectedInput && nodeType === 'video' &&
    s.getActiveProject()?.videoOrders?.some(order => order.canvasId === s.activeCanvasId &&
      order.nodeId === id && (order.status === 'pending' || order.status === 'succeeded')));
  const errorSummary = effectiveErrorCode === 'auth_expired'
    ? tqCopy.errors.sessionExpired
    : errorMessage || tqCopy.errors.generationFailed;
  const isStale = data.status === 'completed' && data.stale === true && !isError && !isBusy;
  const modelAvailability = useNodeRunAvailability(nodeSnapshot);
  const mediaIssue = useMemo(
    () =>
      validateCanvasNodeMediaHealth(activeCanvas, nodeSnapshot, {
        locale,
        entities: activeEntities,
        mediaHealth: canvasMediaHealth,
      }),
    [activeCanvas, nodeSnapshot, locale, activeEntities, canvasMediaHealth],
  );
  const busy = isBusy || cloudNodeBusy(jobs, activeProjectId, activeCanvas?.id ?? null, id);
  const directorCloudRedirect =
    nodeType === 'director' && !cloudEnabled('CanvasDirector')
      ? (isZh ? '云端分镜拆解已统一由左侧 SuperAgent 执行' : 'Storyboard breakdown runs via Super Agent on the left in cloud mode')
      : undefined;
  const runDisabledReason = busy
    ? t.cloud.running
    : directorCloudRedirect
      ? directorCloudRedirect
      : !modelAvailability.ready
        ? modelAvailability.reason
        : mediaIssue?.message;
  const canShowQuickRetry =
    isError &&
    nodeTaskState.canRetry &&
    !runDisabledReason &&
    effectiveErrorCode !== 'auth_expired';

  const portMode = canvasPortMode(nodeSnapshot);
  const inputPorts = useMemo(
    () => getNodeInputPorts(nodeType, portMode),
    [nodeType, portMode],
  );
  const outputPorts = useMemo(() => getNodeOutputPorts(nodeType), [nodeType]);

  const hasInput = inputPorts.length > 0;
  const hasOutput = outputPorts.length > 0;
  const primaryOutput = outputPorts[0];

  useLayoutEffect(() => {
    updateNodeInternals(id);
  }, [id, hasInput, hasOutput, widthOverride, layoutSignature, updateNodeInternals]);

  const activeConnectNode = useMemo(
    () =>
      activeConnect
        ? activeCanvas?.nodes.find((n) => n.id === activeConnect.nodeId)
        : undefined,
    [activeCanvas?.nodes, activeConnect],
  );

  const isPairAllowed = (direction: 'target' | 'source'): boolean => {
    if (!activeConnect) return false;
    if (direction === 'target' && activeConnect.handleType === 'source') {
      if (!canNodesConnect(activeConnect.nodeType, nodeType, portMode)) return false;
      return !getScriptToAnchorViolation(activeConnectNode, nodeSnapshot, activeCanvas, activeEntities);
    }
    if (direction === 'source' && activeConnect.handleType === 'target') {
      if (!canNodesConnect(nodeType, activeConnect.nodeType, activeConnect.nodeMode)) return false;
      return !getScriptToAnchorViolation(nodeSnapshot, activeConnectNode, activeCanvas, activeEntities);
    }
    return false;
  };

  const getPortCompatClass = (
    direction: 'target' | 'source',
  ): 'compatible' | 'incompatible' | '' => {
    if (!activeConnect) return '';
    if (activeConnect.nodeId === id) return '';
    if (activeConnect.handleType === direction) return 'incompatible';
    return isPairAllowed(direction) ? 'compatible' : 'incompatible';
  };

  const isPortPending = (direction: 'downstream' | 'upstream'): boolean =>
    Boolean(
      pendingConnect &&
        pendingConnect.nodeId === id &&
        pendingConnect.direction === direction,
    );

  const isConnectDropTarget = Boolean(
    activeConnect &&
      activeConnect.nodeId !== id &&
      (activeConnect.handleType === 'source'
        ? isPairAllowed('target')
        : isPairAllowed('source')),
  );
  const isConnectTargetHovered = isConnectDropTarget && hovered;
  const connectTargetSide = isConnectTargetHovered
    ? activeConnect?.handleType === 'source'
      ? 'left'
      : 'right'
    : undefined;

  const updateMagneticHandle = (side: 'left' | 'right', clientX: number, clientY: number) => {
    if (handleDownRef.current || activeConnect) return;
    const nodeEl = nodeRootRef.current;
    const handleEl = side === 'left' ? leftHandleRef.current : rightHandleRef.current;
    if (!nodeEl || !handleEl) return;

    const rect = nodeEl.getBoundingClientRect();
    const nodeW = nodeEl.offsetWidth;
    const nodeH = nodeEl.offsetHeight;
    if (!nodeW || !nodeH || !rect.width || !rect.height) return;

    const zoom = rect.height / nodeH;
    const localX = (clientX - rect.left) / zoom;
    const localY = (clientY - rect.top) / zoom;

    const restX = side === 'left' ? -13 : nodeW + 13;
    const targetX =
      side === 'left'
        ? Math.min(-10, Math.max(-52, localX))
        : Math.max(nodeW + 10, Math.min(nodeW + 52, localX));
    const minY = Math.min(16, nodeH / 2);
    const maxY = Math.max(minY, nodeH - 16);
    const targetY = Math.min(maxY, Math.max(minY, localY));

    const dx = targetX - restX;
    const dy = targetY - nodeH / 2;
    handleEl.style.setProperty('--otv-mag-x', `${dx.toFixed(1)}px`);
    handleEl.style.setProperty('--otv-mag-y', `${dy.toFixed(1)}px`);
    handleEl.dataset.magnetic = 'true';
  };

  const resetMagneticHandle = (side: 'left' | 'right') => {
    const handleEl = side === 'left' ? leftHandleRef.current : rightHandleRef.current;
    if (!handleEl) return;
    delete handleEl.dataset.magnetic;
    handleEl.style.setProperty('--otv-mag-x', '0px');
    handleEl.style.setProperty('--otv-mag-y', '0px');
  };

  const handleMagneticLeave = (side: 'left' | 'right', relatedTarget: EventTarget | null) => {
    if (handleDownRef.current?.side === side) return;
    const zoneEl = side === 'left' ? leftZoneRef.current : rightZoneRef.current;
    const handleEl = side === 'left' ? leftHandleRef.current : rightHandleRef.current;
    const related = relatedTarget as Node | null;
    if (related && (zoneEl?.contains(related) || handleEl?.contains(related))) {
      return;
    }
    resetMagneticHandle(side);
  };

  const nodesConnectable = useStore((s) => s.nodesConnectable);

  const handlePortMouseDown = (e: React.MouseEvent, side: 'left' | 'right') => {
    if (!nodesConnectable || e.button !== 0) return;
    cleanupDragListenersRef.current?.();
    const startX = e.clientX;
    const startY = e.clientY;
    handleDownRef.current = { x: startX, y: startY, dragged: false, side };
    const onMove = (ev: MouseEvent) => {
      if (handleDownRef.current && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 5) {
        handleDownRef.current.dragged = true;
      }
    };
    const cleanup = () => {
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('mouseup', cleanup, true);
      window.removeEventListener('blur', cleanup);
      if (cleanupDragListenersRef.current === cleanup) {
        cleanupDragListenersRef.current = null;
      }
      resetMagneticHandle(side);
    };
    cleanupDragListenersRef.current = cleanup;
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mouseup', cleanup, true);
    window.addEventListener('blur', cleanup);
  };

  const handlePortClick = (
    e: React.MouseEvent,
    direction: 'downstream' | 'upstream',
    handleId: string,
  ) => {
    if (!nodesConnectable) return;
    e.stopPropagation();
    const down = handleDownRef.current;
    handleDownRef.current = null;
    if (down && (down.dragged || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5)) {
      return;
    }
    onPortQuickAdd({
      nodeId: id,
      nodeType,
      nodeLabel: displayLabel,
      nodeMode: portMode,
      direction,
      handleId,
      clientX: e.clientX,
      clientY: e.clientY,
    });
  };

  return (
    <div
      ref={nodeRootRef}
      className={cn(
        'otv-node',
        mediaFrameless && 'otv-node-frameless',
        wide && 'wide',
        selected && 'selected',
        isActive && 'running',
        isQueued && 'queued',
        isError && 'error',
        isStale && 'stale',
        takeCount > 1 && 'otv-node-has-takes',
        errorNumber && 'preflight-error',
      )}
      data-unconfirmed={unconfirmed || undefined}
      data-connect-target={isConnectTargetHovered ? 'true' : undefined}
      data-connect-side={connectTargetSide}
      data-node-status={nodeTaskState.effectiveStatus}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={widthOverride ? { width: widthOverride } : undefined}
    >
      {/* LibTV-style Floating Eyebrow Header outside the card */}
      <div className="otv-node-eyebrow">
        <div className="otv-node-eyebrow-left">
          <span className="otv-node-eyebrow-icon">
            {isActive || isUploading ? (
              <RiLoader4Line ref={animateSpinner} size={12} className="otv-spin" />
            ) : isQueued ? (
              <RiTimeLine size={12} aria-hidden="true" />
            ) : (
              getNodeTypeIcon(nodeType)
            )}
          </span>
          <span className="otv-node-eyebrow-title" title={title}>
            {errorNumber && `#${errorNumber} `}{title}
          </span>
        </div>

        <div className="otv-node-eyebrow-right">
          {isActive && (
            <span
              className="otv-badge otv-badge-cyan otv-node-status-pill"
              data-testid={`node-status-pill-${id}`}
            >
              {eyebrowProgressPct}%
            </span>
          )}
          {isQueued && (
            <span
              className="otv-badge otv-node-status-pill"
              data-testid={`node-status-pill-${id}`}
            >
              {tqCopy.eyebrowQueued}
            </span>
          )}
          {isError && (
            <span
              className="otv-badge otv-badge-danger otv-node-status-pill"
              data-testid={`node-status-pill-${id}`}
            >
              {tqCopy.eyebrowFailed}
            </span>
          )}
          {takeCount > 1 && (
            <Button
              type="button"
              variant="plain"
              className="otv-badge otv-node-take-pill nodrag"
              data-testid="node-take-stack-btn"
              disabled={isBusy}
              title={
                isZh
                  ? `切换生成版本（第 ${activeTakeIdx + 1} / ${takeCount} 版）`
                  : `Cycle version (${activeTakeIdx + 1} of ${takeCount})`
              }
              aria-label={
                isZh
                  ? `切换生成版本，当前第 ${activeTakeIdx + 1} 共 ${takeCount} 版`
                  : `Cycle generated version, currently ${activeTakeIdx + 1} of ${takeCount}`
              }
              onClick={(e) => {
                e.stopPropagation();
                if (isBusy) return;
                const nextIdx = (activeTakeIdx + 1) % takeCount;
                void selectNodeTake(id, nextIdx);
              }}
            >
              <RiStackLine size={11} aria-hidden="true" />
              <span>{activeTakeIdx + 1}/{takeCount}</span>
            </Button>
          )}
          {isStale && (
            <Button
              type="button"
              variant="plain"
              className="otv-badge otv-badge-stale otv-node-stale-pill nodrag"
              disabled={Boolean(runDisabledReason)}
              title={runDisabledReason ?? t.workspace.regenerateNodeHint(data.staleReason)}
              onClick={(e) => {
                e.stopPropagation();
                if (runDisabledReason) return;
                trackUiClick('canvas_run', 'run_stale', {
                  ...(activeProjectId ? { work_id: activeProjectId } : {}),
                });
                void runNode(id);
              }}
            >
              <span>{t.workspace.regenerate}</span>
            </Button>
          )}
          {eyebrowAlert && (
            <span
              className="otv-node-eyebrow-alert"
              title={eyebrowAlert.title}
              data-testid={eyebrowAlert.testId}
            >
              <RiAlertLine size={11} aria-hidden="true" />
              <span>{eyebrowAlert.label}</span>
            </span>
          )}
          {eyebrowRight && <span className="otv-node-eyebrow-meta">{eyebrowRight}</span>}
        </div>
      </div>

      {!activeConnect && !isMultiSelect && (hovered || active) && (
        <NodeActions
          id={id}
          hovered={hovered}
          busy={isBusy || isUploading}
          queued={isQueued}
          runDisabledReason={runDisabledReason}
          onPreview={previewKey && readyPreview !== previewKey ? undefined : onPreview}
        />
      )}

      {hasInput && (
        <>
          <div
            ref={leftZoneRef}
            className="otv-handle-zone otv-handle-zone-left nodrag"
            aria-hidden="true"
            onMouseMove={(e) => updateMagneticHandle('left', e.clientX, e.clientY)}
            onMouseDown={(e) => updateMagneticHandle('left', e.clientX, e.clientY)}
            onMouseLeave={(e) => handleMagneticLeave('left', e.relatedTarget)}
          />
          <Handle
            ref={leftHandleRef}
            type="target"
            position={Position.Left}
            id="in"
            isConnectable={nodesConnectable}
            isConnectableStart={nodesConnectable}
            isConnectableEnd={nodesConnectable}
            style={{ top: '50%' }}
            className={cn(
              'otv-handle otv-handle-left otv-handle-port',
              getPortCompatClass('target'),
              isPortPending('upstream') && 'otv-handle-pending',
            )}
            title={
              isZh
                ? '连接上游参考（点击添加上游节点，或拖线连接）'
                : 'Connect upstream reference (Click to add upstream or drag to connect)'
            }
            onMouseMove={(e) => updateMagneticHandle('left', e.clientX, e.clientY)}
            onMouseLeave={(e) => handleMagneticLeave('left', e.relatedTarget)}
            onMouseDown={(e) => handlePortMouseDown(e, 'left')}
            onClick={(e) => handlePortClick(e, 'upstream', 'in')}
          >
            +
            <span className="otv-handle-tooltip">{isZh ? '输入参考' : 'Input'}</span>
          </Handle>
        </>
      )}

      {/* Main Immersive Card Surface */}
      <div className={cn('otv-node-surface', mediaFrameless && 'frameless')}>
        {retryPreview && asset && activeCanvas ? (
          <RecoverableMedia key={previewKey} previewKey={previewKey} onReady={setReadyPreview} retryPreview={retryPreview}
            projectId={activeCanvas.projectId} canvasId={activeCanvas.id} asset={asset}>
            {children}
          </RecoverableMedia>
        ) : children}

        {isBusy && (
          <NodeGenerationOverlay
            nodeId={id}
            nodeType={nodeType}
            status={nodeTaskState.effectiveStatus}
            activeJob={nodeTaskState.activeJob}
            isZh={isZh}
          />
        )}

        {!isBusy && isUploading && (
          <div role="status" className="otv-node-uploading-badge">
            <RiLoader4Line ref={animateSpinner} size={12} className="otv-spin" aria-hidden="true" />
            <span>{isZh ? '上传中…' : 'Uploading…'}</span>
          </div>
        )}
      </div>

      {isError && (() => {
        const isOtherWorkspaceTierFailure =
          effectiveErrorCode === 'tier_limit_exceeded' && !showTierUpgrade && Boolean(errorMessage);
        const mediaLimitErr = isOtherWorkspaceTierFailure ? undefined : mediaLimitMessage(effectiveErrorCode, isZh);
        const quoteError = failureCode === quoteSpecCode ? t.quoteSpec(failureDetail) : undefined;
        const displayError = quoteError ?? policyError ?? cloudError ?? (
          effectiveErrorCode === 'auth_expired'
            ? errorSummary
            : isOtherWorkspaceTierFailure
              ? errorMessage
              : failedJob && !rejectedInput
                ? errorSummary
                : mediaLimitErr ??
                  formatUserError(failureDetail || errorSummary, locale, {
                    errorCode: failureCode, batchWarning: !!batchWarning,
                    context: 'node',
                  }));
        return (
        <div
          role="alert"
          className="otv-node-error-strip nodrag"
          data-variant={unconfirmed ? 'warning' : undefined}
          data-testid={`node-error-strip-${id}`}
          title={unconfirmed ? undefined : rejectedInput ? displayError : quoteError ?? policyError ?? localizeWorkflowSummary(errorMessage || errorSummary, locale)}
        >
          <div className="otv-node-error-body">
            <div className="otv-node-error-row">
              <div className="otv-node-error-copy">
                <RiErrorWarningLine size={12} className="otv-node-error-icon" aria-hidden="true" />
                <span className="otv-node-error-summary" data-wrap-error={quoteError || policyError || rejectedInput ? true : undefined}>{displayError}</span>
              </div>
              {!unconfirmed && canShowQuickRetry && (
                <Button
                  type="button"
                  variant="plain"
                  className="otv-node-error-retry-btn"
                  data-testid={`node-retry-btn-${id}`}
                  disabled={retrying}
                  onClick={async (event) => {
                    event.stopPropagation();
                    if (retrying) return;
                    setRetrying(true);
                    try {
                      await runNode(id);
                    } finally {
                      setRetrying(false);
                    }
                  }}
                >
                  <RiRefreshLine size={11} className={retrying ? 'otv-spin' : undefined} aria-hidden="true" />
                  <span>{retrying ? tqCopy.retrying : tqCopy.retry}</span>
                </Button>
              )}
            </div>
            {!!batchWarning && <span className="otv-batch-warning">{failureGuide[locale].batch(batchWarning)}</span>}
            {rejectedInput && !hasOpenOrder && (
              <Button
                type="button"
                variant="plain"
                className="otv-node-error-retry-btn"
                style={{ alignSelf: 'flex-start' }}
                data-testid="node-edit-rejected-input"
                onClick={event => {
                  event.stopPropagation();
                  useAppStore.getState().selectNode(id);
                  focusCanvasNode(id);
                  requestAnimationFrame(() => {
                    nodeRootRef.current?.closest('.otv-flow-wrap')?.querySelector<HTMLElement>(
                      `.otv-param-dock-wrap[data-node-id="${CSS.escape(id)}"] .otv-dock-prompt-rich`,
                    )?.focus({ preventScroll: true });
                  });
                }}
              >
                {t.workspace.editRejectedInput}
              </Button>
            )}
            {(effectiveErrorCode === 'insufficient_balance' ||
              showTierUpgrade ||
              effectiveErrorCode === 'auth_expired') && (
              <div
                style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--od-space-6)' }}
                data-testid={`node-error-cta-${effectiveErrorCode}`}
              >
                {effectiveErrorCode === 'insufficient_balance' && (
                  <AttributedOutboundLink
                    targetKind="billing_recharge"
                    hookId="node_402_topup"
                    entryId={errorEntryId}
                    onEntryIdRotated={setErrorEntryId}
                    area="canvas_node_error"
                    element="node_402_topup"
                    nodeType={nodeType}
                    variant="primary"
                    size="sm"
                    icon={<RiArrowRightUpLine size={11} aria-hidden="true" />}
                  >
                    <span>{isZh ? '充值 / 升级' : 'Top up / Upgrade'}</span>
                  </AttributedOutboundLink>
                )}
                {showTierUpgrade && (
                  <AttributedOutboundLink
                    targetKind="billing_plan"
                    hookId="node_403_upgrade"
                    entryId={errorEntryId}
                    onEntryIdRotated={setErrorEntryId}
                    area="canvas_node_error"
                    element="node_403_upgrade"
                    nodeType={nodeType}
                    recommendedPlan="plus"
                    variant="primary"
                    size="sm"
                    icon={<RiArrowRightUpLine size={11} aria-hidden="true" />}
                  >
                    <span>{isZh ? '升级 Plus 解锁' : 'Upgrade to Plus'}</span>
                  </AttributedOutboundLink>
                )}
                {effectiveErrorCode === 'auth_expired' && (
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={!canLogin}
                    title={canLogin ? undefined : t.app.hostSignInUnavailable}
                    icon={<RiLoginBoxLine size={11} aria-hidden="true" />}
                    onClick={() => void loginOpenDesign({ hookId: 'session_expired_401', entryId: errorEntryId })}
                  >
                    <span>{isZh ? '重新登录' : 'Sign in again'}</span>
                  </Button>
                )}
                {!isCloud() && effectiveErrorCode !== 'auth_expired' && (
                  <Button
                    type="button"
                    variant="plain"
                    className="otv-node-error-retry-btn"
                    icon={<RiKey2Line size={11} aria-hidden="true" />}
                    onClick={() => {
                      if (errorHookId) {
                        trackUiClick('canvas_node_error', 'open_byok', {
                          hook_id: errorHookId,
                          entry_id: errorEntryId,
                          node_type: nodeType,
                          ...(activeProjectId ? { work_id: activeProjectId } : {}),
                        });
                      }
                      openSettings('providers');
                    }}
                  >
                    <span>{isZh ? '配置密钥' : 'Use Own Key'}</span>
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
        );
      })()}

      {hasOutput && primaryOutput && (
        <>
          <div
            ref={rightZoneRef}
            className="otv-handle-zone otv-handle-zone-right nodrag"
            aria-hidden="true"
            onMouseMove={(e) => updateMagneticHandle('right', e.clientX, e.clientY)}
            onMouseDown={(e) => updateMagneticHandle('right', e.clientX, e.clientY)}
            onMouseLeave={(e) => handleMagneticLeave('right', e.relatedTarget)}
          />
          <Handle
            ref={rightHandleRef}
            type="source"
            position={Position.Right}
            id="out"
            isConnectable={nodesConnectable}
            isConnectableStart={nodesConnectable}
            isConnectableEnd={nodesConnectable}
            style={{ top: '50%' }}
            className={cn(
              'otv-handle otv-handle-right otv-handle-port',
              `otv-port-ch-${primaryOutput.channel}`,
              getPortCompatClass('source'),
              isPortPending('downstream') && 'otv-handle-pending',
              isUploading && 'otv-handle-disabled',
            )}
            title={
              isZh
                ? '引用此节点输出（点击添加下游节点，或拖线连接）'
                : 'Reference this output (Click to spawn downstream or drag to connect)'
            }
            onMouseMove={(e) => updateMagneticHandle('right', e.clientX, e.clientY)}
            onMouseLeave={(e) => handleMagneticLeave('right', e.relatedTarget)}
            onMouseDown={(e) => handlePortMouseDown(e, 'right')}
            onClick={(e) => handlePortClick(e, 'downstream', 'out')}
          >
            +
            <span className="otv-handle-tooltip">
              {isZh ? primaryOutput.labelZh : primaryOutput.labelEn}
            </span>
          </Handle>
        </>
      )}
    </div>
  );
};
