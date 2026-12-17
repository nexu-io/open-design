import { useState } from 'react';
import { useI18n } from '../../i18n';
import type { DesignCloudClient, DesignProjectSummary } from '../../providers/design-cloud-client';
import { migrationCopy } from './migration-copy';

export function DeleteImportedCopy({ client, project, onDeleted }: {
  client: DesignCloudClient; project: DesignProjectSummary; onDeleted(): void;
}) {
  const { locale, t } = useI18n();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  if (!project.isImported || !project.isOwner || !project.capabilities.canManageProject) return null;
  const copy = migrationCopy[locale];
  async function remove() {
    if (!window.confirm([copy.remove + '?', project.title, copy.preserved].join('\n'))) return;
    setPending(true);
    setError(false);
    try {
      await client.deleteImportedCloudProject(project.projectId);
      onDeleted();
    } catch { setError(true); setPending(false); }
  }
  return <>
    <button data-testid="delete-imported-cloud-copy-button" disabled={pending} onClick={() => void remove()}>
      {copy.remove}
    </button>
    {error && <span role="alert">{t('designs.status.failed')}</span>}
  </>;
}
