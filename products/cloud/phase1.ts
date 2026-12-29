import { dispatchGameTool, gameProjectsFor } from './game-projects.ts';
import { ToolInputError } from './shared/tool-input-error.ts';
import { toolFailureFields, type McpCallerSurface } from './tracking/tool-fields.ts';
import { projectArchive } from './project-archive.ts';
import { isFontFilePath } from './shared/import-font.ts';
import { publicToolName, legacyToolName, publicToolResult } from './shared/public-names.mjs';
import { requireNativeRuntime } from './scripts/npm-runtime.mjs';
import { isStaticImageOrGlbFilename } from './gateway/asset-probe.ts';
import { recordDiagnostic } from './scripts/diagnostics.mjs';
import { mediaUse, type McpChannel } from './gateway/media-use.ts';
import { assetOperation } from './gateway/asset-operations.ts';
import { assetManage, capabilityDiscover, capabilityRun, jobManage } from './gateway/capability-center.ts';
import { brandKitOperation } from './gateway/brand-kit-operation.ts';
import { brandKitsFor } from './gateway/brand-kits.ts';
import { AssetLibrary } from './gateway/asset-library.ts';
import { scenarioOperation, scenarioRunsFor } from './gateway/scenario-runs.ts';
import { contentBatchOperation, contentBatchesFor } from './gateway/content-batch.ts';
import { triggerOperation, triggersFor } from './gateway/triggers.ts';
import { webPublishOperation } from './gateway/web-publish-ops.ts';
import { createAutomationHost } from './gateway/automation-host.ts';
import { designProjectsFor, dispatchDesignTool } from './design-projects.ts';
import { MotionProjectService, motionPreviewHandoff } from './motion-projects.ts';
import { dispatchKernelTool, type KernelDispatchOptions } from './kernel-dispatcher.ts';
import { resolveIdempotencyScope, semanticIdempotencyHash, semanticOperationKeyForLegacyTool, sha256Canonical } from './shared/idempotency-key.ts';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { WorkspaceStore } from './workspace.ts';
import { templateCatalogFor } from './prism-templates.ts';
import { pluginRoot } from './hyperframes.ts';
import { explorePreview, templateLibraryPreview, providerSettingsPreview } from './shared/workspace-url.ts';
import { phase1Tools, validateInput, normalizeToolInput } from './shared/phase1-tools.ts';
import { atomicJson, jsonFile, ProjectVersions, recoverProjectTransactions } from './phase1-versions.ts';
import type { ContentVersion } from './phase1-versions.ts';
import { mapKernelPhase1Tracking, trackPhase1Result, trackingError, type OmTracking } from './shared/tracking.ts';
import type { HostContext } from './tracking/host.ts';
import { WorkRounds } from './inline-video.ts';

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export type Phase1Context = {
  origin: () => string;
  nativeUrl: (projectId: string) => string | undefined;
  openProject: (projectId: string) => Promise<void>;
  mutation: <T>(task: () => Promise<T>) => Promise<T>;
  cancel: (projectId: string, jobId: string) => Promise<unknown>;
  tracking?: OmTracking;
  budget3dCapUnits?: number;
};

export type Phase1CallOptions = {
  attributeEntry?: boolean;
  requireGameSelfTests?: boolean;
  readOnly?: boolean;
  channel?: 'gui' | 'mcp';
  mcpChannel?: McpChannel;
  callerSurface?: McpCallerSurface;
  emitUpgradeLinkResult?: boolean;
  signal?: AbortSignal;
  trackingContext?: string;
  budgetScopeId?: string;
  budget3dCapUnits?: number;
  preReserved3dSlot?: boolean;
  /** Server-owned launch authorization; unattended automation must not escalate it. */
  automationPaidRunApproved?: boolean;
};

/** Thin legacy contract over shared domain services (Game, Design, Motion, Capability Center). */
function resolveGameProvenanceEvent(
  name: string,
  args: any,
  result: any,
): { gameId: string; action: string } | null {
  const stringId = (value: unknown): string => (typeof value === 'string' && value.trim() ? value.trim() : '');
  const resultGameId = () => stringId(result?.id ?? result?.game?.id ?? result?.projectId);
  if (name === 'opendesign_project_write' && args?.studio === 'game') {
    if (args.action === 'create') {
      const id = resultGameId();
      return id ? { gameId: id, action: 'created' } : null;
    }
    if (args.action === 'duplicate') {
      const id = resultGameId();
      return id ? { gameId: id, action: 'remixed' } : null;
    }
    const id = stringId(args.projectId);
    if (!id) return null;
    if (args.action === 'update_meta') return { gameId: id, action: 'updated_meta' };
    if (args.action === 'set_status') return { gameId: id, action: 'status_updated' };
    return null;
  }
  if (name === 'opendesign_file_write' && args?.studio === 'game') {
    const id = stringId(args.projectId);
    return id ? { gameId: id, action: 'updated_files' } : null;
  }
  if (name === 'opendesign_studio_action' && args?.studio === 'game') {
    const id = stringId(args.projectId);
    if (!id) return null;
    if (args.action === 'capture_cover') return { gameId: id, action: 'cover_captured' };
    if (args.action === 'tune') return { gameId: id, action: 'tuned' };
    return null;
  }
  if (name === 'opendesign_verify' && args?.studio === 'game') {
    const id = stringId(args.projectId);
    if (!id) return null;
    if (args.verifier === 'validate') return { gameId: id, action: 'validated' };
    if (args.verifier === 'simulate') return { gameId: id, action: 'simulated' };
    if (args.verifier === 'playtest') return { gameId: id, action: 'playtested' };
    return null;
  }
  if (name === 'opendesign_publish' && args?.studio === 'game') {
    const id = stringId(args.projectId);
    return id ? { gameId: id, action: 'published' } : null;
  }
  if (name === 'opendesign_present' && args?.studio === 'game' && args?.target === 'artifact') {
    const id = stringId(args.projectId);
    return id ? { gameId: id, action: 'presented' } : null;
  }
  if (name === 'motion_game_create') {
    const id = resultGameId();
    return id ? { gameId: id, action: 'created' } : null;
  }
  if (name.startsWith('motion_game_')) {
    const id = stringId(args?.id ?? resultGameId());
    if (!id) return null;
    switch (name) {
      case 'motion_game_write_files': return { gameId: id, action: 'updated_files' };
      case 'motion_game_update_meta': return { gameId: id, action: 'updated_meta' };
      case 'motion_game_set_status': return { gameId: id, action: 'status_updated' };
      case 'motion_game_capture_cover': return { gameId: id, action: 'cover_captured' };
      case 'motion_game_validate': return { gameId: id, action: 'validated' };
      case 'motion_game_playtest': return { gameId: id, action: 'playtested' };
      case 'motion_game_simulate': return { gameId: id, action: 'simulated' };
      case 'motion_game_publish': return { gameId: id, action: 'published' };
      case 'motion_game_tune': return { gameId: id, action: 'tuned' };
      default: return null;
    }
  }
  return null;
}

function isExternalMcpGameCaller(
  host?: HostContext,
  options?: { channel?: 'gui' | 'mcp'; callerSurface?: McpCallerSurface },
): boolean {
  return options?.callerSurface === 'external_mcp'
    && options?.channel !== 'gui'
    && host?.mcp_client_name !== 'openmotion_super_agent';
}

export class Phase1Service {
  private tail: Promise<unknown> = Promise.resolve();
  private recovered = false;
  pending = 0;
  readonly restoreErrors = new Map<string, { requestId: string; message: string }>();
  readonly store: WorkspaceStore;
  readonly runtimeRoot: string;
  readonly context: Phase1Context;
  readonly motion: MotionProjectService;

  constructor(store: WorkspaceStore, runtimeRoot: string, context: Phase1Context) {
    this.store = store;
    this.runtimeRoot = runtimeRoot;
    this.context = context;
    this.motion = new MotionProjectService({
      store,
      runtimeRoot,
      origin: () => context.origin(),
      nativeUrl: projectId => context.nativeUrl(projectId),
      openProject: projectId => context.openProject(projectId),
      mutation: task => context.mutation(task),
      cancel: (projectId, jobId) => context.cancel(projectId, jobId),
      get tracking() { return context.tracking; },
      detail: (projectId, args) => this.detail(projectId, args),
      writeRequest: (name, args, task, host) => this.writeRequest(name, args, task, host),
    });
  }

  versions(projectId: string) {
    return new ProjectVersions(this.store.forProject(projectId), this.runtimeRoot, this.context.nativeUrl(projectId));
  }

  get workRounds() {
    return new WorkRounds(this.store, this.context.tracking);
  }

  /** Run a task through the serialized transaction queue with one-time crash recovery. */
  async runSerialized<T>(task: () => Promise<T>): Promise<T> {
    const run = async () => {
      if (!this.recovered) {
        await recoverProjectTransactions(this.store, this.runtimeRoot);
        this.recovered = true;
      }
      return task();
    };
    this.pending++;
    const result = this.tail.then(run, run).finally(() => { this.pending--; });
    this.tail = result.catch(() => {});
    return result;
  }

  /** Record external MCP provenance or Studio origin after a successful game tool call. */
  private async recordGameProvenance(
    name: string,
    args: any,
    result: any,
    host?: HostContext,
    options?: { channel?: 'gui' | 'mcp'; mcpChannel?: McpChannel; callerSurface?: McpCallerSurface; readOnly?: boolean },
  ): Promise<void> {
    if (options?.readOnly) return;
    const event = resolveGameProvenanceEvent(name, args, result);
    if (!event) return;
    const games = gameProjectsFor(this.store.directory, this.runtimeRoot);
    if (isExternalMcpGameCaller(host, options)) {
      await games.recordExternalMcpOrigin(event.gameId, {
        hostAgent: host?.host_agent ?? 'unknown',
        ...(host?.mcp_client_name ? { clientName: host.mcp_client_name } : {}),
        ...(host?.mcp_client_version ? { clientVersion: host.mcp_client_version } : {}),
        channel: options?.mcpChannel ?? 'mcp_stdio',
        lastAction: event.action,
        lastUpdatedAt: new Date().toISOString(),
      }).catch(() => {});
    } else if (event.action === 'created' || event.action === 'remixed') {
      await games.markStudioOrigin(event.gameId).catch(() => {});
    }
  }

  /** Parallel thin entry for OpenDesign Kernel v2 (15 O(1) tools) calling Domain Services directly. */
  async callKernel(name: string, args: any, host?: HostContext, options?: KernelDispatchOptions) {
    try {
      const effectiveBudgetCap = options?.budget3dCapUnits ?? this.context.budget3dCapUnits;
      const result = await dispatchKernelTool(this, name, args, {
        ...options,
        ...(effectiveBudgetCap !== undefined ? { budget3dCapUnits: effectiveBudgetCap } : {}),
        host,
      });
      await this.recordGameProvenance(name, args, result, host, options);
      const mapped = mapKernelPhase1Tracking(name, args, result);
      if (mapped) {
        if (mapped.name === 'motion_restore_version' && mapped.args?.projectId) {
          this.restoreErrors.delete(mapped.args.projectId);
        }
        trackPhase1Result(this.context.tracking, mapped.name, mapped.args, result, undefined, host);
      }
      return result;
    } catch (error) {
      let isMotionExportCancel = false;
      if (name === 'opendesign_job_write' && args?.action === 'cancel' && args?.studio !== 'motion' && typeof args?.jobId === 'string') {
        const maybeExport = await this.store.job(args.jobId).catch(() => null);
        isMotionExportCancel = Boolean(maybeExport);
      }
      const mapped = mapKernelPhase1Tracking(name, args, undefined, { isMotionExportCancel });
      if (mapped) {
        if (mapped.name === 'motion_restore_version' && errorText(error).startsWith('VERSION_NOT_RESTORABLE:') && mapped.args?.projectId) {
          this.restoreErrors.set(mapped.args.projectId, { requestId: mapped.args.requestId, message: errorText(error) });
        }
        trackPhase1Result(this.context.tracking, mapped.name, mapped.args, undefined, error, host);
        const workId = mapped.args?.workId;
        if (this.context.tracking && workId && mapped.name !== 'motion_export_cancel') {
          const work = await this.workRounds.get(mapped.args.projectId, workId).catch(() => null);
          this.context.tracking.track('host_run_failed', { run_id: workId, task_type: work?.mode ?? 'modify', error_code: trackingError(error), stage: name }, undefined, undefined, host);
          if (work?.state === 'failed') {
            this.context.tracking.track('host_state_changed', { run_id: workId, sequence: 2, state: 'failed', phase: name }, undefined, undefined, host);
          }
        }
      }
      await recordDiagnostic(this.store.directory, {
        kind: 'mcp_failure', tool: name, requestId: args?.requestId,
        projectId: args?.projectId, message: errorText(error), stack: error instanceof Error ? error.stack : undefined,
      });
      throw error;
    }
  }

  async call(name: string, args: any, host?: HostContext, options?: Phase1CallOptions) {
    const requestedName = publicToolName(name);
    name = legacyToolName(name);
    try {
      const result = await this.invoke(name, args, host, requestedName, options);
      await this.recordGameProvenance(name, args, result, host, options);
      if (name === 'motion_restore_version') this.restoreErrors.delete(args.projectId);
      trackPhase1Result(this.context.tracking, name, args, result, undefined, host);
      return publicToolResult(result);
    } catch (error) {
      if (name === 'motion_restore_version' && errorText(error).startsWith('VERSION_NOT_RESTORABLE:')) {
        this.restoreErrors.set(args.projectId, { requestId: args.requestId, message: errorText(error) });
      }
      trackPhase1Result(this.context.tracking, name, args, undefined, error, host);
      if (this.context.tracking && args?.workId && name !== 'motion_export_cancel') {
        const work = await this.workRounds.get(args.projectId, args.workId).catch(() => null);
        this.context.tracking.track('host_run_failed', { run_id: args.workId, task_type: work?.mode ?? 'modify', error_code: trackingError(error), stage: name }, undefined, undefined, host);
        if (work?.state === 'failed') {
          this.context.tracking.track('host_state_changed', { run_id: args.workId, sequence: 2, state: 'failed', phase: name }, undefined, undefined, host);
        }
      }
      await recordDiagnostic(this.store.directory, {
        kind: 'mcp_failure', tool: name, requestId: args?.requestId,
        projectId: args?.projectId, message: errorText(error), stack: error instanceof Error ? error.stack : undefined,
      });
      throw error;
    }
  }

  private async invoke(name: string, args: any, host?: HostContext, requestedName = publicToolName(name), options?: Phase1CallOptions) {
    const definition = phase1Tools.find(tool => tool.name === requestedName);
    if (!definition) throw new Error('MCP_TOOL_NOT_EXPOSED: ' + name);
    args = normalizeToolInput(definition.inputSchema, args);
    validateInput(definition.inputSchema, args);
    if (name === 'motion_open_preview' && args.entry !== undefined && args.target !== 'providers') {
      throw new ToolInputError('entry is only supported when target=providers', 'entry', 'invalid_combination');
    }
    if (name === 'motion_open_preview' && (args.target === 'explore' || args.target === 'templates' || args.target === 'providers')) {
      const allowed = args.target === 'providers' ? ['target', 'action', 'embedded', 'presentation', 'entry'] : ['target', 'action', 'embedded', 'presentation'];
      const unsupported = args.action && args.action !== 'open' ? 'action' : Object.keys(args).find(key => !allowed.includes(key));
      if (unsupported) throw new ToolInputError('workspace page opening does not accept project, session or version arguments', unsupported, 'invalid_combination');
      return args.target === 'providers'
        ? providerSettingsPreview(this.context.origin(), { ...args, attributeEntry: options?.attributeEntry })
        : args.target === 'explore'
          ? explorePreview(this.context.origin(), args)
          : templateLibraryPreview(this.context.origin(), args);
    }
    if (name === 'motion_list_templates') return templateCatalogFor(this.store.directory).index();
    if (name === 'motion_get_template') return templateCatalogFor(this.store.directory).detail(args.templateId);
    if (name === 'motion_list_skills') return templateCatalogFor(this.store.directory).skillIndex();
    if (name === 'motion_get_skill') return templateCatalogFor(this.store.directory).skillDetail(args.skillId);
    if (name === 'motion_get_project' && !args.projectId) return this.dispatch(name, args, host);
    // Read-only batch job waits must never hold the serialized project transaction queue while sleeping.
    if ((name === 'motion_assets' || name === 'motion_job_manage') && args.action === 'wait_all') {
      return this.dispatch(name, args, host, options?.channel ?? 'mcp', options?.mcpChannel ?? 'mcp_stdio', options?.emitUpgradeLinkResult ?? true, options?.signal);
    }
    // Automation owns its own resource locks and may invoke further Phase 1
    // tools. Do not hold the project transaction queue across those invocations.
    if (name === 'motion_assets' && (args.action === 'batch' || args.action === 'trigger')) {
      return this.dispatch(name, args, host, options?.channel ?? 'mcp', options?.mcpChannel ?? 'mcp_stdio', options?.emitUpgradeLinkResult ?? true, options?.signal, false, undefined, options?.readOnly, options?.automationPaidRunApproved);
    }
    return this.runSerialized(async () => {
      const effectiveBudgetCap = options?.budget3dCapUnits ?? this.context.budget3dCapUnits;
      const result = await this.dispatch(
        name,
        args,
        host,
        options?.channel ?? 'mcp',
        options?.mcpChannel ?? 'mcp_stdio',
        options?.emitUpgradeLinkResult ?? true,
        options?.signal,
        options?.requireGameSelfTests,
        {
          ...(options?.trackingContext ? { trackingContext: options.trackingContext } : {}),
          ...(options?.budgetScopeId ? { budgetScopeId: options.budgetScopeId } : {}),
          ...(effectiveBudgetCap !== undefined ? { budget3dCapUnits: effectiveBudgetCap } : {}),
          ...(options?.preReserved3dSlot !== undefined ? { preReserved3dSlot: options.preReserved3dSlot } : {}),
        },
        options?.readOnly,
      );
      if (name === 'motion_edit_project' || name === 'motion_restore_version') {
        const owner = this.store.projectCatalog().sessions!.find(session => session.artifacts.some(artifact => artifact.projectId === args.projectId))!;
        result.previewHandoff = motionPreviewHandoff(this.context.origin(), {
          projectId: args.projectId, sessionId: owner.id, revision: result.revision, versionId: result.version.versionId,
        }, args.presentation);
        if (args.workId && args.presentation !== 'now' && args.presentation !== 'background') {
          result.previewHandoff = {
            ...result.previewHandoff,
            state: 'deferred',
            hostActionRequired: false,
            nextAction: null,
            instructions: 'Production is still in progress. Keep the editor closed until the final authored video is complete and ready for preview. Then prepare and present the latest version with openmotion_open_preview; after MP4 export verification, use the host-native video preview first (Codex: one final-reply embed). Only if native preview is unavailable, use the discovered openmotion_show_video instead; never present the same export through both routes.',
          };
        }
      }
      return result;
    });
  }

  async writeRequest(name: string, args: any, task: (record: any) => Promise<any>, host?: HostContext) {
    if (!args.requestId) throw new ToolInputError('requestId is required', 'requestId', 'missing');
    const operationKey = semanticOperationKeyForLegacyTool(name, args);
    const scope = resolveIdempotencyScope(args.projectId, 'motion');
    const file = path.join(this.store.directory, 'phase1', 'requests', sha256Canonical(args.requestId) + '.json');
    const inputHash = semanticIdempotencyHash({ operationKey, scope, payload: args });
    const legacyInputHash = sha256Canonical({ name, args });
    const previous = await jsonFile<any>(file, null);
    if (previous) {
      const hashMatches = previous.inputHash === inputHash
        || (previous.hashVersion !== 2 && previous.inputHash === legacyInputHash);
      if (!hashMatches) throw new Error('REQUEST_ID_CONFLICT: 相同 requestId 不能使用不同输入');
      if (previous.state === 'completed') return { ...previous.result, ...(previous.result.job ? { job: await this.publicJob(previous.result.job.id) } : {}), replayed: true };
      if (previous.state === 'failed') {
        const { code, invalid_field, validation_rule } = previous.failure ?? {};
        throw Object.assign(new Error(previous.error), { code, invalid_field, validation_rule, ...(previous.applied === false ? { applied: false } : {}) });
      }
      if (operationKey === 'motion.work_round.complete_generation') {
        const work = await this.workRounds.get(args.projectId, args.workId);
        if (work.generation?.completionRequestId === args.requestId) {
          this.workRounds.emitGeneration(work);
          const result = { projectId: args.projectId, generation: work.generation };
          await atomicJson(file, { ...previous, state: 'completed', result });
          return result;
        }
      }
      if (operationKey === 'motion.work_round.begin' && previous.workId) {
        const project = await this.detail(args.projectId);
        const inlineWork = await this.workRounds.create(project, args.mode, previous.workId, args.generation !== false, host);
        const result = { projectId: project.projectId, sessionId: project.sessionId, authoringGuide: project.authoringGuide, inlineWork };
        await atomicJson(file, { ...previous, state: 'completed', result });
        return result;
      }
      // A lost reply must not turn into a second write or render.
      if (args.projectId) {
        const index = await this.versions(args.projectId).index();
        const version = index.versions.find(item => item.requestId === args.requestId);
        if (version) {
          const versions = this.versions(args.projectId);
          const result = { projectId: args.projectId, version: await versions.withHistory(history => versions.publicVersion(version, history)), revision: version.revision, recovered: true };
          if (args.workId) await this.workRounds.observed(name, args, result);
          await atomicJson(file, { ...previous, state: 'completed', result });
          return result;
        }
        for (const id of await readdir(path.join(this.store.directory, 'jobs')).catch(e => { if (e.code === 'ENOENT') return []; throw e; })) {
          const job = await this.store.job(id).catch(() => null);
          if (job?.requestId === args.requestId && job.projectId === args.projectId) {
            const result = { projectId: args.projectId, job: await this.publicJob(job.id), recovered: true };
            if (args.workId) await this.workRounds.observed(name, args, result);
            await atomicJson(file, { ...previous, state: 'completed', result });
            return result;
          }
        }
      }
      if (operationKey === 'motion.project.create' && this.store.projectCatalog().projects.some(project => project.id === previous.projectId)) {
        const project = await this.detail(previous.projectId);
        const result = { ...project, recovered: true };
        await atomicJson(file, { ...previous, state: 'completed', result });
        return result;
      }
      throw new Error('REQUEST_STATE_UNKNOWN: 原请求未确认终态，未重复执行；请查询项目或任务状态');
    }
    if (
      operationKey === 'motion.file.import_asset'
      && !args.items.every((item: any) => isFontFilePath(item.sourcePath) || isStaticImageOrGlbFilename(item.sourcePath))
    ) await requireNativeRuntime(pluginRoot, 'media');
    if (operationKey === 'motion.export.request') await requireNativeRuntime(pluginRoot, 'export');
    const record = {
      hashVersion: 2,
      operationKey,
      scope,
      inputHash,
      name,
      state: 'pending',
      projectId: operationKey === 'motion.project.create' ? crypto.randomUUID() : args.projectId,
      sessionId: args.sessionId ?? crypto.randomUUID(),
      createdAt: Date.now(),
      ...(operationKey === 'motion.work_round.begin' ? { workId: crypto.randomUUID() } : {}),
    };
    await atomicJson(file, record);
    let result;
    let workAccepted = false;
    const mutatesWork = operationKey === 'motion.file.write' || operationKey === 'motion.export.request';
    try {
      if (args.workId && mutatesWork) { await this.workRounds.writable(name, args); workAccepted = true; }
      result = await task(record);
      if (args.workId && mutatesWork) await this.workRounds.observed(name, args, result);
    } catch (error) {
      const rawCode = (error as any)?.code ?? (error instanceof Error ? /^([A-Z_]+)(?::|$)/.exec(error.message)?.[1] : '') ?? '';
      const code = rawCode || trackingError(error);
      const recoverableWorkError =
        operationKey === 'motion.file.write' && /^(VERSION_CONFLICT|INVALID_|DUPLICATE_FILE_PATH|CONFLICTING_FILE_PATHS|SOURCE_BATCH_TOO_LARGE|INVALID_FILE_TYPE_OR_RESERVED_PATH|INVALID_ASSET_PATH|PROJECT_VALIDATION_FAILED|PROJECT_TRASHED)$/.test(code)
        || operationKey === 'motion.export.request' && /^(VERSION_CONFLICT|INVALID_|REVIEW_)/.test(code);
      if (workAccepted && !recoverableWorkError) await this.workRounds.failed(args.projectId, args.workId, errorText(error));
      const { error_code, ...validation } = toolFailureFields(error);
      await atomicJson(file, {
        ...record,
        state: 'failed',
        error: errorText(error),
        ...((error as any)?.applied === false ? { applied: false } : {}),
        ...(error_code !== 'TOOL_FAILED' ? { failure: { code: error_code, ...validation } } : {}),
      });
      throw error;
    }
    await atomicJson(file, { ...record, state: 'completed', result });
    return result;
  }

  completeGeneration(args: any) { return this.motion.completeGeneration(args); }
  publicJob(jobId: string) { return this.motion.publicJob(jobId); }
  detail(projectId: string, args: any = {}) { return this.motion.detail(projectId, args); }
  previewDisplay(projectId: string, version: ContentVersion) { return this.motion.previewDisplay(projectId, version); }
  recordDisplay(args: any, detail: any, host?: HostContext) { return this.motion.recordDisplay(args, detail, host); }
  review(args: any, objectId?: string, host?: HostContext) { return this.motion.review(args, objectId, host); }
  importAssets(args: any, options?: { receiptName: string; reusePinnedContent: boolean }) { return this.motion.importAssets(args, options); }

  async dispatch(
    name: string,
    args: any,
    host?: HostContext,
    channel: 'gui' | 'mcp' = 'mcp',
    mcpChannel: McpChannel = 'mcp_stdio',
    emitUpgradeLinkResult = true,
    signal?: AbortSignal,
    requireGameSelfTests = false,
    budgetOptions?: { trackingContext?: string; budgetScopeId?: string; budget3dCapUnits?: number; preReserved3dSlot?: boolean },
    readOnly = false,
    automationPaidRunApproved = true,
  ): Promise<any> {
    if (name.startsWith('motion_game_')) return dispatchGameTool(name, args, this.store.directory, this.runtimeRoot, { requireSelfTests: requireGameSelfTests, ...(readOnly ? { persistVerification: false } : {}) });
    if (name === 'motion_design_catalog' || name === 'motion_design_project' || name === 'motion_design_edit' || name === 'motion_design_comments' || name === 'motion_design_verify') {
      return dispatchDesignTool(name, args, this.store.directory, this.context.origin(), ref => new AssetLibrary(this.store).resolve(ref), undefined, readOnly ? { persistVerification: false } : undefined);
    }
    if (name === 'motion_manage_project') return this.motion.manageProject(args);
    if (name === 'motion_project_archive') return this.motion.archiveProject(args);
    if (name === 'motion_assets') {
      if (args.action === 'brand_kit') return brandKitOperation(brandKitsFor(this.store.directory), args.brandKit, this.context.origin());
      if (args.action === 'scenario') {
        return scenarioOperation(scenarioRunsFor(this.store, this.context.tracking), args.scenario, {
          origin: () => this.context.origin(),
          assets: input => assetOperation(this.store, input, (i, o) => this.importAssets(i, o), this.context.tracking, channel, host, mcpChannel, true, 'scenario'),
          design: designProjectsFor(this.store.directory),
          resolveAsset: ref => new AssetLibrary(this.store).resolve(ref),
          createMotionProject: input => this.motion.createProject(input),
          exportMotionArchive: input => projectArchive(this.store, input, this.runtimeRoot),
        });
      }
      if (args.action === 'batch') {
        const automationHost = createAutomationHost({
          store: this.store,
          origin: this.context.origin,
          phase1: () => this,
          runtimeRoot: this.runtimeRoot,
          paidRunApproved: automationPaidRunApproved,
        });
        return contentBatchOperation(contentBatchesFor(this.store), args.batch, automationHost);
      }
      if (args.action === 'trigger') {
        const automationHost = createAutomationHost({
          store: this.store,
          origin: this.context.origin,
          phase1: () => this,
          runtimeRoot: this.runtimeRoot,
          paidRunApproved: automationPaidRunApproved,
        });
        return triggerOperation(triggersFor(this.store), args.trigger, automationHost);
      }
      if (args.action === 'web_publish') {
        return webPublishOperation(this.store, args.webPublish, this.context.origin());
      }
      if (args.action === 'transcript') {
        return this.motion.captionsOperation(args.transcript);
      }
      return assetOperation(this.store, args, (input, importOptions) => this.importAssets(input, importOptions), this.context.tracking, channel, host, mcpChannel, emitUpgradeLinkResult, undefined, signal);
    }
    if (name === 'motion_capability_discover') {
      return capabilityDiscover(this.store, args, this.context.tracking, channel, host, mcpChannel, { catalogChannel: 'mcp' });
    }
    if (name === 'motion_capability_run') {
      const effectiveBudgetCap = budgetOptions?.budget3dCapUnits ?? this.context.budget3dCapUnits;
      return capabilityRun(this.store, args, this.context.tracking, 'mcp', host, {
        ...(budgetOptions?.trackingContext ? { trackingContext: budgetOptions.trackingContext } : {}),
        ...(budgetOptions?.budgetScopeId ? { budgetScopeId: budgetOptions.budgetScopeId } : {}),
        ...(effectiveBudgetCap !== undefined ? { budget3dCapUnits: effectiveBudgetCap } : {}),
        ...(budgetOptions?.preReserved3dSlot !== undefined ? { preReserved: budgetOptions.preReserved3dSlot } : {}),
        enforce3dBudget: true,
      });
    }
    if (name === 'motion_job_manage') return jobManage(this.store, args, this.context.tracking, channel, host, mcpChannel, emitUpgradeLinkResult, signal);
    if (name === 'motion_asset_manage') {
      return assetManage(this.store, args, (input, options) => this.importAssets(input, options), this.context.origin(), this.context.tracking);
    }
    if (name === 'motion_media_use') return mediaUse(this.store, args, this.context.tracking, host, { channel, mcpChannel, emitUpgradeLinkResult });
    if (name === 'motion_get_project' && !args.projectId) {
      if (args.file || args.exportJobId || args.expectedRevision || args.workId || args.includeVideo) throw new ToolInputError('projectId is required for details', 'projectId', 'missing');
      return this.motion.listProjects(args);
    }
    if (name === 'motion_get_project') {
      if (args.cursor || args.trashed !== undefined) throw new ToolInputError('cursor and trashed are for project lists', args.cursor ? 'cursor' : 'trashed', 'invalid_combination');
      return this.motion.readProject(args.projectId, args);
    }
    if (name === 'motion_list_versions') return this.motion.listVersions(args.projectId, args);
    if (name === 'motion_create_project') return this.motion.createProject(args);
    if (name === 'motion_open_preview') return this.motion.openPreviewOrWorkRound(args, host);
    if (name === 'motion_edit_project') return this.motion.editProject(args);
    if (name === 'motion_restore_version') return this.motion.restoreVersion(args);
    if (name === 'motion_import_assets') return this.motion.importAssets(args);
    if (name === 'motion_export_cancel') return this.motion.cancelExport(args);
    if (name === 'motion_export_request') return this.motion.requestExport(args, host);
    throw new Error('MCP_TOOL_NOT_EXPOSED: ' + name);
  }
}
