// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { DraftRecoveryContext } from '../../../packages/opendesign-studio/src/components/cloud/draftRecovery';
import { useRevokedDraft } from '../../../packages/opendesign-studio/src/components/cloud/useCloudWorkspaceSession';
import * as editorStability from '../motion/editorStability';
import { useDesignDraftRecovery } from './useDesignDraftRecovery';

const auth = vi.hoisted(() => ({ owner: '' }));
vi.mock('../super-agent/superAgentClient', () => ({ superAgentCacheOwner: () => auth.owner }));
afterEach(() => vi.unstubAllGlobals());

function Editor({ dirty }: { dirty: boolean }) {
  useRevokedDraft(dirty ? 'local changes' : undefined, 'author', 'team');
  return null;
}

it.each(['revoked', 'account changed', 'still a member', 'same owner', 'clean', 'logged out', 'late response', 'offline'])(
  'rechecks a draft after the chat viewer unmounts (%s)', async mode => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    auth.owner = 'cloud:author:team|1';
    const fetchSession = vi.fn(async () => {
      if (mode === 'offline') throw new Error('Offline');
      if (mode === 'late response') auth.owner = 'cloud:other:personal|3';
      return Response.json({
        authenticated: true, user: { appUserId: mode === 'account changed' ? 'other' : 'author' },
        activeWorkspaceId: 'home',
        workspaces: [
          { workspaceId: 'home', workspaceType: 'personal' },
          ...(mode === 'still a member' ? [{ workspaceId: 'team', workspaceType: 'team' }] : []),
        ],
      });
    });
    vi.stubGlobal('fetch', fetchSession);
    const host = document.createElement('div');
    const root = createRoot(host);
    function Shell({ open }: { open: boolean }) {
      const recovery = useDesignDraftRecovery(auth.owner);
      return <DraftRecoveryContext.Provider value={recovery.register}>
        {open && <Editor dirty={mode !== 'clean'} />}
        {recovery.text && <textarea readOnly value={recovery.text} />}
      </DraftRecoveryContext.Provider>;
    }
    try {
      await act(async () => root.render(<Shell open />));
      if (mode !== 'same owner') auth.owner = mode === 'logged out' ? 'cloud:|2' : 'cloud:author:home|2';
      await act(async () => root.render(<Shell open={false} />));
      const recovered = host.querySelector('textarea');
      if (mode === 'revoked') {
        expect(recovered?.value).toBe('local changes');
        expect(recovered?.readOnly).toBe(true);
        auth.owner = 'cloud:|3';
        await act(async () => root.render(<Shell open={false} />));
        expect(host.querySelector('textarea')).toBeNull();
      } else {
        expect(recovered).toBeNull();
      }
      if (['same owner', 'clean', 'logged out'].includes(mode)) expect(fetchSession).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
    }
  },
);

it('rechecks the same personal scope when a second tab refreshes the account before verification finishes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  auth.owner = 'cloud:author:team|1';
  const first = Promise.withResolvers<Response>();
  const fetchSession = vi.fn()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce(Response.json({
      authenticated: true, user: { appUserId: 'author' }, activeWorkspaceId: 'home',
      workspaces: [{ workspaceId: 'home', workspaceType: 'personal' }],
    }));
  vi.stubGlobal('fetch', fetchSession);
  const host = document.createElement('div');
  const root = createRoot(host);
  function Shell({ open }: { open: boolean }) {
    const recovery = useDesignDraftRecovery(auth.owner);
    return <DraftRecoveryContext.Provider value={recovery.register}>
      {open && <Editor dirty />}
      {recovery.text}
    </DraftRecoveryContext.Provider>;
  }
  try {
    await act(async () => root.render(<Shell open />));
    auth.owner = 'cloud:author:home|2';
    await act(async () => root.render(<Shell open={false} />));
    expect(host.textContent).toBe('');
    auth.owner = 'cloud:author:home|3';
    await act(async () => root.render(<Shell open={false} />));
    expect(fetchSession).toHaveBeenCalledTimes(2);
    expect(host.textContent).toBe('local changes');
    await act(async () => first.resolve(Response.json({ authenticated: false })));
    expect(host.textContent).toBe('local changes');
    auth.owner = 'cloud:other:home|4';
    await act(async () => root.render(<Shell open={false} />));
    expect(host.textContent).toBe('');
  } finally {
    await act(async () => root.unmount());
  }
});

it('retains pending recovery on transient session 503 and emits Lens-only editor_save_failed without P0 loss', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  auth.owner = 'cloud:author:team|1';
  const reportSpy = vi.spyOn(editorStability, 'reportEditorSaveFailed').mockImplementation(() => {});
  const fetchSession = vi.fn()
    .mockResolvedValueOnce(new Response('Service Unavailable', { status: 503 }))
    .mockResolvedValueOnce(Response.json({
      authenticated: true, user: { appUserId: 'author' }, activeWorkspaceId: 'home',
      workspaces: [{ workspaceId: 'home', workspaceType: 'personal' }],
    }));
  vi.stubGlobal('fetch', fetchSession);
  const host = document.createElement('div');
  const root = createRoot(host);
  function Shell({ open }: { open: boolean }) {
    const recovery = useDesignDraftRecovery(auth.owner);
    return <DraftRecoveryContext.Provider value={recovery.register}>
      {open && <Editor dirty />}
      {recovery.text}
    </DraftRecoveryContext.Provider>;
  }
  try {
    await act(async () => root.render(<Shell open />));
    auth.owner = 'cloud:author:home|2';
    await act(async () => root.render(<Shell open={false} />));
    expect(host.textContent).toBe('');
    expect(reportSpy).toHaveBeenCalledTimes(1);
    expect(reportSpy).toHaveBeenCalledWith(expect.objectContaining({
      studio: 'design',
      saveMode: 'manual',
      errorCode: 'REVOKED_DRAFT_RECOVERY_FAILED',
      unsavedChangesLost: false,
    }));

    // Because pending recovery was retained, the next session refresh recovers the draft cleanly.
    auth.owner = 'cloud:author:home|3';
    await act(async () => root.render(<Shell open={false} />));
    expect(host.textContent).toBe('local changes');
    expect(reportSpy).toHaveBeenCalledTimes(1);
  } finally {
    reportSpy.mockRestore();
    await act(async () => root.unmount());
  }
});

it('retries retained revoked-draft verification on focus after 503 without any cache epoch change', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  auth.owner = 'cloud:author:team|1';
  const focusHandlers: Array<() => void> = [];
  const origAdd = window.addEventListener.bind(window);
  const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation(((type: string, listener: EventListenerOrEventListenerObject, opts?: AddEventListenerOptions | boolean) => {
    if (type === 'focus' && typeof listener === 'function') focusHandlers.push(listener as () => void);
    return origAdd(type, listener, opts);
  }) as typeof window.addEventListener);
  const reportSpy = vi.spyOn(editorStability, 'reportEditorSaveFailed').mockImplementation(() => {});
  const fetchSession = vi.fn()
    .mockResolvedValueOnce(new Response('Service Unavailable', { status: 503 }))
    .mockResolvedValueOnce(Response.json({
      authenticated: true, user: { appUserId: 'author' }, activeWorkspaceId: 'home',
      workspaces: [{ workspaceId: 'home', workspaceType: 'personal' }],
    }));
  vi.stubGlobal('fetch', fetchSession);
  const host = document.createElement('div');
  const root = createRoot(host);
  function Shell({ open }: { open: boolean }) {
    const recovery = useDesignDraftRecovery(auth.owner);
    return <DraftRecoveryContext.Provider value={recovery.register}>
      {open && <Editor dirty />}
      {recovery.text}
    </DraftRecoveryContext.Provider>;
  }
  try {
    await act(async () => root.render(<Shell open />));
    auth.owner = 'cloud:author:home|2';
    await act(async () => root.render(<Shell open={false} />));
    expect(host.textContent).toBe('');
    expect(fetchSession).toHaveBeenCalledTimes(1);
    expect(focusHandlers.length).toBeGreaterThan(0);

    // Keep auth.owner and its cache epoch completely unchanged; returning focus triggers retry and recovers draft.
    await act(async () => {
      for (const listener of focusHandlers.slice()) listener();
    });
    expect(fetchSession).toHaveBeenCalledTimes(2);
    expect(host.textContent).toBe('local changes');
    expect(reportSpy).toHaveBeenCalledTimes(1);
  } finally {
    addSpy.mockRestore();
    reportSpy.mockRestore();
    await act(async () => root.unmount());
  }
});
