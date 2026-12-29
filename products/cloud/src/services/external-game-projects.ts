import { listShelfFilesAt, verifyShelfRevision, type ShelfClient } from '../../gateway/cloud/shelf/client.ts';
import { requestDigest } from '../../gateway/request-uuid.ts';
import { cloudDataKey, isCloudDataOwner, type CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import type { CloudTrackingBridgeActor } from '../../shared/cloud-tracking-bridge.ts';
import type { ExternalGameToolName } from '../../shared/external-game-mcp.ts';
import { appendLocalAgentUtm, normalizeClientApp } from '../../tracking/v2/contract.ts';
import { hasMinRole, hasScope, resolveAuthClientAppRaw, type AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import { dispatchPilotTvTool, type PilotTvPort } from '../mcp/pilot-tv-kernel.ts';
import { canReadGameDraft, type GameProjectReadPort, type GameProjectRecord } from './game-ports.ts';
import { normalizeGameId } from './game-play-service.ts';
import type { GameWebPublishService } from './game-web-publish.ts';
import type { ExternalDesignProjectHandler } from './external-design-projects.ts';

type Args = Record<string, unknown>;
export type ExternalGameToolMeta = {
  readonly clientName?: string;
  readonly traceId?: string;
  readonly expectedRevision?: string;
};
export type ExternalGameProjectTool = ((
  auth: AuthContext,
  name: ExternalGameToolName,
  args: Args,
  expectedPublication?: string,
  meta?: ExternalGameToolMeta,
) => Promise<Args>) & {
  verifyDesignPublishVersion?: (auth: AuthContext, projectId: string, versionId: string) => Promise<void>;
};
export type CreateOwnedGame = (
  owner: CloudDataOwner,
  title: string,
  requestId: string,
  trackingActor?: CloudTrackingBridgeActor,
) => Promise<{ projectId: string; versionId: string }>;

type Options = {
  projects?: GameProjectReadPort;
  createOwnedGame?: CreateOwnedGame;
  refreshGameDelivery?: (owner: CloudDataOwner, gameId: string, trackingActor?: CloudTrackingBridgeActor) => Promise<void>;
  shelf?: Pick<ShelfClient, 'list' | 'read' | 'stat' | 'getRevision' | 'commit'>;
  appOrigin: string;
  publication?: Pick<GameWebPublishService, 'status' | 'change'>;
  design?: ExternalDesignProjectHandler;
  tv?: PilotTvPort;
};

const maxTextBytes = 8 * 1024 * 1024;
const textExtension = /\.(?:html?|css|js|mjs|cjs|json|map|txt|md|svg|csv|ya?ml|glsl|vert|frag)$/i;
const privatePath = /^(?:game\.json|trailer|publish|library|assets\/playtests)(?:\/|$)/i;

function visiblePath(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 240 && !privatePath.test(value)
    && value.split('/').every(part => /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u.test(part)
      && !/[. ]$/.test(part) && part.toLowerCase() !== 'node_modules');
}

function textPath(value: unknown): string {
  if (!visiblePath(value) || !textExtension.test(value)) throw new CloudError('INVALID_PATH', 'Use a relative game text source path.');
  return value;
}

function tooLarge() {
  return new CloudError('INVALID_ARGUMENT', 'Game text files and write batches are limited to 8 MiB.', { status: 413, applied: false });
}

function version(value: unknown): string {
  if (typeof value !== 'string' || !/^\S{1,200}$/.test(value)) throw new CloudError('INVALID_ARGUMENT', 'A game version is required.');
  return value;
}

function requestKey(value: unknown, scope: string) {
  if (typeof value !== 'string' || !/^[\w-]{1,100}$/.test(value)) throw new CloudError('INVALID_ARGUMENT', 'A stable requestId is required.');
  return 'og-mcp:' + requestDigest([scope, value]);
}

function fileBatch(files: unknown) {
  if (!Array.isArray(files) || files.length < 1 || files.length > 100) throw new CloudError('INVALID_ARGUMENT', 'Write between 1 and 100 files.');
  let bytes = 0;
  const names: string[] = [];
  return files.map(file => {
    const path = textPath(file?.path);
    const name = path.toLowerCase();
    if (names.some(other => other === name || other.startsWith(name + '/') || name.startsWith(other + '/'))) {
      throw new CloudError('INVALID_PATH', 'Conflicting paths in the same write.');
    }
    names.push(name);
    const body: unknown = file.content;
    if (typeof body !== 'string' || /[\x00\uD800-\uDFFF]/u.test(body)) throw new CloudError('INVALID_ARGUMENT', 'Each file must contain UTF-8 text.');
    bytes += Buffer.byteLength(body);
    if (bytes > maxTextBytes) throw tooLarge();
    return { path, body };
  });
}

function projectSummary(project: GameProjectRecord) {
  return { projectId: project.id, title: project.title, status: project.status, updatedAt: project.updatedAt };
}

async function readSourceFile(shelf: NonNullable<Options['shelf']>, shelfProjectId: string, args: Args) {
  const path = textPath(args.path);
  const versionId = args.versionId === undefined ? (await shelf.getRevision({ projectId: shelfProjectId })).revision : version(args.versionId);
  const selected = { projectId: shelfProjectId, path, revision: versionId };
  const meta = await shelf.stat(selected);
  if (!meta) throw new CloudError('NOT_FOUND', 'Game file not found at this version.');
  if (meta.size > maxTextBytes) throw tooLarge();
  const file = await shelf.read(selected);
  if (file.status !== 'ok') throw new CloudError('STORAGE_ERROR', 'Shelf did not return the selected file.');
  verifyShelfRevision(versionId, file.revision);
  if (file.body.byteLength > maxTextBytes) throw tooLarge();
  if (file.body.includes(0)) throw new CloudError('INVALID_ARGUMENT', 'The selected game file contains binary data.');
  try {
    const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(file.body);
    return { path, versionId, content };
  } catch { throw new CloudError('INVALID_ARGUMENT', 'The selected game file is not UTF-8.'); }
}

function studioUrl(origin: string, projectId: string, clientName?: string | null) {
  const url = new URL('/studios/game', origin);
  url.searchParams.set('game', projectId);
  return appendLocalAgentUtm(url.href, {
    clientName,
    medium: 'mcp',
    content: 'game_studio',
  });
}

function tvStudioUrl(origin: string, projectId: string, canvasId?: string, clientName?: string | null) {
  const pathSuffix = canvasId
    ? `/studios/tv/projects/${encodeURIComponent(projectId)}/canvas/${encodeURIComponent(canvasId)}`
    : `/studios/tv/projects/${encodeURIComponent(projectId)}`;
  const url = new URL(pathSuffix, origin);
  return appendLocalAgentUtm(url.href, {
    clientName,
    medium: 'mcp',
    content: 'tv_studio',
  });
}

function hasExternalGameOwner(auth: AuthContext): boolean {
  return isCloudDataOwner(auth) && auth.authMethod !== 'pilot_turn' && auth.authMethod !== 'preview_token';
}

function canWriteExternalGame(auth: AuthContext): boolean {
  return hasMinRole(auth, 'editor') && (auth.effectiveWriteAccess === undefined || auth.effectiveWriteAccess === 'writable');
}

function isExternalStudioActionWrite(args?: Args): boolean {
  const action = typeof args?.action === 'string' ? args.action : '';
  const params = args?.params && typeof args.params === 'object' && !Array.isArray(args.params)
    ? (args.params as Record<string, unknown>)
    : {};
  if (action === 'stage_produce' && params.dryRun === true) return false;
  const subAction = typeof params.subAction === 'string' ? params.subAction : '';
  if (action === 'adapt_drama' && subAction === 'status') return false;
  if ((action === 'adapt_drama' || action === 'interactive_story') && (subAction === 'list' || subAction === 'get')) {
    return false;
  }
  return true;
}

function isExternalGameWrite(name: ExternalGameToolName, action: unknown, args?: Args): boolean {
  if (name === 'opendesign_verify') return false;
  if (name === 'opendesign_studio_action') return isExternalStudioActionWrite(args);
  return name === 'opendesign_project_write' || name === 'opendesign_file_write' || (name === 'opendesign_present' && action !== 'status');
}

export function canDiscoverExternalGameTool(auth: AuthContext, name: ExternalGameToolName): boolean {
  if (!hasExternalGameOwner(auth)) return false;
  const canWrite = hasScope(auth, 'projects:write') && canWriteExternalGame(auth);
  const canRead = hasScope(auth, 'projects:read');
  if (name === 'opendesign_present' || name === 'opendesign_studio_action') return canRead || canWrite;
  return isExternalGameWrite(name, undefined) ? canWrite : canRead;
}

export function requireExternalGameAccess(auth: AuthContext, name: ExternalGameToolName, args: Args) {
  if (!hasExternalGameOwner(auth)) throw new CloudError('FORBIDDEN', 'An authenticated workspace owner identity is required.');
  if (name === 'opendesign_present' && args.target === 'artifact') {
    const studio = args.studio === 'design' ? 'design' : 'game';
    throw new CloudError('INVALID_ARGUMENT', `For a preview, call opendesign_project_read with studio="${studio}", action="get", and projectId, then open studioUrl. Use target="share" and action="publish" with the current versionId only for an explicitly requested public link.`, { applied: false });
  }
  const write = isExternalGameWrite(name, args.action, args);
  const scope = write ? 'projects:write' : 'projects:read';
  if (!hasScope(auth, scope)) throw new CloudError('INSUFFICIENT_SCOPE', `Missing required scope '${scope}'`, { applied: false, details: { requiredScope: scope } });
  if (name === 'opendesign_file_write' && args.action === 'import_asset' && !hasScope(auth, 'assets:read')) {
    throw new CloudError('INSUFFICIENT_SCOPE', "Missing required scope 'assets:read'", { applied: false, details: { requiredScope: 'assets:read' } });
  }
  if (write && !canWriteExternalGame(auth)) throw new CloudError('FORBIDDEN', 'This workspace is read-only.', { applied: false });
}

async function shareGame(publication: NonNullable<Options['publication']>, auth: AuthContext, projectId: string, args: Args, expectedPublication?: string) {
  const { action, target, versionId } = args;
  if (target !== 'share' || (action !== 'status' && action !== 'publish' && action !== 'stop' && action !== 'resume')) {
    throw new CloudError('INVALID_ARGUMENT', 'Select target="share" and a share action.');
  }
  if (action !== 'publish' && versionId !== undefined) throw new CloudError('INVALID_ARGUMENT', 'Only publish accepts a versionId.');
  const record = action === 'status'
    ? (await publication.status(auth, projectId)).active
    : (await publication.change(auth, projectId, action, action === 'publish' ? version(versionId) : undefined, expectedPublication)).publication;
  return { projectId, status: record?.status ?? 'unshared', versionId: record?.versionId ?? null, url: record?.url ?? null };
}

function externalFailure(error: unknown, name: ExternalGameToolName): never {
  if (error instanceof CloudError) throw error;
  const issue = error as { code?: string; status?: number; retryAfterMs?: number } | null;
  if (issue?.status === 409 || issue?.code === 'conflict') {
    if (name === 'opendesign_project_write') throw new CloudError('REQUEST_ID_CONFLICT', 'This requestId already identifies a different game.', { applied: false });
    throw new CloudError('VERSION_CONFLICT', 'The base version or requestId conflicts with a saved write. Read the current version before submitting a new change.', { applied: false });
  }
  if (issue?.code === 'locked' || issue?.status === 423) throw new CloudError('GAME_LOCKED', 'The game is being edited. Retry the same request when it is available.', {
    applied: false, details: { retryAfterMs: issue.retryAfterMs },
  });
  if (issue?.code === 'not_found' || issue?.status === 404) throw new CloudError('NOT_FOUND', 'Game file or version not found.');
  if (issue?.code === 'too_large' || issue?.status === 413) throw tooLarge();
  if (issue?.code === 'invalid_path' || issue?.code === 'invalid_request') throw new CloudError('INVALID_ARGUMENT', 'Shelf rejected the game file request.', { applied: false });
  throw new CloudError('SERVICE_UNAVAILABLE', 'Game storage is unavailable. Retry with the original request.', { applied: 'unknown', cause: error });
}

export function createExternalGameTool(options: Options): ExternalGameProjectTool {
  const { shelf, projects, design, tv } = options;
  const tool: ExternalGameProjectTool = async (auth, name, args, expectedPublication, meta) => {
    requireExternalGameAccess(auth, name, args);
    if (args.studio === 'design') {
      if (!design) {
        throw new CloudError('SERVICE_UNAVAILABLE', 'Design storage is unavailable.', { status: 503, applied: false });
      }
      return design.call(auth, name, args, {
        expectedPublication,
        expectedRevision: meta?.expectedRevision,
        meta,
      });
    }
    if (args.studio === 'tv') {
      if (!tv) {
        throw new CloudError('SERVICE_UNAVAILABLE', 'TV Studio storage is unavailable.', { status: 503, applied: false });
      }
      const clientName = resolveAuthClientAppRaw(auth, meta?.clientName);
      const { result, workId } = await dispatchPilotTvTool(name, args, auth, tv);
      const tvProjectId =
        (typeof result.projectId === 'string' && result.projectId.trim())
        || workId
        || (typeof args.projectId === 'string' && args.projectId.trim())
        || undefined;
      const tvCanvasId = typeof result.canvasId === 'string' && result.canvasId.trim()
        ? result.canvasId.trim()
        : undefined;
      return {
        ...result,
        studio: 'tv',
        ...(tvProjectId ? { studioUrl: tvStudioUrl(options.appOrigin, tvProjectId, tvCanvasId, clientName) } : {}),
      };
    }
    if (args.studio !== 'game') throw new CloudError('INVALID_ARGUMENT', 'Select studio="game", studio="design", or studio="tv".');
    if (!shelf || !projects || !options.createOwnedGame || !options.refreshGameDelivery || !options.publication) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Game storage is unavailable.', { status: 503, applied: false });
    }
    try {
      const clientName = resolveAuthClientAppRaw(auth, meta?.clientName);
      const buildTrackingActor = (): CloudTrackingBridgeActor => ({
        accountId: auth.appUserId ?? auth.userId,
        externalWorkspaceId: auth.externalWorkspaceId ?? null,
        workspaceType: auth.workspaceType ?? 'personal',
        email: auth.email ?? null,
        traceId: meta?.traceId ?? null,
        caller: 'external_client',
        clientApp: normalizeClientApp(clientName).clientApp,
      });
      if (name === 'opendesign_project_write' && args.action === 'create') {
        const title = typeof args.title === 'string' && args.title.trim();
        if (!title || title.length > 200) throw new CloudError('INVALID_ARGUMENT', 'Supply a game title of 1–200 characters.');
        const trackingActor = buildTrackingActor();
        const created = await options.createOwnedGame(auth, title, requestKey(args.requestId, cloudDataKey(auth)), trackingActor);
        return { studio: 'game', ...created, title, studioUrl: studioUrl(options.appOrigin, created.projectId, clientName) };
      }
      if (name === 'opendesign_project_read' && args.action === 'list') {
        const owned = await projects.searchProjects(auth, '', Number.MAX_SAFE_INTEGER);
        return { studio: 'game', projects: owned.filter(p => p.shelfProjectId && canReadGameDraft(auth, p, 'owner-only')).map(projectSummary) };
      }
      const projectId = normalizeGameId(args.projectId);
      const project = await projects.getProject(auth, projectId);
      if (!project || project.id !== projectId || !project.shelfProjectId || !canReadGameDraft(auth, project, 'owner-only')) {
        throw new CloudError('PROJECT_NOT_FOUND', 'Owned Shelf game not found.');
      }
      const location = { projectId: project.shelfProjectId };
      if (name === 'opendesign_project_read' && args.action === 'get') {
        return { studio: 'game', ...projectSummary(project), versionId: (await shelf.getRevision(location)).revision, studioUrl: studioUrl(options.appOrigin, projectId, clientName) };
      }
      if (name === 'opendesign_file_write' && (args.action === undefined || args.action === 'write')) {
        const puts = fileBatch(args.files);
        const baseRevision = version(args.expectedVersionId);
        const requestId = requestKey(args.requestId, location.projectId);
        // Shelf checks its idempotency receipt and base revision in one commit, including on retries after a lost response.
        const saved = await shelf.commit({ ...location, puts, baseRevision, requestId });
        // A retry also reconciles the Studio card if the commit succeeded but its metadata refresh failed.
        try { await options.refreshGameDelivery(auth, projectId, buildTrackingActor()); }
        catch (cause) {
          throw new CloudError('SERVICE_UNAVAILABLE', 'The files were saved. Retry the same request to refresh My Games.', {
            applied: true, details: { projectId, versionId: saved.revision }, cause,
          });
        }
        const refreshed = await projects.getProject(auth, projectId).catch(() => null);
        const status = refreshed?.status ?? project.status;
        return {
          studio: 'game',
          projectId,
          versionId: saved.revision,
          ...(status ? { status } : {}),
          files: puts.map(file => file.path),
          studioUrl: studioUrl(options.appOrigin, projectId, clientName),
        };
      }
      if (name === 'opendesign_file_read' && args.action === 'list') {
        const { revision, files } = await listShelfFilesAt(shelf, location.projectId, undefined, args.versionId === undefined ? undefined : version(args.versionId));
        return { studio: 'game', projectId, versionId: revision, files: files.filter(file => visiblePath(file.path)).map(({ path, size }) => ({ path, bytes: size })) };
      }
      if (name === 'opendesign_file_read' && args.action === 'read') {
        return { studio: 'game', projectId, ...await readSourceFile(shelf, location.projectId, args) };
      }
      if (name === 'opendesign_present') {
        return await shareGame(options.publication, auth, projectId, args, expectedPublication);
      }
      throw new CloudError('INVALID_ARGUMENT', 'Unknown game operation.');
    } catch (error) { return externalFailure(error, name); }
  };
  if (design) {
    tool.verifyDesignPublishVersion = (auth, projectId, versionId) => design.verifyPublishVersion(auth, projectId, versionId);
  }
  return tool;
}
