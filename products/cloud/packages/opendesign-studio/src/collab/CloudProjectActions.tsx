import { CloudForkAction } from '../components/AppChromeHeader';
import type { CloudCommentController } from '../comments/useCloudComments';
import { CloudMcp } from '../components/cloud/CloudMcp';
import { CloudComments } from '../comments/CloudComments';
import { useI18n } from '../i18n';
import { cloudProjectAccess, type CloudProjectContext } from './cloud-project';
import styles from './CloudActions.module.css';

export function CloudProjectActions({
  client, project, onForkSuccess, comments, header = false, onOpenComments, commentsOpen,
}: CloudProjectContext & {
  header?: boolean;
  comments: CloudCommentController;
  onOpenComments?: () => void;
  commentsOpen?: boolean;
}) {
  const { t } = useI18n();
  const { projectId, currentVersionId } = project;
  const access = cloudProjectAccess(project);

  return <>
    {project.mcpEnabled && project.isOwner && client.workspaceMemberId === project.ownerMemberId &&
      <CloudMcp key={JSON.stringify([client.workspaceId, client.workspaceMemberId, projectId])}
        client={client} projectId={projectId} writable={!access.viewerOnly} />}
    {project.projectMode !== 'archived' && (
      <CloudComments {...comments} onOpenStream={onOpenComments} streamOpen={commentsOpen}
        workspaceId={project.workspaceId} projectId={projectId}
        viewerMemberId={client.workspaceMemberId || (project.isOwner ? project.ownerMemberId : undefined)} />
    )}
    {!header && access.canExport && <a className={styles.action} download href={client.buildExportUrl(projectId, {
      format: 'zip', ...(currentVersionId && { versionId: currentVersionId }),
    })}>{t('common.exportZip')}</a>}
    {!header && project.projectMode !== 'archived' && <CloudForkAction client={client} projectId={projectId} sourceVersionId={currentVersionId}
      canFork={access.canFork} canWrite={!access.viewerOnly} onForkSuccess={onForkSuccess} />}
  </>;
}
