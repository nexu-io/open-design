/**
 * Parallel Thin Adapter for OpenDesign Kernel v2 (15 O(1) tools).
 * Dispatches directly to Domain Services (Game, Design, Motion, Capability Center, Catalog, Automation)
 * with ZERO double-hop through legacy MCP tool wrappers.
 */
import { sliceUtf8TextFile } from './shared/slice-utf8-file.ts';
import type { WorkspaceStore } from './workspace.ts';
import type { Phase1Service } from './phase1.ts';
import type { HostContext } from './tracking/host.ts';
import type { McpCallerSurface } from './tracking/tool-fields.ts';
import { buildProviderBillingHandoff, type McpChannel } from './gateway/media-use.ts';
import { createSinglePlayerGame, dispatchGameTool, gameProjectsFor } from './game-projects.ts';
import { DEGRADED_VISUAL_VERIFICATION_INSTRUCTION } from './shared/visual-verification.ts';
import { GAME_CHANNEL_EXPORT_FORMATS } from './gateway/playable-exporter.ts';
import { designProjectsFor, dispatchDesignTool } from './design-projects.ts';
import { isDesignCatalogId } from './shared/design-catalog.ts';
import { DesignDeployService } from './gateway/design-deploy.ts';
import {
  assetManage,
  build3dBudgetCapResponse,
  capabilityDiscover,
  capabilityRun,
  commit3dSpendSlotAsync,
  compute3dSpendWeight,
  is3dSpendSlotCommittedAsync,
  jobManage,
  reserve3dSpendSlotAsync,
  resolve3dBudgetCapUnits,
  resolve3dBudgetScopeId,
  rollback3dSpendSlotAsync,
} from './gateway/capability-center.ts';
import { AssetLibrary } from './gateway/asset-library.ts';
import { brandKitOperation } from './gateway/brand-kit-operation.ts';
import { brandKitsFor } from './gateway/brand-kits.ts';
import { webPublishOperation } from './gateway/web-publish-ops.ts';
import type { WebPublishService } from './gateway/web-publish.ts';
import { scenarioOperation, scenarioRunsFor } from './gateway/scenario-runs.ts';
import { contentBatchOperation, contentBatchesFor } from './gateway/content-batch.ts';
import { triggerOperation, triggersFor } from './gateway/triggers.ts';
import { createAutomationHost } from './gateway/automation-host.ts';
import { assetOperation } from './gateway/asset-operations.ts';
import { projectArchive } from './project-archive.ts';
import { explorePreview, providerSettingsPreview, templateLibraryPreview } from './shared/workspace-url.ts';
import { describeStudio, getStudioSpec, summarizeStudioSpecs } from './shared/registries/studio-registry.ts';
import { dispatchCatalogQuery } from './catalog-service.ts';
import { assertProjectWriteMetaFieldScope, getKernelTool, inferGameTuneSubAction, normalizeGameKernelArgs } from './shared/opendesign-kernel-tools.ts';
import { inferGameCustomizeSubAction } from './shared/kernel-arg-normalization.ts';
import { resolveAcquireGameKitRequest } from './shared/game-runtime-kit.ts';
import { gameTools, normalizePlaytestScripts } from './shared/game-tools.ts';
import { normalizeToolInput, validateInput } from './shared/phase1-tools.ts';
import { ToolInputError, parseDryRunFlag } from './shared/tool-input-error.ts';
import type { AuthContext } from './shared/contracts/auth.ts';
import {
  buildTvEmbedPath,
  dispatchPilotTvTool,
  summarizeTvCanvasRecord,
  type PilotTvPort,
} from './gateway/pilot/pilot-tv-kernel.ts';

export type KernelDispatchOptions = {
  host?: HostContext;
  channel?: 'gui' | 'mcp';
  mcpChannel?: McpChannel;
  callerSurface?: McpCallerSurface;
  attributeEntry?: boolean;
  requireGameSelfTests?: boolean;
  readOnly?: boolean;
  emitUpgradeLinkResult?: boolean;
  /** Optional injectable capability executor override for isolated dryRun/billing tests. */
  capabilityRunExecutor?: typeof capabilityRun;
  /** Optional injectable WebPublishService override for isolated cloud_web publish tests. */
  webPublishService?: WebPublishService;
  /** Optional AbortSignal for cancelling long-running wait_all job waits cleanly. */
  signal?: AbortSignal;
  /** Optional MCP connection / session scope identifier for per-session weighted 3D spend guards. */
  sessionId?: string;
  /** Optional MCP trackingContext fallback scope identifier for external MCP clients. */
  trackingContext?: string;
  /** Optional explicit 3D budget scope identifier (e.g., conversation or task scope). */
  budgetScopeId?: string;
  /** Optional override for the per-session 3D soft spend cap in weighted units (default 3). */
  budget3dCapUnits?: number;
  /** Internal flag indicating the caller (e.g., Super Agent) already reserved the 3D spend slot for this requestId. */
  preReserved3dSlot?: boolean;
  /** Server-owned launch authorization; unattended automation must not escalate it. */
  automationPaidRunApproved?: boolean;
  /** Optional TV Studio bridge port for `studio === 'tv'` calls. */
  tvPort?: PilotTvPort;
  /** Optional synthetic auth context override for `studio === 'tv'` calls. */
  tvAuth?: AuthContext;
  /** Optional environment map override for coupled TV feature-flag evaluation. */
  tvEnv?: Record<string, string | undefined>;
};

type StudioId = 'game' | 'design' | 'motion' | 'tv';

const AUTOMATION_SCHEMAS = Object.freeze({
  batch: {
    commands: ['create', 'list', 'get', 'start', 'pause', 'resume', 'cancel', 'retry_failed', 'export'],
    summary: 'Create and run multi-item content batches across Design, Motion, and Media.',
  },
  trigger: {
    commands: ['create', 'list', 'get', 'update', 'delete', 'fire', 'runs'],
    summary: 'Register webhook or scheduled automation triggers with run history.',
  },
  scenario: {
    commands: ['list', 'get', 'run', 'status', 'runs'],
    summary: 'Execute multi-step product/marketing workflow scenarios.',
  },
});

function schemaRecoveryError(
  message: string,
  code: string,
  extra: { expectedSchema?: unknown; requiredLockFields?: readonly string[]; availableActions?: string[]; retrySafe?: boolean } = {},
) {
  return Object.assign(new Error(`${code}: ${message}`), {
    code,
    applied: false,
    ...extra,
  });
}

function requireExplicitStudio(studio: unknown, toolName: string): StudioId {
  if (studio === 'game' || studio === 'design' || studio === 'motion' || studio === 'tv') return studio;
  throw new ToolInputError(
    `Explicit studio ("game" | "design" | "motion" | "tv") is required for ${toolName}; cross-studio reverse lookup by projectId is disabled.`,
    'studio',
    'missing',
  );
}

const FLAT_CREATE_FIELDS_BY_STUDIO: Readonly<Record<StudioId, readonly string[]>> = {
  game: ['prompt', 'title', 'genre', 'style', 'setting', 'orientation', 'playableAd', 'multiplayer', 'runtimeKits'],
  design: ['scenario', 'title', 'templateId', 'designSystemId'],
  motion: ['projectType', 'title', 'requirements', 'namingLanguage', 'sessionId', 'templateId', 'referenceVideoId', 'referenceUrl'],
  tv: ['title', 'prompt', 'aspectRatio', 'scenario', 'referenceUrl'],
};

function defaultKernelTvAuth(readOnly = false): AuthContext {
  return {
    workspaceId: 'local-workspace',
    userId: 'local-user',
    role: readOnly ? 'viewer' : 'owner',
    authMode: 'dev',
    authMethod: 'dev_bypass',
    effectiveWriteAccess: readOnly ? 'read_only' : 'writable',
    scopes: readOnly
      ? ['mcp:tools', 'projects:read', 'assets:read']
      : ['mcp:tools', 'projects:read', 'projects:write', 'assets:read', 'assets:write', 'media:generate', 'exports:write'],
  };
}

const FLAT_VERIFY_FIELDS = [
  'clients',
  'players',
  'durationMs',
  'maxTicks',
  'room',
  'movementThreshold',
  'expectedPhase',
  'requireSelfTests',
  'waitForReadyMs',
  'query',
  'containerAudit',
  'audioAudit',
  'personaAudit',
  'scripts',
  'entry',
  'viewports',
  'steps',
  'checkExportedPptx',
  'exportId',
] as const;

const FLAT_WECHAT_FIELDS = ['appid', 'step', 'version', 'desc', 'confirmMissing', 'present'] as const;
const WECHAT_SUB_ACTIONS = new Set(['status', 'set_appid', 'confirm', 'confirm_upload', 'ip_check', 'preview', 'upload']);
const CLOUD_WEB_ACTIONS = new Set(['publish', 'deploy', 'deploy_status', 'status', 'unpublish', 'list']);
const BRAND_KIT_WRITE_OPERATIONS = new Set(['create', 'import', 'preview', 'package', 'retry', 'rescan', 'edit', 'context', 'cancel', 'remove']);
const CONTROL_PARAM_KEYS = ['action', 'subAction', 'command', 'operation'] as const;
const PRE_SUBMIT_RETRY_SAFE_CAPABILITY_CODES = new Set([
  'INVALID_ARGUMENT',
  'OPTIONS_INVALID',
  'CAPABILITY_NOT_FOUND',
  'CAPABILITY_COMING_SOON',
  'CAPABILITY_DEPRECATED',
  'CAPABILITY_CHANNEL_DISABLED',
  'CAPABILITY_UNAVAILABLE',
  'CAPABILITY_MODEL_INCOMPATIBLE',
  'CAPABILITY_EXECUTOR_UNSUPPORTED',
  'ACCOUNT_NOT_ENTITLED',
  'ACCOUNT_SIGNED_OUT',
]);

function isRetrySafeCapabilityError(isDryRun: boolean, error: unknown): boolean {
  if (isDryRun) return true;
  if (error instanceof ToolInputError) return true;
  if (!error || typeof error !== 'object') return false;
  const explicitCode = typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : '';
  const message = error instanceof Error ? error.message : '';
  const derivedCode = explicitCode || /^([A-Z][A-Z_]+)(?::|$)/.exec(message)?.[1] || '';
  return PRE_SUBMIT_RETRY_SAFE_CAPABILITY_CODES.has(derivedCode);
}

function rejectControlParams(params: Record<string, any>, context: string): Record<string, any> {
  for (const key of CONTROL_PARAM_KEYS) {
    if (params[key] !== undefined) {
      throw schemaRecoveryError(
        `params.${key} is not allowed on ${context} because it cannot override the resolved operation.`,
        'INVALID_ARGUMENT',
      );
    }
  }
  const { action: _a, subAction: _s, command: _c, operation: _o, ...rest } = params;
  return rest;
}

function resolveValidatedSubAction(
  params: Record<string, any>,
  opts: {
    topLevel?: unknown;
    allowedKeys: readonly (typeof CONTROL_PARAM_KEYS)[number][];
    allowedValues?: ReadonlySet<string>;
    defaultValue?: string;
    context: string;
    expectedSchema?: unknown;
  },
): { value: string; rest: Record<string, any> } {
  const candidates: Array<{ source: string; value: string }> = [];
  if (opts.topLevel !== undefined) {
    if (typeof opts.topLevel !== 'string' || !opts.topLevel.trim()) {
      throw schemaRecoveryError(`Invalid control action on ${opts.context}.`, 'INVALID_ARGUMENT', {
        ...(opts.expectedSchema ? { expectedSchema: opts.expectedSchema } : {}),
        ...(opts.allowedValues ? { availableActions: [...opts.allowedValues] } : {}),
      });
    }
    candidates.push({ source: 'action', value: opts.topLevel });
  }
  for (const key of CONTROL_PARAM_KEYS) {
    const raw = params[key];
    if (raw === undefined) continue;
    if (!opts.allowedKeys.includes(key)) {
      throw schemaRecoveryError(
        `params.${key} is not allowed on ${opts.context}; use ${opts.allowedKeys.map(k => `params.${k}`).join(' or ')}.`,
        'INVALID_ARGUMENT',
        {
          ...(opts.expectedSchema ? { expectedSchema: opts.expectedSchema } : {}),
          ...(opts.allowedValues ? { availableActions: [...opts.allowedValues] } : {}),
        },
      );
    }
    if (typeof raw !== 'string' || !raw.trim()) {
      throw schemaRecoveryError(`params.${key} must be a non-empty string on ${opts.context}.`, 'INVALID_ARGUMENT', {
        ...(opts.expectedSchema ? { expectedSchema: opts.expectedSchema } : {}),
        ...(opts.allowedValues ? { availableActions: [...opts.allowedValues] } : {}),
      });
    }
    candidates.push({ source: `params.${key}`, value: raw });
  }
  const uniqueValues = new Set(candidates.map(c => c.value));
  if (uniqueValues.size > 1) {
    const detail = candidates.map(c => `${c.source}="${c.value}"`).join(' vs ');
    throw schemaRecoveryError(
      `Contradictory control fields on ${opts.context}: ${detail}.`,
      'INVALID_ARGUMENT',
      {
        ...(opts.expectedSchema ? { expectedSchema: opts.expectedSchema } : {}),
        ...(opts.allowedValues ? { availableActions: [...opts.allowedValues] } : {}),
      },
    );
  }
  const resolved = candidates[0]?.value ?? opts.defaultValue;
  if (!resolved || (opts.allowedValues && !opts.allowedValues.has(resolved))) {
    throw schemaRecoveryError(
      resolved
        ? `Unsupported sub-action "${resolved}" on ${opts.context}.`
        : `${opts.context} requires ${opts.allowedKeys.map(k => `params.${k}`).join(' or ')}.`,
      'INVALID_ARGUMENT',
      {
        ...(opts.expectedSchema ? { expectedSchema: opts.expectedSchema } : {}),
        ...(opts.allowedValues ? { availableActions: [...opts.allowedValues] } : {}),
        retrySafe: true,
      },
    );
  }
  const { action: _a, subAction: _s, command: _c, operation: _o, ...rest } = params;
  return { value: resolved, rest };
}


export async function dispatchKernelTool(
  phase1: Phase1Service,
  name: string,
  rawArgs: unknown,
  options: KernelDispatchOptions = {},
): Promise<unknown> {
  const definition = getKernelTool(name);
  if (!definition) throw new Error('MCP_TOOL_NOT_EXPOSED: ' + name);

  const preNormalized = normalizeGameKernelArgs(name, rawArgs ?? {});
  const normalized = normalizeToolInput(definition.inputSchema, preNormalized);
  try {
    validateInput(definition.inputSchema, normalized);
  } catch (error) {
    if (error instanceof ToolInputError) {
      const rec = normalized && typeof normalized === 'object' ? (normalized as Record<string, unknown>) : undefined;
      const studio = typeof rec?.studio === 'string' ? getStudioSpec(rec.studio) : undefined;
      let expectedSchema: unknown = definition.inputSchema;
      let availableActions: string[] | undefined;
      if (name === 'opendesign_studio_action' && studio) {
        const actionName = typeof rec?.action === 'string' ? rec.action : '';
        const opSpec = studio.actions[actionName];
        if (opSpec) {
          expectedSchema = opSpec.inputSchema;
        } else {
          availableActions = Object.keys(studio.actions);
        }
      } else if (name === 'opendesign_verify' && studio) {
        const verifierName = typeof rec?.verifier === 'string' ? rec.verifier : '';
        const verifierSpec = studio.verifiers[verifierName];
        if (verifierSpec) {
          expectedSchema = verifierSpec.inputSchema;
        } else {
          availableActions = Object.keys(studio.verifiers);
        }
      }
      Object.assign(error, {
        expectedSchema,
        ...(availableActions ? { availableActions } : {}),
        retrySafe: true,
      });
    }
    throw error;
  }
  const args = (normalized && typeof normalized === 'object' ? normalized : {}) as Record<string, any>;
  if (args.studio === 'design' || args.studio === 'motion' || args.studio === 'game') {
    const revCandidate = args.expectedRevision ?? (args.params && typeof args.params === 'object' ? args.params.expectedRevision : undefined);
    if (typeof revCandidate === 'string' && revCandidate.trim() && !/^[a-f0-9]{64}$/.test(revCandidate.trim())) {
      throw new ToolInputError(
        `expectedRevision for studio="${args.studio}" must be a 64-character lowercase hex revision.`,
        'expectedRevision',
        'invalid_format',
      );
    }
  }

  const store = phase1.store;
  const origin = phase1.context.origin();
  const host = options.host;
  const channel = options.channel ?? 'mcp';
  const mcpChannel = options.mcpChannel ?? 'mcp_stdio';
  const emitUpgradeLinkResult = options.emitUpgradeLinkResult ?? true;
  const tracking = phase1.context.tracking;

  switch (name) {
    case 'opendesign_discover': {
      const target = args.target as string;
      const action = (args.action as string | undefined) ?? 'list';
      if (target === 'studios') {
        if (action === 'describe' || args.id) {
          if (!args.id) {
            throw schemaRecoveryError('Provide id ("game" | "design" | "motion" | "tv") for studios describe', 'INVALID_ARGUMENT', {
              expectedSchema: { id: { enum: ['game', 'design', 'motion', 'tv'] }, operation: { type: 'string' } },
            });
          }
          const detail = describeStudio(args.id, options.tvEnv);
          if (!detail) throw schemaRecoveryError(`Unknown studio "${args.id}"`, 'NOT_FOUND');
          if (args.operation) {
            const op = detail.actions.find(a => a.id === args.operation) ?? detail.verifiers.find(v => v.id === args.operation);
            if (!op) {
              throw schemaRecoveryError(`Unknown operation "${args.operation}" on studio "${args.id}"`, 'NOT_FOUND', {
                availableActions: [...detail.verifiers.map(v => v.id), ...detail.actions.map(a => a.id)],
              });
            }
            return { studio: args.id, operation: op };
          }
          return detail;
        }
        return { target: 'studios', studios: summarizeStudioSpecs(options.tvEnv) };
      }
      if (target === 'capabilities') {
        return capabilityDiscover(
          store,
          {
            action,
            ...(args.id ? { capabilityId: args.id } : {}),
            ...(args.modality ? { modality: args.modality } : {}),
            ...(args.query ? { query: args.query } : {}),
            ...(args.offset !== undefined ? { offset: args.offset } : {}),
            ...(args.limit !== undefined ? { limit: args.limit } : {}),
            ...(args.refresh !== undefined ? { refresh: args.refresh } : {}),
            ...(args.options ? { options: args.options } : {}),
            ...(args.parameters ? { parameters: args.parameters } : {}),
            ...(args.model ? { model: args.model } : {}),
            ...(args.referenceCount !== undefined ? { referenceCount: args.referenceCount } : {}),
            ...(args.includeComingSoon !== undefined ? { includeComingSoon: args.includeComingSoon } : {}),
          },
          tracking,
          channel,
          host,
          mcpChannel,
          { catalogChannel: 'mcp' },
        );
      }
      if (target === 'providers') {
        return capabilityDiscover(
          store,
          {
            action: 'providers',
            ...(args.provider || args.id ? { provider: args.provider ?? args.id } : {}),
            ...(args.modality ? { modality: args.modality } : {}),
            ...(args.refresh !== undefined ? { refresh: args.refresh } : {}),
          },
          tracking,
          channel,
          host,
          mcpChannel,
        );
      }
      if (target === 'models') {
        return capabilityDiscover(
          store,
          {
            action: 'models',
            ...(args.model ? { model: args.model } : {}),
            ...(args.referenceCount !== undefined ? { referenceCount: args.referenceCount } : {}),
            ...(args.provider ? { provider: args.provider } : {}),
            ...(args.modality ? { modality: args.modality } : {}),
            ...(args.query ? { query: args.query } : {}),
            ...(args.refresh !== undefined ? { refresh: args.refresh } : {}),
            ...(args.offset !== undefined ? { offset: args.offset } : {}),
            ...(args.limit !== undefined ? { limit: args.limit } : {}),
          },
          tracking,
          channel,
          host,
          mcpChannel,
        );
      }
      if (target === 'automation') {
        if (args.id && Object.hasOwn(AUTOMATION_SCHEMAS, args.id)) {
          const entry = AUTOMATION_SCHEMAS[args.id as keyof typeof AUTOMATION_SCHEMAS];
          return { target: 'automation', kind: args.id, ...entry };
        }
        return { target: 'automation', kinds: AUTOMATION_SCHEMAS };
      }
      // target === 'workspace'
      const [gamesCatalog, designList, motionList, assetList] = await Promise.all([
        gameProjectsFor(store.directory).catalog().catch(() => ({ games: [] })),
        designProjectsFor(store.directory).list().catch(() => []),
        phase1.motion.listProjects({}).catch(() => ({ projects: [] })),
        new AssetLibrary(store).list({ limit: 1 }).catch(() => ({ total: 0 })),
      ]);
      const ownedGames = (gamesCatalog.games ?? []).filter((g: any) => g.source !== 'template');
      return {
        target: 'workspace',
        server: 'opendesign',
        kernelVersion: 2,
        dataDirectory: store.directory,
        studios: summarizeStudioSpecs().map(s => ({ id: s.id, title: s.title, workflow: s.workflow.startUri })),
        counts: {
          games: ownedGames.length,
          gameTemplates: (gamesCatalog.games ?? []).length - ownedGames.length,
          designProjects: Array.isArray(designList) ? designList.length : 0,
          motionProjects: motionList.projects?.length ?? 0,
          assets: typeof (assetList as any)?.total === 'number' ? (assetList as any).total : 0,
        },
      };
    }

    case 'opendesign_catalog': {
      return dispatchCatalogQuery(store, args as any, {
        origin,
        tracking,
        importAssets: (input, opts) => phase1.motion.importAssets(input, opts),
      });
    }

    case 'opendesign_project_read': {
      const action = args.action as 'list' | 'get' | 'versions';
      if (action === 'list') {
        const listLimit = typeof args.limit === 'number' && Number.isFinite(args.limit) && args.limit > 0
          ? Math.floor(args.limit)
          : undefined;
        const sliceArray = <T>(items: T[]): T[] => (listLimit ? items.slice(0, listLimit) : items);
        if (args.studio === 'game') {
          const catalog = await gameProjectsFor(store.directory).catalog();
          return { studio: 'game', dataDirectory: store.directory, games: sliceArray(catalog.games ?? []) };
        }
        if (args.studio === 'design') {
          const res = await dispatchDesignTool('motion_design_project', { action: 'list', trashed: args.trashed }, store.directory, origin) as Record<string, any>;
          if (listLimit && Array.isArray(res?.projects)) {
            return { ...res, projects: sliceArray(res.projects) };
          }
          return res;
        }
        if (args.studio === 'motion') {
          const res = await phase1.motion.listProjects({ sessionId: args.sessionId, trashed: args.trashed, cursor: args.cursor }) as Record<string, any>;
          if (listLimit && Array.isArray(res?.projects)) {
            return { ...res, projects: sliceArray(res.projects) };
          }
          return res;
        }
        if (args.studio === 'tv') {
          const { result } = await dispatchPilotTvTool(
            'opendesign_project_read',
            args,
            options.tvAuth ?? defaultKernelTvAuth(options.readOnly),
            options.tvPort,
            { env: options.tvEnv },
          );
          return result;
        }
        const [gameCat, designProjects, motionProjects] = await Promise.all([
          gameProjectsFor(store.directory).catalog(),
          dispatchDesignTool('motion_design_project', { action: 'list', trashed: args.trashed }, store.directory, origin) as Promise<Record<string, any>>,
          phase1.motion.listProjects({ sessionId: args.sessionId, trashed: args.trashed, cursor: args.cursor }) as Promise<Record<string, any>>,
        ]);
        return {
          dataDirectory: store.directory,
          studios: {
            game: { games: sliceArray((gameCat.games ?? []).filter((g: any) => g.source !== 'template')) },
            design: listLimit && Array.isArray(designProjects?.projects)
              ? { ...designProjects, projects: sliceArray(designProjects.projects) }
              : designProjects,
            motion: listLimit && Array.isArray(motionProjects?.projects)
              ? { ...motionProjects, projects: sliceArray(motionProjects.projects) }
              : motionProjects,
          },
        };
      }

      if (!args.projectId) {
        throw new ToolInputError(`projectId is required for action=${action}`, 'projectId', 'missing');
      }
      const studio = requireExplicitStudio(args.studio, `opendesign_project_read(action=${action})`);
      const spec = getStudioSpec(studio)!;

      if (studio === 'tv') {
        const { result } = await dispatchPilotTvTool(
          'opendesign_project_read',
          args,
          options.tvAuth ?? defaultKernelTvAuth(options.readOnly),
          options.tvPort,
          { env: options.tvEnv },
        );
        return result;
      }

      if (action === 'versions') {
        if (!spec.versioning.supported) {
          throw schemaRecoveryError(`Studio "${studio}" does not use snapshot versions.`, 'VERSIONING_NOT_SUPPORTED');
        }
        if (studio === 'design') {
          return dispatchDesignTool('motion_design_edit', { action: 'list_versions', projectId: args.projectId, cursor: args.cursor }, store.directory, origin);
        }
        return phase1.motion.listVersions(args.projectId, { cursor: args.cursor });
      }

      // action === 'get'
      if (studio === 'game') {
        const result = await dispatchGameTool(
          'motion_game_get',
          {
            id: args.projectId,
            ...(args.includeAssetManifest === true ? { includeAssetManifest: true } : {}),
          },
          store.directory,
          phase1.runtimeRoot,
        );
        return { ...(result as Record<string, unknown>), studio: 'game', filePolicy: spec.filePolicy };
      }
      if (studio === 'design') {
        const result = await dispatchDesignTool('motion_design_project', { action: 'get', projectId: args.projectId }, store.directory, origin);
        return { ...(result as Record<string, unknown>), studio: 'design', filePolicy: spec.filePolicy };
      }
      const result = await phase1.motion.readProject(args.projectId, {
        sessionId: args.sessionId,
        workId: args.workId,
        expectedRevision: args.expectedRevision,
        exportJobId: args.exportJobId,
      });
      return 'inlineWork' in result
        ? { studio: 'motion', ...result }
        : { ...result, studio: 'motion', filePolicy: spec.filePolicy };
    }

    case 'opendesign_file_read': {
      const studio = requireExplicitStudio(args.studio, 'opendesign_file_read');
      if (!args.path) {
        if (studio === 'game') {
          const card: any = await dispatchGameTool('motion_game_get', { id: args.projectId }, store.directory, phase1.runtimeRoot);
          return {
            studio,
            projectId: args.projectId,
            files: card.files ?? [],
            ...(typeof card.totalFiles === 'number' ? { totalFiles: card.totalFiles } : {}),
            ...(card.filesTruncated ? { filesTruncated: true } : {}),
            ...(card.editableKind ? { editableKind: card.editableKind } : {}),
          };
        }
        if (studio === 'design') {
          const detail: any = await dispatchDesignTool('motion_design_project', { action: 'get', projectId: args.projectId }, store.directory, origin);
          return { studio, projectId: args.projectId, files: detail.files ?? detail.project?.files ?? [] };
        }
        const detail = await phase1.motion.detail(args.projectId);
        return { studio, projectId: args.projectId, files: detail.project?.files ?? [] };
      }
      if (studio === 'game') {
        const res = await dispatchGameTool('motion_game_read_file', { id: args.projectId, path: args.path }, store.directory, phase1.runtimeRoot) as { path: string; content: string };
        return sliceUtf8TextFile(res, args.offset, args.length);
      }
      if (studio === 'design') {
        return dispatchDesignTool(
          'motion_design_edit',
          { action: 'read_file', projectId: args.projectId, path: args.path, offset: args.offset, limit: args.length },
          store.directory,
          origin,
        );
      }
      return {
        studio: 'motion',
        projectId: args.projectId,
        file: await phase1.motion.readFileSlice(args.projectId, { path: args.path, offset: args.offset, length: args.length }),
      };
    }

    case 'opendesign_asset_read': {
      if (args.action === 'brand_kit_list' || args.action === 'brand_kit_get') {
        const operation = args.action === 'brand_kit_list' ? 'list' : 'get';
        if (operation === 'get' && !args.kitId) {
          throw new ToolInputError('kitId is required for action=brand_kit_get', 'kitId', 'missing');
        }
        return brandKitOperation(brandKitsFor(store.directory), { operation, ...(args.kitId ? { kitId: args.kitId } : {}) }, origin);
      }
      return assetManage(
        store,
        {
          action: args.action,
          ...(args.assetId ? { assetId: args.assetId } : {}),
          ...(args.versionId ? { versionId: args.versionId } : {}),
          ...(args.modality ? { modality: args.modality } : {}),
          ...(args.source ? { source: args.source } : {}),
          ...(args.query ? { query: args.query } : {}),
          ...(args.timestamps ? { timestamps: args.timestamps } : {}),
          ...(args.offset !== undefined ? { offset: args.offset } : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        },
        (input, opts) => phase1.motion.importAssets(input, opts),
        origin,
        tracking,
      );
    }

    case 'opendesign_verify': {
      const studio = requireExplicitStudio(args.studio, 'opendesign_verify');
      const spec = getStudioSpec(studio)!;
      const verifier = args.verifier as string;
      const op = spec.verifiers[verifier];
      if (!op) {
        throw schemaRecoveryError(
          `Verifier "${verifier}" is not supported by studio "${studio}".`,
          'INVALID_VERIFIER',
          { availableActions: Object.keys(spec.verifiers) },
        );
      }
      const nestedParams = (args.params && typeof args.params === 'object' ? args.params : {}) as Record<string, unknown>;
      const flatParams: Record<string, unknown> = {};
      for (const key of FLAT_VERIFY_FIELDS) {
        if (args[key] !== undefined) flatParams[key] = args[key];
      }
      const params: Record<string, unknown> = { ...nestedParams, ...flatParams };
      if (studio === 'game') {
        if (verifier === 'validate') return dispatchGameTool('motion_game_validate', { id: args.projectId }, store.directory, phase1.runtimeRoot);
        const singleParticipant = (params.clients === undefined || params.clients === 1)
          && (params.players === undefined || params.players === 1);
        if (verifier === 'compliance') {
          return dispatchGameTool('motion_game_compliance_audit', { id: args.projectId, ...params }, store.directory, phase1.runtimeRoot);
        }
        if (verifier === 'simulate') {
          if (
            singleParticipant
            && args.scripts === undefined
            && Array.isArray(params.scripts)
            && params.scripts.length > 0
            && params.scripts.every(item => item !== null && typeof item === 'object' && !Array.isArray(item))
          ) {
            params.scripts = [params.scripts];
          }
          try {
            return await dispatchGameTool('motion_game_simulate', { id: args.projectId, ...params }, store.directory, phase1.runtimeRoot);
          } catch (error) {
            if (error && typeof error === 'object' && !('expectedSchema' in error)) {
              Object.assign(error, { expectedSchema: op.inputSchema, retrySafe: true });
            }
            throw error;
          }
        }
        if (args.scripts === undefined && params.scripts !== undefined) {
          params.scripts = normalizePlaytestScripts(params.scripts, singleParticipant);
        }
        try {
          return await dispatchGameTool(
            'motion_game_playtest',
            { id: args.projectId, ...params },
            store.directory,
            phase1.runtimeRoot,
            options.readOnly ? { persistVerification: false } : undefined,
          );
        } catch (error) {
          if (error && typeof error === 'object' && !('expectedSchema' in error)) {
            Object.assign(error, { expectedSchema: op.inputSchema, retrySafe: true });
          }
          throw error;
        }
      }
      if (studio === 'motion') {
        return phase1.motion.verifyProject(args.projectId, verifier as 'lint' | 'info');
      }
      if (studio === 'tv') {
        const { result } = await dispatchPilotTvTool(
          'opendesign_verify',
          { ...args, params },
          options.tvAuth ?? defaultKernelTvAuth(true),
          options.tvPort,
          { env: options.tvEnv },
        );
        return result;
      }
      // studio === 'design': verifier="verify" (or verifier="check" with headless/PPTX options) runs full headless verification.
      const hasDesignVerifyOptions =
        params.viewports !== undefined
        || params.steps !== undefined
        || params.checkExportedPptx !== undefined
        || params.exportId !== undefined;
      if (verifier === 'verify' || hasDesignVerifyOptions) {
        const result = await dispatchDesignTool(
          'motion_design_verify',
          { projectId: args.projectId, ...params },
          store.directory,
          origin,
          undefined,
          undefined,
          options.readOnly ? { persistVerification: false } : undefined,
        );
        return {
          ...(result as Record<string, unknown>),
          studio: 'design',
          verifier,
        };
      }
      // Fast static design check (entry integrity + deterministic design system audit)
      const checkResult = await designProjectsFor(store.directory).check(
        args.projectId,
        typeof params.entry === 'string' ? { entry: params.entry } : {},
      );
      return {
        studio: 'design',
        verifier: 'check',
        ...checkResult,
      };
    }

    case 'opendesign_project_write': {
      const action = args.action as string;
      if (action === 'delete') {
        throw schemaRecoveryError('Hard delete is disallowed via MCP; use reversible action="archive" instead.', 'DESTRUCTIVE_DELETE_NOT_ALLOWED');
      }
      assertProjectWriteMetaFieldScope(args);
      const params = (args.params && typeof args.params === 'object' ? args.params : {}) as Record<string, any>;

      if (args.studio === 'tv') {
        const { result } = await dispatchPilotTvTool(
          'opendesign_project_write',
          args,
          options.tvAuth ?? defaultKernelTvAuth(options.readOnly),
          options.tvPort,
          { env: options.tvEnv },
        );
        return result;
      }

      if (action === 'create') {
        const studio = requireExplicitStudio(args.studio, 'opendesign_project_write(action=create)');
        const spec = getStudioSpec(studio)!;
        const flatCreate: Record<string, unknown> = {};
        for (const key of FLAT_CREATE_FIELDS_BY_STUDIO[studio]) {
          if (args[key] !== undefined) flatCreate[key] = args[key];
        }
        const safeParams = rejectControlParams(params, `opendesign_project_write(action=create, studio=${studio})`);
        const merged: Record<string, any> = {
          ...safeParams,
          ...flatCreate,
        };
        try {
          validateInput(spec.createConfigSchema, merged);
        } catch (err) {
          throw schemaRecoveryError(err instanceof Error ? err.message : String(err), 'INVALID_CREATE_PARAMS', {
            expectedSchema: spec.createConfigSchema,
          });
        }
        if (studio === 'game') {
          return phase1.runSerialized(async () => {
            const { title, ...brief } = merged;
            const games = gameProjectsFor(store.directory, phase1.runtimeRoot);
            const created = await createSinglePlayerGame(games, { ...brief, requestId: args.requestId }, title);
            return { ...created, ...(title?.trim() ? { title: created.game.title } : {}), studio: 'game', filePolicy: spec.filePolicy };
          });
        }
        if (studio === 'design') {
          return phase1.runSerialized(async () => {
            const created = await dispatchDesignTool(
              'motion_design_project',
              { ...merged, action: 'create', requestId: args.requestId },
              store.directory,
              origin,
            );
            return { ...(created as Record<string, unknown>), studio: 'design', filePolicy: spec.filePolicy };
          });
        }
        // studio === 'motion'
        if (!args.requestId) {
          throw schemaRecoveryError('requestId is required when creating a Motion project', 'INVALID_ARGUMENT', {
            expectedSchema: { requestId: 'stable string id', ...spec.createConfigSchema },
          });
        }
        return phase1.runSerialized(async () => {
          const created = await phase1.motion.createProject({ ...merged, requestId: args.requestId });
          return { ...created, studio: 'motion', filePolicy: spec.filePolicy };
        });
      }

      if (!args.projectId) throw new ToolInputError(`projectId is required for action=${action}`, 'projectId', 'missing');
      const studio = requireExplicitStudio(args.studio, `opendesign_project_write(action=${action})`);

      if (action === 'set_status') {
        if (studio !== 'game') throw schemaRecoveryError(`set_status is only supported for game studio (got "${studio}")`, 'INVALID_ARGUMENT');
        rejectControlParams(params, 'opendesign_project_write(action=set_status, studio=game)');
        if (params.status !== undefined && args.status !== undefined && params.status !== args.status) {
          throw schemaRecoveryError(
            `Contradictory status values on opendesign_project_write(action=set_status): status="${String(args.status)}" vs params.status="${String(params.status)}".`,
            'INVALID_ARGUMENT',
            {
              availableActions: ['building', 'ready', 'failed'],
              expectedSchema: { status: { enum: ['building', 'ready', 'failed'] } },
              retrySafe: true,
            },
          );
        }
        if (!args.status) {
          throw schemaRecoveryError(
            'status ("building" | "ready" | "failed") is required for set_status.',
            'INVALID_ARGUMENT',
            {
              availableActions: ['building', 'ready', 'failed'],
              expectedSchema: { status: { enum: ['building', 'ready', 'failed'] } },
              retrySafe: true,
            },
          );
        }
        return phase1.runSerialized(() => dispatchGameTool('motion_game_set_status', { id: args.projectId, status: args.status }, store.directory, phase1.runtimeRoot));
      }

      if (action === 'update_meta') {
        if (studio === 'game') {
          const safeParams = rejectControlParams(params, 'opendesign_project_write(action=update_meta, studio=game)');
          const gameUpdateMetaSchema = gameTools.find(tool => tool.name === 'openmotion_game_update_meta')!.inputSchema;
          const mergedMeta = normalizeToolInput(gameUpdateMetaSchema, {
            ...safeParams,
            id: args.projectId,
            ...(args.title !== undefined ? { title: args.title } : {}),
            ...(args.genre !== undefined ? { genre: args.genre } : {}),
            ...(args.style !== undefined ? { style: args.style } : {}),
            ...(args.setting !== undefined ? { setting: args.setting } : {}),
            ...(args.orientation !== undefined ? { orientation: args.orientation } : {}),
            ...(args.playableAd !== undefined ? { playableAd: args.playableAd } : {}),
          });
          return phase1.runSerialized(() => dispatchGameTool('motion_game_update_meta', mergedMeta, store.directory, phase1.runtimeRoot));
        }
        if (studio === 'design') {
          return phase1.runSerialized(() => dispatchDesignTool('motion_design_project', { action: 'rename', projectId: args.projectId, requestId: args.requestId, title: args.title ?? params.title, expectedTitle: params.expectedTitle }, store.directory, origin));
        }
        return phase1.runSerialized(() => phase1.motion.manageProject({ action: 'rename', projectId: args.projectId, requestId: args.requestId, title: args.title ?? params.title, expectedTitle: params.expectedTitle }));
      }

      if (action === 'duplicate') {
        if (studio === 'game') {
          if (args.requestId !== undefined && params.requestId !== undefined && args.requestId !== params.requestId) {
            throw schemaRecoveryError('Conflicting requestId values for game duplication.', 'INVALID_ARGUMENT');
          }
          const games = gameProjectsFor(store.directory, phase1.runtimeRoot);
          return phase1.runSerialized(() => games.remix(args.projectId, {
            ...params, requestId: args.requestId ?? params.requestId,
          }));
        }
        if (studio === 'design') {
          return phase1.runSerialized(() => dispatchDesignTool('motion_design_project', { action: 'duplicate', projectId: args.projectId, requestId: args.requestId, title: args.title ?? params.title }, store.directory, origin));
        }
        return phase1.runSerialized(() => phase1.motion.manageProject({ action: 'duplicate', projectId: args.projectId, requestId: args.requestId, title: args.title ?? params.title, revision: params.revision }));
      }

      if (action === 'archive' || action === 'restore') {
        const mapped = action === 'archive' ? 'trash' : 'restore';
        if (studio === 'design') {
          return phase1.runSerialized(() => dispatchDesignTool('motion_design_project', { action: mapped, projectId: args.projectId, requestId: args.requestId }, store.directory, origin));
        }
        if (studio === 'motion') {
          return phase1.runSerialized(() => phase1.motion.manageProject({ action: mapped, projectId: args.projectId, requestId: args.requestId }));
        }
        throw schemaRecoveryError('Game studio does not support archive/restore via project_write.', 'UNSUPPORTED_OPERATION');
      }

      if (action === 'restore_version') {
        const versionId = args.versionId ?? params.versionId;
        if (!versionId) throw new ToolInputError('versionId is required for restore_version', 'versionId', 'missing');
        if (studio === 'design') {
          return phase1.runSerialized(() => dispatchDesignTool('motion_design_edit', {
            action: 'restore_version',
            projectId: args.projectId,
            requestId: args.requestId,
            expectedRevision: args.expectedRevision ?? params.expectedRevision,
            versionId,
          }, store.directory, origin));
        }
        if (studio === 'motion') {
          return phase1.runSerialized(() => phase1.motion.restoreVersion({
            projectId: args.projectId,
            requestId: args.requestId,
            versionId,
            expectedRevision: args.expectedRevision ?? params.expectedRevision,
            expectedVersionId: args.expectedVersionId ?? params.expectedVersionId,
            presentation: params.presentation,
          }));
        }
        throw schemaRecoveryError('Game studio does not support snapshot restore_version.', 'VERSIONING_NOT_SUPPORTED');
      }

      throw new Error('UNSUPPORTED_ACTION: ' + action);
    }

    case 'opendesign_file_write': {
      const studio = requireExplicitStudio(args.studio, 'opendesign_file_write');
      const spec = getStudioSpec(studio)!;
      const params = (args.params && typeof args.params === 'object' ? args.params : {}) as Record<string, any>;

      // Enforce declarative filePolicy concurrency locks upfront with explicit lock hints
      if (args.action === 'write') {
        if (studio !== 'design') {
          if (Array.isArray(args.deletes) && args.deletes.length > 0) {
            throw schemaRecoveryError(
              `Studio "${studio}" does not support file deletion via deletes; only studio="design" supports deletes.`,
              'UNSUPPORTED_FIELD',
            );
          }
          if (args.entry !== undefined) {
            throw schemaRecoveryError(
              `Studio "${studio}" does not support setting entry via opendesign_file_write; only studio="design" supports entry.`,
              'UNSUPPORTED_FIELD',
            );
          }
        }
        const missingLocks = spec.filePolicy.requiredLockFields.filter(field => !args[field] && !params[field]);
        if (missingLocks.length > 0) {
          throw schemaRecoveryError(
            `Studio "${studio}" requires concurrency lock field(s) [${missingLocks.join(', ')}]. Read the project with opendesign_project_read(action="get") first.`,
            'VERSION_CONFLICT',
            { requiredLockFields: spec.filePolicy.requiredLockFields },
          );
        }
        if (studio === 'game') {
          const safeParams = rejectControlParams(params, 'opendesign_file_write(action=write, studio=game)');
          const writeFiles = Array.isArray(args.files) ? args.files : [];
          const hasDeletes = Array.isArray(safeParams.deletePaths) && safeParams.deletePaths.length > 0;
          if (writeFiles.length === 0 && !hasDeletes) {
            throw schemaRecoveryError(
              'Provide a non-empty files array (or params.deletePaths) for studio="game" opendesign_file_write(action="write").',
              'INVALID_ARGUMENT',
              {
                expectedSchema: {
                  files: { type: 'array', minItems: 1, items: { path: 'string', content: 'string' } },
                  params: { deletePaths: 'string[] (optional)', replaceAll: 'boolean (optional)' },
                },
                retrySafe: true,
              },
            );
          }
          return phase1.runSerialized(async () => {
            const res = await dispatchGameTool(
              'motion_game_write_files',
              {
                id: args.projectId,
                files: writeFiles,
                ...(safeParams.deletePaths !== undefined ? { deletePaths: safeParams.deletePaths } : {}),
                ...(safeParams.replaceAll !== undefined ? { replaceAll: safeParams.replaceAll } : {}),
              },
              store.directory,
              phase1.runtimeRoot,
              { requireSelfTests: options.requireGameSelfTests },
            );
            return { ...(res as Record<string, unknown>), studio: 'game', filePolicy: spec.filePolicy };
          });
        }
        if (studio === 'design') {
          return phase1.runSerialized(async () => {
            const res = await dispatchDesignTool(
              'motion_design_edit',
              {
                action: 'write',
                projectId: args.projectId,
                requestId: args.requestId,
                expectedRevision: args.expectedRevision ?? params.expectedRevision,
                files: args.files,
                deletes: args.deletes,
                entry: args.entry,
                summary: args.summary,
              },
              store.directory,
              origin,
              ref => new AssetLibrary(store).resolve(ref),
            );
            return { ...(res as Record<string, unknown>), studio: 'design', filePolicy: spec.filePolicy };
          });
        }
        const safeParams = rejectControlParams(params, 'opendesign_file_write(action=write, studio=motion)');
        return phase1.runSerialized(async () => {
          const res = await phase1.motion.editProject({
            ...safeParams,
            projectId: args.projectId,
            requestId: args.requestId,
            expectedRevision: args.expectedRevision ?? params.expectedRevision,
            expectedVersionId: args.expectedVersionId ?? params.expectedVersionId,
            files: args.files,
            summary: args.summary,
          });
          return { ...res, studio: 'motion', filePolicy: spec.filePolicy };
        });
      }

      // action === 'import_asset'
      if (studio === 'design') {
        if (!args.expectedRevision && !params.expectedRevision) {
          throw schemaRecoveryError('Design asset import requires expectedRevision.', 'VERSION_CONFLICT', {
            requiredLockFields: ['expectedRevision'],
          });
        }
        return phase1.runSerialized(() => dispatchDesignTool(
          'motion_design_edit',
          {
            action: 'import_asset',
            projectId: args.projectId,
            requestId: args.requestId,
            expectedRevision: args.expectedRevision ?? params.expectedRevision,
            assetId: args.assetId ?? params.assetId,
            versionId: args.versionId ?? params.versionId,
            path: args.path ?? params.path,
          },
          store.directory,
          origin,
          ref => new AssetLibrary(store).resolve(ref),
        ));
      }
      if (studio === 'motion') {
        if (args.items?.length) {
          return phase1.runSerialized(() => phase1.motion.importAssets({
            projectId: args.projectId,
            requestId: args.requestId,
            items: args.items,
          }));
        }
        const safeParams = rejectControlParams(params, 'opendesign_file_write(action=import_asset, studio=motion)');
        return phase1.runSerialized(() => assetManage(
          store,
          {
            ...safeParams,
            action: 'import_to_project',
            projectId: args.projectId,
            requestId: args.requestId,
            assetId: args.assetId ?? params.assetId,
            versionId: args.versionId ?? params.versionId,
          },
          (input, opts) => phase1.motion.importAssets(input, opts),
          origin,
          tracking,
        ));
      }
      throw schemaRecoveryError('Game assets are copied directly into the game directory or fetched via opendesign_asset_write.', 'UNSUPPORTED_OPERATION');
    }

    case 'opendesign_asset_write': {
      const params = (args.params && typeof args.params === 'object' ? args.params : {}) as Record<string, any>;
      if (args.action === 'brand_kit_write') {
        const { value: operation, rest } = resolveValidatedSubAction(params, {
          topLevel: args.operation,
          allowedKeys: ['operation'],
          allowedValues: BRAND_KIT_WRITE_OPERATIONS,
          context: 'opendesign_asset_write(action=brand_kit_write)',
        });
        const kitId = args.kitId ?? rest.kitId;
        return phase1.runSerialized(() => brandKitOperation(
          brandKitsFor(store.directory),
          {
            ...rest,
            operation,
            ...(kitId ? { kitId } : {}),
            ...(args.requestId ? { requestId: args.requestId } : {}),
          },
          origin,
        ));
      }
      if (args.action === 'acquire_catalog') {
        const safeParams = rejectControlParams(params, 'opendesign_asset_write(action=acquire_catalog)');
        const catalogId = args.catalogId ?? params.catalogId ?? safeParams.id;
        const gameKitRequest = resolveAcquireGameKitRequest(catalogId, safeParams);
        if (gameKitRequest) {
          const gameId =
            typeof safeParams.projectId === 'string' && safeParams.projectId.trim()
              ? safeParams.projectId.trim()
              : typeof safeParams.gameId === 'string' && safeParams.gameId.trim()
                ? safeParams.gameId.trim()
                : undefined;
          if (!gameId) {
            throw new ToolInputError(
              'Pass the target game project as params.projectId to install a built-in game-kit runtime kit.',
              'params',
              'missing',
            );
          }
          return phase1.runSerialized(() =>
            gameProjectsFor(store.directory, phase1.runtimeRoot).installRuntimeKits(gameId, gameKitRequest.kitIds),
          );
        }
        if (typeof catalogId === 'string' && catalogId.trim().startsWith('design-system:')) {
          const trimmed = catalogId.trim();
          const designSystemId = trimmed.slice('design-system:'.length).trim();
          if (!isDesignCatalogId(designSystemId)) {
            throw new ToolInputError(
              `Invalid design system catalogId "${trimmed}". Use "design-system:<id>".`,
              'catalogId',
              'invalid_format',
            );
          }
          const projectId =
            typeof safeParams.projectId === 'string' && safeParams.projectId.trim()
              ? safeParams.projectId.trim()
              : undefined;
          if (!projectId) {
            throw new ToolInputError(
              'Pass the target Design project as params.projectId to apply a design system.',
              'params',
              'missing',
            );
          }
          const expectedRevision =
            typeof safeParams.expectedRevision === 'string' && safeParams.expectedRevision.trim()
              ? safeParams.expectedRevision.trim()
              : undefined;
          return phase1.runSerialized(async () => {
            const applied = await designProjectsFor(store.directory).applyDesignSystem(
              projectId,
              designSystemId,
              {
                ...(args.requestId ? { requestId: args.requestId } : {}),
                ...(expectedRevision ? { expectedRevision } : {}),
                source: 'agent',
              },
              origin,
            );
            return {
              catalogId: `design-system:${applied.designSystemId}`,
              projectId: applied.project.id,
              designSystemId: applied.designSystemId,
              files: applied.files,
              linkedEntry: applied.linkedEntry,
              revision: applied.revision,
            };
          });
        }
        return phase1.runSerialized(() => assetManage(
          store,
          {
            ...safeParams,
            action: 'acquire_model',
            requestId: args.requestId,
            id: catalogId,
            catalogId,
            dimension: args.dimension ?? params.dimension,
          },
          (input, opts) => phase1.motion.importAssets(input, opts),
          origin,
          tracking,
        ));
      }
      const safeParams = rejectControlParams(params, `opendesign_asset_write(action=${args.action})`);
      return phase1.runSerialized(() => assetManage(
        store,
        {
          ...safeParams,
          action: args.action,
          requestId: args.requestId,
          ...(args.assetId ? { assetId: args.assetId } : {}),
          ...(args.sourcePath ? { sourcePath: args.sourcePath } : {}),
          ...(args.name ? { name: args.name } : {}),
        },
        (input, opts) => phase1.motion.importAssets(input, opts),
        origin,
        tracking,
      ));
    }

    case 'opendesign_studio_action': {
      const action = args.action as string;
      const params = (args.params && typeof args.params === 'object' ? args.params : {}) as Record<string, any>;
      const studio = requireExplicitStudio(args.studio, 'opendesign_studio_action');
      const spec = getStudioSpec(studio)!;
      const opSpec = spec.actions[action];
      if (!opSpec) {
        throw schemaRecoveryError(
          action === 'wechat'
            ? 'WeChat Mini Game publishing moved to opendesign_publish(target="wechat_minigame") for a clean high-risk release boundary.'
            : `Action "${action}" is not registered on studio "${studio}".`,
          'UNKNOWN_STUDIO_ACTION',
          { availableActions: Object.keys(spec.actions) },
        );
      }

      if (studio === 'game') {
        if (action === 'customize') {
          const inferredSub = inferGameCustomizeSubAction(params);
          const { value: sub, rest } = resolveValidatedSubAction(params, {
            allowedKeys: ['subAction', 'action'],
            allowedValues: new Set(['get', 'save']),
            ...(inferredSub ? { defaultValue: inferredSub } : {}),
            context: 'opendesign_studio_action(studio=game, action=customize)',
            expectedSchema: opSpec.inputSchema,
          });
          const normalized = { ...rest, subAction: sub };
          validateInput(opSpec.inputSchema, normalized);
          return phase1.runSerialized(() => dispatchGameTool('motion_game_customize', { ...normalized, id: args.projectId }, store.directory, phase1.runtimeRoot));
        }
        if (action === 'capture_cover') {
          const safeParams = rejectControlParams(params, 'opendesign_studio_action(studio=game, action=capture_cover)');
          return phase1.runSerialized(() => dispatchGameTool('motion_game_capture_cover', { ...safeParams, id: args.projectId }, store.directory, phase1.runtimeRoot));
        }
        if (action === 'trailer') {
          const { value: sub, rest } = resolveValidatedSubAction(params, {
            allowedKeys: ['subAction', 'action'],
            allowedValues: new Set(['start', 'status']),
            context: 'opendesign_studio_action(studio=game, action=trailer)',
            expectedSchema: opSpec.inputSchema,
          });
          return phase1.runSerialized(() => dispatchGameTool('motion_game_trailer', { id: args.projectId, action: sub, ...(rest.mode ? { mode: rest.mode } : {}) }, store.directory, phase1.runtimeRoot));
        }
        if (action === 'export') {
          if (!args.projectId) throw new ToolInputError('projectId is required for game export', 'projectId', 'missing');
          const safeParams = rejectControlParams(params, 'opendesign_studio_action(studio=game, action=export)');
          const supportedFormats = [...GAME_CHANNEL_EXPORT_FORMATS];
          if (safeParams.format !== undefined && !(GAME_CHANNEL_EXPORT_FORMATS as readonly string[]).includes(String(safeParams.format))) {
            throw schemaRecoveryError(
              `Unsupported export format "${String(safeParams.format)}". Use ${supportedFormats.join(', ')}.`,
              'INVALID_ARGUMENT',
              { expectedSchema: opSpec.inputSchema, availableActions: supportedFormats, retrySafe: true },
            );
          }
          return phase1.runSerialized(async () => {
            try {
              const exported = await gameProjectsFor(store.directory, phase1.runtimeRoot).exportChannel(args.projectId, safeParams as any);
              const { data: _rawBytes, ...summary } = exported;
              return { ...summary, studio: 'game' };
            } catch (error) {
              const code = typeof (error as { code?: unknown } | null)?.code === 'string' ? String((error as { code: string }).code) : '';
              if (code === 'GAME_EXPORT_INVALID') {
                throw schemaRecoveryError(
                  error instanceof Error ? error.message : String(error),
                  code,
                  { expectedSchema: opSpec.inputSchema, availableActions: supportedFormats, retrySafe: true },
                );
              }
              throw error;
            }
          });
        }
        if (action === 'tune') {
          const tuneSubActions = ['get', 'apply_draft', 'propose_presets', 'commit', 'reset', 'mechanic', 'mechanic_verify'];
          const inferredSub = inferGameTuneSubAction(params);
          const { value: sub, rest } = resolveValidatedSubAction(params, {
            allowedKeys: ['subAction', 'action'],
            allowedValues: new Set(tuneSubActions),
            ...(inferredSub ? { defaultValue: inferredSub } : {}),
            context: 'opendesign_studio_action(studio=game, action=tune)',
            expectedSchema: opSpec.inputSchema,
          });
          const tuneRecoveryCodes = new Set([
            'GAME_TUNING_INVALID_INPUT',
            'GAME_TUNING_INVALID_PRESETS',
            'GAME_TUNING_PRESET_NOT_FOUND',
            'GAME_TUNING_UNKNOWN_ACTION',
          ]);
          return phase1.runSerialized(async () => {
            try {
              return await dispatchGameTool('motion_game_tune', { ...rest, id: args.projectId, action: sub }, store.directory, phase1.runtimeRoot);
            } catch (error) {
              const code = typeof (error as { code?: unknown } | null)?.code === 'string'
                ? String((error as { code: string }).code)
                : '';
              if (tuneRecoveryCodes.has(code)) {
                throw schemaRecoveryError(
                  error instanceof Error ? error.message : String(error),
                  code,
                  {
                    expectedSchema: opSpec.inputSchema,
                    availableActions: tuneSubActions,
                    retrySafe: true,
                  },
                );
              }
              throw error;
            }
          });
        }
      }

      if (studio === 'design') {
        if (action === 'comments') {
          const { value: sub, rest } = resolveValidatedSubAction(params, {
            allowedKeys: ['subAction', 'action'],
            allowedValues: new Set(['list', 'create', 'update', 'delete']),
            context: 'opendesign_studio_action(studio=design, action=comments)',
            expectedSchema: opSpec.inputSchema,
          });
          try {
            return await phase1.runSerialized(() => dispatchDesignTool('motion_design_comments', { ...rest, action: sub, projectId: args.projectId, requestId: args.requestId }, store.directory, origin));
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            const code = typeof (err as any)?.code === 'string' ? (err as any).code : '';
            if (
              !/VERSION_CONFLICT|REQUEST_ID_CONFLICT|NOT_FOUND/i.test(code)
              && !/VERSION_CONFLICT|REQUEST_ID_CONFLICT|NOT_FOUND/i.test(msg)
              && /INVALID_ARGUMENT|required|invalid/i.test(msg)
            ) {
              throw schemaRecoveryError(msg, 'INVALID_COMMENT_PARAMS', {
                expectedSchema: {
                  type: 'object',
                  required: ['subAction'],
                  properties: {
                    subAction: { type: 'string', enum: ['list', 'create', 'update', 'delete'] },
                    text: { type: 'string', description: 'Required for create' },
                    expectedRevision: { type: 'string', description: 'Required for mutations' },
                    requestId: { type: 'string', description: 'Stable idempotency key for mutations' },
                    anchor: {
                      type: 'object',
                      required: ['type'],
                      properties: {
                        type: { type: 'string', enum: ['element', 'region', 'document'] },
                        file: { type: 'string', description: 'e.g. index.html' },
                        viewport: { type: 'string', enum: ['desktop', 'tablet', 'mobile'] },
                        selector: { type: 'string', description: 'CSS selector when type="element"' },
                      },
                    },
                  },
                },
              });
            }
            throw err;
          }
        }
        if (action === 'export' || action === 'import' || action === 'open_in') {
          const safeParams = rejectControlParams(params, `opendesign_studio_action(studio=design, action=${action})`);
          return phase1.runSerialized(() => dispatchDesignTool('motion_design_project', { ...safeParams, action, projectId: args.projectId, requestId: args.requestId }, store.directory, origin));
        }
      }

      if (studio === 'motion') {
        if (action === 'export') {
          const { value: sub, rest } = resolveValidatedSubAction(params, {
            allowedKeys: ['subAction', 'action'],
            allowedValues: new Set(['request', 'record_review']),
            defaultValue: 'request',
            context: 'opendesign_studio_action(studio=motion, action=export)',
            expectedSchema: opSpec.inputSchema,
          });
          return phase1.runSerialized(() => phase1.motion.requestExport({ ...rest, action: sub, projectId: args.projectId, requestId: args.requestId }, host));
        }
        if (action === 'canvas') {
          rejectControlParams(params, 'opendesign_studio_action(studio=motion, action=canvas)');
          return phase1.runSerialized(() => phase1.motion.editProject({
            projectId: args.projectId,
            requestId: args.requestId,
            expectedRevision: params.expectedRevision,
            expectedVersionId: params.expectedVersionId,
            summary: params.summary,
            canvas: { compositionPath: params.compositionPath, ratio: params.ratio, fit: params.fit },
          }));
        }
        if (action === 'captions') {
          const { value: command, rest } = resolveValidatedSubAction(params, {
            allowedKeys: ['command'],
            context: 'opendesign_studio_action(studio=motion, action=captions)',
            expectedSchema: opSpec.inputSchema,
          });
          return phase1.runSerialized(() => phase1.motion.captionsOperation({ ...rest, command, projectId: args.projectId, requestId: args.requestId }));
        }
        if (action === 'work_round') {
          const { value: sub, rest } = resolveValidatedSubAction(params, {
            allowedKeys: ['subAction', 'action'],
            allowedValues: new Set(['begin', 'complete_generation', 'record_display', 'record_review']),
            context: 'opendesign_studio_action(studio=motion, action=work_round)',
            expectedSchema: opSpec.inputSchema,
          });
          return phase1.runSerialized(() => phase1.motion.openPreviewOrWorkRound({ ...rest, action: sub, projectId: args.projectId, requestId: args.requestId }, host));
        }
        if (action === 'archive') {
          const { value: sub, rest } = resolveValidatedSubAction(params, {
            allowedKeys: ['subAction', 'action'],
            allowedValues: new Set(['export', 'import']),
            context: 'opendesign_studio_action(studio=motion, action=archive)',
            expectedSchema: opSpec.inputSchema,
          });
          return phase1.runSerialized(() => phase1.motion.archiveProject({ ...rest, action: sub, requestId: args.requestId }));
        }
      }

      if (studio === 'tv') {
        const { result } = await dispatchPilotTvTool(
          'opendesign_studio_action',
          args,
          options.tvAuth ?? defaultKernelTvAuth(options.readOnly),
          options.tvPort,
          { env: options.tvEnv },
        );
        return result;
      }

      throw schemaRecoveryError(`Unhandled studio action "${studio}.${action}"`, 'UNKNOWN_STUDIO_ACTION');
    }

    case 'opendesign_capability_run': {
      let isDryRun: boolean;
      try {
        isDryRun = parseDryRunFlag(args.dryRun);
      } catch (error) {
        if (error && typeof error === 'object') {
          (error as Record<string, unknown>).retrySafe = true;
        }
        throw error;
      }
      if (!isDryRun && (typeof args.requestId !== 'string' || !/^[\w-]{1,100}$/.test(args.requestId))) {
        const err = new ToolInputError(
          'requestId is required when dryRun is not true',
          'requestId',
          args.requestId === undefined ? 'missing' : 'invalid_format',
        );
        (err as unknown as Record<string, unknown>).retrySafe = true;
        throw err;
      }
      const workspaceDir = (store.workspaceStore ?? store).directory;
      const weightInfo = !isDryRun ? compute3dSpendWeight(args) : { units: 0, operation: '', capabilityId: '' };
      let reserved3d: { scopeId: string; requestId: string; owned: boolean } | undefined;
      let resolved3dScopeId: string | undefined;
      let resolved3dCapUnits: number | undefined;
      if (!isDryRun && weightInfo.units > 0) {
        resolved3dScopeId = resolve3dBudgetScopeId(args, options) ?? 'session:default';
        resolved3dCapUnits = resolve3dBudgetCapUnits(options.budget3dCapUnits);
        const slot = await reserve3dSpendSlotAsync({
          workspaceDir,
          scopeId: resolved3dScopeId,
          requestId: args.requestId,
          units: weightInfo.units,
          capUnits: resolved3dCapUnits,
          operation: weightInfo.operation,
          capabilityId: weightInfo.capabilityId,
        });
        if (!slot.allowed) {
          return build3dBudgetCapResponse({
            capabilityId: weightInfo.capabilityId,
            operation: weightInfo.operation,
            usedUnits: slot.usedUnits,
            requestedUnits: slot.requestedUnits,
            projectedUnits: slot.projectedUnits,
            capUnits: slot.capUnits,
            remainingUnits: slot.remainingUnits,
            scopeId: slot.scopeId,
          });
        }
        reserved3d = {
          scopeId: resolved3dScopeId,
          requestId: args.requestId,
          owned: slot.owned || options.preReserved3dSlot === true,
        };
      }
      const executor = options.capabilityRunExecutor ?? capabilityRun;
      try {
        const res = await executor(
          store,
          { ...args, action: 'run' },
          tracking,
          'mcp',
          host,
          resolved3dScopeId
            ? {
                budgetScopeId: resolved3dScopeId,
                budget3dCapUnits: resolved3dCapUnits,
                enforce3dBudget: true,
                preReserved: reserved3d?.owned === true,
              }
            : undefined,
        );
        const isBudgetCapResponse = Boolean(
          res && typeof res === 'object' && (res as { code?: unknown }).code === 'BUDGET_3D_CAP_REACHED',
        );
        if (reserved3d && options.capabilityRunExecutor && !isBudgetCapResponse) {
          await commit3dSpendSlotAsync(workspaceDir, reserved3d.scopeId, reserved3d.requestId).catch(err => {
            console.warn('[budget3d] kernel commit failed:', err instanceof Error ? err.message : String(err));
            return false;
          });
        }
        return res;
      } catch (error) {
        if (reserved3d?.owned) {
          const committed = await is3dSpendSlotCommittedAsync(workspaceDir, reserved3d.scopeId, reserved3d.requestId).catch(() => false);
          if (!committed && (!options.capabilityRunExecutor || isRetrySafeCapabilityError(isDryRun, error))) {
            await rollback3dSpendSlotAsync(workspaceDir, reserved3d.scopeId, reserved3d.requestId).catch(err => {
              console.warn('[budget3d] kernel rollback failed:', err instanceof Error ? err.message : String(err));
              return false;
            });
          }
        }
        if (error && typeof error === 'object') {
          (error as Record<string, unknown>).retrySafe = isRetrySafeCapabilityError(isDryRun, error);
        }
        throw error;
      }
    }

    case 'opendesign_job_read': {
      if (args.studio === 'tv') {
        const { result } = await dispatchPilotTvTool(
          'opendesign_job_read',
          args,
          options.tvAuth ?? defaultKernelTvAuth(true),
          options.tvPort,
          { env: options.tvEnv },
        );
        return result;
      }
      if (args.action === 'list' && args.studio === 'motion') {
        return phase1.motion.listExports({
          projectId: args.projectId,
          limit: args.limit,
        });
      }
      if (args.action === 'status' && args.jobId) {
        const rawExport = await store.job(args.jobId).catch(() => null);
        if (rawExport) {
          return { kind: 'motion_export', job: await phase1.motion.publicJob(args.jobId, args.projectId) };
        }
        if (args.studio === 'motion') {
          try {
            return await jobManage(
              store,
              {
                action: 'status',
                jobId: args.jobId,
                ...(args.requestId ? { requestId: args.requestId } : {}),
                ...(args.projectId ? { projectId: args.projectId } : {}),
                ...(args.conversationId ? { conversationId: args.conversationId } : {}),
              },
              tracking,
              channel,
              host,
              mcpChannel,
              emitUpgradeLinkResult,
            );
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            if (/GENERATION_NOT_FOUND|not found|无效/i.test(msg)) {
              throw new Error('EXPORT_NOT_FOUND: job does not belong to project');
            }
            throw error;
          }
        }
      }
      return jobManage(
        store,
        {
          action: args.action,
          ...(args.jobId ? { jobId: args.jobId } : {}),
          ...(args.jobIds !== undefined ? { jobIds: args.jobIds } : {}),
          ...(args.waitMs !== undefined ? { waitMs: args.waitMs } : {}),
          ...(args.mode !== undefined ? { mode: args.mode } : {}),
          ...(args.requestId ? { requestId: args.requestId } : {}),
          ...(args.projectId ? { projectId: args.projectId } : {}), ...(args.studio ? { studioId: args.studio } : {}),
          ...(args.conversationId ? { conversationId: args.conversationId } : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        },
        tracking,
        channel,
        host,
        mcpChannel,
        emitUpgradeLinkResult,
        options.signal,
      );
    }

    case 'opendesign_job_write': {
      if (args.studio === 'tv') {
        const { result } = await dispatchPilotTvTool(
          'opendesign_job_write',
          args,
          options.tvAuth ?? defaultKernelTvAuth(options.readOnly),
          options.tvPort,
          { env: options.tvEnv },
        );
        return result;
      }
      if (args.action === 'cancel' && args.jobId) {
        const rawExport = await store.job(args.jobId).catch(() => null);
        if (rawExport) {
          const scopedStore = args.projectId ? store.forProject(args.projectId) : store;
          const scopedStatus = await scopedStore.status(args.jobId).catch(() => null);
          const matchedExport = scopedStatus?.exportJob;
          if (!matchedExport || (args.projectId && matchedExport.projectId !== args.projectId)) {
            throw new Error('EXPORT_NOT_FOUND: job does not belong to project');
          }
          const projectId = args.projectId ?? matchedExport.projectId;
          return phase1.runSerialized(() => phase1.motion.cancelExport({ projectId, jobId: args.jobId, requestId: args.requestId }));
        }
        if (args.studio === 'motion') {
          try {
            return await jobManage(
              store,
              {
                action: 'cancel',
                jobId: args.jobId,
                ...(args.requestId ? { requestId: args.requestId } : {}),
                ...(args.projectId ? { projectId: args.projectId } : {}),
                ...(args.conversationId ? { conversationId: args.conversationId } : {}),
              },
              tracking,
              channel,
              host,
              mcpChannel,
              emitUpgradeLinkResult,
            );
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            if (/GENERATION_NOT_FOUND|not found|无效/i.test(msg)) {
              throw new Error('EXPORT_NOT_FOUND: job does not belong to project');
            }
            throw error;
          }
        }
      }
      return jobManage(
        store,
        {
          action: args.action,
          ...(args.jobId ? { jobId: args.jobId } : {}),
          ...(args.requestId ? { requestId: args.requestId } : {}),
          ...(args.projectId ? { projectId: args.projectId } : {}),
          ...(args.conversationId ? { conversationId: args.conversationId } : {}),
        },
        tracking,
        channel,
        host,
        mcpChannel,
        emitUpgradeLinkResult,
        options.signal,
      );
    }

    case 'opendesign_publish': {
      const params = (args.params && typeof args.params === 'object' ? args.params : {}) as Record<string, any>;
      if (args.target === 'local_market') {
        rejectControlParams(params, 'opendesign_publish(target=local_market)');
        if (args.action !== undefined && args.action !== 'publish') {
          throw schemaRecoveryError(
            `target="local_market" only supports action="publish" (got "${args.action}").`,
            'INVALID_ARGUMENT',
            { availableActions: ['publish'] },
          );
        }
        if (!args.projectId) throw new ToolInputError('projectId is required for local_market publish', 'projectId', 'missing');
        return phase1.runSerialized(() => dispatchGameTool('motion_game_publish', { id: args.projectId }, store.directory, phase1.runtimeRoot));
      }
      if (args.target === 'wechat_minigame') {
        if (!args.projectId) throw new ToolInputError('projectId is required for wechat_minigame publish', 'projectId', 'missing');
        const { value: sub, rest } = resolveValidatedSubAction(params, {
          topLevel: args.action,
          allowedKeys: ['subAction', 'action'],
          allowedValues: WECHAT_SUB_ACTIONS,
          context: 'opendesign_publish(target=wechat_minigame)',
        });
        const flatWechat: Record<string, unknown> = {};
        for (const key of FLAT_WECHAT_FIELDS) {
          if (args[key] !== undefined) flatWechat[key] = args[key];
        }
        const recoveryCodes = new Set(['INVALID_STEP', 'INVALID_APPID', 'INVALID_VERSION', 'INVALID_DESC', 'INVALID_REQUEST']);
        return phase1.runSerialized(async () => {
          try {
            return await dispatchGameTool(
              'motion_game_wechat',
              { ...rest, ...flatWechat, id: args.projectId, action: sub },
              store.directory,
              phase1.runtimeRoot,
            );
          } catch (error) {
            const code = typeof (error as { code?: unknown } | null)?.code === 'string'
              ? String((error as { code: string }).code)
              : '';
            if (recoveryCodes.has(code)) {
              throw schemaRecoveryError(
                error instanceof Error ? error.message : String(error),
                code,
                {
                  availableActions: [...WECHAT_SUB_ACTIONS],
                  expectedSchema: {
                    set_appid: { appid: 'wx<16 hex chars>' },
                    confirm: { step: ['account', 'testers', 'category', 'review', 'filing', 'release'] },
                    confirm_upload: { present: 'boolean' },
                    upload: { version: '1.0.0', desc: '<=200 chars', confirmMissing: 'boolean (optional)' },
                  },
                },
              );
            }
            throw error;
          }
        });
      }
      // target === 'cloud_web'
      const { value: sub, rest } = resolveValidatedSubAction(params, {
        topLevel: args.action,
        allowedKeys: ['subAction', 'action', 'command'],
        allowedValues: CLOUD_WEB_ACTIONS,
        defaultValue: 'publish',
        context: 'opendesign_publish(target=cloud_web)',
      });
      if (sub === 'list') {
        return phase1.runSerialized(() => webPublishOperation(
          store,
          { ...rest, command: 'list', requestId: args.requestId },
          origin,
          options.webPublishService,
        ));
      }
      const targetKind = rest.targetKind ?? args.studio;
      const targetId = rest.targetId ?? args.projectId;
      if (targetKind === 'design' && targetId) {
        const designAction = sub === 'publish' ? 'deploy' : sub === 'status' ? 'deploy_status' : sub;
        const designDeployService = options.webPublishService
          ? new DesignDeployService(store.directory, options.webPublishService)
          : undefined;
        return phase1.runSerialized(() => dispatchDesignTool(
          'motion_design_project',
          { ...rest, action: designAction, projectId: targetId, requestId: args.requestId },
          store.directory,
          origin,
          undefined,
          designDeployService,
        ));
      }
      const command = sub === 'deploy' ? 'publish' : sub === 'deploy_status' ? 'status' : sub;
      return phase1.runSerialized(() => webPublishOperation(
        store,
        {
          ...rest,
          command,
          ...(targetKind !== undefined ? { targetKind } : {}),
          ...(targetId !== undefined ? { targetId } : {}),
          requestId: args.requestId,
        },
        origin,
        options.webPublishService,
      ));
    }

    case 'opendesign_present': {
      if (args.target === 'workspace_surface') {
        const surface = args.surface as string | undefined;
        if (!surface) throw new ToolInputError('surface ("explore"|"templates"|"providers") is required for workspace_surface', 'surface', 'missing');
        if (args.entry !== undefined && surface !== 'providers') {
          throw new ToolInputError('entry is only supported when surface=providers', 'entry', 'invalid_combination');
        }
        if (surface === 'providers') {
          const preview = providerSettingsPreview(origin, {
            embedded: args.embedded,
            presentation: args.presentation,
            entry: args.entry,
            attributeEntry: options.attributeEntry,
          });
          if (channel !== 'mcp') return preview;
          const billingHandoff = await buildProviderBillingHandoff(store, args.entry, {
            channel,
            mcpChannel,
            studioId: (args.studio as string | undefined) ?? 'unknown',
            modality: 'all',
            tracking,
            host,
            emitUpgradeLinkResult,
          });
          return {
            ...preview,
            ...(billingHandoff.upgrade ? { upgrade: billingHandoff.upgrade } : {}),
            ...(billingHandoff.topup ? { topup: billingHandoff.topup } : {}),
            ...(billingHandoff._upgradeLinkResult ? { _upgradeLinkResult: billingHandoff._upgradeLinkResult } : {}),
          };
        }
        return surface === 'explore'
          ? explorePreview(origin, { embedded: args.embedded, presentation: args.presentation })
          : templateLibraryPreview(origin, { embedded: args.embedded, presentation: args.presentation });
      }
      // target === 'artifact'
      if (args.assetId) {
        return assetManage(
          store,
          {
            action: 'present_asset',
            assetId: args.assetId,
            ...(args.versionId ? { versionId: args.versionId } : {}),
            ...(args.animation ? { animation: args.animation } : {}),
          },
          (input, opts) => phase1.motion.importAssets(input, opts),
          origin,
          tracking,
        );
      }
      if (!args.projectId && !args.sessionId) {
        throw new ToolInputError('projectId, sessionId, or assetId is required for target=artifact', 'projectId', 'missing');
      }
      const studio: StudioId = args.projectId
        ? requireExplicitStudio(args.studio, 'opendesign_present(target=artifact)')
        : (args.studio as StudioId | undefined) ?? 'motion';
      if (studio === 'design') {
        return dispatchDesignTool('motion_design_project', { action: 'open', projectId: args.projectId }, store.directory, origin);
      }
      if (studio === 'game') {
        const game: any = await dispatchGameTool('motion_game_get', { id: args.projectId }, store.directory, phase1.runtimeRoot);
        const visualState = await gameProjectsFor(store.directory, phase1.runtimeRoot).getVisualVerification(args.projectId);
        return {
          studio: 'game',
          projectId: args.projectId,
          game,
          previewUrl: `${origin}/studios/game?game=${encodeURIComponent(args.projectId)}`,
          ...(visualState?.status === 'degraded'
            ? {
                visualVerification: 'degraded' as const,
                ...(visualState.reason ? { visualVerificationReason: visualState.reason } : {}),
                visualVerificationHint: DEGRADED_VISUAL_VERIFICATION_INSTRUCTION,
              }
            : {}),
        };
      }
      if (studio === 'tv') {
        const projectId = String(args.projectId);
        const requestedCanvasId = typeof args.canvasId === 'string' && args.canvasId.trim() ? args.canvasId.trim() : undefined;
        let canvasId = requestedCanvasId;
        let title = projectId;
        let revision: string | undefined;
        let compactSummary: string | undefined;
        let embedPath: string | undefined;
        if (options.tvPort) {
          const auth = options.tvAuth ?? defaultKernelTvAuth(true);
          const record = await options.tvPort.getCanvas(
            { workspaceId: auth.workspaceId, memberId: auth.userId, role: auth.role, writable: false },
            { projectId, ...(requestedCanvasId ? { canvasId: requestedCanvasId } : {}) },
          );
          canvasId = record.canvasId;
          title = record.name || projectId;
          revision = record.revision;
          embedPath = record.embedPath || buildTvEmbedPath(projectId, record.canvasId);
          compactSummary = summarizeTvCanvasRecord(record).compactSummary;
        } else if (requestedCanvasId) {
          embedPath = buildTvEmbedPath(projectId, requestedCanvasId);
        } else {
          throw schemaRecoveryError('TV Studio service bridge is not configured.', 'TV_SERVICE_UNAVAILABLE');
        }
        const finalEmbedPath = embedPath || buildTvEmbedPath(projectId, canvasId!);
        const previewUrl = `${origin.replace(/\/+$/, '')}${finalEmbedPath}`;
        return {
          presented: true,
          target: 'artifact',
          studio: 'tv',
          projectId,
          canvasId,
          ...(revision ? { revision } : {}),
          ...(compactSummary ? { compactSummary } : {}),
          embedPath: finalEmbedPath,
          previewUrl,
          artifact: {
            id: `tv:${projectId}:${canvasId}`,
            kind: 'web',
            title,
            subtitle: 'TV Studio',
            projectId,
            canvasId,
            ...(revision ? { revision } : {}),
            url: previewUrl,
            embedPath: finalEmbedPath,
          },
        };
      }
      return phase1.runSerialized(() => phase1.motion.openPreviewOrWorkRound({
        action: 'open',
        projectId: args.projectId,
        sessionId: args.sessionId,
        embedded: args.embedded,
        presentation: args.presentation,
        expectedRevision: args.expectedRevision,
        expectedVersionId: args.expectedVersionId,
      }, host));
    }

    case 'opendesign_automation': {
      const params = (args.params && typeof args.params === 'object' ? args.params : {}) as Record<string, any>;
      const safeParams = rejectControlParams(params, `opendesign_automation(kind=${args.kind})`);
      const payload = { ...safeParams, command: args.command, ...(args.requestId ? { requestId: args.requestId } : {}) };
      if (args.kind === 'batch' || args.kind === 'trigger') {
        const automationHost = createAutomationHost({
          store,
          origin: phase1.context.origin,
          phase1: () => phase1,
          runtimeRoot: phase1.runtimeRoot,
          paidRunApproved: options.automationPaidRunApproved ?? true,
        });
        return args.kind === 'batch'
          ? contentBatchOperation(contentBatchesFor(store), payload, automationHost)
          : triggerOperation(triggersFor(store), payload, automationHost);
      }
      return phase1.runSerialized(() => scenarioOperation(scenarioRunsFor(store, tracking), payload, {
        origin: () => phase1.context.origin(),
        assets: input => assetOperation(store, input, (i, o) => phase1.motion.importAssets(i, o), tracking, channel, host, mcpChannel, true, 'scenario'),
        design: designProjectsFor(store.directory),
        resolveAsset: ref => new AssetLibrary(store).resolve(ref),
        createMotionProject: input => phase1.motion.createProject(input),
        exportMotionArchive: input => projectArchive(store, input, phase1.runtimeRoot),
      }));
    }

    default:
      throw new Error('MCP_TOOL_NOT_EXPOSED: ' + name);
  }
}
