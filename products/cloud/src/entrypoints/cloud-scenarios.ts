import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { brand } from '../../packages/design-system/index.js';
import type { CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import { getAuthContext, type AuthEnv } from '../auth/index.ts';
import { hasScope, resolveAuthClientAppRaw, type AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import { normalizeClientApp, sanitizeV2EntityId } from '../../tracking/v2/contract.ts';
import type {
  V2Caller,
  V2CreateMode,
  V2ExportFailureCode,
  V2ExportFailureStage,
  V2FailureCategory,
  V2WorkType,
} from '../../tracking/v2/enums.ts';
import { signScenarioBundleDownload, verifyScenarioBundleDownload } from '../../gateway/scenario-bundle-auth.ts';
import type { ScenarioRecordStore, ScenarioStoresByOwner } from '../contracts/scenario-store.ts';
import type { StoragePort } from '../contracts/storage.ts';
import { createOrCloneProject } from '../services/project-creation.ts';
import { createPgScenarioStores } from '../services/scenario-stores.ts';
import { buildContentDisposition } from '../studio/etag.ts';
import type { createMcpDomainPorts } from './api.ts';

interface ScenarioRunsModule {
  ScenarioRuns: new (
    dataDirectory: string,
    store?: undefined,
    tracking?: undefined,
    records?: ScenarioRecordStore,
  ) => unknown;
  scenarioOperation(runs: unknown, args: unknown, host: Record<string, unknown>): Promise<Record<string, unknown>>;
}

let scenarioRunsModulePromise: Promise<ScenarioRunsModule> | null = null;
function loadScenarioRunsModule(): Promise<ScenarioRunsModule> {
  scenarioRunsModulePromise ??= (async () => {
    const moduleUrl = new URL('../../gateway/scenario-runs.ts', import.meta.url).href;
    return (await import(moduleUrl)) as ScenarioRunsModule;
  })();
  return scenarioRunsModulePromise;
}

export function mapScenarioErrorToCloudError(error: unknown): never {
  if (error instanceof CloudError) throw error;
  const err = error as { code?: unknown; message?: unknown; applied?: unknown };
  const code = typeof err?.code === 'string' ? err.code : '';
  const message = typeof err?.message === 'string' ? err.message : String(error);
  const applied = err?.applied === true;
  if (code === 'SCENARIO_CONFLICT' || code === 'DESIGN_CONFLICT' || code === 'VERSION_CONFLICT') {
    throw new CloudError('VERSION_CONFLICT', message, { status: 409, applied, details: { scenarioCode: code } });
  }
  if (['RUN_NOT_FOUND', 'SCENARIO_NOT_FOUND', 'STEP_NOT_FOUND', 'POOL_ITEM_NOT_FOUND', 'ASSET_NOT_FOUND', 'NOT_FOUND'].includes(code)) {
    throw new CloudError('NOT_FOUND', message, { status: 404, applied, details: { scenarioCode: code } });
  }
  if (code === 'PROVIDER_UNAVAILABLE') {
    throw new CloudError('SERVICE_UNAVAILABLE', message, { status: 503, applied, details: { scenarioCode: code } });
  }
  if (code === 'UNSUPPORTED') {
    throw new CloudError('FEATURE_DEFERRED_P2', message, { status: 501, applied, details: { scenarioCode: code } });
  }
  if (code === 'INVALID_ARGUMENT' || code === 'LIMIT_EXCEEDED' || code === 'REQUEST_ID_CONFLICT') {
    throw new CloudError('INVALID_ARGUMENT', message, { status: 400, applied, details: { scenarioCode: code } });
  }
  throw error;
}

type ScenarioDeps = Pick<Parameters<typeof createMcpDomainPorts>[0],
  'scenarioStores' | 'db' | 'storage' | 'config' | 'designProjectsFor' | 'assets' | 'workspace' | 'catalog' |
  'cloudTracking' | 'workUsableMilestones' | 'archives'>;

function resolveScenarioV2WorkType(scenarioId: string | undefined): V2WorkType {
  if (scenarioId === 'design-full-chain') return 'design';
  if (scenarioId === 'motion-full-chain' || scenarioId === 'gemini-4-neon') return 'motion';
  return 'other';
}

function resolveScenarioV2Caller(auth: AuthContext): { caller: V2Caller; clientApp?: ReturnType<typeof normalizeClientApp>['clientApp'] } {
  const caller: V2Caller =
    auth.authMethod === 'pilot_turn'
      ? 'own_agent'
      : auth.entry === 'mcp' || auth.authMethod === 'oauth_bearer'
        ? 'external_client'
        : 'user';
  const clientApp =
    caller === 'external_client'
      ? normalizeClientApp(resolveAuthClientAppRaw(auth)).clientApp
      : undefined;
  return { caller, ...(clientApp ? { clientApp } : {}) };
}

function classifyScenarioExportFailure(error: unknown): {
  stage: V2ExportFailureStage;
  code: V2ExportFailureCode;
  category: V2FailureCategory;
} {
  if (error instanceof CloudError) {
    if (error.status === 402) return { stage: 'validation', code: 'insufficient_balance', category: 'user' };
    if (error.status === 403) return { stage: 'validation', code: 'entitlement_required', category: 'user' };
    if (error.status === 400 || error.status === 404 || error.status === 409) {
      return { stage: 'validation', code: 'invalid_project', category: 'user' };
    }
    if (error.status === 503) return { stage: 'package', code: 'package_failed', category: 'infra' };
  }
  const code = typeof (error as { code?: unknown } | null)?.code === 'string'
    ? String((error as { code?: unknown }).code)
    : '';
  if (code === 'POOL_ITEM_NOT_FOUND' || code === 'ASSET_NOT_FOUND' || code === 'ASSET_VERSION_UNAVAILABLE' || code === 'EMPTY_BUNDLE' || code === 'NO_EXPORTABLE_ITEMS') {
    return { stage: 'validation', code: 'missing_assets', category: 'user' };
  }
  if (
    code === 'INVALID_ARGUMENT' ||
    code === 'LIMIT_EXCEEDED' ||
    code === 'REQUEST_ID_CONFLICT' ||
    code === 'RUN_NOT_FOUND' ||
    code === 'SCENARIO_NOT_FOUND' ||
    code === 'STEP_NOT_FOUND' ||
    code === 'NOT_FOUND' ||
    code === 'SCENARIO_CONFLICT' ||
    code === 'DESIGN_CONFLICT' ||
    code === 'VERSION_CONFLICT'
  ) {
    return { stage: 'validation', code: 'invalid_project', category: 'user' };
  }
  return { stage: 'package', code: 'package_failed', category: 'infra' };
}

export async function runCloudScenario(
  deps: ScenarioDeps,
  auth: AuthContext,
  scenario: unknown,
  selfAssets: (input: Record<string, unknown>) => Promise<Record<string, unknown>>,
  buildProjectPreviewHandoff: (origin: string, project: {
    id: string; sessionId: string; revision: string; currentVersionId: string | null;
  }) => { previewUrl: string },
) {
  const scenarioStores = deps.scenarioStores ?? createPgScenarioStores(deps.db, deps.storage);
  const owner: CloudDataOwner = { workspaceId: auth.workspaceId, userId: auth.userId };
  const ownerStore = scenarioStores.forOwner(owner);
  const scenarioModule = await loadScenarioRunsModule();
  const runs = new scenarioModule.ScenarioRuns(deps.config.APP_DATA_DIR ?? '.', undefined, undefined, ownerStore);
  // fail-open: Optional Design storage can be offline for workflows using only Motion assets.
  const design = deps.designProjectsFor ? await deps.designProjectsFor(owner).catch(() => null) : null;
  const origin = deps.config.APP_PUBLIC_ORIGIN.replace(/\/+$/, '');
  const rawArgs = scenario && typeof scenario === 'object' && !Array.isArray(scenario)
    ? (scenario as Record<string, unknown>)
    : null;
  const command = typeof rawArgs?.command === 'string' ? rawArgs.command : '';
  const requestId = typeof rawArgs?.requestId === 'string' ? rawArgs.requestId.trim() : '';
  const rawRunId = typeof rawArgs?.runId === 'string' ? rawArgs.runId.trim() : '';
  const startedAt = Date.now();
  const existingCreateReceipt =
    command === 'create' && requestId
      ? await ownerStore.readReceipt('create', requestId).catch(() => {
          // fail-open: Receipt lookup failure falls back to non-replay so create tracking stays non-blocking.
          return null;
        })
      : null;
  const existingExportRun =
    command === 'export' && bundleIdPattern.test(rawRunId)
      ? await ownerStore.read(rawRunId).catch(() => {
          // fail-open: Run metadata pre-read only informs export work_type and must not block export execution.
          return null;
        })
      : null;
  const existingExportScenarioId =
    existingExportRun && typeof existingExportRun.scenarioId === 'string'
      ? existingExportRun.scenarioId
      : undefined;
  const { caller, clientApp } = resolveScenarioV2Caller(auth);
  const accountId = auth.appUserId ?? auth.userId;
  const buildActor = (workType: V2WorkType, traceId: string) => ({
    accountId,
    workspaceId: auth.externalWorkspaceId ?? null,
    workspaceType: auth.workspaceType ?? 'personal',
    email: auth.email ?? null,
    studio: 'motion' as const,
    workType,
    surface: caller === 'external_client' ? ('external_mcp' as const) : ('cloud_web' as const),
    traceId,
  });
  try {
    const result = await scenarioModule.scenarioOperation(runs, scenario, {
      origin: () => origin,
      assets: selfAssets,
      ...(design ? { design } : {}),
      resolveAsset: async (ref: { assetId: string; versionId?: string }) => {
        try {
          const detail = await deps.assets.getAsset(auth, ref.assetId, ref.versionId);
          const version = detail.version;
          if (!version) {
            throw new Error(`ASSET_VERSION_UNAVAILABLE: Asset ${ref.assetId} has no available version`);
          }
          const metadata = await deps.assets.getAssetVersionMetadata(
            auth,
            { assetId: detail.asset.id, versionId: version.id },
            { allowTrash: true },
          );
          return {
            asset: {
              id: detail.asset.id,
              name: detail.asset.name,
              modality: detail.asset.modality,
            },
            version: {
              id: version.id,
              name: version.name,
              sha256: metadata.sha256,
            },
            filename: metadata.filename,
          };
        } catch (error) {
          if (error instanceof CloudError && error.status === 404) {
            throw new Error(`ASSET_NOT_FOUND: ${error.message}`);
          }
          throw error;
        }
      },
      readAssetBytes: async (ref: { assetId: string; versionId: string }) => {
        const opened = await deps.assets.openAssetVersionFile(
          auth,
          { assetId: ref.assetId, versionId: ref.versionId },
          { allowTrash: true },
        );
        const chunks: Buffer[] = [];
        for await (const chunk of opened.body) {
          chunks.push(Buffer.from(chunk));
        }
        return { data: Buffer.concat(chunks), filename: opened.metadata.filename };
      },
      readMotionCatalog: async () => {
        const catalog = await deps.workspace.getCatalog(auth);
        return {
          projects: catalog.projects.map(p => ({
            id: p.id,
            title: p.title,
            ...(p.templateId ? { templateId: p.templateId } : {}),
            ...(p.trashedAt ? { trashedAt: p.trashedAt } : {}),
          })),
          sessions: (catalog.sessions ?? []).map(s => ({
            id: s.id,
            artifacts: s.artifacts.map(a => ({ projectId: a.projectId })),
          })),
        };
      },
      createMotionProject: async (input: Record<string, unknown>) => {
        const created = await createOrCloneProject(
          {
            workspace: deps.workspace,
            catalog: deps.catalog,
            cloudTracking: deps.cloudTracking,
            workUsableMilestones: deps.workUsableMilestones,
          },
          auth,
          {
            title: typeof input.title === 'string' ? input.title : undefined,
            templateId: typeof input.templateId === 'string' ? input.templateId : undefined,
            projectType: (input.projectType === 'template' ? 'template' : 'natural_language'),
            requirements: typeof input.requirements === 'string' ? input.requirements : undefined,
            requestId: typeof input.requestId === 'string' ? input.requestId : randomUUID(),
          },
        );
        return {
          projectId: created.projectId,
          sessionId: created.sessionId,
          previewUrl: buildProjectPreviewHandoff(deps.config.APP_PUBLIC_ORIGIN, {
            id: created.projectId,
            sessionId: created.sessionId,
            revision: created.revision,
            currentVersionId: created.versionId,
          }).previewUrl,
        };
      },
      exportMotionArchive: async (input: { action: 'export'; requestId: string; projectIds: string[] }) => {
        return deps.archives.exportProjects(auth, {
          requestId: input.requestId,
          projectIds: input.projectIds,
        });
      },
      readMotionArchiveBytes: async (archive: { archiveId?: string }) => {
        if (!archive?.archiveId) {
          throw new CloudError('NOT_FOUND', 'Motion archive id missing', { status: 404, applied: false });
        }
        return deps.archives.readArchiveBytes(auth, archive.archiveId);
      },
      signBundleDownload: ({ bundleId, runId }: { bundleId: string; runId: string }) =>
        signScenarioBundleDownload({
          bundleId,
          runId,
          ownerScope: `${auth.workspaceId}:${auth.userId}`,
          secret: deps.config.SESSION_SECRET,
        }),
    });
    if (command === 'create' && !existingCreateReceipt) {
      const createdRun = result.run as { id?: string; scenarioId?: string; brief?: Record<string, unknown> } | undefined;
      const workId = sanitizeV2EntityId(createdRun?.id);
      if (workId) {
        const workType = resolveScenarioV2WorkType(createdRun?.scenarioId);
        const hasBrief = Boolean(
          createdRun?.brief &&
          Object.values(createdRun.brief).some(
            value => (typeof value === 'string' && value.trim().length > 0) || (Array.isArray(value) && value.length > 0),
          ),
        );
        const createMode: V2CreateMode = hasBrief ? 'brief' : 'blank';
        void deps.workUsableMilestones
          ?.recordWorkCreated({
            workId,
            workType,
            studio: 'motion',
            authorAccountId: accountId,
            workspaceId: auth.externalWorkspaceId ?? null,
            createMode,
            templateId: null,
            sourceWorkId: null,
          })
          .catch(() => {
            // fail-open: Milestone bookkeeping is best-effort and must not block scenario creation.
          });
        deps.cloudTracking?.trackWorkCreated(
          buildActor(workType, sanitizeV2EntityId(requestId) ?? workId),
          {
            work_id: workId,
            create_mode: createMode,
            caller,
            ...(clientApp ? { client_app: clientApp } : {}),
          },
        );
      }
    } else if (command === 'export') {
      const bundle = result.bundle as { bundleId?: string; runId?: string } | undefined;
      const exportId = sanitizeV2EntityId(bundle?.bundleId) ?? sanitizeV2EntityId(requestId) ?? randomUUID();
      const workId = sanitizeV2EntityId(bundle?.runId) ?? sanitizeV2EntityId(rawRunId) ?? exportId;
      const workType = resolveScenarioV2WorkType(existingExportScenarioId);
      deps.cloudTracking?.trackExportFinished(
        buildActor(workType, sanitizeV2EntityId(requestId) ?? exportId),
        {
          export_id: exportId,
          attempt_no: 1,
          work_id: workId,
          format: 'source_zip',
          ...(workType === 'motion' ? { has_manual_edit: false } : {}),
          caller,
          ...(clientApp ? { client_app: clientApp } : {}),
          outcome: 'success',
          duration_ms: Math.max(0, Date.now() - startedAt),
        },
      );
    }
    return result;
  } catch (error) {
    if (command === 'export') {
      const exportId = sanitizeV2EntityId(requestId) ?? randomUUID();
      const workId = sanitizeV2EntityId(rawRunId) ?? exportId;
      const workType = resolveScenarioV2WorkType(existingExportScenarioId);
      const failure = classifyScenarioExportFailure(error);
      deps.cloudTracking?.trackExportFinished(
        buildActor(workType, sanitizeV2EntityId(requestId) ?? exportId),
        {
          export_id: exportId,
          attempt_no: 1,
          work_id: workId,
          format: 'source_zip',
          ...(workType === 'motion' ? { has_manual_edit: false } : {}),
          caller,
          ...(clientApp ? { client_app: clientApp } : {}),
          outcome: 'failure',
          failure_stage: failure.stage,
          failure_code: failure.code,
          failure_category: failure.category,
          duration_ms: Math.max(0, Date.now() - startedAt),
        },
      );
    }
    mapScenarioErrorToCloudError(error);
  }
}

const bundleIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const CLOUD_BUNDLE_DOWNLOAD_TTL_SEC = 600;
const CLOUD_BUNDLE_LINK_MAX_BODY_BYTES = 64 * 1024;

async function readBoundedOptionalJsonBody(
  req: Request,
  maxBytes: number,
): Promise<{ body: Record<string, unknown> } | { error: 'BODY_TOO_LARGE' | 'INVALID_BODY'; status: 400 | 413 }> {
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { error: 'BODY_TOO_LARGE', status: 413 };
  }
  if (!req.body) return { body: {} };
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {
          // fail-open: Stream may already be closed when aborting an oversized payload.
        });
        return { error: 'BODY_TOO_LARGE', status: 413 };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return { body: {} };
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? { body: parsed as Record<string, unknown> }
      : { error: 'INVALID_BODY', status: 400 };
  } catch {
    // fail-open: Return explicit 400 INVALID_BODY matching local scenarioHttp behavior.
    return { error: 'INVALID_BODY', status: 400 };
  }
}

async function resolveAuthorizedScenarioBundle(c: Context<AuthEnv>, stores: ScenarioStoresByOwner) {
  const auth = getAuthContext(c);
  if (!hasScope(auth, 'assets:read') || !hasScope(auth, 'projects:read')) {
    return {
      error: c.json({ code: 'INSUFFICIENT_SCOPE', error: 'Missing required scopes: assets:read, projects:read' }, 403),
    };
  }
  const bundleId = c.req.param('bundleId') ?? '';
  const missing = () => c.json({ error: 'BUNDLE_NOT_FOUND' }, 404, { 'Cache-Control': 'no-store' });
  if (!bundleIdPattern.test(bundleId)) return { error: missing() };
  const { bundles } = stores.forOwner({ workspaceId: auth.workspaceId, userId: auth.userId });
  const meta = await bundles.readBundleMetadata(bundleId);
  if (!meta || !(await bundles.hasBundle(bundleId))) return { error: missing() };
  return { auth, bundleId, bundles, meta, missing };
}

export function scenarioBundleDownloadLinkHandler(
  stores: ScenarioStoresByOwner,
  storage: Pick<StoragePort, 'presignGet'>,
  signingSecret?: string,
) {
  return async (c: Context<AuthEnv>) => {
    const resolved = await resolveAuthorizedScenarioBundle(c, stores);
    if ('error' in resolved) return resolved.error;
    const { auth, meta } = resolved;
    const parsed = await readBoundedOptionalJsonBody(c.req.raw, CLOUD_BUNDLE_LINK_MAX_BODY_BYTES);
    if ('error' in parsed) {
      return c.json({ error: parsed.error }, parsed.status, { 'Cache-Control': 'no-store' });
    }
    const body = parsed.body;
    const requestedRunId = typeof body?.runId === 'string' ? body.runId.trim() : '';
    if (requestedRunId && requestedRunId !== meta.runId) {
      return c.json({ error: 'RUN_BUNDLE_MISMATCH' }, 403, { 'Cache-Control': 'no-store' });
    }
    const name = meta.filename || `${brand.productName}-workflow.zip`;
    const ownerScope = `${auth.workspaceId}:${auth.userId}`;
    const expiresAt = Date.now() + CLOUD_BUNDLE_DOWNLOAD_TTL_SEC * 1000;
    try {
      const presignedUrl = await storage.presignGet(meta.storageKey, {
        expiresInSec: CLOUD_BUNDLE_DOWNLOAD_TTL_SEC,
        responseContentDisposition: buildContentDisposition('attachment', name),
        responseContentType: 'application/zip',
        cacheWindowSec: 0,
      });
      return c.json({
        bundleId: meta.bundleId,
        runId: meta.runId,
        filename: name,
        bytes: meta.sizeBytes,
        signedDownloadUrl: presignedUrl,
        expiresAt,
        ttlSeconds: CLOUD_BUNDLE_DOWNLOAD_TTL_SEC,
        delivery: 'presigned-storage',
      }, 200, { 'Cache-Control': 'private, no-store' });
    } catch {
      const signed = signScenarioBundleDownload({
        bundleId: meta.bundleId,
        runId: meta.runId,
        ownerScope,
        secret: signingSecret,
      });
      return c.json({
        bundleId: meta.bundleId,
        runId: meta.runId,
        filename: name,
        bytes: meta.sizeBytes,
        signedDownloadUrl: signed.signedDownloadUrl,
        expiresAt: signed.expiresAt,
        ttlSeconds: signed.ttlSeconds,
        delivery: 'signed-cloud',
      }, 200, { 'Cache-Control': 'private, no-store' });
    }
  };
}

export function scenarioBundleHandler(stores: ScenarioStoresByOwner, signingSecret?: string) {
  return async (c: Context<AuthEnv>) => {
    const resolved = await resolveAuthorizedScenarioBundle(c, stores);
    if ('error' in resolved) return resolved.error;
    const { auth, bundleId, bundles, meta, missing } = resolved;
    const reqUrl = new URL(c.req.url);
    const verified = verifyScenarioBundleDownload({
      bundleId,
      runId: meta.runId,
      ownerScope: `${auth.workspaceId}:${auth.userId}`,
      expiresParam: reqUrl.searchParams.get('expires'),
      sigParam: reqUrl.searchParams.get('sig'),
      secret: signingSecret,
    });
    if ('code' in verified) {
      return c.json({ error: verified.code }, verified.status, { 'Cache-Control': 'no-store' });
    }
    const headers = (file: { filename: string; sizeBytes: number }) => ({
      'Content-Type': 'application/zip',
      'Content-Length': String(file.sizeBytes),
      'Content-Disposition': buildContentDisposition('attachment', file.filename || `${brand.productName}-workflow.zip`),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    if (c.req.method === 'HEAD') {
      return new Response(null, { headers: headers(meta) });
    }
    const download = await bundles.openBundleStream(bundleId);
    if (!download) return missing();
    return new Response(Readable.toWeb(download.stream) as ReadableStream, { headers: headers(download) });
  };
}

export function registerScenarioBundleRoutes(
  app: Hono<AuthEnv>,
  authMiddleware: MiddlewareHandler<AuthEnv>,
  stores: ScenarioStoresByOwner,
  storage: Pick<StoragePort, 'presignGet'>,
  signingSecret?: string,
) {
  app.post(
    '/motion-api/scenarios/bundles/:bundleId/download-link',
    authMiddleware,
    bodyLimit({
      maxSize: CLOUD_BUNDLE_LINK_MAX_BODY_BYTES,
      onError: c => c.json({ error: 'BODY_TOO_LARGE' }, 413, { 'Cache-Control': 'no-store' }),
    }),
    scenarioBundleDownloadLinkHandler(stores, storage, signingSecret),
  );
  app.on(['GET', 'HEAD'], '/motion-api/scenarios/bundles/:bundleId/file', authMiddleware, scenarioBundleHandler(stores, signingSecret));
}
