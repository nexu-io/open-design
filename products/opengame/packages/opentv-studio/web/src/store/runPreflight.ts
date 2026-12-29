import type { StoreApi } from 'zustand';
import type { NodeValidationReasonCode } from '@shared/node-validation';
import type { RunConfirmation } from '@shared/run-review';
import type { CanvasDocument, CanvasNode } from '@shared/types';
import { isLocalCodingAgentModel } from '@shared/local-agent-models';
import {
  confirmVideoSettings,
  evaluateCanvasNodeAvailability,
  videoSettingChanges,
  type NodeModelAvailability,
} from '../components/canvas/nodeModelAvailability';
import type { selectTextModels as SelectTextModelsFn } from '../platform/models';
import type { ExpectedVideoSpecs, WorkflowScope } from '@shared/workflow-scope';
import type { AppState } from './useAppStore';
import { ApiError, type api } from '../api/client';
import { pendingOrderNotice, videoOrders } from '../i18n/video-orders';

// Load the checks together on the first run, before validating the active canvas.
export { applyNodeOverrides, validateCanvasNodeInputs, workflowInputIssues } from '@shared/node-validation';
export { parseWorkflowScope } from '@shared/workflow-scope';
export { unchangedOutput } from './unchangedOutput';
export { classifyNodeError } from '../utils/monetization';
export { reviewRow } from '@shared/run-review';
export { needsProviderSetupForNode, needsProviderSetupForWorkflow, setupProvider } from '../utils/providerReadiness';
export { confirmVideoSettings };

export async function evaluateNodesForRun(
  store: StoreApi<AppState>,
  canvas: CanvasDocument | undefined,
  nodes: readonly CanvasNode[],
  selectTextModels: typeof SelectTextModelsFn,
  plannedNodeIds?: ReadonlySet<string>,
): Promise<Array<{ node: CanvasNode; availability: NodeModelAvailability }>> {
  const initial = store.getState();
  if (
    initial.allLocalAgents.length === 0 &&
    initial.localAgents.length === 0 &&
    nodes.some((n) => isLocalCodingAgentModel(n.data.model, n.data.providerId))
  ) {
    await initial.refreshAgents().catch(() => {});
  }
  const {
    models,
    providers,
    accountStatus,
    standalone,
    modelsLoaded,
    modelsStatus,
    modelWarnings,
    userSettings,
    modelDefaults: hostDefaults,
    locale,
    localAgents,
    allLocalAgents,
  } = store.getState();
  const discoveredAgents = allLocalAgents.length > 0 ? allLocalAgents : localAgents;
  const textSelection = selectTextModels(
    models,
    providers,
    Boolean(accountStatus?.signedIn),
    userSettings.defaultModels?.text,
    undefined,
    undefined,
    { native: true, hostDefaults: standalone ? undefined : hostDefaults },
  );
  return nodes.map((node) => ({
    node,
    availability: evaluateCanvasNodeAvailability({
      forExecution: true,
      node,
      canvas,
      plannedNodeIds,
      preferredVideoModelId: userSettings.defaultModels?.video,
      models,
      textModels: textSelection.textModels,
      selectedTextModelId: textSelection.selectedModelId,
      providers,
      localAgents: discoveredAgents,
      accountStatus,
      standalone,
      modelsLoaded,
      modelsStatus,
      modelWarnings,
      isZh: locale === 'zh-CN',
    }),
  }));
}

export function videoOrderChecks(
  store: StoreApi<AppState>,
  refreshRemoteCanvas: (projectId: string, canvasId: string) => void,
) {
  function handlePendingVideo(err: unknown, projectId: string, canvasId: string) {
    if (!(err instanceof ApiError)) return false;
    const detail = err.body as {
      code?: string; taskId?: string; timedOut?: boolean | 'needs_reconciliation'; inputsChanged?: boolean;
    } | undefined;
    if (detail?.code !== 'video_pending') return false;
    const state = store.getState();
    const copy = videoOrders[state.locale];
    refreshRemoteCanvas(projectId, canvasId);
    void state.refreshProjects();
    // The video node offers to check the original order or confirm one new order.
    state.pushToast(detail.inputsChanged ? copy.switchedPending(detail.taskId ?? '')
      : `${pendingOrderNotice(copy, detail.timedOut)} ${detail.taskId}`, 'warning');
    return true;
  }

  function regenerationWarning(canvasId: string, targets: CanvasNode[]) {
    const state = store.getState();
    const outstanding = state.getActiveProject()?.videoOrders?.some(order =>
      order.canvasId === canvasId && !order.supersededBy && (order.status === 'succeeded' || order.status === 'pending') &&
      targets.some(node => node.type === 'video' && node.id === order.nodeId));
    return outstanding ? videoOrders[state.locale].regenerate : undefined;
  }

  function confirmVideoRegeneration(canvasId: string, targets: CanvasNode[]) {
    const warning = regenerationWarning(canvasId, targets);
    return !warning || store.getState().requestConfirmation(warning);
  }

  function confirmNewOrder(taskId: string, saved: boolean) {
    return store.getState().requestConfirmation(videoOrders[store.getState().locale].confirmNew(taskId, saved));
  }

  return { handlePendingVideo, regenerationWarning, confirmVideoRegeneration, confirmNewOrder };
}

export interface RunInputFocus {
  canvas: CanvasDocument;
  nodeId: string;
  code: NodeValidationReasonCode;
}

export interface WorkflowErrors {
  canvas: CanvasDocument;
  issues: { nodeId: string; message: string; code?: NodeValidationReasonCode }[];
  numbers: Map<string, number>;
  index: number;
}

export function showWorkflowErrors(store: StoreApi<AppState>, canvas: CanvasDocument, issues: WorkflowErrors['issues']) {
  const invalid = new Set(issues.map(issue => issue.nodeId));
  const numbers = new Map<string, number>();
  canvas.nodes.forEach((node, index) => {
    if (invalid.has(node.id)) numbers.set(node.id, index + 1);
  });
  store.setState({ runInputFocus: undefined, workflowErrors: { canvas, issues, numbers, index: 0 }, focusNodeId: issues[0].nodeId });
}

interface ReviewContext {
  reviewRun: typeof api.reviewRun;
  store: StoreApi<AppState>;
  signal: AbortSignal;
  stillOnCanvas: (doc: CanvasDocument) => boolean;
  regenerationWarning: (canvasId: string, targets: CanvasNode[]) => string | undefined;
}

export async function reviewBeforeRun(
  { reviewRun, store, signal, stillOnCanvas, regenerationWarning }: ReviewContext,
  specs: ExpectedVideoSpecs,
  doc: CanvasDocument,
  scope: WorkflowScope,
  revision: string,
) {
  const initial = store.getState();
  const zh = initial.locale === 'zh-CN';
  const current = () => stillOnCanvas(doc) &&
    store.getState().accountStatus?.accountScope === initial.accountStatus?.accountScope &&
    store.getState().models === initial.models;
  try {
    const review = await reviewRun(doc.projectId, doc.id, scope, revision);
    if (!current() || !review.rows.some(row => row.state === 'blocked')) {
      initial.pushToast(zh ? '画布或模型已变化，请重新检查。' : 'Canvas or models changed. Check again.', 'warning');
      return;
    }
    // Fold automatic adjustments for unpinned models and existing order warnings
    // into this one review. Reused shots do not submit a new request.
    const states = new Map(review.rows.map(row => [row.id, row.state]));
    const targets = doc.nodes.filter(n => states.has(n.id) && states.get(n.id) !== 'reuse');
    const notices = videoSettingChanges(targets.filter(n => states.get(n.id) === 'run'), specs);
    const warning = regenerationWarning(doc.id, targets);
    if (warning) notices.push(warning);
    store.getState().runReview?.finish();
    const confirmation = await new Promise<RunConfirmation | undefined>(resolve => {
      const cancel = () => finish();
      const finish = (value?: RunConfirmation) => {
        signal.removeEventListener('abort', cancel);
        if (store.getState().runReview?.finish === finish) store.setState({ runReview: undefined });
        resolve(value);
      };
      signal.addEventListener('abort', cancel, { once: true });
      store.setState({ runReview: { review, notices, finish } });
    });
    if (!confirmation) return;
    if (current()) {
      for (const row of review.rows) {
        const selected = row.choices[confirmation.selections[row.id]];
        if (row.reason === 'spec' && selected && specs[row.id]) {
          const prior = specs[row.id];
          specs[row.id] = {
            durationSec: selected.durationSec ?? prior.durationSec,
            resolution: selected.resolution ?? prior.resolution,
          };
        }
      }
      return confirmation;
    }
    initial.pushToast(zh ? '画布或模型已变化，请重新检查。' : 'Canvas or models changed. Check again.', 'warning');
  } catch (err) {
    initial.pushToast(err instanceof Error ? err.message : zh ? '请重新检查画布。' : 'Check the canvas again.', 'error');
  }
}
