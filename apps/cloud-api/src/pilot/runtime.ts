import { Pool } from 'pg';
import type { createDesignIntegration } from '../auth/integration.js';
import type { createDesignPilot, DesignPilotBinding } from '../auth/pilot.js';
import type { BuiltinToolBinding, BuiltinToolPolicy } from '../auth/tools.js';
import { CloudError } from '../contracts/errors.js';
import { createPgDatabase, type TransactionalDb } from '../db/types.js';
import type { ShelfClient } from '../shelf/client.js';
import { createPilotClient } from './client.js';
import { createPilotContext, createPilotWritableContext } from './context.js';
import { createPilotRuns } from './service.js';
import { createPilotRunStore } from './store.js';

const pilotWriteTool = 'design_pilot_write';
const pilotWritePolicy: BuiltinToolPolicy = (tool, request) =>
  tool === pilotWriteTool && (request.action === 'project.write' || request.action === 'project.read');

function toBuiltinWriteBinding(binding: DesignPilotBinding): BuiltinToolBinding {
  if (binding.credentialKind !== 'session' || !binding.projectId) {
    throw new CloudError('FORBIDDEN', 'Writable Pilot session required');
  }
  return {
    source: 'builtin',
    credentialKind: 'session',
    tool: pilotWriteTool,
    action: 'project.write',
    credentialId: binding.credentialId,
    credentialRevision: binding.credentialRevision,
    authUserId: binding.authUserId,
    appUserId: binding.appUserId,
    workspaceId: binding.workspaceId,
    workspaceMemberId: binding.workspaceMemberId,
    projectId: binding.projectId,
  };
}

export function pilotRuntime(
  env: NodeJS.ProcessEnv,
  db: TransactionalDb,
  shelf: ShelfClient,
  access: ReturnType<typeof createDesignPilot> | undefined,
  fetcher?: typeof fetch,
  bindBuiltinTool?: ReturnType<typeof createDesignIntegration>['bindBuiltinTool'],
) {
  const { PILOT_URLS: origin, DESIGN_PILOT_SEAL_SECRET: sealSecret, OPENDESIGN_PILOT_SERVICE_TOKEN: token } = env;
  if (!access || !origin || !sealSecret || !token) return;
  if (Buffer.byteLength(token.trim()) < 32 || token === sealSecret || token === env.OPENGAME_INTERNAL_API_TOKEN ||
      token === (env.OPENDESIGN_INTERNAL_API_TOKEN || env.OPENDESIGN_S2S_API_KEY)) {
    throw new Error('Dedicated Pilot service credentials required');
  }
  const pool = new Pool({ connectionString: env.DATABASE_URL, max: 4, connectionTimeoutMillis: 5000 });
  pool.on('error', () => console.error('Pilot coordination database unavailable'));
  const writable = Boolean(bindBuiltinTool) && env.DESIGN_PILOT_READ_ONLY !== 'true';
  const { service, reconcile } = createPilotRuns({
    access,
    sealSecret,
    client: createPilotClient({ origin, ...(fetcher && { fetcher }) }),
    context: writable ? createPilotWritableContext(db, shelf) : createPilotContext(db, shelf),
    ...(writable && bindBuiltinTool && {
      mount: async (binding, project) =>
        bindBuiltinTool(toBuiltinWriteBinding(binding), pilotWritePolicy).mount('rw', async () => project),
      resolveProject: async binding => {
        if (!binding.projectId) return null;
        const { rows: [row] } = await db.query<{ shelf_project_id: string; head_revision: string }>(
          `SELECT shelf_project_id, head_revision FROM design_projects
            WHERE project_id = $1 AND workspace_id = $2 AND owner_app_user_id = $3
              AND owner_member_id = $4 AND project_mode = 'editable' AND deleted_at IS NULL`,
          [binding.projectId, binding.workspaceId, binding.appUserId, binding.workspaceMemberId],
        );
        return row ? { shelfProjectId: row.shelf_project_id, headRevision: String(row.head_revision) } : null;
      },
      writeback: async (binding, { shelfRevision, summary }) => {
        const result = await bindBuiltinTool(toBuiltinWriteBinding(binding), pilotWritePolicy).writeback(
          { db, shelf },
          {
            projectId: binding.projectId!,
            workspaceId: binding.workspaceId,
            requestId: binding.requestId,
            shelfRevision,
            summary,
          },
        );
        return { versionId: result.version.version_id, revision: String(result.version.shelf_revision) };
      },
    }),
    store: createPilotRunStore(db),
    locks: createPgDatabase(pool),
  });
  let active: Promise<void> | undefined;
  const timer = setInterval(() => {
    active ??= reconcile().catch(() => console.error('Pilot recovery unavailable')).finally(() => { active = undefined; });
  }, 15000);
  timer.unref();
  return { service, reconcile, async close() { clearInterval(timer); await active; await pool.end(); } };
}
