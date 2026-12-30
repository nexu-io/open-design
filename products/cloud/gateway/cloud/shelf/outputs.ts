/**
 * A conversation's outputs project in Shelf (OPEND-6755).
 *
 * In the cloud the Agent can only save a generated image, sound or video into a project mounted writable into its
 * Pilot session. A conversation without a game or another project the person may write has none, so each such
 * conversation gets its own outputs project, mounted at `/workspace/projects/_outputs/`. What the Agent writes there
 * is shown in the conversation and its file panel, and the media in it are listed in the workspace's library after
 * each turn without being copied.
 *
 * The project is created, or found again, by its create request ID, which Shelf keeps idempotent, and its ID is kept
 * with the conversation (`remote.outputsShelfProjectId`), so its files stay reachable after the conversation takes on
 * a game and the project is no longer mounted.
 */
import { assetMediaUrl } from '../../../shared/asset-library.ts';
import { mediaDisplayName, mediaFallback } from '../../agent-naming.ts';
import { projectMountPath } from '../../../shared/agent-projects.ts';
import { SUPER_AGENT_API, type SuperAgentArtifact, type SuperAgentChat } from '../../../shared/super-agent.ts';
import { listShelfFilesAt, type ShelfClient, type ShelfFileEntry } from './client.ts';
import type { LibraryIndexer, ShelfIndexReceipt } from './library-index.ts';

/** The sandbox name of the outputs project. Project IDs never start with `_`. */
export const OUTPUTS_MOUNT = '_outputs';
const MAX_SYNTHESIZED_OUTPUT_CARDS_PER_TURN = 24;

type OutputMedia = { kind: 'asset-image' | 'asset-video' | 'asset-audio' | 'asset-3d'; mimeType: string };
const OUTPUT_MEDIA_EXTENSIONS: Readonly<Record<string, OutputMedia>> = {
  glb: { kind: 'asset-3d', mimeType: 'model/gltf-binary' },
  png: { kind: 'asset-image', mimeType: 'image/png' },
  jpg: { kind: 'asset-image', mimeType: 'image/jpeg' },
  jpeg: { kind: 'asset-image', mimeType: 'image/jpeg' },
  webp: { kind: 'asset-image', mimeType: 'image/webp' },
  gif: { kind: 'asset-image', mimeType: 'image/gif' },
  mp4: { kind: 'asset-video', mimeType: 'video/mp4' },
  webm: { kind: 'asset-video', mimeType: 'video/webm' },
  mov: { kind: 'asset-video', mimeType: 'video/quicktime' },
  mp3: { kind: 'asset-audio', mimeType: 'audio/mpeg' },
  wav: { kind: 'asset-audio', mimeType: 'audio/wav' },
  m4a: { kind: 'asset-audio', mimeType: 'audio/mp4' },
  ogg: { kind: 'asset-audio', mimeType: 'audio/ogg' },
};

/** The Shelf create request ID of one conversation's outputs project; a retried create never makes two. */
export function chatOutputsProjectRequestId(workspaceKey: string, chatId: string): string {
  return `og-chat-outputs:${workspaceKey}:${chatId}`;
}

/** Creates the conversation's outputs project, or returns the one an earlier call created. */
export async function createChatOutputsProject(client: Pick<ShelfClient, 'createProject'>, workspaceKey: string, chatId: string): Promise<string> {
  const created = await client.createProject({ requestId: chatOutputsProjectRequestId(workspaceKey, chatId), title: 'OpenGame conversation outputs' });
  return created.projectId;
}

/** The conversation's outputs project, when one was created. */
export function chatOutputsShelfProject(chat: Pick<SuperAgentChat, 'remote'> | null | undefined): string | undefined {
  return chat?.remote?.outputsShelfProjectId || undefined;
}

/** Index one coherent snapshot, leaving hidden project files out of the library. */
export async function indexChatOutputs(
  shelf: Pick<ShelfClient, 'list'>,
  projectId: string,
  index: LibraryIndexer,
  committed?: string,
  onListedFiles?: (files: readonly ShelfFileEntry[], revision: string) => void,
  chat?: SuperAgentChat,
): Promise<ShelfIndexReceipt[]> {
  const { revision, files } = await listShelfFilesAt(shelf, projectId, undefined, committed);
  const visible = files.filter(file => !file.path.split('/').some(part => part.startsWith('.')));
  const filesToIndex = chat ? namedOutputFiles(chat, visible) : visible;
  onListedFiles?.(filesToIndex, revision);
  if (!visible.length) return [];
  const res = await index({ projectId, revision, files: filesToIndex, source: 'generated' }) as { receipts?: ShelfIndexReceipt[] } | undefined;
  return Array.isArray(res?.receipts) ? res.receipts : [];
}

/** The root key the file panel and file reads use for the outputs project: the conversation's own workspace. */
export function chatOutputsRootKey(chatId: string): string {
  return `workspace:${chatId}`;
}

/** The URL that reads a file of the conversation's outputs project, by its path there. */
export function chatOutputsFileUrl(chatId: string, path: string): string {
  const params = new URLSearchParams({ chatId, rootKey: chatOutputsRootKey(chatId), path, raw: '1' });
  return `${SUPER_AGENT_API}/file-content?${params.toString()}`;
}

function withVersionParam(rawUrl: string, version?: string): string {
  if (!version) return rawUrl;
  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    parsed.searchParams.set('v', version);
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return `${rawUrl}&v=${encodeURIComponent(version)}`;
  }
}

function isChatOutputsMediaArtifact(chatId: string, artifact: SuperAgentArtifact): boolean {
  if (!artifact.id.startsWith('pilot-asset:') || artifact.projectId || !artifact.filePath) return false;
  if (!artifact.url) return false;
  try {
    const parsed = new URL(artifact.url, 'http://localhost');
    return parsed.searchParams.get('rootKey') === chatOutputsRootKey(chatId);
  } catch {
    return artifact.url.startsWith(chatOutputsFileUrl(chatId, artifact.filePath));
  }
}

/** Match exactly within this chat's outputs mount, never by a shared basename. */
export function namedOutputFiles(chat: SuperAgentChat, files: readonly ShelfFileEntry[]) {
  const byPath = new Map<string, string>();
  const counts = new Map<string, number>();
  for (const item of chat.artifacts) {
    if (!item.filePath || !isChatOutputsMediaArtifact(chat.id, item)) continue;
    const name = mediaDisplayName(item.title, item.filePath, item.prompt);
    if (name) byPath.set(item.filePath, name);
    counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
  }
  // Use the same stable path order as reconciliation for standalone files
  // written without a generation event (for example, an assembled MP4).
  for (const path of files.map(file => file.path).sort()) {
    const media = classifyOutputAssetMedia(path);
    if (!media || byPath.has(path)) continue;
    const ordinal = (counts.get(media.kind) ?? 0) + 1;
    counts.set(media.kind, ordinal);
    const fallback = mediaFallback(chat, media.kind, ordinal);
    if (fallback) byPath.set(path, fallback);
  }
  return files.map(file => {
    const displayName = byPath.get(file.path);
    return displayName ? { ...file, displayName } : file;
  });
}

function classifyOutputAssetMedia(relPath: string): OutputMedia | undefined {
  if (!relPath.startsWith('assets/')) return undefined;
  const parts = relPath.split('/');
  if (parts.some(part => !part || part.startsWith('.'))) return undefined;
  const base = parts[parts.length - 1];
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return undefined;
  return OUTPUT_MEDIA_EXTENSIONS[base.slice(dot + 1).toLowerCase()];
}

function humanizeOutputAssetTitle(relPath: string): string {
  const base = relPath.split('/').pop() || relPath;
  const cleaned = base.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return base;
  return /^[a-z]/.test(cleaned) ? `${cleaned.charAt(0).toUpperCase()}${cleaned.slice(1)}` : cleaned;
}

/**
 * Reconciles conversation `_outputs` media cards against the authoritative committed Shelf file list
 * at turn finish:
 * 1. Prunes stale `_outputs` `pilot-asset:` cards whose files were moved (e.g. into `.components/`)
 *    or deleted so the conversation never retains dead 404 cards.
 * 2. Synthesizes downloadable cards for visible media deliverables written under `_outputs/assets/`
 *    outside multimodal tool callbacks (such as Chromium-composited posters or FFmpeg-packaged MP4s).
 */
export function reconcilePilotOutputArtifacts(params: {
  chat: Pick<SuperAgentChat, 'id' | 'artifacts' | 'activeArtifactId'>;
  listedFiles: readonly (ShelfFileEntry & { displayName?: string })[];
  receipts?: readonly ShelfIndexReceipt[];
  committedRevision?: string;
  outputsBeforeTurn?: ReadonlyMap<string, string>;
  turnArtifactIds?: ReadonlySet<string>;
  presentedArtifactIds?: Set<string>;
  now?: number;
}): { changed: boolean; prunedIds: string[]; addedIds: string[] } {
  const { chat, listedFiles, receipts, committedRevision, outputsBeforeTurn, turnArtifactIds, presentedArtifactIds } = params;
  const receiptByPath = new Map<string, ShelfIndexReceipt>();
  const confirmedByPath = new Map<string, { assetId: string; versionId: string }>();
  for (const receipt of receipts ?? []) {
    receiptByPath.set(receipt.path, receipt);
    if (receipt.status === 'confirmed' && receipt.assetId && receipt.versionId) {
      confirmedByPath.set(receipt.path, { assetId: receipt.assetId, versionId: receipt.versionId });
    }
  }
  const libraryDownloadUrl = (assetId: string, versionId: string) =>
    `${assetMediaUrl(assetId, versionId)}?download=1`;
  const visibleByPath = new Map<string, ShelfFileEntry & { displayName?: string }>();
  for (const file of listedFiles) {
    if (!file.path || file.path.split('/').some(part => !part || part.startsWith('.'))) continue;
    visibleByPath.set(file.path, file);
  }

  const prunedIds: string[] = [];
  const retained: SuperAgentArtifact[] = [];
  for (const artifact of chat.artifacts) {
    if (isChatOutputsMediaArtifact(chat.id, artifact) && !visibleByPath.has(artifact.filePath!)) {
      prunedIds.push(artifact.id);
      if (turnArtifactIds instanceof Set) turnArtifactIds.delete(artifact.id);
      presentedArtifactIds?.delete(artifact.id);
      continue;
    }
    retained.push(artifact);
  }

  let changed = prunedIds.length > 0;
  if (changed) {
    chat.artifacts.splice(0, chat.artifacts.length, ...retained);
  }

  const existingByPath = new Map<string, SuperAgentArtifact>();
  for (const artifact of chat.artifacts) {
    if (isChatOutputsMediaArtifact(chat.id, artifact) && artifact.filePath) {
      existingByPath.set(artifact.filePath, artifact);
    }
  }

  const versionTag = committedRevision ? `rev-${committedRevision}` : undefined;
  const sortedFiles = [...visibleByPath.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const addedIds: string[] = [];
  let timestamp = Math.max(
    params.now ?? Date.now(),
    ...chat.artifacts.map(item => item.presentedAt ?? item.updatedAt ?? 0),
  );

  for (const file of sortedFiles) {
    if (file.size <= 0) continue;
    const media = classifyOutputAssetMedia(file.path);
    if (!media) continue;

    const existing = existingByPath.get(file.path);
    const receipt = receiptByPath.get(file.path);
    const confirmed = confirmedByPath.get(file.path);
    const changedSinceBaseline = outputsBeforeTurn === undefined || outputsBeforeTurn.get(file.path) !== file.etag;
    if (existing) {
      if (existing.sizeBytes !== file.size) {
        existing.sizeBytes = file.size;
        changed = true;
      }
      if (!existing.rootKey) {
        existing.rootKey = chatOutputsRootKey(chat.id);
        changed = true;
      }
      if (confirmed) {
        const nextDownloadUrl = libraryDownloadUrl(confirmed.assetId, confirmed.versionId);
        if (existing.downloadUrl !== nextDownloadUrl) {
          existing.downloadUrl = nextDownloadUrl;
          changed = true;
        }
      } else if (
        existing.downloadUrl
        && (receipt?.status === 'pending'
          || receipt?.status === 'failed'
          || (outputsBeforeTurn !== undefined && outputsBeforeTurn.get(file.path) !== file.etag))
      ) {
        // Clear stale prior-version downloadUrl when the Shelf file was overwritten and re-indexing is pending/failed.
        delete existing.downloadUrl;
        changed = true;
      }
      if (changedSinceBaseline && versionTag && existing.url) {
        const nextUrl = withVersionParam(chatOutputsFileUrl(chat.id, file.path), versionTag);
        if (existing.url !== nextUrl) {
          existing.url = nextUrl;
          if (existing.previewUrl) existing.previewUrl = nextUrl;
          existing.updatedAt = ++timestamp;
          changed = true;
        }
      }
      continue;
    }

    if (!changedSinceBaseline) continue;
    if (addedIds.length >= MAX_SYNTHESIZED_OUTPUT_CARDS_PER_TURN) break;

    const id = `pilot-asset:${chat.id}:${file.path}`;
    const url = withVersionParam(chatOutputsFileUrl(chat.id, file.path), versionTag);
    const presentedAt = ++timestamp;
    const draft: SuperAgentArtifact = {
      id,
      kind: media.kind,
      title: file.displayName ?? humanizeOutputAssetTitle(file.path),
      filePath: file.path,
      rootKey: chatOutputsRootKey(chat.id),
      url,
      ...(media.kind === 'asset-3d' ? {} : { previewUrl: url }),
      ...(confirmed
        ? { downloadUrl: libraryDownloadUrl(confirmed.assetId, confirmed.versionId) }
        : {}),
      mimeType: media.mimeType,
      sizeBytes: file.size,
      createdAt: presentedAt,
      updatedAt: presentedAt,
      presentedAt,
    };
    chat.artifacts.push(draft);
    existingByPath.set(file.path, draft);
    addedIds.push(id);
    if (turnArtifactIds instanceof Set) turnArtifactIds.add(id);
    presentedArtifactIds?.add(id);
    changed = true;
  }

  const hasPrimaryProject = chat.artifacts.some(item =>
    item.kind === 'game-project' || item.kind === 'design-project' || item.kind === 'motion-project',
  );
  const activeStillExists = Boolean(chat.activeArtifactId && chat.artifacts.some(item => item.id === chat.activeArtifactId));
  if (!activeStillExists) {
    const nextActive = addedIds[addedIds.length - 1] ?? chat.artifacts[chat.artifacts.length - 1]?.id;
    if (chat.activeArtifactId !== nextActive) {
      chat.activeArtifactId = nextActive;
      changed = true;
    }
  } else if (addedIds.length > 0 && !hasPrimaryProject) {
    const newestAdded = addedIds[addedIds.length - 1];
    if (chat.activeArtifactId !== newestAdded) {
      chat.activeArtifactId = newestAdded;
      changed = true;
    }
  }

  return { changed, prunedIds, addedIds };
}

/**
 * The path inside the outputs project of a sandbox path under its mount, such as
 * `/workspace/projects/_outputs/assets/tree.png`; undefined for any other path or one that leaves the mount.
 */
export function outputsRelativePath(sandboxPath: unknown): string | undefined {
  if (typeof sandboxPath !== 'string') return undefined;
  const mount = projectMountPath(OUTPUTS_MOUNT, 'rw');
  const normalized = sandboxPath.trim().replace(/\\/g, '/');
  if (!normalized.startsWith(mount)) return undefined;
  const relative = normalized.slice(mount.length).replace(/^\/+/, '');
  const parts = relative.split('/');
  if (!relative || relative.includes('\0') || parts.some(part => !part || part === '.' || part === '..')) return undefined;
  return relative;
}
