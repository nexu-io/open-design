import { legacyToolName } from '../../shared/public-names.mjs';
import { ToolInputError } from '../../shared/tool-input-error.ts';
import { PublishError } from '../../shared/wechat-publish.ts';
import type { V2FailureCategory, V2ToolFailureCode } from '../../tracking/v2/enums.ts';
import { policyRejectionFailure } from '../../tracking/v2/policy-rejection.ts';
import { CloudError, isCloudError } from '../contracts/errors.ts';
import { GatewayError } from '../services/model-gateway.ts';

export const DEFAULT_MCP_TOOL_TIMEOUT_MS = 180_000;
export const LONG_MCP_TOOL_TIMEOUT_MS = 600_000;

const LONG_RUNNING_CANONICAL_TOOLS = new Set<string>([
  'opendesign_publish',
  'opendesign_verify',
  'opendesign_present',
  'opendesign_studio_action',
  'motion_export_request',
  'motion_game_wechat',
  'motion_game_customize',
  'motion_assets',
]);

const READ_ONLY_CANONICAL_TOOLS = new Set<string>([
  'opendesign_catalog',
  'opendesign_project_read',
  'opendesign_file_read',
  'opendesign_asset_read',
  'opendesign_web_research',
  'opendesign_health',
  'motion_health',
  'motion_list_templates',
  'motion_get_template',
  'motion_list_skills',
  'motion_get_skill',
  'motion_list_projects',
  'motion_get_project',
  'motion_list_versions',
  'motion_design_catalog',
  'motion_game_get',
  'motion_game_list',
  'motion_template_recommendations',
  'motion_show_final_video',
]);

const READ_ONLY_MEDIA_USE_ACTIONS = new Set<string>([
  'inspect',
  'reference',
  'models',
  'estimate',
  'status',
]);

const READ_ONLY_ASSETS_ACTIONS = new Set<string>([
  'list',
  'get',
  'jobs',
  'status',
  'read',
  'search_game_props',
  'list_components',
]);

export function isReadOnlyMcpToolCall(name: string, args: Record<string, unknown>): boolean {
  const canonical = legacyToolName(name);
  if (READ_ONLY_CANONICAL_TOOLS.has(canonical)) return true;
  if (canonical === 'motion_media_use') {
    return READ_ONLY_MEDIA_USE_ACTIONS.has(String(args.action ?? ''));
  }
  if (canonical === 'motion_assets') {
    return READ_ONLY_ASSETS_ACTIONS.has(String(args.action ?? ''));
  }
  if (canonical === 'motion_game_customize') {
    return args.subAction === 'get';
  }
  if (canonical === 'motion_game_wechat' || canonical === 'opendesign_present') {
    return args.action === 'status';
  }
  return false;
}

export function resolveMcpToolTimeoutMs(name: string, overrideMs?: number): number {
  if (typeof overrideMs === 'number' && Number.isFinite(overrideMs) && overrideMs > 0) {
    return overrideMs;
  }
  return LONG_RUNNING_CANONICAL_TOOLS.has(legacyToolName(name))
    ? LONG_MCP_TOOL_TIMEOUT_MS
    : DEFAULT_MCP_TOOL_TIMEOUT_MS;
}

export async function runWithMcpToolTimeout<T>(
  name: string,
  argsObj: Record<string, unknown>,
  timeoutMs: number,
  execute: () => Promise<T>,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const work = execute();
    work.catch(() => {
      // fail-open: timeout error has already been returned to the caller.
    });
    const readOnlyTimeout = isReadOnlyMcpToolCall(name, argsObj);
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(
          new CloudError(
            'TIMEOUT',
            readOnlyTimeout
              ? `Tool "${name}" timed out after ${Math.round(timeoutMs / 1000)}s.`
              : `Tool "${name}" timed out after ${Math.round(timeoutMs / 1000)}s with an unknown outcome. Check current state or reuse the same requestId before retrying.`,
            {
              status: 504,
              applied: readOnlyTimeout ? false : 'unknown',
              ...(readOnlyTimeout ? { retryable: true } : {}),
              details: { tool: name, timeoutMs },
            },
          ),
        );
      }, timeoutMs);
      timer.unref?.();
    });
    return await Promise.race([work, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const CLOUD_LEGACY_ENTITLEMENT_CODES = new Set([
  'MEDIA_FORBIDDEN', 'TIER_MODEL_NOT_ENTITLED', 'TIER_REQUEST_KIND_NOT_ENTITLED',
  'MODEL_ACCESS_DENIED', 'PLAN_NOT_ENTITLED', 'ACCOUNT_NOT_ENTITLED',
  'ENTITLEMENT_REQUIRED', 'MODEL_UNAVAILABLE',
]);

export function classifyMcpToolError(
  error: unknown,
  argumentCategory: V2FailureCategory = 'user',
): { code: V2ToolFailureCode; category: V2FailureCategory } {
  if (isCloudError(error)) {
    const legacyCode =
      typeof error.details?.legacyCode === 'string' ? error.details.legacyCode.trim().toUpperCase() : '';
    if (legacyCode && policyRejectionFailure({ codes: [legacyCode] })) {
      return { code: 'policy_blocked', category: 'policy' };
    }
    switch (error.code) {
      case 'INVALID_ARGUMENT':
      case 'INVALID_PATH': {
        const hasUnavailableModalities =
          Array.isArray(error.details?.unavailableModalities) && error.details.unavailableModalities.length > 0;
        if (
          legacyCode
          && (
            CLOUD_LEGACY_ENTITLEMENT_CODES.has(legacyCode)
            || (legacyCode === 'UNAVAILABLE_CLOUD_MODEL' && (error.retryable === false || hasUnavailableModalities))
          )
        ) {
          return { code: 'forbidden', category: 'user' };
        }
        return { code: 'invalid_arguments', category: argumentCategory };
      }
      case 'NOT_FOUND':
      case 'PROJECT_NOT_FOUND':
      case 'EXPORT_NOT_FOUND':
        return { code: 'not_found', category: 'user' };
      case 'UNAUTHORIZED':
        return { code: 'unauthorized', category: 'user' };
      case 'FORBIDDEN':
      case 'WORKSPACE_FORBIDDEN':
      case 'INSUFFICIENT_SCOPE':
      case 'PROJECT_GRANT_REQUIRED':
      case 'CLOUD_MODEL_UNAVAILABLE':
        return { code: 'forbidden', category: 'user' };
      case 'INSUFFICIENT_BALANCE':
        return { code: 'insufficient_balance', category: 'user' };
      case 'RATE_LIMITED':
      case 'QUOTA_EXCEEDED':
        return { code: 'rate_limited', category: 'user' };
      case 'SERVICE_UNAVAILABLE':
      case 'STORAGE_ERROR':
        return { code: 'upstream_error', category: 'upstream' };
      case 'TIMEOUT':
        return { code: 'timeout', category: 'infra' };
      default:
        return { code: 'execution_error', category: error.status >= 500 ? 'infra' : 'product' };
    }
  }
  if (error instanceof ToolInputError) {
    return { code: 'invalid_arguments', category: argumentCategory };
  }
  if (error instanceof GatewayError) {
    if (error.status === 402) return { code: 'insufficient_balance', category: 'user' };
    if (error.status === 429) return { code: 'rate_limited', category: 'user' };
    if (error.status === 403) return { code: 'policy_blocked', category: 'policy' };
    if (error.status === 408 || error.status === 504) return { code: 'timeout', category: 'upstream' };
    return { code: 'upstream_error', category: 'upstream' };
  }
  if (error instanceof PublishError) {
    return { code: 'execution_error', category: error.status >= 500 ? 'upstream' : 'user' };
  }
  return { code: 'internal_error', category: 'infra' };
}
