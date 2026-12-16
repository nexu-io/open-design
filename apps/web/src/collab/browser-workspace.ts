import type { WorkspaceCollabContext, WorkspaceDirectoryItem } from '@open-design/contracts';
import { workspaceScopeHeaders } from './workspace-identity';
import { currentWorkspaceContextRequestToken } from './useWorkspaceContext';

export function requestWorkspaceSelection(target: WorkspaceDirectoryItem, browser: boolean) {
  if (browser) {
    return fetch('/api/workspace/context', { cache: 'no-store', headers: workspaceScopeHeaders(target) });
  }
  return fetch('/api/workspace/active', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workspaceId: target.workspaceId, workspaceMemberId: target.workspaceMemberId }),
  });
}

/** AMR owns membership and invitation actions. Never forward Design credentials. */
export async function openBrowserMembersConsole(context: WorkspaceCollabContext): Promise<void> {
  const token = currentWorkspaceContextRequestToken();
  try {
    const response = await fetch('/api/workspace/members/console', {
      cache: 'no-store', headers: workspaceScopeHeaders(context),
    });
    if (!response.ok) throw new Error('Members console unavailable');
    const { url } = await response.json();
    const target = new URL(url);
    if (!['https:', 'http:'].includes(target.protocol)
      || target.username || target.password
      || (context.workspaceSettingsUrl && target.origin !== new URL(context.workspaceSettingsUrl).origin)
      || target.searchParams.get('workspaceId') !== context.workspaceId) {
      throw new Error('Invalid members console destination');
    }
    if (token === currentWorkspaceContextRequestToken()) window.location.assign(target.href);
  } catch {
    if (token === currentWorkspaceContextRequestToken()) window.dispatchEvent(new Event('amr-web-intent-error'));
  }
}
