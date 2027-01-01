import { isDeepStrictEqual } from 'node:util';
import { htmlPublishTool } from '../../shared/html-community-mcp.ts';
import { imageUploadFields } from '../../shared/mcp-image-upload.ts';

type ObjectSchema = {
  type: string;
  properties: Record<string, unknown>;
  required?: readonly string[];
  additionalProperties?: boolean;
};

function choices(rule: unknown) {
  const field = rule as { enum?: readonly string[]; const?: string };
  return field.enum?.join('|') ?? field.const;
}

function describeAction(branch: ObjectSchema, properties: ObjectSchema['properties'], required: readonly string[]) {
  const fields = branch.properties;
  const action = choices(fields.action);
  const studio = fields.studio && !isDeepStrictEqual(fields.studio, properties.studio)
    ? ` (studio=${choices(fields.studio)})` : '';
  const extra = branch.required?.filter(key => !required.includes(key)) ?? [];
  const needs = extra.length ? extra.join(', ') : 'no extra fields';
  const summary = `${action}${studio} requires ${needs}.`;
  // Asset actions use open branches for required keys and a closed parent for allowed keys.
  if (branch.additionalProperties) return summary + ' Other non-upload fields are optional.';
  const optional = Object.keys(fields).filter(key => !required.includes(key) && !extra.includes(key));
  return optional.length ? `${summary} Optional fields are ${optional.join(', ')}.` : summary;
}

// Hosted validators apply the parent AND the selected branch. The parent already
// has the union of fields and actions, so its rules cover every valid variant.
// Keep the branches for tools/call only. Some clients skip tools with root unions.
export function hostedDiscoverySchema(schema: Partial<ObjectSchema> & {
  oneOf?: readonly ObjectSchema[];
  anyOf?: readonly unknown[];
  allOf?: readonly unknown[];
}) {
  const { oneOf, anyOf: _anyOf, allOf: _allOf, ...parent } = schema;
  const { properties, required = [] } = parent;
  if (!properties) return parent;
  if (schema === htmlPublishTool.inputSchema) {
    const target = { ...htmlPublishTool.inputSchema.properties.target, description: 'For cloud_web, include params.targetKind="html".' };
    return { ...parent, properties: { ...properties, target } };
  }
  if (!oneOf) return parent;
  const description = [
    `Always include ${required.join(', ')}. Only the following additional fields are allowed by action.`,
    ...oneOf.map(branch => describeAction(branch, properties, required)),
  ];
  if (oneOf.some(branch => branch.additionalProperties)) {
    description.push(`Upload-only fields are ${Object.keys(imageUploadFields).join(', ')}.`);
  }
  const action = { ...properties.action as object, description: description.join('\n') };
  return { ...parent, properties: { ...properties, action } };
}
