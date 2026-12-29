export const settledAudioInstruction = 'A failed or cancelled Cloud audio task with audio_outcome_unknown and no pending save is terminal (remoteTerminal=true, retryable=false). Do not resume or poll it again. The resume action returns HTTP 409 and Studio no longer offers “Check original task”.';
export const cloudAudioRecovery = `${settledAudioInstruction} If savePending is true, use retry_save to save the existing output. Generating again requires approval for a new paid request.`;
export const cloudAudioRecoveryFaq = ['Can I resume a Cloud audio task with an unknown result?', cloudAudioRecovery] as const;

const mediaBatchGuidance = 'Check job.state and job.errorCode before starting another batch. On error.stopBatch=true or insufficient_balance in error.code or job.errorCode, stop submitting new jobs. Keep tracking jobs already submitted. Do not retry automatically. Ask the user to check available credits. Only after the user confirms they want to try again, submit a new generation with a new requestId. Reusing the original requestId returns the failed job.';

/** Tools offered to external clients of hosted OpenGame. Pilot uses its own turn-scoped contract. */
export const externalMediaTools = [
  {
    name: 'openmotion_media_use',
    description: 'Inspect media providers, signup-grant eligible models (action=inspect), and live image/video/audio models with supported aspect_ratio/resolution profiles and maxInputImages reference caps (action=models). Check supportedParameters for quality choices and resolutionGroups. With images use editFields and editResolutionGroups when present. Use reference for provider guidance.',
    actions: ['inspect', 'reference', 'models'],
    fields: ['provider', 'refresh', 'query', 'modality', 'mode', 'offset', 'limit'],
  },
  {
    name: 'openmotion_assets_use',
    description: 'Generate media in workspace Assets with a live model ID from the media inspect/models tool (action=models) and a stable requestId. For images, use one published pair from the same resolution group. After a validation rejection, correct once using the returned legal options, then stop. Passing aspect_ratio alone auto-fills default resolution and common pixel size strings (e.g. 1024x1024, 1920x1080) are normalized when supported; unsupported ratios or reference counts above maxInputImages fail fast with legal options and alternative models instead of silently cropping or dropping images. Check action=inspect for signup-grant eligible models. Poll status using the original jobId while the job is active. Use get for metadata and read for the saved version’s file URL. Download from this server using the same bearer token.',
    actions: ['generate', 'jobs', 'status', 'get', 'read', 'cancel', 'retry_save', 'resume'],
    fields: ['requestId', 'assetId', 'versionId', 'parentVersionId', 'jobId', 'model', 'modality',
      'mode', 'audioKind', 'prompt', 'name', 'parameters', 'references', 'requireSignupGrant', 'offset', 'limit'],
  },
].map(tool => tool.actions.includes('generate')
  ? { ...tool, description: `${tool.description} ${cloudAudioRecovery} ${mediaBatchGuidance}` }
  : tool);

export const signupCreditLimit = 'Signup limits also apply when requireSignupGrant is omitted.';

function signupCreditFlow(request: string) {
  return `Check ${externalMediaTools[0].name} action=inspect for an active grant and an eligible model. ${request} via ${externalMediaTools[1].name} action=generate with requireSignupGrant=true and a unique requestId. Poll action=status with the same jobId. Show signupImageCredit if present. If credit runs out, show pricing and stop. If action=generate returns signup_grant_restricted before enqueue, no job exists. Do not poll. retryable=false means never repeat the unchanged request. Show the allowed choices and defaultValue from the message. After confirmation, change quality or size to an allowed value or its default and submit with a new requestId.`;
}

export const signupCreditInstruction = signupCreditFlow('Generate one yellow flower');
export const signupCreditPolicy = signupCreditFlow("Submit the user's requested image once");
