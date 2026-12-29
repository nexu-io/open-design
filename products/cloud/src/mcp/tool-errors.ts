import type { McpToolCallResponse } from './tool-dispatcher.ts';
import { GatewayError } from '../services/model-gateway.ts';
import { ToolInputError } from '../../shared/tool-input-error.ts';
import { CloudError, isCloudError, type CloudErrorCode } from '../contracts/errors.ts';

function cloudCodeForStatus(status: number): CloudErrorCode {
  switch (status) {
    case 401: return 'UNAUTHORIZED';
    case 403: return 'FORBIDDEN';
    case 404: return 'NOT_FOUND';
    case 409: return 'REVISION_CONFLICT';
    case 423: return 'GAME_LOCKED';
    case 429: return 'RATE_LIMITED';
    default: return status >= 500 ? 'SERVICE_UNAVAILABLE' : 'INVALID_ARGUMENT';
  }
}

/** Maps a game tool failure (an Error with numeric `status` and optional `code`) to a tool error. */
export function pilotGameToolError(error: unknown): unknown {
  if (isCloudError(error) || error instanceof ToolInputError || !(error instanceof Error)) return error;
  const { status, code, applied } = error as Error & { status?: unknown; code?: unknown; applied?: unknown };
  if (typeof status !== 'number' || !Number.isInteger(status) || status < 400 || status > 599) return error;
  // 503: the Shelf revision is not visible yet, or the game runtime is busy. Nothing ran; the call can be retried.
  const retryable = status === 503;
  return new CloudError(cloudCodeForStatus(status), error.message, {
    status,
    applied: typeof applied === 'boolean' ? applied : retryable || status < 500 ? false : 'unknown',
    details: {
      ...(typeof code === 'string' && code ? { legacyCode: code } : {}),
      ...(retryable ? { retryable: true } : {}),
    },
  });
}

export function formatErrorResult(error: unknown): McpToolCallResponse {
  if (error instanceof ToolInputError) {
    const payload = {
      error: {
        code: error.code,
        status: 400,
        message: error.message,
        invalid_field: error.invalid_field,
        validation_rule: error.validation_rule,
        applied: false,
      },
    };
    return {
      isError: true,
      content: [{ type: 'text', text: error.message }],
      structuredContent: payload,
    };
  }

  if (isCloudError(error)) {
    const legacyCode =
      typeof error.details?.legacyCode === 'string' ? error.details.legacyCode : undefined;
    const payload = {
      error: {
        code: legacyCode ?? error.code,
        status: error.status,
        message: error.message,
        applied: error.applied ?? false,
        ...(error.retryable !== undefined ? { retryable: error.retryable } : {}),
        ...(error.details ? { details: error.details } : {}),
      },
    };
    return {
      isError: true,
      content: [{ type: 'text', text: error.message }],
      structuredContent: payload,
    };
  }

  if (error instanceof GatewayError) {
    const payload = {
      error: {
        code: error.code,
        status: error.status ?? 502,
        message: error.message,
        retryable: error.retryable,
        outcomeUnknown: error.outcomeUnknown,
        applied: error.outcomeUnknown ? 'unknown' : false,
      },
    };
    return {
      isError: true,
      content: [{ type: 'text', text: error.message }],
      structuredContent: payload,
    };
  }

  const message = error instanceof Error ? error.message : 'Tool execution failed';
  const rawCode =
    (error as { code?: string })?.code ?? /^([A-Z][A-Z0-9_]+):?/.exec(message)?.[1] ?? 'TOOL_FAILED';
  const payload = {
    error: {
      code: rawCode,
      status: 500,
      message,
      applied: 'unknown',
    },
  };
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
    structuredContent: payload,
  };
}
