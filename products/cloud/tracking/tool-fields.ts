import { isAgentQuotaExhausted } from '../shared/agent-quota.ts';
import { CONCURRENCY_GATE_ERROR_CODES } from '../shared/monetization-gate.ts';
import { templateEntries } from '../shared/template-attribution.ts';
import { isPilotModelAuthFailedMessage } from '../shared/pilot-errors.ts';
import { isGameAssetCatalogKind } from '../shared/registries/types.ts';
import { uuid } from './core.ts';
import { designToolInputFields, designToolResultFields } from './design-tool-fields.ts';
import { extractErrorSource, extractHttpStatus, extractInvalidReason, extractUpstreamErrorCode, safeCapabilityId } from './media-tool-params.ts';
import {
  actionSets,
  assetImportErrorCodes,
  capabilityExecutorKinds,
  invalidFields,
  kernelStudioIds,
  mediaModalities,
  targets,
  toolDimensions,
  toolErrorCodes,
  validationRules,
  type KernelStudioId,
  type MediaGenerationErrorCategory,
  type MediaGenerationErrorCode,
  type MediaGenerationFailurePhase,
  type MediaGenerationRouteChannel,
  type SuperAgentErrorCode,
  type SuperAgentErrorDetail,
  type SuperAgentErrorDomain,
} from './tool-field-enums.ts';

export * from './tool-field-enums.ts';
export {
  extractCodexExitCode,
  extractErrorSource,
  extractHttpStatus,
  extractInvalidParam,
  extractInvalidReason,
  extractRequestedMediaParams,
  extractUpstreamErrorCode,
  normalizeAccountPlan,
  normalizeCancelPhase,
  normalizeMcpCallerSurface,
  safeCapabilityId,
} from './media-tool-params.ts';


function normalizeKernelStudio(raw: unknown): KernelStudioId | undefined {
  return typeof raw === 'string' && (kernelStudioIds as readonly string[]).includes(raw)
    ? raw as KernelStudioId
    : undefined;
}

/**
 * Resolve the bounded Studio dimension (`game | design | motion | media`) for both
 * OpenDesign Kernel v2 tools and legacy v1 tools.
 */
function isMotionExportJobResult(tool: string, args: Record<string, unknown>, value: Record<string, unknown>): boolean {
  if (value.kind === 'motion_export') return true;
  if (tool === 'opendesign_job_write' && args.action === 'cancel') {
    const job = value.job && typeof value.job === 'object' && !Array.isArray(value.job)
      ? value.job as Record<string, unknown>
      : undefined;
    if (typeof value.projectId === 'string' && !(job && 'modality' in job)) return true;
  }
  return false;
}

export function resolveKernelToolStudioId(tool: string, input: unknown, result?: unknown): KernelStudioId | undefined {
  const args = input && typeof input === 'object' && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const value = result && typeof result === 'object' && !Array.isArray(result)
    ? result as Record<string, unknown>
    : {};
  if (!tool.startsWith('opendesign_')) {
    if (/^(?:openmotion|motion)_game_/.test(tool)) return 'game';
    if (/^(?:openmotion|motion)_design_/.test(tool)) return 'design';
    if (/^(?:openmotion|motion)_(?:capability_|job_manage|asset_manage|assets|assets_use|media_use)/.test(tool)) return 'media';
    if (/^(?:openmotion|motion)_(?:create_project|get_project|edit_project|import_assets|export_request|export_cancel|list_versions|restore_version|project_archive|manage_project|show_video)$/.test(tool)) {
      return 'motion';
    }
    return undefined;
  }
  const explicit = normalizeKernelStudio(args.studio) ?? normalizeKernelStudio(value.studio);
  if (explicit) return explicit;
  if (tool === 'opendesign_discover') {
    if (args.target === 'studios') return normalizeKernelStudio(args.id);
    if (args.target === 'capabilities' || args.target === 'providers' || args.target === 'models') return 'media';
    return undefined;
  }
  if (tool === 'opendesign_catalog') {
    if (isGameAssetCatalogKind(args.kind)) return 'media';
    if (args.kind === 'design_systems' || args.kind === 'scenarios' || args.kind === 'craft') return 'design';
    if (args.kind === 'community') return 'game';
    if (args.kind === 'workflows' && typeof args.id === 'string') {
      const domain = args.id.split('/')[0];
      if (domain === 'video' || domain === 'production') return 'motion';
      return normalizeKernelStudio(domain);
    }
    return undefined;
  }
  if (tool === 'opendesign_capability_run' || tool === 'opendesign_asset_read' || tool === 'opendesign_asset_write') {
    return 'media';
  }
  if (tool === 'opendesign_job_read' || tool === 'opendesign_job_write') {
    if (isMotionExportJobResult(tool, args, value)) return 'motion';
    const ambiguousJobLookup = typeof args.jobId === 'string' && args.jobId.length > 0
      && ((tool === 'opendesign_job_read' && args.action === 'status')
        || (tool === 'opendesign_job_write' && args.action === 'cancel'));
    if (ambiguousJobLookup && (result === undefined || 'error' in value)) return undefined;
    return 'media';
  }
  if (tool === 'opendesign_publish') {
    if (args.target === 'local_market' || args.target === 'wechat_minigame') return 'game';
    const params = args.params && typeof args.params === 'object' && !Array.isArray(args.params)
      ? args.params as Record<string, unknown>
      : undefined;
    return normalizeKernelStudio(params?.targetKind);
  }
  if (tool === 'opendesign_present') {
    if (args.target === 'artifact' && args.assetId) return 'media';
    if (args.target === 'artifact' && args.sessionId && !args.projectId) return 'motion';
    return undefined;
  }
  if (tool === 'opendesign_show_video') return 'motion';
  return undefined;
}

/**
 * Plan A canonical semantic mapping for OpenDesign Kernel v2 tools.
 * Maps `(opendesign_*, studio, action/verifier/target)` onto the canonical atomic `motion_*`
 * telemetry `tool_name` so cross-version funnels, stability matrices, heavy/fast P95 buckets,
 * host attribution, and MCP path charts stay continuous across v1 and v2 while `raw_tool_name`,
 * `kernel_version`, and `studio_id` preserve exact v2 wire visibility.
 * Falls back to the raw `opendesign_*` tool name whenever no unambiguous atomic mapping exists
 * (e.g., validation failures before `studio` is supplied, `opendesign_automation`, or `cloud_web`).
 */
export function resolveCanonicalMcpToolName(rawTool: string, input: unknown, result?: unknown): string {
  if (!rawTool.startsWith('opendesign_')) return rawTool;
  const args = input && typeof input === 'object' && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const value = result && typeof result === 'object' && !Array.isArray(result)
    ? result as Record<string, unknown>
    : {};
  const studio = normalizeKernelStudio(args.studio);
  const action = typeof args.action === 'string' ? args.action : undefined;
  const target = typeof args.target === 'string' ? args.target : undefined;
  const kind = typeof args.kind === 'string' ? args.kind : undefined;
  const verifier = typeof args.verifier === 'string' ? args.verifier : undefined;

  switch (rawTool) {
    case 'opendesign_discover':
      return 'motion_capability_discover';
    case 'opendesign_capability_run':
      return 'motion_capability_run';
    case 'opendesign_asset_read':
    case 'opendesign_asset_write':
      return 'motion_asset_manage';
    case 'opendesign_job_read':
      return 'motion_job_manage';
    case 'opendesign_job_write':
      return action === 'cancel' && (studio === 'motion' || isMotionExportJobResult(rawTool, args, value))
        ? 'motion_export_cancel'
        : 'motion_job_manage';
    case 'opendesign_show_video':
      return 'motion_show_video';
    case 'opendesign_show_templates':
      return 'motion_show_template_recommendations';
    case 'opendesign_catalog': {
      if (kind === 'design_systems' || kind === 'scenarios' || kind === 'craft') return 'motion_design_catalog';
      if (kind === 'community') return 'motion_game_community';
      if (isGameAssetCatalogKind(kind)) return 'motion_asset_manage';
      if (kind === 'templates') {
        if (studio === 'design') return 'motion_design_catalog';
        if (action === 'get') return 'motion_get_template';
        if (action === 'list' || action === 'search') return 'motion_list_templates';
      }
      if (kind === 'skills') {
        if (studio === 'design') return 'motion_design_catalog';
        if (action === 'get') return 'motion_get_skill';
        if (action === 'list' || action === 'search') return 'motion_list_skills';
      }
      return rawTool;
    }
    case 'opendesign_project_read': {
      if (studio === 'game') return 'motion_game_get';
      if (studio === 'design') return action === 'versions' ? 'motion_design_edit' : 'motion_design_project';
      if (studio === 'motion') return action === 'versions' ? 'motion_list_versions' : 'motion_get_project';
      return rawTool;
    }
    case 'opendesign_file_read': {
      const hasPath = typeof args.path === 'string' && args.path.length > 0;
      if (studio === 'game') return hasPath ? 'motion_game_read_file' : 'motion_game_get';
      if (studio === 'design') return hasPath ? 'motion_design_edit' : 'motion_design_project';
      if (studio === 'motion') return 'motion_get_project';
      return rawTool;
    }
    case 'opendesign_verify': {
      if (studio === 'game') {
        if (verifier === 'validate') return 'motion_game_validate';
        if (verifier === 'compliance') return 'motion_game_compliance_audit';
        if (verifier === 'playtest') return 'motion_game_playtest';
        if (verifier === 'simulate') return 'motion_game_simulate';
      }
      if (studio === 'motion' && (verifier === 'lint' || verifier === 'info')) return 'motion_get_project';
      if (studio === 'design' && verifier === 'verify') return 'motion_design_verify';
      if (studio === 'design' && verifier === 'check') return 'motion_design_project';
      return rawTool;
    }
    case 'opendesign_project_write': {
      if (studio === 'game') {
        if (action === 'create' || action === 'duplicate') return 'motion_game_create';
        if (action === 'update_meta') return 'motion_game_update_meta';
        if (action === 'set_status') return 'motion_game_set_status';
        return rawTool;
      }
      if (studio === 'design') {
        return action === 'restore_version' ? 'motion_design_edit' : 'motion_design_project';
      }
      if (studio === 'motion') {
        if (action === 'create') return 'motion_create_project';
        if (action === 'restore_version') return 'motion_restore_version';
        if (action === 'update_meta' || action === 'duplicate' || action === 'archive' || action === 'restore') {
          return 'motion_manage_project';
        }
      }
      return rawTool;
    }
    case 'opendesign_file_write': {
      if (studio === 'game' && action === 'write') return 'motion_game_write_files';
      if (studio === 'design' && (action === 'write' || action === 'import_asset')) return 'motion_design_edit';
      if (studio === 'motion') {
        if (action === 'write') return 'motion_edit_project';
        if (action === 'import_asset') {
          return Array.isArray(args.items) && args.items.length > 0 ? 'motion_import_assets' : 'motion_asset_manage';
        }
      }
      return rawTool;
    }
    case 'opendesign_studio_action': {
      if (studio === 'game') {
        if (action === 'customize') return 'motion_game_customize';
        if (action === 'capture_cover') return 'motion_game_capture_cover';
        if (action === 'trailer') return 'motion_game_trailer';
        if (action === 'tune') return 'motion_game_tune';
      }
      if (studio === 'design') {
        if (action === 'comments') return 'motion_design_comments';
        if (action === 'export' || action === 'import' || action === 'open_in') return 'motion_design_project';
      }
      if (studio === 'motion') {
        if (action === 'export') {
          const params = args.params && typeof args.params === 'object' && !Array.isArray(args.params)
            ? args.params as Record<string, unknown>
            : undefined;
          return params?.subAction === 'cancel' ? 'motion_export_cancel' : 'motion_export_request';
        }
        if (action === 'canvas') return 'motion_edit_project';
        if (action === 'work_round') return 'motion_open_preview';
        if (action === 'archive') return 'motion_project_archive';
      }
      return rawTool;
    }
    case 'opendesign_publish': {
      if (target === 'local_market') return 'motion_game_publish';
      if (target === 'wechat_minigame') return 'motion_game_wechat';
      if (target === 'cloud_web' && studio === 'design' && typeof args.projectId === 'string' && args.projectId.length > 0) {
        return 'motion_design_project';
      }
      return rawTool;
    }
    case 'opendesign_present': {
      if (target === 'workspace_surface') return 'motion_open_preview';
      if (target === 'artifact') {
        if (typeof args.assetId === 'string' && args.assetId.length > 0) return 'motion_asset_manage';
        if (studio === 'design') return 'motion_design_project';
        if (studio === 'game' || studio === 'motion' || (typeof args.sessionId === 'string' && args.sessionId.length > 0)) {
          return 'motion_open_preview';
        }
      }
      return rawTool;
    }
    default:
      return rawTool;
  }
}

export function toolInputFields(tool: string, input: unknown) {
  const args = input && typeof input === 'object' && !Array.isArray(input)
    ? input as {
      action?: unknown; subAction?: unknown; verifier?: unknown; target?: unknown; studio?: unknown;
      kind?: unknown; id?: unknown; params?: unknown; modality?: unknown; capabilityId?: unknown;
      dryRun?: unknown; model?: unknown; templateId?: unknown; copyAttemptId?: unknown; templateEntry?: unknown;
    }
    : {};
  const params = args.params && typeof args.params === 'object' && !Array.isArray(args.params)
    ? args.params as { subAction?: unknown; action?: unknown; command?: unknown }
    : undefined;
  const actions: readonly typeof toolDimensions.action[number][] = Object.hasOwn(actionSets, tool) ? actionSets[tool as keyof typeof actionSets] : [];
  const defaultAction =
    tool === 'openmotion_export_request'
      ? 'request'
      : tool === 'openmotion_open_preview'
        ? 'open'
        : tool === 'openmotion_capability_run' || tool === 'opendesign_capability_run'
          ? 'run'
          : tool === 'opendesign_discover'
            ? 'list'
            : tool === 'opendesign_publish' && args.target === 'local_market'
              ? 'publish'
              : tool === 'opendesign_publish' && args.target === 'cloud_web'
                ? 'publish'
                : undefined;
  const inputAction = tool === 'openmotion_game_customize' ? args.subAction : args.action;
  const rawAction =
    tool === 'opendesign_verify'
      ? args.verifier
      : tool === 'opendesign_publish'
        ? (args.action ?? params?.subAction ?? params?.action ?? params?.command ?? defaultAction)
        : (inputAction === undefined ? defaultAction : inputAction);
  const action = actions.find(value => value === rawAction);
  const target = tool === 'openmotion_open_preview'
    ? targets.find(value => value === (args.target === undefined ? 'project' : args.target))
    : (tool === 'opendesign_discover' || tool === 'opendesign_publish' || tool === 'opendesign_present')
      ? targets.find(value => value === args.target)
      : undefined;
  const supportsModality = tool === 'openmotion_media_use'
    || tool === 'openmotion_assets_use'
    || tool === 'openmotion_assets'
    || tool === 'openmotion_capability_run'
    || tool === 'openmotion_capability_discover'
    || tool === 'openmotion_open_preview'
    || tool === 'opendesign_capability_run'
    || tool === 'opendesign_discover'
    || tool === 'opendesign_asset_read';
  const modality = supportsModality ? mediaModalities.find(value => value === args.modality) : undefined;
  const supportsCapability = tool === 'openmotion_capability_run'
    || tool === 'openmotion_capability_discover'
    || tool === 'openmotion_assets_use'
    || tool === 'opendesign_capability_run'
    || (tool === 'opendesign_discover' && args.target === 'capabilities');
  const capabilitySource = tool === 'opendesign_discover' ? args.id : args.capabilityId;
  const capability_id = supportsCapability ? safeCapabilityId(capabilitySource) : undefined;
  const isCapRun = tool === 'openmotion_capability_run' || tool === 'opendesign_capability_run';
  const dry_run = isCapRun && typeof args.dryRun === 'boolean' ? args.dryRun : undefined;
  const fallback_raw_model = isCapRun && !capability_id && typeof args.model === 'string' && args.model.trim().length > 0
    ? true : undefined;
  const templateRead = tool === 'openmotion_get_template'
    || tool === 'motion_get_template'
    || (tool === 'opendesign_catalog' && args.kind === 'templates' && args.action === 'get');
  const rawTemplateId = tool === 'opendesign_catalog' ? args.id : args.templateId;
  const templateId = templateRead && typeof rawTemplateId === 'string' && /^[A-Za-z0-9_.-]{1,100}$/.test(rawTemplateId) ? rawTemplateId : undefined;
  const copyAttemptId = templateRead && typeof args.copyAttemptId === 'string' && uuid.test(args.copyAttemptId) ? args.copyAttemptId : undefined;
  const templateEntry = templateRead ? templateEntries.find(value => value === args.templateEntry) : undefined;
  return {
    ...(templateId ? { template_id: templateId } : {}), ...(copyAttemptId ? { copy_attempt_id: copyAttemptId } : {}),
    ...(templateEntry ? { template_entry: templateEntry } : {}),
    ...(action ? { action } : {}),
    ...(target ? { target } : {}),
    ...(modality ? { modality } : {}), ...designToolInputFields(tool, args),
    ...(capability_id ? { capability_id } : {}),
    ...(dry_run !== undefined ? { dry_run } : {}),
    ...(fallback_raw_model !== undefined ? { fallback_raw_model } : {}),
  };
}

export function toolResultFields(tool: string, input: unknown, result: unknown) {
  const args = input && typeof input === 'object' && !Array.isArray(input)
    ? input as { capabilityId?: unknown; id?: unknown; target?: unknown; model?: unknown; modality?: unknown }
    : {};
  const value = result && typeof result === 'object' && !Array.isArray(result)
    ? result as { capabilityId?: unknown; executorKind?: unknown; dryRun?: unknown; modality?: unknown; job?: { modality?: unknown } }
    : {};
  const designFields = designToolResultFields(tool, input, result);
  const supportsModality = tool === 'openmotion_media_use'
    || tool === 'openmotion_assets_use'
    || tool === 'openmotion_assets'
    || tool === 'openmotion_capability_run'
    || tool === 'openmotion_capability_discover'
    || tool === 'openmotion_job_manage'
    || tool === 'opendesign_capability_run'
    || tool === 'opendesign_discover'
    || tool === 'opendesign_job_read'
    || tool === 'opendesign_job_write'
    || tool === 'opendesign_asset_read';
  const modality = supportsModality
    ? mediaModalities.find(m => m === (value.modality ?? value.job?.modality ?? args.modality))
    : undefined;
  const isCapRun = tool === 'openmotion_capability_run' || tool === 'opendesign_capability_run';
  const isCapDiscover = tool === 'openmotion_capability_discover' || (tool === 'opendesign_discover' && args.target === 'capabilities');
  if (!isCapRun && !isCapDiscover) {
    return { ...(modality ? { modality } : {}), ...designFields };
  }
  const capabilitySource = tool === 'opendesign_discover' ? (value.capabilityId ?? args.id) : (value.capabilityId ?? args.capabilityId);
  const capability_id = safeCapabilityId(capabilitySource);
  const executor_kind = capabilityExecutorKinds.find(kind => kind === value.executorKind);
  const dry_run = typeof value.dryRun === 'boolean' ? value.dryRun : undefined;
  const fallback_raw_model = isCapRun
    ? (!capability_id && typeof args.model === 'string' && args.model.trim().length > 0)
    : undefined;
  return {
    ...(modality ? { modality } : {}), ...designFields,
    ...(capability_id ? { capability_id } : {}),
    ...(executor_kind ? { executor_kind } : {}),
    ...(dry_run !== undefined ? { dry_run } : {}),
    ...(fallback_raw_model !== undefined ? { fallback_raw_model } : {}),
  };
}

function isTerminatedTransportText(lower: string): boolean {
  const trimmed = lower.trim();
  return trimmed === 'terminated' || /\b(?:stream|connection|socket)\s+terminated\b/.test(trimmed);
}

function isConnectTimeoutError(error: unknown): boolean {
  let cur: unknown = error;
  for (let depth = 0; depth < 4 && cur && typeof cur === 'object'; depth++) {
    const rec = cur as { name?: unknown; code?: unknown; message?: unknown; cause?: unknown };
    if (rec.code === 'UND_ERR_CONNECT_TIMEOUT' || rec.name === 'ConnectTimeoutError') return true;
    if (typeof rec.message === 'string' && rec.message.toLowerCase().includes('connect timeout')) return true;
    cur = rec.cause;
  }
  return typeof error === 'string' && error.toLowerCase().includes('connect timeout');
}

function isLowLevelNetworkError(
  error: unknown,
  lower: string,
  causeKind: ReturnType<typeof inspectWrappedCause>,
): boolean {
  if (causeKind === 'network') return true;
  const localCode = error && typeof error === 'object' && 'code' in error && typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : '';
  if (/^(?:ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ERR_TLS_|ERR_SSL_|UND_ERR_(?:CONNECT_TIMEOUT|HEADERS_TIMEOUT|BODY_TIMEOUT|SOCKET|CLOSED|DESTROYED))/.test(localCode)) {
    return true;
  }
  return lower.includes('fetch failed')
    || isTerminatedTransportText(lower)
    || lower.includes('premature close')
    || lower.includes('other side closed')
    || lower.includes('econnreset')
    || lower.includes('etimedout')
    || lower.includes('enotfound')
    || lower.includes('econnrefused')
    || lower.includes('eai_again')
    || lower.includes('socket hang up')
    || lower.includes('public dns')
    || lower.includes('check your connection');
}

function inspectWrappedCause(error: unknown): 'timeout' | 'worker_interrupted' | 'provider_unavailable' | 'local_storage' | 'network' | undefined {
  let cur: unknown = error && typeof error === 'object' && 'cause' in error ? (error as { cause?: unknown }).cause : undefined;
  for (let depth = 0; depth < 3 && cur && typeof cur === 'object'; depth++) {
    const rec = cur as { name?: unknown; code?: unknown; killed?: unknown; signal?: unknown; message?: unknown; cause?: unknown };
    const code = typeof rec.code === 'string' ? rec.code : '';
    const msg = typeof rec.message === 'string' ? rec.message.toLowerCase() : '';
    if (
      code === 'UND_ERR_CONNECT_TIMEOUT'
      || rec.name === 'ConnectTimeoutError'
      || msg.includes('connect timeout')
    ) return 'network';
    if (
      rec.name === 'TimeoutError'
      || code === 'ETIMEDOUT'
      || (rec.killed === true && (rec.signal === 'SIGTERM' || rec.signal === 'SIGKILL'))
      || msg.includes('timed out')
      || msg.includes('timeout')
    ) return 'timeout';
    if (
      rec.name === 'AbortError'
      || msg.includes('worker stopped')
      || msg.includes('worker interrupted')
      || msg.includes('operation was aborted')
    ) return 'worker_interrupted';
    if (
      code === 'LOCAL_SETTINGS_UNREADABLE'
      || code === 'LOCAL_STORAGE_UNREADABLE'
      || code === 'EBUSY'
      || code === 'EPERM'
      || code === 'EACCES'
      || msg.includes('settings could not be read')
      || msg.includes('model gateway data is unreadable')
    ) return 'local_storage';
    if (
      rec.name === 'ConnectorUnavailable'
      || code === 'ENOENT'
      || msg.includes('connector unavailable')
      || msg.includes('prepare the account service')
    ) return 'provider_unavailable';
    if (
      /^(ECONNRESET|ECONNREFUSED|ECONNABORTED|EPIPE|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ERR_TLS_|ERR_SSL_|UND_ERR_(?:CONNECT_TIMEOUT|HEADERS_TIMEOUT|BODY_TIMEOUT|SOCKET|CLOSED|DESTROYED))/.test(code)
      || msg.includes('fetch failed')
      || msg.includes('socket hang up')
      || isTerminatedTransportText(msg)
      || msg.includes('premature close')
      || msg.includes('other side closed')
      || msg.includes('econnreset')
      || msg.includes('enotfound')
      || msg.includes('econnrefused')
    ) return 'network';
    cur = rec.cause;
  }
  return undefined;
}

function isSafetyOutageText(lower: string): boolean {
  return lower.includes('safety system unavailable')
    || lower.includes('safety service unavailable')
    || lower.includes('moderation service unavailable')
    || lower.includes('moderation system unavailable')
    || lower.includes('service unavailable')
    || lower.includes('temporarily unavailable')
    || lower.includes('unreachable')
    || lower.includes('service error')
    || lower.includes('internal error')
    || lower.includes('bad gateway');
}

export function isExplicitSafetyRejectionText(text: unknown): boolean {
  if (typeof text !== 'string' || !text.trim()) return false;
  const lower = text.toLowerCase();
  if (isSafetyOutageText(lower)) return false;
  return lower.includes('rejected as a result of our safety')
    || lower.includes('rejected by our safety')
    || lower.includes('rejected by our content safety')
    || lower.includes('rejected by the safety')
    || lower.includes('rejected by the content safety')
    || lower.includes('rejected by safety')
    || lower.includes('rejected by content safety')
    || lower.includes('rejected by safety policy')
    || lower.includes('rejected by content policy')
    || lower.includes('blocked by our safety')
    || lower.includes('blocked by our content safety')
    || lower.includes('blocked by the safety')
    || lower.includes('blocked by the content safety')
    || lower.includes('blocked by safety')
    || lower.includes('blocked by content safety')
    || lower.includes('content policy rejected')
    || lower.includes('violates content policy')
    || lower.includes('violated content policy')
    || lower.includes('prohibited_content')
    || lower.includes('violates policy')
    || lower.includes('violates our usage policies')
    || lower.includes('violated our usage policies')
    || lower.includes('violates platform security policy')
    || lower.includes('flagged by the safety')
    || lower.includes('flagged by safety')
    || lower.includes('disallowed by safety');
}

export function resolveRemoteTaskUpstreamCode(
  status: unknown,
  error: unknown,
  fallbackExpiredCode: 'expired' | 'video_content_expired' = 'expired',
): string | undefined {
  const errObj = error && typeof error === 'object' && !Array.isArray(error)
    ? error as { code?: unknown; message?: unknown }
    : undefined;
  const rawCode = typeof errObj?.code === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(errObj.code.trim())
    ? errObj.code.trim()
    : undefined;
  const rawMsg = typeof errObj?.message === 'string' ? errObj.message : typeof error === 'string' ? error : undefined;
  if ((!rawCode || rawCode === 'provider_error') && isExplicitSafetyRejectionText(rawMsg)) {
    return 'content_policy_violation';
  }
  if (rawCode) return rawCode;
  if (typeof status === 'string' && status.trim().toLowerCase() === 'expired') {
    return fallbackExpiredCode;
  }
  return undefined;
}

export function mediaGenerationError(error: unknown, phase?: string): MediaGenerationErrorCode {
  if (phase === 'cancelled') return 'CANCELLED';
  if (phase === 'interrupted') return 'WORKER_INTERRUPTED';
  if (phase === 'save_unavailable') return 'SAVE_UNAVAILABLE';
  const status = extractHttpStatus(error);
  const upstreamCode = extractUpstreamErrorCode(error);
  const source = extractErrorSource(error);
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const lower = text.toLowerCase();
  const causeKind = status === undefined && !upstreamCode ? inspectWrappedCause(error) : undefined;
  if (lower.startsWith('save_not_available:')) return 'SAVE_UNAVAILABLE';
  if (lower.includes('asset_media_runtime_not_ready') || lower.includes('native_runtime_not_ready')) return 'NATIVE_RUNTIME_MISSING';
  if (upstreamCode === 'codex_network_error') return 'NETWORK_ERROR';
  // Circuit-open messages embed the triggering failure code (e.g. "(timeout)"),
  // so check the explicit circuit-open signal before loose timeout text matching.
  if (upstreamCode === 'codex_circuit_open' || lower.startsWith('codex_image_circuit_open:')) {
    return 'PROVIDER_UNAVAILABLE';
  }
  // TCP/TLS connect timeouts (before any HTTP exchange) are local/proxy network errors, not server/generation timeouts.
  if (status === undefined && !upstreamCode && isConnectTimeoutError(error)) {
    return 'NETWORK_ERROR';
  }
  // Timeouts (local deadline, subprocess kill timeout, or remote timeout/expiry) take precedence over generic phase buckets.
  if (
    upstreamCode === 'timeout'
    || upstreamCode === 'expired'
    || upstreamCode === 'image_task_expired'
    || upstreamCode === 'video_content_expired'
    || upstreamCode === 'video_task_not_found'
    || upstreamCode === 'content_expired'
    || upstreamCode === 'provider_deadline_exceeded'
    || upstreamCode === 'media_link_timeout'
    || upstreamCode === 'media_operation_timeout'
    || upstreamCode === 'upstream_timeout'
    || lower.includes('timed out')
    || lower.includes('timeout')
    || causeKind === 'timeout'
  ) return 'TIMEOUT';
  // Explicit graceful shutdown / abort signals take precedence over phase buckets (e.g. polling or saving)
  // so host shutdowns are attributed as client interruptions rather than upstream or save failures.
  if (
    (error instanceof Error && error.name === 'AbortError')
    || lower.includes('worker stopped')
    || lower.includes('worker interrupted')
    || causeKind === 'worker_interrupted'
  ) return 'WORKER_INTERRUPTED';
  const localCode = error && typeof error === 'object' && 'code' in error && typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : undefined;
  if (localCode === 'REFERENCE_TOO_LARGE' || localCode === 'REFERENCE_INVALID_FORMAT') return 'INVALID_REQUEST';
  if (localCode === 'REFERENCE_ENCODER_UNAVAILABLE') return 'UPLOAD_FAILED';
  if (phase === 'uploading' && (source === 'storage' || lower.includes('reference upload storage') || lower.includes('reference image put failed'))) return 'UPLOAD_FAILED';
  if (phase === 'downloading' || source === 'download') {
    if (status === 401 && upstreamCode === 'unauthorized') return 'AUTH_REJECTED';
    if (status === undefined && !upstreamCode && isLowLevelNetworkError(error, lower, causeKind)) {
      return 'NETWORK_ERROR';
    }
    return 'DOWNLOAD_FAILED';
  }
  if (
    phase === 'save_failed'
    || phase === 'saving'
    || localCode === 'LOCAL_SETTINGS_UNREADABLE'
    || localCode === 'LOCAL_STORAGE_UNREADABLE'
    || (status === undefined && !upstreamCode && (
      localCode === 'EBUSY'
      || localCode === 'EPERM'
      || localCode === 'EACCES'
      || causeKind === 'local_storage'
      || lower === 'settings could not be read'
      || lower === 'model gateway data is unreadable'
    ))
  ) return 'SAVE_FAILED';
  if (phase === 'decoding') {
    if (lower.includes('returned no media') || lower.includes('returned no images') || lower.includes('returned no generated image') || lower.includes('without media output') || lower.includes('without a downloadable')) return 'EMPTY_OUTPUT';
    return 'INVALID_MEDIA';
  }
  if (upstreamCode === 'content_policy_violation' || upstreamCode === 'safety_blocked') return 'CONTENT_BLOCKED';
  if (upstreamCode === 'insufficient_balance' || status === 402) return 'BALANCE_LOW';
  if (upstreamCode === 'signup_grant_restricted' || upstreamCode === 'tier_model_not_entitled' || upstreamCode === 'tier_request_kind_not_entitled' || upstreamCode === 'model_access_denied') return 'PLAN_NOT_ENTITLED';
  if (
    (upstreamCode && CONCURRENCY_GATE_ERROR_CODES.has(upstreamCode))
    || upstreamCode === 'rate_limit_exceeded'
    || upstreamCode === 'provider_concurrency_exceeded'
    || upstreamCode === 'upstream_rate_limited'
    || upstreamCode === 'upstream_capacity_unavailable'
    || upstreamCode === 'server_busy'
    || status === 429
  ) return 'RATE_LIMITED';
  if (
    upstreamCode === 'upstream_provider_forbidden'
    || upstreamCode === 'audio_upstream_unavailable'
    || upstreamCode === 'audio_metering_unavailable'
    || upstreamCode === 'codex_forbidden'
    || upstreamCode === 'codex_tool_unsupported'
    || upstreamCode === 'codex_sandbox_error'
    || extractInvalidReason(error) === 'model_unavailable'
  ) return 'PROVIDER_UNAVAILABLE';
  if (upstreamCode === 'unauthorized' || upstreamCode === 'codex_proxy_auth_required' || upstreamCode === 'codex_auth_required' || status === 401) return 'AUTH_REJECTED';
  if (upstreamCode === 'codex_invalid_output') return 'INVALID_MEDIA';
  // Structured Codex empty-output exit takes precedence over free-text heuristics (auth/quota/safety
  // failures from Codex are structurally encoded at the adapter boundary via codexDetailUpstreamCode).
  if (upstreamCode === 'codex_empty_output') return 'EMPTY_OUTPUT';
  if (upstreamCode === 'invalid_request' || upstreamCode === 'asset_too_large' || upstreamCode === 'unsupported_media_type') return 'INVALID_REQUEST';
  const explicitSafetyRejection = isExplicitSafetyRejectionText(text);
  const allowLooseSafetyText = status === undefined && !isSafetyOutageText(lower)
    && (lower.includes('content policy') || lower.includes('safety policy') || lower.includes('safety system'));
  if (
    (status === undefined && (explicitSafetyRejection || allowLooseSafetyText))
    || (status !== undefined && status >= 400 && status < 500 && explicitSafetyRejection)
    || (status === 502 && upstreamCode === 'provider_error' && explicitSafetyRejection)
  ) return 'CONTENT_BLOCKED';
  if (status === 400 || status === 413 || status === 422) return 'INVALID_REQUEST';
  if (status !== undefined && status >= 500 && status <= 599) return 'UPSTREAM_5XX';
  if (upstreamCode === 'upstream_request_failed' || phase === 'remote_task') return 'REMOTE_FAILED';
  if (causeKind === 'provider_unavailable' || lower.includes('codex cli is no longer installed')) return 'PROVIDER_UNAVAILABLE';
  if (lower.includes('plan does not include') || lower.includes('upgrade your plan')) return 'PLAN_NOT_ENTITLED';
  if (lower.includes('balance') || lower.includes('credit') || lower.includes('insufficient') || lower.includes('quota') || lower.includes('entitlement')) return 'BALANCE_LOW';
  const decisiveNonAuthCode = upstreamCode === 'cancelled';
  const genericApi403Message = status === 403 && lower === 'provider http 403: credentials or permissions rejected';
  const allowGeneric403Auth = !upstreamCode || upstreamCode === 'provider_error' || upstreamCode === 'internal_error' || upstreamCode === 'service_unavailable' || upstreamCode === 'request_state_unknown';
  if (
    !decisiveNonAuthCode
    && (
      lower.includes('401')
      || lower.includes('unauthorized')
      || lower.includes('api key')
      || lower.includes('personal engine key')
      || lower.includes('sign-in is no longer accepted')
      || lower.includes('sign-in was rejected')
      || (genericApi403Message
        ? allowGeneric403Auth
        : ((!upstreamCode && lower.includes('403')) || lower.includes('forbidden') || lower.includes('credentials')))
    )
  ) return 'AUTH_REJECTED';
  if (lower.includes('429') || lower.includes('rate limit') || lower.includes('concurrency limit')) return 'RATE_LIMITED';
  if (lower.includes('configuration changed') || lower.includes('origin changed') || lower.includes('account changed')) return 'CONFIG_CHANGED';
  if (lower.includes('no longer available') || lower.includes('unavailable')) return 'PROVIDER_UNAVAILABLE';
  if (lower.includes('worker stopped') || lower.includes('interrupted')) return 'WORKER_INTERRUPTED';
  if (lower.includes('returned no media') || lower.includes('returned no images') || lower.includes('returned no generated image') || lower.includes('without media output')) return 'EMPTY_OUTPUT';
  if (lower.includes('unsupported media') || lower.includes('could not be decoded') || lower.includes('did not return valid')) return 'INVALID_MEDIA';
  if (lower.includes('download')) return 'DOWNLOAD_FAILED';
  if (causeKind === 'network' || lower.includes('fetch failed') || isTerminatedTransportText(lower) || lower.includes('premature close') || lower.includes('other side closed') || lower.includes('econnreset') || lower.includes('enotfound') || lower.includes('econnrefused') || lower.includes('socket hang up') || lower.includes('public dns') || lower.includes('check your connection')) return 'NETWORK_ERROR';
  if (lower.includes('task failed') || lower.includes('remote') || lower.includes('generation failed') || lower.includes('generation cancelled') || lower.includes('generation canceled')) return 'REMOTE_FAILED';
  if (status === 403 && !upstreamCode) return 'AUTH_REJECTED';
  return 'PROVIDER_ERROR';
}

export function mediaGenerationErrorCategory(
  errorCode: MediaGenerationErrorCode,
  failurePhase?: MediaGenerationFailurePhase,
  routeChannel?: MediaGenerationRouteChannel,
): MediaGenerationErrorCategory {
  if (errorCode === 'CANCELLED' || failurePhase === 'cancelled') return 'user_cancelled';
  if (errorCode === 'WORKER_INTERRUPTED' || failurePhase === 'interrupted') return 'client_interrupted';
  if (errorCode === 'CONTENT_BLOCKED') return 'content_policy';
  if (errorCode === 'TIMEOUT') return 'timeout';
  if (errorCode === 'BALANCE_LOW' || errorCode === 'PLAN_NOT_ENTITLED') {
    return routeChannel === undefined || routeChannel === 'amr_account' || routeChannel === 'amr_opendesign'
      ? 'commercial_gate'
      : 'byok_billing';
  }
  if (errorCode === 'AUTH_REJECTED') return 'auth_credential';
  if (errorCode === 'RATE_LIMITED') return 'rate_limit';
  if (errorCode === 'INVALID_REQUEST' || errorCode === 'CONFIG_CHANGED') return 'client_validation';
  if (errorCode === 'PROVIDER_UNAVAILABLE') return 'provider_unavailable';
  if (errorCode === 'NATIVE_RUNTIME_MISSING') return 'runtime_unavailable';
  if (errorCode === 'UPLOAD_FAILED' || errorCode === 'DOWNLOAD_FAILED' || errorCode === 'NETWORK_ERROR' || failurePhase === 'downloading') return 'network_download';
  if (errorCode === 'INVALID_MEDIA') return 'media_invalid';
  if (errorCode === 'SAVE_FAILED' || errorCode === 'SAVE_UNAVAILABLE' || failurePhase === 'saving' || failurePhase === 'save_unavailable') return 'local_storage';
  return 'upstream_error';
}

export type SuperAgentErrorAttribution = {
  error_code: SuperAgentErrorCode;
  error_domain: SuperAgentErrorDomain;
  error_detail: SuperAgentErrorDetail;
};

const superAgentMalformedResponse = /malformed_response|invalid_tool_arguments|tool input is invalid json|tool call.{0,150}expected.{0,150}json|function\.arguments.{0,100}(?:must be|invalid|is not|should be)/;
const superAgentClosedModelStream = /stream_closed|stream ended before message_stop|stream disconnected before completion/;
const superAgentIncompatibleCli = /flags? provided but not defined|(?:unknown|unrecognized|unsupported) (?:flag|option)|requires git-bash|needs a cli version that supports/;
const superAgentSpawnError = /spawn (?:einval|eacces|enoent|eperm|enoexec|enametoolong|unknown)\b|could not start agent process|unsupported cli shim|not a standard npm\/pnpm wrapper/;

const superAgentContextLimit = /context length|context_length|context window|prompt is too long|max_tokens|turn limit|maximum context/;
// 5xx other than 502/503/504, which stay network/proxy failures.
const superAgentUpstreamServerError = /(?:api error|status(?: code)?|http(?: status)?)[ :]+5(?:0[015-9]|[1-9][0-9])\b|internal server error/;

/** Structured process / protocol facts attached by Agent adapters (never derived from free text). */
function superAgentErrorProp(reported: Error | undefined, key: 'exitCode' | 'exitSignal' | 'rpcCode'): unknown {
  for (const item of [reported, reported?.cause]) {
    if (item && typeof item === 'object' && key in item) return (item as Record<string, unknown>)[key];
  }
  return undefined;
}

function superAgentErrorFields(error: unknown) {
  const reported = error instanceof Error ? error : undefined;
  const cause = reported?.cause instanceof Error ? reported.cause : undefined;
  const rawCode = [reported, cause]
    .map(item => (item && 'code' in item && typeof item.code === 'string' ? item.code : ''))
    .find(Boolean) ?? '';
  const status = [reported, cause]
    .map(item => (item && 'status' in item && typeof item.status === 'number' ? item.status : undefined))
    .find(value => value !== undefined);
  const message = reported?.message ?? (typeof error === 'string' ? error : '');
  const exitCodeRaw = superAgentErrorProp(reported, 'exitCode');
  const exitSignalRaw = superAgentErrorProp(reported, 'exitSignal');
  const rpcCodeRaw = superAgentErrorProp(reported, 'rpcCode');
  const exitCode = Number.isSafeInteger(exitCodeRaw) && exitCodeRaw !== 0 ? exitCodeRaw as number : undefined;
  const exitSignal = typeof exitSignalRaw === 'string' && /^SIG[A-Z0-9]{1,12}$/.test(exitSignalRaw) ? exitSignalRaw : undefined;
  const rpcCode = Number.isSafeInteger(rpcCodeRaw) ? rpcCodeRaw as number : undefined;
  const text = message.toLowerCase();
  const quotaExhausted = isAgentQuotaExhausted(text, rawCode, status);
  return { rawCode: rawCode.toUpperCase(), text, quotaExhausted, status, exitCode, exitSignal, rpcCode };
}

/**
 * A bounded, privacy-safe fingerprint of a Super Agent failure built only from structured codes:
 * JSON-RPC error code, HTTP status, errno code or process exit code/signal. Never contains message text,
 * prompts, paths or secrets. Returns undefined when the failure carries none of these facts.
 */
export function superAgentErrorSignature(error: unknown): string | undefined {
  const { rawCode, status, text, exitCode, exitSignal, rpcCode } = superAgentErrorFields(error);
  if (rpcCode !== undefined && rpcCode >= -99_999 && rpcCode <= 99_999) return `rpc_${rpcCode}`;
  const httpStatus = status !== undefined && status >= 400 && status <= 599
    ? status
    : Number(/(?:api error|status(?: code)?|http(?: status)?|error)[ :]+([45][0-9]{2})\b/.exec(text)?.[1] ?? NaN);
  if (Number.isInteger(httpStatus) && httpStatus >= 400 && httpStatus <= 599) return `http_${httpStatus}`;
  if (/^E[A-Z0-9_]{2,30}$/.test(rawCode)) return `errno_${rawCode}`;
  if (exitCode !== undefined && exitCode >= -2_147_483_648 && exitCode <= 4_294_967_295) return `exit_${exitCode}`;
  if (exitSignal) return `signal_${exitSignal}`;
  return undefined;
}

const superAgentModelUnavailable = /\bmodel\b[^\n]{0,60}\b(?:not found|does not exist|unavailable)\b/i;
const superAgentModelAccountUnsupported = /\bmodel\b[^\n]{0,160}\bis not supported by the selected account\b/;
const superAgentModelNotSupported = /\bmodel\b[^\n]{0,160}\b(?:is not supported|not supported|unsupported)\b/;
const superAgentModelServiceError = /\b(?:model_service_error|model_error|model_not_found|no_model|unknown_model|model_unavailable|model_not_supported)\b/;
const superAgentUpstreamServiceUnavailable = /\bservice\s+(?:is\s+)?(?:temporarily\s+)?unavailable\b|\btemporarily\s+unavailable\b/;

function isEarlySuperAgentNetworkError(rawCode: string, status: number | undefined, text: string): boolean {
  return rawCode === 'ECONNRESET'
    || rawCode === 'ECONNREFUSED'
    || rawCode === 'ECONNABORTED'
    || rawCode === 'ENOTFOUND'
    || rawCode === 'EAI_AGAIN'
    || rawCode === 'NETWORK'
    || rawCode === 'NETWORK_ERROR'
    || rawCode === 'STREAM_CLOSED'
    || rawCode === 'STREAM_ERROR'
    || rawCode === 'UPSTREAM_UNAVAILABLE'
    || rawCode === 'WORKER_RETRY'
    || status === 502 || status === 503 || status === 504
    || /http(?: status)?[ :]+50[234]\b|\b50[234]\s+(?:bad gateway|service unavailable|gateway time-?out)\b/i.test(text)
    || text.includes('econnreset')
    || text.includes('econnrefused')
    || text.includes('econnaborted')
    || text.includes('enotfound')
    || text.includes('socket hang up')
    || text.includes('fetch failed')
    || superAgentClosedModelStream.test(text);
}

export function superAgentError(error: unknown, cancelled = false): SuperAgentErrorCode {
  if (cancelled) return 'ABORTED';
  const { rawCode, status, text, exitCode, exitSignal, rpcCode, quotaExhausted } = superAgentErrorFields(error);
  if (quotaExhausted) return 'TURN_FAILED';
  // Pilot model authorization is not a local Agent account sign-in error.
  if (isPilotModelAuthFailedMessage(text)) return 'TURN_FAILED';
  if (
    rawCode === 'MODEL_NOT_ENTITLED'
    || rawCode === 'MODEL_ERROR'
    || rawCode === 'MODEL_NOT_FOUND'
    || rawCode === 'NO_MODEL'
    || rawCode === 'MODEL_UNAVAILABLE'
    || rawCode === 'UNKNOWN_MODEL'
    || rawCode === 'INVALID_MODEL'
    || rawCode === 'UNSUPPORTED_MODEL'
    || rawCode === 'MODEL_SERVICE_ERROR'
    || rawCode === 'BAD_REQUEST'
  ) return 'MODEL_ERROR';
  if (
    rawCode === 'SKILLS_UNAVAILABLE'
    || rawCode === 'PILOT_UNAVAILABLE'
    || rawCode === 'RUNTIME_UNAVAILABLE'
  ) return 'RUNTIME_UNAVAILABLE';
  // JSON-RPC -32000 is a generic implementation-defined server error (agents use it for auth, missing sessions and
  // more), so it is reported only through error_signature and never decides the category on its own.
  // Classify explicit transport/gateway network failures before generic "abort" wording so
  // errors like "ECONNRESET: request aborted" or "HTTP 502: aborted" are not miscounted as user aborts.
  if (isEarlySuperAgentNetworkError(rawCode, status, text)) return 'NETWORK_ERROR';
  if (text.includes('abort') || text.includes('cancel') || text.includes('conversation stopped')) return 'ABORTED';
  if (text.includes('restart') || text.includes('interrupted') || rawCode === 'INTERRUPTED') return 'INTERRUPTED';
  if (text.includes('timeout') || text.includes('timed out') || rawCode === 'ETIMEDOUT' || rawCode === 'TIMEOUT') return 'TIMEOUT';
  if (/\b401\b/.test(text) || /\b403\b/.test(text) || text.includes('auth') || text.includes('login') || text.includes('sign in to') || text.includes('please sign in') || text.includes('credential') || text.includes('api key') || text.includes('unauthorized') || text.includes('expired token')) return 'AUTH_ERROR';
  if (status === 429 || rawCode === 'RATE_LIMITED' || /\b429\b/.test(text) || text.includes('rate limit') || text.includes('too many requests') || text.includes('high demand')) return 'RATE_LIMITED';
  if (/^(?:EINVAL|EACCES|EPERM|ENOEXEC|ENAMETOOLONG)$/.test(rawCode) || superAgentSpawnError.test(text) || superAgentIncompatibleCli.test(text)) return 'SPAWN_FAILED';
  if (
    superAgentMalformedResponse.test(text)
    || rawCode === 'MALFORMED_RESPONSE'
    || rawCode === 'INVALID_TOOL_ARGUMENTS'
    || text.includes('model not found')
    || superAgentModelUnavailable.test(text)
    || superAgentModelAccountUnsupported.test(text)
    || superAgentModelNotSupported.test(text)
    || superAgentModelServiceError.test(text)
    || text.includes('invalid model') || text.includes('unsupported model') || text.includes('rejected the selected model')
    || superAgentContextLimit.test(text)
    || text.includes('overloaded') || text.includes('invalid_request_error')
  ) return 'MODEL_ERROR';
  if (
    superAgentClosedModelStream.test(text)
    || text.includes('workspace routing discovery')
    || /\b50[234]\b/.test(text)
    || superAgentUpstreamServerError.test(text)
    || superAgentUpstreamServiceUnavailable.test(text)
  ) return 'NETWORK_ERROR';
  // Standard JSON-RPC faults (parse error, invalid request, method not found, invalid params); -32603 stays unclassified.
  if (rpcCode !== undefined && rpcCode >= -32_700 && rpcCode <= -32_600 && rpcCode !== -32_603) return 'PROTOCOL_ERROR';
  if (
    rawCode === 'ENOENT'
    || rawCode === 'RUNTIME_UNAVAILABLE'
    || rawCode === 'PILOT_UNAVAILABLE'
    || text.includes('bwrap:') || text.includes('bad interpreter')
    || text.includes('bridge') || text.includes('offline') || text.includes('unavailable')
    || text.includes('not installed') || text.includes('not found') || text.includes('no longer installed')
    || text.startsWith('install ')
  ) return 'RUNTIME_UNAVAILABLE';
  if (
    text.includes('network')
    || text.includes('proxy') || text.includes('tls') || text.includes('ssl')
  ) return 'NETWORK_ERROR';
  if (
    text.includes('invalid agent protocol') || text.includes('did not return a sessionid')
    || text.includes('json-rpc') || text.includes('parse error') || text.includes('stream output exceeded limit')
  ) return 'PROTOCOL_ERROR';
  if (
    text.includes('exited with') || text.includes('exited (') || text.includes('exited unexpectedly')
    || text.includes('terminated unexpectedly') || text.includes('agent connection closed')
    // Adapters replace the "exited" wording with the CLI's own stderr; the structured exit facts still identify it.
    || exitCode !== undefined || exitSignal !== undefined
  ) return 'PROCESS_EXITED';
  return 'TURN_FAILED';
}

export function superAgentErrorAttribution(error: unknown, cancelled = false): SuperAgentErrorAttribution {
  const error_code = superAgentError(error, cancelled);
  if (cancelled) {
    return { error_code, error_domain: 'user_cancelled', error_detail: 'user_aborted' };
  }
  const { rawCode, status, text, quotaExhausted } = superAgentErrorFields(error);
  if (quotaExhausted) return { error_code, error_domain: 'user_env', error_detail: 'quota_exhausted' };
  if (rawCode === 'MODEL_NOT_ENTITLED') return { error_code, error_domain: 'user_env', error_detail: 'unknown' };
  if (text.includes('agent conversation stopped')) {
    return { error_code, error_domain: 'user_cancelled', error_detail: 'user_aborted' };
  }
  if (error_code === 'ABORTED') {
    // Non-user cancellation (e.g. agent returned stopReason=cancelled) stays Fail-Closed in unknown domain.
    return { error_code, error_domain: 'unknown', error_detail: 'unknown' };
  }
  if (error_code === 'INTERRUPTED') {
    return { error_code, error_domain: 'client', error_detail: 'process_interrupted' };
  }
  if (error_code === 'TIMEOUT') {
    return { error_code, error_domain: 'client', error_detail: 'turn_timeout' };
  }
  if (error_code === 'AUTH_ERROR') {
    return { error_code, error_domain: 'user_env', error_detail: 'auth_rejected' };
  }
  if (error_code === 'NETWORK_ERROR' && text.includes('workspace routing discovery')) {
    return { error_code, error_domain: 'external_upstream', error_detail: 'workspace_routing' };
  }
  if (error_code === 'MODEL_ERROR' && ((rawCode === 'MALFORMED_RESPONSE' || rawCode === 'INVALID_TOOL_ARGUMENTS') || superAgentMalformedResponse.test(text))) {
    return { error_code, error_domain: 'external_upstream', error_detail: 'malformed_model_response' };
  }
  if (error_code === 'MODEL_ERROR' && superAgentModelAccountUnsupported.test(text)) {
    return { error_code, error_domain: 'user_env', error_detail: 'model_account_unsupported' };
  }
  if (error_code === 'NETWORK_ERROR' && (rawCode === 'STREAM_CLOSED' || rawCode === 'STREAM_ERROR' || superAgentClosedModelStream.test(text))) {
    return { error_code, error_domain: 'external_upstream', error_detail: 'model_stream_closed' };
  }
  if (text.includes('ram low') && error_code === 'TURN_FAILED') {
    return { error_code, error_domain: 'user_env', error_detail: 'low_memory' };
  }
  if (error_code === 'SPAWN_FAILED' && superAgentIncompatibleCli.test(text)) {
    return { error_code, error_domain: 'user_env', error_detail: 'cli_incompatible' };
  }
  if (text.includes('high demand') || text.includes('overloaded')) {
    return { error_code, error_domain: 'external_upstream', error_detail: 'upstream_overloaded' };
  }
  if (error_code === 'RATE_LIMITED') {
    return { error_code, error_domain: 'external_upstream', error_detail: 'rate_limited' };
  }
  if (error_code === 'MODEL_ERROR' && superAgentContextLimit.test(text)) {
    return { error_code, error_domain: 'client', error_detail: 'model_context_limit' };
  }
  if (error_code === 'NETWORK_ERROR' && (
    superAgentUpstreamServerError.test(text)
    || superAgentUpstreamServiceUnavailable.test(text)
    || rawCode === 'UPSTREAM_UNAVAILABLE'
    || rawCode === 'WORKER_RETRY'
  )) {
    return { error_code, error_domain: 'external_upstream', error_detail: 'upstream_server_error' };
  }
  if (text.includes('already has an active writer')) {
    return { error_code, error_domain: 'client', error_detail: 'thread_lock_conflict' };
  }
  if (
    rawCode === 'EINVAL'
    || (error_code === 'SPAWN_FAILED' && superAgentSpawnError.test(text) && !text.includes('spawn enoent') && !text.includes('spawn eacces'))
  ) {
    return { error_code, error_domain: 'client', error_detail: 'cli_launch_failed' };
  }
  if (
    rawCode === 'ENOENT' || rawCode === 'EACCES'
    || text.includes('bwrap:')
    || text.includes('bad interpreter')
    || text.includes('spawn enoent')
    || text.includes('spawn eacces')
    || text.includes('command not found')
  ) {
    return { error_code, error_domain: 'user_env', error_detail: 'local_env_broken' };
  }
  if (
    (error_code === 'NETWORK_ERROR' && (status === 502 || status === 503 || status === 504 || /\b50[234]\b/.test(text)))
    || text.includes('local proxy failed')
    || (text.includes('proxy') && (/\b502\b/.test(text) || /\b503\b/.test(text) || /\b504\b/.test(text) || text.includes('failed') || text.includes('refused')))
  ) {
    return { error_code, error_domain: 'external_upstream', error_detail: 'upstream_proxy_error' };
  }
  if (
    rawCode === 'ECONNRESET' || rawCode === 'ECONNREFUSED' || rawCode === 'ENOTFOUND' || rawCode === 'EAI_AGAIN'
    || text.includes('econnreset')
    || text.includes('econnrefused')
    || text.includes('socket hang up')
    || text.includes('enotfound')
  ) {
    return { error_code, error_domain: 'external_upstream', error_detail: 'network_transport' };
  }
  if (text.includes('not installed') || text.includes('no longer installed')) {
    return { error_code, error_domain: 'user_env', error_detail: 'runtime_unavailable' };
  }
  if (error_code === 'RUNTIME_UNAVAILABLE') {
    // Generic bridge/unavailable/not-found messages (e.g. session/thread not found) remain Fail-Closed in unknown domain.
    return { error_code, error_domain: 'unknown', error_detail: 'runtime_unavailable' };
  }
  return { error_code, error_domain: 'unknown', error_detail: 'unknown' };
}

export function trackingError(error: unknown) {
  const explicit = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  const code = typeof explicit === 'string' ? explicit : error instanceof Error ? /^([A-Z_]+)(?::|$)/.exec(error.message)?.[1] : undefined;
  return toolErrorCodes.find(value => value === code) ?? 'TOOL_FAILED';
}

export function toolFailureFields(error: unknown) {
  const error_code = trackingError(error);
  if (error_code === 'INVALID_ARGUMENT' && error && typeof error === 'object') {
    const fields = error as { invalid_field?: unknown; validation_rule?: unknown };
    const invalid_field = invalidFields.find(value => value === fields.invalid_field);
    const validation_rule = validationRules.find(value => value === fields.validation_rule);
    if (invalid_field && validation_rule) return { error_code, invalid_field, validation_rule };
  }
  return { error_code };
}

export function assetImportError(error: unknown) {
  const explicit = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  if (['ENOENT', 'EACCES', 'EPERM', 'ENOTDIR'].some(value => value === explicit)) return 'ATTACHMENT_NOT_READABLE';
  const code = explicit ?? (error instanceof Error ? /^([A-Z_]+)(?::|$)/.exec(error.message)?.[1] : undefined);
  return assetImportErrorCodes.find(value => value === code) ?? trackingError(error);
}

const gameIdPattern = /^[A-Za-z0-9_.-]{1,128}$/;
const gameStatuses = ['draft', 'building', 'ready', 'published', 'failed'] as const;
type GameToolFields = { game_id?: string; game_status?: typeof gameStatuses[number] };

/**
 * Joins Agent-side game tool calls to the Game Studio funnel. `game_id` is the same catalogue id or UUID that Studio
 * reports; for create it comes from the created card. `game_status` is the game's lifecycle status after the call
 * (set_status, publish, get, create), not the tool outcome. Titles, briefs, files and URLs are never read.
 */
export function gameToolFields(tool: string, input: unknown, result?: unknown): GameToolFields {
  const args = input && typeof input === 'object' && !Array.isArray(input)
    ? input as { id?: unknown; projectId?: unknown; studio?: unknown; target?: unknown }
    : {};
  const value = result && typeof result === 'object' && !Array.isArray(result)
    ? result as { id?: unknown; projectId?: unknown; studio?: unknown; status?: unknown; game?: unknown }
    : {};
  const isLegacyGame = /^(?:openmotion|motion)_game_/.test(tool);
  const isKernelGame = tool.startsWith('opendesign_') && (
    args.studio === 'game'
    || value.studio === 'game'
    || (tool === 'opendesign_publish' && (args.target === 'local_market' || args.target === 'wechat_minigame'))
  );
  if (!isLegacyGame && !isKernelGame) return {};
  const card = value.game && typeof value.game === 'object' ? value.game as { id?: unknown; status?: unknown } : undefined;
  const isDirectCard = isLegacyGame
    ? /_game_(?:get|set_status|update_meta)$/.test(tool)
    : gameResultStatusIsLifecycle(tool, input);
  const id = (isLegacyGame
    ? [args.id, card?.id, isDirectCard ? value.id : undefined]
    : [args.projectId, card?.id, isDirectCard ? value.id : undefined, value.projectId]
  ).find(candidate => typeof candidate === 'string' && gameIdPattern.test(candidate)) as string | undefined;
  // Only GameCard shapes carry a lifecycle status; trailer results carry a job status that must not be reported here.
  const statusSource = card ? card.status : isDirectCard ? value.status : undefined;
  const status = gameStatuses.find(candidate => candidate === statusSource);
  return { ...(id ? { game_id: id } : {}), ...(status ? { game_status: status } : {}) };
}

/** Game tools return a GameCard whose `status: 'failed'` is the game's lifecycle, not a failed tool call. */
export function gameResultStatusIsLifecycle(tool: string, input?: unknown) {
  if (/^(?:openmotion|motion)_game_(?:create|get|set_status|update_meta|publish)$/.test(tool)) return true;
  if (!tool.startsWith('opendesign_')) return false;
  const args = input && typeof input === 'object' && !Array.isArray(input)
    ? input as { studio?: unknown; action?: unknown; target?: unknown }
    : {};
  if (tool === 'opendesign_publish' && args.target === 'local_market') return true;
  if (args.studio !== 'game') return false;
  if (tool === 'opendesign_present' && args.target === 'artifact') return true;
  if (tool === 'opendesign_project_read' && args.action === 'get') return true;
  if (tool === 'opendesign_file_write' && args.action === 'write') return true;
  if (tool === 'opendesign_project_write' && ['create', 'update_meta', 'set_status', 'duplicate'].includes(String(args.action ?? ''))) {
    return true;
  }
  return false;
}

function toolErrorOutcome(tool: string, code: typeof toolErrorCodes[number]) {
  // Both MCP kernels and the worker pass the canonical tool name here.
  if (tool.startsWith('motion_game_') && code === 'GAME_SELF_TEST_FAILED') return 'partial';
  if (tool === 'motion_game_playtest' && (code === 'VERSION_CONFLICT' || code === 'GAME_SAVE_CONFLICT')) return 'cancelled';
  return 'failure';
}

/** Shared `mcp_tool_finished` result & outcome field derivation used by both `mcp.ts` and `gateway/super-agent.ts`. */
export function toolFinishedFields(
  publicTool: string,
  legacyTool: string,
  input: unknown,
  content: Record<string, unknown> | undefined,
  options?: {
    action?: string;
    isError?: boolean;
    hasValue?: boolean;
    error?: unknown;
  },
) {
  const isError = Boolean(options?.isError);
  const hasValue = options?.hasValue ?? true;
  const gameToolRef = publicTool.startsWith('opendesign_') ? publicTool : legacyTool;
  const lifecycleStatus = gameResultStatusIsLifecycle(gameToolRef, input);
  const failure = isError ? toolFailureFields(options?.error !== undefined ? options.error : content?.error) : undefined;
  const outcome: 'success' | 'partial' | 'failure' | 'cancelled' | 'unknown' = failure
    ? toolErrorOutcome(legacyTool, failure.error_code)
    : !lifecycleStatus && content?.status === 'failed'
      ? 'failure'
      : !lifecycleStatus && content?.status === 'partial'
        ? 'partial'
        : hasValue
          ? 'success'
          : 'unknown';
  const importRejected = (outcome === 'partial' || outcome === 'failure')
    && (legacyTool === 'motion_import_assets'
      || (legacyTool === 'motion_assets' && options?.action === 'import_to_project')
      || (publicTool === 'opendesign_file_write' && options?.action === 'import_asset'));
  return {
    ...toolResultFields(publicTool, input, content),
    ...(isError ? {} : gameToolFields(gameToolRef, input, content)),
    outcome,
    ...(failure ?? (importRejected ? { error_code: 'ASSET_IMPORT_FAILED' as const } : {})),
    ...(typeof content?.replayed === 'boolean' ? { replayed: content.replayed } : {}),
  };
}
