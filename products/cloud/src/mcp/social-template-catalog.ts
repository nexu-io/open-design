import { hasScope, type AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import { externalCatalogTools } from '../../shared/external-social-catalog-mcp.ts';
const [externalSocialCatalogTool] = externalCatalogTools;
import { validateInput } from '../../shared/phase1-tools.ts';
import { ToolInputError } from '../../shared/tool-input-error.ts';
import { SOCIAL_TEMPLATES_CATEGORY } from '../services/prism-social-catalog.ts';
import { requireToolScopes } from './tool-scopes.ts';

type Args = Record<string, unknown>;

export interface SocialCatalogMcpPort {
  listSocialTemplates?(
    auth: AuthContext,
    args: { query?: string; offset?: number; limit?: number; locale?: string },
  ): Promise<Args>;
  getSocialTemplate?(
    auth: AuthContext,
    args: { templateId: string; locale?: string; includeRecipe: boolean },
  ): Promise<Args>;
}

const SOCIAL_TEMPLATE_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;

export function isSocialTemplateCategory(category: string | undefined): boolean {
  if (!category) return false;
  const normalized = category.trim().toLowerCase();
  return normalized === SOCIAL_TEMPLATES_CATEGORY || normalized === 'social' || normalized === 'social_viral';
}

export async function dispatchSocialCatalogCategory(
  auth: AuthContext,
  catalogPort: SocialCatalogMcpPort | undefined,
  action: string,
  id: string | undefined,
  options: { query?: string; limit?: number; cursor?: string },
): Promise<Args> {
  if (!catalogPort) {
    throw new CloudError('SERVICE_UNAVAILABLE', 'Catalog service is not wired', { status: 503, applied: false });
  }
  if (action === 'get') {
    if (!id) throw new ToolInputError('id is required for social template get.', 'id', 'missing');
    return getSocialTemplateForMcp(auth, catalogPort, id);
  }
  return listOrSearchSocialTemplates(auth, catalogPort, options);
}

function parseNumericCursor(cursor: string | undefined): number {
  if (!cursor) return 0;
  const parsed = Number.parseInt(cursor, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

export async function listOrSearchSocialTemplates(
  auth: AuthContext,
  catalogPort: SocialCatalogMcpPort,
  options: { query?: string; limit?: number; cursor?: string },
): Promise<Args> {
  if (!catalogPort.listSocialTemplates) {
    return {
      kind: 'templates',
      studio: 'motion',
      category: SOCIAL_TEMPLATES_CATEGORY,
      total: 0,
      catalogTotal: 0,
      templates: [],
      nextCursor: null,
    };
  }
  const offset = parseNumericCursor(options.cursor);
  const safeLimit = typeof options.limit === 'number' && Number.isFinite(options.limit)
    ? Math.max(1, Math.min(60, Math.floor(options.limit)))
    : 24;
  const page = await catalogPort.listSocialTemplates(auth, {
    query: options.query,
    offset,
    limit: safeLimit,
  });
  const items = Array.isArray(page.items) ? (page.items as Args[]) : [];
  const nextOffset = typeof page.next === 'number' ? String(page.next) : null;
  return {
    kind: 'templates',
    studio: 'motion',
    category: SOCIAL_TEMPLATES_CATEGORY,
    total: typeof page.total === 'number' ? page.total : items.length,
    catalogTotal: typeof page.catalogTotal === 'number' ? page.catalogTotal : items.length,
    ...(typeof page.catalogVersion === 'string' ? { catalogVersion: page.catalogVersion } : {}),
    ...(typeof page.catalogReady === 'boolean' ? { catalogReady: page.catalogReady } : {}),
    ...(typeof page.source === 'string' ? { source: page.source } : {}),
    templates: items.map(item => ({
      ...item,
      templateId: item.id,
    })),
    nextCursor: nextOffset,
  };
}

export async function getSocialTemplateForMcp(
  auth: AuthContext,
  catalogPort: SocialCatalogMcpPort,
  templateId: string,
): Promise<Args> {
  if (!catalogPort.getSocialTemplate) {
    throw new CloudError('NOT_FOUND', `Social template '${templateId}' not found`, { status: 404, applied: false });
  }
  const includeRecipe = auth.authMethod === 'pilot_turn';
  const detail = await catalogPort.getSocialTemplate(auth, { templateId, includeRecipe });
  return {
    ...detail,
    studio: 'motion',
    category: SOCIAL_TEMPLATES_CATEGORY,
    recipeAccess: includeRecipe ? 'full' : 'public_only',
  };
}

export function canDiscoverExternalSocialCatalogTool(auth: AuthContext): boolean {
  return auth.authMethod !== 'preview_token' && hasScope(auth, 'mcp:tools') && hasScope(auth, 'projects:read');
}

export async function dispatchExternalSocialCatalogTool(
  auth: AuthContext,
  catalogPort: SocialCatalogMcpPort | undefined,
  args: Args,
  onAccepted?: () => void,
): Promise<Args> {
  if (auth.authMethod === 'preview_token') {
    throw new CloudError('FORBIDDEN', 'Preview tokens cannot query the social template catalog.', { status: 403, applied: false });
  }
  requireToolScopes(auth, ['projects:read']);
  validateInput(externalSocialCatalogTool.inputSchema, args);
  onAccepted?.();
  return dispatchSocialCatalogCategory(
    auth,
    catalogPort,
    typeof args.action === 'string' ? args.action : 'list',
    typeof args.id === 'string' ? args.id.trim() : undefined,
    {
      query: typeof args.query === 'string' ? args.query : undefined,
      limit: typeof args.limit === 'number' ? args.limit : undefined,
      cursor: typeof args.cursor === 'string' ? args.cursor : undefined,
    },
  );
}

export async function tryFallbackSocialTemplateForMcp(
  auth: AuthContext,
  catalogPort: SocialCatalogMcpPort,
  templateId: string,
  originalError: unknown,
): Promise<Args> {
  if (
    originalError instanceof CloudError
    && originalError.status === 404
    && catalogPort.getSocialTemplate
    && SOCIAL_TEMPLATE_SLUG_RE.test(templateId.trim())
  ) {
    try {
      return await getSocialTemplateForMcp(auth, catalogPort, templateId);
    } catch {
      throw originalError;
    }
  }
  throw originalError;
}
