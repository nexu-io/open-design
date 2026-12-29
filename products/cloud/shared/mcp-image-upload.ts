export const invalidUploadImageMessage = 'Invalid or incomplete image, pixel limit exceeded or format mismatch.';
export const imageUploadLimit = 16 * 1024 * 1024;
export const imageUploadTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
export const imageUploadActions = ['prepare_upload', 'confirm_upload', 'abort_upload'];
export const imageUploadFields = {
  filename: { type: 'string', minLength: 1, maxLength: 200, description: 'Basename only, without a local path.' },
  mimeType: { enum: imageUploadTypes },
  sizeBytes: { type: 'integer', minimum: 1, maximum: imageUploadLimit },
  sha256: { type: 'string', pattern: '^[a-f0-9]{64}$' },
  uploadId: { type: 'string', format: 'uuid' },
};

export const imageUploadBranches = imageUploadActions.map(action => {
  const required = action === 'prepare_upload'
    ? ['requestId', 'filename', 'mimeType', 'sizeBytes', 'sha256']
    : ['requestId', 'uploadId'];
  return {
    type: 'object', additionalProperties: false, required,
    properties: { action: { enum: [action] }, ...Object.fromEntries(required.map(key => [key, {}])) },
  };
});

export const imageUploadGuide = 'Animated WebP is unsupported. GIFs can have up to 120 frames and 64 million total pixels across all frames. To upload one local PNG, JPEG, static WebP or GIF (up to 16 MiB, no credits, workspace storage quota applies), use openmotion_assets_use action=prepare_upload with a unique requestId, filename, mimeType, exact sizeBytes and lowercase sha256. When state=issued, PUT the raw file once to uploadUrl with exactly the returned headers within 60 seconds. On HTTP 429 retry the same PUT before expiry. Never display or log the temporary credential or send your MCP token. If the sandbox blocks networking, request permission for this PUT only or ask the user to upload in Studio Assets. Call confirm_upload with the same requestId and uploadId after PUT or when state=ready. Repeat confirm_upload while queued or processing until committed returns assetId and versionId. Use abort_upload before confirmation to discard. Retry unchanged requests with the same requestId. Reauthorize with assets:write if missing.';
