import { isArgumentObject } from './tool-arguments.ts';
import type { McpToolCallResponse } from './tool-dispatcher.ts';
import { isCloudError } from '../contracts/errors.ts';
import { classifyMcpBillingErrorCode, type McpBillingReason } from '../services/mcp-billing.ts';
import { GatewayError } from '../services/model-gateway.ts';
import { buildCloudBalanceLowGuidance } from '../services/media-balance-circuit.ts';
import type { Modality } from '../../shared/gateway.ts';

const BALANCE_STOP_MESSAGE = 'Insufficient balance for this generation. Stop submitting this batch and do not retry automatically. Tell the user to check available credits for this model in OpenDesign Console. Wait for their confirmation before resuming.';

export function standardBillingMessage(reason: McpBillingReason): string {
  return reason === 'tier_model_not_entitled'
    ? 'The current plan does not include this request. Choose another model or check plan access.'
    : 'Check billing in OpenDesign Console before retrying.';
}

function standardJobError(job: unknown): unknown {
  if (!isArgumentObject(job) || job.state !== 'failed' || typeof job.errorCode !== 'string') return job;
  const reason = classifyMcpBillingErrorCode(job.errorCode);
  if (!reason) return job;
  const message = isFailedBalanceJob(job) ? BALANCE_STOP_MESSAGE : standardBillingMessage(reason);
  const { topupUrl, topup, guidance, ...copy } = job;
  if (typeof job.error === 'string') copy.error = message;
  if (isArgumentObject(job.result) && job.result.error != null) {
    const error = job.result.error;
    copy.result = { ...job.result, error: isArgumentObject(error) ? { ...error, message } : message };
  }
  return copy;
}

export function standardMediaJobErrors(result: Record<string, unknown>): Record<string, unknown> {
  const job = standardJobError(result.job);
  const originalJobs = Array.isArray(result.jobs) ? result.jobs : [];
  const jobs = originalJobs.map(standardJobError);
  if (job === result.job && jobs.every((item, index) => item === originalJobs[index])) return result;
  const { topupUrl, topup, guidance, ...copy } = result;
  if (job !== result.job) copy.job = job;
  if (jobs.length) copy.jobs = jobs;
  return copy;
}

export function isFailedBalanceJob(job: unknown): boolean {
  if (!isArgumentObject(job) || job.state !== 'failed' || typeof job.errorCode !== 'string'
    || job.errorCode.toLowerCase() !== 'insufficient_balance') return false;
  // A remote ID also survives a confirmed terminal rejection during polling.
  if (job.outcomeUnknown || job.savePending || job.retryable) return false;
  const error = isArgumentObject(job.result) ? job.result.error : undefined;
  return !(isArgumentObject(error) && (error.outcomeUnknown || error.retryable));
}

export function isBalanceRefusal(error: unknown): boolean {
  if (isCloudError(error)) {
    return error.status === 402 && error.applied === false && error.retryable === false
      && error.details?.reason === 'insufficient_balance';
  }
  return error instanceof GatewayError && error.code === 'insufficient_balance'
    && error.status === 402 && !error.outcomeUnknown && !error.retryable;
}

export function balanceStopResult(
  result?: Record<string, unknown>,
  error?: unknown,
  context?: { readonly modality?: Modality; readonly host?: string; readonly consoleUrl?: string; readonly includeTopup?: boolean },
): McpToolCallResponse {
  const includeTopup = context?.includeTopup !== false;
  const errorDetails = includeTopup && isCloudError(error) ? error.details : undefined;
  const hasTopup = Boolean(errorDetails && typeof errorDetails.topupUrl === 'string' && errorDetails.topupUrl);
  const job = isArgumentObject(result?.job) ? result.job : undefined;
  const jobModality =
    job && (job.modality === 'image' || job.modality === 'video' || job.modality === 'audio')
      ? job.modality
      : context?.modality;
  const guidance = hasTopup || !includeTopup
    ? undefined
    : buildCloudBalanceLowGuidance({
        modality: jobModality,
        entrySurface: 'mcp_assets_use',
        host: context?.host,
        consoleUrl: context?.consoleUrl,
      });
  const details = !guidance
    ? errorDetails
    : {
        ...(errorDetails ?? {}),
        retryable: false,
        reason: guidance.reason,
        instruction: guidance.instruction,
        topupUrl: guidance.topupUrl,
        topupLink: guidance.topupLink,
        topup: guidance.topup,
      };
  const topupUrl = typeof details?.topupUrl === 'string' ? details.topupUrl : undefined;
  const message = topupUrl
    ? `Insufficient balance for this generation. Stop submitting this batch and do not retry automatically. Tell the user to check available credits and top up at ${topupUrl}, and wait for their confirmation before resuming.`
    : BALANCE_STOP_MESSAGE;
  const payload = {
    ...(includeTopup || !result ? result : standardMediaJobErrors(result)),
    error: {
      code: 'insufficient_balance',
      status: 402,
      message,
      retryable: false,
      stopBatch: true,
      ...(details ? { details } : {}),
      ...(!result ? { applied: false, outcomeUnknown: false } : {}),
    },
  };
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}
