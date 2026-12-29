import { ToolInputError } from './tool-input-error.ts';
import { normalizeToolInput, phase1Tools, validateInput } from './phase1-tools.ts';
import { cloudPhase1Tools } from './cloud-phase1-tools.ts';
import { assetReadToolResult } from './asset-library.ts';

function failure(
  message: string,
  applied: boolean | 'unknown',
  fallback = 'WEBMCP_CALL_FAILED',
  details?: { invalid_field?: string; validation_rule?: string; retryable?: unknown; retryAfterMs?: unknown },
) {
  const code = /^([A-Z][A-Z_]+)(?::|$)/.exec(message)?.[1] ?? fallback;
  return {
    isError: true,
    error: {
      code,
      message,
      applied,
      ...(typeof details?.retryable === 'boolean' ? { retryable: details.retryable } : {}),
      ...(typeof details?.retryAfterMs === 'number' ? { retryAfterMs: details.retryAfterMs } : {}),
      ...(details?.invalid_field ? { invalid_field: details.invalid_field, validation_rule: details.validation_rule } : {}),
    },
  };
}

export interface OpenMotionWebMcpToolOptions {
  readonly cloud?: boolean;
  readonly publicOrigin?: string;
}

/** Page registration reuses the public contract and the existing service authority. */
export function buildOpenMotionWebMcpTools(
  request: (url: string, init?: RequestInit) => Promise<Response>,
  options?: OpenMotionWebMcpToolOptions,
) {
  const resolvedOrigin =
    options?.publicOrigin ?? (typeof location !== 'undefined' && location.origin ? location.origin : undefined);
  const sourceTools = options?.cloud
    ? cloudPhase1Tools(resolvedOrigin)
    : phase1Tools;
  // Game tools serve the user's external Agent over MCP; the in-page WebMCP surface does not expose them.
  return sourceTools.filter(tool => !tool.name.startsWith('openmotion_game_')).map(tool => ({
    name: tool.name,
    title: tool.title,
    description: tool.description + ' WebMCP returns the existing service result on success, or isError=true with error={code,message,applied}. After an uncertain write, read the project or original job before retrying; retain the original requestId.',
    inputSchema: tool.inputSchema,
    annotations: { readOnlyHint: tool.annotations.readOnlyHint, untrustedContentHint: true },
    execute: async (input: object, options?: { signal: AbortSignal }) => {
      let dispatched = false;
      try {
        options?.signal.throwIfAborted();
        const normalized = normalizeToolInput(tool.inputSchema, input);
        validateInput(tool.inputSchema, normalized);
        const body = JSON.stringify({ name: tool.name, arguments: normalized });
        dispatched = true;
        const response = await request('/motion-api/phase1/call', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: options?.signal,
        });
        // The service returns the internal upgrade-link telemetry for the stdio MCP boundary; WebMCP never shows or counts it.
        const { _upgradeLinkResult: _ignored, ...result } = await response.json();
        if (!response.ok) return { ...result, ...failure(typeof result.error === 'string' ? result.error : `HTTP ${response.status}`,
          typeof result.applied === 'boolean' ? result.applied : 'unknown', result.code ?? 'WEBMCP_CALL_FAILED', result) };
        return (tool.name === 'openmotion_assets_use' || tool.name === 'openmotion_asset_manage') && (normalized as { action?: string }).action === 'read'
          ? assetReadToolResult(result) : result;
      } catch (error) {
        return failure(error instanceof Error ? error.message : String(error), dispatched ? 'unknown' : false,
          options?.signal.aborted ? 'ABORTED' : dispatched ? 'WEBMCP_TRANSPORT_ERROR' : 'INVALID_ARGUMENT',
          error instanceof ToolInputError ? error : undefined);
      }
    },
  }));
}
