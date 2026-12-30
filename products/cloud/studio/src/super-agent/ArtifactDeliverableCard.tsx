import { apiPath } from '../../../shared/public-base';
import { formatMotionDeliverableSubtitle, MotionDeliverableCardTitle, resolveDeliverableStageVideoUrl } from './motionExportCardPresentation';
import { VideoFrameThumbnail } from '../components/ui/VideoFrameThumbnail';
import { downloadGameFile } from './gameDownload';
import { embeddedEditors } from '../gameHostBoundary/editor';
import { gamePortalRoot } from '../gameHostBoundary/chrome';
import { Button } from 'open-design-ui/button';
import { gameFetch } from '../gameHostBoundary/api';
import { Slider } from 'open-design-ui/slider';
import { detectGameAssetPreview } from '../../../shared/game-asset-preview';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { OPENTV_WORKSPACE_HEADER } from '../../../packages/opentv-contracts';
import {
  RiArrowDownSLine,
  RiArrowRightSLine,
  RiArrowRightUpLine,
  RiDownload2Line,
  RiExternalLinkLine,
  RiFolderOpenLine,
  RiLink,
  RiLoader4Line,
  RiPaletteLine,
  RiPlayFill,
  RiShareForwardLine,
  RiUpload2Line,
} from 'open-design-ui/icons';
import {
  DESIGN_PREVIEW_RENEW_MARGIN_MS,
  designPreviewHref,
  designPreviewRenewAfterMs,
  designRoutes,
  parseDesignPreviewTokenClaims,
  type DesignExportFormat,
} from '../../../shared/design-project';
import { gameGenreLabels, type GameGenre } from '../../../shared/game-contract';
import { isPlayableAdArtifact, type SuperAgentArtifact } from '../../../shared/super-agent';
import { isTvStudioArtifact, readValidTvWorkspaceId } from '../../../shared/tv-studio-host';
import type { WebPublishTargetKind } from '../../../shared/web-publish';
import { Menu, MenuItem } from '../components/ui/Menu';
import { Tooltip } from '../components/ui/Tooltip';
import { WebPublishPopover } from '../components/WebPublishPopover';
import { resolveRemixOutputRevision } from '../motion/game/gameSkins';
import { trackSuperAgentDownloadClick } from './superAgentDownloadTracking';
import { designClient } from '../design/designClient';
import { ScaledPreviewThumb } from '../design/ScaledPreviewThumb';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { useAccountSummary } from '../motion/AccountSettings';
import { modelDisplayLabel } from '../motion/generationLabels';
import { getPrivateCacheEpoch, subscribePrivateCacheInvalidation } from '../motion/swrCache';
import { isMediaArtifact, mediaDownloadExtension, type MotionExportVersionMeta } from './assetPresentation';
import { handleMotionExportDownload, resolveMotionExportDownloadUrl, resolveMotionExportPlayUrl } from './motionExportUrls';
import { buildGamePublishOpenInput, resolveGameCloudTarget, resolvePublishableGameId } from './gamePublish/gamePublishEntry';
import { gamePublishActions, useGamePublishSession } from './gamePublish/gamePublishStore';
import { copyTextToClipboard } from '../utils/clipboard';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { isKnownCloudGuest, useCloudDisklessMode } from '../utils/cloudRuntime';
import { apiUrl } from '../../../shared/api-paths';
import { assetImageCoverCandidateUrls, isUncommittedMidTurnPilotMedia } from './imagePreviewReadiness';
import { createDesignCloudClient, resolveDesignCloudRuntime } from '../../../packages/opendesign-studio/src/providers/design-cloud-client';
import { cloudExportMenuItems, type CloudExportFormat } from '../../../packages/opendesign-studio/src/runtime/cloud-export-menu';
import {
  CLOUD_DESIGN_EXPORT_ICONS,
  CLOUD_DESIGN_EXPORT_LABELS,
  cloudDesignExportItemHint,
  detectCloudDesignDeckHtml,
  exportCloudDesignAsPrintPdf,
  runCloudDesignBrowserExport,
} from '../opendesign/cloudExportBridge';
import { formatAudioClock, isInlineAudioArtifact, isLightboxMediaArtifact, MediaPreviewLightbox, normalizeMediaUrl, resolveArtifactMediaUrl, useInlineAudioPlayer } from './MediaPreviewLightbox';
import { PreviewLinkContext } from './PreviewLink';
import { parseExplicitTvAssetArtifactUrl } from './tvCanvasCompanion';

export type DeliverableTone = 'agent' | 'coding' | 'image' | 'video' | 'audio';

export type ArtifactDeliverableMeta = {
  icon: string;
  tone: DeliverableTone;
  typeLabel: string;
  primaryActionLabel: string;
  primaryActionIcon: string;
};

export type ArtifactCloudTarget = { targetKind: WebPublishTargetKind; revision?: string; targetId: string; embedUrl?: string; filePath?: string };

export function artifactDeliverableMeta(artifact: SuperAgentArtifact): ArtifactDeliverableMeta {
  switch (artifact.kind) {
    case 'design-project':
      if (artifact.scenario === 'deck') {
        return {
          icon: 'slideshow-line',
          tone: 'audio',
          typeLabel: 'Slide deck',
          primaryActionLabel: 'Open editor',
          primaryActionIcon: 'slideshow-line',
        };
      }
      if (artifact.scenario === 'document') {
        return {
          icon: 'file-text-line',
          tone: 'audio',
          typeLabel: 'Document',
          primaryActionLabel: 'Open editor',
          primaryActionIcon: 'file-text-line',
        };
      }
      if (artifact.scenario === 'poster') {
        return {
          icon: 'file-image-line',
          tone: 'image',
          typeLabel: 'Poster',
          primaryActionLabel: 'Open editor',
          primaryActionIcon: 'file-image-line',
        };
      }
      return {
        icon: 'layout-line',
        tone: 'agent',
        typeLabel: 'Interactive Prototype',
        primaryActionLabel: 'Open editor',
        primaryActionIcon: 'layout-line',
      };
    case 'motion-project':
      return {
        icon: 'movie-line',
        tone: 'video',
        typeLabel: 'Editable project',
        primaryActionLabel: 'Open editor',
        primaryActionIcon: 'movie-line',
      };
    case 'motion-export':
      return {
        icon: 'clapperboard-line',
        tone: 'video',
        typeLabel: 'Motion Video',
        primaryActionLabel: 'Play',
        primaryActionIcon: 'play-fill',
      };
    case 'asset-3d':
      return {
        icon: 'box-3-line',
        tone: 'agent',
        typeLabel: '3D',
        primaryActionLabel: 'Preview',
        primaryActionIcon: 'eye-line',
      };
    case 'workspace-file': {
      if (artifact.downloadUrl && !artifact.rootKey) {
        const lower = (artifact.filePath ?? artifact.title).toLowerCase();
        if (lower.endsWith('.pptx')) {
          return { icon: 'slideshow-line', tone: 'audio', typeLabel: 'PPTX', primaryActionLabel: 'Download', primaryActionIcon: 'download-2-line' };
        }
        if (lower.endsWith('.pdf')) {
          return { icon: 'file-text-line', tone: 'audio', typeLabel: 'PDF', primaryActionLabel: 'Download', primaryActionIcon: 'download-2-line' };
        }
        if (lower.endsWith('.zip')) {
          return { icon: 'download-2-line', tone: 'agent', typeLabel: 'ZIP', primaryActionLabel: 'Download', primaryActionIcon: 'download-2-line' };
        }
        if (lower.endsWith('.html') || lower.endsWith('.htm')) {
          return { icon: 'global-line', tone: 'coding', typeLabel: 'HTML', primaryActionLabel: 'Download', primaryActionIcon: 'download-2-line' };
        }
        if (lower.endsWith('.png') || lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.webp')) {
          return { icon: 'image-line', tone: 'image', typeLabel: 'Image', primaryActionLabel: 'Download', primaryActionIcon: 'download-2-line' };
        }
        return { icon: 'file-line', tone: 'agent', typeLabel: 'File', primaryActionLabel: 'Download', primaryActionIcon: 'download-2-line' };
      }
      const kind = detectGameAssetPreview(artifact.filePath ?? artifact.title);
      return {
        icon: kind === 'glb' || kind === 'model' ? 'box-3-line' : 'file-line',
        tone: 'agent',
        typeLabel: kind === 'glb' || kind === 'model' ? '3D' : 'File',
        primaryActionLabel: 'Preview',
        primaryActionIcon: 'eye-line',
      };
    }
    case 'asset-image':
      return {
        icon: 'image-line',
        tone: 'image',
        typeLabel: 'Image Artwork',
        primaryActionLabel: 'Preview',
        primaryActionIcon: 'eye-line',
      };
    case 'asset-video':
      return {
        icon: 'film-line',
        tone: 'video',
        typeLabel: 'Video Asset',
        primaryActionLabel: 'Play',
        primaryActionIcon: 'play-fill',
      };
    case 'asset-audio':
      return {
        icon: 'music-2-line',
        tone: 'audio',
        typeLabel: 'Audio Track',
        primaryActionLabel: 'Play',
        primaryActionIcon: 'play-fill',
      };
    case 'brand-kit':
      return {
        icon: 'palette-line',
        tone: 'image',
        typeLabel: 'Brand Kit',
        primaryActionLabel: 'Preview',
        primaryActionIcon: 'eye-line',
      };
    case 'game-project':
      return {
        icon: 'gamepad-line',
        tone: 'agent',
        typeLabel: 'HTML Game',
        primaryActionLabel: 'Play game',
        primaryActionIcon: 'play-fill',
      };
    case 'web':
      if (isTvStudioArtifact(artifact)) {
        return {
          icon: 'clapperboard-line',
          tone: 'video',
          typeLabel: 'Short Drama Studio',
          primaryActionLabel: 'Open editor',
          primaryActionIcon: 'clapperboard-line',
        };
      }
      return {
        icon: 'global-line',
        tone: 'coding',
        typeLabel: 'Web Page',
        primaryActionLabel: 'Preview',
        primaryActionIcon: 'eye-line',
      };
    default:
      return {
        icon: 'file-line',
        tone: 'agent',
        typeLabel: 'Artifact',
        primaryActionLabel: 'Open',
        primaryActionIcon: 'arrow-right-up-line',
      };
  }
}

export function resolveArtifactCloudTarget(artifact: SuperAgentArtifact): ArtifactCloudTarget | null {
  if (artifact.kind === 'game-project') {
    const gameTarget = resolveGameCloudTarget(artifact);
    return gameTarget ? { targetKind: 'game', ...gameTarget } : null;
  }
  if (artifact.kind === 'design-project' && artifact.projectId) {
    return { targetKind: 'design', targetId: artifact.projectId, filePath: artifact.entry };
  }
  if (artifact.kind === 'motion-project' && artifact.projectId) {
    return { targetKind: 'motion', targetId: artifact.projectId, filePath: artifact.entry };
  }
  return null;
}

const RAW_ARTIFACT_SUBTITLES = new Set([
  'prototype',
  'website',
  'deck',
  'document',
  'game',
  'motion',
  'video',
  'image',
  'audio',
  '3d',
  'brand-kit',
  'design-project',
  'motion-project',
  'game-project',
  'game studio',
  'design studio',
  'motion studio',
  'short drama studio',
  'tv studio',
]);

const MODEL_ROUTING_PREFIX_RE = /^(?:account|opendesign|cloud|fal|atlascloud|openai|google|bytedance|elevenlabs|minimax|kling|runway|luma|vidu|suno|codex|custom|script|service):/i;

export function cleanArtifactModelPart(raw: string): string {
  const stripped = raw.replace(/^(?:script|service):/i, '');
  const display = modelDisplayLabel(undefined, stripped) ?? stripped;
  return display
    .replace(/\bGpt\b/g, 'GPT')
    .replace(/\bTts\b/g, 'TTS')
    .replace(/\bAsr\b/g, 'ASR')
    .replace(/\bHd\b/g, 'HD')
    .replace(/\b3d\b/gi, '3D')
    .replace(/\bOpendesign\b/gi, 'OpenDesign')
    .replace(/\bElevenlabs\b/gi, 'ElevenLabs')
    .replace(/\bV(\d)/g, 'v$1');
}

export function formatArtifactSubDetail(rawSub: string, t: (key: string) => string): string {
  if (!rawSub) return '';
  const parts = rawSub
    .split('·')
    .map(part => part.trim())
    .filter(part => part && !RAW_ARTIFACT_SUBTITLES.has(part.toLowerCase()))
    .map(part => {
      if (MODEL_ROUTING_PREFIX_RE.test(part)) {
        return cleanArtifactModelPart(part);
      }
      const genreKey = part.toLowerCase() as GameGenre;
      const mappedGenre = Object.hasOwn(gameGenreLabels, genreKey) ? gameGenreLabels[genreKey] : undefined;
      return mappedGenre ? t(mappedGenre) : t(part);
    });
  return parts.join(' · ');
}

function formatArtifactCardSubtitle(artifact: SuperAgentArtifact, t: (key: string) => string): string {
  const meta = artifactDeliverableMeta(artifact);
  const localizedType = t(meta.typeLabel);
  const rawSub = (artifact.subtitle ?? '').trim();
  const subDetail = artifact.animation || formatArtifactSubDetail(rawSub, t);
  const effectiveSubDetail = subDetail && subDetail.toLowerCase() !== localizedType.toLowerCase()
    ? subDetail
    : '';
  const orientationTag = artifact.kind === 'game-project' && artifact.scenario === 'portrait'
    ? t('Portrait 9:16')
    : '';
  if (isPlayableAdArtifact(artifact)) {
    return orientationTag ? `${t('Ad-revenue game')} · ${orientationTag}` : t('Ad-revenue game');
  }
  if (artifact.kind === 'game-project' && effectiveSubDetail) {
    return orientationTag ? `${effectiveSubDetail} · ${orientationTag}` : effectiveSubDetail;
  }
  if (effectiveSubDetail) {
    return orientationTag
      ? `${localizedType} · ${effectiveSubDetail} · ${orientationTag}`
      : `${localizedType} · ${effectiveSubDetail}`;
  }
  return orientationTag ? `${localizedType} · ${orientationTag}` : localizedType;
}

function resolveMediaDownloadUrl(artifact: SuperAgentArtifact, cloud = false): string | undefined {
  if (artifact.kind === 'motion-export') {
    return resolveMotionExportDownloadUrl(artifact, cloud);
  }
  if (artifact.kind === 'workspace-file' && artifact.downloadUrl) {
    return normalizeMediaUrl(artifact.downloadUrl) ?? undefined;
  }
  if (isMediaArtifact(artifact.kind)) {
    const raw = artifact.downloadUrl || (artifact.url ? appendDownloadParam(artifact.url) : undefined);
    return raw ? (normalizeMediaUrl(raw) ?? undefined) : undefined;
  }
  return undefined;
}

export function safeFilenameSlug(title: string, fallback: string): string {
  const cleaned = title
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return cleaned || fallback;
}

export function appendDownloadParam(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    if (!parsed.searchParams.has('download')) {
      parsed.searchParams.set('download', '1');
    }
    return parsed.origin === window.location.origin
      ? `${parsed.pathname}${parsed.search}${parsed.hash}`
      : parsed.href;
  } catch {
    if (/[?&]download=/.test(rawUrl)) return rawUrl;
    return rawUrl.includes('?') ? `${rawUrl}&download=1` : `${rawUrl}?download=1`;
  }
}

export async function triggerFetchDownload(
  url: string,
  fallbackFilename: string,
  init?: RequestInit,
): Promise<string> {
  const root = gamePortalRoot();
  const res = init ? await gameFetch(url, init) : await gameFetch(url);
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload.error) message = payload.error;
    } catch {
      // Non-JSON error body; keep HTTP status.
    }
    throw new Error(message);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') ?? '';
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;\s]+)/i);
  const plainMatch = disposition.match(/filename="([^"]+)"/i);
  const filename = utf8Match?.[1]
    ? decodeURIComponent(utf8Match[1])
    : plainMatch?.[1] || fallbackFilename;
  if (!root.isConnected) throw new DOMException('Download cancelled', 'AbortError');
  const href = URL.createObjectURL(blob);
  downloadGameFile(href, filename, root);
  setTimeout(() => URL.revokeObjectURL(href), 1500);
  return filename;
}

const DECK_EXPORT_OPTIONS: { format: DesignExportFormat; label: string; icon: string }[] = [
  { format: 'pdf', label: 'Export PDF', icon: 'file-line' },
  { format: 'pptx', label: 'Export PPTX', icon: 'slideshow-line' },
  { format: 'html', label: 'Export HTML', icon: 'global-line' },
  { format: 'zip', label: 'Export ZIP', icon: 'download-2-line' },
];

const DOCUMENT_EXPORT_OPTIONS: { format: DesignExportFormat; label: string; icon: string }[] = [
  { format: 'pdf', label: 'Export PDF', icon: 'file-line' },
  { format: 'html', label: 'Export HTML', icon: 'global-line' },
  { format: 'zip', label: 'Export ZIP', icon: 'download-2-line' },
];

const POSTER_EXPORT_OPTIONS: { format: DesignExportFormat; label: string; icon: string }[] = [
  { format: 'png', label: 'Export PNG', icon: 'image-line' },
  { format: 'pdf', label: 'Export PDF', icon: 'file-line' },
  { format: 'html', label: 'Export HTML', icon: 'global-line' },
  { format: 'zip', label: 'Export ZIP', icon: 'download-2-line' },
];

const WEB_EXPORT_OPTIONS: { format: DesignExportFormat; label: string; icon: string }[] = [
  { format: 'zip', label: 'Export ZIP', icon: 'download-2-line' },
  { format: 'html', label: 'Export HTML', icon: 'global-line' },
  { format: 'open-design', label: 'OpenDesign ZIP', icon: 'layout-line' },
];

// PDF, PNG and PPTX render via a local headless browser and return HTTP 501 in legacy cloud mode (design-projects.ts).
// OpenDesign Cloud (`opendesignCloudEnabled`) uses the pure-browser export pipeline from `packages/opendesign-studio`.
const CLOUD_SUPPORTED_DESIGN_EXPORT_FORMATS = new Set<DesignExportFormat>(['html', 'zip', 'open-design']);

export type ArtifactDeliverableCardProps = {
  artifact: SuperAgentArtifact;
  previewGallery?: SuperAgentArtifact[];
  chatId?: string | null;
  layout?: 'default' | 'hero' | 'compact-motion-project';
  motionExportMeta?: MotionExportVersionMeta;
  generating?: boolean;
  isActiveInViewer?: boolean;
  onOpenArtifactId: (artifactId: string) => void;
  onCopyText?: (text: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onOpenAccountSettings?: () => void;
  onOpenInDesignStudio?: (projectId: string) => void;
  onOpenInMotionStudio?: (projectId: string) => void;
  onOpenInAssets?: (assetId: string, versionId?: string) => void;
  onOpenInBrandKit?: (kitId?: string) => void;
};

const DESIGN_PREVIEW_FALLBACK_RENEW_MS = 45 * 60_000;
const DESIGN_PREVIEW_MIN_RENEW_MS = 60_000;
const DESIGN_PREVIEW_POLL_INTERVAL_MS = 60_000;
const MAX_DESIGN_PREVIEW_AUTH_RETRIES = 2;
/** A new expiry at least this long after the last recovery starts a fresh retry-burst budget. */
const DESIGN_PREVIEW_AUTH_RETRY_WINDOW_MS = 5 * 60_000;

type CachedCloudDesignPreview = {
  previewBase: string;
  entry: string;
  /** Local clock timestamp when the server freshly minted `previewBase` in this browser session. */
  receivedAt: number;
  /** Duration after `receivedAt` before renewing (derived from `exp - iat` minus margin, clock-skew safe). */
  renewAfterMs: number;
};

const cachedCloudDesignPreviewUrls = new Map<string, CachedCloudDesignPreview>();
let designPreviewCacheInvalidationBound = false;

function ensureDesignPreviewCacheInvalidation(): void {
  if (designPreviewCacheInvalidationBound) return;
  designPreviewCacheInvalidationBound = true;
  subscribePrivateCacheInvalidation(() => {
    cachedCloudDesignPreviewUrls.clear();
  });
}

/** Clears the module-level cloud design preview cache (test-only helper). */
export function clearCachedCloudDesignPreviewUrlsForTest(): void {
  cachedCloudDesignPreviewUrls.clear();
}

function extractSignedPreviewBase(url?: string | null): string | null {
  if (!url) return null;
  const match = url.match(/^(.*\/~t\/[^/?#]+\/)/);
  return match?.[1] ?? null;
}

function appendPreviewRev(baseUrl: string, revision?: string): string {
  const clean = baseUrl.split('#')[0] ?? baseUrl;
  if (!revision) return clean;
  if (/[?&]rev=/.test(clean)) return clean.replace(/([?&]rev=)[^&]*/, `$1${encodeURIComponent(revision)}`);
  return `${clean}${clean.includes('?') ? '&' : '?'}rev=${encodeURIComponent(revision)}`;
}

type ResolvedDesignPreviewState = {
  url: string;
  receivedAt: number;
  renewAfterMs: number;
};

type PreviewResolutionState = {
  scopeKey: string;
  preview: ResolvedDesignPreviewState | null;
  stopPolling: boolean;
};

function isPreviewEntryFresh(entry: ResolvedDesignPreviewState | null, now = Date.now()): boolean {
  return Boolean(entry && now - entry.receivedAt < entry.renewAfterMs);
}

function isPermanentDesignPreviewError(error: unknown): boolean {
  const status = error && typeof error === 'object' && 'status' in error
    ? Number((error as { status?: unknown }).status)
    : NaN;
  return status === 401 || status === 403 || status === 404;
}

function useDesignArtifactPreviewUrl(
  artifact: SuperAgentArtifact,
  enabled: boolean,
  cloud: boolean,
): { url: string | null; onAuthExpired: () => void } {
  ensureDesignPreviewCacheInvalidation();
  const [cacheEpoch, setCacheEpoch] = useState(() => getPrivateCacheEpoch());
  const projectId = artifact.kind === 'design-project' ? artifact.projectId : undefined;
  const entry = artifact.entry || 'index.html';
  const revision = artifact.revision || (artifact.updatedAt ? String(artifact.updatedAt) : undefined);
  const scopeKey = enabled && projectId
    ? `${cloud ? 'cloud' : 'local'}:${cacheEpoch}:${projectId}:${entry}:${revision ?? ''}`
    : '';

  const rejectedUrlsRef = useRef<Set<string>>(new Set());
  const authRetryStateRef = useRef({ count: 0, lastAttemptAt: 0 });
  const inFlightRef = useRef<{ scopeKey: string; promise: Promise<void> } | null>(null);
  const mountedRef = useRef(true);
  const scopeKeyRef = useRef(scopeKey);
  scopeKeyRef.current = scopeKey;
  const artifactUrlRef = useRef(artifact.url);
  artifactUrlRef.current = artifact.url;

  const computeSync = useCallback((now = Date.now()): ResolvedDesignPreviewState | null => {
    if (!enabled || !projectId || !scopeKey) return null;
    if (!cloud) {
      return {
        url: appendPreviewRev(designRoutes.raw(projectId, entry), revision),
        receivedAt: now,
        renewAfterMs: Number.POSITIVE_INFINITY,
      };
    }
    if (isKnownCloudGuest()) return null;
    const cached = cachedCloudDesignPreviewUrls.get(projectId);
    if (cached && now - cached.receivedAt < cached.renewAfterMs) {
      const candidateUrl = appendPreviewRev(`${cached.previewBase}${entry || cached.entry}`, revision);
      if (!rejectedUrlsRef.current.has(candidateUrl)) {
        return {
          url: candidateUrl,
          receivedAt: cached.receivedAt,
          renewAfterMs: cached.renewAfterMs,
        };
      }
    }
    if (artifact.url && !rejectedUrlsRef.current.has(artifact.url)) {
      const claims = parseDesignPreviewTokenClaims(artifact.url);
      const expMs = claims ? claims.exp * 1000 : null;
      if (expMs !== null && expMs > now + DESIGN_PREVIEW_RENEW_MARGIN_MS) {
        const candidateUrl = appendPreviewRev(artifact.url, revision);
        if (!rejectedUrlsRef.current.has(candidateUrl)) {
          const lifetimeRenewMs = designPreviewRenewAfterMs(artifact.url) ?? DESIGN_PREVIEW_FALLBACK_RENEW_MS;
          const remainingRenewMs = expMs - now - DESIGN_PREVIEW_RENEW_MARGIN_MS;
          const renewAfterMs = Math.max(Math.min(lifetimeRenewMs, remainingRenewMs), DESIGN_PREVIEW_MIN_RENEW_MS);
          const signedBase = extractSignedPreviewBase(artifact.url);
          if (signedBase) {
            // Seed the module cache with the initial signed preview base so routine token
            // rotation on `opendesign_present` or chat sync keeps the loaded iframe stable.
            cachedCloudDesignPreviewUrls.set(projectId, {
              previewBase: signedBase,
              entry,
              receivedAt: now,
              renewAfterMs,
            });
          }
          return {
            url: candidateUrl,
            receivedAt: now,
            renewAfterMs,
          };
        }
      }
    }
    return null;
  }, [enabled, projectId, scopeKey, cloud, artifact.url, entry, revision]);

  const [resolution, setResolution] = useState<PreviewResolutionState>(() => ({
    scopeKey,
    preview: computeSync(),
    stopPolling: false,
  }));
  const resolutionRef = useRef(resolution);
  resolutionRef.current = resolution;

  const commitResolution = useCallback((next: PreviewResolutionState) => {
    resolutionRef.current = next;
    setResolution(next);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchFreshPreview = useCallback(async (
    expectedScopeKey: string,
    options: { rethrowTransient?: boolean; resetAuthRetries?: boolean } = {},
  ) => {
    if (!enabled || !projectId || !cloud || !expectedScopeKey) return;
    if (isKnownCloudGuest()) {
      if (resolutionRef.current.scopeKey === expectedScopeKey) {
        commitResolution({ scopeKey: expectedScopeKey, preview: null, stopPolling: true });
      }
      return;
    }
    if (inFlightRef.current?.scopeKey === expectedScopeKey) {
      return inFlightRef.current.promise;
    }
    let transientError: unknown = null;
    let succeeded = false;
    const run = (async () => {
      try {
        const res = await designClient.getProject(projectId);
        // Check active scope BEFORE writing the module cache so an in-flight response from a
        // previous account/workspace or project cannot poison the new scope.
        if (!mountedRef.current || scopeKeyRef.current !== expectedScopeKey || !res?.project) return;
        const nextHref = designPreviewHref(res.project, entry || res.project.entry || 'index.html');
        if (!nextHref) return;
        const receivedAt = Date.now();
        const renewAfterMs = designPreviewRenewAfterMs(res.project.previewBase ?? nextHref) ?? DESIGN_PREVIEW_FALLBACK_RENEW_MS;
        if (res.project.previewBase) {
          cachedCloudDesignPreviewUrls.set(projectId, {
            previewBase: res.project.previewBase,
            entry: res.project.entry || 'index.html',
            receivedAt,
            renewAfterMs,
          });
        }
        const nextUrl = appendPreviewRev(nextHref, res.project.revision || revision);
        rejectedUrlsRef.current.delete(nextUrl);
        commitResolution({
          scopeKey: expectedScopeKey,
          preview: {
            url: nextUrl,
            receivedAt,
            renewAfterMs,
          },
          stopPolling: false,
        });
        succeeded = true;
      } catch (error) {
        if (!mountedRef.current || scopeKeyRef.current !== expectedScopeKey) return;
        if (isPermanentDesignPreviewError(error)) {
          commitResolution({ scopeKey: expectedScopeKey, preview: null, stopPolling: true });
          return;
        }
        // fail-open: transient errors keep card compact without mounting an expired URL; polling applies backoff
        transientError = error;
      }
    })();
    inFlightRef.current = { scopeKey: expectedScopeKey, promise: run };
    try {
      await run;
    } finally {
      if (inFlightRef.current?.promise === run) inFlightRef.current = null;
    }
    // Only a scheduled proactive renewal clears the burst budget; reactive recoveries keep counting
    // so a preview host that rejects every newly minted token cannot trigger an infinite retry loop.
    if (succeeded && options.resetAuthRetries) {
      authRetryStateRef.current = { count: 0, lastAttemptAt: 0 };
    }
    if (options.rethrowTransient && transientError) {
      throw transientError;
    }
  }, [enabled, projectId, cloud, entry, revision, commitResolution]);

  useEffect(() => {
    authRetryStateRef.current = { count: 0, lastAttemptAt: 0 };
    const sync = computeSync();
    const guest = cloud && isKnownCloudGuest();
    commitResolution({ scopeKey, preview: sync, stopPolling: guest });
    if (!enabled || !projectId || !cloud || sync || guest) return;
    void fetchFreshPreview(scopeKey);
  }, [enabled, projectId, cloud, scopeKey, computeSync, commitResolution, fetchFreshPreview]);

  useEffect(() => {
    if (!enabled || !cloud) return;
    return subscribePrivateCacheInvalidation(() => {
      // Reject the pre-switch artifact URL so an old-workspace token is never resurrected synchronously.
      const prevArtifactUrl = artifactUrlRef.current;
      rejectedUrlsRef.current = prevArtifactUrl ? new Set([prevArtifactUrl]) : new Set();
      authRetryStateRef.current = { count: 0, lastAttemptAt: 0 };
      setCacheEpoch(prev => Math.max(prev + 1, getPrivateCacheEpoch()));
    });
  }, [enabled, cloud]);

  const pollingEnabled = Boolean(
    enabled
    && projectId
    && cloud
    && scopeKey
    && !resolution.stopPolling
    && !isKnownCloudGuest(),
  );

  useVisibilityPolling(
    async () => {
      if (!enabled || !projectId || !cloud || !scopeKey) return;
      const current = resolutionRef.current;
      if (current.scopeKey === scopeKey && isPreviewEntryFresh(current.preview)) return;
      cachedCloudDesignPreviewUrls.delete(projectId);
      if (current.scopeKey === scopeKey && !isPreviewEntryFresh(current.preview)) {
        commitResolution({ ...current, preview: null });
      }
      await fetchFreshPreview(scopeKey, { rethrowTransient: true, resetAuthRetries: true });
    },
    {
      enabled: pollingEnabled,
      intervalMs: DESIGN_PREVIEW_POLL_INTERVAL_MS,
      immediate: false,
      resetKey: scopeKey,
    },
  );

  const handleAuthExpired = useCallback(() => {
    if (!enabled || !projectId || !cloud || !scopeKey) return;
    const currentUrl = resolutionRef.current.scopeKey === scopeKey ? resolutionRef.current.preview?.url : undefined;
    if (currentUrl) rejectedUrlsRef.current.add(currentUrl);
    if (artifactUrlRef.current) rejectedUrlsRef.current.add(artifactUrlRef.current);
    cachedCloudDesignPreviewUrls.delete(projectId);
    const now = Date.now();
    if (
      authRetryStateRef.current.count > 0
      && now - authRetryStateRef.current.lastAttemptAt >= DESIGN_PREVIEW_AUTH_RETRY_WINDOW_MS
    ) {
      // The previous token stayed healthy long enough to be a new expiry cycle, not a tight failure burst.
      authRetryStateRef.current = { count: 0, lastAttemptAt: 0 };
    }
    if (authRetryStateRef.current.count >= MAX_DESIGN_PREVIEW_AUTH_RETRIES) {
      commitResolution({ scopeKey, preview: null, stopPolling: true });
      return;
    }
    authRetryStateRef.current = {
      count: authRetryStateRef.current.count + 1,
      lastAttemptAt: now,
    };
    commitResolution({ scopeKey, preview: null, stopPolling: false });
    void fetchFreshPreview(scopeKey);
  }, [enabled, projectId, cloud, scopeKey, commitResolution, fetchFreshPreview]);

  // Never render a stale URL from a previous scope, and never fall back to computeSync() once
  // the current scope has already expired or been invalidated (prevents clock-skew resurrection).
  const activeUrl = !scopeKey
    ? null
    : !cloud
      ? appendPreviewRev(designRoutes.raw(projectId!, entry), revision)
      : resolution.scopeKey === scopeKey
        ? (isPreviewEntryFresh(resolution.preview) ? resolution.preview!.url : null)
        : (computeSync()?.url ?? null);

  return { url: activeUrl, onAuthExpired: handleAuthExpired };
}

/**
 * Universal post-task deliverable card inside the Super Agent conversation stream.
 * Guides users from any generated artifact (HTML game, Design prototype/deck,
 * Motion video, media asset, Brand Kit, or web page) straight into Preview/Play,
 * OpenDesign Cloud deploy & sharing, or direct export/download.
 */
function withGameCoverQuery(url: string, pinnedRevision?: string, cacheBuster?: string): string {
  const isRelative = url.startsWith('/');
  if (!isRelative && !/^https?:/i.test(url)) return url;
  let parsed: URL;
  try {
    parsed = new URL(url, 'http://studio.local');
  } catch {
    return url;
  }
  const isPlayAsset = /^\/(?:motion-api|cloud-api|api)\/games\/[^/]+\/play(?:\/|$)/.test(parsed.pathname);
  if (!isPlayAsset) return url;
  if (pinnedRevision && !parsed.searchParams.has('revision') && !parsed.searchParams.has('rev')) {
    parsed.searchParams.set('revision', pinnedRevision);
  }
  if (cacheBuster && cacheBuster !== pinnedRevision && !parsed.searchParams.has('updatedAt')) {
    // `/play/*` interprets `rev`/`revision` as a Shelf file revision; use `updatedAt` for cache-busting.
    parsed.searchParams.set('updatedAt', cacheBuster);
  }
  return isRelative ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.href;
}

function buildCoverCandidates(artifact: SuperAgentArtifact): string[] {
  const candidates: string[] = [];
  const pushUnique = (raw?: string | null) => {
    if (!raw) return;
    const normalized = normalizeMediaUrl(raw);
    if (normalized && !candidates.includes(normalized)) {
      candidates.push(normalized);
    }
  };

  if (artifact.kind === 'game-project') {
    const pinnedRevision = resolveGameCloudTarget(artifact)?.revision;
    if (artifact.previewUrl) {
      pushUnique(withGameCoverQuery(artifact.previewUrl, pinnedRevision, artifact.revision));
    }
    if (artifact.projectId) {
      const base = `/motion-api/games/${encodeURIComponent(artifact.projectId)}/play`;
      pushUnique(withGameCoverQuery(`${base}/assets/cover.png`, pinnedRevision, artifact.revision));
      pushUnique(withGameCoverQuery(`${base}/cover.webp`, pinnedRevision, artifact.revision));
    }
    return candidates;
  }

  if (artifact.kind === 'asset-image') {
    for (const url of assetImageCoverCandidateUrls(artifact)) pushUnique(url);
    return candidates;
  }
  if (artifact.previewUrl) pushUnique(artifact.previewUrl);
  return candidates;
}

/**
 * A game whose turn ended while it was still building and never produced a playable revision (OPEND-6782): the card
 * reports it as unfinished instead of offering the starter kit for play, publish, share or export.
 */
function isUnfinishedGameArtifact(artifact: SuperAgentArtifact): boolean {
  return artifact.kind === 'game-project' && artifact.buildPhase === 'building' && !artifact.playableRevision;
}

export function ArtifactDeliverableCard({
  artifact,
  previewGallery,
  chatId = null,
  layout = 'default',
  motionExportMeta,
  generating = false,
  isActiveInViewer = false,
  onOpenArtifactId,
  onCopyText,
  onNotify,
  onOpenAccountSettings,
  onOpenInDesignStudio: _onOpenInDesignStudio,
  onOpenInMotionStudio: _onOpenInMotionStudio,
  onOpenInAssets,
  onOpenInBrandKit,
}: ArtifactDeliverableCardProps) {
  const { t, locale } = useI18n();
  const [exportBusy, setExportBusy] = useState(false);
  const [cloudExportProgress, setCloudExportProgress] = useState<{ done: number; total: number } | null>(null);
  const [cloudDeckDetected, setCloudDeckDetected] = useState<boolean | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const deckDetectAbortRef = useRef<AbortController | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const [exported, setExported] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [coverIdx, setCoverIdx] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    setCoverIdx(0);
  }, [artifact.id, artifact.revision, artifact.previewUrl, artifact.url, generating]);

  useEffect(() => {
    setCloudDeckDetected(null);
    deckDetectAbortRef.current?.abort();
    deckDetectAbortRef.current = null;
  }, [artifact.projectId, artifact.entry, artifact.revision]);

  useEffect(() => () => {
    exportAbortRef.current?.abort();
    exportAbortRef.current = null;
    deckDetectAbortRef.current?.abort();
    deckDetectAbortRef.current = null;
  }, []);

  const meta = artifactDeliverableMeta(artifact);
  const isHero = layout === 'hero';
  const unfinishedGame = isUnfinishedGameArtifact(artifact);
  const compactProject = layout === 'compact-motion-project';
  const subtitleText = formatMotionDeliverableSubtitle(artifact, motionExportMeta, locale, t, formatAudioClock)
    ?? (unfinishedGame ? t('The Agent stopped before finishing this game.') : formatArtifactCardSubtitle(artifact, t));
  const cloud = useCloudDisklessMode();
  const opendesignCloudEnabled = useCloudFeatureEnabled('opendesignCloud') && cloud;
  const opentvCloudEnabled = useCloudFeatureEnabled('opentvCloud') && cloud;
  const { tvWorkspaceId: contextTvWorkspaceId, onOpenMediaArtifact } = useContext(PreviewLinkContext);
  const { account: workspaceAccount } = useAccountSummary({ eager: false, enabled: false });
  const activeTvWorkspaceId = readValidTvWorkspaceId(
    workspaceAccount?.activeWorkspace?.externalWorkspaceId ?? workspaceAccount?.activeWorkspace?.id ?? null,
  );
  const tvAssetRef = parseExplicitTvAssetArtifactUrl(artifact.url);
  const isTeamWorkspaceAdmin =
    workspaceAccount?.activeWorkspace?.workspaceType === 'team' &&
    (workspaceAccount.activeWorkspace.role === 'owner' || workspaceAccount.activeWorkspace.role === 'admin');
  const canManageGameShare =
    artifact.kind !== 'game-project' || isTeamWorkspaceAdmin || artifact.isOwner !== false;
  const cloudTarget =
    !unfinishedGame && (!cloud || artifact.kind === 'motion-project') && canManageGameShare
      ? resolveArtifactCloudTarget(artifact)
      : null;
  // Game publish wizard: only local workspace game projects can be packaged/published to platforms.
  const publishGameId = !unfinishedGame && canManageGameShare ? resolvePublishableGameId(artifact) : null;
  const publishSession = useGamePublishSession(publishGameId ? artifact.id : null);
  const publishPanelOpen = Boolean(publishGameId && isActiveInViewer && publishSession?.open);

  const inlineAudio = isInlineAudioArtifact(artifact);
  const lightboxMedia = isLightboxMediaArtifact(artifact);
  const isDirectExportDownload = artifact.kind === 'workspace-file' && Boolean(artifact.downloadUrl) && !artifact.rootKey;
  const usesInlinePreview = inlineAudio || lightboxMedia || isDirectExportDownload;
  const audioUrl = inlineAudio ? resolveArtifactMediaUrl(artifact) : null;

  const audio = useInlineAudioPlayer({
    artifactId: artifact.id,
    enabled: inlineAudio,
    onFallbackOpen: () => onOpenArtifactId(artifact.id),
    onPlaybackError: () => {
      if (tvAssetRef && opentvCloudEnabled && onOpenMediaArtifact) {
        onOpenMediaArtifact(artifact, previewGallery);
        return;
      }
      onNotify?.(t('Could not play audio'), 'error');
    },
  });

  const handlePrimaryAction = () => {
    if (isDirectExportDownload && artifact.downloadUrl) {
      trackSuperAgentDownloadClick(artifact, { optionValue: 'workspace_file' });
      void handleDirectDownload(normalizeMediaUrl(artifact.downloadUrl) ?? artifact.downloadUrl, artifact.title);
      return;
    }
    if (inlineAudio) {
      void audio.toggle();
      return;
    }
    if (lightboxMedia) {
      if (tvAssetRef && opentvCloudEnabled && onOpenMediaArtifact) {
        onOpenMediaArtifact(artifact, previewGallery);
        return;
      }
      setLightboxOpen(true);
      return;
    }
    onOpenArtifactId(artifact.id);
  };

  const uncommittedMidTurnMedia = isUncommittedMidTurnPilotMedia(artifact, generating);
  const thumbUrl = unfinishedGame || uncommittedMidTurnMedia ? null : buildCoverCandidates(artifact)[coverIdx] ?? null;
  const { url: designStageUrl, onAuthExpired: handleDesignPreviewAuthExpired } = useDesignArtifactPreviewUrl(
    artifact,
    isHero && artifact.kind === 'design-project',
    cloud,
  );
  const stageVideoUrl = !uncommittedMidTurnMedia && !designStageUrl
    ? resolveDeliverableStageVideoUrl(artifact, thumbUrl, cloud) : null;
  const hasVisualStage = isHero && Boolean(thumbUrl || stageVideoUrl || designStageUrl);
  const hasDesignStageOverlayActions = Boolean(isHero && designStageUrl && artifact.kind === 'design-project' && artifact.projectId);
  const isPortraitCover = Boolean(thumbUrl && artifact.kind === 'game-project' && artifact.scenario === 'portrait');
  const isPortraitCapture = Boolean(isPortraitCover && thumbUrl && /\/assets\/cover\.png(?:$|\?)/i.test(thumbUrl));
  const isWideThumb = Boolean(thumbUrl && artifact.kind === 'game-project' && !isPortraitCover);
  const isPlayableStage = (artifact.kind === 'game-project' && !unfinishedGame)
    || artifact.kind === 'motion-export'
    || artifact.kind === 'asset-video';
  const showViewerActiveState = !usesInlinePreview && isActiveInViewer;
  const isMotionProjectOpen = showViewerActiveState && artifact.kind === 'motion-project';
  const primaryLabel = inlineAudio
    ? t(audio.playing ? 'Pause' : 'Play')
    : unfinishedGame
      ? t('Open')
      : isMotionProjectOpen
      ? t('Editable project open')
      : showViewerActiveState
        ? t(artifact.kind === 'game-project' ? 'Playing in Viewer' : 'Previewing in Viewer')
        : compactProject ? t('Edit latest project') : t(meta.primaryActionLabel);
  const primaryIcon = inlineAudio
    ? (audio.playing ? 'pause-fill' : 'play-fill')
    : unfinishedGame
      ? 'eye-line'
      : showViewerActiveState
      ? 'check-line'
      : meta.primaryActionIcon;

  const baseDesignExportOptions = artifact.kind === 'design-project' && artifact.scenario === 'deck'
    ? DECK_EXPORT_OPTIONS
    : artifact.kind === 'design-project' && artifact.scenario === 'document'
      ? DOCUMENT_EXPORT_OPTIONS
      : artifact.kind === 'design-project' && artifact.scenario === 'poster'
        ? POSTER_EXPORT_OPTIONS
        : WEB_EXPORT_OPTIONS;
  const designExportOptions = cloud
    ? baseDesignExportOptions.filter(option => CLOUD_SUPPORTED_DESIGN_EXPORT_FORMATS.has(option.format))
    : baseDesignExportOptions;

  const designEntryPath = artifact.entry || 'index.html';
  const designEntryIsHtml = /\.html?$/i.test(designEntryPath);
  const designEntryIsMarkdown = /\.(?:md|markdown)$/i.test(designEntryPath);
  const cloudDesignIsDeck = cloudDeckDetected ?? (artifact.scenario === 'deck');
  const cloudDesignExportItems = opendesignCloudEnabled && artifact.kind === 'design-project'
    ? cloudExportMenuItems(
        { canExport: true },
        {
          isHtml: designEntryIsHtml,
          isMarkdown: designEntryIsMarkdown,
          isDeck: cloudDesignIsDeck,
        },
      ).filter(item => item.visible)
    : null;

  const handleDesignExportMenuOpenChange = useCallback((open: boolean) => {
    if (!open) {
      deckDetectAbortRef.current?.abort();
      deckDetectAbortRef.current = null;
      return;
    }
    if (
      !opendesignCloudEnabled
      || artifact.kind !== 'design-project'
      || !artifact.projectId
      || !designEntryIsHtml
      || artifact.scenario === 'deck'
      || cloudDeckDetected !== null
    ) {
      return;
    }
    deckDetectAbortRef.current?.abort();
    const abort = new AbortController();
    deckDetectAbortRef.current = abort;
    const projectId = artifact.projectId;
    void (async () => {
      try {
        const runtime = await resolveDesignCloudRuntime();
        if (abort.signal.aborted || !runtime?.workspaceId) return;
        const client = createDesignCloudClient(runtime.workspaceId, undefined, runtime.workspaceMemberId);
        const html = await client.readProjectFileText(projectId, designEntryPath, { signal: abort.signal });
        const detected = await detectCloudDesignDeckHtml(html);
        if (!abort.signal.aborted) {
          setCloudDeckDetected(detected);
        }
      } catch {
        if (!abort.signal.aborted) {
          setCloudDeckDetected(false);
        }
      }
    })();
  }, [
    artifact.kind,
    artifact.projectId,
    artifact.scenario,
    cloudDeckDetected,
    designEntryIsHtml,
    designEntryPath,
    opendesignCloudEnabled,
  ]);

  const handleToggleGamePublish = () => {
    if (!publishGameId) return;
    if (publishPanelOpen) {
      gamePublishActions.close(artifact.id);
      return;
    }
    const input = buildGamePublishOpenInput(artifact, { chatId });
    if (!input) return;
    gamePublishActions.open(input);
    onOpenArtifactId(artifact.id);
  };

  const handleGameExport = async () => {
    if (!artifact.projectId || exportBusy) return;
    trackSuperAgentDownloadClick(artifact, { element: 'download_export', optionValue: 'game_zip', workType: 'game' });
    setExportBusy(true);
    try {
      const revision = await resolveRemixOutputRevision(artifact.projectId, resolveGameCloudTarget(artifact)?.revision);
      const query = revision ? '?revision=' + encodeURIComponent(revision) : '';
      const fallback = `${safeFilenameSlug(artifact.title, artifact.projectId)}.zip`;
      const filename = await triggerFetchDownload(
        apiUrl(`games/${encodeURIComponent(artifact.projectId)}/export`) + query,
        fallback,
      );
      onNotify?.(t('Exported {name}', { name: filename }), 'info');
      setExported(true);
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : t('Export failed'), 'error');
    } finally {
      setExportBusy(false);
    }
  };

  const handleCloudDesignExport = async (format: CloudExportFormat) => {
    if (!artifact.projectId || exportBusy) return;
    trackSuperAgentDownloadClick(artifact, {
      element: 'export',
      optionValue: format === 'print-pdf' ? 'pdf' : format,
    });
    // Open the print window synchronously inside the click gesture so browsers do not block it across awaits.
    let printWindow: Window | null = null;
    if (format === 'print-pdf') {
      printWindow = window.open('', '_blank');
      if (!printWindow) {
        onNotify?.(t('Popup blocked by browser. Allow pop-ups for this site and try again.'), 'error');
        return;
      }
    }
    let printWindowHandedOff = false;
    setExportBusy(true);
    try {
      const runtime = await resolveDesignCloudRuntime();
      if (!runtime?.workspaceId) {
        throw new Error(t('Sign in to export this project'));
      }
      if (format === 'html' || format === 'zip') {
        const params = new URLSearchParams({
          format,
          workspaceId: runtime.workspaceId,
          ...(runtime.workspaceMemberId ? { workspaceMemberId: runtime.workspaceMemberId } : {}),
          ...(artifact.entry ? { filePath: artifact.entry } : {}),
        });
        const fallback = `${safeFilenameSlug(artifact.title, artifact.projectId)}.${format}`;
        const filename = await triggerFetchDownload(
          apiPath(`/api/design/projects/${encodeURIComponent(artifact.projectId)}/export?${params.toString()}`),
          fallback,
        );
        onNotify?.(t('Exported {name}', { name: filename }), 'info');
        return;
      }
      const client = createDesignCloudClient(runtime.workspaceId, undefined, runtime.workspaceMemberId);
      if (format === 'print-pdf') {
        printWindowHandedOff = true;
        const result = await exportCloudDesignAsPrintPdf({
          client,
          projectId: artifact.projectId,
          filePath: designEntryPath,
          fallbackTitle: artifact.title,
          targetWindow: printWindow,
        });
        if (!result.ok) {
          onNotify?.(t('Popup blocked by browser. Allow pop-ups for this site and try again.'), 'error');
        }
        return;
      }
      exportAbortRef.current?.abort();
      const abortController = new AbortController();
      exportAbortRef.current = abortController;
      setCloudExportProgress({ done: 0, total: 1 });
      try {
        const exportOpts = {
          client,
          projectId: artifact.projectId,
          filePath: designEntryPath,
          fallbackTitle: artifact.title,
          signal: abortController.signal,
          onProgress: ({ done, total }: { done: number; total: number }) => {
            setCloudExportProgress({ done, total });
          },
        };
        const filename = await runCloudDesignBrowserExport(format, exportOpts);
        onNotify?.(t('Exported {name}', { name: filename }), 'info');
      } finally {
        if (exportAbortRef.current === abortController) {
          exportAbortRef.current = null;
        }
        setCloudExportProgress(null);
      }
    } catch (error) {
      if (printWindow && !printWindowHandedOff) {
        try {
          printWindow.close();
        } catch {
          // Ignore close failure.
        }
      }
      if (error instanceof Error && error.name === 'AbortError') return;
      onNotify?.(error instanceof Error ? error.message : t('Export failed'), 'error');
    } finally {
      setExportBusy(false);
    }
  };

  const handleDesignExport = async (format: DesignExportFormat) => {
    if (!artifact.projectId || exportBusy) return;
    if (opendesignCloudEnabled) {
      const cloudFormat: CloudExportFormat =
        format === 'html' || format === 'png' || format === 'pdf' || format === 'pptx' ? format : 'zip';
      await handleCloudDesignExport(cloudFormat);
      return;
    }
    trackSuperAgentDownloadClick(artifact, { element: 'export', optionValue: format });
    setExportBusy(true);
    try {
      const filename = await designClient.downloadExport(artifact.projectId, {
        format,
        filePath: artifact.entry ?? null,
      });
      onNotify?.(t('Exported {name}', { name: filename }), 'info');
      setExported(true);
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : t('Export failed'), 'error');
    } finally {
      setExportBusy(false);
    }
  };

  const handleCloudDesignQuickShare = async () => {
    if (!artifact.projectId || shareBusy) return;
    setShareBusy(true);
    try {
      const runtime = await resolveDesignCloudRuntime();
      if (!runtime?.workspaceId) {
        onOpenArtifactId(artifact.id);
        return;
      }
      const client = createDesignCloudClient(runtime.workspaceId, undefined, runtime.workspaceMemberId);
      let pub = await client.getPublication(artifact.projectId).catch(() => null);
      if (!pub || pub.status !== 'active') {
        pub = await client.publishProject(artifact.projectId, { requestId: crypto.randomUUID() });
      }
      if (pub?.url) {
        const shareHref = new URL(pub.url, window.location.origin).href;
        const copied = await copyTextToClipboard(shareHref);
        if (copied) onNotify?.(t('Share link copied'), 'info');
        else onNotify?.(t('Could not copy to clipboard'), 'error');
      } else {
        onOpenArtifactId(artifact.id);
      }
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : t('Could not share project'), 'error');
    } finally {
      setShareBusy(false);
    }
  };

  const handleDirectDownload = useCallback(async (url: string, fallbackName: string, init?: RequestInit) => {
    if (exportBusy) return;
    setExportBusy(true);
    try {
      const filename = await triggerFetchDownload(url, fallbackName, init);
      onNotify?.(t('Downloaded {name}', { name: filename }), 'info');
      setExported(true);
    } catch (error) {
      onNotify?.(error instanceof Error ? error.message : t('Download failed'), 'error');
    } finally {
      setExportBusy(false);
    }
  }, [exportBusy, onNotify, t]);

  const handleDownloadMediaArtifact = useCallback((target: SuperAgentArtifact, area: 'chat_action_card' | 'modal' = 'chat_action_card') => {
    const url = resolveMediaDownloadUrl(target, cloud);
    if (!url) return;
    const targetTvRef = parseExplicitTvAssetArtifactUrl(target.downloadUrl || target.url);
    const tvWs = targetTvRef
      ? (targetTvRef.workspaceId ?? contextTvWorkspaceId ?? activeTvWorkspaceId ?? undefined)
      : undefined;
    const init = tvWs ? { headers: { [OPENTV_WORKSPACE_HEADER]: tvWs } } : undefined;
    trackSuperAgentDownloadClick(target, { area });
    const ext = mediaDownloadExtension(target.kind);
    void handleDirectDownload(url, `${safeFilenameSlug(target.title, target.id)}.${ext}`, init);
  }, [activeTvWorkspaceId, cloud, contextTvWorkspaceId, handleDirectDownload]);

  const mediaDownloadUrl = resolveMediaDownloadUrl(artifact, cloud);

  const isExternalWebUrl = artifact.kind === 'web'
    && !isTvStudioArtifact(artifact)
    && Boolean(artifact.url && /^https?:\/\//i.test(artifact.url));

  const coverVisual = (
    <span
      className={thumbUrl && artifact.kind === 'asset-image' ? 'om-sa-deliverable-icon motion-color-checkerboard' : 'om-sa-deliverable-icon'}
      data-tone={meta.tone}
      data-wide={isWideThumb || undefined}
      data-portrait={isPortraitCover || undefined}
      aria-hidden="true"
    >
      {thumbUrl ? (
        <img
          className="om-sa-deliverable-thumb"
          src={thumbUrl}
          alt=""
          loading="eager"
          decoding="sync"
          onError={() => setCoverIdx(idx => idx + 1)}
        />
      ) : inlineAudio ? (
        <RemixIcon name={audio.playing ? 'pause-fill' : meta.icon} size={20} />
      ) : (
        <RemixIcon name={unfinishedGame ? 'error-warning-line' : meta.icon} size={20} />
      )}
    </span>
  );

  const inlineAudioBar = inlineAudio && audio.hasProgress ? (
    <div className="om-sa-deliverable-audio-player">
      <Slider
        label={t('Audio progress')}
        className="om-sa-deliverable-audio-slider"
        min={0}
        max={audio.duration > 0 ? audio.duration : 1}
        step={0.1}
        value={audio.duration > 0 ? Math.min(audio.time, audio.duration) : 0}
        disabled={audio.duration <= 0}
        onPreview={audio.seek}
        onCommit={audio.seek}
      />
      <span className="om-sa-deliverable-audio-time">
        {formatAudioClock(audio.time)}
        {audio.duration > 0 ? ` / ${formatAudioClock(audio.duration)}` : ''}
      </span>
    </div>
  ) : null;

  const exportTriggerLabel = exportBusy && cloudExportProgress && cloudExportProgress.total > 1
    ? `${Math.min(cloudExportProgress.done + 1, cloudExportProgress.total)}/${cloudExportProgress.total}`
    : t('Export');

  const designExportMenu = embeddedEditors && artifact.kind === 'design-project' && artifact.projectId ? (
    <Menu
      presentation="panel"
      modal={false}
      side={hasDesignStageOverlayActions ? 'bottom' : 'top'}
      align="end"
      aria-label={t('Export formats')}
      onOpenChange={handleDesignExportMenuOpenChange}
      trigger={
        <Button
          variant="plain"
          type="button"
          className={hasDesignStageOverlayActions ? 'om-sa-deliverable-btn om-sa-deliverable-stage-btn' : 'om-sa-deliverable-btn'}
          disabled={exportBusy || generating}
        >
          {exportBusy ? <RiLoader4Line size={13} className="om-sa-deliverable-spin" /> : <RiDownload2Line size={13} />}
          <span>{exportTriggerLabel}</span>
          <RiArrowDownSLine size={12} />
        </Button>
      }
    >
      {cloudDesignExportItems ? cloudDesignExportItems.map(item => {
        const Icon = CLOUD_DESIGN_EXPORT_ICONS[item.format];
        const hint = cloudDesignExportItemHint(item);
        const menuItem = (
          <MenuItem
            key={item.format}
            icon={<Icon size={14} />}
            data-testid={`card-cloud-export-${item.format}`}
            disabled={!item.enabled || exportBusy}
            className={hint ? 'data-[disabled]:pointer-events-auto' : undefined}
            onClick={() => void handleCloudDesignExport(item.format)}
          >
            {t(CLOUD_DESIGN_EXPORT_LABELS[item.format])}
          </MenuItem>
        );
        return hint ? (
          <Tooltip key={item.format} label={t(hint)} side="left" wrap>
            {menuItem}
          </Tooltip>
        ) : menuItem;
      }) : designExportOptions.map(option => (
        <MenuItem
          key={option.format}
          icon={<RemixIcon name={option.icon} size={14} />}
          onClick={() => void handleDesignExport(option.format)}
        >
          {t(option.label)}
        </MenuItem>
      ))}
    </Menu>
  ) : null;

  const designShareControl = artifact.kind === 'design-project' && artifact.projectId ? (
    opendesignCloudEnabled ? (
      <Button
        variant="plain"
        type="button"
        className={hasDesignStageOverlayActions ? 'om-sa-deliverable-btn om-sa-deliverable-stage-btn' : 'om-sa-deliverable-btn'}
        disabled={shareBusy || generating}
        onClick={() => void handleCloudDesignQuickShare()}
      >
        {shareBusy ? <RiLoader4Line size={13} className={shareBusy ? 'om-sa-deliverable-spin' : undefined} /> : <RiShareForwardLine size={13} className={shareBusy ? 'om-sa-deliverable-spin' : undefined} />}
        <span>{t('Share')}</span>
      </Button>
    ) : cloudTarget ? (
      <WebPublishPopover
        lazy
        compact
        side={hasDesignStageOverlayActions ? 'bottom' : 'top'}
        align={hasDesignStageOverlayActions ? 'end' : 'start'}
        targetKind={cloudTarget.targetKind}
        targetId={cloudTarget.targetId}
        embedUrl={cloudTarget.embedUrl}
        revision={cloudTarget.revision}
        pinRevision={Boolean(cloudTarget.revision)}
        filePath={cloudTarget.filePath}
        title={artifact.title}
        revisionKey={artifact.revision ?? String(artifact.updatedAt)}
        triggerLabel={t('Share')}
        triggerIcon="share-forward-line"
        triggerClassName={hasDesignStageOverlayActions ? 'om-sa-deliverable-btn om-sa-deliverable-stage-btn' : 'om-sa-deliverable-btn'}
        onOpenAccount={onOpenAccountSettings}
        onNotify={onNotify}
      />
    ) : null
  ) : null;

  const cardTitle = <MotionDeliverableCardTitle artifact={artifact} motionExportMeta={motionExportMeta} t={t} />;

  const actionsBar = (
    <div className="om-sa-deliverable-actions" role="group" aria-label={t('Artifact actions')}>
      <Button
        variant="plain"
        type="button"
        className="om-sa-deliverable-btn"
        data-primary
        data-viewer-active={showViewerActiveState || undefined}
        data-playing={inlineAudio && audio.playing ? 'true' : undefined}
        aria-pressed={inlineAudio ? audio.playing : undefined}
        onClick={handlePrimaryAction}
      >
        {!isMotionProjectOpen && <RemixIcon name={primaryIcon} size={13} />}
        <span>{primaryLabel}</span>
      </Button>

      {publishGameId && (
        <Button
          variant="plain"
          type="button"
          className="om-sa-deliverable-btn om-sa-deliverable-publish-btn"
          data-active={publishPanelOpen || undefined}
          aria-pressed={publishPanelOpen}
          onClick={handleToggleGamePublish}
        >
          <RiUpload2Line size={13} />
          <span>{t('Publish')}</span>
        </Button>
      )}

      {!hasDesignStageOverlayActions && artifact.kind === 'design-project' && designShareControl}

      {cloudTarget && artifact.kind !== 'design-project' && (
        <WebPublishPopover
          lazy
          compact
          side="top"
          align="start"
          targetKind={cloudTarget.targetKind}
          targetId={cloudTarget.targetId}
          embedUrl={cloudTarget.embedUrl}
          revision={cloudTarget.revision}
          pinRevision={Boolean(cloudTarget.revision)}
          filePath={cloudTarget.filePath}
          title={artifact.title}
          revisionKey={artifact.revision ?? String(artifact.updatedAt)}
          triggerLabel={cloudTarget.targetKind === 'motion' ? t('Publish project preview') : t('Share')}
          triggerIcon="share-forward-line"
          triggerClassName="om-sa-deliverable-btn"
          onOpenAccount={onOpenAccountSettings}
          onNotify={onNotify}
        />
      )}

      {artifact.kind === 'game-project' && artifact.projectId && !unfinishedGame && (
        <Button
          variant="plain"
          type="button"
          className="om-sa-deliverable-btn"
          disabled={exportBusy}
          onClick={() => void handleGameExport()}
        >
          {exportBusy ? <RiLoader4Line size={13} className={exportBusy ? 'om-sa-deliverable-spin' : undefined} /> : <RiDownload2Line size={13} className={exportBusy ? 'om-sa-deliverable-spin' : undefined} />}
          <span>{t('Export ZIP')}</span>
        </Button>
      )}

      {!hasDesignStageOverlayActions && designExportMenu}

      {mediaDownloadUrl && artifact.kind === 'motion-export' ? (
        <a
          className="om-sa-deliverable-btn"
          href={mediaDownloadUrl}
          download
          onClick={event => {
            trackSuperAgentDownloadClick(artifact, { optionValue: 'motion_export' });
            handleMotionExportDownload(event, cloud, artifact.title, () => onNotify?.(t('Download failed'), 'error'));
          }}
        >
          <RiDownload2Line size={13} /><span>{t('Download')}</span>
        </a>
      ) : mediaDownloadUrl && !isDirectExportDownload && (
        <Button
          variant="plain"
          type="button"
          className="om-sa-deliverable-btn"
          disabled={exportBusy}
          onClick={() => handleDownloadMediaArtifact(artifact)}
        >
          {exportBusy ? <RiLoader4Line size={13} className={exportBusy ? 'om-sa-deliverable-spin' : undefined} /> : <RiDownload2Line size={13} className={exportBusy ? 'om-sa-deliverable-spin' : undefined} />}
          <span>{t('Download')}</span>
        </Button>
      )}

      {isMediaArtifact(artifact.kind) && artifact.assetId && onOpenInAssets && (
        <Button
          variant="plain"
          type="button"
          className="om-sa-deliverable-btn"
          onClick={() => onOpenInAssets(artifact.assetId!, artifact.versionId)}
        >
          <RiFolderOpenLine size={13} />
          <span>{t('Open in Assets')}</span>
        </Button>
      )}

      {artifact.kind === 'brand-kit' && artifact.kitId && (
        <Button
          variant="plain"
          type="button"
          className="om-sa-deliverable-btn"
          disabled={exportBusy}
          onClick={() => {
            trackSuperAgentDownloadClick(artifact, { element: 'download_package', optionValue: 'brand_kit_zip', workType: 'design' });
            void handleDirectDownload(`/motion-api/brand-kits/${encodeURIComponent(artifact.kitId!)}/files/package.zip`, `${safeFilenameSlug(artifact.title, artifact.kitId!)}.zip`);
          }}
        >
          {exportBusy ? <RiLoader4Line size={13} className={exportBusy ? 'om-sa-deliverable-spin' : undefined} /> : <RiDownload2Line size={13} className={exportBusy ? 'om-sa-deliverable-spin' : undefined} />}
          <span>{t('Export ZIP')}</span>
        </Button>
      )}

      {artifact.kind === 'brand-kit' && onOpenInBrandKit && (
        <Button
          variant="plain"
          type="button"
          className="om-sa-deliverable-btn"
          onClick={() => onOpenInBrandKit(artifact.kitId)}
        >
          <RiPaletteLine size={13} />
          <span>{t('Open in Brand Kit')}</span>
        </Button>
      )}

      {isExternalWebUrl && onCopyText && (
        <Button
          variant="plain"
          type="button"
          className="om-sa-deliverable-btn"
          onClick={() => onCopyText(artifact.url!)}
        >
          <RiLink size={13} />
          <span>{t('Copy link')}</span>
        </Button>
      )}

      {isExternalWebUrl && (
        <Button
          variant="plain"
          type="button"
          className="om-sa-deliverable-btn"
          onClick={() => window.open(artifact.url!, '_blank', 'noopener,noreferrer')}
        >
          <RiExternalLinkLine size={13} />
          <span>{t('Open in browser')}</span>
        </Button>
      )}
    </div>
  );

  return (
    <>
      <div
        className="om-sa-deliverable-card"
        data-kind={artifact.kind}
        data-unfinished={unfinishedGame || undefined}
        data-layout={layout === 'default' ? undefined : layout}
        data-has-stage={hasVisualStage || undefined}
        data-wide-cover={isWideThumb || undefined}
        data-portrait-cover={isPortraitCover || undefined}
        data-viewer-active={showViewerActiveState || undefined}
        data-playing={inlineAudio && audio.playing ? 'true' : undefined}
      >
        {inlineAudio && audioUrl && (
          <audio
            ref={audio.ref}
            src={audioUrl}
            preload="none"
            onError={() => onNotify?.(t('Could not play audio'), 'error')}
            {...audio.audioProps}
          />
        )}

        {isHero && hasVisualStage ? (
          <>
            <div className="om-sa-deliverable-stage-wrap">
              <Button
                variant="plain"
                type="button"
                className="om-sa-deliverable-stage"
                data-stage-mode={isPortraitCapture ? 'portrait-frame' : 'full-bleed'}
                data-playable={isPlayableStage || undefined}
                aria-label={`${primaryLabel}: ${artifact.title}`}
                onClick={handlePrimaryAction}
              >
                {thumbUrl ? (
                  isPortraitCapture ? (
                    <>
                      <img
                        className="om-sa-deliverable-stage-backdrop"
                        src={thumbUrl}
                        alt=""
                        aria-hidden="true"
                        loading="eager"
                        decoding="sync"
                      />
                      <span className="om-sa-deliverable-stage-phone" aria-hidden="true">
                        <img
                          className="om-sa-deliverable-stage-phone-img"
                          src={thumbUrl}
                          alt=""
                          loading="eager"
                          decoding="sync"
                          onError={() => setCoverIdx(idx => idx + 1)}
                        />
                      </span>
                    </>
                  ) : (
                    <img
                      className="om-sa-deliverable-stage-img"
                      src={thumbUrl}
                      alt=""
                      loading="eager"
                      decoding="sync"
                      onError={() => setCoverIdx(idx => idx + 1)}
                    />
                  )
                ) : designStageUrl ? (
                  <ScaledPreviewThumb
                    src={designStageUrl}
                    title={artifact.title}
                    viewport={{ width: 1280, height: 720 }}
                    className="om-sa-deliverable-design-thumb"
                    onAuthExpired={handleDesignPreviewAuthExpired}
                  />
                ) : stageVideoUrl && artifact.kind === 'motion-export' ? (
                  <VideoFrameThumbnail src={stageVideoUrl} fallback={
                    <video className="om-sa-deliverable-stage-img" src={stageVideoUrl + '#t=1'} muted playsInline preload="metadata" />
                  } />
                ) : stageVideoUrl ? (
                  <video
                    className="om-sa-deliverable-stage-img"
                    src={stageVideoUrl}
                    muted
                    playsInline
                    preload="metadata"
                  />
                ) : null}
                <span className="om-sa-deliverable-stage-scrim" aria-hidden="true" />
                {isPlayableStage && !showViewerActiveState && (
                  <span className="om-sa-deliverable-stage-play" aria-hidden="true">
                    <RiPlayFill size={20} />
                  </span>
                )}
              </Button>
              {generating && (
                <span className="om-sa-deliverable-stage-live-badge" role="status">
                  <RiLoader4Line size={12} className="om-sa-deliverable-spin" />
                  <span>{t('Generating…')}</span>
                </span>
              )}
              {hasDesignStageOverlayActions && (designShareControl || designExportMenu) && (
                <div className="om-sa-deliverable-stage-quick-actions">
                  {designShareControl}
                  {designExportMenu}
                </div>
              )}
            </div>
            <div className="om-sa-deliverable-hero-footer">
              <Button
                variant="plain"
                type="button"
                className="om-sa-deliverable-main"
                onClick={handlePrimaryAction}
              >
                <span className="om-sa-deliverable-meta">
                  {cardTitle}
                  <small>{subtitleText}</small>
                </span>
              </Button>
              {actionsBar}
            </div>
          </>
        ) : isHero || compactProject ? (
          <div className="om-sa-deliverable-hero-compact">
            <Button
              variant="plain"
              type="button"
              className="om-sa-deliverable-main"
              onClick={handlePrimaryAction}
            >
              {coverVisual}
              <span className="om-sa-deliverable-meta">
                {cardTitle}
                <small>{subtitleText}</small>
              </span>
            </Button>
            {inlineAudioBar}
            {actionsBar}
          </div>
        ) : (
          <>
            <Button
              variant="plain"
              type="button"
              className="om-sa-deliverable-main"
              onClick={handlePrimaryAction}
            >
              {coverVisual}
              <span className="om-sa-deliverable-meta">
                {cardTitle}
                <small>{subtitleText}</small>
              </span>
              {!usesInlinePreview && (
                <span className="om-sa-deliverable-open-cue" aria-hidden="true">
                  {isExternalWebUrl ? <RiArrowRightUpLine size={16} /> : <RiArrowRightSLine size={16} />}
                </span>
              )}
            </Button>
            {inlineAudioBar}
            {actionsBar}
          </>
        )}
      </div>

      {lightboxMedia && (
        <MediaPreviewLightbox
          open={lightboxOpen}
          onOpenChange={setLightboxOpen}
          artifact={artifact}
          gallery={previewGallery}
          formatSubtitle={item => formatArtifactCardSubtitle(item, t)}
          resolveDownloadUrl={target => resolveMediaDownloadUrl(target, cloud)}
          downloadBusy={exportBusy}
          onDownload={target => handleDownloadMediaArtifact(target, 'modal')}
          onOpenInAssets={onOpenInAssets}
          onOpenArtifactId={onOpenArtifactId}
        />
      )}
    </>
  );
}
