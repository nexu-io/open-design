import {
  extractParamsToTopLevel,
  hoistTopLevelIntoParams,
} from '../../shared/kernel-arg-normalization.ts';
import { ToolInputError } from '../../shared/tool-input-error.ts';

type Args = Record<string, unknown>;

const MOTION_STUDIO_ACTION_HOIST_KEYS: Readonly<Record<string, readonly string[]>> = {
  export: ['subAction', 'workId', 'expectedRevision', 'expectedVersionId', 'versionId', 'jobId', 'compositionPath', 'audio', 'review'],
  canvas: ['expectedRevision', 'expectedVersionId', 'compositionPath', 'ratio', 'fit', 'summary'],
  work_round: ['subAction', 'mode', 'generation', 'sessionId', 'workId', 'embedded', 'presentation', 'expectedRevision', 'expectedVersionId', 'review', 'display'],
};

const CATALOG_ID_ALIASES = ['skillId', 'templateId', 'designSystemId', 'scenarioId', 'craftId', 'catalogId'] as const;
const CATALOG_QUERY_ALIASES = ['q', 'search', 'keyword'] as const;
const CATALOG_PARAM_KEYS = ['id', 'query', 'scenario', 'category', 'referencePath', 'limit', 'cursor'] as const;

const VALID_ASSET_STUDIOS = new Set(['game', 'design', 'motion']);
const ASSET_READ_PARAM_KEYS = ['assetId', 'versionId', 'kitId', 'modality', 'source', 'query', 'timestamps', 'offset', 'limit'] as const;
const ASSET_WRITE_TOP_LEVEL_KEYS = ['requestId', 'assetId', 'catalogId', 'name'] as const;
const ASSET_WRITE_HOIST_KEYS: Readonly<Record<string, readonly string[]>> = {
  import: ['projectId', 'gameId', 'versionId', 'path', 'paths', 'url', 'sourceUrl', 'source', 'checkJobId', 'expectedModality', 'targetProjectId', 'parentVersionId'],
  update: ['trashed', 'currentVersionId'],
  acquire_catalog: ['projectId', 'gameId', 'palette', 'catalogIds', 'expectedRevision', 'revision'],
};

function isPlainRecord(value: unknown): value is Args {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

/** Derive a safe single-line fallback title (<= 80 chars, control chars stripped) for blank Motion creates. */
export function deriveFallbackMotionTitle(requirements: string): string | undefined {
  const sanitized = requirements.replace(/[\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!sanitized) return undefined;
  return sanitized.length > 80 ? sanitized.slice(0, 80).trim() : sanitized;
}

/** Normalize `opendesign_catalog` aliases and nested `params` action-aware without silently dropping filters. */
export function normalizeCloudCatalogArgs(rawArgs: unknown): unknown {
  if (!isPlainRecord(rawArgs)) return rawArgs;
  const out: Args = { ...rawArgs };
  extractParamsToTopLevel(out, CATALOG_PARAM_KEYS, { dropEmptyParams: true });
  if (out.action === 'get') {
    if (out.id === undefined) {
      for (const alias of CATALOG_ID_ALIASES) {
        const candidate = out[alias];
        if (typeof candidate === 'string' && candidate.trim()) {
          out.id = candidate.trim();
          delete out[alias];
          break;
        }
      }
    }
  } else if (out.action === 'list' || out.action === 'search') {
    const supportsScenarioFilter =
      (out.kind === 'templates' || out.kind === 'skills')
      && (out.studio === undefined || out.studio === 'design');
    if (supportsScenarioFilter && typeof out.scenarioId === 'string' && out.scenarioId.trim()) {
      const normalized = out.scenarioId.trim();
      if (out.scenario === undefined) {
        out.scenario = normalized;
        delete out.scenarioId;
      } else if (out.scenario === normalized) {
        delete out.scenarioId;
      }
    }
    if (out.query === undefined) {
      for (const alias of CATALOG_QUERY_ALIASES) {
        const candidate = out[alias];
        if (typeof candidate === 'string') {
          out.query = candidate;
          delete out[alias];
          break;
        }
      }
    }
  }
  return out;
}

/** Normalize flat-vs-nested Motion Studio Kernel v2 arguments while keeping identity and conflict guards strict. */
export function normalizeMotionKernelArgs(name: string, rawArgs: unknown): unknown {
  if (!isPlainRecord(rawArgs) || rawArgs.studio !== 'motion') return rawArgs;
  const out: Args = { ...rawArgs };
  const action = out.action;

  // Accept legacy `id` alias as `projectId` on project-targeted Motion tools, matching Game Studio.
  const acceptsProjectIdAlias =
    (name === 'opendesign_project_read' && action !== 'list')
    || name === 'opendesign_file_read'
    || name === 'opendesign_file_write'
    || (name === 'opendesign_project_write' && action !== 'create')
    || name === 'opendesign_verify'
    || name === 'opendesign_studio_action'
    || (name === 'opendesign_present' && out.target === 'artifact');
  if (
    acceptsProjectIdAlias
    && out.projectId === undefined
    && typeof out.id === 'string'
    && out.id.trim().length > 0
  ) {
    out.projectId = out.id.trim();
    delete out.id;
  }

  if (name === 'opendesign_file_write') {
    extractParamsToTopLevel(out, ['requestId', 'expectedRevision', 'expectedVersionId', 'files', 'summary']);
  } else if (name === 'opendesign_project_write') {
    extractParamsToTopLevel(out, ['requestId']);
    if (action === 'create') {
      extractParamsToTopLevel(out, ['title', 'requirements', 'prompt', 'projectType', 'templateId', 'referenceVideoId', 'referenceUrl', 'namingLanguage', 'sessionId']);
    } else if (action === 'restore_version') {
      extractParamsToTopLevel(out, ['versionId', 'expectedRevision', 'expectedVersionId']);
      hoistTopLevelIntoParams(out, ['presentation']);
    } else if (action === 'update_meta') {
      extractParamsToTopLevel(out, ['title']);
      hoistTopLevelIntoParams(out, ['expectedTitle']);
    } else if (action === 'duplicate') {
      extractParamsToTopLevel(out, ['title']);
    }
  } else if (name === 'opendesign_studio_action') {
    extractParamsToTopLevel(out, ['requestId']);
    if (typeof action === 'string') {
      const hoistKeys = MOTION_STUDIO_ACTION_HOIST_KEYS[action];
      if (hoistKeys) hoistTopLevelIntoParams(out, hoistKeys);
    }
  }

  return out;
}

/**
 * Tolerantly normalize workspace-scoped `opendesign_asset_read` inputs without mutating `rawArgs`.
 * Explicitly rejects `projectId` rather than silently dropping a requested project filter.
 */
export function normalizePilotAssetReadArgs(rawArgs: Args): Args {
  const out: Args = { ...rawArgs };
  const rawParams = isPlainRecord(out.params) ? out.params : undefined;
  const isTvStudioQuery = out.studio === 'tv' || rawParams?.studio === 'tv';
  if (!isTvStudioQuery && (out.projectId !== undefined || rawParams?.projectId !== undefined)) {
    throw new ToolInputError(
      'opendesign_asset_read searches workspace-level assets and does not filter by projectId; omit projectId and filter with source ("upload" | "generated" | "game" | "render") or query. To inspect generated TV canvas outputs for a project, pass studio="tv" with projectId (or use opendesign_project_read(studio="tv", action="outputs", projectId=...)).',
      'projectId',
      'invalid_combination',
    );
  }
  if (typeof out.studio === 'string' && VALID_ASSET_STUDIOS.has(out.studio)) {
    delete out.studio;
  }
  if (isTvStudioQuery) {
    delete out.projectId;
    if (rawParams) {
      const copy = { ...rawParams };
      delete copy.projectId;
      delete copy.canvasId;
      delete copy.nodeId;
      delete copy.nodeIds;
      delete copy.studio;
      if (Object.keys(copy).length === 0) delete out.params;
      else out.params = copy;
    }
  }
  extractParamsToTopLevel(out, ASSET_READ_PARAM_KEYS, { dropEmptyParams: true });
  if ((out.action === 'get' || out.action === 'read') && out.assetId === undefined && typeof out.id === 'string' && out.id.trim()) {
    out.assetId = out.id.trim();
    delete out.id;
  } else if (out.action === 'brand_kit_get' && out.kitId === undefined && typeof out.id === 'string' && out.id.trim()) {
    out.kitId = out.id.trim();
    delete out.id;
  }
  if (out.query === undefined && typeof out.q === 'string') {
    out.query = out.q;
    delete out.q;
  }
  return out;
}

/**
 * Tolerantly normalize workspace-scoped `opendesign_asset_write` flat-vs-nested inputs
 * without mutating `rawArgs` or bypassing conflict, scope, or `sourcePath` guards.
 */
export function normalizePilotAssetWriteArgs(rawArgs: Args): Args {
  const out: Args = { ...rawArgs };
  if (typeof out.studio === 'string' && VALID_ASSET_STUDIOS.has(out.studio)) {
    delete out.studio;
  }
  extractParamsToTopLevel(out, ASSET_WRITE_TOP_LEVEL_KEYS);
  if (typeof out.action === 'string') {
    const hoistKeys = ASSET_WRITE_HOIST_KEYS[out.action];
    if (hoistKeys) hoistTopLevelIntoParams(out, hoistKeys);
  }
  return out;
}
