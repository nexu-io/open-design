import { DraftRecoveryContext } from './draftRecovery';
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { designApiPrefix, workbenchHost } from '../../platform/hosted-runtime';
import {
  getOrFetchDesignSession,
  invalidateDesignSessionCache,
  peekCachedDesignSession,
  setCachedDesignSession,
  type CachedDesignSessionPayload,
} from '../../providers/design-cloud-cache';
import {
  DesignCloudApiError,
  logoutDesignSession,
  type DesignAuthSession as Session,
} from '../../providers/design-cloud-client';
import type { WorkspaceCollabContext, WorkspaceDirectoryItem } from '../../shims/contracts';

type DesignSessionPayload = CachedDesignSessionPayload;

type Runtime = { session: Session; context: WorkspaceCollabContext | null };
type Selection = Pick<WorkspaceDirectoryItem, 'workspaceId' | 'workspaceMemberId'>;

async function fetchDesignSession(signal?: AbortSignal): Promise<DesignSessionPayload> {
  const host = workbenchHost();
  const path = '/api/design/session';
  const init: RequestInit = { credentials: 'include', cache: 'no-store', signal };
  const response = await (host ? host.fetch(host.apiPrefix + path, init) : fetch(designApiPrefix() + path, init));
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      invalidateDesignSessionCache();
    }
    throw new DesignCloudApiError(response.status, 'SESSION_REQUEST_FAILED', path, false, false);
  }
  const payload = (await response.json()) as DesignSessionPayload;
  setCachedDesignSession(payload);
  return payload;
}

function toRuntime(payload: DesignSessionPayload): Runtime {
  if (!payload.authenticated) {
    return {
      session: { authenticated: false, mode: 'oidc', pilotEnabled: false },
      context: null,
    };
  }
  const workspaces = payload.workspaces ?? [];
  const activeWs =
    workspaces.find(w => w.workspaceId === payload.activeWorkspaceId) ?? workspaces[0] ?? null;
  return {
    session: {
      authenticated: true,
      mode: 'oidc',
      email: payload.user?.email ?? undefined,
      credentialRevision: payload.user?.appUserId || '1',
      pilotEnabled: false,
    },
    context: activeWs ? toCollabContext(payload, activeWs) : null,
  };
}

export function useRevokedDraft(text: string | undefined, user: string | null | undefined, workspace: string | undefined) {
  const register = useContext(DraftRecoveryContext);
  useLayoutEffect(() => {
    if (!register || !user || !workspace || !text) return;
    return register(async () => {
      const next = await fetchDesignSession();
      if (!next.authenticated || next.user?.appUserId !== user || !next.workspaces?.length) return null;
      if (next.workspaces.some(item => item.workspaceId === workspace)) return null;
      return next.workspaces.some(item => item.workspaceId === next.activeWorkspaceId && item.workspaceType === 'personal')
        ? text : null;
    });
  }, [register, text, user, workspace]);
}

function toDirectoryItem(
  ws: NonNullable<DesignSessionPayload['workspaces']>[number],
): WorkspaceDirectoryItem {
  return {
    workspaceId: ws.workspaceId,
    workspaceName: ws.workspaceName,
    workspaceType: ws.workspaceType,
    workspaceMemberId: ws.workspaceMemberId,
    role: ws.role,
    memberStatus: 'active',
    lifecycleState: ws.lifecycleState,
    effectiveWriteAccess: ws.effectiveWriteAccess,
    isDefault: ws.isDefault,
    planTier: ws.planTier,
  };
}

function buildWorkspaceSettingsUrl(base: string | null | undefined, workspaceId: string): string | null {
  if (!base?.trim()) return null;
  try {
    const url = new URL(base.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    url.pathname = url.pathname.replace(/\/settings\/?$/, '').replace(/\/?$/, '/settings');
    url.search = new URLSearchParams({ workspaceId }).toString();
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

function toCollabContext(
  payload: DesignSessionPayload,
  ws: NonNullable<DesignSessionPayload['workspaces']>[number],
): WorkspaceCollabContext {
  const writable = ws.effectiveWriteAccess === 'writable' && ws.lifecycleState === 'active';
  return {
    authFlow: 'browser_oidc',
    workspaceId: ws.workspaceId,
    workspaceName: ws.workspaceName,
    workspaceType: ws.workspaceType,
    workspaceMemberId: ws.workspaceMemberId,
    appUserId: payload.user?.appUserId ?? null,
    selfAvatarUrl: payload.user?.avatarUrl ?? null,
    role: ws.role,
    memberStatus: 'active',
    lifecycleState: ws.lifecycleState,
    effectiveWriteAccess: ws.effectiveWriteAccess,
    isDefault: ws.isDefault,
    planTier: ws.planTier,
    amrConsoleUrl: payload.amrConsoleUrl ?? null,
    workspaceSettingsUrl: buildWorkspaceSettingsUrl(payload.amrConsoleUrl, ws.workspaceId),
    permissions: {
      canShareProjects: writable,
      canWriteSyncedFiles: writable,
      canManageMembers: ws.role === 'owner' || ws.role === 'admin',
      canManageBilling: ws.role === 'owner' || ws.role === 'admin',
      canInviteMembers: ws.role === 'owner' || ws.role === 'admin',
    },
  };
}

export async function cloudDirectory(signal?: AbortSignal): Promise<WorkspaceDirectoryItem[]> {
  const payload = await fetchDesignSession(signal);
  if (!payload.authenticated || !Array.isArray(payload.workspaces)) return [];
  return payload.workspaces
    .filter(row => row.lifecycleState !== 'deleted' && row.workspaceId?.trim())
    .map(toDirectoryItem);
}

export function useCloudWorkspaceSession(options: { shouldHoldRevokedWorkspace?: () => boolean } = {}) {
  const initialCached = useRef<DesignSessionPayload | undefined>(undefined);
  if (initialCached.current === undefined) {
    initialCached.current = peekCachedDesignSession();
  }
  const [runtime, setRuntime] = useState<Runtime | null | undefined>(() =>
    initialCached.current ? toRuntime(initialCached.current) : undefined,
  );
  const [failed, setFailed] = useState(false);
  const [workspaceRevoked, setWorkspaceRevoked] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const current = useRef<Runtime | null | undefined>(runtime);
  const epoch = useRef(0);
  const shouldHold = useRef(options.shouldHoldRevokedWorkspace);
  shouldHold.current = options.shouldHoldRevokedWorkspace;

  const loadSession = useCallback(async (force: boolean) => {
    const generation = ++epoch.current;
    try {
      const payload = force
        ? await fetchDesignSession()
        : await getOrFetchDesignSession(() => fetchDesignSession());
      if (generation !== epoch.current) return;
      if (!payload.authenticated) {
        const next = toRuntime(payload);
        current.current = next;
        setFailed(false);
        setWorkspaceRevoked(false);
        setRecovering(false);
        setRuntime(next);
        return;
      }

      const workspaces = payload.workspaces ?? [];
      const activeWs =
        workspaces.find(w => w.workspaceId === payload.activeWorkspaceId) ?? workspaces[0] ?? null;

      // The server can recover to a personal workspace before the editor has discarded
      // its draft. Keep the current ProjectSession key, but revoke access immediately.
      const previous = current.current?.context;
      const sameAccount = Boolean(previous?.appUserId && previous.appUserId === payload.user?.appUserId);
      const changed = Boolean(
        previous &&
          (previous.workspaceId !== activeWs?.workspaceId ||
            previous.workspaceMemberId !== activeWs?.workspaceMemberId),
      );
      if (sameAccount && changed && shouldHold.current?.()) {
        const retained = workspaces.some(
          ws =>
            ws.workspaceId === previous!.workspaceId &&
            ws.workspaceMemberId === previous!.workspaceMemberId &&
            ws.lifecycleState === 'active',
        );
        setWorkspaceRevoked(!retained);
        return;
      }

      const next = toRuntime(payload);
      current.current = next;
      setFailed(false);
      setWorkspaceRevoked(false);
      setRecovering(false);
      setRuntime(next);
    } catch {
      if (generation !== epoch.current) return;
      setFailed(true);
    }
  }, []);

  const refresh = useCallback(() => loadSession(true), [loadSession]);

  useEffect(() => {
    // Reuse a freshly fetched session across route transitions (e.g. /design -> /agent/{chatId})
    // to eliminate duplicate serial /api/design/session round trips (OPEND-8489, OPEND-8490).
    void loadSession(false);
    const onAccountChange = () => {
      invalidateDesignSessionCache();
      void loadSession(true);
    };
    const onFocus = () => {
      void loadSession(true);
    };
    window.addEventListener('motion:account-changed', onAccountChange);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('motion:account-changed', onAccountChange);
      window.removeEventListener('focus', onFocus);
    };
  }, [loadSession]);

  const select = useCallback(
    async (selection: Selection, signal?: AbortSignal) => {
      invalidateDesignSessionCache();
      const host = workbenchHost();
      const path = '/api/design/workspaces/select';
      const init: RequestInit = {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId: selection.workspaceId }),
        signal,
      };
      const response = await (host ? host.fetch(host.apiPrefix + path, init) : fetch(designApiPrefix() + path, init));
      if (!response.ok) {
        throw new DesignCloudApiError(response.status, 'WORKSPACE_SELECT_FAILED', path, false, false);
      }
      await loadSession(true);
    },
    [loadSession],
  );

  const logout = useCallback(async () => {
    invalidateDesignSessionCache();
    await logoutDesignSession();
    await loadSession(true);
  }, [loadSession]);

  return {
    runtime,
    failed,
    workspaceRevoked,
    recovering,
    refresh,
    select,
    logout,
  };
}
