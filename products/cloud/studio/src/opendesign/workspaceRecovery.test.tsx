// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useCloudWorkspaceSession } from '../../../packages/opendesign-studio/src/components/cloud/useCloudWorkspaceSession';

afterEach(() => vi.unstubAllGlobals());

function session(id: string, user = 'editor', keepTeam = false) {
  return Response.json({
    authenticated: true, user: { appUserId: user }, activeWorkspaceId: id,
    workspaces: (keepTeam ? [id, 'team'] : [id]).map(id => ({
      workspaceId: id, workspaceMemberId: 'member-' + id, workspaceName: id,
      workspaceType: id === 'team' ? 'team' : 'personal', role: 'owner',
      effectiveWriteAccess: 'writable', lifecycleState: 'active',
    })),
  });
}

it.each(['dirty', 'clean', 'different account', 'retained membership'])('handles personal recovery with a %s editor', async mode => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let dirty = false;
  let state!: ReturnType<typeof useCloudWorkspaceSession>;
  function Editor() {
    state = useCloudWorkspaceSession({ shouldHoldRevokedWorkspace: () => dirty });
    return <textarea key={state.runtime?.context?.workspaceId} />;
  }
  const host = document.createElement('div');
  const root = createRoot(host);
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(session('team'))
    .mockResolvedValueOnce(session('personal', mode === 'different account' ? 'someone-else' : 'editor', mode === 'retained membership'))
    .mockResolvedValueOnce(session('personal')));
  try {
    await act(async () => root.render(<Editor />));
    expect(state.runtime?.context?.workspaceId).toBe('team');
    const draft = host.querySelector('textarea')!;
    dirty = mode !== 'clean';
    if (dirty) draft.value = 'unsaved draft';
    await act(async () => state.refresh());
    if (mode === 'dirty' || mode === 'retained membership') {
      expect(state.workspaceRevoked).toBe(mode === 'dirty');
      expect(state.runtime?.context?.workspaceId).toBe('team');
      expect(host.querySelector('textarea')).toBe(draft);
      expect(draft.value).toBe('unsaved draft');
      dirty = false;
      await act(async () => state.refresh());
    }
    expect(state.workspaceRevoked).toBe(false);
    expect(state.runtime?.context?.workspaceId).toBe('personal');
    expect(host.querySelector('textarea')).not.toBe(draft);
  } finally {
    await act(async () => root.unmount());
  }
});
