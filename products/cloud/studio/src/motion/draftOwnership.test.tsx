// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { RouteLoadingFallback } from '../router/RouteViewportSettings';
import { clearAuthPendingDraft, readAuthPendingDraft, saveAuthPendingDraft } from './authRecoveryStore';
import { consumeSuperAgentHandoffEntry, holdSuperAgentHandoff, homeBriefHandoff, queueSuperAgentHandoff } from './superAgentHandoff';
import { simulateBrowserEvent } from '../utils/motionLaneTestUtils';
import { safeLocalStorage } from '../utils/safeStorage';
import { PRIVATE_SCOPE_STORAGE_KEY } from './privateAccountStorage';
import { beginPrivateOwnerVerification, isVerifyingPrivateOwner, setPrivateSwrIdentity } from './swrCache';
import { useStudioDraftBoundary } from './useStudioDraftBoundary';

const owner = { userId: 'first', workspaceId: 'one' };
const other = { userId: 'second', workspaceId: 'two' };
const brief = homeBriefHandoff('unsent', 'request');

afterEach(() => {
  setPrivateSwrIdentity(null);
  clearAuthPendingDraft();
  consumeSuperAgentHandoffEntry();
});

it('pauses a home handoff until the same owner returns', () => {
  setPrivateSwrIdentity(owner);
  queueSuperAgentHandoff(brief, { announce: false });
  beginPrivateOwnerVerification();
  expect(consumeSuperAgentHandoffEntry()).toBeNull();
  setPrivateSwrIdentity(owner);
  expect(consumeSuperAgentHandoffEntry()?.payload).toEqual(brief);
  expect(consumeSuperAgentHandoffEntry()).toBeNull();
});

it.each(['queued', 'held', 'late hold'])('retires a %s automatic turn when the owner leaves', state => {
  setPrivateSwrIdentity(owner);
  queueSuperAgentHandoff({ ...brief, existingChatId: 'conversation' }, { announce: false });
  const consumed = state === 'queued' ? null : consumeSuperAgentHandoffEntry();
  if (consumed && state === 'held') holdSuperAgentHandoff(consumed);
  beginPrivateOwnerVerification();
  setPrivateSwrIdentity(other);
  if (consumed && state === 'late hold') holdSuperAgentHandoff(consumed);
  expect(consumeSuperAgentHandoffEntry()).toBeNull();
});

it('keeps a guest handoff on first sign-in', () => {
  holdSuperAgentHandoff(brief);
  setPrivateSwrIdentity(owner);
  expect(consumeSuperAgentHandoffEntry()?.payload).toEqual(brief);
});

it('prevents pending draft reads, replacement and removal during verification', () => {
  setPrivateSwrIdentity(owner);
  const saved = saveAuthPendingDraft({ action: 'start_session', instruction: 'unsent' });
  beginPrivateOwnerVerification();
  expect(readAuthPendingDraft()).toBeNull();
  clearAuthPendingDraft();
  saveAuthPendingDraft({ action: 'start_session', instruction: 'late' });
  setPrivateSwrIdentity(owner);
  expect(readAuthPendingDraft()).toEqual(saved);
});

it.each([
  ['same owner', owner],
  ['different workspace', { ...owner, workspaceId: 'two' }],
  ['different user', other],
  ['signed out', null],
  ['guest sign-in', owner],
] as const)('isolates Skills during the first account lookup (%s)', async (result, identity) => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement('div'));
  const storageArea = safeLocalStorage()!;
  if (result !== 'guest sign-in') {
    // The tab knows the stored scope, but has never verified it.
    storageArea.setItem(PRIVATE_SCOPE_STORAGE_KEY, 'first:one');
    simulateBrowserEvent(window, new StorageEvent('storage', {
      key: PRIVATE_SCOPE_STORAGE_KEY, newValue: 'first:one', storageArea,
    }));
  }
  let boundary!: ReturnType<typeof useStudioDraftBoundary>;
  function Consumer() { boundary = useStudioDraftBoundary(); return null; }
  const lookup = Promise.withResolvers<typeof owner | null>();
  const ready = lookup.promise.then(identity => setPrivateSwrIdentity(identity));
  try {
    await act(async () => root.render(<Consumer />));
    const { ownerEpoch, skillBriefs } = boundary;
    const draft = { subject: 'Unsent', style: 'ink', aspect: '16:9', duration: 10,
      reference: { assetId: 'asset', versionId: 'version', label: 'Vase' } } as const;
    skillBriefs.current.set('skill', draft);
    await act(async () => {
      lookup.resolve(identity);
      await ready;
    });
    expect(boundary.ownerEpoch).toBe(ownerEpoch);
    const keep = result === 'same owner' || result === 'guest sign-in';
    expect(boundary.skillBriefs.current.get('skill')).toEqual(keep ? draft : undefined);
  } finally { act(() => root.unmount()); }
});

it('keeps same-owner skill briefs and isolates old callbacks from the next workspace', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement('div'));
  let boundary!: ReturnType<typeof useStudioDraftBoundary>;
  function Consumer() { boundary = useStudioDraftBoundary(); return null; }
  setPrivateSwrIdentity(owner);
  try {
    await act(async () => root.render(<Consumer />));
    const original = boundary.skillBriefs.current;
    const parameters = { subject: 'unsent', style: 'ink', aspect: '16:9', duration: 10 } as const;
    original.set('skill', parameters);
    await act(async () => { beginPrivateOwnerVerification(); setPrivateSwrIdentity(owner); });
    expect(boundary.skillBriefs.current.get('skill')).toEqual(parameters);
    await act(async () => { setPrivateSwrIdentity({ ...owner, workspaceId: 'two' }); });
    original.set('skill', parameters);
    expect(boundary.skillBriefs.current.has('skill')).toBe(false);
  } finally { act(() => root.unmount()); }
});

it('offers a localized retry after verification fails and prevents duplicate retries', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  const result = Promise.withResolvers<void>();
  const retry = vi.fn(() => result.promise);
  try {
    await act(async () => root.render(<RouteLoadingFallback retryVerification={retry} />));
    expect(host.textContent).toContain('verify your login status');
    const button = host.querySelector('button')!;
    expect(button.textContent).toContain('Retry');
    await act(async () => button.click());
    expect(button.disabled).toBe(true);
    await act(async () => { button.click(); result.resolve(); });
    expect(retry).toHaveBeenCalledOnce();
    expect(button.disabled).toBe(false);
  } finally { act(() => root.unmount()); }
});

it('keeps the editor locked when another tab publishes a new scope before the local summary', () => {
  setPrivateSwrIdentity(owner);
  beginPrivateOwnerVerification();
  const storageArea = safeLocalStorage()!;
  storageArea.setItem(PRIVATE_SCOPE_STORAGE_KEY, 'second:two');
  simulateBrowserEvent(window, new StorageEvent('storage', {
    key: PRIVATE_SCOPE_STORAGE_KEY, oldValue: 'first:one', newValue: 'second:two', storageArea,
  }));
  expect(isVerifyingPrivateOwner()).toBe(true);
  queueSuperAgentHandoff(brief, { announce: false });
  setPrivateSwrIdentity(other);
  expect(isVerifyingPrivateOwner()).toBe(false);
  expect(consumeSuperAgentHandoffEntry()).toBeNull();
});
