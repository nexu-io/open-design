import { Hono, type MiddlewareHandler } from 'hono';
import type { AuthEnv } from '../../auth/middleware.ts';
import { hasMinRole, hasScope, isWorkspaceWritable, type AuthContext } from '../../contracts/auth.ts';
import { htmlAgentUploadPath, type HtmlAgentUploads } from '../../services/html-community/agent-upload.ts';
import { HtmlCommunityError } from '../../services/html-community/policy.ts';
import type { HtmlCloudViewer } from '../../services/html-community/ports.ts';

export function createHtmlAgentUploadRoutes(deps: {
  uploads: Pick<HtmlAgentUploads, 'putUpload'>;
  authenticate: MiddlewareHandler<AuthEnv>;
  resolveViewer: (auth: AuthContext) => Promise<HtmlCloudViewer>;
}) {
  const app = new Hono<AuthEnv>();
  app.put(`${htmlAgentUploadPath}/:uploadId`, deps.authenticate, async c => {
    c.header('Cache-Control', 'private, no-store');
    const auth = c.get('auth');
    if (!auth || !/^Bearer\s+\S+$/i.test(c.req.header('authorization') ?? '')
      || !['pat', 'oauth_bearer', 'oidc_jwt', 'pilot_turn'].includes(auth.authMethod)
      || !hasMinRole(auth, 'editor') || !isWorkspaceWritable(auth)
      || !hasScope(auth, 'projects:write') || !hasScope(auth, 'mcp:tools')) {
      return c.json({ error: { code: 'FORBIDDEN', message: 'HTML upload denied.' } }, 403);
    }
    try {
      const viewer = await deps.resolveViewer(auth);
      const result = await deps.uploads.putUpload(viewer, c.req.param('uploadId'), c.req.raw);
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
