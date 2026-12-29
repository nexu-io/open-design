import { webMcpToolNames } from '../../../tracking/events';
import { toolFailureFields, toolInputFields, toolResultFields, trackingError } from '../../../tracking/tool-fields';
import type { studioEvents } from '../../../tracking/events';
import type { EventFields } from '../../../tracking/core';
import { normalizeStudio, sanitizeV2EntityId } from '../../../tracking/v2/contract';
import { V2_HEADER_NAMES, type V2FailureCategory, type V2ToolFailureCode } from '../../../tracking/v2/enums';
import { getOrCreateV2DeviceId, isTrackingV2Active, isTrackingV2Protocol } from '../motion/trackingV2';
import type { ModelContextTool } from './types';

type ToolName = typeof webMcpToolNames[number];
type Outcome = 'success' | 'failure' | 'partial' | 'cancelled' | 'unknown';
type WebMcpEvent = 'webmcp_tool_started' | 'webmcp_tool_finished' | 'webmcp_registration_result';
let sender: Promise<typeof import('../motion/tracking')> | undefined;

function report<E extends WebMcpEvent>(event: E, properties: EventFields<typeof studioEvents[E]>) {
  if (isTrackingV2Protocol()) return;
  // Host exports can be imported in Node; initialize the browser sender only on an actual event.
  sender ??= import('../motion/tracking');
  void sender.then(({ trackMotion }) => trackMotion(event, properties)).catch(() => {});
}

function v2Failure(error: unknown): { failure_code: V2ToolFailureCode; failure_category: V2FailureCategory } {
  const code = trackingError(error);
  if (code.endsWith('_NOT_FOUND') || code === 'NOT_FOUND') {
    return { failure_code: 'not_found', failure_category: 'user' };
  }
  switch (code) {
    case 'INVALID_ARGUMENT':
    case 'OPTIONS_INVALID':
      // WebMCP callbacks receive model-generated arguments. Manual forms report separately.
      return { failure_code: 'invalid_arguments', failure_category: 'product' };
    case 'OPENDESIGN_SIGN_IN_REQUIRED':
    case 'ACCOUNT_SIGNED_OUT':
      return { failure_code: 'unauthorized', failure_category: 'user' };
    case 'ACCOUNT_NOT_ENTITLED':
      return { failure_code: 'forbidden', failure_category: 'user' };
    case 'STUDIO_TOOL_BLOCKED':
    case 'PAID_GENERATION_FORBIDDEN':
      return { failure_code: 'policy_blocked', failure_category: 'policy' };
    case 'GENERATION_TIMED_OUT':
    case 'APPROVAL_TIMED_OUT':
      return { failure_code: 'timeout', failure_category: 'upstream' };
    case 'WEBMCP_TRANSPORT_ERROR':
      return { failure_code: 'upstream_error', failure_category: 'upstream' };
    case 'STUDIO_TOOL_INTERNAL':
    case 'TOOL_FAILED':
      return { failure_code: 'internal_error', failure_category: 'infra' };
    default:
      return { failure_code: 'execution_error', failure_category: 'product' };
  }
}

function reportV2Finish(tool: ToolName, callId: string, elapsed: number, observed: Outcome, input: unknown, error: unknown) {
  if (!isTrackingV2Active()) return;
  const args = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const rawWorkId =
    args.gameId ??
    args.projectId ??
    args.templateId ??
    (tool === 'openmotion_design_catalog' && args.action === 'get_template' ? args.id : undefined);
  const workId = typeof rawWorkId === 'string' ? sanitizeV2EntityId(rawWorkId) : undefined;
  const studio = normalizeStudio(typeof args.studio === 'string' ? args.studio : tool.startsWith('openmotion_design_') ? 'design' : 'motion');
  const outcome = observed === 'success' || observed === 'cancelled' ? observed : 'failure';
  void fetch('/motion-api/tracking/webmcp', {
    method: 'POST',
    credentials: 'same-origin',
    keepalive: true,
    headers: { 'Content-Type': 'application/json', [V2_HEADER_NAMES.deviceId]: getOrCreateV2DeviceId() },
    body: JSON.stringify({
      call_id: callId,
      tool_name: tool,
      outcome,
      duration_ms: elapsed,
      studio,
      ...(workId ? { work_id: workId } : {}),
      ...(outcome === 'failure' ? v2Failure(error) : {}),
    }),
  }).catch(() => {});
}

function knownTool(name: string): name is ToolName {
  return (webMcpToolNames as readonly string[]).includes(name);
}

function duration(started: number) {
  return Math.max(0, Math.min(86_400_000, Math.round(performance.now() - started)));
}

function outcome(result: unknown): Outcome {
  if (!result || typeof result !== 'object') return 'unknown';
  const value = result as { isError?: boolean; ok?: boolean; status?: string; error?: { code?: string } };
  if (value.isError || value.ok === false) {
    return value.error?.code === 'ABORTED' ? 'cancelled' : 'failure';
  }
  if (value.status === 'failed') return 'failure';
  if (value.status === 'partial' || value.status === 'cancelled') return value.status;
  return 'success';
}

/** Measure the browser callback, independently of committed domain-operation events. */
export function withWebMcpTracking(tool: ModelContextTool): ModelContextTool {
  if (!knownTool(tool.name)) return tool;
  const toolName = tool.name;
  return { ...tool, execute: async (input, options) => {
    let call: { call_id: string; started: number } | undefined;
    let fields: ReturnType<typeof toolInputFields> = {};
    try {
      fields = toolInputFields(toolName, input);
      call = { call_id: crypto.randomUUID(), started: performance.now() };
      report('webmcp_tool_started', { tool_name: toolName, transport: 'webmcp', call_id: call.call_id, ...fields });
    } catch { /* Measurement must not prevent a tool invocation. */ }
    const finish = (result: unknown, failure?: Outcome, error?: unknown) => {
      if (!call) return;
      try {
        const observed = failure ?? outcome(result);
        const reply = result as { error?: unknown; kind?: string } | undefined;
        const importRejected = (observed === 'partial' || observed === 'failure')
          && (toolName === 'openmotion_import_assets' || fields.action === 'import_to_project');
        const code = observed === 'cancelled' ? 'ABORTED' : importRejected && !reply?.error ? 'ASSET_IMPORT_FAILED'
          : reply?.kind === 'invalid' ? 'INVALID_ARGUMENT' : reply?.kind === 'blocked' ? 'STUDIO_TOOL_BLOCKED'
          : reply?.kind === 'internal' ? 'STUDIO_TOOL_INTERNAL' : undefined;
        const failureInfo = code ? { code } : reply?.error ?? error;
        const elapsed = duration(call.started);
        if (isTrackingV2Protocol()) {
          reportV2Finish(toolName, call.call_id, elapsed, observed, input, failureInfo);
          return;
        }
        report('webmcp_tool_finished', { tool_name: toolName, transport: 'webmcp', call_id: call.call_id, ...fields,
          ...toolResultFields(toolName, input, result),
          outcome: observed, duration_ms: elapsed,
          ...(['failure', 'partial', 'cancelled'].includes(observed) ? toolFailureFields(failureInfo) : {}) });
      } catch { /* Results, errors and private contents belong to the caller, not telemetry. */ }
    };
    try {
      const result = await tool.execute(input, options);
      finish(result);
      return result;
    } catch (error) {
      finish(undefined, error instanceof Error && error.name === 'AbortError' ? 'cancelled' : 'failure', error);
      throw error;
    }
  } };
}

export function trackWebMcpRegistration(name: string, result: 'success' | 'failure' | 'cancelled', started: number) {
  if (!knownTool(name)) return;
  try {
    report('webmcp_registration_result', { tool_name: name, transport: 'webmcp', outcome: result,
      duration_ms: duration(started) });
  } catch { /* Registration never waits for reporting. */ }
}
