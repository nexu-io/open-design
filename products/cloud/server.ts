import { readBuiltInKitPreview } from './gateway/game-prop-catalog.ts';
import { pickAccountAttribution } from './gateway/account-attribution.ts';
import { GameError, markSafeClientHttpError, gameHttp, attachGameRooms, gameProjectsFor } from './game-projects.ts';
import { startLocalGamePreview } from './gateway/local-game-preview.ts';
import type { ExportFailure } from './tracking/tool-fields.ts';
import { normalizeMcpCallerSurface, toolFailureFields } from './tracking/tool-fields.ts';
import { extractDegradedVisualErrorFields } from './shared/visual-verification.ts';
import { transcriptsFor, closeTranscripts } from './gateway/transcription.ts';
import { projectArchiveHttp } from './gateway/project-archive-http.ts';
import { modelMetadata } from './gateway/model-metadata.ts';
import { assetConversations } from './gateway/asset-chat.ts';
import { agentRuntimesFor, deploymentMode, isHostAllowed, isLocalDirectEnabled, resolvePublicOrigin } from './gateway/agent-runtimes.ts';
import type { PilotAccess } from './gateway/cloud/pilot/authorization.ts';
import { CloudTurnError } from './gateway/cloud/pilot/models.ts';
import { isSuperAgentId, SUPER_AGENT_API, type SuperAgentChat } from './shared/super-agent.ts';
import { renderBridgeInstallPowerShellScript, renderBridgeInstallShellScript, renderStandaloneBridgeScript } from './gateway/agent-bridge-script.ts';
import { isDirectLoopback, mcpHttpFor } from './gateway/mcp-http.ts';
import { contentBatchesFor } from './gateway/content-batch.ts';
import { readGithubStars } from './gateway/github-stars.ts';
import { triggersFor } from './gateway/triggers.ts';
import { wechatMinigameFor } from './gateway/wechat-minigame.ts';
import { closeWebPublishFor, webPublishFor } from './gateway/web-publish.ts';
import { closeDesignDeployFor } from './gateway/design-deploy.ts';
import { AdaptivePoller } from './shared/lifecycle.ts';
import { mapWebPublishError, resolveWebPublishTarget } from './gateway/web-publish-ops.ts';
import { webPublishTargetKinds, type WebPublishMode, type WebPublishTargetKind } from './shared/web-publish.ts';
import { createAutomationHost } from './gateway/automation-host.ts';
import { MCP_HTTP_PATH } from './shared/mcp-http.ts';
import { RuntimeEnv, runtimeEnv } from './shared/runtime-env.ts';
import {
  OPENDESIGN_KERNEL_TOOLS,
  isAutomationEnabled,
  isKernelToolName,
  opendesignAutomationTool,
  resolveDefaultV2KernelMode,
} from './shared/opendesign-kernel-tools.ts';
import { superAgentConversations } from './gateway/super-agent.ts';
import { CatalogUnavailableError, searchModels } from './gateway/model-catalog.ts';
import { collectWorkspaceResources } from './gateway/super-agent-resources.ts';
import { pipeline } from 'node:stream/promises';
import {
  GAME_FILES_UNAVAILABLE, listTaskWorkspaceEntries, listTaskWorkspaceFilesPage, openTaskWorkspaceFile,
  resolveAuthorizedWorkspaceRoots, superAgentFileRootsFor, workspaceFileMetadata, workspaceFileRange,
} from './gateway/super-agent-workspace.ts';
import { assetHttp } from './gateway/asset-http.ts';
import { capabilityDiscover, capabilityRun, loadCapabilityCatalog, syncCapabilityRemoteConfig } from './gateway/capability-center.ts';
import { extractRequestReferenceMeta, isMediaTelemetryModality, recordPreGatewayRejection, spatialKindForCapability } from './gateway/media-telemetry.ts';
import { findCapability } from './shared/capability-registry.ts';
import {
  isPhase1MotionWriteTool,
  phase1MotionToolArguments,
  phase1MotionToolName,
  phase1MotionWriteMessage,
  phase1MotionWriteProjectId,
  projectAgentActiveBody,
  PROJECT_AGENT_ACTIVE_MESSAGE,
  PROJECT_AGENT_ACTIVE_RENAME_MESSAGE,
} from './shared/phase1-motion-write-tools.ts';
import { getWorkflow } from './shared/workflow.ts';
import { attachmentDisposition } from './shared/http-header.ts';
import { isMain } from './shared/entry.ts';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { access, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { repairSnapshotFont } from './shared/export-font-repair.ts';
import { diagnoseFailedRender, exportLintErrors } from './shared/export-lint-diagnostics.ts';
import { WorkspaceStore, Conflict, createBlankProject, validateProjectTitle, interruptedExport, trackExportResult } from './workspace.ts';
import type { ExportJob } from './workspace.ts';
import { cliPath, ensureRuntime, execute, HYPERFRAMES_VERSION, inspectProject, pluginRoot, runHyperframes, startStudio, stopCommands } from './hyperframes.ts';
import type { Studio } from './hyperframes.ts';
import { VERSION } from './preview.ts';
import { lookupTemplate, templates } from './template-library.ts';
import { templateRecipe } from './template-catalog.ts';
import { templateCatalogFor } from './prism-templates.ts';
import { upgradeTemplateGuidePage, compactNativeGuideStage, authoredTemplateGuide } from './shared/template-guide.ts';
import { isEditableTemplate } from './shared/catalog.ts';
import { proxyStudio, renderDownloadDisposition, serveEditorFile } from './editor-server.ts';
import { mcpRegistry, publicTools as mcpTools, releaseRegistry } from './mcp.ts';
import { startOwnedStudio } from './shared/owned-studio.mjs';
import { sharedEditorEnabled, ensureEditor, editorRequest } from './editor-runtime.ts';
import { agentGuide, containerIntegration, integrationConfig, integrationHost, type IntegrationInfo } from './shared/integration.ts';
import { validateInstruction } from './shared/conversation.ts';
import { creationMode, creationModes, artifactViewers, availableSession, type CreativeSession, type CreationMode } from './shared/session.ts';
import { gatewayFor } from './gateway/service.ts';
import { forwardUserFeedback } from './gateway/user-feedback.ts';
import { providerDirectory, setDefaultModel, syncProvider } from './gateway/settings.ts';
import { isMediaProvider, registeredProvider } from './shared/provider-registry.ts';
import { closeLocalAgentsFor, localAgentsFor } from './gateway/local-agents.ts';
import { WorkspaceBrowser } from './browser.ts';
import { Phase1Service } from './phase1.ts';
import { phase1McpCapabilities } from './shared/phase1-tools.ts';
import { ToolInputError, parseDryRunFlag } from './shared/tool-input-error.ts';
import { recoverProjectTransactions } from './phase1-versions.ts';
import { classifyRenderErrno, classifyRenderFailure } from './shared/render-failure.ts';
import { exportSystemErrorCodes } from './tracking/tool-fields.ts';
import { verifyExport } from './scripts/verify-export.ts';
import { createAppTracking, closeTracking, saveTrackingPreference, trackingPreference, trackingLockReason, type OmTracking } from './shared/tracking.ts';
import { flushCodexSessionTracking, syncActiveCodexThreads } from './shared/codex-session-tracking.ts';
import { flushHostSessionTracking, syncActiveHostSessions } from './shared/host-session-tracking.ts';
import { flushSuperAgentSessionTracking } from './shared/super-agent-session-tracking.ts';
import { studioEvents } from './tracking/events.ts';
import {
  clearNativeRuntimeProbeCache,
  configureNativeEnvironment,
  nativeRuntimeStatus,
  requireNativeRuntime,
  resolveEffectiveMediaBinaries,
  startNativePreparation,
} from './scripts/npm-runtime.mjs';
import { clearMediaRuntimeProbeCache } from './gateway/asset-probe.ts';
import { applySourceUpdate, checkSourceUpdate, hasActiveWorkspaceJob, isSourceUpdateApplying, scheduleBackgroundSourceUpdate, SERVER_RUNTIME_FILENAME } from './shared/source-update.ts';
import { resolveFullAppCommit } from './shared/build-info.ts';
import { nativeRouteCapability } from './shared/native-runtime.ts';
import { validPending, uuid } from './tracking/core.ts';
import { validHostContext, unknownHost, previewTrackingContext } from './tracking/host.ts';
import type { HostContext } from './tracking/host.ts';
import { collectDiagnostics, diagnosticLimits, recordDiagnostic } from './scripts/diagnostics.mjs';
import { editorProjectIdFromPath, isSpaRoutePath, isStandaloneSpaPath } from './shared/spa-routes.ts';
import { TaskLedger } from './tracking/task-ledger.ts';
import { WorkRounds, workRoundMode } from './inline-video.ts';
import { brandKitHttp } from './gateway/brand-http.ts';
import { brandKitsFor } from './gateway/brand-kits.ts';
import { AssetLibrary } from './gateway/asset-library.ts';
import { scenarioHttp } from './gateway/scenario-http.ts';
import { designExportSandboxWarning, designHttp } from './design-projects.ts';
import { localPublishApprovals, localPublishIdentity } from './gateway/publish-approval.ts';
import { confirmPublishInDesktop, matchesPublishOperator } from './gateway/publish-approval-host.ts';
import { publishApprovalId, publishApprovalPath } from './shared/publish-approval.ts';
import { isPublishApprovalSubmission, publishApprovalPage, publishApprovalPageHeaders } from './shared/publish-approval-page.ts';

const sharedStore = new WorkspaceStore();
export type Service = { trackingHosts?: Map<string, { host: HostContext; createdAt: number }>; diagnostics?: { running: boolean; lastExport: number; events: number; window: number }; studio?: Studio; runtimeRoot?: string; nativeRoot?: string; startupCommit?: string; lastActivityAt?: number; ffmpeg?: boolean; ffmpegPromise?: Promise<boolean>; poller?: Pick<AdaptivePoller, 'nudge'>; switching?: boolean; studioPort?: number; browser?: WorkspaceBrowser; editorToken?: string; mcpManagementToken?: string; publishApprovalCredential?: string; confirmPublish?: typeof confirmPublishInDesktop; ensureStudio?: (projectId?: string) => Promise<Studio>; launchStudio?: (directory: string, port: number) => Promise<Studio>; phase1?: Phase1Service; phase1Mutation?: Promise<void>; tracking?: OmTracking; localGamePreview?: (id: string, search?: string) => string };
const service: Service = {};
const working = new Set<string>();
const runningExports = new Map<string, AbortController>();
let lastCodexSessionSync = 0;

function isPassiveActivityPath(rawPath: string): boolean {
  const normalized = rawPath.replace(/^\/(?:motion|design)-api(?=\/|$)/, '/api');
  return normalized === '/api/health'
    || normalized === '/api/tracking'
    || normalized === '/api/tracking/preferences'
    || normalized === '/api/update/status'
    || normalized === '/api/update/apply';
}

function touchServerActivity(context: Service): void {
  context.lastActivityAt = Date.now();
}

function hasActiveServerWork(store: WorkspaceStore, context: Service): boolean {
  return runningExports.size > 0
    || working.size > 0
    || (context.phase1?.pending ?? 0) > 0
    || gatewayFor(store, context.tracking).active.size > 0
    || assetConversations(store).pending > 0
    || superAgentConversations(store).pending > 0;
}

async function hasActiveServerOrQueuedWork(store: WorkspaceStore, context: Service): Promise<boolean> {
  if (hasActiveServerWork(store, context)) return true;
  const directory = (store.workspaceStore ?? store).directory;
  return await hasActiveWorkspaceJob(directory).catch(() => false);
}

// Periodic queue_snapshot and worker_heartbeat telemetry was retired; keep the 60s Codex and host session sync only.
function syncCodexSessionsIfDue(store: WorkspaceStore) {
  if (Date.now() - lastCodexSessionSync < 60_000) return;
  lastCodexSessionSync = Date.now();
  void syncActiveCodexThreads(store.directory).catch(() => {});
  void syncActiveHostSessions(store.directory).catch(() => {});
}

export async function cancelExport(store: WorkspaceStore, projectId: string, jobId: string, tracking = store.tracking) {
  return store.lock(async () => {
    const job = await store.job(jobId);
    if (!job || job.projectId !== projectId) throw new Error('EXPORT_NOT_FOUND: 任务不属于该项目');
    if (job.state === 'pending') {
      job.state = 'cancelled'; job.stage = 'cancelled'; job.terminalAt = Date.now(); job.observedOutcome = 'cancelled';
      await store.saveJob(job);
      trackExportResult(tracking, job);
      await trackExportTerminal(store, job, tracking);
    } else if (job.state === 'running') {
      job.state = 'cancelling';
      await store.saveJob(job);
    }
    if (job.state === 'cancelled') await rm(store.snapshotDirectory(job.id), { recursive: true, force: true });
    if (job.state === 'cancelling') runningExports.get(job.id)?.abort();
    const { token, workerPid, trackingHost, ...safe } = job; return safe;
  });
}

/** A cancellation or unfinished job is not a technical-check error; only a completed job without a report is. */
export function technicalCheckResult(job: Pick<ExportJob, 'state' | 'verification'>) {
  const status = (job.verification as { status?: string } | undefined)?.status;
  return status === 'passed' ? 'pass' as const : status === 'failed' ? 'fail' as const : job.state === 'completed' ? 'error' as const : 'unreviewed' as const;
}

// The reconciling owner states the terminal evidence of an export no worker claimed or finished.
async function trackInterruptedExport(store: WorkspaceStore, seen: ExportJob, tracking?: OmTracking) {
  const { job, reconciled } = await store.reconcileInterruptedExport(seen, tracking);
  if (!reconciled || !job) return;
  // Nothing else may keep rendering a job this tick just closed.
  runningExports.get(job.id)?.abort();
}

// The worker that claimed a job states its terminal result once; a reconciled job was already closed by its tick.
export async function trackExportTerminal(store: WorkspaceStore, final: ExportJob, tracking?: OmTracking) {
  if (final.observedOutcome === 'unknown') return;
  const outcome = final.state === 'completed' ? 'success' : final.state === 'cancelled' ? 'cancelled' : 'failure';
  const applied = outcome === 'success' ? 'true' : 'unknown';
  const errorCode = outcome === 'failure' ? final.failureCode ?? 'EXPORT_FAILED' : undefined;
  await new TaskLedger(store.directory).terminal(final.id, outcome, applied, errorCode).catch(() => {});
  const host = validHostContext(final.trackingHost) ? final.trackingHost : undefined;
  tracking?.track('task_terminal', { task_id: final.id, task_type: 'export', ...(final.projectId ? { project_id: final.projectId } : {}),
    ...(final.workId ? { run_id: final.workId } : {}), outcome, applied,
    terminal_at: new Date(final.terminalAt ?? Date.now()).toISOString(), ...(errorCode ? { error_code: errorCode } : {}) }, undefined, 'worker', host);
  if (tracking && outcome === 'cancelled' && final.workId && final.projectId) {
    const taskType = await workRoundMode(store, final.projectId, final.workId) ?? 'modify';
    tracking.track('host_run_cancelled', { run_id: final.workId, task_type: taskType, reason_code: 'EXPORT_CANCELLED' }, undefined, 'worker', host);
  }
}

export async function renderNext(store: WorkspaceStore, runtimeRoot: string, tracking?: OmTracking) {
  syncCodexSessionsIfDue(store);
  const pending = await store.job();
  const key = store.directory;
  // The tick that renders a job also owns its record, so no tick reconciles work still running in this process.
  if (working.has(key)) return;
  working.add(key);
  let job;
  let control: AbortController | undefined;
  let lintFindings: ExportJob['lintFindings'];
  let failure: ExportFailure = { failureStage: 'lint', failureCode: 'EXPORT_LINT_FAILED' };
  try {
    // A queued job whose deadline passed, or a claimed job whose worker vanished, is closed before claiming.
    if (pending && interruptedExport(pending)) await trackInterruptedExport(store, pending, tracking);
    else if (pending?.state === 'pending' && pending.projectId) {
      // Cancel queued exports whose project was trashed or deleted so they cannot block other active projects.
      const project = store.projectCatalog().projects.find(item => item.id === pending.projectId);
      if (!project || project.trashedAt) {
        await cancelExport(store, pending.projectId, pending.id, tracking);
        return;
      }
    }
    job = await store.claimExport();
    if (!job) return;
    control = new AbortController(); runningExports.set(job.id, control);
    const stage = async (value: string, verification?: unknown) => store.lock(async () => {
      const current = await store.job(job!.id);
      if (!current || current.state !== 'running') throw new Error('COMMAND_CANCELLED');
      if (value !== 'verified') current.stageStartedAt = Date.now();
      current.stage = value; if (verification) current.verification = verification;
      await store.saveJob(current);
    });
    const directory = store.snapshotDirectory(job.id);
    await stage('checking');
    let lint = await inspectProject(runtimeRoot, directory, 'lint', control.signal);
    if (lint.exitCode && Array.isArray(lint.result?.findings)
      && await repairSnapshotFont(runtimeRoot, directory, lint.result.findings, job.compositionPath).catch(() => false)) {
      lint = await inspectProject(runtimeRoot, directory, 'lint', control.signal);
    }
    if (lint.exitCode) {
      const findings = lint.result?.findings?.filter((entry: { severity: string }) => entry.severity === 'error');
      if (job.phase1 && findings) lintFindings = exportLintErrors(directory, findings);
      const finding = findings?.[0];
      if (findings) failure.ruleCount = findings.length;
      if (typeof finding?.code === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(finding.code)) failure.checkCode = finding.code;
      throw new Error('Hyperframes lint 失败：' + JSON.stringify(lint.result));
    }
    failure = { failureStage: 'output', failureCode: 'EXPORT_OUTPUT_INVALID' };
    const output = store.exportPath(job);
    await mkdir(path.dirname(output), { recursive: true });
    // The service owns this job; a short-lived Agent client must not cancel it.
    failure = { failureStage: 'render', failureCode: 'EXPORT_RENDER_FAILED' };
    await stage('rendering');
    // Let the engine read the snapshot's exact data-fps (including rational rates) and resolve effective FFmpeg/FFprobe binaries.
    const effectiveMedia = await resolveEffectiveMediaBinaries(pluginRoot).catch(() => null);
    const renderEnv: NodeJS.ProcessEnv = {
      HYPERFRAMES_RENDER_DETACHED: '1',
      ...(effectiveMedia && effectiveMedia.source !== 'none'
        ? { HYPERFRAMES_FFMPEG_PATH: effectiveMedia.ffmpeg, HYPERFRAMES_FFPROBE_PATH: effectiveMedia.ffprobe }
        : {}),
    };
    const result = await runHyperframes(runtimeRoot, directory, ['render', '.', ...(job.compositionPath ? ['--composition', job.compositionPath] : []), '--output', output, '--format', 'mp4', '--json'], 25 * 60_000, renderEnv, control.signal);
    await writeFile(path.join(store.directory, 'jobs', job.id, 'render.log'), result.stdout + '\n' + result.stderr, { mode: 0o600 });
    if (result.code) {
      if (result.signal) failure.terminalSignal = (['SIGKILL', 'SIGTERM', 'SIGINT', 'SIGABRT', 'SIGSEGV'] as const).find(signal => signal === result.signal) ?? 'other';
      else failure.rendererExitCode = result.code;
      failure.renderReason = result.signal ? 'process_signalled' : classifyRenderFailure(result.stderr + '\n' + result.stdout);
      if (job.phase1 && !control.signal.aborted) {
        lintFindings = await diagnoseFailedRender(runtimeRoot, directory, job.compositionPath ?? 'index.html', control.signal).catch(() => undefined);
      }
      throw new Error('Hyperframes render 失败：' + (result.stderr || result.stdout).slice(-1800));
    }
    // Never label an absent or non-MP4 output as completed, even after exit code 0.
    failure = { failureStage: 'output', failureCode: 'EXPORT_OUTPUT_INVALID' };
    const file = await (await import('node:fs/promises')).open(output, 'r');
    try {
      const header = Buffer.alloc(12); await file.read(header, 0, 12, 0);
      if (header.subarray(4, 8).toString() !== 'ftyp') throw new Error('Hyperframes 未生成有效的 MP4');
    } finally { await file.close(); }
    if (job.phase1) {
      failure = { failureStage: 'verification', failureCode: 'EXPORT_VERIFICATION_FAILED' };
      await stage('verifying');
      const report = await verifyExport(output, job.expected!, undefined, control.signal);
      await stage('verified', report);
      if (report.status !== 'passed') {
        const check = report.checks.find(check => check.status === 'failed') ?? report.checks.find(check => check.status === 'not_run');
        failure.checkCode = check?.name;
        failure.verificationReason = check?.reason;
        if (check?.exitCode !== undefined) failure.verificationExitCode = check.exitCode;
        if (check?.signal) failure.terminalSignal = check.signal;
        if (check?.systemError) failure.systemError = check.systemError;
        if (report.status === 'blocked') failure.failureCode = 'EXPORT_VERIFICATION_BLOCKED';
        const reason = check ? `${check.name}: ${check.details}` : JSON.stringify(report.checks);
        throw new Error(`${failure.failureCode}: ${reason}`);
      }
    }
    failure = { failureStage: 'finalize', failureCode: 'EXPORT_FINALIZE_FAILED' };
    const finished = await store.finishExport(job.id, job.token!);
    if (finished.state === 'cancelled') await rm(output, { force: true });
  } catch (error) {
    if (!job) throw error;
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code && exportSystemErrorCodes.includes(code)) failure.systemError = code;
    if (failure.failureStage === 'render' && code === 'COMMAND_TIMEOUT') failure.failureCode = 'EXPORT_RENDER_TIMEOUT';
    if (failure.failureStage === 'render' && !failure.renderReason) {
      failure.renderReason = classifyRenderErrno(code) ?? classifyRenderFailure(error instanceof Error ? error.message : String(error));
    }
    if (failure.failureStage === 'output' && code === 'ENOENT') failure.failureCode = 'EXPORT_OUTPUT_MISSING';
    await recordDiagnostic(store.directory, { kind: 'export_failed', jobId: job.id, projectId: job.projectId,
      message: error instanceof Error ? error.message : 'Render failed' });
    // A final-state write can fail after the validated MP4 and per-job record reached disk.
    if (failure.failureStage !== 'finalize') await rm(store.exportPath(job), { force: true }).catch(() => {});
    const current = await store.job(job.id);
    if (current && ['running', 'cancelling'].includes(current.state)) {
      try {
        const finished = await store.finishExport(job.id, job.token!, error instanceof Error ? error.message : '渲染失败', { ...failure, ...(lintFindings && { lintFindings }) });
        if (finished.state === 'cancelled' && failure.failureStage === 'finalize') await rm(store.exportPath(job), { force: true }).catch(() => {});
      }
      catch (persistError) {
        const errno = (persistError as NodeJS.ErrnoException)?.code;
        const reason = errno === 'ENOSPC' ? 'out_of_space' : errno === 'ENOENT' ? 'missing_file'
          : errno === 'EACCES' || errno === 'EPERM' ? 'permission_denied'
          : persistError instanceof Error && persistError.message === '无效的导出任务凭据' ? 'ownership_changed' : 'unknown';
        tracking?.track('incident_confirmed', { incident_id: job.id, incident_type: 'other', severity: 'sev1', subject_id: job.id, evidence_ref: 'terminal_persist_failed', persist_reason: reason }, undefined, 'worker', validHostContext(job.trackingHost) ? job.trackingHost : undefined);
      }
    }
  } finally {
    if (job && tracking) {
      const final = await store.job(job.id).catch(() => null);
      if (final && final.observedOutcome !== 'unknown' && ['completed', 'failed', 'cancelled'].includes(final.state)) {
        trackExportResult(tracking, final);
        await trackExportTerminal(store, final, tracking);
        if (final.state === 'completed' && final.projectId && final.workId)
          await new WorkRounds(store, tracking).exported(final.projectId, final.workId, 'mcp').catch(() => {});
        const host = validHostContext(final.trackingHost) ? final.trackingHost : undefined;
        if (final.projectId && final.versionId) tracking.track('check_completed', { check_id: final.id, check_type: 'technical_export', project_id: final.projectId,
          version_id: final.versionId, subject_id: final.id, checklist_version: 'export-v1', checker_type: 'automated',
          result: technicalCheckResult(final), evidence_ref: final.id }, undefined, 'worker', host);
        if (final.workId && final.projectId) {
          if (final.state === 'completed' && final.verification && (final.verification as any).status === 'passed') tracking.track('host_run_delivered', {
            run_id: final.workId, delivery_mode: 'technical_export', project_id: final.projectId, revision: final.revision, delivery_evidence_ref: final.id }, undefined, 'worker', host);
          else if (final.state !== 'cancelled') {
            const taskType = await workRoundMode(store, final.projectId, final.workId) ?? 'modify';
            tracking.track('host_run_failed', { run_id: final.workId, task_type: taskType, error_code: final.failureCode ?? 'EXPORT_FAILED', stage: final.failureStage ?? 'unknown' }, undefined, 'worker', host);
          }
          tracking.track('host_state_changed', { run_id: final.workId, sequence: 2,
            state: final.state === 'completed' && final.verification && (final.verification as any).status === 'passed' ? 'delivered' : final.state === 'cancelled' ? 'cancelled' : 'failed',
            phase: 'technical_export', state_reason: final.state === 'completed' ? 'EXPORT_VERIFIED' : final.state === 'cancelled' ? 'EXPORT_CANCELLED' : 'EXPORT_FAILED' }, undefined, 'worker', host);
        }
      }
    }
    if (job) runningExports.delete(job.id);
    if (job) await rm(store.snapshotDirectory(job.id), { recursive: true, force: true });
    working.delete(key);
  }
}

function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data));
}
async function input(req: IncomingMessage, maxBytes = 9 * 1024 * 1024) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw markSafeClientHttpError(new Error('需要 application/json'), 415);
  let size = 0; const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw markSafeClientHttpError(new Error('提交内容超过大小限制'), 413);
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}
async function readRawBuffer(req: IncomingMessage, maxBytes = 50 * 1024 * 1024): Promise<Buffer> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > maxBytes) throw markSafeClientHttpError(new Error('提交内容超过大小限制'), 413);
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}
async function readRawBody(req: IncomingMessage, maxBytes = 1024 * 1024): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw markSafeClientHttpError(new Error('提交内容超过大小限制'), 413);
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function resolveTrackingHost(context: Service, token: unknown): HostContext | undefined {
  if (typeof token !== 'string' || !uuid.test(token)) return undefined;
  const page = context.trackingHosts?.get(token);
  return page && Date.now() - page.createdAt <= 86_400_000 ? page.host : undefined;
}

function serverKernelMode() {
  return deploymentMode() === 'cloud' ? 'legacy' : resolveDefaultV2KernelMode(process.env);
}

async function invokePhase1WithTracking(
  store: WorkspaceStore,
  context: Service,
  originUrl: string,
  data: { name: string; arguments?: any; trackingHost?: unknown; trackingContext?: string; channel?: unknown; callerSurface?: unknown; readOnly?: boolean },
  emitUpgradeLinkResult = true,
) {
  if (!context.runtimeRoot) throw new Error('RUNTIME_NOT_READY');
  touchServerActivity(context);
  const phase1 = ensurePhase1(store, context, originUrl);
  const host = validHostContext(data.trackingHost) ? data.trackingHost : unknownHost;
  const channel: 'gui' | 'mcp' = data.channel === 'gui' ? 'gui' : 'mcp';
  const mcpChannel: 'mcp_stdio' | 'mcp_http' = data.channel === 'mcp_http' ? 'mcp_http' : 'mcp_stdio';
  const callerSurface = normalizeMcpCallerSurface(data.callerSurface)
    ?? (channel === 'gui' || host.mcp_client_name === 'openmotion_super_agent' ? 'studio_super_agent' : 'external_mcp');
  const trackingContext = typeof data.trackingContext === 'string' && data.trackingContext.trim()
    ? data.trackingContext.trim()
    : undefined;
  let result;
  try {
    const kernelTool = isKernelToolName(data.name);
    if (kernelTool && deploymentMode() === 'cloud') throw new Error('MCP_TOOL_NOT_EXPOSED: ' + data.name);
    result = kernelTool
      ? await phase1.callKernel(data.name, data.arguments ?? {}, host, {
          attributeEntry: Object.hasOwn(data, 'trackingHost'),
          channel,
          mcpChannel,
          callerSurface,
          emitUpgradeLinkResult,
          ...(data.readOnly === true ? { readOnly: true } : {}),
          ...(trackingContext ? { trackingContext } : {}),
        })
      : await phase1.call(data.name, data.arguments ?? {}, host, {
          attributeEntry: Object.hasOwn(data, 'trackingHost'),
          channel,
          mcpChannel,
          callerSurface,
          emitUpgradeLinkResult,
          ...(data.readOnly === true ? { readOnly: true } : {}),
          ...(trackingContext ? { trackingContext } : {}),
        });
  } finally {
    touchServerActivity(context);
  }
  // The page context also tells Studio which app opened it so it can preselect that app's Agent.
  // It stays in memory on this machine; events and sign-in attribution still require tracking consent.
  if (host.host_agent !== 'unknown' && (result.previewUrl || result.previewHandoff)) {
    const hosts = context.trackingHosts ??= new Map();
    for (const [key, value] of hosts) if (Date.now() - value.createdAt > 86_400_000) hosts.delete(key);
    let token = uuid.test(data.trackingContext) ? data.trackingContext : crypto.randomUUID();
    const existing = hosts.get(token);
    if (existing && (['host_agent', 'host_agent_source', 'mcp_client_name', 'mcp_client_version'] as const)
      .some(key => existing.host[key] !== host[key])) token = crypto.randomUUID();
    if (!hosts.has(token) && hosts.size >= 256) hosts.delete(hosts.keys().next().value!);
    hosts.set(token, { host, createdAt: Date.now() });
    result = previewTrackingContext(result, originUrl, token);
  }
  return result;
}

// Legacy callers can send an empty POST. The gateway validates optional attribution fields.
async function accountAttribution(req: IncomingMessage) {
  const body = req.headers['content-type']?.startsWith('application/json') ? await input(req, 4096).catch(() => ({})) : {};
  return pickAccountAttribution(body);
}

function revision(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new Error('需要 openmotion_get_project 返回的 expectedRevision');
}

async function openProject(store: WorkspaceStore, context: Service, origin: string, expectedRevision: string, target: { templateId: string } | { projectId: string } | { title: string; instruction?: string }, expectedProjectId?: string, sessionTarget?: { sessionId?: string; title?: string; templateId?: string; instruction?: string }) {
  if (!context.runtimeRoot) throw new Error('Hyperframes 服务尚未就绪');
  if (context.switching) throw new Error('正在打开工程，请稍候');
  context.switching = true;
  const runtimeRoot = context.runtimeRoot;
  try {
    return await store.lock(async () => {
      if (expectedProjectId && store.projectId !== expectedProjectId) throw new Conflict();
      if ((await store.get()).revision !== expectedRevision) throw new Conflict();
      const template = 'templateId' in target ? await templateCatalogFor(store.directory).get(target.templateId) : undefined;
      const creating = Boolean(template) || 'title' in target;
      const id = creating ? crypto.randomUUID() : (target as { projectId: string }).projectId;
      const entry = creating ? { id, title: template?.title ?? (target as { title: string }).title, templateId: template?.id, createdAt: Date.now() } : undefined;
      const savedProject = !entry ? store.projectCatalog().projects.find(item => item.id === id) : undefined;
      if (!entry && !savedProject) throw new Error('工程不存在');
      if (!entry && savedProject?.trashedAt) throw new Error('PROJECT_TRASHED: 工程已在回收站');
      if (sessionTarget?.sessionId && !store.projectCatalog().sessions!.some(item => item.id === sessionTarget.sessionId)) throw new Error('会话不存在');
      if (!entry && id === 'project') await store.forProject(id).initializeLocked(runtimeRoot);
      if (!entry && store.projectCatalog().activeId === id) {
        if (!context.studio?.alive()) context.studio = context.launchStudio ? await context.launchStudio(store.projectDirectoryFor(id), context.studioPort || 4174) : await startStudio(runtimeRoot, store.projectDirectoryFor(id), path.join(store.directory, 'studio.log'), context.studioPort || 4174);
        await context.studio.openProject?.(id);
        await store.selectProject(id);
        return { ...(await store.status()), studioUrl: `${origin}/#project/${id}` };
      }
      const directory = store.projectDirectoryFor(id);
      let candidate: Studio | undefined;
      let committed = false;
      try {
        if (template) await templateCatalogFor(store.directory).copy(template, directory, runtimeRoot);
        else if ('title' in target) await createBlankProject(directory, runtimeRoot, target.title);
        await store.safePath('index.html', directory);
        const oldStudio = context.studio;
        const oldPort = oldStudio ? Number(new URL(oldStudio.url).port) : undefined;
        const candidatePort = oldPort === undefined ? context.studioPort || 4174 : oldPort === 65535 ? 4174 : oldPort + 1;
        candidate = oldStudio?.alive() && oldStudio.openProject ? oldStudio : context.launchStudio ? await context.launchStudio(directory, candidatePort) : await startStudio(runtimeRoot, directory, path.join(store.directory, 'studio.log'), candidatePort);
        // Native Studio writes are independent of our lock. Recheck before switching.
        if ((await store.get()).revision !== expectedRevision) throw new Conflict();
        await store.selectProject(id, entry, sessionTarget?.instruction ?? ('instruction' in target ? target.instruction : undefined), sessionTarget);
        context.studio = candidate; committed = true;
        await candidate.openProject?.(id);
        if (oldStudio !== candidate) await oldStudio?.close();
        return { ...(await store.status()), studioUrl: `${origin}/#project/${id}` };
      } finally {
        if (!committed) {
          if (candidate !== context.studio) await candidate?.close();
          if (creating) await rm(directory, { recursive: true, force: true });
        }
      }
    });
  } finally { context.switching = false; }
}

async function openEditor(store: WorkspaceStore, context: Service) {
  if (context.ensureStudio) { await context.ensureStudio(store.projectId); return; }
  if (!context.runtimeRoot) throw new Error('Hyperframes 服务尚未就绪');
  if (context.switching) throw new Error('正在打开工程，请稍候');
  if (context.studio?.alive()) return;
  context.switching = true;
  try {
    await store.initialize(context.runtimeRoot);
    context.studio = await startStudio(context.runtimeRoot, store.projectDirectory, path.join(store.directory, 'studio.log'), context.studioPort || 4174);
  } finally { context.switching = false; }
}

async function createSession(store: WorkspaceStore, data: Record<string, any>) {
  const mode = creationMode(data.mode ?? 'motion');
  if (data.id !== undefined && typeof data.id !== 'string') throw new Error('会话编号无效');
  const template = data.templateId ? await templateCatalogFor(store.directory).get(data.templateId) : undefined;
  const instruction = data.instruction === undefined ? template ? `使用模板 ${template.title}（${template.id}）继续创作。` : undefined : validateInstruction(data.instruction);
  const catalog = store.projectCatalog(), existing = catalog.sessions!.find(item => item.id === data.id);
  const title = validateProjectTitle(data.title ?? (data.instruction ? instruction!.replace(/\s+/g, ' ').slice(0, 40) : template?.title || existing?.title || `新会话 ${catalog.sessions!.length + 1}`));
  return store.createSession({ id: data.id, mode: mode.id, title, templateId: template?.id, instruction });
}

// The HTTP, MCP and embedded clients share this mode factory; viewers do not create sessions.
const artifactFactories: Record<CreationMode, (store: WorkspaceStore, context: Service, origin: string, session: CreativeSession, data: Record<string, any>) => Promise<unknown>> = {
  motion: async (store, context, origin, session, data) => {
    const templateId = data.templateId ?? (session.artifacts.length === 0 ? session.templateId : undefined);
    const template = templateId ? await templateCatalogFor(store.directory).get(templateId) : undefined;
    const title = validateProjectTitle(data.title ?? (session.artifacts.length ? `Motion ${session.artifacts.length + 1}` : session.title));
    return openProject(store, context, origin, data.expectedRevision, template && isEditableTemplate(template) ? { templateId: template.id } : { title }, data.expectedProjectId, { sessionId: session.id, templateId: template?.id });
  },
};
async function createArtifact(store: WorkspaceStore, context: Service, origin: string, session: CreativeSession, data: Record<string, any>) {
  revision(data.expectedRevision);
  return artifactFactories[creationMode(session.mode).id](store, context, origin, session, data);
}
async function legacyCreation(store: WorkspaceStore, context: Service, origin: string, data: Record<string, any>) {
  revision(data.expectedRevision);
  if ((await store.get()).revision !== data.expectedRevision || (data.expectedProjectId && store.projectCatalog().activeId !== data.expectedProjectId)) throw new Conflict();
  const session = await createSession(store, data);
  return createArtifact(store, context, origin, session, data);
}

function ensurePhase1(store: WorkspaceStore, context: Service, origin: string) {
  const authority = store.workspaceStore ?? store;
  const runtimeRoot = context.runtimeRoot ?? pluginRoot;
  webPublishFor(authority.directory, gatewayFor(authority, context.tracking).account);
  return (context.phase1 ??= new Phase1Service(authority, runtimeRoot, {
    origin: () => origin,
    nativeUrl: () => context.studio?.alive() ? context.studio.url : undefined,
    openProject: async projectId => { await openProject(authority, context, origin, (await authority.get()).revision, { projectId }, authority.projectId); },
    mutation: async task => {
      let release!: () => void;
      context.phase1Mutation = new Promise<void>(resolve => { release = resolve; });
      try { return await task(); } finally { release(); context.phase1Mutation = undefined; }
    },
    cancel: (projectId, jobId) => cancelExport(authority, projectId, jobId, context.tracking),
    tracking: context.tracking,
  }));
}

// These GET routes start server-side work (CLI refresh, catalogue refresh, export recovery,
// captured brand covers), so they follow the same caller rule as the mutating verbs below.
// /api/models forwards refresh=true into provider discovery, which reads stored keys and rewrites caches.
const sideEffectingGet = [/^\/api\/settings\/account$/, /^\/api\/models$/, /^\/api\/models\/capabilities$/, /^\/api\/project\/status$/,
  /^\/api\/publish\/wechat\/(?:state|preview-image)\//,
  /^\/api\/brand-kits\/(?:catalog\/)?[^/]+\/(?:cover|favicon)$/,
  /^\/api\/design\/(?:projects\/[^/]+\/)?exports\/[^/]+$/,
  /^\/api\/super-agent\/files$/,
  /^\/api\/super-agent\/file-content$/];

function workspaceFilesRequest(params: URLSearchParams) {
  const scopes = params.getAll('scope');
  if (scopes.length > 1 || (scopes[0] && scopes[0] !== 'workspace')) throw new Error('INVALID_SCOPE');
  if (!scopes[0]) return null;
  for (const key of ['chatId', 'offset', 'limit', 'revision', 'rootId', 'workingDir', 'query']) {
    if (params.getAll(key).length > 1) throw new Error('DUPLICATE_PARAMETER');
  }
  const chatId = params.get('chatId')?.trim();
  if (!chatId || params.getAll('rootId').some(Boolean) || params.getAll('workingDir').some(Boolean)) throw new Error('INVALID_FILE_ROOT');
  if (params.getAll('query').some(Boolean)) throw new Error('INVALID_QUERY');
  const offset = params.get('offset') ?? '0';
  const limit = params.get('limit') ?? '200';
  if (!/^\d+$/.test(offset) || !Number.isSafeInteger(Number(offset))) throw new Error('INVALID_OFFSET');
  if (!/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > 200) throw new Error('INVALID_LIMIT');
  const revision = params.get('revision');
  if (revision === '' || (Number(offset) > 0 && revision === null)) throw new Error('WORKSPACE_REVISION_REQUIRED');
  return { chatId, offset: Number(offset), limit: Number(limit), revision };
}

function requestOriginContext(req: IncomingMessage, host: string | undefined) {
  const protoHeader = Array.isArray(req.headers['x-forwarded-proto']) ? req.headers['x-forwarded-proto'][0] : req.headers['x-forwarded-proto'];
  const trustForwardedProto = deploymentMode() !== 'local' || Boolean(runtimeEnv.raw('publicOrigin')?.trim());
  const proto = protoHeader?.split(',')[0]?.trim().toLowerCase() === 'https' && trustForwardedProto ? 'https' : 'http';
  const originUrl = new URL(`${proto}://${host || 'localhost'}`).origin;
  const publicOrigin = resolvePublicOrigin(originUrl);
  return { proto, originUrl, publicOrigin };
}

function requestOriginMatches(
  rawOrigin: string | string[] | undefined,
  expectedOrigin: string,
  publicOrigin?: string,
): boolean {
  const value = Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin;
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const parsed = new URL(value.trim()).origin;
    if (parsed === 'null') return false;
    return parsed === expectedOrigin || (Boolean(publicOrigin) && parsed === publicOrigin);
  } catch {
    return false;
  }
}

/** The runtime a conversation turn of this store runs with; the cloud bridge also uses it to pick up turns. */
export function superAgentRuntimeFor(store: WorkspaceStore, context: Service, origin: string, pilotAccess?: PilotAccess) {
  return {
    pilotAccess,
    origin,
    phase1: () => ensurePhase1(store, context, origin),
    runtimeRoot: context.runtimeRoot,
  };
}

// A local Studio session gets a manual-run credential only, never the private editor token.
const manualTokens = new WeakMap<Service, string>();

export async function handler(req: IncomingMessage, res: ServerResponse, store = sharedStore, context = service, pilotAccess?: PilotAccess) {
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cache-Control', 'no-store');
  const rawPath = (req.url || '/').split('?', 1)[0];
  if (req.method && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    if (!isPassiveActivityPath(rawPath)) {
      touchServerActivity(context);
      res.once('finish', () => touchServerActivity(context));
    }
    if (context.poller) {
      res.once('finish', () => context.poller?.nudge());
    }
  }
  try {
    const host = req.headers.host;
    if (host && !isHostAllowed(host)) return json(res, 403, { error: '只允许本地访问' });
    const { proto, originUrl, publicOrigin } = requestOriginContext(req, host);
    if (rawPath === MCP_HTTP_PATH) {
      const mcpProtoHeader = Array.isArray(req.headers['x-forwarded-proto']) ? req.headers['x-forwarded-proto'][0] : req.headers['x-forwarded-proto'];
      const mcpProto = mcpProtoHeader?.split(',')[0]?.trim().toLowerCase() === 'https' && (runtimeEnv.has('publicOrigin') || runtimeEnv.has('deploymentMode')) ? 'https' : 'http';
      const mcpOrigin = new URL(`${mcpProto}://${host || 'localhost'}`).origin;
      const kernelMode = serverKernelMode();
      await mcpHttpFor(store).handle(req, res, {
        editorToken: context.editorToken,
        previewOrigin: publicOrigin,
        env: { ...process.env, OPENDESIGN_MCP_KERNEL: kernelMode },
        invokePhase1: payload => invokePhase1WithTracking(store, context, originUrl, payload),
      });
      return;
    }
    if (rawPath.startsWith(publishApprovalPath + '/')) {
      const id = rawPath.slice(publishApprovalPath.length + 1);
      const respond = (status: number, state: Parameters<typeof publishApprovalPage>[0], record?: Parameters<typeof publishApprovalPage>[1]) => {
        res.writeHead(status, publishApprovalPageHeaders);
        res.end(publishApprovalPage(state, record, Boolean(context.publishApprovalCredential)));
      };
      if ((!isDirectLoopback(req) && !context.publishApprovalCredential) || !publishApprovalId.test(id) || req.headers.authorization || !['GET', 'POST'].includes(req.method ?? '')) {
        return respond(404, 'unavailable');
      }
      const authority = store.workspaceStore ?? store;
      const publishService = webPublishFor(authority.directory, gatewayFor(authority, context.tracking).account);
      const identity = await localPublishIdentity(publishService);
      if (!identity) return respond(401, 'signed_out');
      const record = await localPublishApprovals.read(id, identity);
      if (!record) return respond(404, 'unavailable');
      if (req.method === 'GET') return respond(200, record.approved ? 'approved' : 'pending', record);
      if (record.approved) return respond(409, 'unavailable');
      const submission = {
        origin: req.headers.origin,
        site: String(req.headers['sec-fetch-site'] ?? ''),
        mode: String(req.headers['sec-fetch-mode'] ?? ''),
        destination: String(req.headers['sec-fetch-dest'] ?? ''),
        activation: String(req.headers['sec-fetch-user'] ?? ''),
      };
      if (!isPublishApprovalSubmission(submission, originUrl) && !isPublishApprovalSubmission(submission, publicOrigin)) return respond(403, 'unavailable');
      const body = await readRawBody(req, 1024).catch(() => null);
      if (body === null) return respond(400, 'unavailable');
      const form = new URLSearchParams(body);
      const decision = form.get('decision');
      if (decision !== 'approve' && decision !== 'decline') return respond(400, 'unavailable');
      if (decision === 'approve') {
        const operator = matchesPublishOperator(form.get('operatorCredential'), context.publishApprovalCredential);
        const native = !context.publishApprovalCredential && isDirectLoopback(req)
          && await (context.confirmPublish ?? confirmPublishInDesktop)(record);
        if (!operator && !native) return respond(403, 'unavailable');
      }
      const currentIdentity = await localPublishIdentity(publishService);
      if (currentIdentity?.user !== identity.user || currentIdentity.workspace !== identity.workspace) return respond(409, 'unavailable');
      if (!await localPublishApprovals.decide(id, identity, decision === 'approve')) return respond(409, 'unavailable');
      return respond(200, decision === 'approve' ? 'approved' : 'declined');
    }
    const isBridgeDaemonRoute =
      /^\/(?:motion|design|cloud)-api\/agent-runtimes\/bridge\/(?:register|heartbeat|stream|events|tool-call)$/.test(rawPath)
      && typeof req.headers.authorization === 'string'
      && /^Bearer\s+/i.test(req.headers.authorization);
    const isTriggerWebhookRoute = req.method === 'POST'
      && /^\/(?:motion|design|cloud)-api\/triggers\/[a-f0-9-]{36}\/fire$/.test(rawPath);
    if (!['GET', 'HEAD'].includes(req.method || '') && !isBridgeDaemonRoute && !isTriggerWebhookRoute && !requestOriginMatches(req.headers.origin, originUrl, publicOrigin)) {
      return json(res, 403, { error: '仅允许当前预览页面发起修改' });
    }
    const projectHeader = req.headers['x-opendesign-project-id'];
    if (projectHeader !== undefined) {
      if (!context.editorToken || req.headers.authorization !== `Bearer ${context.editorToken}` || typeof projectHeader !== 'string') return json(res, 403, { error: '工程范围需要私有编辑器凭据' });
      store = store.forProject(projectHeader);
    }
    const originalUrl = new URL(req.url || '/', 'http://localhost');
    const motionRequest = /^\/(?:motion|design|cloud)-api\//.test(originalUrl.pathname);
    const url = new URL(originalUrl);
    if (motionRequest && url.searchParams.has('projectId')) {
      const id = url.searchParams.get('projectId')!;
      if (projectHeader !== undefined && projectHeader !== id) return json(res, 400, { error: 'PROJECT_SCOPE_MISMATCH' });
      store = store.forProject(id);
    }
    const needsRuntimeCaps = url.pathname.startsWith('/create/') || url.searchParams.get('page') === 'create';
    const routeCapabilities = needsRuntimeCaps
      ? await loadCapabilityCatalog(store.workspaceStore ?? store).catch(() => undefined)
      : undefined;
    if (context.ensureStudio && !isStandaloneSpaPath(url.pathname, url.search, '', routeCapabilities) && (isSpaRoutePath(url.pathname) || url.pathname.startsWith('/sessions/'))) {
      const projectId = editorProjectIdFromPath(url.pathname) ?? url.searchParams.get('project');
      const sessionId = url.searchParams.get('session');
      if (projectId !== null) {
        if (store.projectCatalog().projects.some(project => project.id === projectId && !project.trashedAt)) await context.ensureStudio(projectId);
      } else if (sessionId) {
        const catalog = store.projectCatalog();
        const saved = catalog.sessions!.find(session => session.id === sessionId);
        const session = saved && availableSession(saved, new Set(catalog.projects.filter(project => project.trashedAt).map(project => project.id)));
        const artifact = session?.artifacts.find(artifact => artifact.id === session.activeArtifactId) ?? session?.artifacts.at(-1);
        if (artifact) await context.ensureStudio(artifact.projectId);
      }
    }
    if (motionRequest) url.pathname = url.pathname.replace(/^\/(?:motion|design|cloud)-api\//, '/api/');
    const editorUrl = `${proto}://${host || 'localhost'}/#project/${store.projectId}`;
    const fetchSite = Array.isArray(req.headers['sec-fetch-site']) ? req.headers['sec-fetch-site'][0] : req.headers['sec-fetch-site'];
    if ((req.method === 'GET' || req.method === 'HEAD') && sideEffectingGet.some(pattern => pattern.test(url.pathname))) {
      if (fetchSite !== undefined && fetchSite !== 'same-origin' && fetchSite !== 'none') {
        return json(res, 403, { error: '仅允许当前预览页面读取' });
      }
      if (req.headers.origin !== undefined && !requestOriginMatches(req.headers.origin, originUrl, publicOrigin)) {
        return json(res, 403, { error: '仅允许当前预览页面读取' });
      }
    }
    if (deploymentMode() !== 'cloud' && originalUrl.pathname === '/motion-api/user-feedback' && req.method === 'POST') {
      const account = gatewayFor(store, context.tracking).account;
      const controller = new AbortController();
      res.once('close', () => controller.abort());
      const result = await forwardUserFeedback(await input(req, 32 * 1024), {
        accountId: () => account.feedbackAccountId(),
        verify: req.headers['x-feedback-verify'] === '1',
        trackingDirectory: req.headers.dnt !== '1' && req.headers['sec-gpc'] !== '1' && context.tracking?.enabled()
          ? (store.workspaceStore ?? store).directory : undefined,
        version: VERSION,
        signal: controller.signal,
      });
      return json(res, result.status, result.body);
    }
    if (motionRequest && url.pathname === '/api/github-stars' && req.method === 'GET') {
      const stars = await readGithubStars();
      if (!stars) return json(res, 503, { error: 'GITHUB_STARS_UNAVAILABLE' });
      res.setHeader('Cache-Control', 'public, max-age=300');
      return json(res, 200, stars);
    }
    if (motionRequest && url.pathname.startsWith('/api/agent-runtimes')) {
      const runtimeDir = (store.workspaceStore ?? store).directory;
      const registry = agentRuntimesFor(runtimeDir);
      // The cloud only lists its built-in runtime; bridges, custom services and the default choice stay local features.
      if (deploymentMode() === 'cloud' && !(url.pathname === '/api/agent-runtimes' && req.method === 'GET')) {
        return json(res, 403, { error: 'Agent runtimes cannot be changed in the cloud', code: 'RUNTIME_NOT_AVAILABLE' });
      }

      if (url.pathname === '/api/agent-runtimes' && req.method === 'GET') {
        return json(res, 200, await registry.directory(publicOrigin, pilotAccess));
      }
      if (req.method !== 'GET' && !isBridgeDaemonRoute && !mcpHttpFor(store).canManageTokens(req, context)) {
        return json(res, 403, { error: 'Agent runtime management requires a direct local connection or management credentials' });
      }
      if (url.pathname === '/api/agent-runtimes/default' && req.method === 'PUT') {
        const data = await input(req, 16 * 1024);
        return json(res, 200, await registry.setDefaultRuntime(data.runtimeId ?? null));
      }
      if (url.pathname === '/api/agent-runtimes/bridge/script' && req.method === 'GET') {
        const script = renderStandaloneBridgeScript({ defaultServerUrl: publicOrigin, version: VERSION });
        res.writeHead(200, {
          'Content-Type': 'text/javascript; charset=utf-8',
          'Content-Disposition': 'attachment; filename="openmotion-agent-bridge.mjs"',
          'Content-Length': Buffer.byteLength(script),
        });
        res.end(script);
        return;
      }
      if (url.pathname === '/api/agent-runtimes/bridge/install.sh' && req.method === 'GET') {
        const rawToken = url.searchParams.get('token') ?? '';
        try {
          await registry.authenticateBridgeToken(rawToken, true);
        } catch (error) {
          return json(res, 401, { error: error instanceof Error ? error.message : 'Unauthorized bridge token' });
        }
        const shellScript = renderBridgeInstallShellScript({ serverUrl: publicOrigin, token: rawToken });
        res.writeHead(200, {
          'Content-Type': 'text/x-shellscript; charset=utf-8',
          'Content-Length': Buffer.byteLength(shellScript),
        });
        res.end(shellScript);
        return;
      }
      if (url.pathname === '/api/agent-runtimes/bridge/install.ps1' && req.method === 'GET') {
        const rawToken = url.searchParams.get('token') ?? '';
        try {
          await registry.authenticateBridgeToken(rawToken, true);
        } catch (error) {
          return json(res, 401, { error: error instanceof Error ? error.message : 'Unauthorized bridge token' });
        }
        const psScript = renderBridgeInstallPowerShellScript({ serverUrl: publicOrigin, token: rawToken });
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Length': Buffer.byteLength(psScript),
        });
        res.end(psScript);
        return;
      }
      if (url.pathname === '/api/agent-runtimes/bridge/tokens' && req.method === 'POST') {
        const data = req.headers['content-type']?.includes('application/json') ? await input(req, 16 * 1024) : {};
        return json(res, 200, await registry.createBridgeToken(data.label, publicOrigin));
      }
      const revokeTokenMatch = url.pathname.match(/^\/api\/agent-runtimes\/bridge\/tokens\/([a-z0-9-]+)$/);
      if (revokeTokenMatch && req.method === 'DELETE') {
        return json(res, 200, await registry.revokeBridgeToken(revokeTokenMatch[1]));
      }
      if (['/api/agent-runtimes/bridge/register', '/api/agent-runtimes/bridge/heartbeat', '/api/agent-runtimes/bridge/stream', '/api/agent-runtimes/bridge/events', '/api/agent-runtimes/bridge/tool-call'].includes(url.pathname)) {
        let token;
        try {
          token = await registry.authenticateBridgeToken(req.headers.authorization);
        } catch (error) {
          return json(res, 401, { error: error instanceof Error ? error.message : 'Unauthorized bridge token' });
        }
        if (url.pathname === '/api/agent-runtimes/bridge/register' && req.method === 'POST') {
          return json(res, 200, await registry.registerBridge(token, await input(req, 512 * 1024)));
        }
        if (url.pathname === '/api/agent-runtimes/bridge/heartbeat' && req.method === 'POST') {
          return json(res, 200, await registry.heartbeatBridge(token, await input(req, 512 * 1024)));
        }
        if (url.pathname === '/api/agent-runtimes/bridge/stream' && req.method === 'GET') {
          const runtimeId = url.searchParams.get('runtimeId') || token.runtimeId || '';
          await registry.attachBridgeStream(runtimeId, token, res);
          return;
        }
        if (url.pathname === '/api/agent-runtimes/bridge/events' && req.method === 'POST') {
          return json(res, 200, await registry.handleBridgeEvent(token, await input(req, 1024 * 1024)));
        }
        if (url.pathname === '/api/agent-runtimes/bridge/tool-call' && req.method === 'POST') {
          return json(res, 200, await registry.handleBridgeToolCall(token, await input(req, 1024 * 1024)));
        }
      }
      const bridgeInspectMatch = url.pathname.match(/^\/api\/agent-runtimes\/bridge\/([a-z0-9-]+)\/inspect\/([a-z0-9._-]+)$/);
      if (bridgeInspectMatch && req.method === 'POST') {
        return json(res, 200, await registry.inspectBridgeAgent(`bridge:${bridgeInspectMatch[1]}`, bridgeInspectMatch[2]));
      }
      if (url.pathname === '/api/agent-runtimes/services' && req.method === 'POST') {
        return json(res, 200, await registry.createService(await input(req, 64 * 1024)));
      }
      if (url.pathname === '/api/agent-runtimes/services/test' && req.method === 'POST') {
        return json(res, 200, await registry.testService(await input(req, 64 * 1024)));
      }
      const serviceMatch = url.pathname.match(/^\/api\/agent-runtimes\/services\/([a-z0-9-]+)(\/test)?$/);
      if (serviceMatch) {
        const serviceId = `service:${serviceMatch[1]}`;
        if (serviceMatch[2] === '/test' && req.method === 'POST') {
          return json(res, 200, await registry.testService(serviceId));
        }
        if (!serviceMatch[2] && req.method === 'PATCH') {
          return json(res, 200, await registry.updateService(serviceId, await input(req, 64 * 1024)));
        }
        if (!serviceMatch[2] && req.method === 'DELETE') {
          return json(res, 200, await registry.removeService(serviceId));
        }
      }
      return json(res, 404, { error: 'Agent runtime endpoint not found' });
    }
    if (motionRequest && url.pathname.startsWith('/api/mcp/')) {
      const mcpGateway = mcpHttpFor(store);
      if (!mcpGateway.canManageTokens(req, context)) {
        return json(res, 403, { error: 'MCP token management requires a direct local connection or management credentials' });
      }
      if (url.pathname === '/api/mcp/status' && req.method === 'GET') {
        return json(res, 200, await mcpGateway.status(originUrl));
      }
      if (url.pathname === '/api/mcp/tokens') {
        if (req.method === 'GET') return json(res, 200, { tokens: await mcpGateway.tokenStore.list() });
        if (req.method === 'POST') {
          const data = req.headers['content-type']?.includes('application/json') ? await input(req, 16 * 1024) : {};
          return json(res, 201, await mcpGateway.tokenStore.create(data.label, data.scope, `${publicOrigin}${MCP_HTTP_PATH}`));
        }
      }
      const revokeMcpToken = url.pathname.match(/^\/api\/mcp\/tokens\/([a-f0-9-]+)$/);
      if (revokeMcpToken && req.method === 'DELETE') {
        return json(res, 200, await mcpGateway.tokenStore.revoke(revokeMcpToken[1]));
      }
      return json(res, 404, { error: 'MCP management endpoint not found' });
    }
    const automationHostFor = (paidRunApproved: boolean) => createAutomationHost({
      store: store.workspaceStore ?? store,
      origin: () => originUrl,
      phase1: () => ensurePhase1(store, context, originUrl),
      runtimeRoot: context.runtimeRoot,
      paidRunApproved,
    });
    if (motionRequest && url.pathname.startsWith('/api/content-batches')) {
      const batches = contentBatchesFor(store);
      const automationHost = automationHostFor(true);
      if (url.pathname === '/api/content-batches' && req.method === 'GET') {
        return json(res, 200, await batches.list(url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : undefined));
      }
      if (url.pathname === '/api/content-batches/catalog' && req.method === 'GET') {
        return json(res, 200, batches.catalog());
      }
      if (url.pathname === '/api/content-batches' && req.method === 'POST') {
        const data = await input(req, 512 * 1024);
        return json(res, 201, await batches.create(data, automationHost));
      }
      const bundleDownload = url.pathname.match(/^\/api\/content-batches\/bundles\/([a-f0-9-]+)\/file$/);
      if (bundleDownload && req.method === 'GET') {
        const filePath = batches.bundleFile(bundleDownload[1]);
        const info = await stat(filePath).catch(() => null);
        if (!info || !info.isFile()) return json(res, 404, { error: 'Batch bundle not found' });
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Length': info.size,
          'Content-Disposition': `attachment; filename="openmotion-batch-${bundleDownload[1].slice(0, 8)}.zip"`,
        });
        await new Promise<void>((resolve, reject) => {
          const stream = createReadStream(filePath);
          stream.on('error', reject);
          res.on('finish', resolve);
          res.on('close', () => { stream.destroy(); resolve(); });
          stream.pipe(res);
        });
        return;
      }
      const batchAction = url.pathname.match(/^\/api\/content-batches\/([a-f0-9-]+)(?:\/(start|cancel|retry|export))?$/);
      if (batchAction) {
        const [, batchId, action] = batchAction;
        if (!action && req.method === 'GET') return json(res, 200, { batch: await batches.get(batchId) });
        if (action && req.method === 'POST') {
          const data = req.headers['content-type']?.includes('application/json') ? await input(req, 64 * 1024) : {};
          if (action === 'start') return json(res, 200, { batch: await batches.start(batchId, automationHost, { wait: data.wait === true }) });
          if (action === 'cancel') return json(res, 200, { batch: await batches.cancel(batchId) });
          if (action === 'retry') return json(res, 200, { batch: await batches.retryFailed(batchId, automationHost, { wait: data.wait === true }) });
          if (action === 'export') return json(res, 200, { bundle: await batches.exportBundle(batchId) });
        }
      }
      return json(res, 404, { error: 'Content batch endpoint not found' });
    }
    if (motionRequest && url.pathname.startsWith('/api/triggers')) {
      const triggers = triggersFor(store);
      if (url.pathname === '/api/triggers' && req.method === 'GET') {
        if (req.headers['sec-fetch-site'] === 'same-origin' && isDirectLoopback(req) && !mcpHttpFor(store).isAuthRequired()) {
          const token = manualTokens.get(context) ?? crypto.randomUUID();
          manualTokens.set(context, token);
          res.setHeader('X-OpenMotion-Manual-Token', token);
          res.setHeader('Cache-Control', 'no-store');
        }
        return json(res, 200, await triggers.list());
      }
      if (url.pathname === '/api/triggers' && req.method === 'POST') {
        return json(res, 201, await triggers.create(await input(req, 128 * 1024)));
      }
      if (url.pathname === '/api/triggers/runs' && req.method === 'GET') {
        return json(res, 200, await triggers.runs(url.searchParams.get('triggerId') ?? undefined));
      }
      const triggerRoute = url.pathname.match(/^\/api\/triggers\/([a-f0-9-]+)(?:\/(fire|manual|runs))?$/);
      if (triggerRoute) {
        const [, triggerId, action] = triggerRoute;
        if (!action && req.method === 'GET') return json(res, 200, { trigger: await triggers.get(triggerId) });
        if (!action && req.method === 'PATCH') return json(res, 200, { trigger: await triggers.update(triggerId, await input(req, 128 * 1024)) });
        if (!action && req.method === 'DELETE') return json(res, 200, await triggers.delete(triggerId));
        if (action === 'runs' && req.method === 'GET') return json(res, 200, await triggers.runs(triggerId));
        if ((action === 'fire' || action === 'manual') && req.method === 'POST') {
          const body = await readRawBuffer(req, 1024 * 1024);
          if (action === 'fire') {
            try {
              const signature = req.headers['x-openmotion-signature'];
              await triggers.authenticateWebhook(triggerId, {
                authorization: req.headers.authorization,
                signature: typeof signature === 'string' ? signature : undefined,
              }, body);
            } catch {
              return json(res, 401, { error: 'Unauthorized webhook' });
            }
          } else {
            const gateway = mcpHttpFor(store);
            const token = manualTokens.get(context);
            const localStudio = token && req.headers['x-openmotion-manual-token'] === token
              && isDirectLoopback(req) && !gateway.isAuthRequired();
            if (!localStudio && !gateway.canManageTokens(req, { ...context, requireCredential: true })) {
              return json(res, 403, { error: 'Manual runs require editor or management credentials' });
            }
          }
          const rawBody = body.toString('utf8');
          let payload: Record<string, unknown> = {};
          if (rawBody.trim()) {
            try { payload = JSON.parse(rawBody); } catch { return json(res, 400, { error: 'Invalid JSON trigger payload' }); }
          }
          const wait = url.searchParams.get('wait') === '1' || payload?.wait === true;
          const source = action === 'fire' ? 'webhook' : 'manual';
          // A webhook authenticates an unattended trigger, not an interactive
          // paid-media approval. Only a manual launch grants this execution.
          const automationHost = automationHostFor(source === 'manual');
          return json(res, 200, await triggers.fire(triggerId, payload, automationHost, source, { wait }));
        }
      }
      return json(res, 404, { error: 'Trigger endpoint not found' });
    }
    if (motionRequest && (url.pathname === '/api/publish/wechat' || url.pathname.startsWith('/api/publish/wechat/'))) {
      const service = wechatMinigameFor((store.workspaceStore ?? store).directory);
      const result = await service.handle(req.method || 'GET', url.pathname, () => input(req, 16 * 1024));
      if (result.contentType === 'image/png' && Buffer.isBuffer(result.data)) {
        res.writeHead(result.status, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
        return res.end(result.data);
      }
      return json(res, result.status, result.data);
    }
    if (motionRequest && (url.pathname === '/api/web-publish' || url.pathname.startsWith('/api/web-publish/'))) {
      const rootStore = store.workspaceStore ?? store;
      const publishService = webPublishFor(rootStore.directory, gatewayFor(store, context.tracking).account);
      try {
        if (url.pathname === '/api/web-publish' && req.method === 'GET') {
          return json(res, 200, await publishService.listAll());
        }
        const publishRoute = url.pathname.match(/^\/api\/web-publish\/([^/]+)\/([^/]+)$/);
        if (publishRoute) {
          const rawKind = decodeURIComponent(publishRoute[1]);
          const targetId = decodeURIComponent(publishRoute[2]);
          if (!(webPublishTargetKinds as readonly string[]).includes(rawKind)) {
            return json(res, 400, {
              error: {
                code: 'INVALID_ARGUMENT',
                message: `targetKind must be one of ${webPublishTargetKinds.join(', ')}`,
              },
            });
          }
          const targetKind = rawKind as WebPublishTargetKind;
          if (req.method === 'GET') {
            const filePath = url.searchParams.get('filePath') ?? undefined;
            const refresh = url.searchParams.get('refresh') === '1';
            const sourcePath = url.searchParams.get('sourcePath') ?? undefined;
            const embedUrl = url.searchParams.get('embedUrl') ?? undefined;
            const title = url.searchParams.get('title') ?? undefined;
            const target =
              targetKind === 'html' && !sourcePath
                ? { kind: 'html' as const, id: targetId, entryPath: filePath || 'index.html' }
                : await resolveWebPublishTarget(rootStore, { targetKind, targetId, sourcePath, filePath, embedUrl, title, readOnly: true }, originUrl);
            return json(res, 200, await publishService.status(target, { filePath, refresh }));
          }
          if (req.method === 'POST') {
            const body = await input(req, 32 * 1024).catch(() => ({}));
            const filePath = typeof body?.filePath === 'string' ? body.filePath : undefined;
            const sourcePath = typeof body?.sourcePath === 'string' ? body.sourcePath : undefined;
            const embedUrl = typeof body?.embedUrl === 'string' ? body.embedUrl : undefined;
            const title = typeof body?.name === 'string' ? body.name : typeof body?.title === 'string' ? body.title : undefined;
            const target = await resolveWebPublishTarget(
              rootStore,
              { targetKind, targetId, sourcePath, filePath, title, embedUrl },
              originUrl,
            );
            const result = await publishService.publish(target, {
              filePath,
              workspaceId: typeof body?.workspaceId === 'string' ? body.workspaceId : undefined,
              mode: body?.deployMode as WebPublishMode | undefined,
              name: title,
            });
            return json(res, 200, result);
          }
          if (req.method === 'DELETE') {
            const body = await input(req, 16 * 1024).catch(() => ({}));
            const filePath = url.searchParams.get('filePath')
              ?? (typeof body?.filePath === 'string' ? body.filePath : undefined);
            const sourcePath = typeof body?.sourcePath === 'string' ? body.sourcePath : undefined;
            const embedUrl = url.searchParams.get('embedUrl')
              ?? (typeof body?.embedUrl === 'string' ? body.embedUrl : undefined);
            const target =
              targetKind === 'html' && !sourcePath
                ? { kind: 'html' as const, id: targetId, entryPath: filePath || 'index.html' }
                : await resolveWebPublishTarget(rootStore, { targetKind, targetId, sourcePath, filePath, embedUrl, readOnly: true }, originUrl);
            return json(res, 200, await publishService.unpublish(target, { filePath }));
          }
        }
        return json(res, 404, { error: { code: 'NOT_FOUND', message: 'Web publish endpoint not found' } });
      } catch (error) {
        const mapped = mapWebPublishError(error);
        return json(res, mapped.status, { error: { code: mapped.code, message: mapped.message } });
      }
    }
    if (motionRequest && url.pathname.startsWith('/api/model-catalog/')) {
      const preview = req.method === 'GET' && /^\/api\/model-catalog\/kit-preview\/([a-z0-9_-]+)\/([a-z0-9_-]+)\.png$/.exec(url.pathname);
      if (preview) {
        const png = await readBuiltInKitPreview(preview[1], preview[2]);
        if (!png) return json(res, 404, { error: 'Unknown prop preview' });
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png.length, 'Cache-Control': 'private, max-age=3600' });
        return res.end(png);
      }
      if (req.method === 'POST' && url.pathname === '/api/model-catalog/import') {
        const data = await input(req, 8192);
        try {
          const games = gameProjectsFor((store.workspaceStore ?? store).directory, context.runtimeRoot);
          return json(res, 200, await games.importBuiltInProp(data.gameId, data.catalogId, data.palette));
        } catch (error) {
          if (error instanceof GameError) return json(res, error.status, { error: error.message });
          throw error;
        }
      }
      if (req.method === 'GET' && url.pathname === '/api/model-catalog/search') return json(res, 200, await searchModels(url.searchParams.get('q'), url.searchParams.get('dimension'), url.searchParams.get('cursor'), url.searchParams.get('locale')));
      if (req.method === 'POST' && ['/api/model-catalog/open', '/api/model-catalog/acquire'].includes(url.pathname)) {
        const data = await input(req, 8192);
        const conversations = superAgentConversations(store, context.tracking);
        const { artifact } = url.pathname === '/api/model-catalog/open'
          ? await conversations.openModelCatalog(data.conversationId, data.query, data.dimension)
          : await conversations.acquireModel(data.conversationId, data.id);
        return json(res, 200, { artifact });
      }
      return json(res, 405, { error: 'Unsupported model catalog operation' });
    }
    if (motionRequest && url.pathname.startsWith('/api/super-agent')) {
      const superAgent = superAgentConversations(store, context.tracking);
      const superAgentRuntime = () => superAgentRuntimeFor(store, context, originUrl, pilotAccess);
      if (url.pathname === '/api/super-agent/capabilities' && req.method === 'GET') {
        const {
          describePilotDefaultSkills,
          enabledCloudPilotStudios,
          isCloudTvStudioEnabled,
          isEvalSkillOverrideAllowed,
          isGameArchiveImportEnabled,
        } = await import('./gateway/cloud/pilot/sessions.ts');
        const mode = deploymentMode();
        const tvEnabled = mode === 'cloud' ? isCloudTvStudioEnabled() : false;
        return json(res, 200, {
          deploymentMode: mode,
          studios: mode === 'cloud' ? enabledCloudPilotStudios() : ['game', 'design', 'motion', 'media'],
          features: {
            gameArchiveImport: mode === 'local' ? true : isGameArchiveImportEnabled(),
            gameArchiveExport: true,
            tvArchiveImport: tvEnabled,
            candidateSkillsOverride: isEvalSkillOverrideAllowed(),
          },
          ...describePilotDefaultSkills(),
        });
      }
      if (url.pathname === '/api/super-agent/resources' && req.method === 'GET') {
        const modality = url.searchParams.get('modality');
        const groupBy = url.searchParams.get('groupBy');
        const rawTags = url.searchParams.get('tags');
        const tags = rawTags
          ? rawTags.split(',').map(tag => tag.trim()).filter(Boolean)
          : undefined;
        return json(res, 200, await collectWorkspaceResources(store.workspaceStore ?? store, {
          kind: url.searchParams.get('kind') ?? undefined,
          query: url.searchParams.get('query') ?? undefined,
          genre: url.searchParams.get('genre') ?? undefined,
          ...(tags?.length ? { tags } : {}),
          ...(groupBy === 'genre' || groupBy === 'kind' ? { groupBy } : {}),
          limit: url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : undefined,
          locale: url.searchParams.get('locale') ?? undefined,
          modality: modality === 'image' || modality === 'video' || modality === 'audio' ? modality : undefined,
          offset: url.searchParams.has('offset') ? Number(url.searchParams.get('offset')) : undefined,
        }));
      }
      if (url.pathname === '/api/super-agent/uploads' && req.method === 'POST') {
        const rawHeaderName = String(req.headers['x-file-name'] ?? '').trim();
        let fileName = rawHeaderName;
        try {
          fileName = decodeURIComponent(rawHeaderName);
        } catch {
          /* keep raw name */
        }
        if (!fileName || fileName.length > 260) {
          return json(res, 400, { error: 'A valid X-File-Name header is required' });
        }
        // The file's path inside a picked or dropped folder, so same-named files in different folders stay apart.
        let filePath: string | undefined;
        try {
          filePath = decodeURIComponent(String(req.headers['x-file-path'] ?? '').trim()) || undefined;
        } catch {
          return json(res, 400, { error: 'A valid X-File-Path header is required' });
        }
        const rawChatId = String(req.headers['x-super-agent-chat-id'] ?? '').trim();
        if (rawChatId && !isSuperAgentId(rawChatId)) {
          return json(res, 400, { error: 'A valid X-Super-Agent-Chat-Id header is required' });
        }
        const maxUploadBytes = 50 * 1024 * 1024;
        if (Number(req.headers['content-length']) > maxUploadBytes) {
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Uploaded file exceeds 50 MB limit' }));
          return;
        }
        try {
          const buf = await readRawBuffer(req, maxUploadBytes);
          const attachment = await superAgent.saveUploadedFile(
            fileName,
            buf,
            typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : undefined,
            filePath,
            rawChatId || undefined,
          );
          return json(res, 200, { attachment });
        } catch (err) {
          const errStatus = (err as { status?: number })?.status;
          const status = errStatus === 413 || errStatus === 503 ? errStatus : 400;
          return json(res, status, { error: err instanceof Error ? err.message : 'Upload failed' });
        }
      }
      const saUpload = url.pathname.match(/^\/api\/super-agent\/uploads\/([^/]+)$/);
      if (saUpload && (req.method === 'GET' || req.method === 'HEAD')) {
        const uploadId = decodeURIComponent(saUpload[1]);
        const loaded = await superAgent.readUploadedFile(uploadId);
        if (url.searchParams.get('format') === 'json') {
          return json(res, 200, {
            path: loaded.meta.name,
            ...(loaded.content !== undefined ? { content: loaded.content } : {}),
            binary: loaded.binary,
            sizeBytes: loaded.meta.sizeBytes,
            mimeType: loaded.meta.mimeType,
            previewUrl: `${SUPER_AGENT_API}/uploads/${encodeURIComponent(uploadId)}`,
          });
        }
        res.writeHead(200, {
          'Content-Type': loaded.meta.mimeType,
          'Content-Length': loaded.buffer.length,
          'Cache-Control': 'private, max-age=3600',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
          ...(url.searchParams.has('download') ? { 'Content-Disposition': attachmentDisposition(loaded.meta.name, loaded.meta.name) } : {}),
        });
        if (req.method === 'HEAD') res.end();
        else res.end(loaded.buffer);
        return;
      }
      if (url.pathname === '/api/super-agent/file-roots' && req.method === 'POST') {
        if (!requestOriginMatches(req.headers.origin, originUrl, publicOrigin)
          || (fetchSite !== undefined && fetchSite !== 'same-origin' && fetchSite !== 'none')) {
          return json(res, 403, { error: '仅允许当前预览页面登记目录' });
        }
        if (!isLocalDirectEnabled()) {
          return json(res, 403, { error: 'UNAUTHORIZED_FILE_ROOT' });
        }
        const data = req.headers['content-type']?.includes('application/json') ? await input(req, 16 * 1024) : {};
        const authorityDir = (store.workspaceStore ?? store).directory;
        const registered = await superAgentFileRootsFor(authorityDir).register(data?.workingDir);
        return json(res, 200, {
          rootId: registered.rootId,
          rootKey: registered.rootKey,
          label: registered.label,
          expiresAt: registered.expiresAt,
        });
      }
      if (url.pathname === '/api/super-agent/files' && req.method === 'GET') {
        const page = workspaceFilesRequest(url.searchParams);
        const authorityDir = (store.workspaceStore ?? store).directory;
        const chatId = page?.chatId || url.searchParams.get('chatId')?.trim() || undefined;
        const rootId = url.searchParams.get('rootId')?.trim() || undefined;
        const workingDir = url.searchParams.get('workingDir')?.trim() || undefined;
        const chat = chatId ? await superAgent.get(chatId).catch(() => null) : null;
        const { roots } = await resolveAuthorizedWorkspaceRoots({
          storeDir: authorityDir,
          chatId,
          chat,
          rootId,
          workingDir,
          registry: superAgentFileRootsFor(authorityDir),
          requireScope: Boolean(page),
          workspaceOnly: Boolean(page),
        });
        if (page) {
          const controller = new AbortController();
          res.once('close', () => { if (!res.writableEnded) controller.abort(); });
          if (res.destroyed) controller.abort();
          const result = await listTaskWorkspaceFilesPage(roots, {
            storeDir: authorityDir, ...page, signal: controller.signal,
          }).catch(error => {
            if (controller.signal.aborted || error?.name === 'AbortError') {
              throw new Error(GAME_FILES_UNAVAILABLE, { cause: error });
            }
            throw error;
          });
          if (page.revision !== null && page.revision !== result.revision) {
            return json(res, 409, { error: 'WORKSPACE_REVISION_MISMATCH', revision: result.revision });
          }
          return json(res, 200, result);
        }
        const query = url.searchParams.get('query') ?? undefined;
        const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : undefined;
        const effectiveLimit = Number.isFinite(Number(limit))
          ? Math.max(1, Math.min(200, Math.floor(Number(limit))))
          : 80;
        const [uploadedItems, workspaceItems] = await Promise.all([
          chatId && chat ? superAgent.listUploadedFiles(chatId, { query, limit: effectiveLimit, chat }) : Promise.resolve([]),
          roots.length ? listTaskWorkspaceEntries(roots, { query, limit: effectiveLimit, storeDir: authorityDir }) : Promise.resolve([]),
        ]);
        const items = uploadedItems.length + workspaceItems.length <= effectiveLimit
          ? [...uploadedItems, ...workspaceItems]
          : (() => {
            const uploadCap = workspaceItems.length
              ? Math.min(uploadedItems.length, Math.max(Math.ceil(effectiveLimit / 2), effectiveLimit - workspaceItems.length))
              : effectiveLimit;
            return [...uploadedItems.slice(0, uploadCap), ...workspaceItems.slice(0, effectiveLimit - uploadCap)];
          })();
        return json(res, 200, { items });
      }
      if (url.pathname === '/api/super-agent/file-content' && (req.method === 'GET' || (req.method === 'HEAD' && url.searchParams.get('raw') === '1'))) {
        const authorityDir = (store.workspaceStore ?? store).directory;
        const chatId = url.searchParams.get('chatId')?.trim() || undefined;
        const rootId = url.searchParams.get('rootId')?.trim() || undefined;
        const workingDir = url.searchParams.get('workingDir')?.trim() || undefined;
        const rootKey = url.searchParams.get('rootKey')?.trim() || '';
        const relPath = url.searchParams.get('path')?.trim() || '';
        const chat = chatId ? await superAgent.get(chatId).catch(() => null) : null;
        const { roots, scope } = await resolveAuthorizedWorkspaceRoots({
          storeDir: authorityDir,
          chatId,
          chat,
          rootId,
          workingDir,
          registry: superAgentFileRootsFor(authorityDir),
          requireScope: true,
        });
        const file = await openTaskWorkspaceFile(roots, rootKey, relPath, { storeDir: authorityDir });
        try {
          if (url.searchParams.get('raw') === '1') {
            const range = req.headers.range === undefined ? undefined : workspaceFileRange(req.headers.range, file.sizeBytes);
            if (range === null) {
              res.writeHead(416, { 'Content-Range': `bytes */${file.sizeBytes}`, 'Content-Length': 0 });
              res.end();
              return;
            }
            const start = range?.start ?? 0;
            const end = range?.end ?? file.sizeBytes - 1;
            const isDownload = url.searchParams.get('download') === '1';
            const isInlinePassiveMedia = !isDownload
              && (/^(?:video|audio)\//.test(file.mimeType) || (/^image\//.test(file.mimeType) && file.mimeType !== 'image/svg+xml'));
            res.writeHead(range ? 206 : 200, {
              'Content-Type': file.mimeType,
              'Content-Length': end - start + 1,
              'Accept-Ranges': 'bytes',
              ...(range ? { 'Content-Range': `bytes ${start}-${end}/${file.sizeBytes}` } : {}),
              ...(isDownload ? { 'Content-Disposition': attachmentDisposition(path.posix.basename(file.path)) } : {}),
              'Cache-Control': 'no-store',
              'X-Content-Type-Options': 'nosniff',
              ...(isInlinePassiveMedia ? {} : { 'Content-Security-Policy': "default-src 'none'; sandbox" }),
            });
            if (req.method === 'HEAD' || !file.sizeBytes) res.end();
            else await pipeline(file.handle.createReadStream({ start, end }), res).catch(() => res.destroy());
            return;
          }
          const previewParams = new URLSearchParams({ rootKey: file.rootKey, path: file.path, raw: '1' });
          if (file.rootKey.startsWith('registered:') && scope.rootId) {
            previewParams.set('rootId', scope.rootId);
          } else if (scope.chatId) {
            previewParams.set('chatId', scope.chatId);
          } else if (scope.rootId) {
            previewParams.set('rootId', scope.rootId);
          }
          return json(res, 200, {
            path: file.path,
            ...await workspaceFileMetadata(file),
            sizeBytes: file.sizeBytes,
            mimeType: file.mimeType,
            previewUrl: `${SUPER_AGENT_API}/file-content?${previewParams.toString()}`,
          });
        } finally {
          await file.handle.close();
        }
      }
      if (url.pathname === '/api/super-agent/preferences') {
        if (req.method === 'GET') {
          return json(res, 200, { preferences: await superAgent.getPreferences() });
        }
        if (req.method === 'PATCH' || req.method === 'PUT') {
          const data = req.headers['content-type']?.includes('application/json') ? await input(req, 16 * 1024) : {};
          return json(res, 200, { preferences: await superAgent.updatePreferences(data) });
        }
        return json(res, 405, { error: 'Unsupported Super Agent preferences request' });
      }
      const sendConversation = async (conversation: SuperAgentChat, details?: Record<string, unknown>) =>
        json(res, 200, { ...details, conversation: await superAgent.enrichChatForDisplay(conversation) });
      if (url.pathname === '/api/super-agent/chats') {
        if (req.method === 'GET') {
          const gameId = url.searchParams.get('gameId') ?? undefined;
          if (gameId) return json(res, 200, { conversations: await superAgent.list(gameId) });
          return json(res, 200, await superAgent.listWithExternal());
        }
        if (req.method === 'POST') {
          // A first message may ride along, sized like a turn request (OPEND-6641).
          const data = req.headers['content-type']?.includes('application/json') ? await input(req, 512 * 1024) : {};
          try {
            const { turn, ...createInput } = data;
            // `turnStarted` lets a client tell this server from one that ignores `turn` during a rolling deploy.
            return turn
              ? sendConversation(await superAgent.createAndStart(createInput, turn, superAgentRuntime()), { turnStarted: true })
              : sendConversation(await superAgent.create(createInput));
          } catch (error) {
            const status = typeof (error as { status?: unknown })?.status === 'number' ? (error as { status: number }).status : undefined;
            const code = typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : undefined;
            if (status && status >= 400 && status <= 599) {
              return json(res, status, { ...(code ? { code } : {}), error: (error as Error).message });
            }
            throw error;
          }
        }
      }
      const saExternalDismiss = url.pathname.match(/^\/api\/super-agent\/external-tasks\/(game)\/([^/]+)\/dismiss$/);
      if (saExternalDismiss) {
        if (req.method !== 'POST') return json(res, 405, { error: 'Unsupported external task request' });
        const projectId = decodeURIComponent(saExternalDismiss[2]);
        const dismissed = await gameProjectsFor(store.directory, context.runtimeRoot).setSidebarHidden(projectId, true);
        if (!dismissed) return json(res, 404, { error: 'External project not found' });
        return json(res, 200, { dismissed: true });
      }
      const saBrowser = url.pathname.match(/^\/api\/super-agent\/chats\/([^/]+)\/browser\/([a-z0-9-]{1,80})(?:\/(events|command|resize|input|inspect|screenshot|console))?$/);
      const saPreviewBrowser = saBrowser ? null : url.pathname.match(/^\/api\/super-agent\/browser\/([a-z0-9-]{1,80})\/([a-z0-9-]{1,80})(?:\/(events|command|resize|input|inspect|screenshot|console))?$/);
      if (saBrowser || saPreviewBrowser) {
        const [, sessionKey, tabId, action] = (saBrowser ?? saPreviewBrowser)!;
        if (saBrowser) await superAgent.get(sessionKey);
        if (!context.runtimeRoot) throw new Error('浏览器服务尚未就绪');
        const browser = context.browser ??= new WorkspaceBrowser(context.runtimeRoot);
        const browserSession = saBrowser ? `sa-${sessionKey}` : `sa-preview-${sessionKey}`;
        if (!action && req.method === 'POST') {
          const data = await input(req);
          return json(res, 200, (await browser.open(browserSession, tabId, data.url, { width: data.width, height: data.height, dpr: data.dpr })).state);
        }
        if (!action && req.method === 'DELETE') { await browser.remove(browserSession, tabId); return json(res, 200, { closed: true }); }
        const tab = await browser.get(browserSession, tabId);
        if (action === 'events' && req.method === 'GET') { await tab.watch(res); return; }
        if (action === 'console' && req.method === 'GET') { return json(res, 200, { entries: tab.getConsoleEntries() }); }
        if (action === 'console' && req.method === 'DELETE') { tab.clearConsoleEntries(); return json(res, 200, { cleared: true }); }
        if (req.method === 'POST') {
          const data = await input(req);
          if (action === 'command') await tab.command(data.action, data.url ?? data.value);
          else if (action === 'resize') await tab.resize(data.width, data.height, data.dpr);
          else if (action === 'input') await tab.input(data);
          else if (action === 'inspect') return json(res, 200, await tab.inspectAt(data.x, data.y));
          else if (action === 'screenshot') return json(res, 200, await tab.screenshot(data.clip));
          else throw new Error('未知浏览器操作');
          return json(res, 200, tab.state);
        }
        return json(res, 405, { error: '浏览器操作不支持此请求方式' });
      }
      const saAnnotations = url.pathname.match(/^\/api\/super-agent\/chats\/([^/]+)\/annotations(?:\/([a-z0-9-]{1,80}\.png))?$/);
      if (saAnnotations) {
        const [, chatId, filename] = saAnnotations;
        if (!filename && req.method === 'POST') {
          const data = await input(req, 12 * 1024 * 1024);
          const rawUrl = typeof data.dataUrl === 'string' ? data.dataUrl : '';
          const matched = /^data:image\/png;base64,([a-z0-9+/=]+)$/i.exec(rawUrl);
          if (!matched) throw new Error('无效标注截图格式');
          const saved = await superAgent.saveAnnotationImage(chatId, Buffer.from(matched[1], 'base64'));
          return json(res, 200, {
            id: saved.id,
            screenshotUrl: `${SUPER_AGENT_API}/chats/${encodeURIComponent(chatId)}/annotations/${saved.filename}`,
            // Only where the Agent runs on this machine and can open the file by its path.
            ...(saved.path ? { screenshotPath: saved.path } : {}),
          });
        }
        if (filename && req.method === 'GET') {
          const buf = await superAgent.readAnnotationImage(chatId, filename);
          res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=3600' });
          res.end(buf);
          return;
        }
        return json(res, 405, { error: 'Unsupported Super Agent annotation request' });
      }
      const saPreviewAnnotations = url.pathname.match(/^\/api\/super-agent\/preview-annotations\/([a-z0-9-]{1,80})(?:\/([a-z0-9-]{1,80}\.png))?$/);
      if (saPreviewAnnotations) {
        const [, sessionId, filename] = saPreviewAnnotations;
        if (!filename && req.method === 'POST') {
          const data = await input(req, 12 * 1024 * 1024);
          const rawUrl = typeof data.dataUrl === 'string' ? data.dataUrl : '';
          const matched = /^data:image\/png;base64,([a-z0-9+/=]+)$/i.exec(rawUrl);
          if (!matched) throw new Error('无效标注截图格式');
          const saved = await superAgent.savePreviewAnnotationImage(sessionId, Buffer.from(matched[1], 'base64'));
          return json(res, 200, {
            id: saved.id,
            screenshotUrl: `${SUPER_AGENT_API}/preview-annotations/${encodeURIComponent(sessionId)}/${saved.filename}`,
            // Only where the Agent runs on this machine and can open the file by its path.
            ...(saved.path ? { screenshotPath: saved.path } : {}),
          });
        }
        if (filename && req.method === 'GET') {
          const buf = await superAgent.readPreviewAnnotationImage(sessionId, filename);
          res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=3600' });
          res.end(buf);
          return;
        }
        return json(res, 405, { error: 'Unsupported Super Agent preview annotation request' });
      }
      const saPreviewSnapshot = url.pathname.match(/^\/api\/super-agent\/chats\/([^/]+)\/preview-snapshot$/);
      if (saPreviewSnapshot) {
        const [, chatId] = saPreviewSnapshot;
        await superAgent.get(chatId);
        if (req.method !== 'POST') return json(res, 405, { error: 'Unsupported Super Agent snapshot request' });
        // The cloud service has no browser to take the screenshot; the annotation is sent without one (OPEND-6095).
        if (deploymentMode() === 'cloud') {
          return json(res, 501, { error: 'This game cannot be captured in the cloud. Your selection and note are sent without a screenshot.' });
        }
        if (!context.runtimeRoot) throw new Error('浏览器服务尚未就绪');
        const data = await input(req);
        const rawPath = typeof data.path === 'string' ? data.path.trim() : '';
        if (
          !rawPath
          || rawPath.includes('..')
          || rawPath.includes('\\')
          || !/^\/(?:motion-api|api)\/(?:design\/raw\/|games\/[^/]+\/play\/)[^\s#]*$/.test(rawPath)
        ) {
          throw new Error('无效预览路径');
        }
        const parsedTarget = new URL(rawPath, originUrl);
        if (parsedTarget.origin !== new URL(originUrl).origin) {
          throw new Error('无效预览路径');
        }
        parsedTarget.searchParams.delete('omBridge');
        const browser = context.browser ??= new WorkspaceBrowser(context.runtimeRoot);
        return json(res, 200, await browser.snapshot(parsedTarget.href, { width: data.width, height: data.height, dpr: 1 }));
      }
      const saQueue = url.pathname.match(/^\/api\/super-agent\/chats\/([^/]+)\/queue(?:\/([^/]+)(?:\/(send))?)?$/);
      if (saQueue) {
        const [, rawId, rawQueueId, action] = saQueue;
        const id = decodeURIComponent(rawId);
        const queueId = rawQueueId ? decodeURIComponent(rawQueueId) : undefined;
        await superAgent.resumePilot(id, superAgentRuntime());
        if (!queueId && req.method === 'POST') {
          const payload = await input(req, 512 * 1024);
          return sendConversation(await superAgent.start(id, { ...payload, followUpBehavior: 'queue' }, superAgentRuntime()));
        }
        if (queueId && !action) {
          if (req.method === 'PATCH') {
            return sendConversation(await superAgent.updateQueuedMessage(id, queueId, await input(req, 512 * 1024)));
          }
          if (req.method === 'DELETE') {
            return sendConversation(await superAgent.removeQueuedMessage(id, queueId));
          }
        }
        if (queueId && action === 'send' && req.method === 'POST') {
          return sendConversation(await superAgent.sendQueuedMessageNow(id, queueId, superAgentRuntime()));
        }
        return json(res, 405, { error: 'Unsupported Super Agent queue request' });
      }
      if (url.pathname === '/api/super-agent/feedback' && req.method === 'POST') {
        const data = await input(req, 128 * 1024);
        return json(res, 200, await superAgent.recordFeedback(data));
      }
      const saChat = url.pathname.match(/^\/api\/super-agent\/chats\/([^/]+)(?:\/(events|turn|stop|approve|compact|export|model))?$/);
      if (saChat) {
        const [, id, action] = saChat;
        // A cloud turn left running by a restart is picked up by the first request for its conversation.
        await superAgent.resumePilot(id, superAgentRuntime());
        if (!action) {
          if (req.method === 'GET') return sendConversation(await superAgent.get(id));
          if (req.method === 'PATCH') return sendConversation(await superAgent.update(id, await input(req, 64 * 1024)));
          if (req.method === 'DELETE') { await superAgent.remove(id, pilotAccess); return json(res, 200, { deleted: true }); }
        }
        if (action === 'events' && req.method === 'GET') { await superAgent.subscribe(id, res); return; }
        if (action === 'export' && req.method === 'GET') {
          const exported = await superAgent.exportLogZip(id);
          res.writeHead(200, {
            'Content-Type': 'application/zip',
            'Content-Length': exported.data.length,
            'Content-Disposition': attachmentDisposition(exported.filename, exported.filename),
            'Cache-Control': 'no-store',
          });
          res.end(exported.data);
          return;
        }
        if (req.method === 'POST') {
          const data = req.headers['content-type']?.includes('application/json') ? await input(req, 512 * 1024) : {};
          if (action === 'turn') {
            return sendConversation(await superAgent.start(id, data, superAgentRuntime()));
          }
          if (action === 'model') {
            return sendConversation(await superAgent.switchModel(id, data, superAgentRuntime()));
          }
          if (action === 'stop') return sendConversation(await superAgent.stop(id, undefined, 'cancelled', { userCancelled: true }));
          if (action === 'approve') return sendConversation(await superAgent.answer(id, data.approvalId, data.accepted, Boolean(data.alwaysAllow)));
          if (action === 'compact') {
            const { conversation, ...details } = await superAgent.compact(id);
            return sendConversation(conversation, details);
          }
        }
      }
      return json(res, 405, { error: 'Unsupported Super Agent request' });
    }
    if (motionRequest && url.pathname.startsWith('/api/assets/conversations')) {
      const chats = assetConversations(store);
      if (url.pathname === '/api/assets/conversations') {
        if (req.method === 'GET') return json(res, 200, { conversations: await chats.list() });
        if (req.method === 'POST') return json(res, 200, { conversation: await chats.create() });
      }
      const chatRoute = url.pathname.match(/^\/api\/assets\/conversations\/([^/]+)(?:\/(turn|stop|approve))?$/);
      if (chatRoute) {
        const [, id, action] = chatRoute;
        if (!action && req.method === 'GET') return json(res, 200, { conversation: await chats.get(id) });
        if (req.method === 'POST') {
          const data = await input(req, 128 * 1024);
          if (action === 'turn') return json(res, 200, { conversation: await chats.start(id, data) });
          if (action === 'stop') return json(res, 200, { conversation: await chats.stop(id) });
          if (action === 'approve') return json(res, 200, { conversation: await chats.answer(id, data.approvalId, data.accepted) });
        }
      }
      return json(res, 405, { error: 'Unsupported conversation request' });
    }
    if (motionRequest && url.pathname.startsWith('/api/project-archives/') && await projectArchiveHttp(req, res, url, store.workspaceStore ?? store, context.runtimeRoot)) return;
    if (motionRequest && url.pathname.startsWith('/api/scenarios/') && await scenarioHttp(req, res, url, store.workspaceStore ?? store)) return;
    if (motionRequest && url.pathname.startsWith('/api/assets/') && await assetHttp(req, res, url, store)) return;
    if (motionRequest && await brandKitHttp(req, res, url, store.directory, input)) return;
    if (url.pathname === '/api/games' || url.pathname.startsWith('/api/games/')) {
      // Vite preserves the original loopback Host, including its own port.
      const localPreviewUrl = host && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(host)
        ? context.localGamePreview
        : undefined;
      const gameUrl = originalUrl.pathname.startsWith('/motion-api/games') ? originalUrl : url;
      if (await gameHttp(req, res, gameUrl, (store.workspaceStore ?? store).directory, input, context.runtimeRoot, { localPreviewUrl })) return;
    }
    if (motionRequest && url.pathname.startsWith('/api/design/') && await designHttp(req, res, url, (store.workspaceStore ?? store).directory, new URL(editorUrl).origin, input, ref => new AssetLibrary(store.workspaceStore ?? store).resolve(ref))) return;
    if (motionRequest && ['/api/diagnostics', '/api/diagnostics/events'].includes(url.pathname)) {
      // Downloads are POST-only: cross-origin links must not trigger a collection.
      if (req.method !== 'POST') return json(res, 405, { error: 'POST_REQUIRED' });
      if (req.headers['sec-fetch-site'] === 'cross-site' || url.search) return json(res, 403, { error: 'DIAGNOSTIC_SCOPE_REJECTED' });
      const data = await input(req, 32 * 1024);
      if (!data || Object.keys(data).some(key => key !== 'errors') || !Array.isArray(data.errors) || data.errors.length > (url.pathname.endsWith('/events') ? 20 : 60)
        || !data.errors.every((entry: any) => entry && typeof entry === 'object' && !Array.isArray(entry) && Object.keys(entry).every(key => ['time', 'kind', 'message', 'stack'].includes(key))
          && Object.values(entry).every(value => typeof value === 'string' && value.length <= 4096))) return json(res, 400, { error: 'INVALID_DIAGNOSTIC_INPUT' });
      const state = context.diagnostics ??= { running: false, lastExport: 0, events: 0, window: Date.now() };
      const directory = (store.workspaceStore ?? store).directory;
      if (url.pathname.endsWith('/events')) {
        if (Date.now() - state.window > 60_000) { state.events = 0; state.window = Date.now(); }
        if (state.events + data.errors.length > 60) return json(res, 429, { error: 'DIAGNOSTIC_RATE_LIMITED' });
        state.events += data.errors.length;
        await recordDiagnostic(directory, data.errors);
        return json(res, 200, { accepted: data.errors.length });
      }
      if (state.running || Date.now() - state.lastExport < diagnosticLimits.cooldownMs) {
        res.setHeader('Retry-After', '30');
        return json(res, 429, { error: 'DIAGNOSTIC_RATE_LIMITED' });
      }
      state.running = true; state.lastExport = Date.now();
      try {
        const result = await collectDiagnostics({ appRoot: context.nativeRoot ?? pluginRoot, dataDirectory: directory, browserErrors: data.errors });
        res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': attachmentDisposition(result.filename),
          'Content-Length': result.data.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        res.end(result.data); return;
      } finally { state.running = false; }
    }
    if (motionRequest && url.pathname === '/api/runtime' && ['GET', 'POST'].includes(req.method!)) {
      const root = context.nativeRoot ?? pluginRoot;
      if (req.method === 'POST') {
        const data = await input(req, 1024);
        const keys = data && typeof data === 'object' ? Object.keys(data) : [];
        const isRetry = keys.length === 1 && data.retry === true;
        const isRecheck = keys.length === 1 && data.recheck === true;
        if (!isRetry && !isRecheck) return json(res, 400, { error: 'INVALID_RUNTIME_RETRY' });
        clearNativeRuntimeProbeCache();
        clearMediaRuntimeProbeCache();
        if (isRetry) await startNativePreparation(root, true);
      }
      const status = await nativeRuntimeStatus(root);
      context.ffmpeg = Boolean(status.capabilities.media);
      return json(res, 200, status);
    }
    if (motionRequest && url.pathname === '/api/update/status' && req.method === 'GET') {
      if (req.headers['sec-fetch-site'] === 'cross-site') return json(res, 403, { error: 'UPDATE_SCOPE_REJECTED' });
      const root = context.nativeRoot ?? pluginRoot;
      const directory = (store.workspaceStore ?? store).directory;
      const force = url.searchParams.get('force') === '1' || url.searchParams.get('force') === 'true';
      const automatic = url.searchParams.get('automatic') === '1' || url.searchParams.get('automatic') === 'true';
      const poll = url.searchParams.get('poll') === '1' || url.searchParams.get('poll') === 'true';
      const statusResult = await checkSourceUpdate({
        repoRoot: root,
        dataDirectory: directory,
        force,
        automatic,
        trigger: 'studio_notice',
        tracking: poll ? undefined : context.tracking,
        trackingEntrypoint: 'worker',
      });
      const updating = await isSourceUpdateApplying(directory).catch(() => false);
      const liveHead = root === pluginRoot ? resolveFullAppCommit({ rootDir: root }) : undefined;
      const restartRequired = !updating && Boolean(context.startupCommit && liveHead && liveHead !== context.startupCommit);
      if (automatic && !poll && !updating && !restartRequired && (statusResult.status === 'update_available' || statusResult.pendingApply)) {
        void scheduleBackgroundSourceUpdate({
          repoRoot: root,
          dataDirectory: directory,
          trigger: 'studio_notice',
          restartBackend: true,
          relaunchOnRestart: true,
        }).catch(() => {});
      }
      return json(res, 200, {
        ...statusResult,
        ...(updating ? { updating: true } : {}),
        ...(restartRequired ? { restartRequired: true, runningCommit: context.startupCommit, currentCommit: liveHead } : {}),
      });
    }
    if (motionRequest && url.pathname === '/api/update/apply' && req.method === 'POST') {
      if (req.headers['sec-fetch-site'] === 'cross-site') return json(res, 403, { error: 'UPDATE_SCOPE_REJECTED' });
      const root = context.nativeRoot ?? pluginRoot;
      const directory = (store.workspaceStore ?? store).directory;
      const outcome = await applySourceUpdate({
        repoRoot: root,
        dataDirectory: directory,
        automatic: false,
        restartBackend: false,
        skipIfBusy: true,
        isBusy: () => hasActiveServerOrQueuedWork(store, context),
        trigger: 'studio_notice',
        tracking: context.tracking,
        trackingEntrypoint: 'worker',
      });
      return json(res, ['failed', 'failed_rolled_back'].includes(outcome.status) ? 500 : 200, {
        ...outcome,
        restartRequired: outcome.updated,
      });
    }
    if (motionRequest && url.pathname === '/api/tracking/preferences' && ['GET', 'PUT'].includes(req.method!)) {
      const directory = (store.workspaceStore ?? store).directory;
      if (req.method === 'PUT') {
        const reason = trackingLockReason();
        if (reason) return json(res, 403, { error: 'TRACKING_DISABLED_BY_ENVIRONMENT' });
        const data = await input(req, 1024);
        if (!data || Object.keys(data).length !== 1 || typeof data.enabled !== 'boolean') return json(res, 400, { error: 'INVALID_TRACKING_PREFERENCE' });
        await saveTrackingPreference(directory, data.enabled);
      }
      const reason = trackingLockReason();
      return json(res, 200, { enabled: context.tracking?.enabled() ?? false, preference: trackingPreference(directory), locked: reason !== null, reason });
    }
    if (motionRequest && url.pathname === '/api/tracking' && req.method === 'GET') return json(res, 200, { enabled: context.tracking?.enabled() ?? false });
    // Which app opened this page (codex, claude, ...). Only the closed host bucket is returned.
    if (motionRequest && url.pathname === '/api/launch-host' && req.method === 'GET') {
      return json(res, 200, { hostAgent: resolveTrackingHost(context, url.searchParams.get('context'))?.host_agent ?? null });
    }
    if (motionRequest && url.pathname === '/api/tracking' && req.method === 'POST') {
      if (!context.tracking?.enabled()) return json(res, 200, { accepted: 0, enabled: false });
      const data = await input(req, 64 * 1024);
      if (!data || Object.keys(data).length !== 1 || !Array.isArray(data.events) || data.events.length > 16
        || !data.events.every((event: unknown) => validPending(studioEvents, event) && event.entrypoint === 'studio' && !Object.hasOwn(event, 'host_context'))) return json(res, 400, { error: 'INVALID_TRACKING_BATCH' });
      const host = resolveTrackingHost(context, url.searchParams.get('context')) ?? unknownHost;
      const statuses = data.events.map((event: object) => context.tracking!.ingest({ ...event, host_context: host }));
      const workRounds = new WorkRounds(store.workspaceStore ?? store, context.tracking);
      await Promise.allSettled(data.events.map((event: any, i: number) =>
        ['queued', 'duplicate'].includes(statuses[i]) ? workRounds.studioEdited(event) : undefined));
      return json(res, statuses.includes('full') ? 429 : 200, { accepted: statuses.filter((status: string) => status === 'queued').length });
    }
    if (motionRequest && url.pathname === '/api/phase1/call' && req.method === 'POST') {
      const data = await input(req);
      // Local Super Agent turns never reach this route: `superAgentRuntimeFor(...).phase1()` and the
      // loopback MCP server it hands to the Agent CLI both call the in-process phase-1 service, so the
      // Agent keeps writing while it holds the turn. Every request that arrives here is a Studio window
      // or an external MCP bridge (`mcp.ts` calling /motion-api/phase1/call), and those obey the same
      // soft lock the cloud phase-1 bridge enforces (OPEND-6424).
      const toolName = phase1MotionToolName(data.name);
      const argsObj = phase1MotionToolArguments(data.arguments);
      if (isPhase1MotionWriteTool(toolName, argsObj)) {
        const targetProjectId = phase1MotionWriteProjectId(toolName, argsObj, store.projectId);
        const activeAgentTurn = superAgentConversations(store, context.tracking).findActiveMotionProjectTurn(targetProjectId);
        if (activeAgentTurn) return json(res, 409, projectAgentActiveBody(activeAgentTurn, phase1MotionWriteMessage(argsObj)));
      }
      try {
        // Preserve metadata only across the local RPC bridge; public HTTP and WebMCP do not record it.
        const rpcBridge = validHostContext(data.trackingHost) && uuid.test(data.trackingContext);
        const result = await invokePhase1WithTracking(store, context, new URL(editorUrl).origin, data, rpcBridge);
        const { _upgradeLinkResult, ...visible } = result;
        return json(res, 200, rpcBridge ? result : visible);
      }
      catch (error) {
        const message = error instanceof Error ? error.message : 'Tool failed';
        const { error_code, invalid_field, validation_rule } = toolFailureFields(error);
        const settingsHandoff = (error as { settingsHandoff?: unknown })?.settingsHandoff;
        const codexRecovery = (error as { codexRecovery?: unknown })?.codexRecovery;
        const degradedVisual = extractDegradedVisualErrorFields(error);
        const availableAnimations = (error as { availableAnimations?: string[] })?.availableAnimations;
        const expectedSchema = (error as { expectedSchema?: unknown })?.expectedSchema;
        const requiredLockFields = (error as { requiredLockFields?: unknown })?.requiredLockFields;
        const availableActions = (error as { availableActions?: unknown })?.availableActions;
        const retrySafe = (error as { retrySafe?: boolean })?.retrySafe;
        const retryable = typeof (error as { retryable?: unknown })?.retryable === 'boolean'
          ? (error as { retryable: boolean }).retryable
          : undefined;
        const retryAfterMs = typeof (error as { retryAfterMs?: unknown })?.retryAfterMs === 'number'
          ? (error as { retryAfterMs: number }).retryAfterMs
          : undefined;
        const runtimeDetails = (error_code === 'NATIVE_RUNTIME_NOT_READY' || error_code === 'ASSET_MEDIA_RUNTIME_NOT_READY')
          && (error as { details?: unknown })?.details
          ? (error as { details: unknown }).details
          : undefined;
        const status = error_code === 'REQUEST_ID_CONFLICT'
          || error_code === 'REQUEST_IN_PROGRESS'
          || error_code === 'NATIVE_RUNTIME_NOT_READY'
          || error_code === 'ASSET_MEDIA_RUNTIME_NOT_READY'
          || message === 'REQUEST_ID_CONFLICT'
          || message.startsWith('REQUEST_ID_CONFLICT:')
          || message.startsWith('REQUEST_IN_PROGRESS:')
          || message.startsWith('NATIVE_RUNTIME_NOT_READY:')
          || message.startsWith('ASSET_MEDIA_RUNTIME_NOT_READY:')
          ? 409
          : 400;
        return json(res, status, { error: message, ...(error_code !== 'TOOL_FAILED' ? { code: error_code } : {}),
          ...(availableAnimations ? { availableAnimations } : {}),
          ...(expectedSchema ? { expectedSchema } : {}),
          ...(requiredLockFields ? { requiredLockFields } : {}),
          ...(availableActions ? { availableActions } : {}),
          ...(retrySafe !== undefined ? { retrySafe } : {}),
          ...(retryable !== undefined ? { retryable } : {}),
          ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
          ...(runtimeDetails ? { runtime: runtimeDetails } : {}),
          ...(invalid_field ? { invalid_field, validation_rule } : {}),
          ...(settingsHandoff ? { settingsHandoff } : {}),
          ...(codexRecovery ? { codexRecovery } : {}),
          ...(degradedVisual ?? {}),
          applied: (error as any)?.applied === false || /^(OPENDESIGN_SIGN_IN_REQUIRED|CODEX_IMAGE_CIRCUIT_OPEN|ACCOUNT_NOT_ENTITLED|ACCOUNT_SIGNED_OUT|NATIVE_RUNTIME_NOT_READY|ASSET_MEDIA_RUNTIME_NOT_READY|OPTIONS_INVALID|INVALID_|GAME_|VERSION_CONFLICT|VERSION_NOT_RESTORABLE|VERSION_NOT_FOUND|PROJECT_NOT_|PROJECT_SESSION_|PROJECT_TRASHED|PROJECT_VALIDATION_FAILED|REQUEST_ID_CONFLICT|REQUEST_IN_PROGRESS|SESSION_NOT_FOUND|MCP_TOOL_NOT_EXPOSED|EXPORT_NOT_|TEMPLATE_NOT_|WORK_CLOSED|WORK_VERSION_MISMATCH|WORK_GENERATION_UNTRACKED|WORK_ID_CONFLICT|WORK_NOT_FOUND|GENERATION_CONTENT_UNCHANGED|GENERATION_ARTIFACT_INVALID|DUPLICATE_ITEM_ID|ITEM_ID_CONFLICT|DUPLICATE_FILE_PATH|CONFLICTING_FILE_PATHS|SOURCE_BATCH_TOO_LARGE|REVIEW_VERSION_MISMATCH|REVIEW_OBJECT_MISMATCH|PREVIEW_TARGET_MISMATCH|DESTRUCTIVE_DELETE_NOT_ALLOWED|UNKNOWN_STUDIO_ACTION|VERSIONING_NOT_SUPPORTED)(?::|$)/.test(error_code !== 'TOOL_FAILED' ? error_code : message) ? false : 'unknown' });
      }
    }
    if (req.method === 'GET' && ['/api/integration', '/connect/guide', '/connect/config'].includes(url.pathname)) {
      const address = new URL(editorUrl);
      const mcpGateway = mcpHttpFor(store);
      const kernelMode = serverKernelMode();
      const isV2 = kernelMode === 'v2';
      const automationEnabled = isV2 && isAutomationEnabled();
      const legacyMcpTools = releaseRegistry.profile === 'opendesign' ? mcpRegistry('phase1').tools : mcpTools;
      const activeTools = isV2
        ? [...OPENDESIGN_KERNEL_TOOLS, ...(automationEnabled ? [opendesignAutomationTool] : [])]
        : legacyMcpTools;
      const info: IntegrationInfo = {
        ...containerIntegration({
          templateSource: templateCatalogFor(store.directory).source,
          templateEnvironment: templateCatalogFor(store.directory).environment as 'dev' | 'prod',
          kernelMode,
          mcpProfile: isV2 ? 'opendesign' : 'phase1',
          name: isV2 ? 'OpenDesign' : 'OpenMotion', version: VERSION, previewUrl: address.origin, dataDirectory: store.directory,
          transport: { type: 'stdio', command: process.execPath, args: ['--experimental-strip-types', path.join(pluginRoot, 'mcp.ts')], cwd: pluginRoot,
            env: {
              OPENDESIGN_MCP_KERNEL: kernelMode,
              ...(automationEnabled && process.env.OPENDESIGN_ENABLE_AUTOMATION ? { OPENDESIGN_ENABLE_AUTOMATION: process.env.OPENDESIGN_ENABLE_AUTOMATION } : {}),
              ...RuntimeEnv.childEnv({ dataDir: store.directory, port: address.port || '80', templateSource: templateCatalogFor(store.directory).source,
                templateEnv: runtimeEnv.get('templateEnv'), templateResourceId: runtimeEnv.get('templateResourceId'), templateLocale: runtimeEnv.get('templateLocale'), browserPath: runtimeEnv.get('browserPath') }),
              ...Object.fromEntries(['HYPERFRAMES_BROWSER_PATH', 'HYPERFRAMES_FFMPEG_PATH', 'HYPERFRAMES_FFPROBE_PATH', 'FFMPEG_PATH', 'FFPROBE_PATH'].filter(key => process.env[key]).map(key => [key, process.env[key]!])),
            } },
          tools: activeTools.map(({ name, description }) => ({ name, description })),
        }, runtimeEnv.get('containerName')),
        httpTransport: {
          type: 'streamable-http',
          url: `${publicOrigin}${MCP_HTTP_PATH}`,
          authScheme: 'bearer',
          authRequired: mcpGateway.isAuthRequired(),
        },
      };
      if (url.pathname === '/api/integration') return json(res, 200, info);
      const selected = integrationHost(url.searchParams.get('host'));
      if (url.pathname === '/connect/guide') {
        const id = url.searchParams.get('template');
        const recipe = id ? '\n\n' + templateRecipe(await templateCatalogFor(store.directory).get(id)) : '';
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end(agentGuide(info, selected) + recipe);
      }
      const config = integrationConfig(info, selected);
      res.writeHead(200, { 'Content-Type': config.contentType, 'Content-Disposition': attachmentDisposition(config.filename) });
      return res.end(config.text);
    }
    if (req.method === 'GET' && /^\/connect\/?$/.test(url.pathname)) {
      res.writeHead(302, { Location: '/?panel=connections&host=' + integrationHost(url.searchParams.get('host')) }); return res.end();
    }
    if (url.pathname === '/api/health' && req.method === 'GET') {
      if (context.ffmpeg === undefined && context.ffmpegPromise) {
        await Promise.race([context.ffmpegPromise, new Promise<void>(resolve => setTimeout(resolve, 150))]);
      }
      const nativeRuntime = await nativeRuntimeStatus(context.nativeRoot ?? pluginRoot);
      return json(res, 200, {
        service: 'motion-preview', protocol: 2, version: VERSION, dataDirectory: store.directory, mcp: phase1McpCapabilities,
        engine: 'hyperframes', engineVersion: HYPERFRAMES_VERSION, editor: 'opendesign-motion', nativeRuntime, ffmpeg: nativeRuntime.managed ? nativeRuntime.capabilities.media : Boolean(context.ffmpeg),
        ready: Boolean(context.runtimeRoot && (!context.studio || context.studio.alive())), editorReady: Boolean(context.studio?.alive()), activeWork: await hasActiveServerOrQueuedWork(store, context), ...(context.lastActivityAt ? { lastActivityAt: context.lastActivityAt } : {}), studioUrl: context.studio?.alive() ? editorUrl : undefined, nativeStudioUrl: context.studio?.url,
        ...(context.runtimeRoot ? { hyperframesCli: cliPath(context.runtimeRoot), authoringGuide: path.join(context.runtimeRoot, 'node_modules/hyperframes/dist/skills/hyperframes/SKILL.md') } : {}),
      });
    }
    if (motionRequest && url.pathname === '/api/preview/open' && req.method === 'POST') {
      await openEditor(store, context);
      return json(res, 200, { studioUrl: editorUrl, ...(await store.status()) });
    }
    if (url.pathname === '/api/studio' && req.method === 'GET') {
      if (!context.studio?.alive()) return json(res, 503, { error: 'Hyperframes Studio 尚未就绪，请重新打开预览并检查 studio.log' });
      return json(res, 200, { url: editorUrl, projectDirectory: store.projectDirectory, projectId: store.projectCatalog().activeId });
    }
    if (motionRequest && deploymentMode() === 'cloud' && /^\/api\/settings\/(?:agents(?:\/|$)|default-agent$)/.test(url.pathname)) {
      // Agents installed on the server's machine are never offered in the cloud.
      if (url.pathname === '/api/settings/agents' && req.method === 'GET') return json(res, 200, { agents: [], default: null });
      return json(res, 403, { error: 'Local Agents are not available in the cloud', code: 'RUNTIME_NOT_AVAILABLE' });
    }
    if (motionRequest && url.pathname.startsWith('/api/settings/')) {
      const gateway = gatewayFor(store, context.tracking);
      if (!gateway.account.options.track && context.tracking) {
        gateway.account.options.track = (record, host) => context.tracking?.track('account_sign_in_result', record, undefined, undefined, host);
      }
      const agents = localAgentsFor(store.directory);
      if (url.pathname === '/api/settings/agents' && req.method === 'GET') return json(res, 200, await agents.list());
      if (url.pathname === '/api/settings/agents/check' && req.method === 'POST') return json(res, 200, await agents.warmup());
      if (url.pathname === '/api/settings/default-agent' && req.method === 'PUT') { const body = await input(req); await agents.choose(body.choice); return json(res, 200, { ok: true }); }
      const agentAction = url.pathname.match(/^\/api\/settings\/agents\/([a-z0-9-]+)\/(inspect|models|prepare|open)$/);
      if (agentAction && req.method === 'POST') {
        const [, id, action] = agentAction;
        if (action === 'inspect') return json(res, 200, await agents.inspect(id));
        const body = await input(req);
        if (action === 'models') { await agents.addModel(id, body.model); return json(res, 200, { ok: true }); }
        if (!['login', 'launch'].includes(body.action)) throw new Error('Invalid Agent action');
        const choice = { agent: id, model: body.model ?? 'default', ...(body.reasoning ? { reasoning: body.reasoning } : {}) };
        const plan = await agents[action === 'open' ? 'open' : 'prepare'](choice, store.projectDirectory, new URL(editorUrl).origin, body.action);
        return json(res, 200, plan);
      }
      if (url.pathname === '/api/settings/providers' && req.method === 'GET') return json(res, 200, await providerDirectory(gateway));
      if (url.pathname === '/api/settings/providers' && req.method === 'POST') return json(res, 200, { id: await gateway.connections.configure(null, await input(req)) });
      const provider = url.pathname.match(/^\/api\/settings\/providers\/([a-z0-9-]+)(\/sync|\/models)?$/);
      if (provider) {
        const id = provider[1];
        if (!provider[2] && req.method === 'PUT') return json(res, 200, await gateway.configureProvider(id, await input(req)));
        if (!provider[2] && req.method === 'DELETE') { await gateway.connections.remove(id); return json(res, 200, { ok: true }); }
        if (provider[2] === '/sync' && req.method === 'POST') { await syncProvider(gateway, id); return json(res, 200, { ok: true }); }
        if (provider[2] === '/models' && req.method === 'POST') {
          const body = await input(req);
          if (isMediaProvider(id)) {
            modelMetadata(body);
            const model = await gateway.registerModel({ ...body, provider: id, modality: body.kind, mode: body.kind === 'audio' ? 'text-to-speech' : `text-to-${body.kind}` });
            await gateway.connections.updateMetadata(model.model.id, body);
            return json(res, 200, model);
          }
          return json(res, 200, await gateway.connections.saveModel(id, body));
        }
      }
      if (url.pathname === '/api/settings/models' && req.method === 'PUT') {
        const body = await input(req);
        if (typeof body.id !== 'string' || body.enabled !== null && typeof body.enabled !== 'boolean') throw new Error('Invalid model update');
        await gateway.connections.updateModel(body.id, body.enabled); return json(res, 200, { ok: true });
      }
      if (url.pathname === '/api/settings/models' && req.method === 'PATCH') {
        const body = await input(req), directory = await providerDirectory(gateway);
        if (typeof body.id !== 'string' || !directory.models.some(model => model.id === body.id)) throw new Error('Model not found');
        await gateway.connections.updateMetadata(body.id, body); return json(res, 200, { ok: true });
      }
      if (url.pathname === '/api/settings/default-model' && req.method === 'PUT') {
        const body = await input(req); await setDefaultModel(gateway, body.kind, body.model); return json(res, 200, { ok: true });
      }
      if (url.pathname === '/api/settings/account' && req.method === 'GET') return json(res, 200, await gateway.account.summary(url.searchParams.get('refresh') === 'true'));
      if (url.pathname === '/api/settings/account/login' && req.method === 'POST') {
        const { loginAttribution, trackingContext } = await accountAttribution(req);
        const rawHeader = req.headers['x-tracking-context'];
        const trackingToken = (Array.isArray(rawHeader) ? rawHeader[0] : rawHeader)
          ?? url.searchParams.get('tracking_context')
          ?? url.searchParams.get('context')
          ?? (typeof trackingContext === 'string' ? trackingContext : undefined);
        const hostContext = context.tracking?.enabled() ? resolveTrackingHost(context, trackingToken) : undefined;
        return json(res, 200, await gateway.account.login({ ...loginAttribution, ...(hostContext ? { hostContext } : {}) }));
      }
      if (url.pathname === '/api/settings/account/cancel' && req.method === 'POST') return json(res, 200, await gateway.account.cancel());
      if (url.pathname === '/api/settings/account/logout' && req.method === 'POST') return json(res, 200, await gateway.account.logout());
      if (url.pathname === '/api/settings/account/subscription' && req.method === 'POST') {
        const { subscriptionAttribution } = await accountAttribution(req);
        return json(res, 200, await gateway.account.openSubscription(undefined, subscriptionAttribution));
      }
      return json(res, 404, { error: 'Settings endpoint not found' });
    }
    if (motionRequest && url.pathname.startsWith('/api/capabilities')) {
      if (url.pathname === '/api/capabilities' && req.method === 'GET') {
        const action = url.searchParams.get('action') ?? undefined;
        const capabilityId = url.searchParams.get('capabilityId') ?? undefined;
        const modality = url.searchParams.get('modality') ?? undefined;
        const includeComingSoon = url.searchParams.get('includeComingSoon') !== 'false';
        const refresh = url.searchParams.get('refresh') === 'true';
        const offsetParam = url.searchParams.get('offset');
        const limitParam = url.searchParams.get('limit');
        const refCountParam = url.searchParams.get('referenceCount');
        const offset = offsetParam !== null ? Number(offsetParam) : undefined;
        const limit = limitParam !== null ? Number(limitParam) : undefined;
        const referenceCount = refCountParam === null
          ? undefined
          : (/^\d+$/.test(refCountParam) ? Number.parseInt(refCountParam, 10) : Number.NaN);
        if (action === 'catalog') {
          if (refresh) await syncCapabilityRemoteConfig(store).catch(() => {});
          return json(res, 200, { capabilities: await loadCapabilityCatalog(store) });
        }
        return json(
          res,
          200,
          await capabilityDiscover(
            store,
            action === 'quote' && capabilityId
              ? { action: 'quote', capabilityId, model: url.searchParams.get('model') ?? undefined, ...(referenceCount !== undefined ? { referenceCount } : {}) }
              : capabilityId
                ? { action: 'describe', capabilityId, refresh, ...(referenceCount !== undefined ? { referenceCount } : {}) }
                : { action: 'list', modality, includeComingSoon, refresh, ...(offset !== undefined ? { offset } : {}), ...(limit !== undefined ? { limit } : {}) },
            context.tracking,
            'gui',
          ),
        );
      }
      if (url.pathname === '/api/capabilities/sync' && req.method === 'POST') {
        const synced = await syncCapabilityRemoteConfig(store);
        return json(res, 200, { total: synced.length });
      }
      if (url.pathname === '/api/capabilities/run' && req.method === 'POST') {
        const body = await input(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw new ToolInputError('arguments must be an object', 'arguments', 'invalid_type');
        }
        const isDryRun = parseDryRunFlag(body.dryRun);
        if (!isDryRun && !context.studio?.alive()) {
          const cap = typeof body?.capabilityId === 'string' ? findCapability(body.capabilityId) : undefined;
          const resolvedModality = isMediaTelemetryModality(cap?.modality)
            ? cap.modality
            : isMediaTelemetryModality(body?.modality) ? body.modality : undefined;
          if (resolvedModality && cap?.executor.kind !== 'service') {
            const { referenceCount, isEdit } = extractRequestReferenceMeta(body);
            recordPreGatewayRejection(context.tracking, {
              modality: resolvedModality,
              executorKind: cap?.executor.kind === 'script' ? 'script' : 'gateway',
              capabilityId: typeof body?.capabilityId === 'string' ? body.capabilityId : undefined,
              spatialKind: spatialKindForCapability(cap?.id),
              entrySurface: 'studio',
              destination: 'library',
              referenceCount,
              isEdit,
              hasIdempotencyKey: typeof body?.requestId === 'string' && body.requestId.length > 0,
              parameters: body?.parameters && typeof body.parameters === 'object' && !Array.isArray(body.parameters) ? body.parameters : undefined,
              reason: 'STUDIO_NOT_OPEN',
              category: 'runtime_unavailable',
            });
          }
          return json(res, 503, { error: 'Open the Studio before generating media' });
        }
        return json(res, isDryRun ? 200 : 202, await capabilityRun(store, { action: 'run', ...body }, context.tracking, 'gui'));
      }
      return json(res, 404, { error: 'Unknown capability center operation' });
    }
    if (motionRequest && (url.pathname.startsWith('/api/models') || url.pathname.startsWith('/api/generations'))) {
      const gateway = gatewayFor(store, context.tracking);
      if (url.pathname === '/api/models/capabilities' && req.method === 'GET') {
        const result = await gateway.status(url.searchParams.get('refresh') === 'true');
        res.setHeader('X-Gateway-Catalog-Version', String(gateway.catalogVersion));
        return json(res, 200, result);
      }
      if (url.pathname === '/api/models' && req.method === 'GET') {
        const result = await gateway.listModels({
          provider: url.searchParams.get('provider') ?? undefined, modality: url.searchParams.get('modality') ?? undefined,
          query: url.searchParams.get('query') ?? '', refresh: url.searchParams.get('refresh') === 'true',
          offset: Number(url.searchParams.get('offset') ?? 0), limit: Number(url.searchParams.get('limit') ?? 100),
        });
        res.setHeader('X-Gateway-Catalog-Version', String(gateway.catalogVersion));
        return json(res, 200, result);
      }
      const reference = url.pathname.match(/^\/api\/models\/providers\/([a-z0-9-]+)\/reference$/);
      if (reference && req.method === 'GET' && (isMediaProvider(reference[1]) || reference[1] === 'account' || reference[1] === 'compatible')) {
        const guide = await getWorkflow(registeredProvider(reference[1])?.reference ?? 'compatible', 'media');
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end(guide.content);
      }
      const provider = url.pathname.match(/^\/api\/models\/providers\/([a-z0-9-]+)$/);
      if (provider && req.method === 'PUT') return json(res, 200, await gateway.configureProvider(provider[1], await input(req)));
      const route = url.pathname.match(/^\/api\/models\/routes\/([a-z]+)$/);
      if (route && req.method === 'PUT') return json(res, 200, await gateway.setRoute(route[1], (await input(req)).model));
      if (url.pathname === '/api/models/custom' && req.method === 'POST') return json(res, 200, await gateway.registerModel(await input(req)));
      if (url.pathname === '/api/generations' && req.method === 'POST') {
        if (!context.studio?.alive()) {
          const body = await input(req).catch(() => undefined);
          if (isMediaTelemetryModality(body?.modality)) {
            const { referenceCount, isEdit } = extractRequestReferenceMeta(body);
            recordPreGatewayRejection(context.tracking, {
              modality: body.modality,
              executorKind: 'gateway',
              capabilityId: typeof body?.capabilityId === 'string' ? body.capabilityId : typeof body?.library?.capabilityId === 'string' ? body.library.capabilityId : undefined,
              entrySurface: 'studio',
              destination: body?.library ? 'library' : 'project',
              referenceCount,
              isEdit,
              hasIdempotencyKey: typeof body?.idempotencyKey === 'string' && body.idempotencyKey.length > 0,
              parameters: body?.parameters && typeof body.parameters === 'object' && !Array.isArray(body.parameters) ? body.parameters : undefined,
              reason: 'STUDIO_NOT_OPEN',
              category: 'runtime_unavailable',
            });
          }
          return json(res, 503, { error: 'Open the Studio before generating media' });
        }
        return json(res, 202, { job: await gateway.submit(await input(req), undefined, { entrySurface: 'studio' }) });
      }
      if (url.pathname === '/api/generations' && req.method === 'GET') {
        const jobs = (await gateway.listJobs(url.searchParams.get('projectId') ?? undefined)).slice(0, 100);
        res.setHeader('X-Gateway-Catalog-Version', String(gateway.catalogVersion));
        return json(res, 200, { jobs });
      }
      const generation = url.pathname.match(/^\/api\/generations\/([a-f0-9-]+)(\/cancel)?$/);
      if (generation && req.method === 'GET' && !generation[2]) return json(res, 200, { job: await gateway.getJob(generation[1]) });
      if (generation && req.method === 'POST' && generation[2]) return json(res, 200, { job: await gateway.cancel(generation[1], { source: 'studio' }) });
      return json(res, 404, { error: 'Unknown model gateway operation' });
    }
    if (url.pathname === '/api/templates' && req.method === 'GET') return json(res, 200, { templates });
    const templateSource = url.pathname.match(/^\/api\/template-source\/([a-z][a-z0-9-]+)\/(.+)$/);
    if (templateSource && req.method === 'GET') {
      const name = decodeURIComponent(templateSource[2]);
      const mime: Record<string, string> = { '.html': 'text/html', '.md': 'text/plain', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.m4v': 'video/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac' };
      const type = mime[path.extname(name).toLowerCase()] || 'application/octet-stream';
      try {
        const catalog = templateCatalogFor(store.directory);
        let bytes = await catalog.sourceFile(templateSource[1], name);
        if (name === 'viewer/guide.js') {
          bytes = Buffer.from(bytes.toString().replaceAll("location.protocol==='file:'?'*':location.origin", "(location.protocol==='file:' || location.origin === 'null') ? '*' : location.origin"));
        }
        if (name === 'preview.html' && url.searchParams.get('raw') !== '1') {
          const template = await catalog.get(templateSource[1]);
          bytes = Buffer.from(upgradeTemplateGuidePage(bytes.toString(), { id: template.id, title: template.title, brand: template.brand,
            sourceUrl: template.sourceUrl, previewUrl: template.previewUrl, posterUrl: template.posterUrl, hasHtmlProject: template.hasHtmlProject,
            ...(!authoredTemplateGuide(bytes.toString()) ? { motionDocument: (await catalog.sourceFile(template.id, 'motion.md')).toString() } : {}) }));
        }
        else if (name === 'preview.html' && url.searchParams.get('stage') === '1') bytes = Buffer.from(compactNativeGuideStage(bytes.toString()));
        res.writeHead(200, { 'Content-Type': type, 'Content-Length': bytes.length,
          ...(name === 'motion.md' && url.searchParams.get('download') === '1' ? { 'Content-Disposition': 'attachment; filename="motion.md"' } : {}) }); res.end(bytes); return;
      } catch (error) {
        if ((error as { code?: string }).code === 'TEMPLATE_LFS_NOT_FETCHED')
          return json(res, 409, { code: 'TEMPLATE_LFS_NOT_FETCHED', error: (error as Error).message });
        return json(res, 404, { error: 'Template source file not found' });
      }
    }
    if (url.pathname === '/api/template-catalog' && req.method === 'GET') return json(res, 200, await templateCatalogFor(store.directory).page({
      locale: url.searchParams.get('locale') || undefined,
      category: url.searchParams.get('category') || 'featured', query: url.searchParams.get('query') || '',
      offset: Number(url.searchParams.get('offset') || 0), limit: Number(url.searchParams.get('limit') || 6), grouped: url.searchParams.get('grouped') === 'true',
      covered: url.searchParams.get('covered') === 'true',
    }));
    if (motionRequest && url.pathname === '/api/projects' && req.method === 'GET') return json(res, 200, store.projectCatalog());
    if (motionRequest && url.pathname === '/api/modes' && req.method === 'GET') return json(res, 200, { modes: creationModes, viewers: artifactViewers });
    if (motionRequest && url.pathname === '/api/sessions' && req.method === 'GET') {
      const { sessions, activeSessionId } = store.projectCatalog(); return json(res, 200, { sessions, activeSessionId });
    }
    if (motionRequest && url.pathname === '/api/sessions' && req.method === 'POST') {
      const session = await createSession(store, await input(req));
      return json(res, 201, { sessionId: session.id, session });
    }
    const browserRoute = motionRequest ? url.pathname.match(/^\/api\/sessions\/([a-z0-9-]+)\/browser\/([a-z0-9-]{1,80})(?:\/(events|command|resize|input))?$/) : null;
    if (browserRoute) {
      const [, sessionId, tabId, action] = browserRoute;
      await store.session(sessionId);
      if (!context.runtimeRoot) throw new Error('浏览器服务尚未就绪');
      const browser = context.browser ??= new WorkspaceBrowser(context.runtimeRoot);
      if (!action && req.method === 'POST') {
        const data = await input(req);
        return json(res, 200, (await browser.open(sessionId, tabId, data.url, { width: data.width, height: data.height, dpr: data.dpr })).state);
      }
      if (!action && req.method === 'DELETE') { await browser.remove(sessionId, tabId); return json(res, 200, { closed: true }); }
      const tab = await browser.get(sessionId, tabId);
      if (action === 'events' && req.method === 'GET') { await tab.watch(res); return; }
      if (req.method === 'POST') {
        const data = await input(req);
        if (action === 'command') await tab.command(data.action, data.url);
        else if (action === 'resize') await tab.resize(data.width, data.height, data.dpr);
        else if (action === 'input') await tab.input(data);
        else throw new Error('未知浏览器操作');
        return json(res, 200, tab.state);
      }
      return json(res, 405, { error: '浏览器操作不支持此请求方式' });
    }
    const sessionRoute = motionRequest ? url.pathname.match(/^\/api\/sessions\/([a-z0-9-]+)(?:\/(messages|artifacts|open))?$/) : null;
    if (sessionRoute) {
      const [, id, action] = sessionRoute;
      if (req.method === 'GET' && !action) return json(res, 200, await store.session(id));
      if (req.method === 'PATCH' && !action) return json(res, 200, await store.renameSession(id, (await input(req)).title));
      if (req.method === 'POST' && action === 'messages') { const data = await input(req); return json(res, 201, await store.addSessionMessage(id, data.id, data.content, data.role)); }
      if (req.method === 'POST' && (action === 'open' || action === 'artifacts')) {
        const data = await input(req); revision(data.expectedRevision);
        const session = await store.session(id);
        if (action === 'open') {
          if (!session.artifacts.length && !data.projectId) return json(res, 200, await store.selectSession(id));
          const selectable = data.projectId ? session : availableSession(session, new Set(store.projectCatalog().projects.filter(project => project.trashedAt).map(project => project.id)));
          if (!selectable) throw new Error('PROJECT_TRASHED: 工程已在回收站');
          const artifact = data.projectId ? selectable.artifacts.find(item => item.projectId === data.projectId) : selectable.artifacts.find(item => item.id === selectable.activeArtifactId) ?? selectable.artifacts[0];
          if (!artifact) throw new Error('该产物不属于此会话');
          return json(res, 200, await openProject(store, context, new URL(editorUrl).origin, data.expectedRevision, { projectId: artifact.projectId }, data.expectedProjectId));
        }
        return json(res, 201, await createArtifact(store, context, new URL(editorUrl).origin, session, data));
      }
    }
    if (motionRequest && url.pathname === '/api/projects' && req.method === 'POST') {
      const data = await input(req); revision(data.expectedRevision);
      const title = validateProjectTitle(data.title ?? `未命名项目 ${store.projectCatalog().projects.length + 1}`);
      const instruction = data.instruction === undefined ? undefined : validateInstruction(data.instruction);
      return json(res, 201, await legacyCreation(store, context, new URL(editorUrl).origin, { ...data, title, instruction }));
    }
    const conversation = motionRequest ? url.pathname.match(/^\/api\/projects\/([a-z0-9-]+)\/conversation$/) : null;
    if (conversation && req.method === 'GET') return json(res, 200, await store.conversation(conversation[1]));
    if (conversation && req.method === 'POST') {
      const data = await input(req);
      return json(res, 201, await store.addProjectMessage(conversation[1], data.id, data.content));
    }
    const renameProject = motionRequest ? url.pathname.match(/^\/api\/projects\/([a-z0-9-]+)$/) : null;
    if (renameProject && req.method === 'PATCH') {
      const activeAgentTurn = superAgentConversations(store, context.tracking).findActiveMotionProjectTurn(renameProject[1]);
      if (activeAgentTurn) return json(res, 409, projectAgentActiveBody(activeAgentTurn, PROJECT_AGENT_ACTIVE_RENAME_MESSAGE));
      const data = await input(req);
      const expectedTitle = typeof data.expectedTitle === 'string' ? data.expectedTitle : undefined;
      const requestId = typeof data.requestId === 'string' && data.requestId.trim()
        ? data.requestId.trim()
        : crypto.randomUUID();
      return json(
        res,
        200,
        await store.renameProject(
          renameProject[1],
          data.title,
          expectedTitle !== undefined ? { expectedTitle, requestId } : undefined,
        ),
      );
    }
    const poster = url.pathname.match(/^\/api\/templates\/([a-z-]+)\/poster$/);
    if (poster && req.method === 'GET') {
      if (!lookupTemplate(poster[1])) return json(res, 404, { error: '模板不存在' });
      const image = await readFile(path.join(pluginRoot, 'template-library', poster[1], 'poster.jpg'));
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': image.length }); res.end(image); return;
    }
    const openTemplate = url.pathname.match(/^\/api\/templates\/([A-Za-z0-9_-]+)\/open$/);
    const openSaved = motionRequest ? url.pathname.match(/^\/api\/projects\/([a-z0-9-]+)\/open$/) : null;
    if ((openTemplate || openSaved) && req.method === 'POST') {
      const data = await input(req); revision(data.expectedRevision);
      return json(res, 200, openTemplate ? await legacyCreation(store, context, new URL(editorUrl).origin, { ...data, templateId: openTemplate[1] }) : await openProject(store, context, new URL(editorUrl).origin, data.expectedRevision, { projectId: openSaved![1] }, data.expectedProjectId));
    }
    if (url.pathname === '/api/project/status' && req.method === 'GET') {
      const status = await store.status();
      return json(res, 200, {
        ...status,
        activeAgentTurn: superAgentConversations(store, context.tracking).findActiveMotionProjectTurn(status.projectId),
        historyRestoreError: context.phase1?.restoreErrors.get(store.projectId) ?? null,
      });
    }
    if (url.pathname === '/api/project' && req.method === 'GET') return json(res, 200, await store.get());
    if (url.pathname === '/api/project' && req.method === 'PUT') {
      const activeAgentTurn = superAgentConversations(store, context.tracking).findActiveMotionProjectTurn(store.projectId);
      if (activeAgentTurn) return json(res, 409, projectAgentActiveBody(activeAgentTurn, PROJECT_AGENT_ACTIVE_MESSAGE));
      const data = await input(req); revision(data.expectedRevision);
      return json(res, 200, await store.writeFiles(data.expectedRevision, data.files));
    }
    if (url.pathname === '/api/export' && req.method === 'POST') {
      if (!context.runtimeRoot) return json(res, 503, { error: 'Hyperframes 服务尚未就绪' });
      await requireNativeRuntime(context.nativeRoot ?? pluginRoot, 'export');
      const data = await input(req); revision(data.expectedRevision);
      const job = await store.requestExport(data.expectedRevision);
      context.tracking?.track('task_accepted', { task_id: job.id, task_type: 'export', ...(job.projectId ? { project_id: job.projectId } : {}),
        accepted_at: new Date(job.acceptedAt ?? job.createdAt).toISOString(), deadline_at: new Date(job.deadlineAt ?? job.expiresAt).toISOString() });
      return json(res, 202, { job });
    }
    const download = url.pathname.match(/^\/api\/exports\/([a-f0-9-]{36})\/file$/);
    if (download && req.method === 'GET') {
      const job = await store.job(download[1]);
      if (!job || job.id !== download[1] || job.state !== 'completed') return json(res, 404, { error: '视频尚未完成或任务不存在' });
      const filename = store.exportPath(job);
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': (await stat(filename)).size, 'Content-Disposition': renderDownloadDisposition(store.projectCatalog().projects.find(p => p.id === (job.projectId ?? store.projectId))?.title, '.mp4') });
      await new Promise<void>((resolve, reject) => {
        const stream = createReadStream(filename);
        stream.on('error', reject); res.on('finish', resolve); res.on('close', () => { stream.destroy(); resolve(); }); stream.pipe(res);
      });
      return;
    }
    if (!motionRequest && (url.pathname.startsWith('/api/') || url.pathname === '/__hyperframes_config')) {
      if (context.phase1Mutation) await context.phase1Mutation;
      const scopedProject = url.pathname.match(/^\/api\/projects\/([^/]+)/);
      if (scopedProject) store.forProject(decodeURIComponent(scopedProject[1]));
      if (!context.studio?.alive()) return json(res, 503, { error: '编辑服务尚未就绪' });
      const capability = nativeRouteCapability(req.method!, url.pathname);
      if (capability) await requireNativeRuntime(context.nativeRoot ?? pluginRoot, capability);
      const renderFile = url.searchParams.get('download') === '1'
        && url.pathname.match(/^\/api\/projects\/([^/]+)\/renders\/file\/[^/]+(\.(?:mp4|mov|webm|gif))$/i);
      const disposition = renderFile ? renderDownloadDisposition(
        store.projectCatalog().projects.find(p => p.id === decodeURIComponent(renderFile[1]))?.title, renderFile[2],
      ) : undefined;
      return await proxyStudio(req, res, url, context.studio.url, disposition);
    }
    if (req.method !== 'GET') return json(res, 405, { error: '不支持此操作' });
    if (await serveEditorFile(url, res, req)) return;
    return json(res, 404, { error: 'Not found' });
  } catch (error) {
    if (res.headersSent) res.destroy();
    else {
      const message = error instanceof Error ? error.message : '操作失败';
      const runtimeErrorCode = (error as any).code === 'NATIVE_RUNTIME_NOT_READY'
        || (error as any).code === 'ASSET_MEDIA_RUNTIME_NOT_READY'
        || message.startsWith('NATIVE_RUNTIME_NOT_READY:')
        || message.startsWith('ASSET_MEDIA_RUNTIME_NOT_READY:')
        ? ((error as any).code || (message.startsWith('ASSET_MEDIA_RUNTIME_NOT_READY:') ? 'ASSET_MEDIA_RUNTIME_NOT_READY' : 'NATIVE_RUNTIME_NOT_READY'))
        : undefined;
      const status = error instanceof CloudTurnError
        ? error.status
        : message === 'UNAUTHORIZED' ? 401
        : message === 'UNAUTHORIZED_FILE_ROOT' ? 403
        : message === 'CONVERSATION_NOT_FOUND'
        || message === 'UPLOAD_NOT_FOUND'
        || message === 'FILE_NOT_FOUND'
        || message === 'FILE_ROOT_NOT_FOUND'
          ? 404
          : message === GAME_FILES_UNAVAILABLE || error instanceof CatalogUnavailableError
            ? 503
          : message === 'REQUEST_ID_CONFLICT'
            || message.startsWith('REQUEST_ID_CONFLICT:')
            || message.startsWith('PROJECT_NAME_CONFLICT:')
            || message.startsWith('REQUEST_IN_PROGRESS:')
            || error instanceof Conflict
            || Boolean(runtimeErrorCode)
            ? 409
            : 400;
      const structuredErrorCode = (error as { code?: unknown })?.code;
      json(res, status, {
        error: message,
        ...(error instanceof ToolInputError
          ? { code: error.code, invalid_field: error.invalid_field, validation_rule: error.validation_rule }
          : message.startsWith('PROJECT_NAME_CONFLICT:')
            ? { code: 'PROJECT_NAME_CONFLICT' }
            : structuredErrorCode === 'ACCOUNT_NOT_ENTITLED' || structuredErrorCode === 'ACCOUNT_SIGNED_OUT'
              ? { code: structuredErrorCode }
              : {}),
        ...(runtimeErrorCode
          ? {
              code: runtimeErrorCode,
              applied: false,
              ...(typeof (error as any).retryable === 'boolean' ? { retryable: (error as any).retryable } : {}),
              ...(typeof (error as any).retryAfterMs === 'number' ? { retryAfterMs: (error as any).retryAfterMs } : {}),
              ...((error as any).details ? { runtime: (error as any).details } : {}),
            }
          : {}),
        ...(error instanceof CloudTurnError ? { code: error.code } : {}),
      });
    }
  }
}

// The server listens on loopback unless APP_BIND_HOST selects a wildcard address. A container sets
// 0.0.0.0 so its port can be published. Specific addresses are rejected: the readiness probe and the
// URLs handed to Agents use 127.0.0.1, which only loopback and wildcard listeners answer.
const bindHosts = ['127.0.0.1', '0.0.0.0', '::'];
export function bindHost(environment: NodeJS.ProcessEnv = process.env) {
  const value = runtimeEnv.with(environment).get('bindHost');
  if (!value) {
    return '127.0.0.1';
  }
  if (!bindHosts.includes(value)) {
    throw new Error(`${RuntimeEnv.nameOf('bindHost')} 只支持 127.0.0.1、0.0.0.0 或 ::`);
  }
  return value;
}

export async function startServer(store = sharedStore, port = runtimeEnv.number('port', 4173), options: { editor?: boolean; fallbackIfPortBusy?: boolean; editorToken?: string; confirmPublish?: typeof confirmPublishInDesktop; privateHandler?: (req: IncomingMessage, res: ServerResponse) => Promise<boolean> } = { editor: runtimeEnv.get('headless') !== '1' }) {
  // Resolve the address before any child process starts, so an invalid value leaves no editor running.
  const host = bindHost();
  const sandboxWarning = designExportSandboxWarning();
  if (sandboxWarning) console.warn(sandboxWarning);
  const managementTokenFile = runtimeEnv.get('mcpManagementTokenFile');
  const mcpManagementToken = managementTokenFile
    ? (await readFile(managementTokenFile, 'utf8').catch(() => {
      throw new Error('Cannot read the MCP management credential file');
    })).trim()
    : undefined;
  if (mcpManagementToken !== undefined && !/^[a-f0-9]{64}$/.test(mcpManagementToken)) {
    throw new Error('The MCP management credential file must contain 64 lowercase hexadecimal characters');
  }
  const approvalCredentialFile = runtimeEnv.get('publishApprovalTokenFile');
  const publishApprovalCredential = approvalCredentialFile
    ? (await readFile(approvalCredentialFile, 'utf8').catch(() => {
      throw new Error('Cannot read the publication approval credential file');
    })).trim()
    : undefined;
  if (publishApprovalCredential !== undefined && !/^[a-f0-9]{64}$/.test(publishApprovalCredential)) {
    throw new Error('The publication approval credential file must contain 64 lowercase hexadecimal characters');
  }
  if (publishApprovalCredential && [mcpManagementToken, options.editorToken].includes(publishApprovalCredential)) {
    throw new Error('Use a distinct publication approval credential');
  }
  await access(path.join(pluginRoot, 'studio/build/index.html')).catch(() => { throw new Error('编辑器尚未构建，请先运行 npm run build:studio。'); });
  const runtimeRoot = await ensureRuntime(store.directory, false);
  const [, , tracking] = await Promise.all([
    configureNativeEnvironment(pluginRoot),
    recoverProjectTransactions(store, runtimeRoot),
    createAppTracking(store.directory, 'mcp'),
  ]);
  void startNativePreparation(pluginRoot).catch(error => console.error('Native preparation could not start: ' + error.message));
  const context: Service = {
    runtimeRoot,
    nativeRoot: pluginRoot,
    startupCommit: resolveFullAppCommit({ rootDir: pluginRoot }),
    studioPort: !port || port === 65535 ? 4174 : port + 1,
    editorToken: options.editorToken,
    confirmPublish: options.confirmPublish,
    mcpManagementToken,
    publishApprovalCredential,
    tracking,
  };
  const ffmpegPromise = resolveEffectiveMediaBinaries(pluginRoot)
    .then(effective => execute(effective.ffmpeg, ['-version'], pluginRoot, 5000))
    .then(r => {
      const ok = r.code === 0;
      context.ffmpeg = ok;
      return ok;
    })
    .catch(() => {
      context.ffmpeg = false;
      return false;
    });
  context.ffmpegPromise = ffmpegPromise;
  store.tracking = context.tracking;
  context.launchStudio = async (directory, chosenPort) => {
    if (!runtimeEnv.has('editorLockFd')) return startStudio(runtimeRoot, directory, path.join(store.directory, 'studio.log'), chosenPort, store.directory);
    const probe = createServer();
    await new Promise<void>((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve); });
    const available = (probe.address() as any).port;
    await new Promise<void>(resolve => probe.close(() => resolve()));
    return startOwnedStudio(store.directory, runtimeRoot, directory, path.join(store.directory, 'studio.log'), available);
  };
  let opening: Promise<Studio> | undefined;
  context.ensureStudio = async (projectId = store.projectId) => {
    const scoped = store.forProject(projectId);
    if (projectId === 'project') await scoped.initialize(runtimeRoot);
    if (context.studio?.alive()) { await context.studio.openProject?.(projectId); return context.studio; }
    if (!opening && context.switching) throw new Error('正在打开工程，请稍候');
    if (!opening) opening = (async () => {
      context.switching = true;
      await context.studio?.close();
      await scoped.initialize(runtimeRoot);
      context.studio = await context.launchStudio!(scoped.projectDirectory, !port || port === 65535 ? 4174 : port + 1);
      return context.studio;
    })().finally(() => { opening = undefined; context.switching = false; });
    const studio = await opening;
    await studio.openProject?.(projectId);
    return studio;
  };
  if (options.editor !== false) await context.ensureStudio();
  const server = createServer((req, res) => { void (async () => { if (!options.privateHandler || !await options.privateHandler(req, res)) await handler(req, res, store, context); })().catch(error => { if (!res.headersSent) json(res, 500, { error: (error as Error).message }); else res.destroy(); }); });
  attachGameRooms(server, (store.workspaceStore ?? store).directory);
  try {
    const listen = (target: number) => new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(target, host, () => { server.off('error', reject); resolve(); });
    });
    try { await listen(port); }
    catch (error) {
      if (!options.fallbackIfPortBusy || !port || (error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
      await listen(0);
    }
  } catch (error) { context.tracking?.close(); await context.studio?.close(); throw error; }
  const portInUse = (server.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${portInUse}`;
  const localGamePreview = host === '127.0.0.1'
    ? await startLocalGamePreview((store.workspaceStore ?? store).directory, runtimeRoot).catch(error => {
      console.error('Isolated game previews could not start:', (error as Error).message);
      return undefined;
    })
    : undefined;
  if (localGamePreview) {
    context.localGamePreview = localGamePreview.url;
    server.once('close', localGamePreview.close);
  }
  const gateway = gatewayFor(store, context.tracking);
  gateway.account.options.track = (record, host) => context.tracking?.track('account_sign_in_result', record, undefined, undefined, host);
  // `node --test` runs use synthetic connectors; skip the real installation there. Closing the service stops an unfinished one.
  if (!process.env.NODE_TEST_CONTEXT) gateway.account.prefetch();
  let warmupTimer: ReturnType<typeof setTimeout> | undefined;
  let autoUpdateTimer: ReturnType<typeof setTimeout> | undefined;
  if (!process.env.NODE_TEST_CONTEXT && isLocalDirectEnabled()) {
    warmupTimer = setTimeout(() => {
      warmupTimer = undefined;
      void localAgentsFor(store.directory).warmup().catch(() => {});
    }, 1800);
    warmupTimer.unref();
  }
  const updateDataDir = (store.workspaceStore ?? store).directory;
  const serverRuntimeFile = path.join(updateDataDir, SERVER_RUNTIME_FILENAME);
  // Register directly launched servers (e.g. npm run dev, desktop sidecar) so detached
  // background updaters can probe /api/health for activeWork and idle cooldown.
  const writeServerRuntimeRegistration = async () => {
    try {
      await mkdir(updateDataDir, { recursive: true });
      const tmp = `${serverRuntimeFile}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(
        tmp,
        JSON.stringify({ port: portInUse, pid: process.pid, dataDirectory: updateDataDir, startedAt: Date.now() }),
        { mode: 0o600 },
      );
      await rename(tmp, serverRuntimeFile);
    } catch {
      // Best-effort discovery file; never block server startup.
    }
  };
  await writeServerRuntimeRegistration();
  if (!process.env.NODE_TEST_CONTEXT) {
    autoUpdateTimer = setTimeout(() => {
      autoUpdateTimer = undefined;
      void (async () => {
        if (await hasActiveServerOrQueuedWork(store, context)) return;
        await scheduleBackgroundSourceUpdate({
          repoRoot: pluginRoot,
          dataDirectory: updateDataDir,
          trigger: 'server_startup',
          restartBackend: true,
          relaunchOnRestart: true,
        });
      })().catch(() => {});
    }, 3_000);
    autoUpdateTimer.unref();
  }
  let lastTriggerTick = 0;
  let lastAutoUpdateTick = Date.now();
  const triggerHost = createAutomationHost({
    store: store.workspaceStore ?? store,
    origin: () => origin,
    phase1: () => ensurePhase1(store, context, origin),
    runtimeRoot,
  });
  // A model, transcript or automation tick can wait on a remote service. Keep
  // claiming exports independently so that an unrelated tick cannot starve them.
  const renderPoller = new AdaptivePoller({
    activeIntervalMs: 500,
    idleIntervalsMs: [1500, 3500, 5000],
    unref: true,
    run: async () => {
      await renderNext(store, runtimeRoot, context.tracking);
      return runningExports.size > 0;
    },
    onError: error => console.error('Export queue could not be processed', error),
  });
  const poller = new AdaptivePoller({
    activeIntervalMs: 500,
    idleIntervalsMs: [1500, 3500, 5000],
    unref: true,
    run: async () => {
      let triggeredCount = 0;
      await Promise.allSettled([
        gateway.tick().catch(() => console.error('Model gateway queue could not be processed')),
        transcriptsFor(store).tick().catch(() => console.error('Transcription queue could not be processed')),
        (async () => {
          if (Date.now() - lastTriggerTick >= 5000) {
            lastTriggerTick = Date.now();
            triggeredCount = await triggersFor(store).tick(triggerHost).catch(() => 0);
          }
        })(),
        (async () => {
          if (!process.env.NODE_TEST_CONTEXT && Date.now() - lastAutoUpdateTick >= 60 * 60 * 1000 && !(await hasActiveServerOrQueuedWork(store, context))) {
            lastAutoUpdateTick = Date.now();
            await scheduleBackgroundSourceUpdate({
              repoRoot: pluginRoot,
              dataDirectory: updateDataDir,
              trigger: 'server_idle',
              restartBackend: true,
              relaunchOnRestart: true,
            }).catch(() => {});
          }
        })(),
      ]);
      return working.size > 0 || runningExports.size > 0 || gateway.active.size > 0 || triggeredCount > 0;
    },
  });
  context.poller = { nudge() { renderPoller.nudge(); poller.nudge(); } };
  renderPoller.start();
  poller.start();

  const rootDir = (store.workspaceStore ?? store).directory;
  return {
    server,
    get activeToolCalls() {
      return (context.phase1?.pending ?? 0) + assetConversations(store).pending + superAgentConversations(store).pending;
    },
    get lastActivityAt() {
      return context.lastActivityAt;
    },
    openProject: async (projectId: string) =>
      openProject(store, context, origin, (await store.get()).revision, { projectId }, store.projectId),
    get studio() {
      return context.studio!;
    },
    ensureStudio: context.ensureStudio,
    info: async () => {
      if (context.ffmpeg === undefined && context.ffmpegPromise) {
        await Promise.race([context.ffmpegPromise, new Promise<void>(resolve => setTimeout(resolve, 150))]);
      }
      return {
        previewUrl: origin,
        studioUrl: context.studio?.alive() ? `${origin}/#project/${store.projectId}` : undefined,
        engine: 'hyperframes',
        ready: true,
        editorReady: Boolean(context.studio?.alive()),
        ffmpeg: Boolean(context.ffmpeg),
        revision: (await store.get()).revision,
        dataDirectory: store.directory,
        browserOpened: false,
        nativeRuntime: await nativeRuntimeStatus(pluginRoot),
        authoringGuide: path.join(runtimeRoot, 'node_modules/hyperframes/dist/skills/hyperframes/SKILL.md'),
        hyperframesCli: cliPath(runtimeRoot),
      };
    },
    close: async () => {
      renderPoller.stop();
      poller.stop();
      if (warmupTimer) {
        clearTimeout(warmupTimer);
        warmupTimer = undefined;
      }
      if (autoUpdateTimer) {
        clearTimeout(autoUpdateTimer);
        autoUpdateTimer = undefined;
      }
      for (const controller of runningExports.values()) {
        controller.abort();
      }
      context.trackingHosts?.clear();
      await closeTranscripts(store);
      await context.browser?.close();
      await brandKitsFor(store.directory).close();
      await gateway.close();
      await assetConversations(store).close();
      await superAgentConversations(store).close();
      await agentRuntimesFor(store.directory).close();
      await mcpHttpFor(store).close();
      await contentBatchesFor(store).close();
      await triggersFor(store).close();
      closeLocalAgentsFor(rootDir);
      closeWebPublishFor(rootDir);
      closeDesignDeployFor(rootDir);
      server.close();
      server.closeAllConnections();
      localGamePreview?.close();
      await (async () => {
        try {
          const current = JSON.parse(await readFile(serverRuntimeFile, 'utf8'));
          if (current?.pid === process.pid && current?.port === portInUse) {
            await rm(serverRuntimeFile, { force: true });
          }
        } catch {
          // Ignore missing or overwritten registration.
        }
      })();
      await context.studio?.close();
      await Promise.allSettled([
        closeTracking(context.tracking),
        flushCodexSessionTracking(store.directory),
        flushHostSessionTracking(store.directory),
        flushSuperAgentSessionTracking(store.directory),
      ]);
    },
  };
}
if (isMain(import.meta.url)) {
  try {
    if (sharedEditorEnabled) {
      const editor = await ensureEditor(sharedStore.directory);
      console.log(JSON.stringify(await editorRequest(editor, '/editor-api/preview', {}), null, 2));
    } else {
      const running = await startServer();
      console.log(`Motion + Hyperframes Studio: http://localhost:${runtimeEnv.raw('port') || 4173}`);
      let stopping = false;
      let parentWatchdog: ReturnType<typeof setInterval> | undefined;
      const stop = async () => {
        if (stopping) return;
        stopping = true;
        if (parentWatchdog) {
          clearInterval(parentWatchdog);
          parentWatchdog = undefined;
        }
        stopCommands();
        await running.close();
        process.exit(0);
      };
      const parentPid = runtimeEnv.number('parentPid', 0);
      if (Number.isInteger(parentPid) && parentPid > 1 && parentPid !== process.pid) {
        parentWatchdog = setInterval(() => {
          try {
            process.kill(parentPid, 0);
          } catch (error) {
            if ((error as NodeJS.ErrnoException)?.code === 'ESRCH') {
              void stop();
            }
          }
        }, 3_000);
        parentWatchdog.unref();
      }
      process.once('SIGTERM', () => void stop());
      process.once('SIGINT', () => void stop());
    }
  } catch (error) { console.error(error); process.exitCode = 1; }
}
