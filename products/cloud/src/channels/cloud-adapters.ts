/**
 * Cloud adapters bridging multi-platform Bot Channels & Odi Personal Agent
 * to Cloud Super Agent sessions, Shelf attachments, Asset Library bytes, and Web Publications.
 */
import path from 'node:path';
import type { ManagedSessionDetail, ManagedSessionSummary } from '../../shared/personal-agent.ts';
import type { CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import type { CloudTrackingBridgeActor } from '../../shared/cloud-tracking-bridge.ts';
import type { AmrPilotSession } from '../auth/amr-pilot-auth.ts';
import { hasMinRole, type AuthContext } from '../contracts/auth.ts';
import { resolveCloudPilotWriteAccess } from '../auth/cloud-pilot-session.ts';
import type { AuthStore } from '../auth/store.ts';
import { CloudError } from '../contracts/errors.ts';
import type { StoragePort } from '../contracts/storage.ts';
import type { AssetLibraryService } from '../services/asset-library-service.ts';
import type { ExportService } from '../services/export-service.ts';
import { getChannelTurnTrackingOwner } from './channel-turn-tracking.ts';
import type { PersonalAgentProgressEvent, PersonalAgentSessionsPort } from './personal-agent-port.ts';
import type {
  ChannelArtifactReadResult,
  ChannelArtifactSummary,
  ChannelDeployPort,
  ChannelDeployTargetKind,
  ChannelOwner,
  ChannelSuperAgentRunner,
  ChannelSuperAgentTurnResult,
  ChannelTurnExportStatus,
  ChannelUploadedAttachment,
} from './types.ts';
import { extractExportJobIdFromArtifact, MAX_CHANNEL_MEDIA_BYTES } from './video-delivery.ts';

const MAX_CHANNEL_ARTIFACT_BYTES = MAX_CHANNEL_MEDIA_BYTES;
const MAX_CHANNEL_INLINE_IMAGE_BYTES = 10 * 1024 * 1024;
const RELATIVE_URL_PATH_RE = /^\/(?![/\\])/;
const ASSET_PATH_RE = /^\/(?:motion-api|cloud-api|api)\/assets\/([a-zA-Z0-9_-]+)\/versions\/([a-zA-Z0-9_-]+)\/(?:file|media)$/i;
const FILE_CONTENT_PATH_RE = /^\/(?:motion-api|cloud-api|api)\/super-agent\/file-content$/i;
const INLINE_IMAGE_EXT_BY_MIME: Readonly<Record<string, string>> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
  'image/tiff': '.tiff',
  'image/x-icon': '.ico',
  'image/heic': '.heic',
};

async function collectBoundedChunks(
  body: AsyncIterable<Uint8Array>,
  maxBytes: number,
): Promise<{ status: 'ok'; bytes: Buffer } | { status: 'oversize'; sizeBytes: number } | { status: 'empty' }> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of body) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) return { status: 'oversize', sizeBytes: total };
    chunks.push(buf);
  }
  if (total === 0) return { status: 'empty' };
  return { status: 'ok', bytes: Buffer.concat(chunks, total) };
}

async function disposeAsyncBody(body: AsyncIterable<Uint8Array>): Promise<void> {
  try {
    // Entering `for await` starts an `async function*` generator so `break` triggers its `finally` cleanup.
    for await (const _chunk of body) {
      break;
    }
  } catch {
    // fail-open: best-effort stream cleanup before falling back
  }
}

function withExtension(filename: string, ext: string): string {
  const cleaned = filename.replace(/\.[^./\\]+$/, '').trim() || 'artifact';
  return `${cleaned}${ext}`;
}

function parseOriginScopedUrl(rawUrl: string, expectedOrigin: string | null): URL | null {
  const isRelative = RELATIVE_URL_PATH_RE.test(rawUrl);
  const baseOrigin = expectedOrigin ?? 'http://localhost';
  try {
    const parsed = new URL(rawUrl, baseOrigin);
    if (isRelative) {
      return parsed.origin === baseOrigin ? parsed : null;
    }
    return expectedOrigin && parsed.origin === expectedOrigin ? parsed : null;
  } catch {
    // fail-open: ignore malformed URL candidates
    return null;
  }
}

function extractLibraryAssetRef(
  artifact: ChannelArtifactSummary,
  appOrigin: string,
): { assetId: string; versionId: string } | null {
  if (artifact.assetId && artifact.versionId) {
    return { assetId: artifact.assetId, versionId: artifact.versionId };
  }
  if (artifact.archiveAssetId && artifact.archiveVersionId) {
    return { assetId: artifact.archiveAssetId, versionId: artifact.archiveVersionId };
  }
  let expectedOrigin: string | null = null;
  try {
    expectedOrigin = new URL(appOrigin).origin;
  } catch {
    expectedOrigin = null;
  }
  for (const candidateUrl of [artifact.downloadUrl, artifact.previewUrl, artifact.url]) {
    if (!candidateUrl) continue;
    const parsed = parseOriginScopedUrl(candidateUrl, expectedOrigin);
    if (!parsed) continue;
    const match = ASSET_PATH_RE.exec(parsed.pathname);
    if (match) {
      return {
        assetId: artifact.assetId || match[1]!,
        versionId: artifact.versionId || match[2]!,
      };
    }
  }
  return null;
}

const ARTIFACT_MIME_BY_EXT: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  pdf: 'application/pdf',
};

function inferArtifactMimeType(filePath: string, fallback?: string): string {
  if (fallback && fallback.trim()) return fallback.trim();
  const ext = path.posix.extname(filePath).replace(/^\./, '').toLowerCase();
  return ARTIFACT_MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

function isAllowedWorkspaceRootKey(rootKey: string, chatId: string, projectId?: string): boolean {
  if (rootKey === `workspace:${chatId}`) return true;
  if (projectId && (rootKey === `game:${projectId}` || rootKey === `design:${projectId}` || rootKey === `motion:${projectId}`)) {
    return true;
  }
  return false;
}

function parseWorkspaceFileRef(
  chatId: string,
  artifact: ChannelArtifactSummary,
  appOrigin: string,
): { chatId: string; rootKey: string; path: string } | null {
  if (!chatId) return null;
  let expectedOrigin: string | null = null;
  try {
    expectedOrigin = new URL(appOrigin).origin;
  } catch {
    expectedOrigin = null;
  }
  for (const rawUrl of [artifact.downloadUrl, artifact.previewUrl, artifact.url]) {
    if (!rawUrl) continue;
    const parsed = parseOriginScopedUrl(rawUrl, expectedOrigin);
    if (!parsed) continue;
    if (!FILE_CONTENT_PATH_RE.test(parsed.pathname)) continue;
    // Never forward custom/registered rootId into bridge.readModelFile.
    if (parsed.searchParams.get('rootId')?.trim()) continue;
    const urlChatId = parsed.searchParams.get('chatId')?.trim();
    if (urlChatId && urlChatId !== chatId) continue;
    const relPath = parsed.searchParams.get('path')?.trim() ?? '';
    if (!relPath) continue;
    const rootKey = parsed.searchParams.get('rootKey')?.trim() || `workspace:${chatId}`;
    if (!isAllowedWorkspaceRootKey(rootKey, chatId, artifact.projectId)) continue;
    return {
      chatId,
      rootKey,
      path: relPath,
    };
  }
  const relPath = artifact.filePath?.trim();
  if (relPath) {
    const explicitRootKey = artifact.rootKey?.trim();
    const resolvedRootKey = explicitRootKey
      || (artifact.projectId ? undefined : `workspace:${chatId}`);
    if (resolvedRootKey && isAllowedWorkspaceRootKey(resolvedRootKey, chatId, artifact.projectId)) {
      return {
        chatId,
        rootKey: resolvedRootKey,
        path: relPath,
      };
    }
  }
  return null;
}

export interface CloudChannelBridgePort {
  runChannelSuperAgentTurn(
    owner: CloudDataOwner,
    session: AmrPilotSession | undefined,
    input: {
      chatId?: string;
      title: string;
      text: string;
      hiddenInstructions?: string;
      requestId: string;
      model?: string;
      paidGenerationPolicy?: 'auto' | 'ask' | 'forbid';
      attachments?: ChannelUploadedAttachment[];
      onProgress?: (label: string) => Promise<void> | void;
    },
    trackingActor?: CloudTrackingBridgeActor,
  ): Promise<ChannelSuperAgentTurnResult>;
  startChannelSuperAgentTurnAsync?(
    owner: CloudDataOwner,
    session: AmrPilotSession | undefined,
    input: {
      chatId?: string;
      title: string;
      text: string;
      hiddenInstructions?: string;
      requestId: string;
      model?: string;
      paidGenerationPolicy?: 'auto' | 'ask' | 'forbid';
      attachments?: ChannelUploadedAttachment[];
    },
    onSettled: (result: ChannelSuperAgentTurnResult) => Promise<void>,
    onProgress?: (event: { step: string; note?: string; phase: 'worker' }) => Promise<void> | void,
    trackingActor?: CloudTrackingBridgeActor,
  ): Promise<{ chatId: string; state: 'idle' | 'running' | 'waiting' | 'failed' | 'cancelled' }>;
  uploadChannelSuperAgentAttachment?(
    owner: CloudDataOwner,
    input: { chatId?: string; filename: string; mimeType: string; bytes: Buffer },
  ): Promise<ChannelUploadedAttachment>;
  stopChannelSuperAgentTurn(owner: CloudDataOwner, chatId: string): Promise<void>;
  answerChannelSuperAgentApproval(
    owner: CloudDataOwner,
    chatId: string,
    approvalId: string,
    accepted: boolean,
  ): Promise<ChannelSuperAgentTurnResult>;
  getChannelSuperAgentChat(owner: CloudDataOwner, chatId: string): Promise<ChannelSuperAgentTurnResult | null>;
  listChannelSuperAgentChats?(owner: CloudDataOwner): Promise<ManagedSessionSummary[]>;
  inspectChannelSuperAgentChat?(owner: CloudDataOwner, chatId: string): Promise<ManagedSessionDetail | null>;
  renameChannelSuperAgentChat?(owner: CloudDataOwner, chatId: string, title: string): Promise<boolean>;
  readModelFile?(
    owner: CloudDataOwner,
    file: { upload: string } | { chatId?: string; rootId?: string; rootKey: string; path: string },
    limit: number,
  ): Promise<Buffer | undefined>;
}

export interface CloudPublicationPort {
  change(actor: AuthContext, projectId: string, action: 'publish' | 'stop'): Promise<{
    publication?: { status?: string; url?: string | null } | null;
  }>;
  status(actor: AuthContext, projectId: string): Promise<{
    active?: { status?: string; url?: string | null } | null;
  }>;
}

export interface CloudPublishApprovalPort {
  require(
    origin: string,
    input: {
      user: string;
      workspace: string;
      kind: ChannelDeployTargetKind;
      project: string;
      action: 'deploy' | 'unpublish';
      parameters: Readonly<Record<string, string>>;
    },
  ): Promise<{ approvalUrl: string; message: string } | null | undefined>;
}

export function createCloudChannelAdapters(deps: {
  cloudBridgeEnabled: boolean;
  loadBridge: () => Promise<CloudChannelBridgePort>;
  resolveChannelSession: (owner: ChannelOwner, channelId: string) => AmrPilotSession | undefined;
  resolveTrackingActor: (owner: ChannelOwner) => Promise<CloudTrackingBridgeActor | undefined>;
  authStore: Pick<AuthStore, 'findMembership'>;
  authMode: AuthContext['authMode'];
  assets: Pick<AssetLibraryService, 'openAssetVersionFile'>
    & Partial<Pick<AssetLibraryService, 'getAssetVersionMetadata' | 'openAssetThumbnail'>>;
  exports?: Pick<ExportService, 'getExport' | 'getExportFileMetadata'>;
  storage?: Pick<StoragePort, 'getObjectStream'>;
  publishApprovals: CloudPublishApprovalPort;
  appOrigin: string;
  publication?: CloudPublicationPort;
  designPublication?: CloudPublicationPort;
  motionPublication?: CloudPublicationPort;
}): {
  channelRunner: ChannelSuperAgentRunner;
  channelDeploy: ChannelDeployPort;
  personalAgentSessions: PersonalAgentSessionsPort;
} {
  const toDataOwner = (owner: ChannelOwner): CloudDataOwner => ({
    workspaceId: owner.workspaceId,
    userId: owner.ownerId,
  });

  const resolveChannelTrackingActor = async (owner: ChannelOwner): Promise<CloudTrackingBridgeActor | undefined> => {
    const base = await deps.resolveTrackingActor(owner).catch(() => /* fail-open: tracking actor is best-effort */ undefined);
    if (!base) return undefined;
    return {
      ...base,
      studio: 'odi',
      ...(getChannelTurnTrackingOwner() ? { suppressTurnFinished: true } : {}),
    };
  };

  const channelRunner: ChannelSuperAgentRunner = {
    async runTurn(owner, input) {
      if (!deps.cloudBridgeEnabled) {
        throw new CloudError('SERVICE_UNAVAILABLE', 'Super Agent is not enabled on this server.', { status: 503 });
      }
      const bridge = await deps.loadBridge();
      const session = deps.resolveChannelSession(owner, input.channelId);
      const trackingActor = await resolveChannelTrackingActor(owner);
      return bridge.runChannelSuperAgentTurn(toDataOwner(owner), session, input, trackingActor);
    },
    async stopTurn(owner, chatId) {
      if (!deps.cloudBridgeEnabled) return;
      const bridge = await deps.loadBridge();
      await bridge.stopChannelSuperAgentTurn(toDataOwner(owner), chatId);
    },
    async answerApproval(owner, chatId, approvalId, accepted) {
      if (!deps.cloudBridgeEnabled) {
        throw new CloudError('SERVICE_UNAVAILABLE', 'Super Agent is not enabled on this server.', { status: 503 });
      }
      const bridge = await deps.loadBridge();
      return bridge.answerChannelSuperAgentApproval(toDataOwner(owner), chatId, approvalId, accepted);
    },
    async getChat(owner, chatId) {
      if (!deps.cloudBridgeEnabled) return null;
      const bridge = await deps.loadBridge();
      return bridge.getChannelSuperAgentChat(toDataOwner(owner), chatId);
    },
    async uploadAttachment(owner, input) {
      if (!deps.cloudBridgeEnabled) {
        throw new CloudError('SERVICE_UNAVAILABLE', 'Super Agent is not enabled on this server.', { status: 503 });
      }
      const bridge = await deps.loadBridge();
      if (!bridge.uploadChannelSuperAgentAttachment) {
        throw new CloudError('SERVICE_UNAVAILABLE', 'Attachment upload is unavailable on this server.', { status: 503 });
      }
      return bridge.uploadChannelSuperAgentAttachment(toDataOwner(owner), input);
    },
    async getExportJob(owner, jobId): Promise<ChannelTurnExportStatus | null> {
      if (!deps.exports || !jobId.trim()) return null;
      const membership = await deps.authStore.findMembership(owner.workspaceId, owner.ownerId).catch(() => {
        // fail-open: membership lookup failure denies export reads.
        return null;
      });
      if (!membership) return null;
      const workspaceType = membership.workspace?.workspaceType === 'personal'
        || membership.workspace?.workspaceType === 'team'
        ? membership.workspace.workspaceType
        : undefined;
      const actor: AuthContext = {
        workspaceId: owner.workspaceId,
        userId: owner.ownerId,
        role: membership.role,
        ...(workspaceType ? { workspaceType } : {}),
        scopes: ['projects:read'],
        authMode: deps.authMode,
        authMethod: 'session_cookie',
        entry: 'web',
      };
      try {
        const job = await deps.exports.getExport(actor, jobId.trim());
        const normalizedState: ChannelTurnExportStatus['state'] =
          job.state === 'queued'
          || job.state === 'running'
          || job.state === 'cancelling'
          || job.state === 'completed'
          || job.state === 'failed'
          || job.state === 'cancelled'
            ? job.state
            : 'running';
        return {
          jobId: job.id,
          state: normalizedState,
          ...(job.projectId ? { projectId: job.projectId } : {}),
          ...(job.outputName ? { outputName: job.outputName } : {}),
          ...(job.mimeType ? { mimeType: job.mimeType } : {}),
          ...(typeof job.sizeBytes === 'number' ? { sizeBytes: job.sizeBytes } : {}),
          ...(typeof job.mediaDurationSec === 'number' ? { durationSec: job.mediaDurationSec } : {}),
          ...(job.errorMessage ? { errorMessage: job.errorMessage } : {}),
          ...(job.archive?.state === 'completed' && job.archive.assetId && job.archive.versionId
            ? { archiveAssetId: job.archive.assetId, archiveVersionId: job.archive.versionId }
            : {}),
        };
      } catch {
        // fail-open: unknown or inaccessible export job resolves to null.
        return null;
      }
    },
    async readArtifactBytes(owner, chatId, artifact: ChannelArtifactSummary): Promise<ChannelArtifactReadResult | null> {
      // Enforce workspace membership before reading either Asset Library, Motion Exports, or Shelf/workspace files
      // so revoked members cannot receive bytes via async callbacks.
      const membership = await deps.authStore.findMembership(owner.workspaceId, owner.ownerId).catch(() => {
        // fail-open: membership lookup failure denies artifact byte reads (fail-closed on bytes)
        return null;
      });
      if (!membership) return null;

      const workspaceType = membership.workspace?.workspaceType === 'personal'
        || membership.workspace?.workspaceType === 'team'
        ? membership.workspace.workspaceType
        : undefined;
      const actor: AuthContext = {
        workspaceId: owner.workspaceId,
        userId: owner.ownerId,
        role: membership.role,
        ...(workspaceType ? { workspaceType } : {}),
        scopes: ['projects:read', 'assets:read'],
        authMode: deps.authMode,
        authMethod: 'session_cookie',
        entry: 'web',
      };

      // 1. Cloud Motion Export deliverables (`/motion-api/exports/:jobId/download` or `jobId`)
      const exportJobId = artifact.kind === 'motion-export'
        ? extractExportJobIdFromArtifact(artifact, deps.appOrigin)
        : null;
      if (exportJobId && deps.exports && deps.storage) {
        try {
          const meta = await deps.exports.getExportFileMetadata(actor, exportJobId);
          const exportMime = meta.mimeType || artifact.mimeType || 'video/mp4';
          const exportFilename = meta.filename || artifact.title || `export-${exportJobId}.mp4`;
          if (meta.sizeBytes > MAX_CHANNEL_ARTIFACT_BYTES) {
            return {
              mimeType: exportMime,
              filename: exportFilename,
              skippedReason: 'oversize',
              sizeBytes: meta.sizeBytes,
              maxBytes: MAX_CHANNEL_ARTIFACT_BYTES,
            };
          }
          const opened = await deps.storage.getObjectStream(meta.s3Key);
          try {
            if (typeof opened.contentLength === 'number' && opened.contentLength > MAX_CHANNEL_ARTIFACT_BYTES) {
              return {
                mimeType: exportMime,
                filename: exportFilename,
                skippedReason: 'oversize',
                sizeBytes: opened.contentLength,
                maxBytes: MAX_CHANNEL_ARTIFACT_BYTES,
              };
            }
            const collected = await collectBoundedChunks(opened.stream, MAX_CHANNEL_ARTIFACT_BYTES);
            if (collected.status === 'ok') {
              return {
                bytes: collected.bytes,
                mimeType: exportMime,
                filename: exportFilename,
                sizeBytes: collected.bytes.byteLength,
              };
            }
            if (collected.status === 'oversize') {
              return {
                mimeType: exportMime,
                filename: exportFilename,
                skippedReason: 'oversize',
                sizeBytes: meta.sizeBytes || collected.sizeBytes,
                maxBytes: MAX_CHANNEL_ARTIFACT_BYTES,
              };
            }
          } finally {
            const destroyable = opened.stream as { destroy?: () => void; destroyed?: boolean };
            if (typeof destroyable.destroy === 'function' && !destroyable.destroyed) {
              destroyable.destroy();
            }
          }
        } catch {
          // fail-open: fall through to archived library copy or workspace file if export storage lookup fails.
        }
      }

      const assetRef = extractLibraryAssetRef(artifact, deps.appOrigin);
      if (assetRef) {
        const { assetId, versionId } = assetRef;
        const isImageArtifact = artifact.kind === 'asset-image' || /^image\/(?!svg\+xml)/i.test(artifact.mimeType ?? '');
        const maxFileBytes = isImageArtifact ? MAX_CHANNEL_INLINE_IMAGE_BYTES : MAX_CHANNEL_ARTIFACT_BYTES;
        let shouldTryThumbnail = false;
        let openOriginalSkipped = false;
        let knownMetaFilename: string | undefined;
        let knownMetaMime: string | undefined;
        let knownMetaSize: number | undefined;

        if (deps.assets.getAssetVersionMetadata) {
          try {
            const meta = await deps.assets.getAssetVersionMetadata(actor, { assetId, versionId }, { allowTrash: true });
            const metaMime = (meta.mimeType || '').split(';')[0]?.trim().toLowerCase() ?? '';
            knownMetaFilename = meta.filename || undefined;
            knownMetaMime = meta.mimeType || undefined;
            knownMetaSize = meta.sizeBytes;
            if (isImageArtifact && deps.assets.openAssetThumbnail) {
              if (meta.sizeBytes > MAX_CHANNEL_INLINE_IMAGE_BYTES || !INLINE_IMAGE_EXT_BY_MIME[metaMime]) {
                shouldTryThumbnail = true;
                openOriginalSkipped = true;
              }
            } else if (!isImageArtifact && meta.sizeBytes > maxFileBytes) {
              return {
                mimeType: meta.mimeType || artifact.mimeType || 'application/octet-stream',
                filename: meta.filename || artifact.title || `artifact-${assetId}`,
                skippedReason: 'oversize',
                sizeBytes: meta.sizeBytes,
                maxBytes: maxFileBytes,
              };
            }
          } catch {
            // fail-open: proceed to openAssetVersionFile which handles missing/unavailable assets cleanly.
          }
        }

        if (!openOriginalSkipped) {
          try {
            const opened = await deps.assets.openAssetVersionFile(
              actor,
              { assetId, versionId },
              { allowTrash: true, maxBytes: maxFileBytes },
            );
            const rawMime = opened.metadata.mimeType || artifact.mimeType || 'application/octet-stream';
            const cleanMime = rawMime.split(';')[0]?.trim().toLowerCase() ?? '';
            const isInlineFriendlyImage = Boolean(INLINE_IMAGE_EXT_BY_MIME[cleanMime]);
            if (!isImageArtifact || isInlineFriendlyImage || !deps.assets.openAssetThumbnail) {
              const collected = await collectBoundedChunks(opened.body, maxFileBytes);
              if (collected.status === 'ok') {
                return {
                  bytes: collected.bytes,
                  mimeType: rawMime,
                  filename: opened.metadata.filename || artifact.title || `artifact-${assetId}`,
                  sizeBytes: collected.bytes.byteLength,
                };
              }
              if (collected.status === 'oversize' && !isImageArtifact) {
                return {
                  mimeType: rawMime,
                  filename: opened.metadata.filename || artifact.title || `artifact-${assetId}`,
                  skippedReason: 'oversize',
                  sizeBytes: opened.metadata.sizeBytes || collected.sizeBytes,
                  maxBytes: maxFileBytes,
                };
              }
              shouldTryThumbnail = isImageArtifact;
            } else {
              await disposeAsyncBody(opened.body);
              shouldTryThumbnail = true;
            }
          } catch (err) {
            // Oversize raster images (>10 MB) can fall back to an inline w960 JPEG thumbnail so Feishu/IM previews still render.
            const isOversize = err instanceof CloudError && err.status === 413;
            if (isOversize && !isImageArtifact) {
              return {
                mimeType: knownMetaMime || artifact.mimeType || 'application/octet-stream',
                filename: knownMetaFilename || artifact.title || `artifact-${assetId}`,
                skippedReason: 'oversize',
                ...(knownMetaSize !== undefined ? { sizeBytes: knownMetaSize } : {}),
                maxBytes: maxFileBytes,
              };
            }
            shouldTryThumbnail = isImageArtifact && isOversize;
          }
        }

        if (shouldTryThumbnail && deps.assets.openAssetThumbnail) {
          try {
            const thumb = await deps.assets.openAssetThumbnail(
              actor,
              { assetId, versionId },
              { spec: 'w960' },
            );
            if (thumb.body) {
              const thumbMime = (thumb.contentType || '').split(';')[0]?.trim().toLowerCase() ?? '';
              const thumbExt = INLINE_IMAGE_EXT_BY_MIME[thumbMime];
              if (!thumbExt) {
                // Reject uncached fallbacks returning unsupported raw formats (e.g. AVIF) instead of mislabeling them.
                await disposeAsyncBody(thumb.body);
              } else {
                const collected = await collectBoundedChunks(thumb.body, MAX_CHANNEL_INLINE_IMAGE_BYTES);
                if (collected.status === 'ok') {
                  return {
                    bytes: collected.bytes,
                    mimeType: thumbMime,
                    filename: withExtension(artifact.title || `artifact-${assetId}`, thumbExt),
                    sizeBytes: collected.bytes.byteLength,
                  };
                }
              }
            }
          } catch {
            // fail-open: fall back to workspace/Shelf file read below if thumbnail generation fails.
          }
        }
      }

      // Fall back to reading Shelf _outputs / workspace files (e.g. /super-agent/file-content?...),
      // so generated posters and media render inline in Feishu/Discord/Slack before or without library indexing.
      if (!deps.cloudBridgeEnabled) return null;
      const workspaceRef = parseWorkspaceFileRef(chatId, artifact, deps.appOrigin);
      if (!workspaceRef) return null;
      try {
        const bridge = await deps.loadBridge();
        if (!bridge.readModelFile) return null;
        const bytes = await bridge.readModelFile(toDataOwner(owner), workspaceRef, MAX_CHANNEL_ARTIFACT_BYTES);
        if (!bytes || bytes.byteLength === 0 || bytes.byteLength > MAX_CHANNEL_ARTIFACT_BYTES) return null;
        const filename = path.posix.basename(workspaceRef.path) || artifact.title || 'artifact';
        return {
          bytes,
          mimeType: inferArtifactMimeType(workspaceRef.path, artifact.mimeType),
          filename,
          sizeBytes: bytes.byteLength,
        };
      } catch {
        // fail-open: unreadable or missing workspace/Shelf artifact resolves to null.
        return null;
      }
    },
  };

  const pickPublicationService = (kind: ChannelDeployTargetKind) =>
    kind === 'game' ? deps.publication : kind === 'design' ? deps.designPublication : deps.motionPublication;

  const channelDeploy: ChannelDeployPort = {
    async publishProject(owner, input) {
      const membership = await deps.authStore.findMembership(owner.workspaceId, owner.ownerId);
      if (!membership || !hasMinRole(membership, 'editor')) {
        throw new CloudError('FORBIDDEN', 'Editor role or higher is required to deploy.', { status: 403 });
      }
      const actor: AuthContext = {
        workspaceId: owner.workspaceId,
        userId: owner.ownerId,
        role: membership.role,
        scopes: ['projects:read', 'projects:write', 'mcp:tools'],
        authMode: deps.authMode,
        authMethod: 'session_cookie',
        entry: 'web',
        effectiveWriteAccess: await resolveCloudPilotWriteAccess(deps.authStore, toDataOwner(owner), { authMode: deps.authMode }) ? 'writable' : 'read_only',
      };
      const svc = pickPublicationService(input.targetKind);
      if (!svc) {
        return { status: 'not_published', targetKind: input.targetKind, projectId: input.projectId, message: 'Publishing is unavailable for this project type.' };
      }
      // Always enforce browser publication consent at the cloud boundary, even for legacy configs with requireDeployApproval: false.
      const required = await deps.publishApprovals.require(deps.appOrigin, {
        user: owner.ownerId,
        workspace: owner.workspaceId,
        kind: input.targetKind,
        project: input.projectId,
        action: 'deploy',
        parameters: { mode: 'publish', channel: input.channelPlatform },
      });
      if (required) {
        return {
          status: 'approval_required',
          targetKind: input.targetKind,
          projectId: input.projectId,
          approvalUrl: required.approvalUrl,
          message: required.message,
        };
      }
      const res = await svc.change(actor, input.projectId, 'publish');
      const rec = res.publication;
      return {
        status: rec?.status === 'published' ? 'published' : 'not_published',
        url: rec?.url ?? null,
        targetKind: input.targetKind,
        projectId: input.projectId,
      };
    },
    async stopPublication(owner, input) {
      const membership = await deps.authStore.findMembership(owner.workspaceId, owner.ownerId);
      if (!membership || !hasMinRole(membership, 'editor')) {
        throw new CloudError('FORBIDDEN', 'Editor role or higher is required to stop deployments.', { status: 403 });
      }
      const actor: AuthContext = {
        workspaceId: owner.workspaceId,
        userId: owner.ownerId,
        role: membership.role,
        scopes: ['projects:read', 'projects:write'],
        authMode: deps.authMode,
        authMethod: 'session_cookie',
        entry: 'web',
        effectiveWriteAccess: await resolveCloudPilotWriteAccess(deps.authStore, toDataOwner(owner), { authMode: deps.authMode }) ? 'writable' : 'read_only',
      };
      const svc = pickPublicationService(input.targetKind);
      if (!svc) return { status: 'not_published', targetKind: input.targetKind, projectId: input.projectId };
      // Always enforce browser publication consent at the cloud boundary, even for legacy configs with requireDeployApproval: false.
      const required = await deps.publishApprovals.require(deps.appOrigin, {
        user: owner.ownerId,
        workspace: owner.workspaceId,
        kind: input.targetKind,
        project: input.projectId,
        action: 'unpublish',
        parameters: { mode: 'stop', ...(input.channelPlatform ? { channel: input.channelPlatform } : {}) },
      });
      if (required) {
        return {
          status: 'approval_required',
          targetKind: input.targetKind,
          projectId: input.projectId,
          approvalUrl: required.approvalUrl,
          message: required.message,
        };
      }
      try {
        await svc.change(actor, input.projectId, 'stop');
      } catch (err) {
        if (err instanceof CloudError && (err.code === 'NOT_FOUND' || err.status === 404)) {
          return { status: 'not_published', targetKind: input.targetKind, projectId: input.projectId };
        }
        throw err;
      }
      return { status: 'stopped', targetKind: input.targetKind, projectId: input.projectId };
    },
    async getPublicationStatus(owner, input) {
      const membership = await deps.authStore.findMembership(owner.workspaceId, owner.ownerId);
      if (!membership) {
        return { status: 'not_published', targetKind: input.targetKind, projectId: input.projectId };
      }
      const workspaceType = membership.workspace?.workspaceType === 'personal'
        || membership.workspace?.workspaceType === 'team'
        ? membership.workspace.workspaceType
        : undefined;
      const actor: AuthContext = {
        workspaceId: owner.workspaceId,
        userId: owner.ownerId,
        role: membership.role,
        ...(workspaceType ? { workspaceType } : {}),
        scopes: ['projects:read'],
        authMode: deps.authMode,
        authMethod: 'session_cookie',
        entry: 'web',
      };
      const svc = pickPublicationService(input.targetKind);
      if (!svc) return { status: 'not_published', targetKind: input.targetKind, projectId: input.projectId };
      const st = await svc.status(actor, input.projectId);
      return {
        status: st.active?.status === 'published' ? 'published' : 'not_published',
        url: st.active?.url ?? null,
        targetKind: input.targetKind,
        projectId: input.projectId,
      };
    },
  };

  const personalAgentSessions: PersonalAgentSessionsPort = {
    async listSessions(owner) {
      if (!deps.cloudBridgeEnabled) return [];
      const bridge = await deps.loadBridge();
      return bridge.listChannelSuperAgentChats?.(toDataOwner(owner)) ?? [];
    },
    async inspectSession(owner, chatId) {
      if (!deps.cloudBridgeEnabled) return null;
      const bridge = await deps.loadBridge();
      return bridge.inspectChannelSuperAgentChat?.(toDataOwner(owner), chatId) ?? null;
    },
    async searchSessions(owner, query) {
      const all = await personalAgentSessions.listSessions(owner);
      const needle = query.trim().toLowerCase();
      if (!needle) return all;
      return all.filter((s) =>
        s.title.toLowerCase().includes(needle)
        || (s.previewText?.toLowerCase().includes(needle) ?? false)
        || (s.latestArtifactTitle?.toLowerCase().includes(needle) ?? false)
        || s.chatId.toLowerCase().includes(needle),
      );
    },
    createAndRunSession(owner, input) {
      return channelRunner.runTurn(owner, {
        channelId: input.channelId ?? 'personal-agent',
        title: input.title,
        text: input.text,
        hiddenInstructions: input.hiddenInstructions,
        requestId: input.requestId,
        model: input.model,
        paidGenerationPolicy: input.paidGenerationPolicy,
        attachments: input.attachments,
      });
    },
    sendToSession(owner, input) {
      return channelRunner.runTurn(owner, {
        channelId: input.channelId ?? 'personal-agent',
        chatId: input.chatId,
        title: input.title ?? input.text.slice(0, 48),
        text: input.text,
        hiddenInstructions: input.hiddenInstructions,
        requestId: input.requestId,
        model: input.model,
        paidGenerationPolicy: input.paidGenerationPolicy,
        attachments: input.attachments,
      });
    },
    async startAsyncSession(owner, input, onSettled, onProgress?: (event: PersonalAgentProgressEvent) => Promise<void> | void) {
      if (!deps.cloudBridgeEnabled) {
        throw new CloudError('SERVICE_UNAVAILABLE', 'Super Agent is not enabled on this server.', { status: 503 });
      }
      const bridge = await deps.loadBridge();
      const channelId = input.channelId ?? 'personal-agent';
      const session = deps.resolveChannelSession(owner, channelId);
      const trackingActor = await resolveChannelTrackingActor(owner);
      if (bridge.startChannelSuperAgentTurnAsync) {
        return bridge.startChannelSuperAgentTurnAsync(
          toDataOwner(owner),
          session,
          {
            chatId: input.chatId,
            title: input.title,
            text: input.text,
            hiddenInstructions: input.hiddenInstructions,
            requestId: input.requestId,
            model: input.model,
            paidGenerationPolicy: input.paidGenerationPolicy,
            attachments: input.attachments,
          },
          onSettled,
          onProgress,
          trackingActor,
        );
      }
      const settled = await bridge.runChannelSuperAgentTurn(
        toDataOwner(owner),
        session,
        {
          chatId: input.chatId,
          title: input.title,
          text: input.text,
          hiddenInstructions: input.hiddenInstructions,
          requestId: input.requestId,
          model: input.model,
          paidGenerationPolicy: input.paidGenerationPolicy,
          attachments: input.attachments,
        },
        trackingActor,
      );
      void onSettled(settled);
      return { chatId: settled.chatId, state: settled.state };
    },
    stopSession: (owner, chatId) => channelRunner.stopTurn(owner, chatId),
    answerSessionApproval: (owner, chatId, approvalId, accepted) =>
      channelRunner.answerApproval(owner, chatId, approvalId, accepted),
    async renameSession(owner, chatId, title) {
      if (!deps.cloudBridgeEnabled) return false;
      const bridge = await deps.loadBridge();
      return bridge.renameChannelSuperAgentChat?.(toDataOwner(owner), chatId, title) ?? false;
    },
  };

  return { channelRunner, channelDeploy, personalAgentSessions };
}
