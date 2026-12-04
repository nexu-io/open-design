import type { Express } from 'express';
import { parseMcpCatalogQuery } from '../integrations/mcp-registry.js';
import type { RouteDeps } from '../server-context.js';

export interface RegisterMcpCatalogRoutesDeps extends RouteDeps<'http' | 'mcpCatalog'> {}

// Read-only proxy over the configured MCP registry. The daemon owns the
// fetch, the sanitizing and the disk cache; the web UI only uses the result
// to prefill the "Add MCP server" form. When the admin turned the catalog
// off (`OD_MCP_CATALOG_URL=off`) the route answers 404 so clients hide it.
export function registerMcpCatalogRoutes(app: Express, ctx: RegisterMcpCatalogRoutesDeps): void {
  const { isLocalSameOrigin, resolvedPortRef, sendApiError } = ctx.http;

  app.get('/api/mcp/catalog', async (req, res) => {
    if (!isLocalSameOrigin(req, resolvedPortRef.current)) {
      return res.status(403).json({ error: 'cross-origin request rejected' });
    }
    const catalog = ctx.mcpCatalog;
    if (!catalog) {
      return sendApiError(res, 404, 'NOT_FOUND', 'The MCP catalog is turned off on this daemon.');
    }
    try {
      res.json(await catalog.list(parseMcpCatalogQuery(req.query as Record<string, unknown>)));
    } catch (err) {
      sendApiError(res, 500, 'INTERNAL_ERROR', err instanceof Error ? err.message : String(err));
    }
  });
}
