import { isMountableProjectId } from './agent-projects.ts';
import type { SuperAgentFileOperation, SuperAgentToolCategory, SuperAgentToolEvent } from './super-agent.ts';

export type PilotImageStructuredSemantics = {
  domain: string;
  operation: string;
  readOnly: boolean;
  progressKey: string;
  healKey: string;
};

const SAFE_MEDIA_ASSET_RE = /^assets\/(?:[^/\0]+\/)*[^/\0]+$/;
const IMAGE_PREVIEW_RE = /\.(?:png|jpe?g|webp|gif|avif)$/i;

function isSafeStockAssetPath(value: unknown): value is string {
  return typeof value === 'string'
    && SAFE_MEDIA_ASSET_RE.test(value)
    && !value.split('/').some(part => part === '..' || part === '.');
}

export function extractImportedStockFileOperations(
  output: unknown,
  gameId: string | undefined,
  buildGamePlayUrl: (projectId: string | undefined, assetPath: string) => string | undefined,
  outputsFileUrl?: (path: string) => string,
): SuperAgentFileOperation[] {
  if (!output || typeof output !== 'object' || Array.isArray(output)) return [];
  const rec = output as Record<string, unknown>;
  const results = Array.isArray(rec.results) ? rec.results : [];
  const ops: SuperAgentFileOperation[] = [];
  const seen = new Set<string>();

  for (const rawItem of results) {
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) continue;
    const item = rawItem as Record<string, unknown>;
    if (item.status !== 'ok' || !isSafeStockAssetPath(item.path) || seen.has(item.path)) continue;
    seen.add(item.path);
    const projectSlot = typeof item.project === 'string' && item.project.trim() ? item.project.trim() : undefined;
    let previewUrl: string | undefined;
    if (projectSlot === '_outputs') {
      previewUrl = outputsFileUrl ? outputsFileUrl(item.path) : undefined;
    } else if (projectSlot && isMountableProjectId(projectSlot)) {
      previewUrl = gameId && projectSlot === gameId ? buildGamePlayUrl(gameId, item.path) : undefined;
    }
    const sizeBytes = typeof item.bytes === 'number' && Number.isFinite(item.bytes) && item.bytes >= 0
      ? item.bytes
      : undefined;
    ops.push({
      action: 'create',
      path: item.path,
      binary: true,
      ...(sizeBytes !== undefined ? { sizeBytes } : {}),
      ...(previewUrl && IMAGE_PREVIEW_RE.test(item.path) ? { previewUrl } : {}),
    });
  }

  if (ops.length > 0 && rec.credits_file === 'assets/stock/credits.json' && !seen.has('assets/stock/credits.json')) {
    ops.push({ action: 'edit', path: 'assets/stock/credits.json' });
  }
  return ops;
}

export function resolvePilotImageToolSemantics(
  normalized: string,
  studio: string,
): PilotImageStructuredSemantics | undefined {
  if (normalized === 'opendesign_web_search') {
    return {
      domain: 'workspace',
      operation: 'web_search',
      readOnly: true,
      progressKey: 'web_search',
      healKey: 'web_search',
    };
  }
  if (normalized === 'opendesign_image_search') {
    return {
      domain: 'media',
      operation: 'image_search',
      readOnly: true,
      progressKey: 'image_search',
      healKey: 'image_search',
    };
  }
  if (normalized === 'opendesign_image_import') {
    return {
      domain: studio || 'design',
      operation: 'image_import',
      readOnly: false,
      progressKey: 'image_import',
      healKey: 'image_import',
    };
  }
  return undefined;
}

export function classifyPilotImageToolEvent(
  normalized: string,
  args: Record<string, unknown>,
  semantics: PilotImageStructuredSemantics,
  label: string,
): (Pick<SuperAgentToolEvent, 'domain' | 'operation' | 'readOnly' | 'progressKey' | 'healKey'> & {
  category: SuperAgentToolCategory;
  label: string;
  summary?: string;
}) | undefined {
  if (normalized === 'opendesign_web_search') {
    const single = typeof args.query === 'string' && args.query.trim() ? args.query.trim() : undefined;
    const rawList = Array.isArray(args.queries)
      ? args.queries.filter((q): q is string => typeof q === 'string' && q.trim().length > 0).map(q => q.trim())
      : [];
    const merged = single
      ? [single, ...rawList.filter(q => q.toLowerCase() !== single.toLowerCase())]
      : rawList;
    const firstQuery = merged[0];
    const summary = merged.length > 1 && firstQuery
      ? `${firstQuery} (+${merged.length - 1})`
      : firstQuery;
    return { ...semantics, category: 'web', label, ...(summary ? { summary } : {}) };
  }
  if (normalized === 'opendesign_image_search') {
    const slots = Array.isArray(args.slots) ? args.slots : [];
    const firstSlot = slots[0] && typeof slots[0] === 'object' ? (slots[0] as Record<string, unknown>) : undefined;
    const firstQuery = typeof firstSlot?.query === 'string' && firstSlot.query.trim() ? firstSlot.query.trim() : undefined;
    const summary = slots.length > 1 && firstQuery
      ? `${firstQuery} (+${slots.length - 1})`
      : firstQuery ?? (slots.length > 0 ? `${slots.length} slots` : undefined);
    return { ...semantics, category: 'search', label, ...(summary ? { summary } : {}) };
  }
  if (normalized === 'opendesign_image_import') {
    const items = Array.isArray(args.items) ? args.items : [];
    const firstItem = items[0] && typeof items[0] === 'object' ? (items[0] as Record<string, unknown>) : undefined;
    const firstTarget = (typeof firstItem?.filename === 'string' && firstItem.filename.trim())
      || (typeof firstItem?.slot_id === 'string' && firstItem.slot_id.trim())
      || undefined;
    const summary = items.length === 1
      ? firstTarget
      : items.length > 1
        ? `${items.length} assets`
        : undefined;
    return { ...semantics, category: 'file_write', label, ...(summary ? { summary } : {}) };
  }
  return undefined;
}
