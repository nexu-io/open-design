import { useEffect, useRef, useState } from 'react';
import { CloudToolbarButton } from './cloud/CloudToolbarButton';
import { RiGitForkLine } from 'open-design-ui/icons';
import { cloudLabels } from '../collab/cloud-labels';
import { useI18n } from '../i18n';
import type { DesignCloudClient, DesignProjectDetail } from '../providers/design-cloud-client';
import styles from './cloud/CloudEditor.module.css';

export interface CloudForkProps {
  client: DesignCloudClient;
  projectId: string;
  sourceVersionId?: string | null;
  canFork: boolean;
  canWrite: boolean;
  showLabel?: boolean;
  onForkSuccess: (project: DesignProjectDetail) => void;
}

export function CloudForkAction({
  client,
  projectId,
  sourceVersionId,
  canFork,
  canWrite,
  showLabel,
  onForkSuccess,
}: CloudForkProps) {
  const { locale } = useI18n();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  if (!canFork) return null;

  async function fork() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError('');
    try {
      const copy = await client.forkProject(projectId, {
        requestId: crypto.randomUUID(),
        ...(sourceVersionId && { sourceVersionId }),
      });
      if (mounted.current) onForkSuccess(copy);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <>
      <CloudToolbarButton
        type="button"
        variant={canWrite ? 'ghost' : 'primary'}
        icon={<RiGitForkLine />}
        label={cloudLabels[locale][0]}
        data-testid="cloud-fork-project-cta"
        data-prominent={!canWrite}
        disabled={pending}
        aria-busy={pending}
        onClick={fork}
        loading={pending}
      >
        {showLabel ? cloudLabels[locale][0] : !canWrite && 'Fork'}
      </CloudToolbarButton>
      {error && (
        <span className={styles.error} role="alert">
          {error}
        </span>
      )}
    </>
  );
}
