// @vitest-environment happy-dom
import { act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalAgent } from '../../../shared/local-agents';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { setPrivateSwrIdentity } from '../motion/swrCache';
import { clearPrivateAccountStorage, STUDIO_LOGOUT_REVISION } from '../motion/privateAccountStorage';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import type { AgentSelection } from './ConversationStream';
import { clearLandingHomeHandoffPointer, LANDING_HOME_HANDOFF_POINTER_KEY } from './landingHomeHandoff';
import { buildAutoSendTurnPayload } from './optimisticHandoff';
import { landingSubmissionGuard, useLandingHomeHandoff } from './useLandingHomeHandoff';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  cloud: true,
  currentHref: 'https://open-design.ai/studio/agent?home_handoff=h-model-1&auto_send=1&prompt=fallback+prompt',
  replaceGameUrl: vi.fn((next: string) => {
    mocks.currentHref = new URL(next, 'https://open-design.ai').href;
  }),
  holdSuperAgentHandoff: vi.fn(),
  uploadSuperAgentFile: vi.fn(),
  readLandingHomeHandoff: vi.fn(),
  claimLandingHomeHandoff: vi.fn(),
  deleteLandingHomeHandoff: vi.fn(),
  readHostedAccountSummary: vi.fn(),
}));

vi.mock('../gameHostBoundary/chrome', () => ({
  currentGameUrl: () => new URL(mocks.currentHref),
  replaceGameUrl: (next: string) => mocks.replaceGameUrl(next),
}));
vi.mock('../motion/superAgentHandoff', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../motion/superAgentHandoff')>();
  return {
    ...actual,
    holdSuperAgentHandoff: (payload: SuperAgentHandoffPayload) => mocks.holdSuperAgentHandoff(payload),
  };
});
vi.mock('../motion/AccountSettings', () => ({
  readHostedAccountSummary: (...args: unknown[]) => mocks.readHostedAccountSummary(...args),
}));
vi.mock('../utils/cloudRuntime', () => ({
  getCachedCloudDisklessMode: () => mocks.cloud,
}));
vi.mock('./superAgentClient', () => ({
  uploadSuperAgentFile: (file: File) => mocks.uploadSuperAgentFile(file),
}));
vi.mock('./landingHomeHandoff', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./landingHomeHandoff')>();
  return {
    ...actual,
    readLandingHomeHandoff: (id: string) => mocks.readLandingHomeHandoff(id),
    claimLandingHomeHandoff: (...args: unknown[]) => mocks.claimLandingHomeHandoff(...args),
    deleteLandingHomeHandoff: (id: string) => mocks.deleteLandingHomeHandoff(id),
  };
});

async function flush(ticks = 8) {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

interface HandoffHarnessControls {
  setEpoch: (epoch: number) => void;
  setAgentsLoaded: (loaded: boolean) => void;
}

function HandoffHarness({
  controls,
  applyPendingHandoff,
  initialAgentsLoaded = true,
}: {
  controls: HandoffHarnessControls;
  applyPendingHandoff: () => void;
  initialAgentsLoaded?: boolean;
}) {
  const [epoch, setEpoch] = useState(1);
  const [agentsLoaded, setAgentsLoaded] = useState(initialAgentsLoaded);
  controls.setEpoch = setEpoch;
  controls.setAgentsLoaded = setAgentsLoaded;
  const [selection, setSelection] = useState<AgentSelection>({
    engine: 'pilot',
    model: 'default',
    reasoning: 'default',
  });
  const routedChatIdRef = useRef<string | null>(null);
  const markModelPicked = useRef(() => {}).current;
  const onChatIdChange = useRef(() => {}).current;
  useLandingHomeHandoff({
    active: true,
    agents: [],
    agentsLoaded,
    chatId: null,
    cloudGuest: false,
    cloudAccountEpoch: epoch,
    selection,
    routedChatIdRef,
    setSelection,
    markModelPicked,
    onChatIdChange,
    applyPendingHandoff,
  });
  return null;
}

describe('useLandingHomeHandoff', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    vi.clearAllMocks();
    safeSessionStorage()?.clear();
    safeLocalStorage()?.removeItem(STUDIO_LOGOUT_REVISION);
    mocks.currentHref = 'https://open-design.ai/studio/agent?home_handoff=h-model-1&auto_send=1&prompt=fallback+prompt';
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    mocks.cloud = true;
  });

  async function renderLanding(chatId: string | null = null) {
    const onNotice = vi.fn();
    const onExpired = vi.fn();
    const applyPendingHandoff = vi.fn();
    const onChatIdChange = vi.fn(() => { mocks.currentHref = 'https://open-design.ai/studio/agent'; });
    function Harness() {
      const [selection, setSelection] = useState<AgentSelection>({ engine: 'pilot', model: 'default', reasoning: 'default' });
      useLandingHomeHandoff({
        active: true, agents: [], agentsLoaded: true, chatId, cloudGuest: false, cloudAccountEpoch: 1,
        selection, setSelection, markModelPicked: vi.fn(), routedChatIdRef: useRef(chatId),
        onChatIdChange, applyPendingHandoff, onNotice, onExpired,
      });
      return null;
    }
    await act(async () => { root.render(<Harness />); });
    await flush();
    return { onNotice, onExpired, applyPendingHandoff, onChatIdChange };
  }

  function mockDraft(ownerKind?: string) {
    const record = {
      id: 'h-model-1', createdAt: Date.now(), ...(ownerKind ? { ownerKind } : {}),
      ownerAccountId: ownerKind === 'authenticated' ? 'first' : null, rolloutAutoSend: true,
      prompt: 'private', files: [new File(['private'], 'private.txt')], media: {},
    };
    mocks.readLandingHomeHandoff.mockResolvedValue(record);
    mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'claimed', record, canAutoSend: true });
    mocks.uploadSuperAgentFile.mockResolvedValue({ id: 'file', kind: 'file', title: 'private.txt' });
    mocks.readHostedAccountSummary.mockResolvedValue({
      state: 'signed-in', userId: 'user', appUserId: 'first', activeWorkspace: { id: 'workspace' },
    });
    return record;
  }

  function saveGuestDraft() {
    const record = mockDraft('guest');
    const storage = safeLocalStorage()!;
    const logout = () => clearPrivateAccountStorage(storage, true);
    logout(); // A sign-out before the draft was written must not block this login.
    safeSessionStorage()?.setItem(LANDING_HOME_HANDOFF_POINTER_KEY, JSON.stringify({
      id: record.id, createdAt: record.createdAt, logoutRevision: storage.getItem(STUDIO_LOGOUT_REVISION),
    }));
    mocks.currentHref = 'https://open-design.ai/studio/agent?home_handoff=h-model-1';
    return { record, logout };
  }

  it.each([false, true])('restores a guest draft once for the original login with auto-send %s', async autoSend => {
    const { record } = saveGuestDraft();
    record.rolloutAutoSend = autoSend;
    mocks.deleteLandingHomeHandoff.mockImplementationOnce(async id => clearLandingHomeHandoffPointer(id));
    const { applyPendingHandoff } = await renderLanding();
    expect(applyPendingHandoff).toHaveBeenCalledTimes(1);
    expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      prompt: 'private', autoSend, attachments: [{ id: 'file', kind: 'file', title: 'private.txt' }],
    }));
    const guard = landingSubmissionGuard(mocks.holdSuperAgentHandoff.mock.calls[0]![0]);
    if (autoSend) {
      expect(await guard!()).toBe(true);
      expect(await guard!()).toBe(false);
    } else expect(guard).toBeUndefined();
    await renderLanding();
    expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledTimes(1);
    expect(mocks.uploadSuperAgentFile).toHaveBeenCalledTimes(1);
    expect(mocks.deleteLandingHomeHandoff).toHaveBeenCalledExactlyOnceWith(record.id);
  });

  it.each(['before lookup', 'during lookup', 'during claim'])('blocks the next account after sign-out %s', async stage => {
    const { record, logout } = saveGuestDraft();
    if (stage === 'before lookup') logout();
    mocks.readHostedAccountSummary.mockImplementation(async () => {
      if (stage === 'during lookup') logout();
      return { state: 'signed-in', userId: 'other', appUserId: 'second', activeWorkspace: { id: 'other' } };
    });
    if (stage === 'during claim') mocks.claimLandingHomeHandoff.mockImplementationOnce(async () => {
      logout();
      return { status: 'claimed', record, canAutoSend: true };
    });
    const { applyPendingHandoff, onNotice } = await renderLanding();
    expect(mocks.claimLandingHomeHandoff).toHaveBeenCalledTimes(stage === 'during claim' ? 1 : 0);
    expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
    expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
    expect(applyPendingHandoff).not.toHaveBeenCalled();
    expect(onNotice).toHaveBeenCalledWith(expect.stringContaining('verify your account'));
  });

  it('revokes a queued guest submission on sign-out even if the same account returns', async () => {
    const { logout } = saveGuestDraft();
    await renderLanding();
    const guard = landingSubmissionGuard(mocks.holdSuperAgentHandoff.mock.calls[0]![0]);
    logout();
    expect(await guard!()).toBe(false);
  });

  it.each(['sign-out', 'other tab', 'retry exhausted'])('keeps only the manual public prompt after guest verification fails (%s)', async stage => {
    vi.useFakeTimers();
    try {
      const { logout } = saveGuestDraft();
      mocks.currentHref += '&prompt=public+idea&mode=game&auto_send=1&model=ignored&utm_source=home#start';
      if (stage === 'sign-out') logout();
      if (stage === 'other tab') clearLandingHomeHandoffPointer();
      if (stage === 'retry exhausted') mocks.readHostedAccountSummary.mockResolvedValue({ state: 'unavailable' });
      const { applyPendingHandoff, onNotice } = await renderLanding();
      if (stage === 'retry exhausted') {
        expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      }
      expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith({
        prompt: 'public idea', mode: 'game', newChat: true, autoSend: false,
      });
      expect(applyPendingHandoff).toHaveBeenCalledTimes(1);
      expect(mocks.currentHref).toBe('https://open-design.ai/studio/agent?utm_source=home#start');
      expect(mocks.claimLandingHomeHandoff).not.toHaveBeenCalled();
      expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
      if (stage === 'other tab') expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
      else expect(onNotice).toHaveBeenCalledWith(expect.stringContaining('verify your account'));
    } finally { vi.useRealTimers(); }
  });

  it('does not adopt a legacy guest pointer after a sign-out with automatic sending off', async () => {
    const record = mockDraft('guest');
    record.rolloutAutoSend = false;
    safeSessionStorage()?.setItem(LANDING_HOME_HANDOFF_POINTER_KEY, JSON.stringify({ id: record.id, createdAt: record.createdAt }));
    clearPrivateAccountStorage(safeLocalStorage()!, true);
    mocks.currentHref = 'https://open-design.ai/studio/agent';
    const { applyPendingHandoff } = await renderLanding();
    expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
    expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
    expect(mocks.claimLandingHomeHandoff).not.toHaveBeenCalled();
    expect(applyPendingHandoff).not.toHaveBeenCalled();
  });

  it.each([undefined, 'unexpected', 'unknown'])('ignores stored content with ownerKind %s and keeps the manual URL prompt', async ownerKind => {
    mockDraft(ownerKind);
    const { applyPendingHandoff } = await renderLanding();
    expect(mocks.claimLandingHomeHandoff).not.toHaveBeenCalled();
    expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
    expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith({
      prompt: 'fallback prompt', autoSend: false, newChat: true,
    });
    expect(applyPendingHandoff).toHaveBeenCalledTimes(1);
  });

  it('keeps the prompt and files for manual sending after routing away from an existing chat', async () => {
    mockDraft('authenticated');
    mocks.currentHref = 'https://open-design.ai/studio/agent/old?home_handoff=h-model-1&auto_send=1';
    const { onChatIdChange } = await renderLanding('old');
    expect(onChatIdChange).toHaveBeenCalledExactlyOnceWith(null, true, null);
    expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      prompt: 'private', newChat: true, autoSend: false, attachments: [{ id: 'file', kind: 'file', title: 'private.txt' }],
    }));
    expect(landingSubmissionGuard(mocks.holdSuperAgentHandoff.mock.calls[0]![0])).toBeUndefined();
  });

  it('delivers all 30 attachments in order at the turn limit', async () => {
    const record = mockDraft('authenticated');
    record.rolloutAutoSend = false;
    record.files = Array.from({ length: 30 }, (_, i) => new File([String(i)], `${i}.txt`));
    const attachments = record.files.map(file => ({ id: file.name, kind: 'file', title: file.name }));
    for (const attachment of attachments) mocks.uploadSuperAgentFile.mockResolvedValueOnce(attachment);
    const { applyPendingHandoff } = await renderLanding();
    expect(mocks.uploadSuperAgentFile.mock.calls.map(([file]) => file.name)).toEqual(record.files.map(file => file.name));
    expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      prompt: 'private', autoSend: false, attachments,
    }));
    expect(applyPendingHandoff).toHaveBeenCalledTimes(1);
    expect(mocks.deleteLandingHomeHandoff).toHaveBeenCalledExactlyOnceWith(record.id);
  });

  it('keeps a 31-file draft editable without uploading or sending any part of it', async () => {
    const record = mockDraft('authenticated');
    record.files = Array.from({ length: 31 }, (_, i) => new File([String(i)], `${i}.txt`));
    const { applyPendingHandoff, onNotice } = await renderLanding();
    expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
    expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith({
      prompt: 'private', newChat: true, autoSend: false, requestId: record.id,
    });
    expect(applyPendingHandoff).toHaveBeenCalledTimes(1);
    expect(onNotice).toHaveBeenCalledWith('Limit of {max} files reached', { max: 30 });
    expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
    expect(mocks.replaceGameUrl).not.toHaveBeenCalled();
  });

  it.each(['read', 'claim'])('reports a missing explicit draft without a fallback during %s', async stage => {
    mockDraft('authenticated');
    mocks.currentHref = 'https://open-design.ai/studio/agent?home_handoff=h-model-1';
    if (stage === 'read') mocks.readLandingHomeHandoff.mockResolvedValue(null);
    else mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'missing' });
    const { onNotice } = await renderLanding();
    expect(onNotice).toHaveBeenCalledExactlyOnceWith('Could not restore draft');
    expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
  });

  it.each(['account', 'storage'])('retries the same authenticated draft after two transient %s failures', async source => {
    vi.useFakeTimers();
    try {
      mockDraft('authenticated').rolloutAutoSend = false;
      const read = source === 'account' ? mocks.readHostedAccountSummary : mocks.readLandingHomeHandoff;
      const unavailable = source === 'account' ? { state: 'unavailable' } : 'unavailable';
      read.mockResolvedValueOnce(unavailable).mockResolvedValueOnce(unavailable);
      const { applyPendingHandoff } = await renderLanding();
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(read).toHaveBeenCalledTimes(2);
      expect(mocks.claimLandingHomeHandoff).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(applyPendingHandoff).toHaveBeenCalledTimes(1);
      expect(mocks.uploadSuperAgentFile).toHaveBeenCalledTimes(1);
      expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        prompt: 'private', autoSend: false,
      }));
    } finally { vi.useRealTimers(); }
  });

  it.each(['authenticated', 'guest'])('bounds timed retries for an unavailable %s account', async owner => {
    vi.useFakeTimers();
    try {
      if (owner === 'guest') saveGuestDraft();
      else mockDraft(owner);
      mocks.readHostedAccountSummary.mockResolvedValue({ state: 'unavailable' });
      const { onNotice } = await renderLanding();
      for (let i = 0; i < 4; i++) {
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      }
      expect(mocks.readHostedAccountSummary).toHaveBeenCalledTimes(owner === 'guest' ? 2 : 3);
      if (owner === 'guest') expect(onNotice).toHaveBeenCalledWith(expect.stringContaining('verify your account'));
      expect(mocks.claimLandingHomeHandoff).not.toHaveBeenCalled();
      expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it('reports a lone expired pointer once without reading a draft', async () => {
    mocks.currentHref = 'https://open-design.ai/studio/agent';
    safeSessionStorage()?.setItem(LANDING_HOME_HANDOFF_POINTER_KEY, JSON.stringify({ id: 'old', createdAt: Date.now() - 900_000 }));
    const { onExpired } = await renderLanding();
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(safeSessionStorage()?.getItem(LANDING_HOME_HANDOFF_POINTER_KEY)).toBeNull();
    expect(mocks.readLandingHomeHandoff).not.toHaveBeenCalled();
  });

  it.each(['handoff', 'pointer', 'prompt'])('keeps Studio drafts private in mounted Game for %s', async entry => {
    vi.stubGlobal('__OD_MOUNTED_PRODUCT__', 'opengame');
    vi.resetModules();
    try {
      const { useLandingHomeHandoff: useGameHandoff } = await import('./useLandingHomeHandoff');
      const id = 'h-model-1';
      const pointer = JSON.stringify({ id, createdAt: Date.now() });
      safeSessionStorage()?.setItem(LANDING_HOME_HANDOFF_POINTER_KEY, pointer);
      if (entry !== 'handoff') mocks.currentHref = 'https://example.test/agent' + (entry === 'prompt' ? '?prompt=legacy' : '');
      const href = mocks.currentHref;
      const record = { id, ownerKind: 'guest', rolloutAutoSend: true, prompt: 'private', files: [new File(['a'], 'a.txt')] };
      mocks.readLandingHomeHandoff.mockResolvedValue(record);
      mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'unavailable' });
      mocks.readHostedAccountSummary.mockResolvedValue({ state: 'unavailable', consoleUrl: '' });
      const applyPendingHandoff = vi.fn();
      const onChatIdChange = vi.fn();
      function Game() {
        const [selection, setSelection] = useState<AgentSelection>({ engine: 'pilot', model: 'default', reasoning: 'default' });
        useGameHandoff({ active: true, agents: [], agentsLoaded: true, chatId: null, cloudGuest: false,
          cloudAccountEpoch: 1, selection, setSelection, markModelPicked: vi.fn(), routedChatIdRef: useRef(null),
          onChatIdChange, applyPendingHandoff });
        return null;
      }
      await act(async () => { root.render(<Game />); });
      await flush();
      expect(mocks.readLandingHomeHandoff).not.toHaveBeenCalled();
      expect(mocks.claimLandingHomeHandoff).not.toHaveBeenCalled();
      expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
      expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
      expect(safeSessionStorage()?.getItem(LANDING_HOME_HANDOFF_POINTER_KEY)).toBe(pointer);
      expect(onChatIdChange).not.toHaveBeenCalled();
      if (entry === 'prompt') {
        expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ prompt: 'legacy', autoSend: false }));
      } else {
        expect(mocks.currentHref).toBe(href);
        expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
        expect(applyPendingHandoff).not.toHaveBeenCalled();
      }
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });

  it.each(['explicit', 'queued account', 'queued workspace', 'queued pending', 'queued expired', 'queued url', 'pointer', 'local', 'upload pending', 'upload mismatch', 'model pending', 'model mismatch'])('dispatches once after model selection and upload for %s', async scenario => {
    mocks.cloud = scenario !== 'local';
    if (scenario === 'pointer') {
      mocks.currentHref = 'https://example.test/studio/agent';
      safeSessionStorage()?.setItem(LANDING_HOME_HANDOFF_POINTER_KEY, JSON.stringify({ id: 'h-model-1', createdAt: Date.now() }));
    }
    const file = new File(['img-bytes'], 'card.png', { type: 'image/png' });
    const record = {
      id: 'h-model-1',
      createdAt: Date.now(),
      ownerKind: 'authenticated' as const,
      ownerAccountId: 'app-user-1',
      rolloutAutoSend: true,
      prompt: '给我生成一个圣诞节礼物卡片',
      mode: 'media' as const,
      model: 'doubao-seedance-2-5-260628',
      media: {},
      files: [file],
    };

    mocks.readHostedAccountSummary.mockResolvedValue({
      state: 'signed-in', activeWorkspace: { id: 'workspace' },
      userId: 'studio-internal-id',
      appUserId: 'app-user-1',
    });
    const pending = scenario.endsWith('pending') && scenario !== 'queued pending';
    const mismatch = scenario.endsWith('mismatch');
    if (pending || mismatch) {
      const signedIn = { state: 'signed-in', activeWorkspace: { id: 'workspace' }, appUserId: 'app-user-1' };
      mocks.readHostedAccountSummary.mockResolvedValueOnce(signedIn);
      if (scenario.startsWith('model')) mocks.readHostedAccountSummary.mockResolvedValueOnce(signedIn);
      if (pending) mocks.readHostedAccountSummary.mockRejectedValueOnce(new Error('unavailable'));
      else mocks.readHostedAccountSummary.mockResolvedValueOnce({ ...signedIn, appUserId: 'other' });
    }
    mocks.readLandingHomeHandoff.mockResolvedValue(record);
    mocks.claimLandingHomeHandoff.mockResolvedValue({
      status: 'claimed',
      record,
      canAutoSend: true,
    });
    mocks.uploadSuperAgentFile.mockResolvedValue({
      id: 'att-1',
      kind: 'file',
      title: 'card.png',
    });
    mocks.deleteLandingHomeHandoff.mockImplementation(async () => {
      await Promise.resolve();
    });

    const agents: LocalAgent[] = [
      {
        id: 'pilot',
        name: 'Cloud',
        icon: 'cloud',
        installed: true,
        models: [
          { id: 'default', label: 'Default' },
          { id: 'doubao-seedance-2-5-260628', label: 'Seedance 2.5' },
        ],
      } as unknown as LocalAgent,
    ];

    const applyPendingHandoff = vi.fn();
    const onChatIdChange = vi.fn();
    const markModelPicked = vi.fn();
    const onExpired = vi.fn();
    const harness = { latestModel: '' };

    function Harness({ epoch = 1 }) {
      const [selection, setSelection] = useState<AgentSelection>({
        engine: 'pilot',
        model: 'default',
        reasoning: 'default',
      });
      harness.latestModel = selection.model;
      const routedChatIdRef = useRef<string | null>(null);
      useLandingHomeHandoff({
        active: true,
        agents,
        agentsLoaded: true,
        chatId: null,
        cloudGuest: false,
        onExpired,
        cloudAccountEpoch: epoch,
        selection,
        routedChatIdRef,
        setSelection,
        markModelPicked,
        onChatIdChange,
        applyPendingHandoff,
      });
      return null;
    }

    await act(async () => {
      root.render(<Harness />);
    });
    await flush(12);

    if (pending || mismatch) {
      expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
      expect(applyPendingHandoff).not.toHaveBeenCalled();
      expect(mocks.deleteLandingHomeHandoff).toHaveBeenCalledTimes(mismatch ? 1 : 0);
      if (mismatch) return;
      expect(mocks.replaceGameUrl).not.toHaveBeenCalled();
      mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'claimed', record, canAutoSend: false });
      await act(async () => { root.render(<Harness epoch={2} />); });
      await flush();
      expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ autoSend: false }));
      return;
    }
    expect(harness.latestModel).toBe('doubao-seedance-2-5-260628');
    expect(markModelPicked).toHaveBeenCalledTimes(1);
    expect(mocks.claimLandingHomeHandoff).toHaveBeenCalledTimes(1);
    expect(mocks.uploadSuperAgentFile).toHaveBeenCalledTimes(1);
    expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledTimes(1);
    const dispatched = mocks.holdSuperAgentHandoff.mock.calls[0]?.[0] as SuperAgentHandoffPayload;
    expect(dispatched.autoSend).toBe(scenario === 'explicit' || scenario.startsWith('queued'));
    if (dispatched.autoSend) {
      const href = mocks.currentHref;
      if (scenario === 'queued expired') vi.spyOn(Date, 'now').mockReturnValue(record.createdAt + 900_000);
      if (scenario === 'queued url') mocks.currentHref += '&moved=1';
      const guard = landingSubmissionGuard({ ...dispatched });
      expect(guard).toBeDefined();
      if (scenario.startsWith('queued')) {
        if (scenario === 'queued pending') mocks.readHostedAccountSummary.mockRejectedValueOnce(new Error('unavailable'));
        else mocks.readHostedAccountSummary.mockResolvedValueOnce({ state: 'signed-in',
          appUserId: scenario === 'queued account' ? 'other' : 'app-user-1',
          activeWorkspace: { id: scenario === 'queued workspace' ? 'other' : 'workspace' } });
      }
      expect(await guard!()).toBe(scenario === 'explicit');
      expect(await guard!()).toBe(false);
      expect(onExpired).toHaveBeenCalledTimes(scenario === 'queued expired' ? 1 : 0);
      vi.restoreAllMocks();
      if (scenario === 'queued url') {
        mocks.currentHref = href;
        await act(async () => { root.render(<Harness epoch={2} />); });
        await flush();
        expect(mocks.holdSuperAgentHandoff).toHaveBeenLastCalledWith(expect.objectContaining({ autoSend: false }));
        expect(mocks.uploadSuperAgentFile).toHaveBeenCalledTimes(1);
        return;
      }
      if (scenario === 'queued pending') {
        expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
        return;
      }
    }
    expect(dispatched.prompt).toBe(record.prompt);
    expect(dispatched.mode).toBe('media');
    expect(dispatched.contextTags).toContainEqual({
      kind: 'param',
      label: 'doubao-seedance-2-5-260628',
      source: 'explicit',
      optionKey: 'model',
    });
    expect(dispatched.attachments).toEqual([{ id: 'att-1', kind: 'file', title: 'card.png' }]);
    expect(mocks.deleteLandingHomeHandoff).toHaveBeenCalledWith('h-model-1');
    expect(applyPendingHandoff).toHaveBeenCalledTimes(1);
  });

  it.each(['legacy decision', 'start timeout', 'disabled flow', 'remix'])('ignores stale pointers after %s', async scenario => {
    safeSessionStorage()?.setItem(LANDING_HOME_HANDOFF_POINTER_KEY, JSON.stringify({ id: 'old', createdAt: Date.now() }));
    mocks.currentHref = scenario === 'remix'
      ? 'https://example.test/studio/agent?remix=game'
      : 'https://example.test/studio/agent?prompt=legacy&auto_send=1';
    mocks.readLandingHomeHandoff.mockResolvedValue({ id: 'old', rolloutAutoSend: true, prompt: 'other' });
    function Harness() {
      const [selection, setSelection] = useState<AgentSelection>({ engine: 'pilot', model: 'default', reasoning: 'default' });
      useLandingHomeHandoff({ active: true, agents: [], agentsLoaded: true, chatId: null, cloudGuest: false,
        cloudAccountEpoch: 1, selection, setSelection, markModelPicked: vi.fn(), routedChatIdRef: useRef(null),
        onChatIdChange: vi.fn(), applyPendingHandoff: vi.fn() });
      return null;
    }
    await act(async () => { root.render(<Harness />); });
    await flush();
    await act(async () => { root.render(<Harness />); });
    expect(mocks.readLandingHomeHandoff).not.toHaveBeenCalled();
    expect(safeSessionStorage()?.getItem(LANDING_HOME_HANDOFF_POINTER_KEY)).toContain('old');
    if (scenario === 'remix') expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
    else expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ prompt: 'legacy', autoSend: false }));
  });

  function guestRecoveryCases(scenarios: string[]) {
    return scenarios.flatMap(scenario => {
      const failsVerification = scenario === 'offline' || (scenario.startsWith('failed') && scenario !== 'failed same');
      return (failsVerification ? [false, true] : [true]).map(withPrompt => ({ scenario, withPrompt }));
    });
  }

  function expectGuestFallback(withPrompt: boolean) {
    if (withPrompt) {
      expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith({
        prompt: 'fallback prompt', newChat: true, autoSend: false,
      });
    } else expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
  }

  it.each(guestRecoveryCases(['early', 'after', 'silent', 'guest', 'workspace', 'mode', 'offline', 'emptyAfter', 'noAccount', 'noWorkspace', 'reauthGuest', 'abort', 'read error', 'catalog', 'other engine', 'ambiguous', 'prefix', 'stale url', 'model expired']))('protects the claimed owner on $scenario recovery (public prompt=$withPrompt)', async ({ scenario, withPrompt }) => {
    if (!withPrompt) mocks.currentHref = 'https://open-design.ai/studio/agent?home_handoff=h-model-1&auto_send=1';
    const id = 'h-model-1';
    safeSessionStorage()?.setItem(LANDING_HOME_HANDOFF_POINTER_KEY, JSON.stringify({ id, createdAt: Date.now() }));
    if (scenario === 'mode') mocks.currentHref = 'https://example.test/agent?mode=game';
    const record = { id, ownerKind: 'guest', ownerAccountId: null, rolloutAutoSend: true,
      prompt: 'original', files: [new File(['a'], 'a.txt')], media: {}, model: 'wanted' };
    if (scenario === 'stale url') mocks.currentHref = 'https://example.test/agent?home_handoff=missing';
    const onExpired = vi.fn();
    const start = Date.now();
    Object.assign(record, { createdAt: start });
    let account = 'first', workspace = 'original', reads = 0, claims = 0;
    let rejectRead!: (error: Error) => void;
    mocks.readHostedAccountSummary.mockImplementation(async () => {
      reads++;
      if (reads === 2 && scenario === 'reauthGuest') return { state: 'reauth-required' };
      if (scenario === 'noAccount') return { state: 'signed-in', activeWorkspace: { id: workspace } };
      if (scenario === 'noWorkspace' || (scenario === 'emptyAfter' && reads >= 2)) return { state: 'signed-in', appUserId: account };
      if (scenario === 'offline' && reads >= 2) throw new Error('unavailable');
      if (reads === 3 && ['early', 'after', 'guest'].includes(scenario)) {
        return new Promise((_, reject) => { rejectRead = reject; });
      }
      return { state: 'signed-in', appUserId: account, activeWorkspace: { id: workspace } };
    });
    mocks.readLandingHomeHandoff.mockResolvedValue(record);
    mocks.claimLandingHomeHandoff.mockImplementation(async () => ({ status: 'claimed', record, canAutoSend: ++claims === 1 }));
    if (scenario === 'stale url') mocks.readLandingHomeHandoff.mockResolvedValue(null);
    if (scenario === 'abort') mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'unavailable' });
    if (scenario === 'read error') mocks.readLandingHomeHandoff.mockResolvedValue('unavailable');
    mocks.uploadSuperAgentFile.mockImplementation(async () => {
      if (scenario === 'workspace') workspace = 'another';
      if (scenario === 'silent') account = 'second';
      return { id: 'file', kind: 'file', title: 'a.txt' };
    });
    const models = scenario === 'ambiguous' ? ['one/wanted', 'two:wanted'] : [scenario === 'prefix' ? 'one/wanted' : 'wanted'];
    const agents = [{ id: scenario === 'other engine' ? 'other' : 'pilot',
      models: models.map(id => ({ id, label: id })) }] as LocalAgent[];
    function Harness({ epoch }: { epoch: number }) {
      const [selection, setSelection] = useState<AgentSelection>({ engine: 'pilot', model: 'default', reasoning: 'default' });
      if (scenario === 'model expired' && selection.model === 'wanted') vi.spyOn(Date, 'now').mockReturnValue(start + 900_000);
      useLandingHomeHandoff({ active: true, onExpired, agents, agentsLoaded: scenario !== 'catalog' || epoch > 1, chatId: null, cloudGuest: false, cloudAccountEpoch: epoch,
        selection, setSelection, markModelPicked: vi.fn(), routedChatIdRef: useRef(null), onChatIdChange: vi.fn(), applyPendingHandoff: vi.fn() });
      return null;
    }
    const render = async (epoch: number) => { await act(async () => { root.render(<Harness epoch={epoch} />); }); await flush(); };
    if (scenario === 'offline') vi.useFakeTimers();
    try {
      await render(1);
      expect(onExpired).toHaveBeenCalledTimes(scenario === 'model expired' ? 1 : 0);
      if (scenario === 'catalog') {
        expect(mocks.claimLandingHomeHandoff).toHaveBeenCalledWith(id, expect.any(String),
          { appUserId: 'first', workspaceId: 'original' }, true);
      }
      if (scenario === 'catalog' || scenario === 'stale url') {
        account = 'second';
        await render(2);
        expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
        expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
        if (scenario === 'stale url') expect(mocks.readLandingHomeHandoff).toHaveBeenCalledTimes(1);
        return;
      }
      if (scenario === 'prefix') {
        expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ autoSend: true }));
        return;
      }
      if (['abort', 'read error', 'noAccount', 'noWorkspace', 'emptyAfter'].includes(scenario)) {
        expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
        expect(mocks.replaceGameUrl).not.toHaveBeenCalled();
        expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
        expect(mocks.uploadSuperAgentFile).toHaveBeenCalledTimes(scenario === 'emptyAfter' ? 1 : 0);
        return;
      }
      if (scenario === 'reauthGuest') {
        account = 'second';
        await render(2);
      }
      if (scenario === 'early') await render(2);
      if (rejectRead) {
        await act(async () => { rejectRead(new Error('unavailable')); });
        if (scenario === 'guest') account = 'second';
        if (scenario !== 'early') await render(2);
        await flush();
      }
      if (scenario === 'offline') {
        await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
        expect(reads).toBe(3);
        expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
      }
      if (scenario === 'offline') expectGuestFallback(withPrompt);
      else if (['early', 'after', 'mode', 'other engine', 'ambiguous'].includes(scenario)) {
        expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ autoSend: false }));
      } else expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
      expect(mocks.uploadSuperAgentFile).toHaveBeenCalledTimes(1);
      if (scenario === 'silent') expect(mocks.readHostedAccountSummary.mock.calls).toEqual([[false, 'isolated'], [false, 'isolated']]);
    } finally { vi.useRealTimers(); }
  });

  it.each(guestRecoveryCases(['partial same', 'partial switch', 'failed same', 'failed switch', 'failed workspace', 'failed logout', 'failed reload', 'failed unknown', 'failed return', 'failed exhaust', 'unavailable same', 'incomplete same', 'incomplete switch', 'upload failure', 'cold login']))(
    'requires a continuous guest login before sending on $scenario (public prompt=$withPrompt)', async ({ scenario, withPrompt }) => {
      if (!withPrompt) mocks.currentHref = 'https://open-design.ai/studio/agent?home_handoff=h-model-1&auto_send=1';
      const id = 'h-model-1';
      safeSessionStorage()?.setItem(LANDING_HOME_HANDOFF_POINTER_KEY, JSON.stringify({ id, createdAt: Date.now() }));
      const record = { id, createdAt: Date.now(), ownerKind: 'guest', ownerAccountId: null, rolloutAutoSend: true,
        prompt: 'original', files: [new File(['a'], 'a.txt')], media: {} };
      mocks.readLandingHomeHandoff.mockResolvedValue(record);
      mocks.claimLandingHomeHandoff.mockImplementation(async (_id, _tab, _owner, bindOnly) =>
        bindOnly ? { status: 'bound' } : { status: 'claimed', record, canAutoSend: true });
      const notice = vi.fn();
      const page = { userId: 'user-1', workspaceId: 'original' };
      setPrivateSwrIdentity(scenario === 'failed unknown' ? null : page);
      const account = { state: 'signed-in', userId: page.userId, appUserId: 'first', activeWorkspace: { id: 'original' } };
      if (scenario.startsWith('failed')) mocks.readHostedAccountSummary.mockRejectedValueOnce(new Error('offline'));
      if (scenario === 'unavailable same') mocks.readHostedAccountSummary.mockResolvedValueOnce({ state: 'unavailable' });
      if (scenario.startsWith('incomplete')) mocks.readHostedAccountSummary.mockResolvedValueOnce({ state: 'signed-in', activeWorkspace: null });
      if (scenario.startsWith('partial')) mocks.readHostedAccountSummary.mockResolvedValueOnce({ ...account, activeWorkspace: null });
      if (scenario === 'cold login') mocks.readHostedAccountSummary.mockResolvedValueOnce({ state: 'signed-out' });
      mocks.readHostedAccountSummary.mockResolvedValue(scenario.endsWith('switch') ? { ...account, userId: 'user-2', appUserId: 'other' }
        : scenario === 'failed workspace' ? { ...account, activeWorkspace: { id: 'other' } }
        : scenario === 'failed exhaust' ? { state: 'unavailable' } : account);
      if (scenario === 'upload failure') mocks.uploadSuperAgentFile.mockRejectedValueOnce(new Error('retry'));
      else mocks.uploadSuperAgentFile.mockResolvedValue({ id: 'file', kind: 'file', title: 'a.txt' });
      function Harness({ epoch }: { epoch: number }) {
        const [selection, setSelection] = useState<AgentSelection>({ engine: 'pilot', model: 'default', reasoning: 'default' });
        useLandingHomeHandoff({ active: true, onNotice: notice, agents: [], agentsLoaded: true, chatId: null, cloudGuest: false,
          cloudAccountEpoch: epoch, selection, setSelection, markModelPicked: vi.fn(), routedChatIdRef: useRef(null),
          onChatIdChange: vi.fn(), applyPendingHandoff: vi.fn() });
        return null;
      }
      const render = async (epoch: number) => { await act(async () => { root.render(<Harness key={scenario === 'failed reload' ? epoch : 1} epoch={epoch} />); }); await flush(); };
      await render(1);
      if (scenario === 'upload failure') {
        expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
        expect(mocks.replaceGameUrl).not.toHaveBeenCalled();
        expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ autoSend: false }));
        return;
      }
      expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
      expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
      if (scenario.startsWith('failed') || scenario === 'unavailable same' || scenario === 'cold login') {
        expect(mocks.claimLandingHomeHandoff).not.toHaveBeenCalled();
      }
      if (scenario.startsWith('incomplete')) {
        expect(mocks.claimLandingHomeHandoff).toHaveBeenCalledWith(id, expect.any(String), null, true, true);
      }
      if (scenario.startsWith('partial')) {
        expect(mocks.claimLandingHomeHandoff).toHaveBeenCalledWith(id, expect.any(String),
          expect.objectContaining({ appUserId: 'first' }), true);
      }
      if (scenario === 'failed logout') clearPrivateAccountStorage(safeLocalStorage()!, true);
      if (scenario === 'failed return') {
        setPrivateSwrIdentity({ ...page, workspaceId: 'other' });
        setPrivateSwrIdentity(page);
      }
      await render(2);
      if (scenario.startsWith('failed') && scenario !== 'failed same') {
        expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
        await vi.waitFor(() => expect(notice).toHaveBeenCalledWith(expect.stringContaining('verify your account')), { timeout: 3100 });
        expectGuestFallback(withPrompt);
        mocks.readHostedAccountSummary.mockResolvedValue(account);
        await render(3);
        expectGuestFallback(withPrompt);
        expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
        return;
      }
      if (scenario.startsWith('incomplete') || scenario === 'partial switch') {
        expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
        expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
        if (scenario.startsWith('incomplete')) expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
        return;
      }
      expect(mocks.uploadSuperAgentFile).toHaveBeenCalledTimes(1);
      expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        autoSend: scenario === 'cold login' || scenario.startsWith('failed') || scenario === 'unavailable same',
      }));
    },
  );

  it('does not stall when agentsLoaded becomes true while readHostedAccountSummary is in flight', async () => {
    const record = {
      id: 'h-slow-agents',
      ownerKind: 'authenticated' as const,
      ownerAccountId: 'app-user-1',
      rolloutAutoSend: true,
      prompt: '慢加载模型列表也要自动发',
      mode: 'website' as const,
      model: 'gpt-6.3-astra',
      media: {},
      files: [],
    };
    mocks.currentHref = 'https://open-design.ai/studio/agent?home_handoff=h-slow-agents&auto_send=1';

    let resolveAccount!: (val: unknown) => void;
    mocks.readHostedAccountSummary
      .mockImplementationOnce(() => new Promise(resolve => { resolveAccount = resolve; }))
      .mockResolvedValue({ state: 'signed-in', activeWorkspace: { id: 'workspace' }, userId: 'studio-u1', appUserId: 'app-user-1' });
    mocks.readLandingHomeHandoff.mockResolvedValue(record);
    mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'claimed', record, canAutoSend: true });
    mocks.deleteLandingHomeHandoff.mockResolvedValue(undefined);

    const agents: LocalAgent[] = [
      {
        id: 'pilot',
        name: 'Pilot',
        installed: true,
        models: [
          { id: 'default', label: 'Default' },
          { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra' },
        ],
      } as unknown as LocalAgent,
    ];

    const applyPendingHandoff = vi.fn();
    const harness = { setLoaded: (_value: boolean) => {} };

    function Harness() {
      const [loaded, setLoaded] = useState(false);
      harness.setLoaded = setLoaded;
      const [selection, setSelection] = useState<AgentSelection>({
        engine: 'pilot',
        model: 'gpt-6.3-astra',
        reasoning: 'default',
      });
      const routedChatIdRef = useRef<string | null>(null);
      useLandingHomeHandoff({
        active: true,
        agents: loaded ? agents : [],
        agentsLoaded: loaded,
        chatId: null,
        cloudGuest: false,
        cloudAccountEpoch: 1,
        selection,
        routedChatIdRef,
        setSelection,
        markModelPicked: vi.fn(),
        onChatIdChange: vi.fn(),
        applyPendingHandoff,
      });
      return null;
    }

    await act(async () => { root.render(<Harness />); });
    await flush(4);
    // Flip agentsLoaded to true while readHostedAccountSummary is still pending
    await act(async () => { harness.setLoaded(true); });
    await flush(4);
    // Now resolve account summary
    await act(async () => {
      resolveAccount({ state: 'signed-in', activeWorkspace: { id: 'workspace' }, userId: 'studio-u1', appUserId: 'app-user-1' });
    });
    await flush(10);

    expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledTimes(1);
    const dispatched = mocks.holdSuperAgentHandoff.mock.calls[0]?.[0] as SuperAgentHandoffPayload;
    expect(dispatched.autoSend).toBe(true);
    expect(applyPendingHandoff).toHaveBeenCalledTimes(1);
  });

  it('retries and dispatches once when account transitions from pending to signed-in mid-flight', async () => {
    const record = {
      id: 'h-pending-acct',
      ownerKind: 'authenticated' as const,
      ownerAccountId: 'app-user-2',
      rolloutAutoSend: true,
      prompt: '账号晚到也要自动发',
      mode: 'website' as const,
      media: {},
      files: [],
    };
    mocks.currentHref = 'https://open-design.ai/studio/agent?home_handoff=h-pending-acct&auto_send=1';

    let resolveFirstAccount!: (val: unknown) => void;
    let callCount = 0;
    mocks.readHostedAccountSummary.mockImplementation(() => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise(resolve => { resolveFirstAccount = resolve; });
      }
      return Promise.resolve({ state: 'signed-in', activeWorkspace: { id: 'workspace' }, userId: 'studio-u2', appUserId: 'app-user-2' });
    });
    mocks.readLandingHomeHandoff.mockResolvedValue(record);
    mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'claimed', record, canAutoSend: true });
    mocks.deleteLandingHomeHandoff.mockResolvedValue(undefined);

    const applyPendingHandoff = vi.fn();
    const harness = { bumpEpoch: () => {} };

    function Harness() {
      const [epoch, setEpoch] = useState(1);
      harness.bumpEpoch = () => setEpoch(e => e + 1);
      const [selection, setSelection] = useState<AgentSelection>({
        engine: 'pilot',
        model: 'default',
        reasoning: 'default',
      });
      const routedChatIdRef = useRef<string | null>(null);
      useLandingHomeHandoff({
        active: true,
        agents: [],
        agentsLoaded: true,
        chatId: null,
        cloudGuest: false,
        cloudAccountEpoch: epoch,
        selection,
        routedChatIdRef,
        setSelection,
        markModelPicked: vi.fn(),
        onChatIdChange: vi.fn(),
        applyPendingHandoff,
      });
      return null;
    }

    await act(async () => { root.render(<Harness />); });
    await flush(4);
    // Account epoch updates while first readHostedAccountSummary is still in flight
    await act(async () => { harness.bumpEpoch(); });
    await flush(4);
    // First read resolves as signed-out (pending) -> triggers queued retry -> second read is signed-in
    await act(async () => {
      resolveFirstAccount({ state: 'signed-out' });
    });
    await flush(12);

    expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledTimes(1);
    const dispatched = mocks.holdSuperAgentHandoff.mock.calls[0]?.[0] as SuperAgentHandoffPayload;
    expect(dispatched.autoSend).toBe(true);
    expect(applyPendingHandoff).toHaveBeenCalledTimes(1);
  });

  it('ignores a guest handoff opened in another tab without claiming, uploading, displaying, or deleting the draft', async () => {
    const file = new File(['guest-secret'], 'secret.png', { type: 'image/png' });
    const record = {
      id: 'h-guest-other-tab',
      ownerKind: 'guest' as const,
      ownerAccountId: null,
      rolloutAutoSend: true,
      prompt: '游客在别的标签页不能偷看或上传',
      mode: 'website' as const,
      media: {},
      files: [file],
    };
    mocks.currentHref = 'https://open-design.ai/studio/agent?home_handoff=h-guest-other-tab&auto_send=1';
    mocks.readLandingHomeHandoff.mockResolvedValue(record);

    const applyPendingHandoff = vi.fn();
    function Harness() {
      const [selection, setSelection] = useState<AgentSelection>({
        engine: 'pilot',
        model: 'default',
        reasoning: 'default',
      });
      const routedChatIdRef = useRef<string | null>(null);
      useLandingHomeHandoff({
        active: true,
        agents: [],
        agentsLoaded: true,
        chatId: null,
        cloudGuest: false,
        cloudAccountEpoch: 1,
        selection,
        routedChatIdRef,
        setSelection,
        markModelPicked: vi.fn(),
        onChatIdChange: vi.fn(),
        applyPendingHandoff,
      });
      return null;
    }

    await act(async () => { root.render(<Harness />); });
    await flush(8);

    expect(mocks.claimLandingHomeHandoff).not.toHaveBeenCalled();
    expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
    expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
    expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
    expect(applyPendingHandoff).not.toHaveBeenCalled();
  });

  it('auto-sends an originating-tab guest handoff while the signed-in workspace stays unchanged', async () => {
    const file = new File(['guest-bytes'], 'guest.png', { type: 'image/png' });
    const record = {
      id: 'h-guest-same-workspace',
      ownerKind: 'guest' as const,
      ownerAccountId: null,
      rolloutAutoSend: true,
      prompt: '游客草稿仅在原工作区自动发送',
      mode: 'website' as const,
      media: {},
      files: [file],
    };
    mocks.currentHref = 'https://open-design.ai/studio/agent?home_handoff=h-guest-same-workspace&auto_send=1';
    safeSessionStorage()?.setItem(LANDING_HOME_HANDOFF_POINTER_KEY, JSON.stringify({
      id: record.id,
      createdAt: Date.now(),
    }));
    mocks.readHostedAccountSummary.mockResolvedValue({
      state: 'signed-in',
      userId: 'studio-u1',
      appUserId: 'app-user-1',
      activeWorkspace: { id: 'workspace-a' },
    });
    mocks.readLandingHomeHandoff.mockResolvedValue(record);
    mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'claimed', record, canAutoSend: true });
    mocks.uploadSuperAgentFile.mockResolvedValue({ id: 'att-guest', kind: 'file', title: 'guest.png' });
    mocks.deleteLandingHomeHandoff.mockResolvedValue(undefined);

    const applyPendingHandoff = vi.fn();
    function Harness() {
      const [selection, setSelection] = useState<AgentSelection>({
        engine: 'pilot',
        model: 'default',
        reasoning: 'default',
      });
      const routedChatIdRef = useRef<string | null>(null);
      useLandingHomeHandoff({
        active: true,
        agents: [],
        agentsLoaded: true,
        chatId: null,
        cloudGuest: false,
        cloudAccountEpoch: 1,
        selection,
        routedChatIdRef,
        setSelection,
        markModelPicked: vi.fn(),
        onChatIdChange: vi.fn(),
        applyPendingHandoff,
      });
      return null;
    }

    await act(async () => { root.render(<Harness />); });
    await flush(12);

    expect(mocks.uploadSuperAgentFile).toHaveBeenCalledTimes(1);
    expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledTimes(1);
    const dispatched = mocks.holdSuperAgentHandoff.mock.calls[0]?.[0] as SuperAgentHandoffPayload;
    expect(dispatched.autoSend).toBe(true);
    expect(dispatched.attachments).toEqual([{ id: 'att-guest', kind: 'file', title: 'guest.png' }]);
    expect(applyPendingHandoff).toHaveBeenCalledTimes(1);
  });

  it('aborts an in-flight guest handoff when the signed-in workspace changes during upload', async () => {
    const file = new File(['guest-secret'], 'secret.png', { type: 'image/png' });
    const record = {
      id: 'h-guest-workspace-switch',
      ownerKind: 'guest' as const,
      ownerAccountId: null,
      rolloutAutoSend: true,
      prompt: '切换工作区后不能自动发送',
      mode: 'website' as const,
      media: {},
      files: [file],
    };
    mocks.currentHref = 'https://open-design.ai/studio/agent?home_handoff=h-guest-workspace-switch&auto_send=1';
    safeSessionStorage()?.setItem(LANDING_HOME_HANDOFF_POINTER_KEY, JSON.stringify({
      id: record.id,
      createdAt: Date.now(),
    }));
    mocks.readHostedAccountSummary
      .mockResolvedValueOnce({
        state: 'signed-in',
        userId: 'studio-u1',
        appUserId: 'app-user-1',
        activeWorkspace: { id: 'workspace-a' },
      })
      .mockResolvedValueOnce({
        state: 'signed-in',
        userId: 'studio-u1',
        appUserId: 'app-user-1',
        activeWorkspace: { id: 'workspace-b' },
      });
    mocks.readLandingHomeHandoff.mockResolvedValue(record);
    mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'claimed', record, canAutoSend: true });
    mocks.uploadSuperAgentFile.mockResolvedValue({ id: 'att-secret', kind: 'file', title: 'secret.png' });
    mocks.deleteLandingHomeHandoff.mockResolvedValue(undefined);

    const applyPendingHandoff = vi.fn();
    function Harness() {
      const [selection, setSelection] = useState<AgentSelection>({
        engine: 'pilot',
        model: 'default',
        reasoning: 'default',
      });
      const routedChatIdRef = useRef<string | null>(null);
      useLandingHomeHandoff({
        active: true,
        agents: [],
        agentsLoaded: true,
        chatId: null,
        cloudGuest: false,
        cloudAccountEpoch: 1,
        selection,
        routedChatIdRef,
        setSelection,
        markModelPicked: vi.fn(),
        onChatIdChange: vi.fn(),
        applyPendingHandoff,
      });
      return null;
    }

    await act(async () => { root.render(<Harness />); });
    await flush(12);

    expect(mocks.uploadSuperAgentFile).toHaveBeenCalledTimes(1);
    expect(mocks.deleteLandingHomeHandoff).toHaveBeenCalledWith(record.id);
    expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
    expect(applyPendingHandoff).not.toHaveBeenCalled();
  });

  it.each(['guest', 'authenticated'] as const)(
    'prefills an in-flight %s upload after a same-owner account refresh',
    async ownerKind => {
      const record = {
        id: `h-${ownerKind}-epoch-switch`,
        ownerKind,
        ownerAccountId: ownerKind === 'authenticated' ? 'app-user-1' : null,
        rolloutAutoSend: true,
        prompt: '账号或工作区变化后不能发送旧上传',
        mode: 'website' as const,
        media: {},
        files: [new File(['secret'], 'secret.png', { type: 'image/png' })],
      };
      mocks.currentHref = `https://open-design.ai/studio/agent?home_handoff=${record.id}&auto_send=1`;
      if (ownerKind === 'guest') {
        safeSessionStorage()?.setItem(LANDING_HOME_HANDOFF_POINTER_KEY, JSON.stringify({
          id: record.id,
          createdAt: Date.now(),
        }));
      }
      let resolveUpload!: (value: unknown) => void;
      mocks.uploadSuperAgentFile.mockImplementationOnce(() => new Promise(resolve => {
        resolveUpload = resolve;
      }));
      mocks.readHostedAccountSummary.mockResolvedValue({
        state: 'signed-in',
        userId: 'studio-u1',
        appUserId: 'app-user-1',
        activeWorkspace: { id: 'workspace-a' },
      });
      mocks.readLandingHomeHandoff.mockResolvedValue(record);
      mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'claimed', record, canAutoSend: true });
      mocks.deleteLandingHomeHandoff.mockResolvedValue(undefined);

      const controls: HandoffHarnessControls = {
        setEpoch: () => {},
        setAgentsLoaded: () => {},
      };
      const applyPendingHandoff = vi.fn();
      await act(async () => {
        root.render(<HandoffHarness controls={controls} applyPendingHandoff={applyPendingHandoff} />);
      });
      await flush(8);
      expect(resolveUpload).toBeTypeOf('function');

      await act(async () => { controls.setEpoch(2); });
      await flush(4);
      await act(async () => {
        resolveUpload({ id: 'att-stale', kind: 'file', title: 'secret.png' });
      });
      await flush(8);

      expect(mocks.deleteLandingHomeHandoff).toHaveBeenCalledWith(record.id);
      expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ autoSend: false }));
      expect(applyPendingHandoff).toHaveBeenCalledTimes(1);
    },
  );

  it('preserves the draft after an inconclusive post-upload account read and dispatches on retry', async () => {
    const record = {
      id: 'h-inconclusive-account-read',
      ownerKind: 'authenticated' as const,
      ownerAccountId: 'app-user-1',
      rolloutAutoSend: true,
      prompt: '账号复核暂时失败时保留草稿',
      mode: 'website' as const,
      media: {},
      files: [new File(['retry'], 'retry.png', { type: 'image/png' })],
    };
    mocks.currentHref = `https://open-design.ai/studio/agent?home_handoff=${record.id}&auto_send=1`;
    let rejectSecondRead!: (reason: Error) => void;
    let resolveThirdRead!: (value: unknown) => void;
    let accountReads = 0;
    const account = {
      state: 'signed-in',
      userId: 'studio-u1',
      appUserId: 'app-user-1',
      activeWorkspace: { id: 'workspace-a' },
    };
    mocks.readHostedAccountSummary.mockImplementation(() => {
      accountReads += 1;
      if (accountReads === 1) return Promise.resolve(account);
      if (accountReads === 2) {
        return new Promise((_, reject) => { rejectSecondRead = reject; });
      }
      if (accountReads === 3) {
        return new Promise(resolve => { resolveThirdRead = resolve; });
      }
      return Promise.resolve(account);
    });
    mocks.readLandingHomeHandoff.mockResolvedValue(record);
    mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'claimed', record, canAutoSend: true });
    mocks.uploadSuperAgentFile.mockResolvedValue({ id: 'att-retry', kind: 'file', title: 'retry.png' });
    mocks.deleteLandingHomeHandoff.mockResolvedValue(undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const controls: HandoffHarnessControls = {
      setEpoch: () => {},
      setAgentsLoaded: () => {},
    };
    const applyPendingHandoff = vi.fn();
    await act(async () => {
      root.render(
        <HandoffHarness
          controls={controls}
          applyPendingHandoff={applyPendingHandoff}
          initialAgentsLoaded={false}
        />,
      );
    });
    await flush(8);
    expect(rejectSecondRead).toBeTypeOf('function');

    await act(async () => { controls.setAgentsLoaded(true); });
    await flush(4);
    await act(async () => { rejectSecondRead(new Error('account summary unavailable')); });
    await flush(8);

    expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
    expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
    expect(mocks.uploadSuperAgentFile).toHaveBeenCalledTimes(1);

    await act(async () => { resolveThirdRead(account); });
    await flush(12);

    expect(mocks.uploadSuperAgentFile).toHaveBeenCalledTimes(1);
    expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledTimes(1);
    const dispatched = mocks.holdSuperAgentHandoff.mock.calls[0]?.[0] as SuperAgentHandoffPayload;
    expect(dispatched.autoSend).toBe(false);
    expect(mocks.deleteLandingHomeHandoff).toHaveBeenCalledTimes(1);
    expect(applyPendingHandoff).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('prefills the URL fallback prompt when another tab consumes the draft before claiming', async () => {
    const record = {
      id: 'h-claim-missing',
      ownerKind: 'authenticated' as const,
      ownerAccountId: 'first',
      rolloutAutoSend: true,
      prompt: 'original',
      mode: 'website' as const,
      media: {},
      files: [],
    };
    mocks.currentHref = 'https://open-design.ai/studio/agent?home_handoff=h-claim-missing&prompt=fallback+prompt';
    mocks.readHostedAccountSummary.mockResolvedValue({
      state: 'signed-in', appUserId: 'first', activeWorkspace: { id: 'workspace' },
    });
    mocks.readLandingHomeHandoff.mockResolvedValue(record);
    mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'missing' });
    mocks.deleteLandingHomeHandoff.mockResolvedValue(undefined);

    const applyPendingHandoff = vi.fn();
    function Harness() {
      const [selection, setSelection] = useState<AgentSelection>({
        engine: 'pilot',
        model: 'default',
        reasoning: 'default',
      });
      const routedChatIdRef = useRef<string | null>(null);
      useLandingHomeHandoff({
        active: true,
        agents: [],
        agentsLoaded: true,
        chatId: null,
        cloudGuest: false,
        cloudAccountEpoch: 1,
        selection,
        routedChatIdRef,
        setSelection,
        markModelPicked: vi.fn(),
        onChatIdChange: vi.fn(),
        applyPendingHandoff,
      });
      return null;
    }

    await act(async () => { root.render(<Harness />); });
    await flush(10);

    expect(mocks.claimLandingHomeHandoff).toHaveBeenCalledTimes(1);
    expect(mocks.deleteLandingHomeHandoff).toHaveBeenCalledWith(record.id);
    expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledTimes(1);
    const fallback = mocks.holdSuperAgentHandoff.mock.calls[0]?.[0] as SuperAgentHandoffPayload;
    expect(fallback.prompt).toBe('fallback prompt');
    expect(fallback.autoSend).toBe(false);
    expect(applyPendingHandoff).toHaveBeenCalledTimes(1);
  });

  it('prefills without auto-sending when rollout.autoSend is not strictly true even if URL has auto_send=1', async () => {
    const record = {
      id: 'h-rollout-off',
      ownerKind: 'authenticated' as const,
      ownerAccountId: 'app-user-1',
      rolloutAutoSend: false,
      prompt: '开关关闭时只预填不自动发',
      mode: 'website' as const,
      media: {},
      files: [],
    };
    mocks.currentHref = 'https://open-design.ai/studio/agent?home_handoff=h-rollout-off&auto_send=1';
    mocks.readHostedAccountSummary.mockResolvedValue({
      state: 'signed-in', activeWorkspace: { id: 'workspace' },
      userId: 'studio-u1',
      appUserId: 'app-user-1',
    });
    mocks.readLandingHomeHandoff.mockResolvedValue(record);
    mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'claimed', record, canAutoSend: true });
    mocks.deleteLandingHomeHandoff.mockResolvedValue(undefined);

    const applyPendingHandoff = vi.fn();
    function Harness() {
      const [selection, setSelection] = useState<AgentSelection>({
        engine: 'pilot',
        model: 'default',
        reasoning: 'default',
      });
      const routedChatIdRef = useRef<string | null>(null);
      useLandingHomeHandoff({
        active: true,
        agents: [],
        agentsLoaded: true,
        chatId: null,
        cloudGuest: false,
        cloudAccountEpoch: 1,
        selection,
        routedChatIdRef,
        setSelection,
        markModelPicked: vi.fn(),
        onChatIdChange: vi.fn(),
        applyPendingHandoff,
      });
      return null;
    }

    await act(async () => { root.render(<Harness />); });
    await flush(10);

    expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledTimes(1);
    const dispatched = mocks.holdSuperAgentHandoff.mock.calls[0]?.[0] as SuperAgentHandoffPayload;
    expect(dispatched.autoSend).toBe(false);
    expect(dispatched.prompt).toBe('开关关闭时只预填不自动发');
  });
  it('auto-sends media models like seedance-2-5 via the media catalog without requiring a text agent model match', async () => {
    const record = {
      id: 'h-media-seedance',
      createdAt: Date.now(),
      ownerKind: 'authenticated' as const,
      ownerAccountId: 'app-user-1',
      rolloutAutoSend: true,
      prompt: '生成一段雪地电影镜头',
      mode: 'media' as const,
      model: 'doubao-seedance-2-5-260628',
      media: { ratio: '16:9', duration: '10s' },
      files: [],
    };
    mocks.currentHref = 'https://open-design.ai/studio/agent?home_handoff=h-media-seedance&auto_send=1';
    mocks.readHostedAccountSummary.mockResolvedValue({
      state: 'signed-in',
      userId: 'studio-u1',
      appUserId: 'app-user-1',
      activeWorkspace: { id: 'workspace-a' },
    });
    mocks.readLandingHomeHandoff.mockResolvedValue(record);
    mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'claimed', record, canAutoSend: true });
    mocks.deleteLandingHomeHandoff.mockResolvedValue(undefined);

    const applyPendingHandoff = vi.fn();
    function Harness() {
      const [selection, setSelection] = useState<AgentSelection>({
        engine: 'pilot',
        model: 'default',
        reasoning: 'default',
      });
      const routedChatIdRef = useRef<string | null>(null);
      useLandingHomeHandoff({
        active: true,
        agents: [],
        agentsLoaded: true,
        chatId: null,
        cloudGuest: false,
        cloudAccountEpoch: 1,
        selection,
        routedChatIdRef,
        setSelection,
        markModelPicked: vi.fn(),
        onChatIdChange: vi.fn(),
        applyPendingHandoff,
      });
      return null;
    }

    await act(async () => { root.render(<Harness />); });
    await flush(10);

    expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledTimes(1);
    const dispatched = mocks.holdSuperAgentHandoff.mock.calls[0]?.[0] as SuperAgentHandoffPayload;
    expect(dispatched.autoSend).toBe(true);
    expect(dispatched.mode).toBe('media');
    expect(dispatched.hiddenInstructions).toContain('doubao-seedance-2-5-260628');
    expect(applyPendingHandoff).toHaveBeenCalledTimes(1);
  });

  it.each(['read', 'claim', 'upload'])('reports expiry without submitting a stale handoff during %s', async stage => {
    const onExpired = vi.fn();
    const file = new File(['slow'], 'slow.png', { type: 'image/png' });
    const record = {
      id: 'h-expire-during-upload',
      createdAt: Date.now() - 16 * 60 * 1000,
      ownerKind: 'authenticated' as const,
      ownerAccountId: 'app-user-1',
      rolloutAutoSend: true,
      prompt: '上传太久已过期不能再发',
      mode: 'website' as const,
      media: {},
      files: [file],
    };
    mocks.currentHref = 'https://open-design.ai/studio/agent?home_handoff=h-expire-during-upload&auto_send=1';
    mocks.readHostedAccountSummary.mockResolvedValue({
      state: 'signed-in',
      userId: 'studio-u1',
      appUserId: 'app-user-1',
      activeWorkspace: { id: 'workspace-a' },
    });
    mocks.readLandingHomeHandoff.mockResolvedValue(stage === 'read' ? 'expired' : record);
    mocks.claimLandingHomeHandoff.mockResolvedValue({ status: stage === 'claim' ? 'expired' : 'claimed', record, canAutoSend: true });
    mocks.uploadSuperAgentFile.mockResolvedValue({ id: 'att-slow', kind: 'file', title: 'slow.png' });
    mocks.deleteLandingHomeHandoff.mockResolvedValue(undefined);

    const applyPendingHandoff = vi.fn();
    function Harness() {
      const [selection, setSelection] = useState<AgentSelection>({
        engine: 'pilot',
        model: 'default',
        reasoning: 'default',
      });
      const routedChatIdRef = useRef<string | null>(null);
      useLandingHomeHandoff({
        onExpired,
        active: true,
        agents: [],
        agentsLoaded: true,
        chatId: null,
        cloudGuest: false,
        cloudAccountEpoch: 1,
        selection,
        routedChatIdRef,
        setSelection,
        markModelPicked: vi.fn(),
        onChatIdChange: vi.fn(),
        applyPendingHandoff,
      });
      return null;
    }

    await act(async () => { root.render(<Harness />); });
    await flush(10);

    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(mocks.uploadSuperAgentFile).toHaveBeenCalledTimes(stage === 'upload' ? 1 : 0);
    expect(mocks.deleteLandingHomeHandoff).toHaveBeenCalledWith('h-expire-during-upload');
    expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
    expect(applyPendingHandoff).not.toHaveBeenCalled();
  });

  it('resolves provider-prefixed runtime models and carries the full ID on auto-send', async () => {
    const record = {
      id: 'h-provider-prefixed-model',
      createdAt: Date.now(),
      ownerKind: 'authenticated' as const,
      ownerAccountId: 'app-user-1',
      rolloutAutoSend: true,
      prompt: 'Build a landing page with the selected cloud model',
      mode: 'website' as const,
      model: 'gpt-6.3-astra',
      media: {},
      files: [],
    };
    mocks.currentHref = 'https://open-design.ai/studio/agent?home_handoff=h-provider-prefixed-model&auto_send=1';
    mocks.readHostedAccountSummary.mockResolvedValue({
      state: 'signed-in',
      userId: 'studio-u1',
      appUserId: 'app-user-1',
      activeWorkspace: { id: 'workspace-a' },
    });
    mocks.readLandingHomeHandoff.mockResolvedValue(record);
    mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'claimed', record, canAutoSend: true });
    mocks.deleteLandingHomeHandoff.mockResolvedValue(undefined);

    const agents: LocalAgent[] = [
      {
        id: 'pilot',
        name: 'Cloud',
        installed: true,
        models: [
          { id: 'default', label: 'Default' },
          { id: 'vela/gpt-6.3-astra', label: 'GPT-6.3 Astra' },
        ],
      } as unknown as LocalAgent,
    ];

    const applyPendingHandoff = vi.fn();
    const markModelPicked = vi.fn();
    const harness = { selection: { engine: 'pilot', model: 'default', reasoning: 'default' } as AgentSelection };

    function Harness() {
      const [selection, setSelection] = useState<AgentSelection>({
        engine: 'pilot',
        model: 'default',
        reasoning: 'default',
      });
      harness.selection = selection;
      const routedChatIdRef = useRef<string | null>(null);
      useLandingHomeHandoff({
        active: true,
        agents,
        agentsLoaded: true,
        chatId: null,
        cloudGuest: false,
        cloudAccountEpoch: 1,
        selection,
        routedChatIdRef,
        setSelection,
        markModelPicked,
        onChatIdChange: vi.fn(),
        applyPendingHandoff,
      });
      return null;
    }

    await act(async () => { root.render(<Harness />); });
    await flush(12);

    expect(markModelPicked).toHaveBeenCalledTimes(1);
    expect(harness.selection.model).toBe('vela/gpt-6.3-astra');
    expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledTimes(1);
    const dispatched = mocks.holdSuperAgentHandoff.mock.calls[0]?.[0] as SuperAgentHandoffPayload;
    expect(dispatched.autoSend).toBe(true);
    const { turn } = buildAutoSendTurnPayload({
      payload: dispatched,
      handoffAttachments: dispatched.attachments ?? [],
      reuse: null,
      selection: harness.selection,
      turnModel: harness.selection.model,
      permissionMode: 'auto',
    });
    expect(turn.model).toBe('vela/gpt-6.3-astra');
    expect(applyPendingHandoff).toHaveBeenCalledTimes(1);
  });
});
