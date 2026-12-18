import { Button } from 'open-design-ui/button';
import { RiGitForkLine } from 'open-design-ui/icons';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n, useT } from '../i18n';
import { cloudLabels } from '../collab/cloud-labels';
import styles from '../collab/CloudActions.module.css';
import type { DesignCloudClient, DesignProjectDetail } from '../providers/design-cloud-client';
import { RemixIcon } from './RemixIcon';

export interface CloudForkProps {
  client: Pick<DesignCloudClient, 'forkProject'>;
  projectId: string;
  sourceVersionId?: string | null;
  canFork: boolean;
  canWrite: boolean;
  onForkSuccess: (copy: DesignProjectDetail) => void;
}

export function CloudForkAction({ client, projectId, sourceVersionId, canFork, canWrite, onForkSuccess }: CloudForkProps) {
  const { locale } = useI18n();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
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

  return <>
    <Button type="button" size="xs" variant={canWrite ? 'ghost' : 'primary'}
      icon={<RiGitForkLine />} title={cloudLabels[locale][0]} aria-label={cloudLabels[locale][0]} data-testid="cloud-fork-project-cta"
      data-prominent={!canWrite} disabled={pending} aria-busy={pending} onClick={fork} loading={pending}>
      {!canWrite && 'Fork'}
    </Button>
    {error && <span className={styles.error} role="alert">{error}</span>}
  </>;
}

interface Props {
  fork?: CloudForkProps;
  actions?: ReactNode;
  children?: ReactNode;
  fileActionsBefore?: ReactNode;
  onBack?: () => void;
  backLabel?: string;
  showTrafficSpace?: boolean;
}

export const APP_CHROME_FILE_ACTIONS_ID = 'app-chrome-file-actions';
export const APP_CHROME_FILE_ACTIONS_SELECTOR = '[data-app-chrome-file-actions="true"]';

export function AppChromeHeader({
  fork,
  actions,
  children,
  fileActionsBefore,
  onBack,
  backLabel,
  showTrafficSpace = true,
}: Props) {
  const t = useT();
  const resolvedBackLabel = backLabel ?? t('project.backToProjects');

  return (
    <header className="app-chrome-header">
      {showTrafficSpace ? <div className="app-chrome-traffic-space" aria-hidden /> : null}
      {onBack ? (
        <button
          type="button"
          className="app-chrome-back od-tooltip"
          onClick={onBack}
          title={resolvedBackLabel}
          data-tooltip={resolvedBackLabel}
          data-tooltip-placement="bottom"
          aria-label={resolvedBackLabel}
        >
          <RemixIcon name="arrow-left-line" size={16} />
        </button>
      ) : null}
      {children ? <div className="app-chrome-content">{children}</div> : null}
      <div className="app-chrome-drag" aria-hidden />
      {fileActionsBefore ? <div className="app-chrome-file-actions-before">{fileActionsBefore}</div> : null}
      <div
        id={APP_CHROME_FILE_ACTIONS_ID}
        className="app-chrome-file-actions"
        data-app-chrome-file-actions="true"
      />
      {fork && <CloudForkAction key={fork.projectId} {...fork} />}
      {actions ? <div className="app-chrome-actions">{actions}</div> : null}
    </header>
  );
}

export function SettingsIconButton({
  onClick,
  title,
  ariaLabel,
}: {
  onClick: () => void;
  title: string;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      className="settings-icon-btn od-tooltip"
      onClick={onClick}
      title={title}
      data-tooltip={title}
      data-tooltip-placement="bottom"
      aria-label={ariaLabel}
    >
      <RemixIcon name="settings-line" size={18} />
    </button>
  );
}
