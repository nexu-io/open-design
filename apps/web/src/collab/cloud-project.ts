import type { DesignCloudClient, DesignProjectDetail, DesignProjectSummary } from '../providers/design-cloud-client';

export interface CloudProjectContext {
  client: DesignCloudClient;
  project: DesignProjectDetail;
  onForkSuccess: (copy: DesignProjectDetail) => void;
  onVisibilityChange?: (project: DesignProjectSummary) => void;
}

export function cloudProjectAccess({ capabilities, projectMode }: Pick<DesignProjectSummary, 'capabilities' | 'projectMode'>) {
  return { ...capabilities, viewerOnly: !capabilities.canWrite || projectMode === 'archived' };
}
