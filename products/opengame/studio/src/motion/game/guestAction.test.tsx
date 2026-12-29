// @vitest-environment happy-dom
import { act } from 'react';
import { safeLocalStorage, safeSessionStorage } from '../../utils/safeStorage';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GameCard } from '../../../../shared/game-contract';
import { STUDIO_LOGOUT_REVISION } from '../../../../shared/draft-carry';
import { armGuestStudioAutoSubmit, readAuthPendingDraft, readPersistedStudioDrafts, saveAuthPendingDraft, savePersistedStudioDraft } from '../authRecoveryStore';
import { completeRedirect, loginRedirect, signedIn, startRedirect } from '../../../tests/guestLoginTestHarness';
import { beginGuestAction, guestLoginFragment, revokeGuestAction, takeGuestLoginReturn } from '../guestAction';
import { usePendingGameRemix } from './usePendingGameRemix';
import { setPrivateSwrIdentity } from '../swrCache';
import { useGuestStudioAutoSubmit } from '../useGuestStudioSignIn';
import { usePendingBriefAutoResume } from '../usePendingBriefAutoResume';

const sent = vi.fn();
const game = { id: 'race' } as GameCard;
const prompt = 'Build a racetrack';
let root: Root;
const mounted = { current: true };

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  revokeGuestAction();
  setPrivateSwrIdentity(null);
  safeSessionStorage()?.clear();
  safeLocalStorage()?.clear();
  history.replaceState(null, '', '/explore');
  root = createRoot(document.createElement('div'));
  sent.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  setPrivateSwrIdentity(null);
  vi.restoreAllMocks();
});

function Consumers({ kind, ready = true, text = prompt }: { kind: string; ready?: boolean; text?: string }) {
  usePendingBriefAutoResume({
    enabled: kind === 'home' && ready, chrome: null, page: 'explore', studio: 'super_agent',
    viewKeyPrefix: 'test', onResume: sent, draft: text,
  });
  usePendingGameRemix({
    cloud: kind === 'remix', deferred: false, guestNeedsSignIn: false, signedIn: ready,
    opened: text === prompt ? game : { ...game, id: 'changed' }, all: [game], externalPlayableGames: [], studioMountedRef: mounted, remix: sent,
  });
  useGuestStudioAutoSubmit({
    draftKey: kind, ready, modelId: 'model', onTrack: vi.fn(), onSubmit: sent,
    snapshot: text,
  });
  return null;
}

function seed(kind: string, idempotencyKey?: string) {
  if (kind === 'home') return saveAuthPendingDraft({ idempotencyKey, action: 'create_brief', instruction: prompt, autoResume: true }).idempotencyKey;
  if (kind === 'remix') return saveAuthPendingDraft({ idempotencyKey, action: 'remix_game', gameId: game.id, autoResume: true }).idempotencyKey;
  savePersistedStudioDraft(kind, { prompt, model: 'model' });
  armGuestStudioAutoSubmit(kind, 'model');
  return kind;
}

for (const kind of ['home', 'image', 'audio', 'remix']) {
  it.each(['first login', 'missed logout', 'back', 'forged URL'])('does not replay ' + kind + ' after another tab signs in (%s)', async scenario => {
    const key = seed(kind);
    startRedirect(key);
    if (scenario === 'missed logout') safeLocalStorage()?.setItem(STUDIO_LOGOUT_REVISION, 'after-A');
    if (scenario === 'back') vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: 'back_forward' } as PerformanceNavigationTiming]);
    if (scenario === 'forged URL') history.replaceState(null, '', '/explore?studio_resume=' + key + '&success=1');
    takeGuestLoginReturn();
    setPrivateSwrIdentity({ userId: 'B', workspaceId: 'team' });
    await act(async () => root.render(<Consumers kind={kind} />));
    expect(sent).not.toHaveBeenCalled();
  });

  it('runs ' + kind + ' exactly once and rejects a replay even after remount', async () => {
    const key = seed(kind);
    const replay = await loginRedirect(key);
    await act(async () => root.render(<Consumers kind={kind} />));
    expect(sent).toHaveBeenCalledOnce();
    await act(async () => root.render(null));
    seed(kind, key);
    await replay();
    await act(async () => root.render(<Consumers kind={kind} />));
    expect(sent).toHaveBeenCalledOnce();
  });

  it('runs ' + kind + ' only from its own live success callback', async () => {
    const key = seed(kind);
    const stale = beginGuestAction(key, 'first');
    const confirm = beginGuestAction(key, 'second');
    setPrivateSwrIdentity(signedIn);
    await act(async () => root.render(<Consumers kind={kind} />));
    expect(stale()).toBe(false);
    expect(sent).not.toHaveBeenCalled();
    await act(async () => { expect(confirm()).toBe(true); });
    expect(sent).toHaveBeenCalledOnce();
    expect(confirm()).toBe(false);
  });

  it.each(['wrong id', 'reload', 'back_forward', 'user', 'workspace', 'logout'] as const)(
    'does not accept ' + kind + ' return with %s', async scenario => {
      startRedirect(seed(kind));
      if (scenario === 'logout') safeLocalStorage()?.setItem(STUDIO_LOGOUT_REVISION, 'changed');
      await completeRedirect({
        navigation: scenario === 'back_forward' || scenario === 'reload' ? scenario : 'navigate',
        wrongId: scenario === 'wrong id',
        scope: { userId: scenario === 'user' ? 'B' : signedIn.userId, workspaceId: scenario === 'workspace' ? 'other' : signedIn.workspaceId },
      });
      await act(async () => root.render(<Consumers kind={kind} />));
      expect(sent).not.toHaveBeenCalled();
      if (scenario === 'user' || scenario === 'workspace' || scenario === 'logout') {
        expect(readAuthPendingDraft()).toBeNull();
        expect(readPersistedStudioDrafts()).toEqual({});
      }
    },
  );

  it.each(['edit', 'workspace', 'logout'])('revokes ' + kind + ' after %s while waiting', async change => {
    await loginRedirect(seed(kind));
    await act(async () => root.render(<Consumers kind={kind} ready={false} />));
    if (change === 'edit') await act(async () => root.render(<Consumers kind={kind} ready={false} text="changed" />));
    if (change === 'workspace') setPrivateSwrIdentity({ ...signedIn, workspaceId: 'new' });
    if (change === 'logout') safeLocalStorage()?.setItem(STUDIO_LOGOUT_REVISION, 'later');
    await act(async () => root.render(<Consumers kind={kind} />));
    expect(sent).not.toHaveBeenCalled();
  });
}

it('does not let an unrelated sign-in pick up the pending operation or a cancelled navigation', () => {
  const confirm = beginGuestAction('image', 'generate');
  expect(guestLoginFragment('header')).toBe('');
  expect(guestLoginFragment('generate')).toMatch(/^#/);
  revokeGuestAction('image');
  expect(safeSessionStorage()?.getItem('om:studio-login-start')).toBeNull();
  setPrivateSwrIdentity(signedIn);
  expect(confirm()).toBe(false);
  expect(guestLoginFragment('generate')).toBe('');
});
