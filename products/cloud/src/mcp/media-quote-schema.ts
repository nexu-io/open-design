import { assetUseTool } from '../../shared/cloud-asset-tools.ts';
import { validateInput } from '../../shared/phase1-tools.ts';

const generate = assetUseTool.inputSchema.oneOf.find(branch => branch.properties.action.enum[0] === 'generate')!;
const fields = [...generate.required, 'mode', 'audioKind', 'parameters', 'references', 'assetId', 'parentVersionId', 'name', 'requireSignupGrant'];
const quote = {
  type: 'object',
  additionalProperties: false,
  required: ['action', ...generate.required.filter(key => key !== 'requestId')],
  properties: {
    action: { enum: ['estimate'] },
    ...Object.fromEntries(Object.entries(assetUseTool.inputSchema.properties).filter(([key]) => fields.includes(key))),
  },
};

// Publish constraints once at the top level. Each branch only needs its
// action, required fields and allowlist, keeping hosted tools/list under 28 KB.
function actionBranch(properties: object, actions: string[], required: string[]) {
  return {
    type: 'object', additionalProperties: false, required,
    properties: { ...Object.fromEntries(Object.keys(properties).map(key => [key, {}])), action: { enum: actions } },
  };
}

export function withQuoteAction(schema: { properties: { action: { enum: string[] } } }) {
  const discovery = schema.properties.action.enum.filter(action => action !== 'estimate');
  // Generation already advertises the long field descriptions on the assets tool.
  const constraints = Object.fromEntries(Object.entries<Record<string, unknown>>(quote.properties)
    .map(([key, { description: _description, ...rules }]) => [key, rules]));
  return {
    type: 'object', additionalProperties: false, required: ['action'],
    properties: { ...constraints, ...schema.properties },
    oneOf: [
      actionBranch(schema.properties, discovery, ['action']),
      actionBranch(quote.properties, quote.properties.action.enum, quote.required),
    ],
  };
}

export function validateMediaQuote(args: Record<string, unknown>) {
  validateInput(quote, args);
  // Apply the same cross-field constraints as generation without requiring an idempotency key.
  validateInput(assetUseTool.inputSchema, { requestId: 'estimate', ...args, action: 'generate' });
}

// A failed job exposes its model and pinned references under different keys from generate.
export function billingQuoteArgs(request: Record<string, unknown>) {
  const model = typeof request.model === 'string' ? request.model : request.modelId;
  if (typeof model !== 'string' || !model.trim() || model === 'unknown') return;
  const args = {
    ...Object.fromEntries(fields.filter(key => key !== 'requestId' && key in request).map(key => [key, request[key]])),
    action: 'estimate',
    model,
    ...(request.imageReferences ? { references: request.imageReferences } : {}),
  };
  validateMediaQuote(args);
  return args;
}
