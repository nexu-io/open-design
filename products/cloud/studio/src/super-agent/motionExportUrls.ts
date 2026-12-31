import type { MouseEvent } from 'react';
import { shouldStreamCloudExport } from '../utils/exportDownload';
import { publicUrl } from '../utils/publicBase';
import { downloadGameFile, parseDispositionFilename } from './gameDownload';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import { gameFetch, gameResourceUrl } from '../gameHostBoundary/api';

const EXPORT_JOB_URL_RE = /^\/(?:motion-api|api)\/exports\/([^/?#]+)\/(?:file|view|download)(?:[?#].*)?$/;

function extractExportJobSegment(rawUrl?: string | null): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return null;
  const match = EXPORT_JOB_URL_RE.exec(trimmed);
  return match ? match[1] : null;
}

/**
 * Resolve the inline playback URL for a `motion-export` artifact.
 *
 * - In desktop/local mode, preserves the stored `url` / `downloadUrl` (typically `/api/exports/:jobId/file`).
 * - In cloud diskless mode, normalizes legacy `/api/exports/:jobId/file` and `/motion-api/exports/:jobId/file`
 *   URLs to `/motion-api/exports/:jobId/view` so inline video playback streams via the cloud API.
 */
export function resolveMotionExportPlayUrl(
  artifact: Pick<SuperAgentArtifact, 'kind' | 'jobId' | 'url' | 'downloadUrl'>,
  cloud: boolean,
): string | undefined {
  const raw = artifact.url || artifact.downloadUrl;
  if (!cloud) return raw ? gameResourceUrl(raw) : undefined;
  const encodedJobId = extractExportJobSegment(raw)
    ?? (artifact.jobId?.trim() ? encodeURIComponent(artifact.jobId.trim()) : null);
  if (encodedJobId) {
    return gameResourceUrl(`/motion-api/exports/${encodedJobId}/view`);
  }
  return raw ? gameResourceUrl(raw.replace(/^\/api\//, '/motion-api/')) : undefined;
}

/**
 * Resolve the attachment download URL for a `motion-export` artifact.
 *
 * - In desktop/local mode, preserves the stored `downloadUrl` / `url`.
 * - In cloud diskless mode, normalizes legacy `/api/exports/:jobId/file` and `/motion-api/exports/:jobId/file`
 *   URLs to `/motion-api/exports/:jobId/download` so Download triggers an attachment download.
 */
export function resolveMotionExportDownloadUrl(
  artifact: Pick<SuperAgentArtifact, 'kind' | 'jobId' | 'url' | 'downloadUrl'>,
  cloud: boolean,
): string | undefined {
  const raw = artifact.downloadUrl || artifact.url;
  if (!cloud) return raw ? gameResourceUrl(raw) : undefined;
  const encodedJobId = extractExportJobSegment(raw)
    ?? (artifact.jobId?.trim() ? encodeURIComponent(artifact.jobId.trim()) : null);
  if (encodedJobId) {
    const query = shouldStreamCloudExport() ? '?delivery=stream' : '';
    return gameResourceUrl(`/motion-api/exports/${encodedJobId}/download${query}`);
  }
  return raw ? gameResourceUrl(raw.replace(/^\/api\//, '/motion-api/')) : undefined;
}

export async function handleMotionExportDownload(
  event: MouseEvent<HTMLAnchorElement>, cloud: boolean, title: string, onError: () => void,
): Promise<void> {
  if (!cloud || !shouldStreamCloudExport()) return;
  event.preventDefault();
  const link = event.currentTarget;
  if (link.getAttribute('aria-busy') === 'true') return;
  link.setAttribute('aria-busy', 'true');
  try {
    const url = publicUrl(link.getAttribute('href')!);
    const response = await gameFetch(url, { method: 'HEAD', redirect: 'error', cache: 'no-store' });
    if (!response.ok) return onError();
    const name = link.download
      || parseDispositionFilename(response.headers.get('content-disposition') ?? '')
      || (/\.(mp4|mov|webm|gif)$/i.test(title) ? title : title + '.mp4');
    downloadGameFile(url, name);
  } catch {
    onError();
  } finally {
    link.removeAttribute('aria-busy');
  }
}
