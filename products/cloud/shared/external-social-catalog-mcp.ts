/** Read-only social-viral template catalog operation exposed to external MCP clients on hosted OpenGame. */
const readOnlyAnnotations = { readOnlyHint: true, openWorldHint: false } as const;
const kind = { enum: ['templates'] } as const;
const studio = { enum: ['motion'] } as const;
const category = { enum: ['social-viral'] } as const;
const id = { type: 'string', minLength: 1, maxLength: 64, pattern: '^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$' } as const;
const query = { type: 'string', maxLength: 200 } as const;
const limit = { type: 'integer', minimum: 1, maximum: 60 } as const;
const cursor = { type: 'string', maxLength: 64 } as const;

const externalSocialCatalogTool = {
  name: 'opendesign_catalog',
  title: 'OpenDesign · Social Templates Catalog',
  description:
    'Browse, search, or inspect public social-viral video template metadata (kind="templates", studio="motion", category="social-viral"). External clients receive public card metadata only (recipeAccess="public_only").',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['kind', 'action', 'studio', 'category'],
    properties: {
      kind,
      action: { enum: ['list', 'search', 'get'] },
      studio,
      category,
      id,
      query,
      limit,
      cursor,
    },
    oneOf: [
      {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'action', 'studio', 'category'],
        properties: {
          kind,
          action: { enum: ['list', 'search'] },
          studio,
          category,
          query,
          limit,
          cursor,
        },
      },
      {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'action', 'studio', 'category', 'id'],
        properties: {
          kind,
          action: { enum: ['get'] },
          studio,
          category,
          id,
        },
      },
    ],
  },
  annotations: readOnlyAnnotations,
} as const;

export const externalCatalogTools = [externalSocialCatalogTool] as const;
