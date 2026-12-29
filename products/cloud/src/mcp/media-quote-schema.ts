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

export function withQuoteAction(schema: { properties: { action: { enum: string[] } } }) {
  const discovery = {
    ...schema,
    properties: { ...schema.properties, action: { enum: schema.properties.action.enum.filter(action => action !== 'estimate') } },
  };
  return {
    ...schema,
    properties: { ...quote.properties, ...schema.properties },
    oneOf: [discovery, quote],
  };
}

export function validateMediaQuote(args: Record<string, unknown>) {
  validateInput(quote, args);
  // Apply the same cross-field constraints as generation without requiring an idempotency key.
  validateInput(assetUseTool.inputSchema, { requestId: 'estimate', ...args, action: 'generate' });
}
