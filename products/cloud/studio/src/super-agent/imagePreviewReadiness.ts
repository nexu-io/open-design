import { assetMediaUrl } from '../../../shared/asset-library';
import type { SuperAgentArtifact, SuperAgentChat } from '../../../shared/super-agent';
import { gameFetch } from '../gameHostBoundary/api';
import { normalizeMediaUrl } from './MediaPreviewLightbox';

export type MediaPreviewProbeStatus = 'ready' | 'retryable_error' | 'permanent_error';

const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [400, 1000, 2000];
const CROSS_ORIGIN_IMAGE_PROBE_TIMEOUT_MS = 5000;

export function isVisualMediaArtifact(
  artifact: Pick<SuperAgentArtifact, 'kind'> | undefined,
): artifact is SuperAgentArtifact & { kind: 'asset-image' | 'asset-video' } {
  return Boolean(artifact && (artifact.kind === 'asset-image' || artifact.kind === 'asset-video'));
}

/**
 * Resolves the canonical URL rendered by the right-hand Artifact Viewer for a media artifact so
 * readiness probing and `<ImageArtifactView>` always target the exact same resource (OPEND-8621).
 * Prefers canonical `url` / archived library `assetMediaUrl` over temporary `previewUrl` (which
 * may still carry a superseded workspace `pilot-asset:` URL after library deduplication).
 */
export function resolveViewerMediaUrl(
  artifact: Pick<SuperAgentArtifact, 'kind' | 'url' | 'previewUrl' | 'downloadUrl' | 'assetId' | 'versionId'> | undefined,
): string | null {
  if (!artifact) return null;
  const libraryFallback = artifact.assetId && artifact.versionId
    ? assetMediaUrl(artifact.assetId, artifact.versionId)
    : null;
  if (artifact.kind === 'asset-image') {
    return normalizeMediaUrl(artifact.url || libraryFallback || artifact.previewUrl);
  }
  if (artifact.kind === 'asset-video' || artifact.kind === 'asset-audio') {
    return normalizeMediaUrl(artifact.url || artifact.downloadUrl || libraryFallback);
  }
  if (artifact.kind === 'asset-3d') {
    return normalizeMediaUrl(artifact.url || libraryFallback);
  }
  return null;
}

/** Ordered cover URL candidates for an `asset-image` deliverable card (OPEND-8621). */
export function assetImageCoverCandidateUrls(
  artifact: Pick<SuperAgentArtifact, 'previewUrl' | 'url' | 'assetId' | 'versionId'>,
): Array<string | null | undefined> {
  return [
    artifact.previewUrl,
    artifact.url,
    artifact.assetId && artifact.versionId ? assetMediaUrl(artifact.assetId, artifact.versionId) : undefined,
  ];
}

/**
 * Cloud Pilot commits mounted `_outputs`/game writes to Shelf only when the turn ends, advancing
 * the artifact's `v` query parameter from the mid-turn job key to `rev-<revision>` or `settled-*`
 * (OPEND-6755).
 */
export function isCommittedPilotMediaUrl(url?: string | null): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url, 'http://studio.local');
    const version = parsed.searchParams.get('v')?.trim() ?? '';
    return version.startsWith('rev-') || version.startsWith('settled-');
  } catch {
    return /[?&]v=(?:rev-|settled-)/.test(url);
  }
}

function isWorkspaceFileContentUrl(url?: string | null): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url, 'http://studio.local');
    return /\/super-agent\/file-content\/?$/.test(parsed.pathname)
      && (parsed.searchParams.get('rootKey')?.startsWith('workspace:') ?? false);
  } catch {
    return /\/super-agent\/file-content\?/.test(url) && /[?&]rootKey=workspace(?:%3A|:)/i.test(url);
  }
}

/**
 * True while a turn is still running and a Cloud Pilot `pilot-asset:` / workspace `_outputs`
 * visual artifact has not yet been committed to Shelf or indexed into the workspace library.
 * Requesting its mid-turn URL returns 404 (for new files) or stale bytes (on overwrites)
 * (OPEND-6755, OPEND-8621).
 *
 * Workspace `file-content` URLs take precedence over any `assetId`/`versionId` on the card:
 * when a later turn overwrites an existing `_outputs` file, `upsertChatArtifact` keeps the
 * previous `assetId`/`versionId` on the reused `pilot-asset:` card while advancing its URL to
 * the new mid-turn job key. Archived library `asset:` cards that carry `assetId`/`versionId`
 * still bypass this check even if their `previewUrl` inherited a paired pilot URL.
 */
export function isUncommittedMidTurnPilotMedia(
  artifact: Pick<SuperAgentArtifact, 'id' | 'kind' | 'url' | 'previewUrl' | 'assetId' | 'versionId'> | undefined,
  chatRunning: boolean,
): boolean {
  if (!chatRunning || !artifact) return false;
  if (artifact.kind !== 'asset-image' && artifact.kind !== 'asset-video') return false;
  const isPilotArtifact = artifact.id.startsWith('pilot-asset:');
  const mediaUrl = artifact.url
    || (isPilotArtifact || !(artifact.assetId && artifact.versionId) ? artifact.previewUrl : undefined);
  if (isWorkspaceFileContentUrl(mediaUrl)) {
    return !isCommittedPilotMediaUrl(mediaUrl);
  }
  if (artifact.assetId && artifact.versionId) return false;
  const isPilotOutput = isPilotArtifact || isWorkspaceFileContentUrl(mediaUrl);
  if (!isPilotOutput) return false;
  if (!mediaUrl) return true;
  return !isCommittedPilotMediaUrl(mediaUrl);
}

/**
 * True when a standalone visual media artifact is still pending (turn actively running/waiting or
 * missing a resolvable URL) and must wait before auto-opening the right-hand Artifact Viewer.
 */
export function isPendingVisualMediaArtifact(
  chat: Pick<SuperAgentChat, 'state'>,
  artifact: SuperAgentArtifact | undefined,
): boolean {
  if (!isVisualMediaArtifact(artifact)) return false;
  if (!resolveViewerMediaUrl(artifact)) return true;
  return chat.state === 'running' || chat.state === 'waiting';
}

/**
 * True only when the turn has settled cleanly (`idle`) and the visual media artifact carries a
 * resolvable Viewer URL eligible for readiness verification and auto-preview (OPEND-8538, OPEND-8621).
 */
export function canAutoOpenVisualMedia(
  chat: Pick<SuperAgentChat, 'state'>,
  artifact: SuperAgentArtifact | undefined,
): boolean {
  if (!isVisualMediaArtifact(artifact)) return false;
  return chat.state === 'idle' && Boolean(resolveViewerMediaUrl(artifact));
}

function isSameOriginUrl(url: string): boolean {
  // Protocol-relative URLs (`//cdn.example.com/...`) are cross-origin unless their resolved origin matches.
  if (url.startsWith('/') && !url.startsWith('//')) return true;
  if (typeof window === 'undefined' || !window.location?.origin) return false;
  try {
    return new URL(url, window.location.origin).origin === window.location.origin;
  } catch {
    // fail-open: treat malformed URLs as non-same-origin so the probe falls back safely.
    return false;
  }
}

function probeCrossOriginImage(url: string, signal?: AbortSignal): Promise<MediaPreviewProbeStatus> {
  if (typeof Image === 'undefined') return Promise.resolve('ready');
  return new Promise(resolve => {
    if (signal?.aborted) {
      resolve('permanent_error');
      return;
    }
    const img = new Image();
    let settled = false;
    const finish = (status: MediaPreviewProbeStatus) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      img.onload = null;
      img.onerror = null;
      if (status !== 'ready') {
        img.removeAttribute('src');
      }
      resolve(status);
    };
    const onAbort = () => finish('permanent_error');
    const timer = window.setTimeout(() => finish('retryable_error'), CROSS_ORIGIN_IMAGE_PROBE_TIMEOUT_MS);
    signal?.addEventListener('abort', onAbort, { once: true });
    img.onload = () => finish(img.naturalWidth > 0 ? 'ready' : 'retryable_error');
    img.onerror = () => finish('retryable_error');
    img.src = url;
  });
}

/**
 * Verifies that a visual media preview URL is actually reachable and non-empty before auto-opening
 * the right-hand Artifact Viewer. Fails fast on 401/403 permanent errors and rejects non-media or
 * 0-byte fallback responses so the viewer never pops open into "Could not load image preview" (OPEND-8621).
 */
export async function probeMediaPreviewAvailability(
  url: string,
  kind: 'asset-image' | 'asset-video' | 'asset-audio' | 'asset-3d',
  signal?: AbortSignal,
): Promise<MediaPreviewProbeStatus> {
  if (signal?.aborted) return 'permanent_error';
  const trimmed = url.trim();
  if (!trimmed) return 'permanent_error';
  if (/^(?:data:|blob:)/i.test(trimmed)) return 'ready';

  if (!isSameOriginUrl(trimmed)) {
    return kind === 'asset-image' ? probeCrossOriginImage(trimmed, signal) : 'ready';
  }

  try {
    let response = await gameFetch(trimmed, { method: 'HEAD', cache: 'no-store', signal });
    if (response.status === 405) {
      response = await gameFetch(trimmed, { method: 'GET', cache: 'no-store', signal });
      void response.body?.cancel?.().catch(() => {});
    }
    if (signal?.aborted) return 'permanent_error';
    if (response.status === 401 || response.status === 403) return 'permanent_error';
    if (!response.ok) return 'retryable_error';

    const contentType = (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    if (contentType) {
      const expectedPrefix = kind === 'asset-3d' ? 'model/' : kind.slice('asset-'.length) + '/';
      if (!contentType.startsWith(expectedPrefix) && contentType !== 'application/octet-stream') {
        return 'retryable_error';
      }
    }
    const contentLength = response.headers.get('content-length')?.trim();
    if (contentLength === '0') return 'retryable_error';

    return 'ready';
  } catch {
    return signal?.aborted ? 'permanent_error' : 'retryable_error';
  }
}

function waitAbortable(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve(false);
    };
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Bounded readiness probe for auto-opening a settled visual media preview (initial probe plus at
 * most 3 backoff retries by default; fail-fast on 401/403 and abort-safe).
 */
export async function waitForMediaPreviewReady(
  url: string,
  kind: 'asset-image' | 'asset-video',
  options?: {
    signal?: AbortSignal;
    retryDelaysMs?: readonly number[];
  },
): Promise<boolean> {
  const signal = options?.signal;
  const retryDelaysMs = options?.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    const status = await probeMediaPreviewAvailability(url, kind, signal);
    if (status === 'ready') return true;
    if (status === 'permanent_error' || signal?.aborted) return false;
    if (attempt >= retryDelaysMs.length) return false;
    const waited = await waitAbortable(retryDelaysMs[attempt]!, signal);
    if (!waited) return false;
  }
  return false;
}
