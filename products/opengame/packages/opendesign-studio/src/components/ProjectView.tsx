import { useState, type ComponentType } from 'react';
import { cloudProjectAccess } from '../collab/cloud-project';
import { useCloudComments } from '../comments/useCloudComments';
import type { CloudEditorProps } from './FileViewer';
import editorStyles from './cloud/CloudEditor.module.css';

export function CloudProjectView({
  viewer: Viewer,
  projectAuthorizationKey,
  ...props
}: Omit<CloudEditorProps, 'comments'> & {
  projectAuthorizationKey: string;
  viewer: ComponentType<CloudEditorProps>;
}) {
  const { client, project } = props.cloud;
  const { projectId } = project;
  const capabilities = cloudProjectAccess(project);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const comments = useCloudComments({
    client,
    projectId,
    canComment: capabilities.canComment,
    authorityKey: projectAuthorizationKey,
    syncRevision: props.state.remoteHeadRevision ?? props.state.headRevision,
    openCommentCount: props.state.openCommentCount,
    liveSync: project.visibility === 'team' && commentsOpen,
  });

  return (
    <main className={editorStyles.workspace}>
      <Viewer
        {...props}
        comments={comments}
        commentsOpen={commentsOpen}
        onCommentsOpenChange={setCommentsOpen}
      />
    </main>
  );
}
