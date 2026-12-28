import { assertWorkspaceWritable, hasMinRole, hasScope, isWriteScope, type AuthContext, type PatScope } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';

export function requireToolScopes(auth: AuthContext, scopes: readonly PatScope[]): void {
  if (scopes.some(isWriteScope)) {
    assertWorkspaceWritable(auth);
    if (!hasMinRole(auth, 'editor')) {
      throw new CloudError('FORBIDDEN', 'Workspace access is read-only for this role and does not permit write operations.', {
        status: 403,
        applied: false,
        details: { requiredRole: 'editor', actualRole: auth.role },
      });
    }
  }
  if (!hasScope(auth, 'mcp:tools')) {
    throw new CloudError('INSUFFICIENT_SCOPE', "Missing required scope 'mcp:tools'", {
      status: 403,
      applied: false,
      details: { requiredScope: 'mcp:tools' },
    });
  }
  for (const scope of scopes) {
    if (!hasScope(auth, scope)) {
      throw new CloudError('INSUFFICIENT_SCOPE', `Missing required scope '${scope}'`, {
        status: 403,
        applied: false,
        details: { requiredScope: scope },
      });
    }
  }
}
