import { useState } from 'react';
import { Button } from 'open-design-ui/button';
import { RiFocus3Line, RiImageLine, RiMusic2Line, RiVideoLine } from 'open-design-ui/icons';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { canvasMediaType } from './artifactContentType';
import { normalizeMediaUrl, resolveArtifactMediaUrl } from './MediaPreviewLightbox';
import { resolveMotionExportPlayUrl } from './motionExportUrls';

export function CanvasMediaThumb({ src, video, preview = false }: {
  src?: string | null; video: boolean; preview?: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  const Icon = video ? RiVideoLine : RiImageLine;
  if (!src || failed === src) return <Icon aria-hidden size={16} />;
  const className = preview ? 'om-sa-canvas-hover-preview' : 'om-sa-attachment-thumb';
  return video
    ? <video className={className} src={src} aria-hidden muted playsInline loop={preview}
        autoPlay={preview} preload="metadata" onError={() => setFailed(src)} />
    : <img className={className} src={src} alt="" loading="lazy" onError={() => setFailed(src)} />;
}

export function CanvasMediaChip({ artifact, onLocate }: {
  artifact: SuperAgentArtifact; onLocate: (id: string) => void;
}) {
  const { t } = useI18n();
  const type = canvasMediaType(artifact);
  const src = artifact.kind === 'motion-export'
    ? resolveMotionExportPlayUrl(artifact, getCachedCloudDisklessMode())
    : artifact.kind === 'workspace-file'
      ? normalizeMediaUrl(artifact.url || artifact.previewUrl || artifact.downloadUrl)
      : resolveArtifactMediaUrl(artifact);
  const label = `${t('Focus on canvas')} · ${artifact.title}`;
  const visual = type === 'video' || type === 'image';
  return (
    <Tooltip label={label} delay={180} previewOnly preview={visual && src
      ? <CanvasMediaThumb src={src} video={type === 'video'} preview /> : undefined}>
      <Button variant="plain" size="xs" type="button" className="om-sa-canvas-media-chip"
        aria-label={label} data-artifact-id={artifact.id} onClick={() => onLocate(artifact.id)}>
        <span className="om-sa-canvas-media-icon">
          {visual ? <CanvasMediaThumb src={src} video={type === 'video'} /> : <RiMusic2Line size={16} />}
          <RiFocus3Line className="om-sa-canvas-locate" size={16} aria-hidden />
        </span>
        <span className="om-sa-canvas-media-title">{artifact.title}</span>
      </Button>
    </Tooltip>
  );
}
