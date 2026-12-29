export const mediaApprovalGuide = 'Before paid generation, call openmotion_media_use action=estimate with the same model, modality, prompt, parameters and pinned references. Show the price, label any estimate and wait for explicit user approval. Requote and ask again if the quote expires or settings change. On quote_unavailable, tell the user the price is unknown, never assume generation is free, and stop.';

const mediaQuoteGuide = mediaApprovalGuide + ' Requires media:generate. Returns totalUsd for exact prices and estimatedUsd only for exact=false. Final charges depend on actual usage. Check expiresAt when supplied. No job, charge or quota reservation.';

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
    description: mediaApprovalGuide + ' Only after approval, use action=generate in workspace Assets with a live model ID from the media inspect/models tool (action=models) and a stable requestId. For images, use one published pair from the same resolution group. After a validation rejection, correct once using the returned legal options and obtain a new quote and approval before resubmitting. Passing aspect_ratio alone auto-fills default resolution and common pixel size strings (e.g. 1024x1024, 1920x1080) are normalized when supported; unsupported ratios or reference counts above maxInputImages fail fast with legal options and alternative models instead of silently cropping or dropping images. Check action=inspect for signup-grant eligible models. Poll status using the original jobId. Use get for metadata and read for the saved version’s file URL. Download from this server using the same bearer token.',
    actions: ['generate', 'jobs', 'status', 'get', 'read', 'cancel', 'retry_save', 'resume'],
    fields: ['requestId', 'assetId', 'versionId', 'parentVersionId', 'jobId', 'model', 'modality',
      'mode', 'audioKind', 'prompt', 'name', 'parameters', 'references', 'requireSignupGrant', 'offset', 'limit'],
  },
].map(tool => tool.actions.includes('generate')
  ? { ...tool, description: `${tool.description} ${mediaBatchGuidance}` }
  : tool);

export const signupCreditLimit = 'Signup limits also apply when requireSignupGrant is omitted.';

function signupCreditFlow(request: string) {
  return `Check ${externalMediaTools[0].name} action=inspect for an active grant and an eligible model. ${request} via ${externalMediaTools[1].name} action=generate with requireSignupGrant=true and a unique requestId. Poll action=status with the same jobId. Show signupImageCredit if present. If credit runs out, show pricing and stop. If action=generate returns signup_grant_restricted before enqueue, no job exists. Do not poll. retryable=false means never repeat the unchanged request. Show the allowed choices and defaultValue from the message. After confirmation, change quality or size to an allowed value or its default and submit with a new requestId.`;
}

export const signupCreditInstruction = signupCreditFlow('Generate one yellow flower');
export const signupCreditPolicy = signupCreditFlow("Submit the user's requested image once");
