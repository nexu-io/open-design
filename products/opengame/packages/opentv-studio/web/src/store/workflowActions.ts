import { findDownstreamNodeIds, getDirectorBranches, getStaleNodeIds } from '@shared/canvas-graph';
import { getTranslations } from '../i18n';
import type { StoreApi } from 'zustand';
import { isWorkflowSource } from '@shared/node-validation';
import { mediaLimitMessage } from '@shared/media-limit';
import type { RunConfirmation } from '@shared/run-review';
import { connectedSources, timelineSources } from '@shared/stitch-sources';
import type { CanvasDocument, CanvasNodeData, ModelDescriptor, WorkflowJob } from '@shared/types';
import type { ExpectedVideoSpecs, WorkflowScope } from '@shared/workflow-scope';
import { cloudEnabled, isCloud } from '../api/cloud';
import { api, ApiError, JobCancelledError } from '../api/client';
import { getTaskQueueCopy } from '../i18n/task-queue';
import { selectTextModels } from '../platform/models';
import { trackUiClick } from '../tracking/tracert';
import { resolveCloudSelectionBatch } from './cloudBatchSelection';
import { runInputTarget } from './runInputTarget';
import { cloudVideoCheck, videoRecoveryNotice } from './videoRecovery';
import type { WorkflowErrors } from './runPreflight';
import { collectRetryableFailedNodeIds, projectCanvasTaskState } from './taskQueueEngine';
import { canvasKey, isCloudWorkspaceReadOnly, linkBilling, type AppState } from './useAppStore';

export interface WorkflowActionContext {
  store: StoreApi<AppState>;
  signal: AbortSignal;
  stillOnCanvas: (doc?: CanvasDocument) => boolean;
  prepareCanvas: (projectId: string, canvasId: string, action?: 'send' | 'run' | 'take') => Promise<string | undefined>;
  applyRemoteCanvas: (projectId: string, canvasId: string, canvas: CanvasDocument) => void;
  refreshRemoteCanvas: (projectId: string, canvasId: string, discard?: boolean) => void;
  hasUnsavedChanges: (key?: string) => boolean;
  flushBeforeMutation: (projectId: string, canvasId: string, saveCurrent?: boolean) => Promise<boolean>;
  confirmCloudRun: (runId: string) => void;
  updateJob: (job: WorkflowJob, expired?: boolean) => void;
  mergeJobsSnapshot?: (projectId: string, jobs: WorkflowJob[]) => void;
  workspaceFailure: (code: string | undefined, message: string) => string | undefined;
}

import { executeCloudQuoteRun, resolveCloudQuoteScope } from './cloudQuotePlan';

const requestingQuote = new WeakSet<WorkflowActionContext>();

async function stitchSingleEditor(
  canvas: CanvasDocument,
  state: AppState,
  editorId: string,
): Promise<boolean> {
  // OPEND-8702: Pure 0-credit FFmpeg editor nodes must never pop up a paid quote confirmation
  // modal or fail on quote expectedRevision 409; route directly through the stitch endpoint.
  const targetNode = canvas.nodes.find((n) => n.id === editorId);
  if (!targetNode || targetNode.type !== 'editor') return false;
  const savedTimeline = targetNode.data.editorTimeline;
  const plan = savedTimeline ? timelineSources(savedTimeline) : connectedSources(canvas, editorId);
  if (plan.blocked) {
    const exportCopy = getTranslations(state.locale).exportTask;
    const { connectedStitchHint } = await import('../components/common/StitchNotice');
    const reason = savedTimeline
      ? exportCopy.timeline
      : connectedStitchHint(
          exportCopy,
          'sources' in plan ? plan.sources.length : 0,
          'missingNodes' in plan ? plan.missingNodes.length : 0,
        );
    state.pushToast(reason, 'warning');
    return true;
  }
  if (savedTimeline) {
    const [{ timelineStitchOptions }, { reconcileSavedEditorTimeline }] = await Promise.all([
      import('../components/workbenches/videoeditor/timelinePreflight'),
      import('../components/workbenches/videoeditor/timelineUtils'),
    ]);
    const reconciled = reconcileSavedEditorTimeline(savedTimeline, targetNode, canvas);
    await state.stitchCanvas(timelineStitchOptions(editorId, reconciled));
  } else {
    const connected = connectedSources(canvas, editorId);
    await state.stitchCanvas({
      nodeId: editorId,
      clipPaths: connected.sources.map((a) => a.relativePath),
      audioPaths: connected.audioAssets.map((a) => a.relativePath),
    });
  }
  return true;
}

async function runCloud(ctx: WorkflowActionContext, scope: WorkflowScope, overrides?: Record<string, unknown>) {
  const get = ctx.store.getState;
  const state = get();
  const copy = getTranslations(state.locale).cloud;
  const canvas = state.getActiveCanvas();
  if (!canvas || ctx.signal.aborted || requestingQuote.has(ctx)) return;
  const singleNodeId = 'nodeIds' in scope && scope.nodeIds.length === 1 ? scope.nodeIds[0] : undefined;
  let validationTargetIds: string[] = [];
  let validationTrigger: 'run_node' | 'run_workflow' = 'run_node';
  if ('nodeIds' in scope) {
    const resolved = resolveCloudSelectionBatch(canvas.nodes, scope.nodeIds);
    if (resolved.kind === 'single-editor') {
      if (await stitchSingleEditor(canvas, state, resolved.editorId)) return;
    } else if (resolved.kind === 'quote') {
      validationTargetIds = resolved.billableNodeIds;
      validationTrigger = resolved.quoteNodeIds.length > 1 ? 'run_workflow' : 'run_node';
    }
  } else {
    const initialPlan = resolveCloudQuoteScope(canvas, scope);
    if (initialPlan.kind === 'ready' && initialPlan.nodeId) {
      if (await stitchSingleEditor(canvas, state, initialPlan.nodeId)) return;
    }
  }
  requestingQuote.add(ctx);
  try {
    if (validationTargetIds.length > 0) {
      const { validateCanvasNodeInputs } = await import('./runPreflight');
      if (ctx.signal.aborted || !ctx.stillOnCanvas(canvas)) return;
      const latest = get();
      const latestCanvas = latest.getActiveCanvas();
      if (latestCanvas) {
        for (const targetId of validationTargetIds) {
          const latestNode = latestCanvas.nodes.find((n) => n.id === targetId);
          if (!latestNode || latestNode.type === 'editor') continue;
          const validationIssue = validateCanvasNodeInputs(latestCanvas, latestNode, {
            overrides: targetId === singleNodeId ? overrides : undefined,
            locale: latest.locale,
            entities: latest.getActiveProject()?.entities,
            models: latest.models,
            mediaHealth: latest.canvasMediaHealth[canvasKey(latestCanvas.projectId, latestCanvas.id)],
          });
          if (validationIssue && validationIssue.code !== 'image_reference_model_conflict') {
            trackUiClick('canvas_run', 'run_blocked', {
              option_value: validationIssue.code || 'validation',
              trigger: validationTrigger,
              work_id: latestCanvas.projectId,
            });
            if (runInputTarget(validationIssue.code)) {
              ctx.store.setState({
                focusNodeId: targetId,
                runInputFocus: { canvas: latestCanvas, nodeId: targetId, code: validationIssue.code },
              });
            }
            latest.pushToast(validationIssue.message, 'warning');
            return;
          }
        }
      }
    }
    await executeCloudQuoteRun(
      {
        locale: state.locale,
        copy,
        signal: ctx.signal,
        getCanvas: () => get().getActiveCanvas(),
        getJobs: () => get().jobs,
        stillOnCanvas: ctx.stillOnCanvas,
        hasUnsavedChanges: () => ctx.hasUnsavedChanges(),
        requestConfirmation: state.requestConfirmation,
        pushToast: state.pushToast,
        applyOverrides:
          overrides && Object.keys(overrides).length > 0
            ? async (doc, targetNodeId) => {
                const { applyNodeOverrides } = await import('./runPreflight');
                if (!ctx.stillOnCanvas(doc)) return false;
                const node = doc.nodes.find((n) => n.id === targetNodeId);
                if (node) state.updateNode(targetNodeId, applyNodeOverrides(node, overrides).data);
                return true;
              }
            : undefined,
        prepareCanvas: (projectId, canvasId) => ctx.prepareCanvas(projectId, canvasId, 'run'),
        refreshRemoteCanvas: ctx.refreshRemoteCanvas,
        quoteBatch: (projectId, batch, signal, approve) =>
          api.quoteBatch(projectId, batch, signal, approve),
        listJobs: (projectId) => api.listJobs(projectId),
        confirmCloudRun: ctx.confirmCloudRun,
        updateJob: (job) => ctx.updateJob(job),
        replaceJobsSnapshot: ctx.mergeJobsSnapshot,
      },
      scope,
    );
  } finally {
    requestingQuote.delete(ctx);
  }
}

export async function runNode(
  ctx: WorkflowActionContext,
  nodeId: string,
  overrides?: Record<string, unknown>,
  /** The user chose one new order while this unconfirmed order still exists. */
  supersedeOrderId?: string,
): Promise<void> {
  if (isCloud()) return runCloud(ctx, { nodeIds: [nodeId] }, overrides);
  const {
    store,
    signal,
    stillOnCanvas,
    prepareCanvas,
    applyRemoteCanvas,
    refreshRemoteCanvas,
    hasUnsavedChanges,
    updateJob,
    workspaceFailure,
  } = ctx;
  const get = store.getState;
  const set = store.setState;

  const { activeProjectId, activeCanvasId, canvases, locale, accountStatus, providers, models, bootstrapped } = get();
  if (!activeProjectId || !activeCanvasId) return;
  const currentCanvas = canvases[canvasKey(activeProjectId, activeCanvasId)];
  const {
    applyNodeOverrides, validateCanvasNodeInputs, needsProviderSetupForNode, setupProvider, reviewRow, reviewBeforeRun,
    confirmVideoSettings, evaluateNodesForRun,
    classifyNodeError, unchangedOutput, videoOrderChecks,
  } = await import('./runPreflight');
  const { handlePendingVideo, regenerationWarning, confirmVideoRegeneration, confirmNewOrder } = videoOrderChecks(store, refreshRemoteCanvas);
  if (!stillOnCanvas(currentCanvas)) return;
  const targetNode = currentCanvas?.nodes.find((n) => n.id === nodeId);

  // An accepted task can be retrieved even if the current draft or catalog
  // no longer passes the preflight for a new paid generation.
  const activeProject = get().getActiveProject();
  // A superseded order no longer gates runs. It stays recoverable from Jobs.
  const latestOrder = targetNode?.type === 'video' ? activeProject?.videoOrders?.findLast(
    o => o.canvasId === activeCanvasId && o.nodeId === nodeId) : undefined;
  const lastOrder = latestOrder?.supersededBy ? undefined : latestOrder;
  // Changed model or video settings: the server checks the original order first
  // and submits nothing new unless it failed or the user confirmed one new order.
  const { videoOrderInputsChanged } = await import('@shared/video-order-inputs');
  const changed = Boolean(lastOrder && targetNode && activeProject && currentCanvas &&
    videoOrderInputsChanged(lastOrder, activeProject, currentCanvas, applyNodeOverrides(targetNode, overrides)));
  // If the order or settings changed since the choice, this is an ordinary run.
  const supersede = Boolean(supersedeOrderId && changed && lastOrder?.id === supersedeOrderId &&
    lastOrder.status === 'pending' && !lastOrder.supersededBy);
  // Without that choice the server only checks an unconfirmed order and places nothing.
  const checkOnly = changed && lastOrder?.status === 'pending' && !supersede;
  if (lastOrder?.waitTimedOut && !changed && (lastOrder.status === 'pending' || lastOrder.status === 'succeeded')) {
    return get().recoverVideoOrder(lastOrder.id);
  }

  // Validate required inputs by nodeType + mode BEFORE provider setup modal,
  // saving canvas, optimistic running state, or creating any job.
  const activeEntities = get().getActiveProject()?.entities;
  const mediaHealth = get().canvasMediaHealth[canvasKey(activeProjectId, activeCanvasId)];
  const needsReview = Boolean(currentCanvas && targetNode && !Object.keys(overrides ?? {}).length &&
    reviewRow(currentCanvas, targetNode, models, new Set([nodeId])).state === 'blocked');
  if (targetNode) {
    const validationIssue = validateCanvasNodeInputs(currentCanvas, targetNode, {
      overrides,
      locale,
      entities: activeEntities,
      models,
      mediaHealth,
    });
    if (validationIssue && !(needsReview && validationIssue.code === 'image_reference_model_conflict')) {
      if (!stillOnCanvas(currentCanvas)) return;
      trackUiClick('canvas_run', 'run_blocked', {
        option_value: validationIssue.code || 'validation',
        trigger: 'run_node',
        work_id: activeProjectId,
      });
      const canvas = get().getActiveCanvas();
      if (canvas && runInputTarget(validationIssue.code)) {
        set({ focusNodeId: nodeId, runInputFocus: { canvas, nodeId, code: validationIssue.code } });
      }
      get().pushToast(validationIssue.message, 'warning');
      return;
    }
  }

  const requestedNode = targetNode ? applyNodeOverrides(targetNode, overrides) : targetNode;
  const promptForProvider = (revision?: string, forceSetup = false, providerId?: string) => {
    set({
      modal: {
        kind: 'provider-setup',
        pendingAction: {
          kind: 'run-node',
          projectId: activeProjectId, canvasId: activeCanvasId, revision, forceSetup,
          nodeId,
          overrides,
          providerName: providerId === 'volcengine-ark' ? 'Volcengine Ark' : setupProvider(requestedNode, providers),
          nodeType: targetNode?.type,
          nodeTitle:
            typeof targetNode?.data.title === 'string' && targetNode.data.title.trim()
              ? targetNode.data.title
              : targetNode?.data.label,
        },
      },
    });
  };
  if (needsProviderSetupForNode(requestedNode, accountStatus, providers, bootstrapped, models)) {
    promptForProvider(currentCanvas?.revision);
    return;
  }

  const expectedVideoSpecs: ExpectedVideoSpecs = Object.create(null);
  let isOpenDesignVideo = false;
  if (requestedNode) {
    if (requestedNode.type === 'video') {
      const { nodeUsesOpenDesignAccount } = await import('../components/canvas/nodeModelAvailability');
      const explicitNonOpenDesignProvider = Boolean(
        requestedNode.data.providerId && requestedNode.data.providerId !== 'opendesign-account',
      );
      const explicitLocalOrByokPrefix = Boolean(
        requestedNode.data.model &&
          /^(?:fal:|wavespeed:|ark:|local\/|local-|minimax-h3-local)/i.test(requestedNode.data.model.trim()),
      );
      isOpenDesignVideo =
        !explicitNonOpenDesignProvider &&
        !explicitLocalOrByokPrefix &&
        (requestedNode.data.providerId === 'opendesign-account' ||
          Boolean(requestedNode.data.model?.startsWith('opendesign:')) ||
          nodeUsesOpenDesignAccount(requestedNode, accountStatus, providers));
    }
    const [{ availability }] = await evaluateNodesForRun(store, currentCanvas, [requestedNode], selectTextModels);
    if (!stillOnCanvas(currentCanvas)) return;
    if (!availability.ready) {
      trackUiClick('canvas_run', 'run_blocked', {
        option_value: 'model_unavailable',
        trigger: 'run_node',
        work_id: activeProjectId,
      });
      get().pushToast(availability.reason, 'warning');
      return;
    }
    if (availability.videoSpec) {
      expectedVideoSpecs[nodeId] = availability.videoSpec;
      if (!needsReview && !await confirmVideoSettings([requestedNode], expectedVideoSpecs, locale === 'zh-CN', get().requestConfirmation)) return;
    }
  }

  const prevStatus = targetNode?.data.status ?? 'idle';
  const prevErrorMessage = targetNode?.data.errorMessage;
  const prevErrorCode = targetNode?.data.errorCode;
  const prevStale = targetNode?.data.stale;
  const prevStaleReason = targetNode?.data.staleReason;
  const prevStaleSince = targetNode?.data.staleSince;

  if (!stillOnCanvas(currentCanvas)) return;
  // Flush pending canvas edits BEFORE setting optimistic running status so debounced PUT cannot clobber terminal state
  const revision = await prepareCanvas(activeProjectId, activeCanvasId, 'run');
  if (!revision || (!needsReview && !supersede && !checkOnly && targetNode && !await confirmVideoRegeneration(activeCanvasId, [targetNode]))) return;
  const confirmation = needsReview && currentCanvas
    ? await reviewBeforeRun(
        { reviewRun: api.reviewRun, store, signal, stillOnCanvas, regenerationWarning },
        expectedVideoSpecs, currentCanvas, { nodeIds: [nodeId] }, revision) : undefined;
  if (needsReview && !confirmation) return;
  const confirmations: [RunConfirmation?, string?] = confirmation ? [confirmation] : [];
  if (supersede) {
    // Ask only once the new request passed every check. The order may settle meanwhile.
    const { videoOrders } = await import('../i18n/video-orders');
    if (!await get().requestConfirmation(videoOrders[locale].confirmNewOnceWarning(lastOrder!.taskId))) return;
    await get().refreshProjects();
    const latest = get().getActiveProject()?.videoOrders?.findLast(o => o.canvasId === activeCanvasId && o.nodeId === nodeId);
    if (latest?.id !== lastOrder!.id || latest.status !== 'pending' || latest.supersededBy) {
      get().pushToast(videoOrders[locale].orderChanged, 'warning');
      return;
    }
    confirmations[1] = lastOrder!.id;
  } else if (lastOrder?.waitTimedOut && !(changed && lastOrder.status !== 'saved')) {
    // With changed settings the server first checks an open order and places
    // none while it is unconfirmed. A failed order is final and needs no reorder
    // confirmation.
    if (!await confirmNewOrder(lastOrder.taskId, lastOrder.status === 'saved')) return;
    confirmations[1] = lastOrder.id;
  }
  if (!stillOnCanvas(currentCanvas)) return;
  const onTarget = () => get().activeProjectId === activeProjectId && get().activeCanvasId === activeCanvasId;
  const hasOtherActiveVideo =
    requestedNode?.type === 'video' &&
    (Object.values(get().canvases).some((doc) =>
      doc.nodes.some(
        (n) =>
          n.id !== nodeId &&
          n.type === 'video' &&
          (n.data.status === 'running' || n.data.status === 'queued'),
      ),
    ) ||
      get().jobs.some(
        (j) =>
          j.nodeId &&
          j.nodeId !== nodeId &&
          (j.status === 'running' || j.status === 'queued') &&
          Boolean(j.queueReason === 'video_slot' || j.videoDispatch || j.videoTask),
      ));
  const recovering = !supersede && (lastOrder?.status === 'pending' || lastOrder?.status === 'succeeded');
  const optimisticStatus =
    requestedNode?.type === 'video' && (isOpenDesignVideo || hasOtherActiveVideo)
      ? 'queued'
      : 'running';
  if (onTarget()) get().updateNode(
    nodeId,
    {
      status: optimisticStatus,
      ...(!recovering && { batchWarning: undefined }),
      errorMessage: undefined,
      errorCode: undefined,
      stale: false,
      staleReason: undefined,
      staleSince: undefined,
    },
    false,
  );
  try {
    const res = await api.runNode(activeProjectId, activeCanvasId, nodeId, overrides, revision, accountStatus?.accountScope, expectedVideoSpecs, ...confirmations);
    if (res.canvas) {
      applyRemoteCanvas(activeProjectId, activeCanvasId, res.canvas);
      const result = res.canvas.nodes.find(node => node.id === nodeId);
      if (onTarget() && targetNode && result && res.job?.status === 'completed' &&
          unchangedOutput(targetNode.data, result.data)) {
        get().pushToast(locale === 'zh-CN' ? '已重新生成，内容无变化' : 'Regenerated. The content is unchanged.', 'info');
      }
    }
    if (res.job) updateJob(res.job);
    void get().refreshProjectAssets(activeProjectId);
    void get().refreshProjects();
  } catch (err) {
    if (handlePendingVideo(err, activeProjectId, activeCanvasId)) return;
    const errorCode = classifyNodeError(err);
    const limitCode = errorCode ?? (err instanceof ApiError && err.status === 409 ? 'CANVAS_REVISION_CONFLICT' : undefined);
    const limit = limitCode ? mediaLimitMessage(limitCode, locale === 'zh-CN') : undefined;
    const canUpdate = onTarget() && !hasUnsavedChanges(canvasKey(activeProjectId, activeCanvasId));
    if (err instanceof JobCancelledError) {
      if (canUpdate) {
        const latestNode = get().canvases[canvasKey(activeProjectId, activeCanvasId)]?.nodes.find((n) => n.id === nodeId) ?? targetNode;
        const restoredStatus = (latestNode?.data.outputAssets?.length || latestNode?.data.outputText?.trim()) ? 'completed' : 'idle';
        get().updateNode(nodeId, { status: restoredStatus, errorMessage: undefined, errorCode: undefined }, false);
      }
      return;
    }
    const detail =
      err instanceof ApiError && typeof err.body === 'object' && err.body !== null
        ? (err.body as {
            code?: string;
            reason?: string;
            modality?: ModelDescriptor['modality'];
            providerId?: string;
            providerName?: string;
            providerDisabled?: boolean;
          })
        : undefined;
    const missing = detail?.code === 'no_account_model_for_modality' && detail.modality;
    const isModelUnavailable =
      detail?.code === 'model_unavailable' || detail?.code === 'no_account_model_for_modality';
    if (isModelUnavailable) void get().refreshModels({ refresh: true });
    if (detail?.code === 'node_validation_error' && detail.reason?.startsWith('media_input_')) {
      void get().refreshCanvasMediaHealth(activeProjectId, activeCanvasId);
    }
    const msg = missing
      ? (await import('@shared/account-models')).missingAccountModelMessage(
          missing,
          locale === 'zh-CN',
          detail?.providerName ? { name: detail.providerName, disabled: detail.providerDisabled } : undefined,
        )
      : limit ?? (err instanceof Error ? err.message : 'Node execution failed');
    const workspaceError = workspaceFailure(detail?.code, msg);
    const isValidationError = detail?.code === 'node_validation_error' || workspaceError || isModelUnavailable;
    if (isValidationError || detail?.code === 'missing_provider_credentials') {
      const fallbackIdle = (targetNode?.data.outputAssets?.length || targetNode?.data.outputText?.trim()) ? 'completed' : 'idle';
      if (canUpdate) get().updateNode(
        nodeId,
        {
          status: prevStatus === 'running' || prevStatus === 'queued' ? fallbackIdle : prevStatus,
          errorMessage: prevErrorMessage,
          batchWarning: targetNode?.data.batchWarning,
          errorCode: prevErrorCode,
          stale: prevStale,
          staleReason: prevStaleReason,
          staleSince: prevStaleSince,
        },
        false,
      );
      if (detail?.code === 'missing_provider_credentials' && onTarget()) {
        promptForProvider(revision, true, detail.providerId);
      }
      get().pushToast(workspaceError ?? msg, 'warning');
      return;
    }
    if (err instanceof ApiError && err.status === 409) {
      refreshRemoteCanvas(activeProjectId, activeCanvasId, true);
      get().pushToast(msg, 'warning');
      return;
    }
    if (canUpdate) get().updateNode(nodeId, { status: 'error', errorMessage: msg, errorCode }, false);
    if (errorCode === 'auth_expired' && get().accountStatus?.signedIn) {
      set({ sessionExpired: true });
    }
    get().pushToast(msg, 'error', linkBilling(err));
  }
}

export async function runWorkflow(
  ctx: WorkflowActionContext,
  target: WorkflowScope,
): Promise<void> {
  if (isCloud()) return runCloud(ctx, target);
  const {
    store,
    signal,
    stillOnCanvas,
    prepareCanvas,
    applyRemoteCanvas,
    refreshRemoteCanvas,
    hasUnsavedChanges,
    updateJob,
    workspaceFailure,
  } = ctx;
  const get = store.getState;
  const set = store.setState;

  const { activeProjectId, activeCanvasId, locale, accountStatus, providers, models, bootstrapped } = get();
  if (!activeProjectId || !activeCanvasId) return;
  get().dismissWorkflowErrors();
  const canvas = get().getActiveCanvas();
  const {
    parseWorkflowScope, workflowInputIssues, showWorkflowErrors, needsProviderSetupForWorkflow, setupProvider, reviewRow, reviewBeforeRun,
    confirmVideoSettings, evaluateNodesForRun,
    classifyNodeError, unchangedOutput, videoOrderChecks,
  } = await import('./runPreflight');
  const { handlePendingVideo, regenerationWarning, confirmVideoRegeneration } = videoOrderChecks(store, refreshRemoteCanvas);
  if (!canvas || !stillOnCanvas(canvas)) return;
  let scope: WorkflowScope;
  try {
    scope = parseWorkflowScope(target);
  } catch {
    get().pushToast(get().locale === 'zh-CN' ? '请先选择要运行的节点。' : 'Select nodes to run.', 'warning');
    return;
  }
  const activeNodes = canvas.nodes.filter(node => !isWorkflowSource(canvas, node));
  const nodeIds = 'nodeIds' in scope ? scope.nodeIds : undefined;
  const activeEntities = get().getActiveProject()?.entities;
  const mediaHealth = get().canvasMediaHealth[canvasKey(activeProjectId, activeCanvasId)];
  const requestedIds = new Set(nodeIds ?? activeNodes.map(n => n.id));
  const needsReview = canvas && activeNodes.some(n =>
    requestedIds.has(n.id) && reviewRow(canvas, n, models, requestedIds).state === 'blocked');
  const issues: WorkflowErrors['issues'] = [];
  const reportBlockedWorkflow = (reason: string) => {
    trackUiClick('canvas_run', 'run_blocked', {
      option_value: reason,
      trigger: 'run_workflow',
      work_id: activeProjectId,
    });
    return showWorkflowErrors(store, canvas, issues);
  };
  let firstValidationCode: string | undefined;
  for (const { issue } of workflowInputIssues(canvas, nodeIds, locale, activeEntities, models, mediaHealth)) {
    if (needsReview && issue.code === 'image_reference_model_conflict') continue;
    if (!issues.length) firstValidationCode = issue.code;
    issues.push(issue);
  }
  if (issues.length) return reportBlockedWorkflow(firstValidationCode || 'validation');
  const promptForProvider = (revision?: string, forceSetup = false, providerName?: string) => {
    set({
      modal: {
        kind: 'provider-setup',
        pendingAction: {
          kind: 'run-workflow',
          projectId: activeProjectId, canvasId: activeCanvasId, revision, forceSetup,
          scope, providerName,
        },
      },
    });
  };
  let providerName: string | undefined;
  if (needsProviderSetupForWorkflow(activeNodes, nodeIds, accountStatus, providers, bootstrapped, models,
    node => { providerName = setupProvider(node, providers); })) {
    promptForProvider(canvas?.revision, false, providerName);
    return;
  }
  const targetNodes = nodeIds?.length
    ? activeNodes.filter((node) => nodeIds.includes(node.id))
    : activeNodes;
  const expectedVideoSpecs: ExpectedVideoSpecs = Object.create(null);
  if (targetNodes.length > 0) {
    const plannedNodeIds = new Set(targetNodes.map(node => node.id));
    const results = await evaluateNodesForRun(store, canvas, targetNodes, selectTextModels, plannedNodeIds);
    if (!stillOnCanvas(canvas)) return;
    for (const { node: targetNode, availability } of results) {
      if (!availability.ready) {
        issues.push({ nodeId: targetNode.id, message: availability.reason });
        continue;
      }
      if (availability.videoSpec) expectedVideoSpecs[targetNode.id] = availability.videoSpec;
    }
    if (issues.length) return reportBlockedWorkflow('model_unavailable');
  }
  if (!stillOnCanvas(canvas) || (!needsReview && !await confirmVideoSettings(targetNodes, expectedVideoSpecs, locale === 'zh-CN', get().requestConfirmation))) return;
  const revision = await prepareCanvas(activeProjectId, activeCanvasId, 'run');
  if (!revision || (!needsReview && !await confirmVideoRegeneration(activeCanvasId, targetNodes))) return;
  if (!stillOnCanvas(canvas)) return;
  const confirmation = needsReview
    ? await reviewBeforeRun(
        { reviewRun: api.reviewRun, store, signal, stillOnCanvas, regenerationWarning },
        expectedVideoSpecs, canvas, scope, revision) : undefined;
  if (needsReview && !confirmation) return;
  const onTarget = () => get().activeProjectId === activeProjectId && get().activeCanvasId === activeCanvasId;
  const targetKey = canvasKey(activeProjectId, activeCanvasId);
  const clearedErrorSnapshots = new Map<
    string,
    {
      status: CanvasNodeData['status'];
      batchWarning?: number;
      errorMessage?: string;
      errorCode?: CanvasNodeData['errorCode'];
    }
  >();
  if (onTarget() && targetNodes.length > 0) {
    const currentDoc = get().canvases[targetKey];
    if (currentDoc) {
      const targetIdSet = new Set(targetNodes.map((n) => n.id));
      let changed = false;
      const nextNodes = currentDoc.nodes.map((n) => {
        if (!targetIdSet.has(n.id)) return n;
        if (n.data.status !== 'error' && n.data.errorMessage === undefined && n.data.errorCode === undefined) {
          return n;
        }
        changed = true;
        clearedErrorSnapshots.set(n.id, {
          status: n.data.status,
          errorMessage: n.data.errorMessage,
          ...('batchWarning' in n.data && { batchWarning: n.data.batchWarning }),
          errorCode: n.data.errorCode,
        });
        const restoredStatus =
          n.data.status === 'error'
            ? (n.data.outputAssets?.length || n.data.outputText?.trim())
              ? 'completed'
              : 'idle'
            : n.data.status;
        return {
          ...n,
          data: {
            ...n.data,
            status: restoredStatus,
            ...('batchWarning' in n.data && { batchWarning: undefined }),
            errorMessage: undefined,
            errorCode: undefined,
          },
        };
      });
      if (changed) {
        set((state) => {
          const latest = state.canvases[targetKey];
          if (!latest || latest !== currentDoc) return state;
          return {
            canvases: {
              ...state.canvases,
              [targetKey]: { ...latest, nodes: nextNodes },
            },
          };
        });
      }
    }
  }
  const rollbackClearedErrors = () => {
    if (clearedErrorSnapshots.size === 0 || !onTarget() || hasUnsavedChanges(targetKey)) return;
    set((state) => {
      const latest = state.canvases[targetKey];
      if (!latest) return state;
      let restored = false;
      const nextNodes = latest.nodes.map((n) => {
        const snap = clearedErrorSnapshots.get(n.id);
        if (!snap) return n;
        restored = true;
        return {
          ...n,
          data: { ...n.data, ...snap },
        };
      });
      if (!restored) return state;
      return {
        canvases: {
          ...state.canvases,
          [targetKey]: { ...latest, nodes: nextNodes },
        },
      };
    });
  };
  try {
    const res = await api.runWorkflow(activeProjectId, activeCanvasId, scope, revision, accountStatus?.accountScope, expectedVideoSpecs, ...(confirmation ? [confirmation] : []));
    if (res.canvas) {
      applyRemoteCanvas(activeProjectId, activeCanvasId, res.canvas);
      if (res.job?.status === 'completed' && get().activeProjectId === activeProjectId &&
          get().activeCanvasId === activeCanvasId) {
        const results = new Map(res.canvas.nodes.map(node => [node.id, node.data]));
        const count = targetNodes.filter(node => {
          const result = results.get(node.id);
          return result && result.lastJobId !== node.data.lastJobId && unchangedOutput(node.data, result);
        }).length;
        if (count) get().pushToast(locale === 'zh-CN'
          ? `重新生成后，${count} 个节点的内容无变化`
          : `Regenerated. Content unchanged for ${count} ${count === 1 ? 'node' : 'nodes'}.`, 'info');
      }
    }
    if (res.job) updateJob(res.job);
    if (res.job?.status === 'error' && res.job.error) {
      const jobErrorCode = classifyNodeError(res.job.error);
      const friendly = jobErrorCode
        ? mediaLimitMessage(jobErrorCode, locale === 'zh-CN')
        : undefined;
      get().pushToast(friendly ?? res.job.error, 'error');
    }
    void get().refreshProjectAssets(activeProjectId);
    void get().refreshProjects();
  } catch (err) {
    if (err instanceof JobCancelledError) return;
    if (handlePendingVideo(err, activeProjectId, activeCanvasId)) return;
    const errorCode = classifyNodeError(err);
    const limitCode = errorCode ?? (err instanceof ApiError && err.status === 409 ? 'CANVAS_REVISION_CONFLICT' : undefined);
    const limit = limitCode ? mediaLimitMessage(limitCode, locale === 'zh-CN') : undefined;
    const msg = limit ?? (err instanceof Error ? err.message : 'Workflow failed');
    const detail =
      err instanceof ApiError && typeof err.body === 'object' && err.body !== null
        ? (err.body as {
            code?: string;
            reason?: string;
            modality?: ModelDescriptor['modality'];
            providerId?: string;
            providerName?: string;
            providerDisabled?: boolean;
          })
        : undefined;
    const workspaceError = workspaceFailure(detail?.code, msg);
    if (workspaceError) {
      rollbackClearedErrors();
      return get().pushToast(workspaceError, 'warning');
    }
    if (err instanceof ApiError && err.status === 409) {
      rollbackClearedErrors();
      refreshRemoteCanvas(activeProjectId, activeCanvasId, true);
      get().pushToast(msg, 'warning');
      return;
    }
    if (detail?.code === 'node_validation_error') {
      rollbackClearedErrors();
      if (typeof detail.reason === 'string' && detail.reason.startsWith('media_input_')) {
        void get().refreshCanvasMediaHealth(activeProjectId, activeCanvasId);
      }
      get().pushToast(msg, 'warning');
      return;
    }
    if (detail?.code === 'model_unavailable' || detail?.code === 'no_account_model_for_modality') {
      rollbackClearedErrors();
      void get().refreshModels({ refresh: true });
      const workflowMsg =
        detail.code === 'no_account_model_for_modality' && detail.modality
          ? (await import('@shared/account-models')).missingAccountModelMessage(
              detail.modality,
              locale === 'zh-CN',
              detail.providerName ? { name: detail.providerName, disabled: detail.providerDisabled } : undefined,
            )
          : msg;
      get().pushToast(workflowMsg, 'warning');
      return;
    }
    if (detail?.code === 'missing_provider_credentials') {
      rollbackClearedErrors();
      if (get().activeProjectId === activeProjectId && get().activeCanvasId === activeCanvasId) {
        promptForProvider(revision, true, detail.providerId === 'volcengine-ark' ? 'Volcengine Ark' : undefined);
      }
      get().pushToast(msg, 'warning');
      return;
    }
    get().pushToast(msg, 'error', linkBilling(err));
  }
}

export async function recoverVideoOrder(
  ctx: WorkflowActionContext,
  orderId: string,
  fallbackCanvasId?: string,
): Promise<void> {
  const { store, applyRemoteCanvas, flushBeforeMutation } = ctx;
  const get = store.getState;
  const project = get().getActiveProject();
  const order = project?.videoOrders?.find(o => o.id === orderId || o.jobId === orderId);
  const job = get().jobs.find(j => j.id === orderId && j.projectId === project?.id);
  const canvasId = order?.canvasId ?? job?.canvasId ?? fallbackCanvasId ?? get().activeCanvasId ?? undefined;
  if (!project || !canvasId || (!order && !job) || !await flushBeforeMutation(project.id, canvasId)) return;
  const copy = (await import('../i18n/video-orders')).videoOrders[get().locale];
  try {
    const result = await api.recoverVideoOrder(project.id, order?.id ?? orderId);
    const original = cloudVideoCheck(job) ?? order;
    const notice = original && !result.recovering && !result.settled
      && videoRecoveryNotice(getTranslations(get().locale).videoRecovery, result, original);
    if (notice) {
      get().pushToast(notice, 'warning');
      return;
    }
    if (result.canvas) {
      applyRemoteCanvas(project.id, canvasId, result.canvas);
      void get().refreshProjectAssets(project.id);
    }
    if (result.status === 'pending') {
      get().pushToast(result.waitTimedOut === 'needs_reconciliation' ? copy.reconciling : copy.processing, 'info');
    } else if (result.status === 'running' || result.status === 'queued') {
      get().pushToast(result.recovering || result.settled ? copy.recoveringTransfer : copy.processing, 'info');
      void get().refreshProjectJobs(project.id);
    } else if (result.status === 'failed' || result.status === 'cancelled') {
      get().pushToast(copy.failed, 'warning');
    } else {
      get().pushToast(copy.recovered, 'success');
    }
  } catch (err) {
    get().pushToast(err instanceof Error ? err.message : copy.recoveryError, 'error');
  } finally {
    void get().refreshProjects();
  }
}

export async function cancelJob(
  ctx: WorkflowActionContext,
  jobId: string,
): Promise<void> {
  const { store } = ctx;
  const get = store.getState;
  const set = store.setState;
  try {
    const job = get().jobs.find(j => j.id === jobId);
    if (!job || job.cancellable === false) return;
    const wasQueued = job.status === 'queued';
    const res = await api.cancelJob(jobId, job.projectId);
    if (res.job) {
      set((state) => ({
        jobs: state.jobs.map((j) => {
          if (j.id !== jobId) return j;
          if (typeof res.job!.seq === 'number' && typeof j.seq === 'number' && res.job!.seq < j.seq) {
            return j;
          }
          return res.job!;
        }),
      }));
    }
    if (!res.ok) return;
    const copy = (await import('../i18n/video-orders')).videoOrders[get().locale];
    const cancelledJob = res.job ?? job;
    if (cancelledJob.kind === 'workflow') {
      const summary = res.job?.cancelledSummary;
      if (summary) {
        const { cancelledQueued, stoppedDispatched } = summary;
        if (stoppedDispatched === 0) {
          get().pushToast(
            cancelledQueued > 0
              ? copy.workflowCancelledQueuedToast
              : copy.workflowCancelledNoChargeToast,
            'info',
          );
        } else if (cancelledQueued > 0) {
          get().pushToast(copy.workflowCancelledMixedToast(cancelledQueued, stoppedDispatched), 'warning');
          void get().refreshProjects();
        } else {
          get().pushToast(copy.workflowCancelledDispatchedToast(stoppedDispatched), 'warning');
          void get().refreshProjects();
        }
        return;
      }
    }
    const task = res.job?.videoTask;
    if (wasQueued && !res.job?.videoDispatch && !task) {
      get().pushToast(copy.queuedCancelledToast, 'info');
    } else if (res.job?.videoDispatch?.status === 'stopped') {
      get().pushToast(copy.stoppedDuringSubmit(res.job.videoDispatch.workspaceId || copy.original), 'warning');
    } else if (task) {
      get().pushToast(copy.stoppedToast(task.workspaceId || copy.original), 'warning');
      void get().refreshProjects();
    } else {
      get().pushToast(get().locale === 'zh-CN' ? '已取消任务' : 'Job cancelled', 'info');
    }
  } catch (err) {
    get().pushToast(err instanceof Error ? err.message : 'Failed to cancel job', 'error');
  }
}

// Refresh and Run From Here expand a selection implicitly. Keep deliberate
// node selections exact, but flag additional branches before these shortcuts.
function confirmOtherBranches(state: AppState, canvas: CanvasDocument, ids: string[]) {
  const branches = getDirectorBranches(canvas.nodes, canvas.edges);
  if (!branches) return true;
  const count = ids.filter(id => branches.other.has(id)).length;
  return !count || state.requestConfirmation(getTranslations(state.locale).app.runOtherBranches(count));
}

export async function runExpandedWorkflow(ctx: WorkflowActionContext, canvas: CanvasDocument, nodeId?: string) {
  const state = ctx.store.getState();
  const ids = nodeId === undefined ? getStaleNodeIds(canvas.nodes) : findDownstreamNodeIds(canvas.edges, [nodeId]);
  if (nodeId === undefined && !ids.length) {
    state.pushToast(getTranslations(state.locale).app.noStaleNodes, 'info');
    return;
  }
  if (await confirmOtherBranches(state, canvas, ids) && ctx.stillOnCanvas(canvas)) {
    await ctx.store.getState().runWorkflow({ nodeIds: nodeId === undefined ? ids : [nodeId, ...ids] });
  }
}

/**
 * Billing-safe batch retry for unresolved failed nodes on the active canvas (OPEND-8766):
 * - Pre-filters invalid/incomplete nodes so 1 misconfigured node does not block retrying other valid failed nodes.
 * - Routes pure `editor` failures concurrently through 0-credit stitch without blocking on the 10-min poll loop.
 * - Routes billable nodes through `runNode` (1 node) or `runWorkflow({ nodeIds })` (2+ nodes) so cloud quote
 *   confirmation is ALWAYS enforced and never bypassed.
 */
export async function retryFailedNodes(
  ctx: WorkflowActionContext,
  explicitNodeIds?: readonly string[],
): Promise<void> {
  const get = ctx.store.getState;
  const state = get();
  const canvas = state.getActiveCanvas();
  if (!canvas || ctx.signal.aborted) return;

  const cloudMode = isCloud();
  const workspaceReadOnly = isCloudWorkspaceReadOnly(state.accountStatus);
  if (workspaceReadOnly) return;

  const tqCopy = getTaskQueueCopy(state.locale);
  const projection = projectCanvasTaskState({
    projectId: canvas.projectId,
    canvasId: canvas.id,
    canvas,
    jobs: state.jobs,
    locale: state.locale,
    workspaceReadOnly,
    isCloudMode: cloudMode,
    canRunDirector: cloudEnabled('CanvasDirector'),
  });

  const filteredProjection =
    explicitNodeIds && explicitNodeIds.length > 0
      ? {
          ...projection,
          unresolvedFailures: projection.unresolvedFailures.filter((f) =>
            explicitNodeIds.includes(f.nodeId),
          ),
        }
      : projection;

  const batch = collectRetryableFailedNodeIds(filteredProjection, canvas);
  if (batch.allIds.length === 0) {
    state.pushToast(tqCopy.noRetryableFailures, 'warning');
    return;
  }

  const { validateCanvasNodeInputs } = await import('./runPreflight');
  if (ctx.signal.aborted || !ctx.stillOnCanvas(canvas)) return;
  const latest = get();
  const latestCanvas = latest.getActiveCanvas();
  if (!latestCanvas || !ctx.stillOnCanvas(latestCanvas)) return;

  const nodeById = new Map(latestCanvas.nodes.map((n) => [n.id, n]));
  const mediaHealth = latest.canvasMediaHealth[canvasKey(latestCanvas.projectId, latestCanvas.id)];
  const entities = latest.getActiveProject()?.entities;

  const validBillableIds: string[] = [];
  const validEditorIds: string[] = [];
  type ValidationIssue = NonNullable<ReturnType<typeof validateCanvasNodeInputs>>;
  const invalidNodes: Array<{ nodeId: string; code: ValidationIssue['code']; message: string }> = [];

  for (const nodeId of batch.billableIds) {
    const node = nodeById.get(nodeId);
    if (!node) continue;
    const issue = validateCanvasNodeInputs(latestCanvas, node, {
      locale: latest.locale,
      entities,
      models: latest.models,
      mediaHealth,
    });
    if (issue && issue.code !== 'image_reference_model_conflict') {
      invalidNodes.push({ nodeId, code: issue.code, message: issue.message });
      continue;
    }
    validBillableIds.push(nodeId);
  }

  for (const editorId of batch.editorIds) {
    const node = nodeById.get(editorId);
    if (node && node.type === 'editor') {
      validEditorIds.push(editorId);
    }
  }

  const totalSkipped = invalidNodes.length + batch.skippedNonRetryableIds.length;
  const validIds = [...validBillableIds, ...validEditorIds];

  if (validIds.length === 0) {
    const firstInvalid = invalidNodes[0];
    if (firstInvalid) {
      if (runInputTarget(firstInvalid.code)) {
        ctx.store.setState({
          focusNodeId: firstInvalid.nodeId,
          runInputFocus: { canvas: latestCanvas, nodeId: firstInvalid.nodeId, code: firstInvalid.code },
        });
      }
      latest.pushToast(firstInvalid.message, 'warning');
    } else {
      latest.pushToast(tqCopy.noRetryableFailures, 'warning');
    }
    return;
  }

  if (totalSkipped > 0) {
    latest.pushToast(tqCopy.partialRetrySkipped(totalSkipped), 'warning');
  }

  // Pure 0-credit editor failure(s): fire concurrently without blocking the UI button on a 10-min stitch poll.
  if (validBillableIds.length === 0 && validEditorIds.length >= 1) {
    for (const editorId of validEditorIds) {
      void runNode(ctx, editorId);
    }
    return;
  }

  if (validIds.length === 1) {
    await runNode(ctx, validIds[0]!);
    return;
  }

  await runWorkflow(ctx, { nodeIds: validIds });
}
