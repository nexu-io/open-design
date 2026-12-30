import { HTML_COMMUNITY_CATEGORIES } from './html-community.ts';

export const htmlWorkflow = {
  uri: 'opendesign://workflow/html-community/start',
  name: 'html-community/start',
  title: 'Publish HTML and manage Explore submissions',
  mimeType: 'application/json',
};

const id = { type: 'string', minLength: 1, maxLength: 128 };
export const htmlPublishTool = {
  name: 'opendesign_publish',
  title: 'Publish HTML and manage Explore submissions',
  description: [
    'Use target=html_community. Read opendesign://workflow/html-community/start.',
    'Call prepare_upload with params.kind (html or zip), filename and sizeBytes. ZIP folders with relative paths.',
    'PUT raw bytes once to uploadUrl with Content-Type from contentType. No auth header or redirects. Keep the URL private.',
    'Call publish with params.uploadId and optional title, submissionId or visibility (default unlisted).',
    'Use list for your publications and status, submit or withdraw with params.submissionId.',
    'For publish, submit and withdraw, give approvalUrl to the user. Only after browser approval retry unchanged with top-level approvalId.',
  ].join(' '),
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  inputSchema: {
    type: 'object', required: ['target', 'action'], additionalProperties: false,
    properties: {
      target: { enum: ['html_community', 'cloud_web'] },
      action: { enum: ['prepare_upload', 'publish', 'submit', 'withdraw', 'list', 'status', 'deploy', 'deploy_status'] },
      approvalId: id,
      params: {
        type: 'object', additionalProperties: false,
        properties: {
          targetKind: { const: 'html' },
          kind: { enum: ['html', 'zip'] },
          filename: { type: 'string', minLength: 1, maxLength: 256 },
          sizeBytes: { type: 'integer', minimum: 1 },
          uploadId: id, submissionId: id,
          title: { type: 'string', minLength: 1, maxLength: 160 },
          description: { type: 'string', maxLength: 2000 },
          category: { enum: HTML_COMMUNITY_CATEGORIES },
          tags: { type: 'array', maxItems: 12, items: { type: 'string', maxLength: 48 } },
          visibility: { enum: ['unlisted', 'public', 'private'] },
          allowRemix: { type: 'boolean' }, showShareShell: { type: 'boolean' },
        },
      },
    },
    anyOf: [
      { properties: { target: { const: 'html_community' } } },
      { required: ['params'], properties: { target: { const: 'cloud_web' }, params: { type: 'object', additionalProperties: true, required: ['targetKind'] } } },
    ],
  },
};
