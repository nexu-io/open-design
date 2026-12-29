import { useParams } from 'react-router';
import { InteractiveStudioView } from '../components/interactive/InteractiveStudioView';

export function InteractiveWorkspacePage() {
  const { projectId, canvasId } = useParams<{ projectId: string; canvasId?: string }>();
  if (!projectId) return null;
  return <InteractiveStudioView projectId={projectId} canvasId={canvasId} />;
}

export default InteractiveWorkspacePage;
