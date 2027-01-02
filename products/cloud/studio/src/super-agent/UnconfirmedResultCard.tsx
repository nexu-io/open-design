import { useEffect, useState } from 'react';
import { assetMediaUrl } from '../../../shared/asset-library';
import { readPublicBase } from '../../../shared/public-base';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { isMediaArtifact } from './assetPresentation';
import { probeMediaPreviewAvailability } from './imagePreviewReadiness';
import { normalizeMediaUrl } from './MediaPreviewLightbox';

function versionFileUrl(raw?: string): string | null {
  const url = normalizeMediaUrl(raw)?.split(/[?#]/, 1)[0];
  if (!url) return null;
  const base = readPublicBase();
  let path = url;
  if (base && path.startsWith(base.origin + '/')) path = path.slice(base.origin.length);
  if (base && path.startsWith(base.apiPrefix + '/')) path = path.slice(base.apiPrefix.length);
  return /^\/(?:motion-api|cloud-api)\/assets\/[\w-]+\/versions\/[\w-]+\/file$/.test(path) ? url : null;
}

export function UnconfirmedResultCard({ artifact }: { artifact: SuperAgentArtifact }) {
  const { t } = useI18n();
  const { assetId, versionId, kind } = artifact;
  const file = normalizeMediaUrl(artifact.url || artifact.previewUrl);
  // A repeated save can update the download URL while retaining the first library IDs.
  const archive = versionFileUrl(artifact.downloadUrl)
    ?? (assetId && versionId ? normalizeMediaUrl(assetMediaUrl(assetId, versionId)) : null);
  const [previous, setPrevious] = useState<string | null>();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setPrevious(undefined);
    const check = async () => {
      if (!isMediaArtifact(kind)) return;
      if (archive) {
        const status = await probeMediaPreviewAvailability(archive, kind, signal);
        if (signal.aborted) return;
        if (status === 'ready') {
          setPrevious(archive);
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
  }, [archive, file, kind]);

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
