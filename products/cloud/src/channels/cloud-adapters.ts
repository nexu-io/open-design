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
import type { AssetLibraryService } from '../services/asset-library-service.ts';
import { getChannelTurnTrackingOwner } from './channel-turn-tracking.ts';
import type { PersonalAgentProgressEvent, PersonalAgentSessionsPort } from './personal-agent-port.ts';
import type {
  ChannelArtifactSummary,
  ChannelDeployPort,
  ChannelDeployTargetKind,
  ChannelOwner,
  ChannelSuperAgentRunner,
  ChannelSuperAgentTurnResult,
  ChannelUploadedAttachment,
} from './types.ts';

const MAX_CHANNEL_ARTIFACT_BYTES = 15 * 1024 * 1024;
const MAX_CHANNEL_INLINE_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_CHANNEL_VIDEO_COVER_BYTES = 2 * 1024 * 1024;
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
): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of body) {
    const buf = Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) return null;
    chunks.push(buf);
  }
  if (total === 0) return null;
  return Buffer.concat(chunks, total);
}

async function disposeAsyncBody(body: AsyncIterable<Uint8Array>): Promise<void> {
  try {
    const destroyable = body as { destroy?: () => void };
    if (typeof destroyable.destroy === 'function') {
      destroyable.destroy();
      return;
    }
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
  opus: 'audio/opus',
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
    async readArtifactBytes(owner, chatId, artifact: ChannelArtifactSummary) {
      // Enforce workspace membership before reading either Asset Library or Shelf/workspace files
      // so revoked members cannot receive bytes via async callbacks.
      const membership = await deps.authStore.findMembership(owner.workspaceId, owner.ownerId).catch(() => {
        // fail-open: membership lookup failure denies artifact byte reads (fail-closed on bytes)
        return null;
      });
      if (!membership) return null;

      const assetRef = extractLibraryAssetRef(artifact, deps.appOrigin);
      if (assetRef) {
        const { assetId, versionId } = assetRef;
        const actor: AuthContext = {
          workspaceId: owner.workspaceId,
          userId: owner.ownerId,
          role: membership.role,
          scopes: ['projects:read', 'assets:read'],
          authMode: deps.authMode,
          authMethod: 'session_cookie',
          entry: 'web',
        };
        const isImageArtifact = artifact.kind === 'asset-image' || /^image\/(?!svg\+xml)/i.test(artifact.mimeType ?? '');
        const maxFileBytes = isImageArtifact ? MAX_CHANNEL_INLINE_IMAGE_BYTES : MAX_CHANNEL_ARTIFACT_BYTES;
        let shouldTryThumbnail = false;
        let openOriginalSkipped = false;

        if (isImageArtifact && deps.assets.getAssetVersionMetadata && deps.assets.openAssetThumbnail) {
          try {
            const meta = await deps.assets.getAssetVersionMetadata(actor, { assetId, versionId }, { allowTrash: true });
            const metaMime = (meta.mimeType || '').split(';')[0]?.trim().toLowerCase() ?? '';
            if (meta.sizeBytes > MAX_CHANNEL_INLINE_IMAGE_BYTES || !INLINE_IMAGE_EXT_BY_MIME[metaMime]) {
              shouldTryThumbnail = true;
              openOriginalSkipped = true;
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
              const bytes = await collectBoundedChunks(opened.body, maxFileBytes);
              if (bytes) {
                const isVideoArtifact =
                  artifact.kind === 'asset-video'
                  || artifact.kind === 'motion-export'
                  || /^video\//i.test(cleanMime);
                let coverImageBytes: Buffer | undefined;
                let coverImageMimeType: string | undefined;
                if (isVideoArtifact && deps.assets.openAssetThumbnail) {
                  try {
                    const videoThumb = await deps.assets.openAssetThumbnail(
                      actor,
                      { assetId, versionId },
                      { spec: 'w320', enqueueOnMiss: false },
                    );
                    if (videoThumb.body) {
                      const thumbMime = (videoThumb.contentType || '').split(';')[0]?.trim().toLowerCase() ?? '';
                      const withinCoverBudget =
                        videoThumb.contentLength === undefined
                        || videoThumb.contentLength <= MAX_CHANNEL_VIDEO_COVER_BYTES;
                      if (videoThumb.cached && INLINE_IMAGE_EXT_BY_MIME[thumbMime] && withinCoverBudget) {
                        const collected = await collectBoundedChunks(videoThumb.body, MAX_CHANNEL_VIDEO_COVER_BYTES);
                        if (collected) {
                          coverImageBytes = collected;
                          coverImageMimeType = thumbMime;
                        }
                      } else {
                        await disposeAsyncBody(videoThumb.body);
                      }
                    }
                  } catch {
                    // fail-open: video cover thumbnail is optional; missing/uncached thumbnail does not block video delivery.
                  }
                }
                return {
                  bytes,
                  mimeType: rawMime,
                  filename: opened.metadata.filename || artifact.title || `artifact-${assetId}`,
                  ...(coverImageBytes
                    ? {
                        coverImageBytes,
                        ...(coverImageMimeType ? { coverImageMimeType } : {}),
                      }
                    : {}),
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
                const thumbBytes = await collectBoundedChunks(thumb.body, MAX_CHANNEL_INLINE_IMAGE_BYTES);
                if (thumbBytes) {
                  return {
                    bytes: thumbBytes,
                    mimeType: thumbMime,
                    filename: withExtension(artifact.title || `artifact-${assetId}`, thumbExt),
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
      const actor: AuthContext = {
        workspaceId: owner.workspaceId,
        userId: owner.ownerId,
        role: membership.role,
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
