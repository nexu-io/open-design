import { validateInput } from '../../shared/phase1-tools.ts';
import { projectManagementTool } from '../../shared/project-management.ts';
import { publicToolName } from '../../shared/public-names.mjs';
import { ToolInputError } from '../../shared/tool-input-error.ts';

type Args = Record<string, unknown>;

export function isArgumentObject(value: unknown): value is Args {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function decimalSignature(text: string): { sign: string; digits: string; exp: number } | null {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match) return null;
  const sign = match[1] === '-' ? '-' : '';
  const intPart = match[2];
  const fracPart = match[3] ?? '';
  const rawExp = match[4] ? Number.parseInt(match[4], 10) : 0;
  if (!Number.isSafeInteger(rawExp)) return null;
  const combined = intPart + fracPart;
  const firstNonZero = combined.search(/[1-9]/);
  if (firstNonZero === -1) return { sign: '', digits: '0', exp: 0 };
  let end = combined.length;
  while (combined[end - 1] === '0') end--;
  const exp = intPart.length - firstNonZero - 1 + rawExp;
  return { sign, digits: combined.slice(firstNonZero, end), exp };
}

function safeNumber(value: number, source: string): boolean {
  if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) return false;
  const canonical = String(value);
  if (source === canonical) return true;
  const srcSig = decimalSignature(source);
  const canSig = decimalSignature(canonical);
  return Boolean(srcSig && canSig && srcSig.sign === canSig.sign && srcSig.digits === canSig.digits && srcSig.exp === canSig.exp);
}

// JSON.parse alone silently keeps the last duplicate key, including escaped spellings of "action".
// Validate numeric literals from the raw JSON text rather than JSON.parse's 3rd reviver context arg,
// which is unavailable on Node 22 (engines.node >=22.18.0).
function parseContainer(text: string, field: string): unknown {
  const kind = text.startsWith('[') ? 'array' : 'object';
  const invalid = () => new ToolInputError(
    `${field} must be a JSON ${kind} with unique keys and safe numbers.`, field, 'invalid_format',
  );
  let keys = 0;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text, (_key, value) => {
      if (isArgumentObject(value)) keys += Object.keys(value).length;
      return value;
    });
  } catch {
    // Never echo the JSON parser's excerpt of the caller's payload.
    throw invalid();
  }
  // Strip JSON string literals once so separator counting and numeric-literal checks ignore string contents.
  const stripped = text.replace(/"(?:[^"\\]|\\.)*"/g, '""');
  const separators = stripped.split(':').length - 1;
  if (keys !== separators) throw invalid();
  for (const match of stripped.matchAll(/-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
    const token = match[0];
    if (!safeNumber(Number(token), token)) throw invalid();
  }
  return parsed;
}

function schemaTypes(schema: Args): readonly string[] {
  if (typeof schema.type === 'string') return [schema.type];
  if (Array.isArray(schema.type)) return schema.type.filter((item): item is string => typeof item === 'string');
  return [];
}

// Only coerce values with an explicit schema. Preserve free text, paths and opaque payloads verbatim.
export function normalizeArgument(schema: unknown, raw: unknown, field = 'arguments'): unknown {
  if (!isArgumentObject(schema)) return raw;
  const types = schemaTypes(schema);
  const hasType = (expected: string) => types.includes(expected);
  let value = raw;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (Array.isArray(schema.enum)) return text;
    // A string accepted by the union already has a valid type. Its contents may be authored text.
    if (hasType('string') && types.length > 1) return raw;
    if (hasType('boolean') && /^(true|false)$/i.test(text)) return text.toLowerCase() === 'true';
    if (hasType('integer') || hasType('number')) {
      const n = Number(text);
      if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text) && safeNumber(n, text)) return n;
    }
    if (hasType('string') && (schema.pattern || field.endsWith('Id')
      || field === 'params.subAction' || field === 'params.action')) return text;
    if ((hasType('object') && text.startsWith('{')) || (hasType('array') && text.startsWith('['))) {
      value = parseContainer(text, field);
    }
  }
  if (Array.isArray(schema.oneOf)) {
    if (isArgumentObject(value) && typeof value.type === 'string') {
      const type = value.type.trim();
      const variant = schema.oneOf.find(item => item.properties?.type?.enum?.includes(type));
      if (variant) return normalizeArgument(variant, value, field);
    } else if (typeof raw === 'string') {
      for (const variant of schema.oneOf) {
        const coerced = normalizeArgument(variant, raw, field);
        if (coerced !== raw) return coerced;
      }
    }
  }
  if (hasType('array') && Array.isArray(value)) {
    return value.map((item, index) => normalizeArgument(schema.items, item, `${field}[${index}]`));
  }
  if (!hasType('object') || !isArgumentObject(value)) return value;

  const properties = isArgumentObject(schema.properties) ? schema.properties : null;
  const additionalSchema = isArgumentObject(schema.additionalProperties) ? schema.additionalProperties : null;
  if (!properties && !additionalSchema) return value;

  const out = { ...value };
  for (const key of Object.keys(value)) {
    const exactMatch = properties && Object.hasOwn(properties, key) ? key : null;
    const camel = exactMatch ?? key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
    if (properties && Object.hasOwn(properties, camel)) {
      const path = field === 'arguments' ? camel : `${field}.${camel}`;
      if (camel !== key) {
        if (Object.hasOwn(out, camel)) {
          throw new ToolInputError(`Pass only ${path}, without ${key}.`, path, 'invalid_combination');
        }
        delete out[key];
      }
      out[camel] = normalizeArgument(properties[camel], value[key], path);
      continue;
    }
    if (additionalSchema) {
      const path = field === 'arguments' ? key : `${field}.${key}`;
      out[key] = normalizeArgument(additionalSchema, value[key], path);
    }
  }
  return out;
}

// project_manage is a telemetry bucket, not a callable alias. Keep the dispatch allowlist explicit.
export const recoverableTools: ReadonlySet<string> = new Set([
  'opendesign_project_read', 'opendesign_project_write', 'opendesign_verify', 'opendesign_studio_action',
  projectManagementTool.name, publicToolName('motion_get_project'),
]);

export function normalizeToolArguments(name: string, schema: unknown, raw: unknown): Args {
  const args = normalizeArgument(schema, raw);
  if (!isArgumentObject(args)) throw new ToolInputError('arguments must be an object.', 'arguments', 'invalid_type');
  if (isArgumentObject(args.params) && Object.hasOwn(args.params, 'project_id')) {
    throw new ToolInputError('Pass projectId only at the top level.', 'params.project_id', 'invalid_combination');
  }
  if (name === 'opendesign_studio_action' && isArgumentObject(args.params)) {
    args.params = normalizeArgument({
      type: 'object', properties: { subAction: { type: 'string' }, action: { type: 'string' } },
    }, args.params, 'params');
  }
  return args;
}

const inspectSchema = {
  type: 'object', additionalProperties: true,
  properties: {
    compositionPath: { type: 'string', minLength: 1 },
    offset: { type: 'integer', minimum: 0 },
    limit: { type: 'integer', minimum: 1, maximum: 100 },
  },
};

export function normalizeMotionInspection(params: Args) {
  const input = normalizeArgument(inspectSchema, params, 'params') as Args;
  validateInput(inspectSchema, input, 'params', 'params');
  const compositionPath = typeof input.compositionPath === 'string' ? input.compositionPath.trim() : undefined;
  if (compositionPath === '') {
    throw new ToolInputError('compositionPath must not be blank.', 'params.compositionPath', 'invalid_format');
  }
  return {
    ...(compositionPath !== undefined ? { compositionPath } : {}),
    ...(typeof input.offset === 'number' ? { offset: input.offset } : {}),
    ...(typeof input.limit === 'number' ? { limit: input.limit } : {}),
  };
}

function example(name: string, args: Args) {
  const studio = args.studio === 'motion' || args.studio === 'tv' ? args.studio : 'game';
  switch (name) {
    case 'opendesign_project_read':
      if (args.studio === 'design') return { studio: 'design', action: 'get', projectId: 'PROJECT_ID' };
      return studio === 'tv' ? { studio: 'tv', action: 'get', projectId: 'PROJECT_ID' } : { studio, action: 'list' };
    case 'opendesign_project_write':
      return {
        studio: args.studio === 'design' ? 'design' : studio, action: 'create', requestId: 'REQUEST_ID', title: 'Demo',
        ...(studio === 'motion' ? { requirements: 'Demo' } : {}),
      };
    case 'opendesign_verify':
      return {
        studio,
        verifier: studio === 'motion' ? 'info' : studio === 'tv' ? 'tv_canvas_audit' : 'validate',
        projectId: 'PROJECT_ID',
      };
    case 'opendesign_studio_action':
      if (studio === 'motion') return { studio, action: 'work_round' };
      if (studio === 'tv') return { studio, action: 'canvas_author', projectId: 'PROJECT_ID', params: { operations: [] } };
      return { studio, action: 'search_game_props', projectId: 'PROJECT_ID' };
    case projectManagementTool.name:
      return { action: 'info', projectId: 'project' };
    default:
      return {};
  }
}

export function argumentHint(name: string, args: Args, error: ToolInputError): ToolInputError {
  const field = error.invalid_field;
  const detail = error.message.replace(/^INVALID_ARGUMENT: /, '').replace(/[\r\n]+/g, ' ').slice(0, 260);
  const fix = error.validation_rule === 'unknown_field' ? 'Remove the unknown field.' :
    error.validation_rule === 'missing' && /Id$|^(title|prompt|requirements)$/.test(field) ? 'Supply a non-empty string.' : '';
  return new ToolInputError(
    [detail.includes(field.replaceAll('[]', '')) || field === 'unknown_field' || detail.startsWith('arguments.')
      ? detail : `${field}: ${detail}`, fix,
      `Example (replace IDs): ${JSON.stringify(example(name, args))}`].filter(Boolean).join(' '),
    field, error.validation_rule,
  );
}
