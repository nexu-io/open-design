import { OPENTV_API_PREFIX, OPENTV_WORKSPACE_HEADER } from '../../../packages/opentv-contracts';
import { apiPath } from '../../../shared/public-base';
import { browserRequest } from '../motion/diagnosticRequests';
import { runWithRequestTimeout } from '../motion/requestTimeout';

export interface ImageEstimateInput {
  model: string;
  resolution: string;
  aspectRatio?: string;
  batchCount: number;
}

// This endpoint returns the total USD estimate for the batch, including any waiver.
export function estimateImageCost(workspaceId: string, input: ImageEstimateInput, signal: AbortSignal) {
  return runWithRequestTimeout(async requestSignal => {
    const response = await browserRequest(apiPath(`${OPENTV_API_PREFIX}/models/estimate`), {
      method: 'POST', credentials: 'same-origin', redirect: 'error',
      headers: { 'Content-Type': 'application/json', [OPENTV_WORKSPACE_HEADER]: workspaceId },
      body: JSON.stringify({ ...input, nodeType: 'image' }), signal: requestSignal,
    });
    if (!response.ok) return;
    const quote = await response.json();
    if (quote?.error || quote?.exact !== true || quote.batchCount !== input.batchCount) return;
    const { costUsd, waived, expiresAt } = quote;
    if (typeof costUsd !== 'number' || !Number.isFinite(costUsd) || costUsd < 0 || waived !== (costUsd === 0)) return;
    const ttl = expiresAt === undefined ? 60_000 : Date.parse(expiresAt) - Date.now();
    if (!(ttl > 0)) return;
    return { costUsd, ttl };
  }, 10_000, signal);
}
