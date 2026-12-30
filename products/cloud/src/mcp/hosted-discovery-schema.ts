import { isDeepStrictEqual } from 'node:util';

type ObjectSchema = {
  type: string;
  properties: Record<string, unknown>;
  required?: readonly string[];
  additionalProperties?: boolean;
};

// JSON Schema applies the parent constraints AND the matching oneOf branch.
// Keep the property names even when their constraints are shared: a closed
// branch must still allow those keys. Never mutate the server's validators.
export function hostedDiscoverySchema(schema: Partial<ObjectSchema> & { oneOf?: readonly ObjectSchema[] }) {
  const parent = schema.properties;
  if (!parent || schema.type !== 'object' || !schema.oneOf) return schema;
  const oneOf = schema.oneOf.map(branch => {
    if (branch.type !== 'object') return branch;
    const { type: _type, properties, required, additionalProperties, ...rest } = branch;
    const extraRequired = required?.filter(key => !schema.required?.includes(key));
    return {
      ...rest,
      properties: Object.fromEntries(Object.entries(properties).map(([key, rule]) =>
        [key, isDeepStrictEqual(rule, parent[key]) ? {} : rule])),
      ...(extraRequired?.length ? { required: extraRequired } : {}),
      ...(additionalProperties !== true ? { additionalProperties } : {}),
    };
  });
  return { ...schema, oneOf };
}
