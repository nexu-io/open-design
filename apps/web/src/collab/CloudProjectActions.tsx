import { Button } from 'open-design-ui/button';
import { RiLockLine, RiTeamLine } from 'open-design-ui/icons';
import { useEffect, useState } from 'react';
import { CloudForkAction } from '../components/AppChromeHeader';
import type { CloudCommentController } from '../comments/useCloudComments';
import { CloudMcp } from '../components/cloud/CloudMcp';
import { CloudComments } from '../comments/CloudComments';
import { useI18n } from '../i18n';
import { cloudProjectAccess, type CloudProjectContext } from './cloud-project';
import { cloudLabels } from './cloud-labels';
import styles from './CloudActions.module.css';

export function CloudProjectActions({
  client, project, onForkSuccess, onVisibilityChange, comments, header = false, onOpenComments, commentsOpen,
}: CloudProjectContext & {
  header?: boolean;
  comments: CloudCommentController;
  onOpenComments?: () => void;
  commentsOpen?: boolean;
}) {
  const { locale, t } = useI18n();
  const { projectId, currentVersionId } = project;
  const access = cloudProjectAccess(project);
  const [visibility, setVisibility] = useState(project.visibility);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setVisibility(project.visibility);
  }, [project.visibility]);

  async function toggleVisibility() {
    if (!access.canChangeVisibility || pending) return;
    setPending(true);
    setError('');
    try {
      const updated = await client.updateProjectVisibility(projectId, visibility === 'team' ? 'private' : 'team');
      setVisibility(updated.visibility);
      onVisibilityChange?.(updated);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  }

  return <>
    {project.mcpEnabled && project.isOwner && client.workspaceMemberId === project.ownerMemberId &&
      <CloudMcp key={JSON.stringify([client.workspaceId, client.workspaceMemberId, projectId])}
        client={client} projectId={projectId} writable={!access.viewerOnly} />}
    {access.canChangeVisibility && <Button type="button" variant="ghost" size="xs"
      icon={visibility === 'team' ? <RiTeamLine /> : <RiLockLine />} disabled={pending}
      role="switch" aria-checked={visibility === 'team'} aria-label={t('pluginsView.tab.team')}
      onClick={toggleVisibility}>
      {visibility === 'team' ? t('pluginsView.tab.team') : cloudLabels[locale][1]}
    </Button>}
    {error && <span role="alert" className={styles.error}>{error}</span>}
    {project.projectMode !== 'archived' && (
      <CloudComments {...comments} onOpenStream={onOpenComments} streamOpen={commentsOpen} />
    )}
    {!header && access.canExport && <a className={styles.action} download href={client.buildExportUrl(projectId, {
      format: 'zip', ...(currentVersionId && { versionId: currentVersionId }),
    })}>{t('common.exportZip')}</a>}
    {!header && project.projectMode !== 'archived' && <CloudForkAction client={client} projectId={projectId} sourceVersionId={currentVersionId}
      canFork={access.canFork} canWrite={!access.viewerOnly} onForkSuccess={onForkSuccess} />}
  </>;
}
