import { designApiPrefix, workbenchHost } from '../platform/hosted-runtime';
import type { WorkspaceCollabContext, WorkspaceDirectoryItem } from '../shims/contracts';
import { isBrowserWorkspace, workspaceScopeHeaders } from './workspace-identity';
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

type ConsoleIntent = 'members' | 'invite';

export function canOpenBrowserConsole(context: WorkspaceCollabContext, intent: ConsoleIntent) {
  if (!isBrowserWorkspace(context) || !context.workspaceSettingsUrl || !context.workspaceMemberId?.trim()
    || !context.workspaceId?.trim() || context.memberStatus !== 'active'
    || !['personal', 'team'].includes(context.workspaceType)
    || !['owner', 'admin', 'member'].includes(context.role)) return false;
  if (intent === 'invite') return context.lifecycleState === 'active' && context.permissions?.canInviteMembers === true;
  return context.workspaceType === 'team' && (context.role === 'owner' || context.role === 'admin')
    && (context.lifecycleState === 'active' || context.lifecycleState === 'billing_past_due')
    && context.permissions?.canManageMembers === true;
}

/** AMR owns membership and invitation actions. Never forward Design credentials. */
export async function openBrowserMembersConsole(context: WorkspaceCollabContext, intent?: ConsoleIntent,
  signal?: AbortSignal): Promise<boolean> {
  const token = currentWorkspaceContextRequestToken();
  const current = () => !signal?.aborted && token === currentWorkspaceContextRequestToken();
  try {
    const permitted = intent ? canOpenBrowserConsole(context, intent)
      : canOpenBrowserConsole(context, 'members') || canOpenBrowserConsole(context, 'invite');
    if (!permitted || !context.workspaceSettingsUrl) {
      throw new Error('Members console unavailable');
    }
    const expected = new URL(context.workspaceSettingsUrl);
    if (!['https:', 'http:'].includes(expected.protocol) || expected.username || expected.password
      || !expected.pathname.endsWith('/settings') || expected.searchParams.getAll('workspaceId').length !== 1
      || expected.searchParams.get('workspaceId') !== context.workspaceId) {
      throw new Error('Invalid members console base');
    }
    expected.pathname = expected.pathname.replace(/\/settings$/, '/team');
    expected.search = new URLSearchParams({ workspaceId: context.workspaceId }).toString();
    expected.hash = '';
    if (intent === 'invite') expected.searchParams.set('invite', 'auto');
    const host = workbenchHost();
    const consolePath = '/api/design/workspace/members/console';
    const init: RequestInit = {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      ...(signal && { signal }),
      headers: { ...workspaceScopeHeaders(context), ...(intent && { 'x-od-console-intent': intent }) },
    };
    const response = await (host ? host.fetch(host.apiPrefix + consolePath, init) : fetch(designApiPrefix() + consolePath, init));
    if (!response.ok) throw new Error('Members console unavailable');
    const { url } = await response.json();
    if (url !== expected.href) throw new Error('Invalid members console destination');
    if (!current()) return false;
    // The console verifies the target with AMR without switching the account default.
    if (intent === 'invite') expected.searchParams.set('workspaceScope', 'invite');
    window.location.assign(expected.href);
    return true;
  } catch {
    if (current() && !intent) window.dispatchEvent(new Event('amr-web-intent-error'));
    return false;
  }
}
