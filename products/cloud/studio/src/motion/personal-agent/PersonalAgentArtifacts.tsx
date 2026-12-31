import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import {
  assetMediaUrl,
  assetThumbnailUrl,
  LARGE_GALLERY_THUMBNAIL_SPEC,
} from '../../../../shared/asset-library';
import type { PersonalAgentArtifactItem } from '../../../../shared/personal-agent';
import { apiPath } from '../../../../shared/public-base';
import { useI18n } from '../../i18n/I18n';
import { Skeleton } from '../../components/ui/Skeleton';
import { RemixIcon } from '../../icons/RemixIcons';
import { RiArrowRightUpLine, RiDownload2Line, RiExternalLinkLine, RiFileTextLine, RiImageLine, RiLink, RiRefreshLine, RiSlideshowLine } from 'open-design-ui/icons';
import { trackV2ElementClicked } from '../trackingV2';
import { publicUrl } from '../../utils/publicBase';

const FALLBACK_ASSET_URL_RE = /(?:https?:\/\/[^\s)"'\]]+)?(\/(?:motion-api|cloud-api|api)\/assets\/([a-zA-Z0-9_-]{6,120})\/versions\/([a-zA-Z0-9_-]{6,120})\/(?:file|media))(?:\?[^\s)"'\]]*)?/g;
const LIBRARY_ASSET_PATH_RE = /(?:^|\/)(?:motion-api|cloud-api|api)\/assets\/([a-zA-Z0-9_-]{6,120})\/versions\/([a-zA-Z0-9_-]{6,120})\/(?:file|media|thumbnail)(?:[?#]|$)/i;
const WORKSPACE_FILE_CONTENT_RE = /\/(?:motion-api|cloud-api|api)\/super-agent\/file-content(?:[?#]|$)/i;
const NON_THUMBNAIL_IMAGE_EXT_RE = /\.(?:svg|gif)(?:[?&#]|$)/i;

function isRelativeOrSameOriginUrl(rawUrl: string): boolean {
  if (rawUrl.startsWith('/') && !rawUrl.startsWith('//')) return true;
  if (!/^https?:\/\//i.test(rawUrl)) return false;
  if (typeof window === 'undefined' || !window.location?.origin) return false;
  try {
    return new URL(rawUrl).origin === window.location.origin;
  } catch {
    // fail-open: malformed URL is treated as non-same-origin and kept as-is.
    return false;
  }
}

function extractSameOriginLibraryAssetRef(rawUrl?: string): { assetId: string; versionId: string } | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed || !isRelativeOrSameOriginUrl(trimmed)) return null;
  let pathname = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      pathname = new URL(trimmed).pathname;
    } catch {
      // fail-open: malformed URL skips thumbnail derivation and falls back to raw URL.
      return null;
    }
  } else {
    pathname = trimmed.split(/[?#]/)[0] ?? '';
  }
  const match = LIBRARY_ASSET_PATH_RE.exec(pathname);
  if (!match?.[1] || !match[2]) return null;
  return { assetId: match[1], versionId: match[2] };
}

function sameOriginAssetRefEqual(
  a: { assetId: string; versionId: string } | null,
  b: { assetId: string; versionId: string } | null,
): boolean {
  return Boolean(a && b && a.assetId === b.assetId && a.versionId === b.versionId);
}

function matchesNonThumbnailExtension(raw?: string): boolean {
  const trimmed = raw?.trim();
  if (!trimmed) return false;
  if (NON_THUMBNAIL_IMAGE_EXT_RE.test(trimmed)) return true;
  try {
    const decoded = decodeURIComponent(trimmed);
    if (NON_THUMBNAIL_IMAGE_EXT_RE.test(decoded)) return true;
  } catch {
    // fail-open: malformed percent-encoding skips decoded extension check.
  }
  if (trimmed.startsWith('/') || /^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed, 'http://studio.local');
      if (NON_THUMBNAIL_IMAGE_EXT_RE.test(parsed.pathname)) return true;
      for (const paramKey of ['path', 'title', 'filename']) {
        const value = parsed.searchParams.get(paramKey);
        if (value && NON_THUMBNAIL_IMAGE_EXT_RE.test(value)) return true;
      }
    } catch {
      // fail-open: unparseable URL skips query-param extension inspection.
    }
  }
  return false;
}

function isNonThumbnailImage(item: PersonalAgentArtifactItem): boolean {
  const mime = item.mimeType?.split(';')[0]?.trim().toLowerCase();
  if (mime === 'image/svg+xml' || mime === 'image/gif') return true;
  return [item.title, item.previewUrl, item.url, item.downloadUrl].some(matchesNonThumbnailExtension);
}

function setUrlQueryParam(rawUrl: string, key: string, value: string): string {
  const trimmed = rawUrl.trim();
  const isRootRelative = trimmed.startsWith('/') && !trimmed.startsWith('//');
  const isHttp = /^https?:\/\//i.test(trimmed);
  if (!isRootRelative && !isHttp) return rawUrl;
  try {
    const parsed = new URL(trimmed, 'http://studio.local');
    parsed.searchParams.set(key, value);
    return isRootRelative
      ? `${parsed.pathname}${parsed.search}${parsed.hash}`
      : parsed.href;
  } catch {
    // fail-open: preserve unparseable URL unchanged instead of corrupting it.
    return rawUrl;
  }
}

export type ResolvedOdiImageMedia = {
  /** Ordered image preview sources: lightweight w960_webp thumbnail first, then full-resolution fallbacks. */
  previewCandidates: string[];
  /** Full-resolution URL for Open / Copy link / click-through. */
  openUrl: string;
  /** Full-resolution download URL. */
  downloadUrl: string;
};

/**
 * Resolves Odi image card URLs so inline previews load a compressed `w960_webp` thumbnail
 * (when a workspace library asset reference is known or inferable) while Open, Copy link,
 * Download, and error fallback keep pointing to the full-resolution original file.
 */
export function resolveOdiImageMedia(item: PersonalAgentArtifactItem): ResolvedOdiImageMedia | null {
  const rawPrimary = item.previewUrl || item.url;
  const ownRef = item.assetId && item.versionId
    ? { assetId: item.assetId, versionId: item.versionId }
    : null;
  const primaryAssetRef = extractSameOriginLibraryAssetRef(rawPrimary);
  const inferredRef = ownRef ?? (
    extractSameOriginLibraryAssetRef(item.previewUrl)
    ?? extractSameOriginLibraryAssetRef(item.url)
    ?? extractSameOriginLibraryAssetRef(item.downloadUrl)
  );
  // A distinct same-origin library preview (such as an asset-3d cover image) must keep its own
  // canonical file and thumbnail instead of inheriting the parent artifact's asset/version ids.
  const distinctPrimaryRef = primaryAssetRef && !sameOriginAssetRefEqual(primaryAssetRef, ownRef)
    ? primaryAssetRef
    : null;
  const previewRef = distinctPrimaryRef ?? inferredRef;
  const canonicalFileUrlFor = (ref: { assetId: string; versionId: string } | null | undefined) =>
    ref ? apiPath(assetMediaUrl(ref.assetId, ref.versionId)) : undefined;
  const canonicalPrimaryFileUrl = canonicalFileUrlFor(previewRef);
  const shouldCanonicalizePrimary = Boolean(
    canonicalPrimaryFileUrl && (
      !rawPrimary
      || WORKSPACE_FILE_CONTENT_RE.test(rawPrimary)
      || primaryAssetRef !== null
    ),
  );
  const openUrl = shouldCanonicalizePrimary
    ? canonicalPrimaryFileUrl!
    : (rawPrimary ? publicUrl(rawPrimary) : canonicalPrimaryFileUrl);
  if (!openUrl) return null;

  const rawDownload = item.downloadUrl?.trim();
  const downloadAssetRef = extractSameOriginLibraryAssetRef(rawDownload);
  const distinctDownloadRef = downloadAssetRef && !sameOriginAssetRefEqual(downloadAssetRef, ownRef)
    ? downloadAssetRef
    : null;
  let downloadUrl: string;
  if (!rawDownload) {
    const canonicalDownload = canonicalFileUrlFor(inferredRef);
    downloadUrl = canonicalDownload
      ? setUrlQueryParam(canonicalDownload, 'download', '1')
      : setUrlQueryParam(openUrl, 'download', '1');
  } else if (WORKSPACE_FILE_CONTENT_RE.test(rawDownload)) {
    const canonicalDownload = canonicalFileUrlFor(inferredRef);
    downloadUrl = canonicalDownload
      ? setUrlQueryParam(canonicalDownload, 'download', '1')
      : publicUrl(rawDownload);
  } else if (downloadAssetRef) {
    const canonicalDownload = canonicalFileUrlFor(distinctDownloadRef ?? inferredRef ?? downloadAssetRef)!;
    downloadUrl = setUrlQueryParam(canonicalDownload, 'download', '1');
  } else {
    downloadUrl = publicUrl(rawDownload);
  }

  const previewCandidates: string[] = [];
  const pushUnique = (candidate?: string) => {
    const value = candidate?.trim();
    if (value && !previewCandidates.includes(value)) {
      previewCandidates.push(value);
    }
  };

  if (previewRef && !isNonThumbnailImage(item)) {
    pushUnique(apiPath(assetThumbnailUrl(previewRef.assetId, previewRef.versionId, LARGE_GALLERY_THUMBNAIL_SPEC)));
  }
  pushUnique(canonicalPrimaryFileUrl);
  pushUnique(openUrl);
  if (rawPrimary) pushUnique(publicUrl(rawPrimary));
  if (item.url) pushUnique(publicUrl(item.url));

  return { previewCandidates, openUrl, downloadUrl };
}

function appendRetryToken(rawUrl: string, cycle: number): string {
  if (cycle <= 0) return rawUrl;
  return setUrlQueryParam(rawUrl, '_retry', String(cycle));
}

type OdiArtifactImageProps = {
  item: PersonalAgentArtifactItem;
  media: ResolvedOdiImageMedia;
  title: string;
  t: (key: string) => string;
};

function OdiArtifactImage({ item, media, title, t }: OdiArtifactImageProps) {
  const candidatesKey = media.previewCandidates.join('\n');
  const [state, setState] = useState<{
    key: string;
    candidateIdx: number;
    retryCycle: number;
    loaded: boolean;
    failed: boolean;
  }>({
    key: candidatesKey,
    candidateIdx: 0,
    retryCycle: 0,
    loaded: false,
    failed: false,
  });

  const active = state.key === candidatesKey
    ? state
    : { key: candidatesKey, candidateIdx: 0, retryCycle: 0, loaded: false, failed: false };
  const currentBaseSrc = media.previewCandidates[Math.min(active.candidateIdx, media.previewCandidates.length - 1)]!;
  const currentSrc = appendRetryToken(currentBaseSrc, active.retryCycle);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    const el = imgRef.current;
    if (!active.loaded && !active.failed && el && el.complete && el.naturalWidth > 0) {
      setState((prev) => {
        const base = prev.key === candidatesKey
          ? prev
          : { key: candidatesKey, candidateIdx: 0, retryCycle: 0, loaded: false, failed: false };
        return base.loaded ? base : { ...base, loaded: true, failed: false };
      });
    }
  }, [active.failed, active.loaded, candidatesKey, currentSrc]);

  const aspectRatio = item.width && item.height ? `${item.width} / ${item.height}` : undefined;

  const handleError = () => {
    setState((prev) => {
      const base = prev.key === candidatesKey
        ? prev
        : { key: candidatesKey, candidateIdx: 0, retryCycle: 0, loaded: false, failed: false };
      if (base.candidateIdx + 1 < media.previewCandidates.length) {
        return { ...base, candidateIdx: base.candidateIdx + 1, loaded: false, failed: false };
      }
      return { ...base, loaded: false, failed: true };
    });
  };

  const handleLoad = () => {
    setState((prev) => {
      const base = prev.key === candidatesKey
        ? prev
        : { key: candidatesKey, candidateIdx: 0, retryCycle: 0, loaded: false, failed: false };
      return base.loaded ? base : { ...base, loaded: true, failed: false };
    });
  };

  const handleReload = () => {
    setState({
      key: candidatesKey,
      candidateIdx: 0,
      retryCycle: active.retryCycle + 1,
      loaded: false,
      failed: false,
    });
  };

  if (active.failed) {
    return (
      <div
        className="om-pa-art-img-fallback"
        role="alert"
        style={aspectRatio ? { aspectRatio } : undefined}
      >
        <RiImageLine size={20} />
        <Button
          variant="plain"
          type="button"
          className="om-pa-art-btn"
          onClick={handleReload}
        >
          <RiRefreshLine size={12} />
          <span>{t('Reload')}</span>
        </Button>
      </div>
    );
  }

  return (
    <a
      className="om-pa-art-img-link"
      href={media.openUrl}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={title}
    >
      <span
        className="om-pa-art-img-frame"
        data-loading={!active.loaded ? 'true' : undefined}
        data-has-dims={aspectRatio ? 'true' : undefined}
        style={aspectRatio ? { aspectRatio } : undefined}
      >
        {!active.loaded && (
          <span className="om-pa-art-img-loading" role="status" aria-label={t('Loading…')}>
            <Skeleton className="om-pa-art-img-skeleton" />
          </span>
        )}
        <img
          ref={imgRef}
          className="om-pa-art-img"
          data-loaded={active.loaded ? 'true' : undefined}
          src={currentSrc}
          alt={title}
          width={item.width}
          height={item.height}
          loading="lazy"
          decoding="async"
          onLoad={handleLoad}
          onError={handleError}
        />
      </span>
    </a>
  );
}

function extractLegacyAssetItems(text?: string): PersonalAgentArtifactItem[] {
  if (!text) return [];
  const items: PersonalAgentArtifactItem[] = [];
  const seen = new Set<string>();
  FALLBACK_ASSET_URL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FALLBACK_ASSET_URL_RE.exec(text)) !== null) {
    const fullMatch = match[0];
    const assetId = match[2];
    const versionId = match[3];
    if (!fullMatch || !assetId || !versionId || !isRelativeOrSameOriginUrl(fullMatch)) continue;
    const key = `${assetId}:${versionId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const canonicalPath = apiPath(assetMediaUrl(assetId, versionId));
    items.push({
      id: `asset-${assetId}-${versionId}`,
      kind: 'asset-image',
      assetId,
      versionId,
      previewUrl: canonicalPath,
      downloadUrl: setUrlQueryParam(canonicalPath, 'download', '1'),
      url: canonicalPath,
    });
  }
  return items;
}

function isImageArtifact(item: PersonalAgentArtifactItem): boolean {
  return item.kind === 'asset-image' || Boolean(item.mimeType?.startsWith('image/'));
}

function isVideoArtifact(item: PersonalAgentArtifactItem): boolean {
  return item.kind === 'asset-video' || item.kind === 'motion-export' || Boolean(item.mimeType?.startsWith('video/'));
}

function isAudioArtifact(item: PersonalAgentArtifactItem): boolean {
  return item.kind === 'asset-audio' || Boolean(item.mimeType?.startsWith('audio/'));
}

function isProjectArtifact(item: PersonalAgentArtifactItem): boolean {
  return (item.kind === 'game-project' || item.kind === 'design-project' || item.kind === 'motion-project')
    && Boolean(item.projectId);
}

function projectRoute(item: PersonalAgentArtifactItem): string | null {
  if (!item.projectId) return null;
  if (item.kind === 'game-project') return `/studios/game?game=${encodeURIComponent(item.projectId)}`;
  if (item.kind === 'design-project') return `/design/projects/${encodeURIComponent(item.projectId)}`;
  if (item.kind === 'motion-project') return `/editor/${encodeURIComponent(item.projectId)}`;
  return null;
}

function projectSubtitle(item: PersonalAgentArtifactItem, t: (key: string) => string): string {
  if (item.kind === 'game-project') return t('Playable game');
  if (item.kind === 'design-project') return t('Design');
  if (item.kind === 'motion-project') return t('Motion video');
  return t('Output');
}

function projectIcon(kind: string): 'gamepad-line' | 'clapperboard-line' | 'palette-line' {
  if (kind === 'game-project') return 'gamepad-line';
  if (kind === 'motion-project') return 'clapperboard-line';
  return 'palette-line';
}

function isDeckArtifact(item: PersonalAgentArtifactItem): boolean {
  const haystack = `${item.kind} ${item.title ?? ''} ${item.mimeType ?? ''} ${item.url ?? ''} ${item.downloadUrl ?? ''}`;
  return /(ppt|pptx|presentation|slide|deck)/i.test(haystack);
}

function resolveCopyUrl(rawUrl: string): string {
  const resolved = publicUrl(rawUrl);
  if (/^https?:\/\//i.test(resolved)) return resolved;
  if (typeof window !== 'undefined' && resolved.startsWith('/')) {
    return `${window.location.origin}${resolved}`;
  }
  return resolved;
}

export type PersonalAgentArtifactsProps = {
  artifacts?: PersonalAgentArtifactItem[];
  fallbackText?: string;
  onOpenInternal: (path: string) => void;
  onCopyLink?: (url: string) => void;
};

type ArtifactActionButtonsProps = {
  openHref?: string;
  onOpenInternal?: () => void;
  copyUrl?: string | null;
  downloadHref?: string;
  downloadName?: string;
  onCopyLink?: (url: string) => void;
  t: (key: string) => string;
};

function ArtifactActionButtons({
  openHref,
  onOpenInternal,
  copyUrl,
  downloadHref,
  downloadName,
  onCopyLink,
  t,
}: ArtifactActionButtonsProps) {
  return (
    <span className="om-pa-art-actions">
      {openHref && (
        <a
          className="om-pa-art-btn"
          href={openHref}
          target="_blank"
          rel="noopener noreferrer"
        >
          <RiExternalLinkLine size={12} />
          <span>{t('Open')}</span>
        </a>
      )}
      {onCopyLink && copyUrl && (
        <Button
          variant="plain"
          type="button"
          className="om-pa-art-btn"
          onClick={() => onCopyLink(resolveCopyUrl(copyUrl))}
        >
          <RiLink size={12} />
          <span>{t('Copy link')}</span>
        </Button>
      )}
      {onOpenInternal && (
        <Button
          variant="plain"
          type="button"
          className="om-pa-art-btn"
          onClick={onOpenInternal}
        >
          <RiArrowRightUpLine size={12} />
          <span>{t('Open')}</span>
        </Button>
      )}
      {downloadHref && (
        <a
          className="om-pa-art-btn"
          href={downloadHref}
          download={downloadName || ''}
          onClick={() => {
            trackV2ElementClicked(
              {
                page: 'chat',
                scene: 'odi',
                area: 'odi_chat',
                element: 'odi_artifact_download',
              },
              { studio: 'odi', workType: 'none' },
            );
          }}
        >
          <RiDownload2Line size={12} />
          <span>{t('Download')}</span>
        </a>
      )}
    </span>
  );
}

type ArtifactMediaFooterProps = {
  as?: 'div' | 'figcaption';
  tone: 'image' | 'video' | 'audio';
  icon: 'image-line' | 'file-video-line' | 'music-2-line';
  title: string;
  dims?: string | null;
  openHref?: string;
  copyUrl: string;
  downloadHref?: string;
  downloadName?: string;
  onCopyLink?: (url: string) => void;
  t: (key: string) => string;
};

function ArtifactMediaFooter({
  as = 'div',
  tone,
  icon,
  title,
  dims,
  openHref,
  copyUrl,
  downloadHref,
  downloadName,
  onCopyLink,
  t,
}: ArtifactMediaFooterProps) {
  const Tag = as;
  return (
    <Tag className="om-pa-art-foot">
      <span className="om-pa-art-meta">
        <span className="om-pa-art-meta-icon" data-tone={tone} aria-hidden="true">
          <RemixIcon name={icon} size={13} />
        </span>
        <span className="om-pa-art-title">{title}</span>
        {dims && <span className="om-pa-art-dim">{dims}</span>}
      </span>
      <ArtifactActionButtons
        openHref={openHref}
        copyUrl={copyUrl}
        downloadHref={downloadHref}
        downloadName={downloadName}
        onCopyLink={onCopyLink}
        t={t}
      />
    </Tag>
  );
}

export function PersonalAgentArtifacts({
  artifacts,
  fallbackText,
  onOpenInternal,
  onCopyLink,
}: PersonalAgentArtifactsProps) {
  const { t } = useI18n();

  const items = useMemo(() => {
    const merged: PersonalAgentArtifactItem[] = [];
    const seen = new Set<string>();
    const add = (item: PersonalAgentArtifactItem) => {
      const inferredRef = item.assetId && item.versionId
        ? { assetId: item.assetId, versionId: item.versionId }
        : (
            extractSameOriginLibraryAssetRef(item.previewUrl)
            ?? extractSameOriginLibraryAssetRef(item.url)
            ?? extractSameOriginLibraryAssetRef(item.downloadUrl)
          );
      const key = inferredRef
        ? `${inferredRef.assetId}:${inferredRef.versionId}`
        : item.projectId
          ? `${item.kind}:${item.projectId}`
          : item.id || `${item.kind}:${item.previewUrl || item.downloadUrl || item.url || ''}`;
      if (!key || seen.has(key)) return;
      seen.add(key);
      merged.push(item);
    };
    for (const art of artifacts ?? []) add(art);
    for (const fallback of extractLegacyAssetItems(fallbackText)) add(fallback);
    return merged;
  }, [artifacts, fallbackText]);

  if (items.length === 0) return null;

  return (
    <div className="om-pa-artifacts">
      {items.map((item) => {
        const mediaSrc = item.previewUrl || item.url;
        const downloadHref = item.downloadUrl || (mediaSrc ? setUrlQueryParam(mediaSrc, 'download', '1') : undefined);
        const dims = item.width && item.height ? `${item.width} × ${item.height}` : null;

        if (isImageArtifact(item)) {
          const imageMedia = resolveOdiImageMedia(item);
          if (!imageMedia) return null;
          const imageTitle = item.title || t('Generated image');
          return (
            <figure key={item.id} className="om-pa-art-media">
              <OdiArtifactImage
                item={item}
                media={imageMedia}
                title={imageTitle}
                t={t}
              />
              <ArtifactMediaFooter
                as="figcaption"
                tone="image"
                icon="image-line"
                title={imageTitle}
                dims={dims}
                openHref={imageMedia.openUrl}
                copyUrl={imageMedia.openUrl}
                downloadHref={imageMedia.downloadUrl}
                downloadName={item.title}
                onCopyLink={onCopyLink}
                t={t}
              />
            </figure>
          );
        }

        if (isVideoArtifact(item) && mediaSrc) {
          return (
            <div key={item.id} className="om-pa-art-media">
              <video
                className="om-pa-art-video"
                src={mediaSrc}
                controls
                playsInline
                preload="metadata"
              />
              <ArtifactMediaFooter
                tone="video"
                icon="file-video-line"
                title={item.title || t('Video')}
                copyUrl={mediaSrc}
                downloadHref={downloadHref}
                downloadName={item.title}
                onCopyLink={onCopyLink}
                t={t}
              />
            </div>
          );
        }

        if (isAudioArtifact(item) && mediaSrc) {
          return (
            <div key={item.id} className="om-pa-art-audio-card">
              <ArtifactMediaFooter
                tone="audio"
                icon="music-2-line"
                title={item.title || t('Audio')}
                copyUrl={mediaSrc}
                downloadHref={downloadHref}
                downloadName={item.title}
                onCopyLink={onCopyLink}
                t={t}
              />
              <audio className="om-pa-art-audio" src={mediaSrc} controls preload="metadata" />
            </div>
          );
        }

        if (isProjectArtifact(item)) {
          const internalPath = projectRoute(item);
          const shareUrl = item.url || internalPath;
          return (
            <div key={item.id} className="om-pa-art-project-card">
              <span className="om-pa-art-project-icon" data-kind={item.kind} aria-hidden="true">
                <RemixIcon name={projectIcon(item.kind)} size={15} />
              </span>
              <div className="om-pa-art-project-copy">
                <span className="om-pa-art-title">{item.title || projectSubtitle(item, t)}</span>
                <span className="om-pa-art-sub">{projectSubtitle(item, t)}</span>
              </div>
              <ArtifactActionButtons
                copyUrl={shareUrl}
                onOpenInternal={internalPath ? () => onOpenInternal(internalPath) : undefined}
                onCopyLink={onCopyLink}
                t={t}
              />
            </div>
          );
        }

        const genericHref = item.previewUrl || item.url || item.downloadUrl;
        if (genericHref) {
          const isDeck = isDeckArtifact(item);
          return (
            <div key={item.id} className="om-pa-art-project-card">
              <span className="om-pa-art-project-icon" data-kind={isDeck ? 'deck' : 'file'} aria-hidden="true">
                {isDeck ? <RiSlideshowLine size={15} /> : <RiFileTextLine size={15} />}
              </span>
              <div className="om-pa-art-project-copy">
                <span className="om-pa-art-title">{item.title || (isDeck ? t('Presentation / Deck') : t('Saved file'))}</span>
                <span className="om-pa-art-sub">{isDeck ? t('Presentation / Deck') : t('Saved file')}</span>
              </div>
              <ArtifactActionButtons
                openHref={genericHref}
                copyUrl={genericHref}
                downloadHref={item.downloadUrl}
                downloadName={item.title}
                onCopyLink={onCopyLink}
                t={t}
              />
            </div>
          );
        }

        return null;
      })}
    </div>
  );
}
