import type { DesignCloudClient, DesignProjectDetail, DesignProjectSummary } from '../providers/design-cloud-client';

export interface CloudProjectContext {
  client: DesignCloudClient;
  project: DesignProjectDetail;
  onForkSuccess: (copy: DesignProjectDetail) => void;
  onVisibilityChange?: (project: DesignProjectSummary) => void;
  workspaceReadOnly?: boolean;
  workspaceBillingFrozen?: boolean;
  canManageBilling?: boolean;
  workspaceBillingUrl?: string;
}

export function cloudProjectAccess({ capabilities, projectMode }: Pick<DesignProjectSummary, 'capabilities' | 'projectMode'>) {
  const archived = projectMode === 'archived';
  return {
    ...capabilities,
    ...(archived && { canWrite: false, canComment: false, canFork: false, canRestoreVersion: false,
      canPublish: false, canStopShare: false }),
    canChangeVisibility: !archived && capabilities.canManageProject,
    viewerOnly: !capabilities.canWrite || archived,
  };
}
