import { useEffect, useState } from 'react';
import { assetMediaUrl } from '../../../shared/asset-library';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { isMediaArtifact } from './assetPresentation';
import { probeMediaPreviewAvailability } from './imagePreviewReadiness';
import { normalizeMediaUrl } from './MediaPreviewLightbox';

export function UnconfirmedResultCard({ artifact }: { artifact: SuperAgentArtifact }) {
  const { t } = useI18n();
  const { assetId, versionId, kind } = artifact;
  const archived = assetId && versionId ? normalizeMediaUrl(assetMediaUrl(assetId, versionId)) : null;
  const file = normalizeMediaUrl(artifact.url || artifact.previewUrl);
  const download = normalizeMediaUrl(artifact.downloadUrl)?.split(/[?#]/, 1)[0];
  const latest = download && /^\/(?:motion-api|cloud-api)\/assets\/[\w-]+\/versions\/[\w-]+\/file$/.test(download)
    ? download : null;
  const [previous, setPrevious] = useState<string | null>();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setPrevious(undefined);
    const check = async () => {
      if (!isMediaArtifact(kind)) return;
      // A repeated save can update the download URL while retaining the first library IDs.
      for (const url of new Set([latest, archived])) {
        if (!url) continue;
        const status = await probeMediaPreviewAvailability(url, kind, signal);
        if (signal.aborted) return;
        if (status === 'ready') {
          setPrevious(url);
          return;
        }
      }
      // Workspace files can change. Probe them only to decide whether to show the warning.
      if (!file || !/^\/(?![\/\\])/.test(file)) return;
      const status = await probeMediaPreviewAvailability(file, kind, signal);
      if (!signal.aborted && status !== 'ready') setPrevious(null);
    };
    void check();
    return () => controller.abort();
  }, [archived, latest, file, kind]);

  return (
    <div className="om-sa-interrupted-card om-sa-unconfirmed-result" role="status">
      <span className="om-sa-interrupted-icon" aria-hidden="true">
        <RemixIcon name="error-warning-line" size={18} />
      </span>
      <div className="om-sa-interrupted-copy">
        <strong>{t('Save not confirmed')}</strong>
        <p className="om-muted">{artifact.title}</p>
        {previous === null && <p>{t('File unavailable')}</p>}
        {previous && (
          <a className="om-sa-link" href={previous} target="_blank" rel="noopener noreferrer">
            {t('Open previous version')}
          </a>
        )}
      </div>
    </div>
  );
}
