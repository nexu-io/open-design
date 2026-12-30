import { Button } from 'open-design-ui/button';
import { motionExportOrderTimestampMs } from '../../../shared/export-spec';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { normalizeMediaUrl } from './MediaPreviewLightbox';
import { handleMotionExportDownload, resolveMotionExportDownloadUrl, resolveMotionExportPlayUrl } from './motionExportUrls';
import type { MotionExportVersionMeta } from './assetPresentation';

type TranslateFn = (key: string, params?: Record<string, string | number>, context?: string) => string;

export function resolveDeliverableStageVideoUrl(
  artifact: SuperAgentArtifact,
  thumbUrl: string | null,
  cloud: boolean,
): string | null {
  if (thumbUrl || (artifact.kind !== 'motion-export' && artifact.kind !== 'asset-video')) return null;
  const url = artifact.kind === 'motion-export'
    ? resolveMotionExportPlayUrl(artifact, cloud)
    : normalizeMediaUrl(artifact.url || artifact.downloadUrl);
  return url || null;
}

export function formatMotionDeliverableSubtitle(
  artifact: SuperAgentArtifact,
  motionExportMeta: MotionExportVersionMeta | undefined,
  locale: string,
  t: TranslateFn,
  formatClock: (seconds: number) => string,
): string | null {
  if (artifact.kind !== 'motion-export') return null;
  const multiVersion = Boolean(motionExportMeta && motionExportMeta.totalVersions > 1);
  const history = multiVersion && motionExportMeta && !motionExportMeta.isLatest
    ? `V${motionExportMeta.versionNumber} · ${new Date(motionExportOrderTimestampMs(artifact)).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}`
    : undefined;
  const duration = artifact.durationSec && Number.isFinite(artifact.durationSec) && artifact.durationSec > 0
    ? formatClock(artifact.durationSec).padStart(5, '0') : undefined;
  return [history || t('Motion Video'), duration, history && t('Read-only video. Edits apply to the latest project.')].filter(Boolean).join(' · ');
}

export function MotionDeliverableCardTitle({
  artifact,
  motionExportMeta,
  t,
}: {
  artifact: SuperAgentArtifact;
  motionExportMeta?: MotionExportVersionMeta;
  t: TranslateFn;
}) {
  const title = <strong title={artifact.title}>{artifact.title}</strong>;
  if (artifact.kind !== 'motion-export' || !motionExportMeta || motionExportMeta.totalVersions <= 1 || !motionExportMeta.isLatest) {
    return title;
  }
  return (
    <span className="om-sa-export-title">
      {title}
      <span className="om-sa-export-latest">{t('Latest', {}, 'Motion export')}</span>
    </span>
  );
}

export function MotionExportHistory({ clips, versions, onOpen, onNotify }: {
  onNotify?: (message: string, tone: 'error') => void;
  clips: SuperAgentArtifact[];
  versions: ReadonlyMap<string, MotionExportVersionMeta>;
  onOpen: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const cloud = useCloudDisklessMode();
  return (
    <details className="om-sa-export-history">
      <summary>{t('Other versions in this turn')} ({clips.length})</summary>
      <small>{t('Read-only video. Edits apply to the latest project.')}</small>
      {clips.map(clip => {
        const download = resolveMotionExportDownloadUrl(clip, cloud);
        const version = 'V' + versions.get(clip.id)?.versionNumber;
        const date = new Date(motionExportOrderTimestampMs(clip));
        return (
          <div key={clip.id}>
            <Button variant="plain" type="button" onClick={() => onOpen(clip.id)} aria-label={t('Play') + ' ' + version}>
              <RemixIcon name="play-fill" size={16} aria-hidden="true" />
              {version}
              <time>{date.toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}</time>
            </Button>
            {download && (
              <a href={download} download={clip.title + ' ' + version + '.mp4'} aria-label={t('Download') + ' ' + version}
                onClick={event => handleMotionExportDownload(event, cloud, clip.title, () => onNotify?.(t('Download failed'), 'error'))}>
                <RemixIcon name="download-2-line" size={14} aria-hidden="true" />
                {t('Download')}
              </a>
            )}
          </div>
        );
      })}
    </details>
  );
}
