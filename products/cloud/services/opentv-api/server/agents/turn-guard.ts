import { actionBlockMessage, type ActionBlockReason } from '../../../../packages/opentv-shared/agent-action.ts';
import { randomUUID } from 'node:crypto';
import type { AgentCanvasReceipt, CanvasDocument, AgentExecutionMode, AgentExplicitSettings, AgentSession, WorkflowJob } from '../../../../packages/opentv-shared/types.ts';
import { parseWorkflowScope } from '../../../../packages/opentv-shared/workflow-scope.ts';
import { CanvasRevisionConflictError, computeCanvasRevision, type ProjectStore } from '../projects/store.ts';
import type { RequestTrackingContext } from '../tracking.ts';
import type { RunNodeOptions } from '../workflows/executor.ts';
import { TurnProgress } from './turn-progress.ts';

const TRANSIENT_EXECUTION_DATA_KEYS = new Set([
  'status',
  'lastJobId',
  'lastDurationMs',
  'errorMessage',
  'errorCode',
  'stale',
  'staleReason',
  'staleSince',
]);

export function computeStructuralCanvasRevision(
  canvas: Pick<CanvasDocument, 'id' | 'projectId' | 'name' | 'nodes' | 'edges' | 'consistencyLock'>,
): string {
  return computeCanvasRevision({
    id: canvas.id,
    projectId: canvas.projectId,
    name: canvas.name,
    consistencyLock: canvas.consistencyLock,
    edges: canvas.edges,
    nodes: canvas.nodes.map((node) => {
      const cleanedData: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node.data ?? {})) {
        if (!TRANSIENT_EXECUTION_DATA_KEYS.has(k)) cleanedData[k] = v;
      }
      return { ...node, data: cleanedData as CanvasDocument['nodes'][number]['data'] };
    }),
  });
}

interface TurnBinding {
  videoVersions?: number;
  projectId: string;
  canvasId: string;
  revision: string;
  structuralRevision?: string;
  mode: AgentExecutionMode;
  executionScope?: AgentExplicitSettings['executionScope'];
  selectedNodeIds: string[];
  initialNodeIds: string[];
  requiredProviderIds: Partial<Record<'image' | 'video' | 'audio', string>>;
}

const readTools = new Set([
  'list_models', 'get_canvas', 'get_node', 'list_assets', 'list_templates', 'get_job', 'list_jobs',
  'get_project_snapshot', 'read_canvas_file', 'list_project_files', 'update_plan',
  'inspect_media', 'doctor', 'account_status', 'list_projects', 'list_canvases', 'read_tool_result',
  'interactive_list', 'interactive_get', 'interactive_validate', 'interactive_simulate',
]);
export const canvasWrites: ReadonlySet<string> = new Set([
  'create_canvas_node', 'add_node', 'update_canvas_node', 'update_node', 'delete_node',
  'connect_nodes', 'disconnect_nodes', 'batch_build_workflow', 'run_node', 'run_workflow',
  'stage_update', 'import_asset', 'extract_entities',
]);
const executeTools = new Set([
  'run_node', 'run_workflow', 'stitch_video_clips', 'stitch_video', 'cancel_job', 'extract_entities', 'build_3d_sculta',
  'render_3d_views', 'local_h3_status',
]);

function canvasChanges(before: CanvasDocument, after: CanvasDocument): AgentCanvasReceipt {
  const old = new Map(before.nodes.map(node => [node.id, node]));
  const current = new Set(after.nodes.map(node => node.id));
  const oldEdges = new Set(before.edges.map(edge => edge.id));
  const edges = new Set(after.edges.map(edge => edge.id));
  return {
    kind: 'edited', name: after.name, canvasId: after.id, revision: after.revision!,
    changes: {
      added: after.nodes.filter(node => !old.has(node.id)).map(node => node.id),
      updated: after.nodes.filter(node => old.has(node.id) && JSON.stringify(old.get(node.id)) !== JSON.stringify(node)).map(node => node.id),
      deleted: before.nodes.filter(node => !current.has(node.id)).map(node => node.id),
      connected: [...edges].filter(id => !oldEdges.has(id)),
      disconnected: [...oldEdges].filter(id => !edges.has(id)),
    },
  };
}

// One object per live Studio turn. Never accept scope, task identity or a new
// baseline revision from tool arguments, chat history or the host's MCP session.
export class TurnGuard {
  readonly binding: TurnBinding;
  readonly taskId = randomUUID();
  readonly progress: TurnProgress;
  trackingContext?: RequestTrackingContext;
  chatId?: string;
  turnId?: string;
  private writing?: { kind: 'stage' | 'tool'; done: PromiseWithResolvers<void> };
  private canvasGuidance?: string;
  private selectedWorkflow = false;
  private readonly videos: NonNullable<RunNodeOptions['videoRuns']> = new Map();
  private readonly onReceipt?: (receipt: AgentCanvasReceipt) => void;
  private beforeEdit?: CanvasDocument;
  get writesClosed() { return Boolean(this.canvasGuidance); }
  private executed = new Set<string>();
  private readonly committedFrom = new Set<string>();
  private readonly transientRevisions = new Set<string>();
  private readonly workflowIds = new Set<string>();
  private structuralRevision?: string;

  readonly checkLogin?: () => Promise<void>;

  constructor(
    binding: TurnBinding, turn: string, checkLogin?: () => Promise<void>,
    onReceipt?: (receipt: AgentCanvasReceipt) => void,
  ) {
    this.checkLogin = checkLogin;
    this.onReceipt = onReceipt;
    this.binding = binding;
    this.structuralRevision = binding.structuralRevision;
    this.progress = new TurnProgress(turn);
  }

  acceptTransientDrift(canvas: CanvasDocument): boolean {
    const b = this.binding;
    if (!canvas.revision || canvas.revision === b.revision) return false;
    if (!this.structuralRevision) return false;
    if (computeStructuralCanvasRevision(canvas) !== this.structuralRevision) return false;
    this.transientRevisions.add(b.revision);
    this.recordCommit(canvas.revision, canvas);
    return true;
  }

  hasPendingWrite() {
    return !!this.writing;
  }

  // A queued dock send can arrive while a tool is building an asset against
  // a captured revision. Finish that write before consuming the seed, and
  // hold subsequent tools until this write has advanced the same chain.
  async consumeStagePrompt(store: ProjectStore, canvas: CanvasDocument, nodeId: string, prompt: string) {
    const b = this.binding;
    if (canvas.projectId !== b.projectId || canvas.id !== b.canvasId || !canvas.revision) return;
    while (this.writing) await this.writing.done.promise;
    this.writing = { kind: 'stage', done: Promise.withResolvers<void>() };
    try {
      if (canvas.revision !== b.revision) {
        if (!this.committedFrom.has(canvas.revision)) return;
        canvas = await store.getCanvas(b.projectId, b.canvasId);
      }
      const node = canvas.nodes.find(n => n.id === nodeId);
      if (canvas.revision !== b.revision || node?.type !== 'stage3d' || node.data.prompt !== prompt) return;
      const saved = await store.updateNode(b.projectId, b.canvasId, nodeId,
        { data: { prompt: '' } }, { expectedRevision: b.revision });
      this.recordCommit(saved.canvas.revision, saved.canvas);
      return saved.canvas;
    } finally {
      this.writing.done.resolve();
      this.writing = undefined;
    }
  }

  private recordCommit(revision?: string, canvas?: CanvasDocument) {
    if (canvas) {
      this.structuralRevision = computeStructuralCanvasRevision(canvas);
    }
    if (!revision || revision === this.binding.revision) return;
    this.committedFrom.add(this.binding.revision);
    this.binding.revision = revision;
  }

  // A queued request may have observed any step in this turn's chain of
  // successful writes. Never move a baseline to a revision merely read back.
  advanceQueue(session: Pick<AgentSession, 'projectId' | 'queuedMessages'>) {
    if (!this.committedFrom.size || session.projectId !== this.binding.projectId) return;
    for (const item of session.queuedMessages ?? []) {
      if (item.canvasId === this.binding.canvasId && item.expectedRevision && this.committedFrom.has(item.expectedRevision)) {
        item.expectedRevision = this.binding.revision;
      }
    }
  }

  canAccessJob(job: WorkflowJob): boolean {
    const b = this.binding;
    if (job.projectId !== b.projectId || job.canvasId !== b.canvasId) return false;
    if (b.executionScope !== 'selected') return true;
    return job.kind === 'workflow' ? this.workflowIds.has(job.id)
      : Boolean(job.nodeId && b.selectedNodeIds.includes(job.nodeId));
  }

  private versionLimit(nodeId: string) {
    return this.binding.selectedNodeIds.includes(nodeId) ? this.binding.videoVersions ?? 1 : 1;
  }

  executionOptions(nodeId?: string) {
    const b = this.binding;
    const completed = nodeId ? this.videos.get(nodeId)?.count ?? 0 : 0;
    const operation = nodeId && completed > 0 && completed < this.versionLimit(nodeId)
      ? this.taskId + '/' + (completed + 1) : this.taskId;
    return {
      guarded: true,
      videoRuns: nodeId ? this.videos : undefined,
      videoVersionLimit: nodeId ? this.versionLimit(nodeId) : undefined,
      checkLogin: this.checkLogin,
      onRejected: (revision: string, canvas?: CanvasDocument) => this.recordCommit(revision, canvas),
      expectedRevision: b.revision,
      idempotencyKey: nodeId ? operation + ':' + nodeId : this.taskId,
      authorizedNodeIds: b.executionScope === 'selected' || (nodeId === undefined && this.selectedWorkflow)
        ? b.selectedNodeIds : undefined,
      // runWorkflow returns only at completion. Bind the executor-created ID
      // immediately so the same turn can inspect or cancel a running workflow.
      onWorkflowStarted: nodeId ? undefined : (id: string) => { this.workflowIds.add(id); },
      requiredProviderIds: b.requiredProviderIds,
    };
  }

  blockReason?: ActionBlockReason;

  // Check before showing an approval, and again inside the serialized write.
  workflowIssue(args: Record<string, unknown>, selectedOnly = false): 'scope' | 'selection' | { retry: string } | undefined {
    const b = this.binding;
    if (args.canvasId !== undefined && args.canvasId !== b.canvasId) {
      return { retry: this.canvasGuidance ?? 'Use the canvas bound to this turn.' };
    }
    // Keep the current user's selected-run restriction for retries and the serialized invocation.
    this.selectedWorkflow ||= selectedOnly;
    const restricted = this.selectedWorkflow || b.executionScope === 'selected';
    const selectedTargets = () => ({
      retry: `Workflow blocked. Omit all and pass non-empty, unique nodeIds from ${JSON.stringify(b.selectedNodeIds)} only.`,
    });
    let scope;
    try {
      scope = parseWorkflowScope(args);
    } catch {
      if (restricted && b.selectedNodeIds.length) return selectedTargets();
      return { retry: b.executionScope === 'all'
        ? 'Pass non-empty, unique nodeIds or all:true, never both.'
        : 'Pass non-empty, unique nodeIds for the requested nodes. Do not pass all.' };
    }
    if (restricted) {
      if (!b.selectedNodeIds.length) return 'selection';
      if ('all' in scope || scope.nodeIds.some(id => !b.selectedNodeIds.includes(id))) return selectedTargets();
    }
    if ('all' in scope) return b.executionScope === 'all' ? undefined : 'scope';
    const next = new Set([...this.executed, ...scope.nodeIds]);
    if (this.requiresWholeCanvas(next)) return 'scope';
  }

  private requiresWholeCanvas(next: Set<string>) {
    const b = this.binding;
    if (b.executionScope || b.initialNodeIds.length <= 1 || !b.initialNodeIds.every(id => next.has(id))) return false;
    return !this.selectedWorkflow || [...next].some(id => !b.selectedNodeIds.includes(id));
  }

  async invoke<T>(
    store: ProjectStore, name: string, args: Record<string, unknown>, run: () => Promise<T>,
    getJob?: (id: string) => WorkflowJob | undefined,
  ): Promise<T> {
    const b = this.binding;
    if ((args.projectId !== undefined && args.projectId !== b.projectId)
      || (args.canvasId !== undefined && args.canvasId !== b.canvasId)) {
      throw new Error(this.canvasGuidance ?? 'Tool target differs from the project or canvas bound to this turn.');
    }
    if (this.canvasGuidance && (!readTools.has(name) || name === 'update_plan')) throw new Error(this.canvasGuidance);
    if (!b.canvasId || !b.projectId || !b.revision) throw new Error('Missing Studio project, canvas or revision binding.');
    if (name === 'cancel_job' || name === 'get_job') {
      const job = getJob?.(String(args.jobId));
      if (!job || !this.canAccessJob(job)) {
        throw new Error('Job is outside this turn.');
      }
    }
    if (readTools.has(name)) {
      await this.checkLogin?.();
      return run();
    }
    if (b.mode === 'plan' || (b.mode === 'canvas-only' && executeTools.has(name))) {
      throw new Error('Tool disabled in ' + b.mode + ' mode: ' + name);
    }
    if (name === 'run_workflow') {
      const issue = this.workflowIssue(args);
      if (issue) throw new Error(typeof issue === 'string' ? actionBlockMessage(issue) : issue.retry);
    }
    if (b.executionScope === 'selected' && name !== 'run_workflow' && name !== 'cancel_job') {
      const target = name === 'import_asset' && !args.createNode ? args.attachToNodeId : args.nodeId;
      if (!['import_asset', 'stage_update', 'update_canvas_node', 'update_node', 'run_node', 'delete_node'].includes(name)
        || typeof target !== 'string' || !b.selectedNodeIds.includes(target)) {
        throw new Error('Only the explicitly authorized nodes may be changed or executed.');
      }
    }
    if (name === 'create_project' || (name === 'open_project' && args.rootDir)) {
      throw new Error('A Studio turn is bound to one canvas. Create or switch canvases in Studio first.');
    }
    if (name === 'cancel_job') {
      await this.checkLogin?.();
      return run();
    }
    while (this.writing?.kind === 'stage') await this.writing.done.promise;
    await this.checkLogin?.();
    // Another tool can finish creating a canvas while the login check is pending.
    if (this.canvasGuidance) throw new Error(this.canvasGuidance);
    if (this.writing) throw new Error('A write is in progress. Check its result before continuing.');
    this.writing = { kind: 'tool', done: Promise.withResolvers<void>() };
    try {
      const canvas = await store.getCanvas(b.projectId, b.canvasId);
      if (canvas.revision !== b.revision) {
        if (!this.acceptTransientDrift(canvas)) {
          throw new CanvasRevisionConflictError(b.revision, canvas.revision ?? '');
        }
      } else if (!this.structuralRevision) {
        this.structuralRevision = computeStructuralCanvasRevision(canvas);
      }
      // A brand-new workflow may name every node it just built. Covering all
      // pre-existing nodes (including across several tool calls) needs a choice.
      const next = new Set(this.executed);
      if (name === 'run_node' && typeof args.nodeId === 'string') next.add(args.nodeId);
      if (name === 'run_workflow' && Array.isArray(args.nodeIds)) for (const id of args.nodeIds) next.add(id);
      if (this.requiresWholeCanvas(next)) {
        throw new Error('Select whole-canvas permission before running every existing node.');
      }
      if (name === 'batch_build_workflow' && args.replaceExisting && canvas.nodes.length && b.executionScope !== 'all') {
        throw new Error('Replacing a non-empty graph requires explicit whole-canvas permission.');
      }
      if (
        args.expectedRevision !== undefined &&
        args.expectedRevision !== b.revision &&
        !this.transientRevisions.has(String(args.expectedRevision))
      ) {
        throw new CanvasRevisionConflictError(String(args.expectedRevision), b.revision);
      }
      const result = await run();
      const output = result as { canvasId?: string; canvasRevision?: string; name?: string; canvas?: CanvasDocument };
      if (name === 'instantiate_template' || name === 'create_canvas') {
        const created = output.canvasId ?? output.canvas?.id;
        this.canvasGuidance = `Switch to ${created ?? 'the new canvas'} in Studio to edit it. This turn has no further write or run permission.`;
        const revision = output.canvasRevision ?? output.canvas?.revision;
        if (!created || !revision || created === b.canvasId) throw new Error('Missing new canvas receipt. Read the project before continuing.');
        this.onReceipt?.({ kind: 'created', canvasId: created, name: output.name ?? output.canvas?.name ?? created, revision });
        return { ...result, canvasGuidance: this.canvasGuidance };
      }
      // Advance only from the version actually returned by our own committed write.
      if (name === 'run_node' || name === 'run_workflow') this.executed = next;
      if (name === 'open_project') return result;
      const revision = output?.canvasRevision ?? output?.canvas?.revision;
      if (revision && revision !== b.revision) {
        const after = output.canvas ?? await store.getCanvas(b.projectId, b.canvasId).catch(() => undefined);
        this.recordCommit(revision, after?.id === b.canvasId && after.revision === revision ? after : undefined);
        if (this.onReceipt && canvasWrites.has(name) && !executeTools.has(name)) {
          // Report committed graph changes only. A later writer must never be credited to this turn.
          this.beforeEdit ??= canvas;
          if (after?.id === b.canvasId && after.revision === revision) this.onReceipt(canvasChanges(this.beforeEdit, after));
        }
      }
      return result;
    } finally {
      this.writing.done.resolve();
      this.writing = undefined;
    }
  }
}
