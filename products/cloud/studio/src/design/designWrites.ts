import { createDesignCloudClient, DesignCloudApiError, resolveDesignCloudRuntime } from '../../../packages/opendesign-studio/src/providers/design-cloud-client';
import type { DesignTemplateSummary } from '../../../shared/design-project';
import { getPrivateCacheEpoch } from '../motion/swrCache';
import { isCloudFeatureEnabled } from '../utils/cloudFeatures';
import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { DesignApiError, designClient, makeRequestId } from './designClient';

function usesDesignCloud() {
  return getCachedCloudDisklessMode() && isCloudFeatureEnabled('opendesignCloud');
}

async function workspaceClient() {
  const epoch = getPrivateCacheEpoch();
  const runtime = await resolveDesignCloudRuntime({ force: true, requireActiveWorkspace: true });
  if (!runtime) throw new DesignApiError('UNAUTHENTICATED', 'Sign in to continue', 401);
  if (!runtime.workspaceId || !runtime.workspaceMemberId || epoch !== getPrivateCacheEpoch()) {
    throw new Error('Check your active workspace and try again.');
  }
  return createDesignCloudClient(runtime.workspaceId, undefined, runtime.workspaceMemberId);
}

export function isDesignAuthError(error: unknown) {
  return (error instanceof DesignApiError || error instanceof DesignCloudApiError) && error.status === 401;
}

export async function designEditClient() {
  return usesDesignCloud() ? workspaceClient() : designClient;
}

export async function createDesignFromTemplate(template: DesignTemplateSummary) {
  const templateId = template.id;
  if (!usesDesignCloud()) {
    const { project } = await designClient.createProject({ scenario: template.scenario, templateId });
    return project.id;
  }
  const client = await workspaceClient();
  const { projectId } = await client.createTemplateProject({
    templateId, requestId: makeRequestId('create'),
  });
  if (!projectId) throw new Error('Could not create project');
  return projectId;
}
