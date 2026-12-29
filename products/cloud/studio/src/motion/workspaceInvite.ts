import type { CloudWorkspaceSummary } from './cloudAccountTypes';

export function canInviteWorkspaceMembers(
  signedIn: boolean,
  activeWorkspace?: Pick<CloudWorkspaceSummary, 'role' | 'effectiveWriteAccess'> | null,
): boolean {
  return (
    signedIn &&
    activeWorkspace?.effectiveWriteAccess !== 'read_only' &&
    (!activeWorkspace || activeWorkspace.role === 'owner' || activeWorkspace.role === 'admin')
  );
}

export function openWorkspaceInvite(
  consoleUrl: string | undefined,
  activeWorkspace: Pick<CloudWorkspaceSummary, 'externalWorkspaceId'> | null | undefined,
  onFallback: () => void,
  options?: { source?: string },
): void {
  const rawBase = consoleUrl?.trim();
  const externalWsId = activeWorkspace?.externalWorkspaceId?.trim();
  if (rawBase && externalWsId) {
    try {
      const url = new URL(rawBase);
      if (url.protocol === 'https:' || url.protocol === 'http:') {
        url.pathname = url.pathname.replace(/\/(?:settings|team)\/?$/, '').replace(/\/?$/, '/team');
        const params = new URLSearchParams({
          workspaceId: externalWsId,
          invite: 'auto',
          workspaceScope: 'invite',
        });
        const source = options?.source?.trim().toLowerCase();
        if (source && /^[a-z0-9_]{1,48}$/.test(source)) {
          params.set('source', source);
        }
        url.search = params.toString();
        url.hash = '';
        window.open(url.href, '_blank', 'noopener,noreferrer');
        return;
      }
    } catch {
      // fail-open: invalid consoleUrl falls through to account settings.
    }
  }
  onFallback();
}
