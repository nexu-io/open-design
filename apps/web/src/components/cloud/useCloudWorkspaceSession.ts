import type { WorkspaceActiveRequest, WorkspaceCollabContext, WorkspaceDirectoryItem, WorkspaceDirectoryResponse } from '@open-design/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { workspaceScopeHeaders } from '../../collab/workspace-identity';
import { workbenchHost } from '../../platform/hosted-runtime';
import {
  DesignCloudApiError, getDesignAuthSession, logoutDesignSession, type DesignAuthSession as Session,
} from '../../providers/design-cloud-client';

type Runtime = { session: Session; context: WorkspaceCollabContext | null };
type Selection = Pick<WorkspaceDirectoryItem, 'workspaceId' | 'workspaceMemberId'>;
const selectionKey = 'od.cloud.workspace.v1';
const logoutKey = 'od.cloud.logout.v1';

function clearAccount() {
  try {
    sessionStorage.removeItem(selectionKey);
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key?.startsWith('od.pilot.v1:') || key?.startsWith('od.pilot.init.v1:')) sessionStorage.removeItem(key);
    }
  } catch { /* A storage-restricted tab has no persisted selection. */ }
}

function restore(revision: string): Selection | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(selectionKey) ?? 'null');
    if (!saved) return;
    if (saved.revision !== revision) clearAccount();
    else if (saved.workspaceId?.trim() && saved.workspaceMemberId?.trim()) return saved;
  } catch { /* Malformed and unavailable storage are both cache misses. */ }
}

async function request(path: string, init: RequestInit = {}) {
  const host = workbenchHost();
  const options: RequestInit = { credentials: 'include', cache: 'no-store', ...init };
  const response = await (host ? host.fetch(host.apiPrefix + path, options) : fetch(path, options));
  if (!response.ok) throw new DesignCloudApiError(response.status, 'WORKSPACE_REQUEST_FAILED', path, false, false);
  return response.json();
}

export async function cloudDirectory(signal?: AbortSignal) {
  const data: WorkspaceDirectoryResponse = await request('/api/workspace/directory?refresh=1', { signal });
  return data.items.filter(row => row.memberStatus === 'active' && row.lifecycleState !== 'deleted'
    && row.lifecycleState !== 'deleting' && row.workspaceMemberId?.trim() && row.workspaceId?.trim());
}

async function verify(selection?: Selection, signal?: AbortSignal): Promise<WorkspaceCollabContext | null> {
  const { context } = await request('/api/workspace/context', {
    signal, headers: selection ? workspaceScopeHeaders(selection) : undefined,
  });
  return checkedContext(context, selection);
}

function checkedContext(context: WorkspaceCollabContext | null, selection?: Selection) {
  if (selection && (!context || context.workspaceId !== selection.workspaceId
    || context.workspaceMemberId !== selection.workspaceMemberId || context.memberStatus !== 'active'
    || context.lifecycleState === 'deleted' || context.lifecycleState === 'deleting')) {
    throw new DesignCloudApiError(403, 'WORKSPACE_FORBIDDEN', 'Workspace membership changed', false, false);
  }
  return context;
}

export function useCloudWorkspaceSession(options: { shouldHoldRevokedWorkspace?: () => boolean } = {}) {
  const [runtime, setRuntime] = useState<Runtime | null>();
  const [failed, setFailed] = useState(false);
  const [workspaceRevoked, setWorkspaceRevoked] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const current = useRef<Runtime | null>();
  const epoch = useRef(0);
  const cloud = useRef(false);
  const shouldHold = useRef(options.shouldHoldRevokedWorkspace);
  shouldHold.current = options.shouldHoldRevokedWorkspace;

  const publish = useCallback((value: Runtime | null, keepRecovering = false) => {
    current.current = value;
    setFailed(false);
    setWorkspaceRevoked(false);
    if (!keepRecovering) setRecovering(false);
    setRuntime(value);
    if (!value || value.session.mode !== 'oidc') return;
    const { session: { credentialRevision: revision }, context } = value;
    if (!context) { clearAccount(); return; }
    if (workbenchHost() || !revision || !context.workspaceMemberId) return;
    try {
      const { workspaceId, workspaceMemberId } = context;
      sessionStorage.setItem(selectionKey, JSON.stringify({ revision, workspaceId, workspaceMemberId }));
    } catch { /* Keep the verified in-memory selection in this tab. */ }
  }, []);

  const refresh = useCallback(async () => {
    const generation = ++epoch.current;
    const previous = current.current;
    try {
      const session: Session | null = await getDesignAuthSession();
      if (generation !== epoch.current) return;
      if (!session) {
        if (workbenchHost() || cloud.current) throw new Error('Cloud session unavailable');
        publish(null);
        return;
      }
      cloud.current = true;
      if (!session.authenticated) { publish({ session, context: null }); return; }
      const revision = session.mode === 'oidc' && session.credentialRevision;
      if (previous && previous.session.credentialRevision !== session.credentialRevision) {
        clearAccount();
        setRuntime(undefined);
        current.current = undefined;
      }
      // The shell selects the active workspace. Never restore a standalone
      // tab choice or substitute a personal workspace after a denial.
      const hosted = !!workbenchHost();
      const selected = revision ? current.current?.context ?? (hosted ? undefined : restore(revision)) : undefined;
      let context: WorkspaceCollabContext | null;
      try {
        context = await verify(selected);
      } catch (cause) {
        if (generation !== epoch.current) return;
        if (!(cause instanceof DesignCloudApiError && cause.status === 403 && revision)) throw cause;
        if (shouldHold.current?.()) {
          // Keep an editor with unsaved changes mounted in revoked read-only mode until the user leaves.
          clearAccount();
          setWorkspaceRevoked(true);
          return;
        }
        // A removed membership can invalidate even the session's restart default.
        if (hosted) {
          publish({ session, context: null });
          return;
        }
        setRecovering(true);
        publish({ session, context: null }, true);
        const personal = (await cloudDirectory()).find(row => row.workspaceType === 'personal');
        if (!personal || generation !== epoch.current) {
          if (generation === epoch.current) setRecovering(false);
          return;
        }
        context = await verify(personal);
      }
      if (generation !== epoch.current) return;
      if (revision && (!context?.workspaceMemberId || context.memberStatus !== 'active'
        || (hosted && (!context.workspaceId?.trim() || !context.workspaceMemberId.trim()
          || context.lifecycleState === 'deleted' || context.lifecycleState === 'deleting')))) {
        publish({ session, context: null });
        return;
      }
      publish({ session, context });
    } catch (cause) {
      if (generation !== epoch.current) return;
      setRecovering(false);
      if (cause instanceof DesignCloudApiError && cause.status === 401 && previous?.session.mode === 'oidc') {
        publish({ session: { authenticated: false, mode: 'oidc' }, context: null });
        return;
      }
      // A temporary outage must not unmount an editor with unsaved changes.
      if (!current.current?.context) setFailed(true);
    }
  }, [publish]);

  const oidc = runtime?.session.mode === 'oidc';
  useEffect(() => {
    void refresh();
    return () => { epoch.current++; };
  }, [refresh]);
  useEffect(() => {
    if (!oidc) return;
    const onFocus = () => { if (!document.hidden) void refresh(); };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== logoutKey || event.newValue !== current.current?.session.credentialRevision) return;
      epoch.current++;
      publish({ session: { authenticated: false, mode: 'oidc' }, context: null });
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('pageshow', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    if (!workbenchHost()) window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pageshow', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('storage', onStorage);
    };
  }, [oidc, refresh, publish]);

  const select = useCallback(async (target: Selection, signal?: AbortSignal) => {
    const session = current.current?.session;
    if (!session?.authenticated || session.mode !== 'oidc') throw new Error('No active account');
    const generation = ++epoch.current;
    // Only an explicit selection changes the session default. Focus and reload verify the tab's own scope.
    const { workspaceId, workspaceMemberId } = target;
    const selection: WorkspaceActiveRequest = {
      workspaceId, workspaceMemberId, expectedCredentialRevision: session.credentialRevision,
    };
    const result = await request('/api/workspace/active', {
      method: 'PUT', signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify(selection),
    });
    if (result.activeWorkspaceId !== workspaceId) throw new Error('Workspace selection mismatch');
    const context = checkedContext(result.context, target);
    if (signal?.aborted || generation !== epoch.current) throw new Error('Selection superseded');
    publish({ session, context });
  }, [publish]);

  const logout = useCallback(async () => {
    const session = current.current?.session;
    if (!session) return;
    const revision = session.credentialRevision;
    if (revision && session.mode === 'oidc') {
      try {
        await request('/api/integrations/vela/logout', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ expectedCredentialRevision: revision }),
        });
      } catch (error) { void refresh(); throw error; }
    } else await logoutDesignSession();
    if (current.current?.session.credentialRevision !== revision) return;
    epoch.current++;
    publish({ session: { mode: session.mode, authenticated: false }, context: null });
    if (revision) {
      try { localStorage.setItem(logoutKey, revision); } catch { /* Other tabs revalidate on focus. */ }
    }
  }, [publish, refresh]);

  return { runtime, failed, workspaceRevoked, recovering, refresh, select, logout };
}
