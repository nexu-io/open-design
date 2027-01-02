import { createHash, randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { extname } from 'node:path';
import type { Readable } from 'node:stream';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import type { TvProjectAspectRatio } from '../../../../../../packages/opentv-contracts/canvas-nodes.ts';
import { BUILTIN_WORKFLOW_TEMPLATES } from '../../../../../../packages/opentv-shared/builtin-workflow-templates.ts';
import type { WorkspaceActor } from '../../../../../../packages/opentv-shared/cloud-contracts.ts';
import { isTemplateMedia } from '../../../../../../packages/opentv-shared/media-refs.ts';
import { voiceOptionId } from '../../../../../../packages/opentv-shared/speech-selection.ts';
import {
  adaptCanvasNodesForCloud,
  adaptWorkflowTemplateForCloud,
  type CloudCatalogModelEntry,
  type Media,
} from '../../pilot/media.ts';
import {
  DEFAULT_PRISM_OPENTV_RESOURCE_ID as resource, OPENTV_PRISM_PUBLIC_ORIGIN,
  mapPrismPublicationToTemplates, parsePrismTemplatePublication, prismChannelBaseUrl,
} from '../../../../../../packages/opentv-shared/prism-templates.ts';
import type { AssetRef, CanvasDocument, CanvasNode, WorkflowTemplate } from '../../../../../../packages/opentv-shared/types.ts';
import { archiveEntries, isSafeArchiveRelativePath, readDocument, withArchive } from '../../../projects/archive-reader.ts';
import { ArchiveTooLarge, receiveArchive } from '../../../projects/archive-upload.ts';
import { blobKey, type Storage } from '../../storage/index.ts';
import { trackOpenTvWorkCreated } from '../../tracking-v2.ts';
import { stores } from '../assets/media.ts';
import {
  cloneCustomTemplateGraph,
  copyCustomTemplateProjectAssets,
  getWorkspaceCustomTemplate,
  listWorkspaceCustomTemplates,
  type WorkspaceCustomTemplate,
} from '../templates/index.ts';
import { body, name, router, transaction, tvProjectReadableSql } from './common.ts';
import { canvasFields } from './canvases.ts';
import { createTemplatePreviewService } from './template-preview.ts';

export const projectFields =
  'project_id AS id, title, title AS name, visibility, owner_member_id AS "ownerMemberId", owner_display_name AS "ownerName", owner_avatar_url AS "ownerAvatarUrl", created_at AS "createdAt", active_canvas_id AS "activeCanvasId", aspect_ratio AS "aspectRatio", kind';

const MAX_TEMPLATE_BUNDLE_BYTES = 128 * 1024 * 1024;
const MAX_IMPORT_ARCHIVE_BYTES = 64 * 1024 * 1024;
const MAX_IMPORT_UNCOMPRESSED_BYTES = 128 * 1024 * 1024;
const MAX_IMPORT_ENTRIES = 500;
const MAX_BUNDLE_ASSET_BYTES = 64 * 1024 * 1024;

class ArchiveSizeLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArchiveSizeLimitError';
  }
}

const assetMimeByExt: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg',
  '.srt': 'text/plain', '.vtt': 'text/vtt', '.glb': 'model/gltf-binary', '.json': 'application/json',
};

export interface ExtractedBundleCanvas {
  name: string;
  nodes: CanvasNode[];
  edges: unknown[];
  viewport?: unknown;
  consistencyLock?: unknown;
}

export interface ExtractedBundleAsset {
  relativePath: string;
  bytes: Buffer;
  sha256: string;
  contentType?: string;
}

export interface ExtractedBundleRemoteAsset {
  relativePath: string;
  url: string;
}

export interface ExtractedBundle {
  projectName?: string;
  canvases: ExtractedBundleCanvas[];
  assets: ExtractedBundleAsset[];
  remoteAssets: ExtractedBundleRemoteAsset[];
}

function splitPositions(nodes: CanvasNode[]) {
  const positions: Record<string, { x: number; y: number }> = {};
  const stripped = nodes.map(node => {
    if (node.position && Number.isFinite(node.position.x) && Number.isFinite(node.position.y)) {
      positions[node.id] = { x: node.position.x, y: node.position.y };
    }
    const { position: _pos, ...rest } = node;
    const data = { ...rest.data };
    delete data.lastJobId;
    delete data.errorMessage;
    delete data.uploadState;
    return { ...rest, data };
  });
  return { nodes: stripped, positions };
}

async function downloadBundle(
  template: WorkflowTemplate,
  request: typeof fetch,
): Promise<Buffer | undefined> {
  if (!template.bundleUrl) return undefined;
  const response = await request(template.bundleUrl, {
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok || !response.body) {
    throw new Error(`Template bundle unavailable (${response.status})`);
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.byteLength;
    if (total > MAX_TEMPLATE_BUNDLE_BYTES) throw new Error('Template bundle exceeds size limit');
    chunks.push(Buffer.from(chunk));
  }
  const bytes = Buffer.concat(chunks);
  if (template.bundleSha256) {
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== template.bundleSha256.toLowerCase()) {
      throw new Error('Template bundle checksum mismatch');
    }
  }
  return bytes;
}

function sanitizeUntrustedAssetRefs(
  refs: unknown,
  bundledPaths: ReadonlySet<string>,
  remoteMap: Map<string, string>,
): void {
  if (!Array.isArray(refs)) return;
  for (const item of refs) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    delete record.sourceUrl;
    delete record.remoteUrl;
    if (typeof record.relativePath === 'string' && isTemplateMedia(record as unknown as AssetRef)) {
      const rel = record.relativePath.trim();
      const parsed = URL.parse((record.url as string).trim());
      if (parsed && rel.length <= 256 && !rel.includes('\0')) {
        record.url = parsed.href;
        if (!bundledPaths.has(rel) && !remoteMap.has(rel)) {
          remoteMap.set(rel, parsed.href);
        }
        continue;
      }
    }
    delete record.url;
  }
}

function sanitizeUntrustedImportNodes(
  nodes: CanvasNode[],
  bundledPaths: ReadonlySet<string>,
  remoteMap: Map<string, string>,
): void {
  for (const node of nodes) {
    const data = node.data as Record<string, unknown> | undefined;
    if (!data || typeof data !== 'object') continue;
    sanitizeUntrustedAssetRefs(data.inputAssets, bundledPaths, remoteMap);
    sanitizeUntrustedAssetRefs(data.outputAssets, bundledPaths, remoteMap);
    sanitizeUntrustedAssetRefs(data.referenceAssets, bundledPaths, remoteMap);
    if (Array.isArray(data.takeHistory)) {
      for (const take of data.takeHistory) {
        if (take && typeof take === 'object') {
          sanitizeUntrustedAssetRefs((take as Record<string, unknown>).outputAssets, bundledPaths, remoteMap);
        }
      }
    }
    if (Array.isArray(data.takes)) {
      for (const take of data.takes) {
        if (take && typeof take === 'object') {
          sanitizeUntrustedAssetRefs((take as Record<string, unknown>).outputAssets, bundledPaths, remoteMap);
        }
      }
    }
    if (data.stage3d && typeof data.stage3d === 'object') {
      const stage3d = data.stage3d as Record<string, unknown>;
      delete stage3d.modelUrl;
      delete stage3d.previewUrl;
      if (Array.isArray(stage3d.cameras)) {
        for (const cam of stage3d.cameras) {
          if (cam && typeof cam === 'object') {
            delete (cam as Record<string, unknown>).lastCaptureUrl;
          }
        }
      }
    }
    if (data.editorTimeline && typeof data.editorTimeline === 'object') {
      const timeline = data.editorTimeline as Record<string, unknown>;
      if (Array.isArray(timeline.clips)) {
        for (const clip of timeline.clips) {
          if (clip && typeof clip === 'object') {
            delete (clip as Record<string, unknown>).thumbnailUrl;
            delete (clip as Record<string, unknown>).url;
          }
        }
      }
    }
  }
}

async function extractTemplateBundle(
  archiveSource: Buffer | string,
  fallbackName: string,
  limits: { maxUncompressedBytes?: number; maxEntries?: number; allowRemoteAssets?: boolean } = {},
): Promise<ExtractedBundle> {
  const maxUncompressed = limits.maxUncompressedBytes ?? MAX_IMPORT_UNCOMPRESSED_BYTES;
  const maxEntries = limits.maxEntries ?? MAX_IMPORT_ENTRIES;
  const allowRemoteAssets = limits.allowRemoteAssets === true;
  return withArchive(archiveSource, async zip => {
    const fileMap = await archiveEntries(zip);
    if (fileMap.size > maxEntries) {
      throw new ArchiveSizeLimitError(`Archive exceeds maximum entry count (${maxEntries})`);
    }
    let decodedBytes = 0;
    const readBoundedEntry = async (entry: Parameters<typeof readDocument>[1]): Promise<Buffer> => {
      if (entry.uncompressedSize > maxUncompressed || decodedBytes + entry.uncompressedSize > maxUncompressed) {
        throw new ArchiveSizeLimitError(`Archive decoded size exceeds ${maxUncompressed} bytes`);
      }
      const bytes = await readDocument(zip, entry);
      decodedBytes += bytes.length;
      if (decodedBytes > maxUncompressed) {
        throw new ArchiveSizeLimitError(`Archive decoded size exceeds ${maxUncompressed} bytes`);
      }
      return bytes;
    };

    const metaEntry = fileMap.get('project.json');
    if (!metaEntry) throw new Error('Invalid template archive: missing project.json');
    const meta = JSON.parse((await readBoundedEntry(metaEntry)).toString('utf8')) as {
      name?: string;
      canvases?: Array<{ file?: string; name?: string }>;
    };
    const projectName = typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim().slice(0, 256) : undefined;

    const orderedCanvasPaths: string[] = [];
    for (const ref of meta.canvases ?? []) {
      if (ref.file && isSafeArchiveRelativePath(ref.file) && fileMap.has(ref.file)) {
        orderedCanvasPaths.push(ref.file);
      }
    }
    for (const key of fileMap.keys()) {
      if (key.startsWith('canvases/') && key.endsWith('.canvas.json') && !orderedCanvasPaths.includes(key)) {
        orderedCanvasPaths.push(key);
      }
    }

    const canvases: ExtractedBundleCanvas[] = [];
    for (const canvasPath of orderedCanvasPaths) {
      const entry = fileMap.get(canvasPath);
      if (!entry) continue;
      const doc = JSON.parse((await readBoundedEntry(entry)).toString('utf8')) as Partial<CanvasDocument>;
      canvases.push({
        name: (typeof doc.name === 'string' && doc.name.trim()) ? doc.name.trim() : fallbackName,
        nodes: Array.isArray(doc.nodes) ? doc.nodes : [],
        edges: Array.isArray(doc.edges) ? doc.edges : [],
        ...(doc.viewport ? { viewport: doc.viewport } : {}),
        ...(doc.consistencyLock ? { consistencyLock: doc.consistencyLock } : {}),
      });
    }

    const assets: ExtractedBundleAsset[] = [];
    const bundledPaths = new Set<string>();
    for (const [relPath, entry] of fileMap) {
      if (!relPath.startsWith('assets/') || !isSafeArchiveRelativePath(relPath)) continue;
      if (entry.uncompressedSize > MAX_BUNDLE_ASSET_BYTES) continue;
      const bytes = await readBoundedEntry(entry);
      if (!bytes.length) continue;
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      bundledPaths.add(relPath);
      assets.push({
        relativePath: relPath,
        bytes,
        sha256,
        contentType: assetMimeByExt[extname(relPath).toLowerCase()],
      });
    }

    const remoteMap = new Map<string, string>();
    const collectRemote = (refs?: Array<{ relativePath?: string; url?: string; sourceUrl?: string }>) => {
      for (const ref of refs ?? []) {
        const rel = ref.relativePath?.trim();
        const rawUrl = (ref.url || ref.sourceUrl)?.trim();
        if (!rel || !rawUrl || bundledPaths.has(rel) || remoteMap.has(rel)) continue;
        if (rel.length > 256 || rel.includes('\0')) continue;
        const parsed = URL.parse(rawUrl);
        if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password) continue;
        remoteMap.set(rel, parsed.href);
      }
    };
    if (allowRemoteAssets) {
      for (const doc of canvases) {
        for (const node of doc.nodes) {
          collectRemote(node.data?.inputAssets);
          collectRemote(node.data?.outputAssets);
          for (const take of node.data?.takeHistory ?? []) {
            collectRemote(take.outputAssets);
          }
        }
      }
    } else {
      // Untrusted user `.opentv.zip` imports may preserve only allowlisted template media
      // (`isTemplateMedia` placeholders under `remote/...`) and must strip all other external URLs.
      for (const doc of canvases) {
        sanitizeUntrustedImportNodes(doc.nodes, bundledPaths, remoteMap);
      }
    }
    const remoteAssets = [...remoteMap.entries()].map(([relativePath, url]) => ({ relativePath, url }));

    return { ...(projectName ? { projectName } : {}), canvases, assets, remoteAssets };
  });
}

async function uploadBundleBlobs(store: Storage, workspace: string, assets: ExtractedBundleAsset[]) {
  const seen = new Set<string>();
  const unique = assets.filter(asset => {
    if (seen.has(asset.sha256)) return false;
    seen.add(asset.sha256);
    return true;
  });
  // Upload deduplicated media blobs in small batches before starting the PG transaction.
  for (let i = 0; i < unique.length; i += 6) {
    await Promise.all(unique.slice(i, i + 6).map(async asset => {
      const key = blobKey(workspace, asset.sha256);
      if (!await store.exists(key)) {
        await store.put(key, asset.bytes, asset.contentType);
      }
    }));
  }
}

export interface CloudProjectMetadataInit {
  aspectRatio?: TvProjectAspectRatio;
  kind?: string;
  activeCanvasId?: string;
  workspaceType?: 'personal' | 'team';
  ownerDisplayName?: string | null;
  ownerAvatarUrl?: string | null;
}

export async function createProject(
  client: PoolClient,
  workspace: string,
  member: string,
  title: string,
  options?: CloudProjectMetadataInit | 'personal' | 'team',
) {
  const metadata: CloudProjectMetadataInit =
    typeof options === 'string' ? { workspaceType: options } : (options ?? {});
  const visibility = metadata.workspaceType === 'personal' ? 'private' : 'team';
  const { rows } = await client.query(
    `INSERT INTO tv_projects(workspace_id, project_id, owner_member_id, title, aspect_ratio, kind, active_canvas_id, visibility, owner_display_name, owner_avatar_url)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING ${projectFields}`,
    [
      workspace,
      randomUUID(),
      member,
      title,
      metadata.aspectRatio ?? null,
      metadata.kind ?? null,
      metadata.activeCanvasId ?? null,
      visibility,
      metadata.ownerDisplayName ?? null,
      metadata.ownerAvatarUrl ?? null,
    ],
  );
  return rows[0];
}

export const INITIAL_BRIEF_NODE_ID = 'node-initial-prompt';

export function buildInitialBriefNode(initialPrompt: string, label?: string) {
  return {
    id: INITIAL_BRIEF_NODE_ID,
    type: 'text' as const,
    position: { x: 160, y: 160 },
    data: {
      label: label?.trim() || 'Initial Brief',
      prompt: initialPrompt.trim(),
    },
  };
}

export async function createCanvas(
  client: PoolClient,
  workspace: string,
  project: string,
  template?: WorkflowTemplate,
  extracted?: ExtractedBundle,
  options?: {
    aspectRatio?: TvProjectAspectRatio;
    kind?: string;
    initialPrompt?: string;
    initialBriefLabel?: string;
  },
) {
  if (extracted && extracted.canvases.length > 0) {
    const persistedAssets: Array<{ assetId: string; kind: string }> = [];
    for (const asset of extracted.assets) {
      await client.query(
        `INSERT INTO tv_workspace_blobs(workspace_id, sha256, s3_key, size_bytes)
         VALUES ($1, $2, $3, $4) ON CONFLICT (workspace_id, sha256) DO NOTHING`,
        [workspace, asset.sha256, blobKey(workspace, asset.sha256), asset.bytes.length],
      );
      await client.query(
        `INSERT INTO tv_project_assets(workspace_id, project_id, asset_id, blob_sha256)
         VALUES ($1, $2, $3, $4) ON CONFLICT (workspace_id, project_id, asset_id) DO NOTHING`,
        [workspace, project, asset.relativePath, asset.sha256],
      );
      persistedAssets.push({ assetId: asset.relativePath, kind: 'media' });
    }
    for (const remote of extracted.remoteAssets) {
      await client.query(
        `INSERT INTO tv_project_assets(workspace_id, project_id, asset_id, remote_cdn_url)
         VALUES ($1, $2, $3, $4) ON CONFLICT (workspace_id, project_id, asset_id) DO NOTHING`,
        [workspace, project, remote.relativePath, remote.url],
      );
      persistedAssets.push({ assetId: remote.relativePath, kind: 'remote' });
    }

    let firstCanvas;
    for (const doc of extracted.canvases) {
      const { nodes, positions } = splitPositions(doc.nodes);
      const graph = {
        name: doc.name,
        nodes,
        edges: doc.edges,
        ...(doc.viewport ? { viewport: doc.viewport } : {}),
        ...(doc.consistencyLock ? { consistencyLock: doc.consistencyLock } : {}),
        ...(template ? { templateId: template.id } : {}),
      };
      const { rows } = await client.query(
        `INSERT INTO tv_canvases(workspace_id, project_id, canvas_id, graph, node_positions)
         VALUES ($1, $2, $3, $4, $5) RETURNING ${canvasFields}`,
        [workspace, project, randomUUID(), graph, positions],
      );
      firstCanvas ??= rows[0];
    }
    if (firstCanvas?.id) {
      await client.query(
        `UPDATE tv_projects SET active_canvas_id = $3 WHERE workspace_id = $1 AND project_id = $2`,
        [workspace, project, firstCanvas.id],
      );
    }
    return { canvas: firstCanvas, assets: persistedAssets };
  }

  const isCustom = template?.source === 'custom';
  const copiedCustomAssets = isCustom
    ? await copyCustomTemplateProjectAssets(
        client,
        workspace,
        project,
        template as WorkspaceCustomTemplate,
        template.nodes,
      )
    : [];
  const remapped = isCustom
    ? cloneCustomTemplateGraph(template, {
        copiedAssetIds: new Set(copiedCustomAssets.map((a) => a.assetId)),
      })
    : undefined;
  const templateNodes = remapped ? remapped.nodes : template?.nodes;
  const templateEdges = remapped ? remapped.edges : template?.edges;
  const trimmedInitialPrompt = options?.initialPrompt?.trim() || '';
  const fallbackTemplatePrompt =
    template && (!templateNodes || templateNodes.length === 0) && typeof template.creationPrompt === 'string'
      ? template.creationPrompt.trim()
      : '';
  const starterNodes =
    templateNodes && templateNodes.length > 0
      ? templateNodes
      : fallbackTemplatePrompt
        ? [buildInitialBriefNode(fallbackTemplatePrompt, template?.name)]
        : !template && trimmedInitialPrompt
          ? [buildInitialBriefNode(trimmedInitialPrompt, options?.initialBriefLabel)]
          : undefined;
  const { nodes, positions } = starterNodes
    ? splitPositions(starterNodes as CanvasNode[])
    : { nodes: [], positions: {} };
  const graph = template
    ? {
        name: template.name,
        ...(template.aspectRatio ? { aspectRatio: template.aspectRatio } : {}),
        nodes,
        edges: templateEdges ?? [],
        templateId: template.id,
      }
    : {
        name: 'Canvas 1',
        ...(options?.aspectRatio ? { aspectRatio: options.aspectRatio } : {}),
        ...(options?.kind ? { projectKind: options.kind } : {}),
        ...(nodes.length > 0 ? { nodes, edges: [] } : {}),
      };
  const { rows } = await client.query(
    `INSERT INTO tv_canvases(workspace_id, project_id, canvas_id, graph, node_positions)
     VALUES ($1, $2, $3, $4, $5) RETURNING ${canvasFields}`,
    [workspace, project, randomUUID(), graph, positions],
  );
  const canvas = rows[0];
  // Only trusted publication URLs survive the shared mapper. Never fetch media in the API
  // when instantiating lightweight CDN-only catalog entries without a zip bundle.
  const assets = [...copiedCustomAssets];
  for (const [kind, url] of Object.entries({
    cover: template?.coverImageUrl, preview: template?.previewVideoUrl, bundle: template?.bundleUrl,
  })) {
    if (!url) continue;
    const assetId = canvas.id + '-' + kind;
    await client.query(`INSERT INTO tv_project_assets(workspace_id, project_id, asset_id, remote_cdn_url)
      VALUES ($1, $2, $3, $4)`, [workspace, project, assetId, url]);
    assets.push({ assetId, kind });
  }
  if (canvas?.id) {
    await client.query(
      `UPDATE tv_projects SET active_canvas_id = $3 WHERE workspace_id = $1 AND project_id = $2`,
      [workspace, project, canvas.id],
    );
  }
  return { canvas, assets };
}

async function publication(request: typeof fetch) {
  const response = await request(prismChannelBaseUrl(OPENTV_PRISM_PUBLIC_ORIGIN, resource) + 'main.json', {
    redirect: 'error', signal: AbortSignal.timeout(10000),
  });
  if (!response.ok || !response.body) throw new Error('Template catalog unavailable');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 16 * 1024 * 1024) throw new Error('Template catalog too large');
    chunks.push(chunk);
  }
  return parsePrismTemplatePublication(JSON.parse(Buffer.concat(chunks).toString()), 'prod', resource);
}

function normalizedBuiltinWorkflowTemplates(liveCatalog?: readonly CloudCatalogModelEntry[]): WorkflowTemplate[] {
  return BUILTIN_WORKFLOW_TEMPLATES.map(template => {
    const adapted = adaptWorkflowTemplateForCloud(template, liveCatalog);
    return {
      ...adapted,
      builtin: true,
      source: 'builtin' as const,
      nodeCount: adapted.nodeCount ?? adapted.nodes.length,
      canvasCount: adapted.canvasCount ?? 1,
    };
  });
}

export function mergeBuiltinWithPrismTemplates(
  prismTemplates: readonly WorkflowTemplate[],
  liveCatalog?: readonly CloudCatalogModelEntry[],
): WorkflowTemplate[] {
  const merged: WorkflowTemplate[] = [];
  const seen = new Set<string>();
  for (const item of normalizedBuiltinWorkflowTemplates(liveCatalog)) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  for (const item of prismTemplates) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(adaptWorkflowTemplateForCloud(item, liveCatalog, process.env, { fallbackUnknownModels: true }));
  }
  return merged;
}

export function createCloudTemplateCatalog(request = fetch, cloudMedia?: Pick<Media, 'catalog'>) {
  let cached: ReturnType<typeof publication> | undefined;
  let refreshAt = 0;
  let adaptedCache = new Map<string, WorkflowTemplate[]>();
  const MAX_ADAPTED_VARIANTS = 32;

  return async function catalog(locale?: string, actor?: WorkspaceActor): Promise<WorkflowTemplate[]> {
    if (!cached || Date.now() >= refreshAt) {
      refreshAt = Date.now() + 300000;
      adaptedCache = new Map();
      cached = publication(request).catch(error => {
        cached = undefined;
        adaptedCache = new Map();
        throw error;
      });
    }
    const pubPromise = cached;
    let liveCatalog: CloudCatalogModelEntry[] | undefined;
    const [pubOutcome, catalogOutcome] = await Promise.allSettled([
      pubPromise,
      cloudMedia && actor ? cloudMedia.catalog(actor) : Promise.resolve(undefined),
    ]);
    const prismTemplates =
      pubOutcome.status === 'fulfilled'
        ? mapPrismPublicationToTemplates(pubOutcome.value, locale)
        : [];
    if (catalogOutcome.status === 'fulfilled') {
      liveCatalog = catalogOutcome.value;
    }
    const catalogSig = liveCatalog
      ? liveCatalog
          .map(m => (m.voices?.length
            ? `${m.id}:${m.defaultVoice ?? ''}:${m.voices.map(v => voiceOptionId(v) ?? '').filter(Boolean).join('|')}`
            : m.id))
          .join(',')
      : '';
    const cacheKey = `${locale ?? ''}\0${catalogSig}`;
    const hit = adaptedCache.get(cacheKey);
    if (hit) return hit;

    const merged = mergeBuiltinWithPrismTemplates(prismTemplates, liveCatalog);
    // Only cache when Prism publication actually resolved so transient Prism hiccups can recover.
    if (pubOutcome.status === 'fulfilled') {
      if (adaptedCache.size >= MAX_ADAPTED_VARIANTS) {
        const oldest = adaptedCache.keys().next().value;
        if (oldest !== undefined) adaptedCache.delete(oldest);
      }
      adaptedCache.set(cacheKey, merged);
    }
    return merged;
  };
}

export async function extractCloudTemplateBundle(
  template: WorkflowTemplate,
  fallbackName: string,
  request = fetch,
): Promise<ExtractedBundle | undefined> {
  if (!template.bundleUrl) return undefined;
  const zipBytes = await downloadBundle(template, request);
  if (!zipBytes) return undefined;
  return extractTemplateBundle(zipBytes, fallbackName, { allowRemoteAssets: true });
}

function pickSummaryLocalizations(
  i18n: WorkflowTemplate['i18n'],
  locale: string | undefined,
  stripHeavyFields: boolean,
): WorkflowTemplate['i18n'] {
  if (!i18n) return undefined;
  const entries = Object.entries(i18n);
  if (entries.length === 0) return undefined;

  const picked: Record<string, NonNullable<WorkflowTemplate['i18n']>[string]> = {};
  const addMatching = (target: string) => {
    const lower = target.trim().toLowerCase();
    if (!lower) return false;
    const base = lower.split(/[-_]/)[0] ?? '';
    const match =
      entries.find(([k]) => k.toLowerCase() === lower) ??
      (base ? entries.find(([k]) => k.toLowerCase().split(/[-_]/)[0] === base) : undefined);
    if (!match) return false;
    const value = match[1];
    if (stripHeavyFields) {
      const { creationPrompt: _cp, beats: _b, ...compact } = value;
      picked[match[0]] = compact;
    } else {
      picked[match[0]] = value;
    }
    return true;
  };

  if (locale?.trim()) {
    const matched = addMatching(locale);
    // Keep English fallback only when requested locale is non-Chinese and wasn't directly matched.
    if (!matched && !locale.trim().toLowerCase().startsWith('zh')) {
      addMatching('en-US');
    }
  } else {
    addMatching('zh-CN');
    addMatching('en-US');
  }
  return Object.keys(picked).length > 0 ? picked : undefined;
}

export function summarizeTemplateForList(
  template: WorkflowTemplate,
  locale?: string,
): WorkflowTemplate {
  const nodeCount = template.nodeCount ?? template.nodes.length;
  const hasBundle = Boolean(template.bundleSha256);
  // Only strip creationPrompt/beats on bundled templates (which hydrate lazily from /preview).
  // Non-bundle templates keep localized prompt/beats intact so base-language matches like en-US -> en
  // never fall back to Chinese top-level fields.
  const summaryI18n = pickSummaryLocalizations(template.i18n, locale, hasBundle);
  let models = template.models;
  if (hasBundle && template.nodes.length > 0) {
    const merged = new Set<string>(models ?? []);
    for (const node of template.nodes) {
      const m = (node.data as { model?: unknown } | undefined)?.model;
      if (typeof m === 'string' && m.trim()) merged.add(m.trim());
    }
    if (merged.size > 0) models = [...merged];
  }
  const base: WorkflowTemplate = {
    ...template,
    nodeCount,
    ...(models ? { models } : {}),
    ...(summaryI18n ? { i18n: summaryI18n } : { i18n: undefined }),
    ...(hasBundle ? { nodes: [], edges: [] } : {}),
  };
  if (hasBundle) {
    delete base.creationPrompt;
    delete base.beats;
  }
  return base;
}

export function publicTemplates(db: Pool, request = fetch) {
  const app = router();
  const catalog = createCloudTemplateCatalog(request);
  const previewService = createTemplatePreviewService(db, catalog, request);

  app.get('/', async c => {
    const locale = c.req.query('locale');
    const summaryView = c.req.query('view') === 'summary';
    const published = await catalog(locale);
    const templates = summaryView
      ? published.map(tpl => summarizeTemplateForList(tpl, locale))
      : published;
    c.header('Cache-Control', 'public, max-age=60');
    return c.json({ templates });
  });

  app.get('/:templateId/preview', async c => {
    const templateId = c.req.param('templateId');
    if (!templateId || templateId.length > 160 || templateId.includes('\0')) {
      return c.json({ error: 'invalid_request' }, 400);
    }
    try {
      const preview = await previewService.getPreview(undefined, templateId, c.req.query('locale'), c.get('publicPagePrefix'));
      if (!preview) return c.json({ error: 'template_not_found' }, 404);
      c.header('Cache-Control', 'public, max-age=300');
      return c.json(preview);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'template_preview_unavailable';
      return c.json({ error: 'template_preview_unavailable', message: msg }, 502);
    }
  });

  app.get('/:templateId/preview-asset', async c => {
    const templateId = c.req.param('templateId');
    const relPath = c.req.query('path') ?? '';
    if (!templateId || templateId.length > 160 || templateId.includes('\0')) {
      return c.json({ error: 'invalid_request' }, 400);
    }
    try {
      const result = await previewService.getPreviewAsset(undefined, templateId, relPath, c.req.query('locale'));
      if (result.status !== 200) {
        return c.json({ error: result.status === 400 ? 'invalid_asset_path' : 'asset_not_found' }, result.status);
      }
      c.header('Content-Type', result.contentType);
      c.header('X-Content-Type-Options', 'nosniff');
      c.header('Cache-Control', 'public, max-age=600');
      return c.body(new Uint8Array(result.bytes), 200);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'template_asset_unavailable';
      return c.json({ error: 'template_asset_unavailable', message: msg }, 502);
    }
  });

  return app;
}

export function templates(db: Pool, request = fetch, cloudMedia?: Pick<Media, 'catalog'>) {
  const app = router();
  const catalog = createCloudTemplateCatalog(request, cloudMedia);
  const previewService = createTemplatePreviewService(db, catalog, request, cloudMedia);

  app.post('/import', async c => {
    const actor = c.get('actor');
    if (!actor.writable) return c.json({ error: 'read_only' }, 403);
    const incoming = (c.env as { incoming?: Readable } | undefined)?.incoming;
    let received: Awaited<ReturnType<typeof receiveArchive>>;
    try {
      received = await receiveArchive(c.req.raw, MAX_IMPORT_ARCHIVE_BYTES, incoming);
    } catch (err) {
      if (err instanceof ArchiveTooLarge) {
        return c.json({ error: 'archive_too_large' }, 413);
      }
      const message = err instanceof Error ? err.message : 'invalid_archive';
      return c.json({ error: 'empty_archive', message }, 400);
    }
    try {
      const info = await stat(received.file);
      if (!info.size) {
        return c.json({ error: 'empty_archive' }, 400);
      }
      const queryName = c.req.query('name')?.trim() || received.name;
      const parsedName = queryName ? name.parse(queryName) : undefined;
      let extracted: ExtractedBundle;
      try {
        extracted = await extractTemplateBundle(received.file, parsedName ?? 'Imported TV Project');
      } catch (err) {
        if (err instanceof ArchiveSizeLimitError) {
          return c.json({ error: 'archive_too_large', message: err.message }, 413);
        }
        const message = err instanceof Error ? err.message : 'invalid_archive';
        return c.json({ error: 'invalid_archive', message }, 400);
      }
      if (!extracted.canvases.length) {
        return c.json({ error: 'invalid_archive', message: 'Archive contains no canvas documents' }, 400);
      }
      const { workspaceId, memberId, workspaceType } = actor;
      let liveCatalog: CloudCatalogModelEntry[] | undefined;
      if (cloudMedia) {
        try {
          liveCatalog = await cloudMedia.catalog(actor);
        } catch {
          // fail-open: fall back to deterministic cloud model mappings when live catalog is unavailable
          liveCatalog = undefined;
        }
      }
      extracted = {
        ...extracted,
        canvases: extracted.canvases.map((doc) => ({
          ...doc,
          nodes: adaptCanvasNodesForCloud(doc.nodes, liveCatalog, process.env, { fallbackUnknownModels: true }),
        })),
      };
      const store = stores.get(db);
      if (extracted.assets.length > 0) {
        if (!store) return c.json({ error: 'storage_unavailable' }, 503);
        await uploadBundleBlobs(store, workspaceId, extracted.assets);
      }
      const title = parsedName ?? extracted.projectName ?? 'Imported TV Project';
      const imported = await transaction(db, async client => {
        const project = await createProject(client, workspaceId, memberId, title, {
          workspaceType,
          ownerDisplayName: actor.displayName ?? null,
          ownerAvatarUrl: actor.avatarUrl ?? null,
        });
        return { project, ...await createCanvas(client, workspaceId, project.id, undefined, extracted) };
      });
      trackOpenTvWorkCreated(
        {
          accountId: actor.appUserId || actor.memberId,
          workspaceId: actor.workspaceId,
          workspaceType: actor.workspaceType,
        },
        {
          workId: imported.project.id,
          createMode: 'import',
          caller: 'user',
        },
      );
      return c.json(imported, 201);
    } finally {
      await received.dispose();
    }
  });

  app.get('/templates', async c => {
    const actor = c.get('actor');
    const locale = c.req.query('locale');
    const summaryView = c.req.query('view') === 'summary';
    const [custom, published] = await Promise.all([
      listWorkspaceCustomTemplates(db, actor.workspaceId),
      catalog(locale, actor),
    ]);
    const seen = new Set(custom.map(t => t.id));
    const combined = [...custom, ...published.filter(t => !seen.has(t.id))];
    const templates = summaryView
      ? combined.map(tpl => summarizeTemplateForList(tpl, locale))
      : combined;
    return c.json({ templates });
  });
  app.get('/templates/:templateId/preview', async c => {
    const actor = c.get('actor');
    const templateId = c.req.param('templateId');
    if (!templateId || templateId.length > 160 || templateId.includes('\0')) {
      return c.json({ error: 'invalid_request' }, 400);
    }
    try {
      const preview = await previewService.getPreview(actor, templateId, c.req.query('locale'), c.get('publicPagePrefix'));
      if (!preview) return c.json({ error: 'template_not_found' }, 404);
      c.header('Cache-Control', 'private, max-age=300');
      return c.json(preview);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'template_preview_unavailable';
      return c.json({ error: 'template_preview_unavailable', message: msg }, 502);
    }
  });
  app.get('/templates/:templateId/preview-asset', async c => {
    const actor = c.get('actor');
    const templateId = c.req.param('templateId');
    const relPath = c.req.query('path') ?? '';
    if (!templateId || templateId.length > 160 || templateId.includes('\0')) {
      return c.json({ error: 'invalid_request' }, 400);
    }
    try {
      const result = await previewService.getPreviewAsset(actor, templateId, relPath, c.req.query('locale'));
      if (result.status !== 200) {
        return c.json({ error: result.status === 400 ? 'invalid_asset_path' : 'asset_not_found' }, result.status);
      }
      c.header('Content-Type', result.contentType);
      c.header('X-Content-Type-Options', 'nosniff');
      c.header('Cache-Control', 'private, max-age=600');
      return c.body(new Uint8Array(result.bytes), 200);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'template_asset_unavailable';
      return c.json({ error: 'template_asset_unavailable', message: msg }, 502);
    }
  });
  app.on('POST', ['/from-template', '/:project/canvases/from-template'], async c => {
    const input = await body(c, z.object({ templateId: name, name: name.optional(), locale: name.optional() }));
    const actor = c.get('actor');
    const { workspaceId, memberId, workspaceType, writable } = actor;
    if (!writable) return c.json({ error: 'read_only' }, 403);
    const wsType = workspaceType ?? 'personal';
    const id = c.req.param('project');
    if (id) {
      const precheck = await db.query<{ owner_member_id: string }>(
        `SELECT owner_member_id FROM tv_projects
        WHERE workspace_id = $1 AND project_id = $2
          AND ${tvProjectReadableSql('', '$3', '$4')}`,
        [workspaceId, id, wsType, memberId],
      );
      if (!precheck.rows.length) return c.notFound();
      if (wsType === 'team' && precheck.rows[0].owner_member_id !== memberId) {
        return c.json({ error: 'forbidden' }, 403);
      }
    }
    const customTemplate = await getWorkspaceCustomTemplate(db, workspaceId, input.templateId);
    const template = customTemplate ?? (await catalog(input.locale, actor)).find(t => t.id === input.templateId);
    if (!template) return c.notFound();

    const store = stores.get(db);
    let extracted: ExtractedBundle | undefined;
    if (template.bundleUrl && store) {
      const zipBytes = await downloadBundle(template, request);
      if (zipBytes) {
        let liveCatalog: CloudCatalogModelEntry[] | undefined;
        if (cloudMedia) {
          try {
            liveCatalog = await cloudMedia.catalog(actor);
          } catch {
            liveCatalog = undefined;
          }
        }
        const rawExtracted = await extractTemplateBundle(zipBytes, input.name ?? template.name, { allowRemoteAssets: true });
        extracted = {
          ...rawExtracted,
          canvases: rawExtracted.canvases.map((doc) => ({
            ...doc,
            nodes: adaptCanvasNodesForCloud(doc.nodes, liveCatalog, process.env, { fallbackUnknownModels: true }),
          })),
        };
        await uploadBundleBlobs(store, workspaceId, extracted.assets);
      }
    }

    const outcome = await transaction(db, async client => {
      const templateRatio =
        template.aspectRatio && ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9'].includes(template.aspectRatio)
          ? (template.aspectRatio as TvProjectAspectRatio)
          : undefined;
      const project = id
        ? (await client.query(`SELECT ${projectFields} FROM tv_projects
            WHERE workspace_id = $1 AND project_id = $2
              AND ${tvProjectReadableSql('', '$3', '$4')}
            FOR KEY SHARE`, [workspaceId, id, wsType, memberId])).rows[0]
        : await createProject(client, workspaceId, memberId, input.name ?? template.name, {
            aspectRatio: templateRatio,
            workspaceType,
            ownerDisplayName: actor.displayName ?? null,
            ownerAvatarUrl: actor.avatarUrl ?? null,
          });
      if (!project) return { status: 404 as const };
      if (id && wsType === 'team' && project.ownerMemberId !== memberId) {
        return { status: 403 as const };
      }
      const created = await createCanvas(client, workspaceId, project.id, template, extracted);
      return {
        status: 201 as const,
        body: {
          project: {
            ...project,
            ...(created.canvas?.id ? { activeCanvasId: created.canvas.id } : {}),
          },
          ...created,
        },
      };
    });
    if (outcome.status === 404) return c.notFound();
    if (outcome.status === 403) return c.json({ error: 'forbidden' }, 403);
    if (!id) {
      trackOpenTvWorkCreated(
        {
          accountId: actor.appUserId || actor.memberId,
          workspaceId: actor.workspaceId,
          workspaceType: actor.workspaceType,
        },
        {
          workId: outcome.body.project.id,
          createMode: 'template',
          templateId: template.id,
          caller: 'user',
        },
      );
    }
    return c.json(outcome.body, 201);
  });
  return app;
}
