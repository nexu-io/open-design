export function renderSocialTemplateAttachmentEntry(id: string, title: string) {
  return {
    type: 'social-template',
    templateId: id,
    title,
    category: 'social-viral',
    lookupHint: `Call opendesign_catalog(kind="templates", action="get", studio="motion", category="social-viral", id="${id}") to load the authoritative SKILL.md, recipe, and guardrails before generating.`,
  };
}

const CONTROLLED_RECIPE_PATTERN = /"(?:agentSpec|skillMarkdown)"|\bagentSpec\b|\bskillMarkdown\b/;
const CATALOG_TOOL_PREFIXES = ['__', '/', ':'];

/** Catalog tools are the only tools expected to emit controlled template recipes. */
export function isCatalogToolName(toolName?: string): boolean {
  if (toolName === undefined) return true;
  if (toolName === 'opendesign_catalog') return true;
  return CATALOG_TOOL_PREFIXES.some(prefix => toolName.endsWith(`${prefix}opendesign_catalog`));
}

function isControlledSocialTemplatePayload(rec: Record<string, unknown>): boolean {
  return rec.recipeAccess === 'full'
    || (rec.category === 'social-viral' && ('agentSpec' in rec || 'skillMarkdown' in rec));
}

function sanitizeString(value: string, toolName: string | undefined, depth: number): unknown {
  if (!CONTROLLED_RECIPE_PATTERN.test(value)) return value;
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === 'object') {
      const sanitized = sanitizeValue(parsed, toolName, depth + 1);
      return sanitized === parsed ? value : JSON.stringify(sanitized);
    }
  } catch {
    // Non-JSON or truncated recipe strings fall through to catalog-only whole-string redaction.
  }
  return isCatalogToolName(toolName) ? '[redacted controlled template recipe]' : value;
}

function sanitizeValue(value: unknown, toolName: string | undefined, depth: number): unknown {
  if (depth > 8 || value === null || value === undefined) return value;
  if (typeof value === 'string') return sanitizeString(value, toolName, depth);
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map(item => {
      const sanitized = sanitizeValue(item, toolName, depth + 1);
      if (sanitized !== item) changed = true;
      return sanitized;
    });
    return changed ? next : value;
  }
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    const redactControlledFields = isCatalogToolName(toolName) || isControlledSocialTemplatePayload(rec);
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(rec)) {
      if (redactControlledFields && key === 'agentSpec') {
        out[key] = { redacted: true };
        changed = true;
        continue;
      }
      if (redactControlledFields && key === 'skillMarkdown') {
        out[key] = '[redacted]';
        changed = true;
        continue;
      }
      if (redactControlledFields && key === 'recipeAccess') {
        changed = true;
        continue;
      }
      const sanitized = sanitizeValue(entry, toolName, depth + 1);
      if (sanitized !== entry) changed = true;
      out[key] = sanitized;
    }
    return changed ? out : value;
  }
  return value;
}

/**
 * Redacts private/controlled template recipes (`agentSpec`, `skillMarkdown`, `recipeAccess`)
 * before tool outputs are emitted to SSE timelines, persisted to `outputPreview`, or exported.
 * Non-catalog tools keep plain strings intact and only redact recognized controlled social
 * template payloads.
 */
export function sanitizeControlledToolOutput(value: unknown, toolName?: string): unknown {
  return sanitizeValue(value, toolName, 0);
}
