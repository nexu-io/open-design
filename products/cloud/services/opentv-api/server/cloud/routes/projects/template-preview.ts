import type { Pool } from 'pg';
import { cloudPrefix, type WorkspaceActor } from '../../../../../../packages/opentv-shared/cloud-contracts.ts';
import type {
  AssetRef,
  CanvasEdge,
  CanvasNode,
  CanvasViewport,
  ConsistencyLock,
  TemplatePreviewCanvas,
  TemplatePreviewResponse,
  WorkflowTemplate,
} from '../../../../../../packages/opentv-shared/types.ts';
import { isSafeArchiveRelativePath } from '../../../projects/archive-reader.ts';
import { adaptCanvasNodesForCloud, type CloudCatalogModelEntry, type Media } from '../../pilot/media.ts';
import { blobKey } from '../../storage/index.ts';
import { stores } from '../assets/media.ts';
import { getWorkspaceCustomTemplate, type WorkspaceCustomTemplate } from '../templates/index.ts';
import { tvProjectReadableSql } from './common.ts';
import {
  buildInitialBriefNode,
  extractCloudTemplateBundle,
  type ExtractedBundle,
} from './templates.ts';

const PREVIEW_BUNDLE_CACHE_MAX_ENTRIES = 24;
const PREVIEW_BUNDLE_CACHE_TTL_MS = 10 * 60 * 1000;

const SAFE_PREVIEW_ASSET_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'audio/mpeg',
  'audio/wav',
  'audio/mp4',
  'audio/ogg',
  'model/gltf-binary',
  'application/json',
  'text/plain',
  'text/vtt',
]);

interface CachedBundleEntry {
  expiresAt: number;
  promise: Promise<ExtractedBundle | undefined>;
}

function safeHttpsUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 4096) return undefined;
  const parsed = URL.parse(trimmed);
  if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
  return parsed.href;
}

function previewAssetEndpointUrl(templateId: string, relativePath: string, workspaceId?: string): string {
  if (!workspaceId) {
    return (
      `${cloudPrefix}/public/templates/${encodeURIComponent(templateId)}/preview-asset` +
      `?path=${encodeURIComponent(relativePath)}`
    );
  }
  return (
    `${cloudPrefix}/projects/templates/${encodeURIComponent(templateId)}/preview-asset` +
    `?path=${encodeURIComponent(relativePath)}&workspaceId=${encodeURIComponent(workspaceId)}`
  );
}

function sanitizeAssetRefForPreview(
  ref: AssetRef,
  resolveUrl: (ref: AssetRef) => string | undefined,
): AssetRef {
  const resolved = resolveUrl(ref);
  const { filePath: _fp, ...rest } = ref as AssetRef & { filePath?: unknown };
  return {
    ...rest,
    ...(resolved ? { url: resolved } : {}),
  };
}

function sanitizeNodesForPreview(
  nodes: readonly CanvasNode[],
  resolveUrl: (ref: AssetRef) => string | undefined,
): CanvasNode[] {
  return nodes.map((node, index) => {
    const position =
      node.position && Number.isFinite(node.position.x) && Number.isFinite(node.position.y)
        ? { x: node.position.x, y: node.position.y }
        : { x: 80 + (index % 4) * 380, y: 80 + Math.floor(index / 4) * 320 };
    const rawData = { ...(node.data ?? {}) };
    delete rawData.lastJobId;
    delete rawData.errorMessage;
    delete rawData.uploadState;

    const mapRefs = (refs?: AssetRef[]) =>
      Array.isArray(refs) ? refs.map((ref) => sanitizeAssetRefForPreview(ref, resolveUrl)) : undefined;

    const inputAssets = mapRefs(rawData.inputAssets);
    const outputAssets = mapRefs(rawData.outputAssets);
    const takeHistory = Array.isArray(rawData.takeHistory)
      ? rawData.takeHistory.map((take) => ({
          ...take,
          ...(Array.isArray(take.outputAssets)
            ? { outputAssets: take.outputAssets.map((ref) => sanitizeAssetRefForPreview(ref, resolveUrl)) }
            : {}),
        }))
      : undefined;

    return {
      ...node,
      position,
      data: {
        ...rawData,
        ...(inputAssets ? { inputAssets } : {}),
        ...(outputAssets ? { outputAssets } : {}),
        ...(takeHistory ? { takeHistory } : {}),
      },
    };
  });
}

async function resolveCustomTemplateAssetUrls(
  db: Pool,
  actor: WorkspaceActor,
  template: WorkspaceCustomTemplate,
  nodes: readonly CanvasNode[],
): Promise<Map<string, string>> {
  const resolved = new Map<string, string>();
  const candidates: Array<{ projectId: string; assetId: string; key: string }> = [];
  const seen = new Set<string>();

  const collect = (refs?: AssetRef[]) => {
    for (const ref of refs ?? []) {
      const assetId = ref.relativePath?.trim();
      const projectId = (ref.sourceProjectId ?? template.sourceProjectId)?.trim();
      if (!assetId || !projectId) continue;
      const key = `${projectId}\0${assetId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push({ projectId, assetId, key });
    }
  };
  for (const node of nodes) {
    collect(node.data?.inputAssets);
    collect(node.data?.outputAssets);
    for (const take of node.data?.takeHistory ?? []) {
      collect(take.outputAssets);
    }
  }
  if (!candidates.length) return resolved;

  const projectIds = [...new Set(candidates.map((c) => c.projectId))];
  const assetIds = [...new Set(candidates.map((c) => c.assetId))];
  const wsType = actor.workspaceType ?? 'personal';
  const { rows } = await db.query<{
    project_id: string;
    asset_id: string;
    blob_sha256: string | null;
    remote_cdn_url: string | null;
  }>(
    `SELECT a.project_id, a.asset_id, a.blob_sha256, a.remote_cdn_url
     FROM tv_project_assets a
     JOIN tv_projects p ON p.workspace_id = a.workspace_id AND p.project_id = a.project_id
     WHERE a.workspace_id = $1
       AND a.project_id = ANY($2::text[])
       AND a.asset_id = ANY($3::text[])
       AND ${tvProjectReadableSql('p.', '$4', '$5')}`,
    [actor.workspaceId, projectIds, assetIds, wsType, actor.memberId],
  );

  const store = stores.get(db);
  await Promise.all(
    rows.map(async (row) => {
      const key = `${row.project_id}\0${row.asset_id}`;
      const remote = safeHttpsUrl(row.remote_cdn_url);
      if (remote) {
        resolved.set(key, remote);
        return;
      }
      if (row.blob_sha256 && store) {
        try {
          const signed = await store.signGet(blobKey(actor.workspaceId, row.blob_sha256));
          resolved.set(key, signed);
        } catch {
          // fail-open: omit broken signed URL rather than failing whole preview
        }
      }
    }),
  );
  return resolved;
}

export function createTemplatePreviewService(
  db: Pool,
  catalog: (locale?: string, actor?: WorkspaceActor) => Promise<WorkflowTemplate[]>,
  request: typeof fetch = fetch,
  cloudMedia?: Pick<Media, 'catalog'>,
) {
  const bundleCache = new Map<string, CachedBundleEntry>();

  function getCachedBundle(template: WorkflowTemplate): Promise<ExtractedBundle | undefined> {
    if (!template.bundleUrl) return Promise.resolve(undefined);
    const cacheKey = `${template.id}:${template.bundleSha256 ?? template.bundleUrl}`;
    const now = Date.now();
    const hit = bundleCache.get(cacheKey);
    if (hit && hit.expiresAt > now) {
      // Refresh LRU recency.
      bundleCache.delete(cacheKey);
      bundleCache.set(cacheKey, hit);
      return hit.promise;
    }
    if (bundleCache.size >= PREVIEW_BUNDLE_CACHE_MAX_ENTRIES) {
      const oldestKey = bundleCache.keys().next().value;
      if (oldestKey !== undefined) bundleCache.delete(oldestKey);
    }
    const promise = extractCloudTemplateBundle(template, template.name, request).catch((err) => {
      bundleCache.delete(cacheKey);
      throw err;
    });
    bundleCache.set(cacheKey, {
      expiresAt: now + PREVIEW_BUNDLE_CACHE_TTL_MS,
      promise,
    });
    return promise;
  }

  async function resolveTemplate(
    actor: WorkspaceActor | undefined,
    templateId: string,
    locale?: string,
  ): Promise<WorkflowTemplate | undefined> {
    if (actor) {
      const custom = await getWorkspaceCustomTemplate(db, actor.workspaceId, templateId);
      if (custom) return custom;
    }
    const list = await catalog(locale, actor);
    return list.find((item) => item.id === templateId);
  }

  return {
    /**
     * Read-only template canvas preview (OPEND-8410).
     * Never writes to tv_projects, tv_canvases, tv_project_assets, or object storage.
     */
    async getPreview(
      actor: WorkspaceActor | undefined,
      templateId: string,
      locale?: string,
      prefix = '',
    ): Promise<TemplatePreviewResponse | null> {
      const template = await resolveTemplate(actor, templateId, locale);
      if (!template) return null;

      let liveCatalog: CloudCatalogModelEntry[] | undefined;
      if (cloudMedia && actor) {
        try {
          liveCatalog = await cloudMedia.catalog(actor);
        } catch {
          liveCatalog = undefined;
        }
      }

      let canvases: TemplatePreviewCanvas[] = [];

      if (template.bundleUrl) {
        const extracted = await getCachedBundle(template);
        if (extracted && extracted.canvases.length > 0) {
          const bundledPaths = new Set(extracted.assets.map((asset) => asset.relativePath));
          const remoteByRel = new Map(extracted.remoteAssets.map((r) => [r.relativePath, r.url]));
          const resolveBundleRefUrl = (ref: AssetRef): string | undefined => {
            const direct = safeHttpsUrl(ref.url) ?? safeHttpsUrl((ref as AssetRef & { sourceUrl?: unknown }).sourceUrl);
            if (direct) return direct;
            const rel = ref.relativePath?.trim();
            if (!rel) return undefined;
            if (remoteByRel.has(rel)) return remoteByRel.get(rel);
            if (bundledPaths.has(rel)) return prefix + previewAssetEndpointUrl(template.id, rel, actor?.workspaceId);
            return undefined;
          };

          canvases = extracted.canvases.map((doc, idx) => {
            const adaptedNodes = adaptCanvasNodesForCloud(doc.nodes, liveCatalog, process.env, {
              fallbackUnknownModels: true,
            });
            return {
              id: `preview-canvas-${idx + 1}`,
              name: doc.name || `${template.name} #${idx + 1}`,
              nodes: sanitizeNodesForPreview(adaptedNodes, resolveBundleRefUrl),
              edges: Array.isArray(doc.edges) ? (doc.edges as CanvasEdge[]) : [],
              ...(doc.viewport ? { viewport: doc.viewport as CanvasViewport } : {}),
              ...(doc.consistencyLock ? { consistencyLock: doc.consistencyLock as ConsistencyLock } : {}),
            };
          });
        }
      }

      if (canvases.length === 0) {
        const rawNodes: CanvasNode[] =
          template.nodes.length > 0
            ? template.nodes
            : typeof template.creationPrompt === 'string' && template.creationPrompt.trim()
              ? [buildInitialBriefNode(template.creationPrompt, template.name) as CanvasNode]
              : [];
        const adaptedNodes = adaptCanvasNodesForCloud(rawNodes, liveCatalog, process.env, {
          fallbackUnknownModels: true,
        });

        let customAssetUrls: Map<string, string> | undefined;
        if (actor && template.source === 'custom' && adaptedNodes.length > 0) {
          customAssetUrls = await resolveCustomTemplateAssetUrls(
            db,
            actor,
            template as WorkspaceCustomTemplate,
            adaptedNodes,
          );
        }

        const resolveInlineRefUrl = (ref: AssetRef): string | undefined => {
          const direct = safeHttpsUrl(ref.url) ?? safeHttpsUrl((ref as AssetRef & { sourceUrl?: unknown }).sourceUrl);
          if (direct) return direct;
          if (customAssetUrls && ref.relativePath) {
            const proj = (ref.sourceProjectId ?? (template as WorkspaceCustomTemplate).sourceProjectId)?.trim();
            if (proj) {
              const found = customAssetUrls.get(`${proj}\0${ref.relativePath.trim()}`);
              if (found) return found;
            }
          }
          return undefined;
        };

        canvases = [
          {
            id: 'preview-canvas-1',
            name: template.name,
            nodes: sanitizeNodesForPreview(adaptedNodes, resolveInlineRefUrl),
            edges: template.edges ?? [],
          },
        ];
      }

      const totalNodes = canvases.reduce((sum, c) => sum + c.nodes.length, 0);
      return {
        template: {
          id: template.id,
          name: template.name,
          description: template.description,
          category: template.category,
          ...(template.kind ? { kind: template.kind } : {}),
          aspectRatio: template.aspectRatio,
          ...(template.workflowMode ? { workflowMode: template.workflowMode } : {}),
          ...(template.source ? { source: template.source } : {}),
          ...(template.author ? { author: template.author } : {}),
          ...(template.badge ? { badge: template.badge } : {}),
          ...(template.estCost ? { estCost: template.estCost } : {}),
          ...(template.durationLabel ? { durationLabel: template.durationLabel } : {}),
          ...(template.episodesLabel ? { episodesLabel: template.episodesLabel } : {}),
          ...(template.coverImageUrl ? { coverImageUrl: template.coverImageUrl } : {}),
          ...(template.previewVideoUrl ? { previewVideoUrl: template.previewVideoUrl } : {}),
          ...(template.sourceUrl ? { sourceUrl: template.sourceUrl } : {}),
          ...(template.creationPrompt ? { creationPrompt: template.creationPrompt } : {}),
          ...(template.models?.length ? { models: template.models } : {}),
          tags: template.tags ?? [],
          nodeCount: totalNodes,
          canvasCount: totalNodes > 0 ? canvases.length : 0,
        },
        canvases,
        hasCanvas: totalNodes > 0,
        readOnly: true,
      };
    },

    /**
     * Serves a bundled read-only media asset from a template archive without persisting to S3/DB.
     */
    async getPreviewAsset(
      actor: WorkspaceActor | undefined,
      templateId: string,
      relativePath: string,
      locale?: string,
    ): Promise<{ status: 200; bytes: Buffer; contentType: string } | { status: 400 | 404 }> {
      const normalizedPath = relativePath.trim();
      if (!normalizedPath || !normalizedPath.startsWith('assets/') || !isSafeArchiveRelativePath(normalizedPath)) {
        return { status: 400 };
      }
      const template = await resolveTemplate(actor, templateId, locale);
      if (!template || !template.bundleUrl) return { status: 404 };

      const extracted = await getCachedBundle(template);
      const asset = extracted?.assets.find((item) => item.relativePath === normalizedPath);
      if (!asset) return { status: 404 };

      const contentType =
        asset.contentType && SAFE_PREVIEW_ASSET_MIMES.has(asset.contentType)
          ? asset.contentType
          : 'application/octet-stream';
      return { status: 200, bytes: asset.bytes, contentType };
    },
  };
}
