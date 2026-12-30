import { Hono, type MiddlewareHandler } from 'hono';
import { recheckUploadConnection, type AuthEnv, type AuthMiddlewareDeps } from '../../auth/middleware.ts';
import type { AuthContext } from '../../contracts/auth.ts';
import { canStageHtml, htmlAgentUploadPath, type HtmlAgentUploads } from '../../services/html-community/agent-upload.ts';
import { HtmlCommunityError } from '../../services/html-community/policy.ts';
import type { HtmlCloudViewer } from '../../services/html-community/ports.ts';

export function createHtmlAgentUploadRoutes(deps: {
  uploads: Pick<HtmlAgentUploads, 'putUpload' | 'uploadConnection'>;
  authenticate: MiddlewareHandler<AuthEnv>;
  authDeps?: AuthMiddlewareDeps;
  resolveViewer: (auth: AuthContext) => Promise<HtmlCloudViewer>;
}) {
  const app = new Hono<AuthEnv>();
  const authorize: MiddlewareHandler<AuthEnv> = async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    if (c.req.header('authorization') !== undefined || c.req.query('ticket') === undefined) {
      return deps.authenticate(c, next);
    }
    if (c.req.header('cookie') || !deps.authDeps) return c.json({ error: { code: 'FORBIDDEN' } }, 403);
    return next();
  };
  app.put(`${htmlAgentUploadPath}/:uploadId`, authorize, async c => {
    const id = c.req.param('uploadId');
    try {
      const bearer = c.req.header('authorization');
      const grant = bearer === undefined ? await deps.uploads.uploadConnection(id, c.req.raw) : null;
      const auth = grant ? await recheckUploadConnection(deps.authDeps!, grant.method, grant.tokenId) : c.get('auth');
      if (grant && !auth) return c.json({ error: { code: 'UPLOAD_NOT_FOUND', message: 'Upload unavailable or expired.' } }, 404);
      if (!auth || (!grant && !/^Bearer\s+\S+$/i.test(bearer ?? '')) || !canStageHtml(auth)) {
        return c.json({ error: { code: 'FORBIDDEN', message: 'HTML upload denied.' } }, 403);
      }
      const viewer = await deps.resolveViewer(auth);
      const store = deps.authDeps?.store;
      const tokenId = auth.tokenId;
      const stillActive = store && tokenId && (auth.authMethod === 'pat' || auth.authMethod === 'oauth_bearer')
        ? async () => Boolean(await (auth.authMethod === 'pat'
          ? store.findActivePatById(tokenId) : store.findActiveOAuthTokenById(tokenId)))
        : undefined;
      const result = await deps.uploads.putUpload(viewer, id, c.req.raw, auth, stillActive);
      return c.json(result, 201);
    } catch (error) {
      if (error instanceof HtmlCommunityError) {
        return c.json({ error: { code: error.code, message: error.message } }, error.status as 400 | 401 | 404 | 413);
      }
      return c.json({ error: { code: 'UPLOAD_FAILED', message: 'HTML upload failed.' } }, 500);
    }
  });
  return app;
}
