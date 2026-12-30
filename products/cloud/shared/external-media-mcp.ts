import { imageUploadActions, imageUploadGuide } from './mcp-image-upload.ts';

export const settledAudioInstruction = 'A failed or cancelled Cloud audio task with audio_outcome_unknown and no pending save is terminal (remoteTerminal=true, retryable=false). Do not resume or poll it again. For resume, MCP returns HTTP 200 with isError=true and structuredContent.error.status=409. Only the direct API returns HTTP 409. Studio no longer offers “Check original task”.';
export const cloudAudioRecovery = `${settledAudioInstruction} If savePending is true, use retry_save to save the existing output. Generating again requires approval for a new paid request.`;
// Hosted tools/list has a 28 KB budget, so the media tool carries only this short form.
export const settledAudioToolNote = 'audio_outcome_unknown without savePending is final (remoteTerminal=true, retryable=false). Never resume or poll it. With savePending, use retry_save.';
export const cloudAudioRecoveryFaq = ['Can I resume a Cloud audio task with an unknown result?', cloudAudioRecovery] as const;

export const mediaApprovalGuide = 'Before paid generation, call openmotion_media_use action=estimate with the same model, modality, prompt, parameters and pinned references. Show the price, label any estimate and wait for explicit user approval. Requote and ask again if the quote expires or settings change. On quote_unavailable, tell the user the price is unknown, never assume generation is free, and stop.';

const mediaQuoteGuide = mediaApprovalGuide + ' Requires media:generate. Returns totalUsd for exact prices and estimatedUsd only for exact=false. Final charges depend on actual usage. Short videos may be billed for a minimum duration. Check expiresAt when supplied. No job, charge or quota reservation.';

const mediaUseName = 'openmotion_media_use';
export const mediaQuotePrompt = `Use ${mediaUseName} action=models to pick a video model. With action=estimate, price a 5-second sunset clip at 720p. Show the settings, quantity, USD total and any expiry. Do not generate.`;

const mediaBatchGuidance = 'Check job.state and job.errorCode before starting another batch. On error.stopBatch=true or insufficient_balance in error.code or job.errorCode, stop submitting new jobs. Keep tracking jobs already submitted. Do not retry automatically. Ask the user to check available credits. Only after the user confirms they want to try again, submit a new generation with a new requestId. Reusing the original requestId returns the failed job.';

/** Tools offered to external clients of hosted OpenGame. Pilot uses its own turn-scoped contract. */
export const externalMediaTools = [
  {
    name: mediaUseName,
    description: 'Inspect media providers, signup-grant eligible models (action=inspect), and live image/video/audio models with supported aspect_ratio/resolution profiles and maxInputImages reference caps (action=models). Check supportedParameters for quality choices and resolutionGroups. With images use editFields and editResolutionGroups when present. Use reference for provider guidance. ' + mediaQuoteGuide + ' Example: ' + mediaQuotePrompt,
    actions: ['inspect', 'reference', 'models', 'estimate'],
    fields: ['provider', 'refresh', 'query', 'modality', 'mode', 'offset', 'limit'],
  },
  {
    name: 'openmotion_assets_use',
    description: mediaApprovalGuide + ' Only after approval, use action=generate in workspace Assets with a live model ID from action=models and a stable requestId. For images, pick a published pair within one resolution group. On validation failure, correct once using returned options, then get a new quote and approval before resubmitting. aspect_ratio alone uses default resolution. Supported sizes like 1024x1024 or 1920x1080 normalize automatically. Unsupported ratios or exceeding maxInputImages return legal options and alternative models without cropping or dropping images. Check action=inspect for signup-grant eligible models. Poll status with the original jobId only while active. Use get for metadata, read for the saved file URL. Download from this server with the same bearer token.',
    actions: ['generate', 'jobs', 'status', 'get', 'read', 'cancel', 'retry_save', 'resume', ...imageUploadActions],
    fields: ['requestId', 'assetId', 'versionId', 'parentVersionId', 'jobId', 'model', 'modality',
      'mode', 'audioKind', 'prompt', 'name', 'parameters', 'references', 'requireSignupGrant', 'offset', 'limit'],
  },
].map(tool => tool.actions.includes('generate')
  ? { ...tool, description: `${tool.description} ${settledAudioToolNote} ${mediaBatchGuidance} ${imageUploadGuide}` }
  : tool);

export const signupCreditLimit = 'Signup limits also apply when requireSignupGrant is omitted.';

function signupCreditFlow(request: string) {
  return `Check ${externalMediaTools[0].name} action=inspect for an active grant and an eligible model. ${request} via ${externalMediaTools[1].name} action=generate with requireSignupGrant=true and a unique requestId. Poll action=status with the same jobId. Show signupImageCredit if present. If credit runs out, show pricing and stop. If action=generate returns signup_grant_restricted before enqueue, no job exists. Do not poll. retryable=false means never repeat the unchanged request. Show the allowed choices and defaultValue from the message. After confirmation, change quality or size to an allowed value or its default and submit with a new requestId.`;
}

export const signupCreditInstruction = signupCreditFlow('Generate one yellow flower');
export const signupCreditPolicy = signupCreditFlow("Submit the user's requested image once");


export type McpBillingPlanTier = 'plus' | 'pro' | 'max';

export const MCP_PLAN_MONTHLY_PRICES: Readonly<Record<McpBillingPlanTier, number>> = {
  plus: 16,
  pro: 80,
  max: 160,
};

export const MCP_TOPUP_AMOUNTS = [10, 20, 50] as const;
export type McpTopupAmountUsd = (typeof MCP_TOPUP_AMOUNTS)[number];
export const DEFAULT_MCP_TOPUP_AMOUNT_USD: McpTopupAmountUsd = 10;

/** Standard in-chat MCP monetization tools exposed to external MCP clients (excluded from internal Pilot turns). */
export const externalBillingTools = [
  {
    name: 'get_balance_and_plans',
    title: 'Check OpenDesign Balance & Plans',
    description:
      `Check your current OpenDesign plan, available USD balance, multimodal entitlement status, and subscription plans (Plus $${MCP_PLAN_MONTHLY_PRICES.plus}/mo, Pro $${MCP_PLAN_MONTHLY_PRICES.pro}/mo, Max $${MCP_PLAN_MONTHLY_PRICES.max}/mo), with a secondary $${DEFAULT_MCP_TOPUP_AMOUNT_USD} pay-as-you-go option for entitled plans. Use before generation or whenever balance/plan limits are hit.`,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        refresh: {
          type: 'boolean',
          description: 'Bypass cache and fetch live balance and plan entitlement from OpenDesign billing.',
        },
        modality: {
          type: 'string',
          enum: ['image', 'video', 'audio', 'all'],
          description: 'Optional target modality to estimate task cost and USD balance shortfall.',
        },
        locale: {
          type: 'string',
          description: 'Optional BCP-47 language tag matching the user conversation (e.g. "zh-CN", "en", "ja", "ko") so the returned summary renders in the user language.',
        },
      },
    },
    annotations: {
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: 'create_topup_checkout',
    title: 'Create OpenDesign Upgrade / Top-Up Link',
    description:
      `Generate a signed, workspace-bound 15-minute checkout shortlink for the next paid subscription (Plus $${MCP_PLAN_MONTHLY_PRICES.plus}/mo, Pro $${MCP_PLAN_MONTHLY_PRICES.pro}/mo, Max $${MCP_PLAN_MONTHLY_PRICES.max}/mo) or a $${DEFAULT_MCP_TOPUP_AMOUNT_USD} pay-as-you-go top-up, along with a structured billing card showing current USD balance, estimated cost, and shortfall. Present the returned checkoutUrl directly to the user.`,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        kind: {
          type: 'string',
          enum: ['topup', 'upgrade'],
          description: `Omit for the next subscription tier or a $${DEFAULT_MCP_TOPUP_AMOUNT_USD} top-up on Max/Ultra/yearly plans. Set topup only when explicitly requested.`,
        },
        amountUsd: {
          type: 'number',
          enum: [...MCP_TOPUP_AMOUNTS],
          description: 'Pay-as-you-go balance top-up amount in USD ($10, $20, or $50). Defaults to 10.',
        },
        plan: {
          type: 'string',
          enum: ['plus', 'pro', 'max'],
          description: 'Target subscription tier when kind is "upgrade". Defaults to the next tier.',
        },
        modality: {
          type: 'string',
          enum: ['image', 'video', 'audio', 'all'],
          description: 'Optional modality context for cost estimation and attribution.',
        },
        studioId: {
          type: 'string',
          description: 'Optional studio context (e.g. game, motion, design, assets).',
        },
        locale: {
          type: 'string',
          description: 'Optional BCP-47 language tag matching the user conversation (e.g. "zh-CN", "en", "ja", "ko") so the billing card renders natively in the user language.',
        },
      },
    },
    annotations: {
      readOnlyHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
] as const;

export const EXTERNAL_BILLING_TOOL_NAMES: ReadonlySet<string> = new Set(
  externalBillingTools.map((tool) => tool.name),
);

/**
 * Normalizes suffixed plan IDs (e.g. `plus_yearly`, `pro_monthly`, `go_monthly`) to their base tier
 * without misclassifying high-tier/enterprise/team identifiers (`max*`, `ultra*`, `team*`).
 */
export function normalizeMcpPlanBaseTier(currentPlan?: string | null): string {
  const cleaned = (currentPlan ?? '').trim().toLowerCase();
  if (!cleaned) return '';
  if (cleaned === 'free' || /^free[_-]/.test(cleaned)) return 'free';
  if (cleaned === 'go' || /^go[_-](?:month|monthly|year|yearly|plan|tier)/.test(cleaned)) return 'go';
  if (cleaned === 'plus' || /^plus[_-](?:month|monthly|year|yearly|plan|tier)/.test(cleaned)) return 'plus';
  if (cleaned === 'pro' || /^pro[_-](?:month|monthly|year|yearly|plan|tier)/.test(cleaned)) return 'pro';
  return cleaned;
}

export function nextMcpSubscription(
  currentPlan?: string | null,
  mediaEntitlement?: 'included' | 'not-included' | 'unknown' | null,
): McpBillingPlanTier | null {
  switch (normalizeMcpPlanBaseTier(currentPlan)) {
    case 'free':
    case 'go':
      return 'plus';
    case 'plus':
      return 'pro';
    case 'pro':
      return 'max';
    default:
      // Never reverse-downgrade max, ultra_200/300/400, team, enterprise, or unknown paid tiers to Plus.
      // Only fall back to Plus when entitlement explicitly confirms multimodal is not included.
      return mediaEntitlement === 'not-included' ? 'plus' : null;
  }
}
