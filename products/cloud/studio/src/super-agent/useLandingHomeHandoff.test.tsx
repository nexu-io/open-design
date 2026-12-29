// @vitest-environment happy-dom
import { HandoffHarness, mocks, root } from './useLandingHomeHandoff.testSetup';
import { apiUrl } from '../../../shared/api-paths';
import { act, useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LocalAgent } from '../../../shared/local-agents';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { setPrivateSwrIdentity } from '../motion/swrCache';
import { clearPrivateAccountStorage } from '../motion/privateAccountStorage';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import type { AgentSelection } from './ConversationStream';
import { LANDING_HOME_HANDOFF_POINTER_KEY } from './landingHomeHandoff';
import { flush, type HandoffHarnessControls } from './landingHandoff.testHarness';
import { buildAutoSendTurnPayload, landingCommit, type LandingEntry } from './optimisticHandoff';
import { landingSubmissionGuard, useLandingHomeHandoff } from './useLandingHomeHandoff';

describe('useLandingHomeHandoff', () => {
  afterEach(() => { setPrivateSwrIdentity(null); });
  it.each(['quota', 'readback', 'retyped'])('keeps save retries scoped to the original draft on %s', async scenario => {
    const id = 'h-model-1';
    const record = { id, ownerKind: 'authenticated', ownerAccountId: 'first', prompt: 'original', media: {} };
    mocks.readLandingHomeHandoff.mockResolvedValue(record);
    mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'claimed', record, canAutoSend: false });
    mocks.readHostedAccountSummary.mockResolvedValue({ state: 'signed-in', userId: 'studio-user', appUserId: 'first', activeWorkspace: { id: 'space' } });
    const controls = {} as HandoffHarnessControls;
    await act(async () => root.render(<HandoffHarness controls={controls} applyPendingHandoff={vi.fn()} />));
    await flush();
    const storage = safeSessionStorage()!;
    const key = 'om:studio:landing-draft:v1';
    const edit = { requestId: id, prompt: 'new content', attachments: [], busy: false, occupied: true };
    if (scenario === 'retyped') {
      const detach = vi.fn();
      controls.onEdit?.({ ...edit, prompt: '', occupied: false, detach });
      controls.onEdit?.(edit);
      expect(detach).toHaveBeenCalledTimes(1);
      expect(storage.getItem(key)).toBeNull();
      return;
    }
    vi.stubGlobal('sessionStorage', { getItem: () => '{}', setItem: () => {
      if (scenario !== 'readback') throw new Error('full');
    } });
    controls.onEdit?.(edit);
    controls.onEdit?.(edit);
    expect(mocks.notice).toHaveBeenCalledExactlyOnceWith('Your prompt was not saved. Copy it before leaving this page.');
    vi.stubGlobal('sessionStorage', storage);
    controls.onEdit?.(edit);
    expect(JSON.parse(storage.getItem(key)!).payload.prompt).toBe(edit.prompt);
    vi.stubGlobal('sessionStorage', null);
    controls.onEdit?.({ ...edit, prompt: 'next' });
    expect(mocks.notice).toHaveBeenCalledTimes(2);
  });

  it.each(['other', null, 'first'])('checks the account of an unrecognized record with owner %s', async ownerAccountId => {
    const record = { id: 'h-model-1', ownerKind: 'unknown', ownerAccountId, prompt: 'original',
      hasAttachments: true, media: {}, rolloutAutoSend: true };
    mocks.readLandingHomeHandoff.mockResolvedValue(record);
    mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'claimed', record, canAutoSend: true });
    mocks.readHostedAccountSummary.mockResolvedValue({ state: 'signed-in', userId: 'studio-user', appUserId: 'first', activeWorkspace: { id: 'space' } });
    await act(async () => root.render(<HandoffHarness controls={{} as HandoffHarnessControls} applyPendingHandoff={vi.fn()} />));
    await flush();
    if (ownerAccountId === 'first') {
      expect(mocks.readHostedAccountSummary).toHaveBeenCalled();
      expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ autoSend: false, prompt: 'original' }));
    } else {
      expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
      expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
      expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
      expect(mocks.notice).toHaveBeenCalledExactlyOnceWith('Switch back to the original account and workspace to retrieve your prompt.');
    }
  });

  it.each([
    ['editor', 'restored', 'ok'], ['missing', 'failed', 'not_found'], ['expired', 'expired', 'expired'],
    ['first snapshot', 'failed', 'save_failed'],
    ['owner', 'failed', 'owner_mismatch'], ['conflict', 'conflict', 'kept_existing'], ['storage', 'failed', 'save_failed'],
    ['claim read', 'failed', 'read_failed'], ['claim', 'failed', 'save_failed'], ['read', 'failed', 'read_failed'], ['guest', 'failed', 'read_failed'],
    ['attachments', 'partial', 'attachments_skipped'], ['other', '', ''], ['consumed', '', ''], ['other owner', '', ''], ['legacy', '', ''],
  ])('reports the terminal state once without personal data for %s', async (scenario, result, reason_code) => {
    vi.useFakeTimers();
    const send = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', send);
    const id = crypto.randomUUID();
    const rollout = { flowId: 'landing-prompt-to-studio', operationRef: crypto.randomUUID(), variant: 'new',
      reason: 'included', revision: '00013', autoSend: scenario === 'attachments' };
    const record = { id, hasAttachments: scenario === 'attachments',
      media: {}, ownerKind: scenario === 'guest' ? 'guest' : 'authenticated', ownerAccountId: 'private-account',
      prompt: 'private-text', createdAt: Date.now(), rolloutAutoSend: rollout.autoSend };
    mocks.currentHref = 'https://example.test/studio/agent?home_handoff=' + id;
    safeSessionStorage()?.setItem(LANDING_HOME_HANDOFF_POINTER_KEY, JSON.stringify({ id, createdAt: Date.now() }));
    mocks.readLandingHomeHandoff.mockImplementation(async (_, observe) => {
      if (scenario === 'missing') return null;
      if (scenario === 'read') return 'unavailable';
      observe?.(scenario === 'legacy' ? undefined : rollout, scenario === 'other owner' ? 'another-tab' : undefined);
      return scenario === 'expired' ? 'expired' : record;
    });
    mocks.readHostedAccountSummary.mockResolvedValue(scenario === 'guest' ? { state: 'unavailable' } :
      { state: 'signed-in', userId: 'studio-user', appUserId: scenario.endsWith('owner') ? 'other' : 'private-account', activeWorkspace: { id: 'private-space' } });
    mocks.claimLandingHomeHandoff.mockResolvedValue({ record, canAutoSend: false, writeFailed: scenario === 'claim',
      status: scenario === 'other' ? 'claimed-by-other' : scenario === 'consumed' ? 'missing' :
        scenario.startsWith('claim') ? 'unavailable' :
        scenario === 'guest' ? 'unverified-guest' : 'claimed' });
    if (scenario === 'storage') vi.stubGlobal('sessionStorage', null);
    const controls = {} as HandoffHarnessControls;
    const edit = (prompt: string) => controls.onEdit?.({ requestId: id, prompt, occupied: true, busy: false, attachments: [] });
    if (scenario === 'conflict') mocks.readLandingHomeHandoff.mockImplementationOnce(async (_, observe) => {
      observe?.(rollout);
      edit('keep');
      return record;
    });
    await act(async () => root.render(<HandoffHarness controls={controls} applyPendingHandoff={vi.fn()} />));
    await flush();
    if (scenario === 'editor') expect(send).not.toHaveBeenCalled();
    if (scenario === 'first snapshot') {
      const storage = safeSessionStorage()!;
      const key = 'om:studio:landing-draft:v1';
      expect(JSON.parse(storage.getItem(key)!).payload.prompt).toBe(record.prompt);
      expect(send).not.toHaveBeenCalled();
      expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ autoSend: false }));
      vi.stubGlobal('sessionStorage', null);
      edit('changed');
      expect(mocks.notice).toHaveBeenCalledExactlyOnceWith('Your prompt was not saved. Copy it before leaving this page.');
      expect(send).toHaveBeenCalledTimes(1);
      vi.stubGlobal('sessionStorage', storage);
      edit('changed');
      expect(JSON.parse(storage.getItem(key)!).payload.prompt).toBe('changed');
    }
    edit(record.prompt);
    edit(record.prompt);
    await act(async () => controls.setEpoch(2));
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    await flush();
    expect(send).toHaveBeenCalledTimes(result ? 1 : 0);
    if (!result) return;
    const [path, options] = send.mock.calls[0];
    expect(path).toBe(apiUrl('flows/terminal'));
    expect(options).toMatchObject({ method: 'POST', keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer' });
    const empty = scenario === 'missing' || scenario === 'read';
    expect(JSON.parse(options.body)).toEqual({ flow_id: rollout.flowId, operation_ref: empty ? null : rollout.operationRef,
      variant: empty ? null : 'new', revision: empty ? null : rollout.revision, reason: empty ? null : rollout.reason,
      result, reason_code, auto_send: 'skipped' });
    expect(JSON.stringify(options)).not.toMatch(/private|secret|h-model|home_handoff/);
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
      const record = { id, ownerKind: 'guest', rolloutAutoSend: true, prompt: 'private', hasAttachments: true };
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

  it.each(['occupied', 'manual pick', 'late conflict', 'explicit', 'no source workspace', 'wrong source workspace', 'queued account', 'queued workspace', 'queued pending', 'queued expired', 'queued url', 'pointer', 'local', 'claim pending', 'claim mismatch', 'model pending', 'model mismatch'])('dispatches once after model selection for %s', async scenario => {
    mocks.cloud = scenario !== 'local';
    if (scenario === 'pointer') {
      mocks.currentHref = 'https://example.test/studio/agent';
      safeSessionStorage()?.setItem(LANDING_HOME_HANDOFF_POINTER_KEY, JSON.stringify({ id: 'h-model-1', createdAt: Date.now() }));
    }
    const record = {
      id: 'h-model-1',
      createdAt: Date.now(),
      ownerKind: 'authenticated' as const,
      ownerAccountId: 'app-user-1',
      ownerWorkspaceId: scenario === 'no source workspace' ? undefined : scenario === 'wrong source workspace' ? 'old' : 'workspace',
      rolloutAutoSend: true,
      prompt: '给我生成一个圣诞节礼物卡片',
      mode: 'media' as const,
      model: 'doubao-seedance-2-5-260628',
      media: {},
      hasAttachments: scenario === 'no source workspace',
    };

    mocks.readHostedAccountSummary.mockResolvedValue({
      state: 'signed-in', activeWorkspace: { id: 'workspace' },
      userId: 'studio-internal-id',
      appUserId: 'app-user-1',
    });
    const pending = scenario.endsWith('pending') && scenario !== 'queued pending';
    const mismatch = scenario.endsWith('mismatch');
    if (pending || mismatch) {
      const signedIn = { state: 'signed-in', userId: 'studio-internal-id', activeWorkspace: { id: 'workspace' }, appUserId: 'app-user-1' };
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
    const harness = { latestModel: '', pick: () => {} };
    if (scenario === 'manual pick' || scenario === 'late conflict') mocks.holdSuperAgentHandoff.mockImplementationOnce(() => {});

    function Harness({ epoch = 1 }) {
      const [selection, setSelection] = useState<AgentSelection>({
        engine: 'pilot',
        model: 'default',
        reasoning: 'default',
      });
      harness.latestModel = selection.model;
      harness.pick = () => setSelection(prev => ({ ...prev, model: 'chosen' }));
      const routedChatIdRef = useRef<string | null>(null);
      const landing = useLandingHomeHandoff({
        active: true,
        agents,
        agentsLoaded: true,
        chatId: null,
        cloudGuest: false,
        onExpired, onNotice: mocks.notice,
        cloudAccountEpoch: epoch,
        selection,
        routedChatIdRef,
        setSelection,
        markModelPicked,
        onChatIdChange,
        applyPendingHandoff,
      });
      if (scenario === 'occupied') {
        landing.onEditor({ prompt: 'mine', attachments: [], busy: false, occupied: true });
      }
      return null;
    }

    await act(async () => {
      root.render(<Harness />);
    });
    await flush(12);

    if (scenario === 'occupied') {
      expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
      expect(harness.latestModel).toBe('default');
      expect(markModelPicked).not.toHaveBeenCalled();
      return;
    }
    if (scenario === 'manual pick' || scenario === 'late conflict') {
      const entry = mocks.holdSuperAgentHandoff.mock.calls[0][0] as LandingEntry;
      const manual = scenario === 'manual pick';
      if (manual) await act(async () => harness.pick());
      expect(entry[landingCommit]!(!manual)).toBe(manual);
      await flush();
      expect(harness.latestModel).toBe(manual ? 'chosen' : 'default');
      expect(markModelPicked).not.toHaveBeenCalled();
      return;
    }
    if (scenario === 'wrong source workspace') {
      expect(mocks.claimLandingHomeHandoff).not.toHaveBeenCalled();
      expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
      expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
      expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
      expect(mocks.notice).toHaveBeenCalledWith('Switch back to the original account and workspace to retrieve your prompt.');
      return;
    }
    if (pending || mismatch) {
      expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
      expect(applyPendingHandoff).not.toHaveBeenCalled();
      expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
      if (mismatch) return;
      expect(mocks.replaceGameUrl).not.toHaveBeenCalled();
      mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'claimed', record, canAutoSend: false });
      await act(async () => { root.render(<Harness epoch={2} />); });
      await flush();
      expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ autoSend: false }));
      return;
    }
    expect(mocks.claimLandingHomeHandoff).toHaveBeenCalledTimes(1);
    expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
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
          userId: 'studio-internal-id', appUserId: scenario === 'queued account' ? 'other' : 'app-user-1',
          activeWorkspace: { id: scenario === 'queued workspace' ? 'other' : 'workspace' } });
      }
      expect(harness.latestModel).toBe('default');
      expect(markModelPicked).not.toHaveBeenCalled();
      await act(async () => { expect(await guard!()).toBe(scenario === 'explicit'); });
      expect(guard!.model()).toBe(scenario === 'explicit' ? record.model : undefined);
      expect(harness.latestModel).toBe(scenario === 'explicit' ? record.model : 'default');
      expect(await guard!()).toBe(false);
      expect(onExpired).toHaveBeenCalledTimes(scenario === 'queued expired' ? 1 : 0);
      vi.restoreAllMocks();
      if (scenario === 'queued url') {
        mocks.currentHref = href;
        await act(async () => { root.render(<Harness epoch={2} />); });
        await flush();
        expect(mocks.holdSuperAgentHandoff).toHaveBeenLastCalledWith(expect.objectContaining({ autoSend: false }));
        expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
        return;
      }
      if (scenario === 'queued pending') {
        expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
        return;
      }
    }
    if (!scenario.startsWith('queued')) {
      expect(harness.latestModel).toBe(record.model);
      expect(markModelPicked).toHaveBeenCalledTimes(1);
    }
    expect(dispatched.prompt).toBe(record.prompt);
    expect(dispatched.mode).toBe('media');
    expect(dispatched.contextTags).toContainEqual({
      kind: 'param',
      label: 'doubao-seedance-2-5-260628',
      source: 'explicit',
      optionKey: 'videoModelId',
    });
    expect(dispatched.attachments).toBeUndefined();
    if (scenario === 'queued account' || scenario === 'queued workspace') expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
    else expect(mocks.deleteLandingHomeHandoff).toHaveBeenCalledWith('h-model-1');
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

  it.each(['early', 'after', 'silent', 'guest', 'workspace', 'mode', 'offline', 'emptyAfter', 'noAccount', 'noWorkspace', 'reauthGuest', 'abort', 'read error', 'catalog', 'other engine', 'ambiguous', 'prefix', 'stale url', 'model expired'])('protects the claimed owner on %s recovery', async scenario => {
    const id = 'h-model-1';
    safeSessionStorage()?.setItem(LANDING_HOME_HANDOFF_POINTER_KEY, JSON.stringify({ id, createdAt: Date.now() }));
    if (scenario === 'mode') mocks.currentHref = 'https://example.test/agent?mode=game';
    const record = { id, ownerKind: scenario === 'prefix' ? 'authenticated' : 'guest', ownerAccountId: scenario === 'prefix' ? 'first' : null,
      ownerWorkspaceId: scenario === 'prefix' ? 'original' : undefined, rolloutAutoSend: true,
      prompt: 'original', media: {}, model: 'wanted' };
    if (scenario === 'stale url') mocks.currentHref = 'https://example.test/agent?home_handoff=missing';
    const onExpired = vi.fn();
    const start = Date.now();
    Object.assign(record, { createdAt: start });
    let account = 'first', workspace = 'original', reads = 0, claims = 0;
    let rejectRead!: (error: Error) => void;
    mocks.readHostedAccountSummary.mockImplementation(async () => {
      reads++;
      if (reads === 3 && scenario === 'model expired') vi.spyOn(Date, 'now').mockReturnValue(start + 900_000);
      if (reads === 2 && scenario === 'reauthGuest') return { state: 'reauth-required' };
      if (scenario === 'noAccount') return { state: 'signed-in', activeWorkspace: { id: workspace } };
      if (scenario === 'noWorkspace' || (scenario === 'emptyAfter' && reads >= 2)) return { state: 'signed-in', userId: 'studio-user', appUserId: account };
      if (scenario === 'offline' && reads >= 2) throw new Error('unavailable');
      if (reads === 3 && ['early', 'after', 'guest'].includes(scenario)) {
        return new Promise((_, reject) => { rejectRead = reject; });
      }
      return { state: 'signed-in', userId: 'studio-user', appUserId: account, activeWorkspace: { id: workspace } };
    });
    mocks.readLandingHomeHandoff.mockResolvedValue(record);
    mocks.claimLandingHomeHandoff.mockImplementation(async () => {
      if (scenario === 'workspace') workspace = 'another';
      if (scenario === 'silent') account = 'second';
      return { status: 'claimed', record, canAutoSend: ++claims === 1 };
    });
    if (scenario === 'stale url') mocks.readLandingHomeHandoff.mockResolvedValue(null);
    if (scenario === 'abort') mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'unavailable' });
    if (scenario === 'read error') mocks.readLandingHomeHandoff.mockResolvedValue('unavailable');
    const models = scenario === 'ambiguous' ? ['one/wanted', 'two:wanted'] : [scenario === 'prefix' ? 'one/wanted' : 'wanted'];
    const agents = [{ id: scenario === 'other engine' ? 'other' : 'pilot',
      models: models.map(id => ({ id, label: id })) }] as LocalAgent[];
    function Harness({ epoch }: { epoch: number }) {
      const [selection, setSelection] = useState<AgentSelection>({ engine: 'pilot', model: 'default', reasoning: 'default' });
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
          { userId: 'studio-user', appUserId: 'first', workspaceId: 'original' }, true);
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
        expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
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
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
        await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
        expect(reads).toBe(3);
        expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
      }
      if (['early', 'after', 'mode', 'other engine', 'ambiguous'].includes(scenario)) {
        expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ autoSend: false }));
      } else expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
      expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
      if (scenario === 'silent') expect(mocks.readHostedAccountSummary.mock.calls.every(args => args[1] === false)).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it.each(['prefill', 'queued', 'submitted'])('keeps late input during %s without clearing the user draft', async phase => {
    const record = { id: 'h-model-1', ownerKind: 'authenticated', ownerAccountId: 'first', prompt: 'incoming', ownerWorkspaceId: 'space',
      media: {}, rolloutAutoSend: phase !== 'prefill' };
    mocks.readLandingHomeHandoff.mockResolvedValue(record);
    mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'claimed', record, canAutoSend: true });
    mocks.readHostedAccountSummary.mockResolvedValue({ state: 'signed-in', userId: 'studio-user', appUserId: 'first', activeWorkspace: { id: 'space' } });
    mocks.holdSuperAgentHandoff.mockImplementationOnce(() => {});
    const controls = {} as HandoffHarnessControls;
    await act(async () => root.render(<HandoffHarness controls={controls} applyPendingHandoff={vi.fn()} />));
    await flush();
    const entry = mocks.holdSuperAgentHandoff.mock.calls[0][0] as LandingEntry;
    if (phase === 'queued') {
      controls.onEdit?.({ prompt: '', attachments: [], occupied: false, busy: false, hasLandingInput: () => true });
      expect(await landingSubmissionGuard(entry)!()).toBe(false);
    } else {
      if (phase === 'submitted') expect(await landingSubmissionGuard(entry)!()).toBe(true);
      expect(entry[landingCommit]!(true)).toBe(false);
    }
    expect(mocks.deleteLandingHomeHandoff).toHaveBeenCalledTimes(phase === 'submitted' ? 1 : 0);
    expect(mocks.notice).toHaveBeenCalledTimes(phase === 'submitted' ? 0 : 1);
    expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledTimes(1);
  });

  it.each(['text', 'file', 'reference', 'upload', 'account', 'model', 'queue', 'closed', 'fallback', 'legacy'])(
    'preserves user work at the landing boundary for %s', async scenario => {
      const id = 'conflict';
      const controls = {} as HandoffHarnessControls;
      const record = { id, ownerKind: 'authenticated', ownerAccountId: 'first', createdAt: Date.now(), ownerWorkspaceId: 'space',
        prompt: 'incoming', media: {}, rolloutAutoSend: scenario !== 'closed', model: scenario === 'model' ? 'waiting' : undefined };
      mocks.currentHref = 'https://example.test/agent?' + (scenario === 'legacy' ? 'prompt=legacy' : 'home_handoff=conflict&prompt=backup');
      const owner = { state: 'signed-in', userId: 'studio-user', appUserId: 'first', activeWorkspace: { id: 'space' } };
      const edit = () => controls.onEdit?.({ prompt: scenario === 'text' ? '   ' : '',
        attachments: scenario === 'file' ? [{ id: 'a', kind: 'file', title: 'file' }] : [],
        busy: scenario === 'upload', occupied: scenario !== 'upload' });
      mocks.readLandingHomeHandoff.mockImplementation(async () => {
        if (!['queue', 'account', 'model'].includes(scenario)) edit();
        return scenario === 'fallback' ? null : record;
      });
      mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'claimed', record, canAutoSend: true });
      mocks.readHostedAccountSummary.mockImplementation(async () => {
        if (scenario === 'account') edit();
        return owner;
      });
      await act(async () => { root.render(<HandoffHarness controls={controls} initialAgentsLoaded={scenario !== 'model'} applyPendingHandoff={vi.fn()} />); });
      await flush();
      if (scenario === 'model') {
        edit();
        await act(async () => { controls.setAgentsLoaded(true); });
        await flush();
      }
      if (scenario === 'legacy') {
        expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ prompt: 'legacy', autoSend: false }));
        expect(mocks.notice).not.toHaveBeenCalled();
        return;
      }
      if (scenario === 'queue') {
        const payload = mocks.holdSuperAgentHandoff.mock.calls[0][0];
        edit();
        expect(await landingSubmissionGuard(payload)!()).toBe(false);
      } else expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
      expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
      expect(mocks.notice).toHaveBeenCalledExactlyOnceWith('Your content was kept. The homepage prompt was not added. You can resubmit it from the homepage.');
      expect(mocks.currentHref).not.toContain('home_handoff');
    },
  );

  it('explains a missing landing draft without touching a normal visit', async () => {
    mocks.currentHref = 'https://example.test/agent?home_handoff=missing';
    mocks.readLandingHomeHandoff.mockResolvedValue(null);
    await act(async () => { root.render(<HandoffHarness controls={{} as HandoffHarnessControls} applyPendingHandoff={vi.fn()} />); });
    await flush();
    expect(mocks.notice).toHaveBeenCalledExactlyOnceWith('Your prompt was not found. Paste it here or resubmit it from the homepage.');
  });

  it.each(['text', 'files', 'other tab', 'reload', 'popup'])('explains a blocked guest transfer once for %s', async scenario => {
    const id = 'h-model-1';
    if (scenario !== 'other tab') safeSessionStorage()?.setItem(LANDING_HOME_HANDOFF_POINTER_KEY, JSON.stringify({ id, createdAt: Date.now() }));
    if (scenario === 'popup') vi.stubGlobal('opener', {});
    try {
      mocks.readLandingHomeHandoff.mockResolvedValue({ id, ownerKind: 'guest', prompt: 'private', rolloutAutoSend: true,
        hasAttachments: scenario !== 'text' });
      mocks.readHostedAccountSummary.mockResolvedValue({ state: 'signed-in', userId: 'studio-user', appUserId: 'later', activeWorkspace: { id: 'space' } });
      if (scenario === 'text' || scenario === 'files') mocks.readHostedAccountSummary.mockRejectedValueOnce(new Error('offline'));
      mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'unverified-guest' });
      const controls = {} as HandoffHarnessControls;
      await act(async () => { root.render(<HandoffHarness controls={controls} applyPendingHandoff={vi.fn()} />); });
      await flush();
      await act(async () => { controls.setEpoch(2); });
      await flush();
      const otherTab = scenario === 'other tab' || scenario === 'popup';
      expect(mocks.notice).toHaveBeenCalledExactlyOnceWith(otherTab ? 'Your prompt could not be transferred. Resubmit it from the homepage.'
        : 'We could not verify your account. Return to the homepage in this tab and resubmit. Add any attachments again.');
      expect(mocks.claimLandingHomeHandoff).toHaveBeenCalledTimes(scenario === 'reload' ? 1 : 0);
      expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
      expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
      expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  it.each(['partial same', 'partial switch', 'failed same', 'failed switch', 'failed workspace', 'failed logout', 'failed delayed logout', 'failed reload', 'failed unknown', 'failed return', 'failed exhaust', 'unavailable same', 'incomplete same', 'incomplete switch', 'cold login'])(
    'requires a continuous guest login before prefilling on %s', async scenario => {
      const id = 'h-model-1';
      safeSessionStorage()?.setItem(LANDING_HOME_HANDOFF_POINTER_KEY, JSON.stringify({ id, createdAt: Date.now() }));
      const delayed = scenario === 'failed delayed logout';
      const agents = delayed ? [{ id: 'pilot', models: [{ id: 'wanted', label: 'Wanted' }] }] as LocalAgent[] : [];
      const record = { id, createdAt: Date.now(), ownerKind: 'guest', ownerAccountId: null, rolloutAutoSend: true,
        prompt: 'original', model: delayed ? 'wanted' : undefined, hasAttachments: !delayed, media: {} };
      mocks.readLandingHomeHandoff.mockResolvedValue(record);
      mocks.claimLandingHomeHandoff.mockImplementation(async (_id, _tab, _owner, bindOnly) =>
        bindOnly ? { status: 'bound' } : { status: 'claimed', record, canAutoSend: true });
      const notice = vi.fn();
      const page = { userId: 'user-1', workspaceId: 'original' };
      setPrivateSwrIdentity(scenario === 'failed unknown' ? null : page);
      const account = { state: 'signed-in', userId: page.userId, appUserId: 'first', activeWorkspace: { id: 'original' } };
      if (scenario.startsWith('failed')) mocks.readHostedAccountSummary.mockRejectedValueOnce(new Error('offline'));
      if (delayed) mocks.readHostedAccountSummary.mockResolvedValueOnce(account).mockResolvedValueOnce(account)
        .mockResolvedValueOnce({ state: 'signed-out' });
      if (scenario === 'unavailable same') mocks.readHostedAccountSummary.mockResolvedValueOnce({ state: 'unavailable' });
      if (scenario.startsWith('incomplete')) mocks.readHostedAccountSummary.mockResolvedValueOnce({ state: 'signed-in', activeWorkspace: null });
      if (scenario.startsWith('partial')) mocks.readHostedAccountSummary.mockResolvedValueOnce({ ...account, activeWorkspace: null });
      if (scenario === 'cold login') mocks.readHostedAccountSummary.mockResolvedValueOnce({ state: 'signed-out' });
      mocks.readHostedAccountSummary.mockResolvedValue(scenario.endsWith('switch') ? { ...account, userId: 'user-2', appUserId: 'other' }
        : scenario === 'failed workspace' ? { ...account, activeWorkspace: { id: 'other' } }
        : scenario === 'failed exhaust' ? { state: 'unavailable' } : account);
      function Harness({ epoch }: { epoch: number }) {
        const [selection, setSelection] = useState<AgentSelection>({ engine: 'pilot', model: 'default', reasoning: 'default' });
        useLandingHomeHandoff({ active: true, onNotice: notice, agents, agentsLoaded: true, chatId: null, cloudGuest: false,
          cloudAccountEpoch: epoch, selection, setSelection, markModelPicked: vi.fn(), routedChatIdRef: useRef(null),
          onChatIdChange: vi.fn(), applyPendingHandoff: vi.fn() });
        return null;
      }
      const render = async (epoch: number) => { await act(async () => { root.render(<Harness key={scenario === 'failed reload' ? epoch : 1} epoch={epoch} />); }); await flush(); };
      await render(1);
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
      if (delayed) await render(3);
      if (scenario.startsWith('failed') && scenario !== 'failed same') {
        expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
        expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
        await vi.waitFor(() => expect(notice).toHaveBeenCalledWith(expect.stringContaining('verify your account')), { timeout: 3100 });
        return;
      }
      if (scenario.startsWith('incomplete') || scenario === 'partial switch') {
        expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
        expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
        if (scenario.startsWith('incomplete')) expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
        return;
      }
      expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
      expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ autoSend: false }));
    },
  );

  it('does not stall when agentsLoaded becomes true while readHostedAccountSummary is in flight', async () => {
    const record = {
      id: 'h-slow-agents',
      ownerKind: 'authenticated' as const,
      ownerAccountId: 'app-user-1', ownerWorkspaceId: 'workspace',
      rolloutAutoSend: true,
      prompt: '慢加载模型列表也要自动发',
      mode: 'website' as const,
      model: 'gpt-6.3-astra',
      media: {},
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
      ownerAccountId: 'app-user-2', ownerWorkspaceId: 'workspace',
      rolloutAutoSend: true,
      prompt: '账号晚到也要自动发',
      mode: 'website' as const,
      media: {},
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
    const record = {
      id: 'h-guest-other-tab',
      ownerKind: 'guest' as const,
      ownerAccountId: null,
      rolloutAutoSend: true,
      prompt: '游客在别的标签页不能偷看或上传',
      mode: 'website' as const,
      media: {},
      hasAttachments: true,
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

  it('only prefills an originating-tab guest handoff even when the claim and rollout allow sending', async () => {
    const record = {
      id: 'h-guest-same-workspace',
      ownerKind: 'guest' as const,
      ownerAccountId: null,
      rolloutAutoSend: true,
      prompt: '游客草稿仅在原工作区预填',
      mode: 'website' as const,
      media: {},
      hasAttachments: true,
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

    expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
    expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledTimes(1);
    const dispatched = mocks.holdSuperAgentHandoff.mock.calls[0]?.[0] as SuperAgentHandoffPayload;
    expect(dispatched.autoSend).toBe(false);
    expect(dispatched.attachments).toBeUndefined();
    expect(applyPendingHandoff).toHaveBeenCalledTimes(1);
  });

  it('aborts an in-flight guest handoff when the signed-in workspace changes during verification', async () => {
    const record = {
      id: 'h-guest-workspace-switch',
      ownerKind: 'guest' as const,
      ownerAccountId: null,
      rolloutAutoSend: true,
      prompt: '切换工作区后不能自动发送',
      mode: 'website' as const,
      media: {},
      hasAttachments: true,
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

    expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
    expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
    expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
    expect(applyPendingHandoff).not.toHaveBeenCalled();
  });

  it('preserves the draft after an inconclusive post-claim account read and dispatches on retry', async () => {
    const record = {
      id: 'h-inconclusive-account-read',
      ownerKind: 'authenticated' as const,
      ownerAccountId: 'app-user-1', ownerWorkspaceId: 'workspace-a',
      rolloutAutoSend: true,
      prompt: '账号复核暂时失败时保留草稿',
      mode: 'website' as const,
      media: {},
      hasAttachments: true,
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
    expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();

    await act(async () => { resolveThirdRead(account); });
    await flush(12);

    expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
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
      prompt: '',
      mode: 'website' as const,
      media: {},
    };
    mocks.currentHref = 'https://open-design.ai/studio/agent?home_handoff=h-claim-missing&prompt=fallback+prompt';
    mocks.readLandingHomeHandoff.mockResolvedValue(record);
    mocks.readHostedAccountSummary.mockResolvedValue({ state: 'signed-in', userId: 'studio-user', appUserId: 'first', activeWorkspace: { id: 'space' } });
    mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'missing' });
    mocks.deleteLandingHomeHandoff.mockResolvedValue(undefined);

    const applyPendingHandoff = vi.fn();
    await act(async () => {
      root.render(<HandoffHarness controls={{} as HandoffHarnessControls} applyPendingHandoff={applyPendingHandoff} />);
    });
    await flush(10);

    expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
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
      ownerAccountId: 'app-user-1', ownerWorkspaceId: 'workspace',
      rolloutAutoSend: false,
      prompt: '开关关闭时只预填不自动发',
      mode: 'website' as const,
      media: {},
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
      ownerAccountId: 'app-user-1', ownerWorkspaceId: 'workspace-a',
      rolloutAutoSend: true,
      prompt: '生成一段雪地电影镜头',
      mode: 'media' as const,
      model: 'doubao-seedance-2-5-260628',
      media: { ratio: '16:9', duration: '10s' },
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

  it.each(['read', 'claim', 'dispatch'])('reports expiry without submitting a stale handoff during %s', async stage => {
    const onExpired = vi.fn();
    const record = {
      id: 'h-expire-before-dispatch',
      createdAt: Date.now() - 16 * 60 * 1000,
      ownerKind: 'authenticated' as const,
      ownerAccountId: 'app-user-1', ownerWorkspaceId: 'workspace-a',
      rolloutAutoSend: true,
      prompt: '上传太久已过期不能再发',
      mode: 'website' as const,
      media: {},
      hasAttachments: true,
    };
    mocks.currentHref = 'https://open-design.ai/studio/agent?home_handoff=h-expire-before-dispatch&auto_send=1';
    mocks.readHostedAccountSummary.mockResolvedValue({
      state: 'signed-in',
      userId: 'studio-u1',
      appUserId: 'app-user-1',
      activeWorkspace: { id: 'workspace-a' },
    });
    mocks.readLandingHomeHandoff.mockResolvedValue(stage === 'read' ? 'expired' : record);
    mocks.claimLandingHomeHandoff.mockResolvedValue({ status: stage === 'claim' ? 'expired' : 'claimed', record, canAutoSend: true });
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
    expect(mocks.uploadSuperAgentFile).not.toHaveBeenCalled();
    expect(mocks.deleteLandingHomeHandoff).toHaveBeenCalledTimes(stage === 'dispatch' ? 1 : 0);
    expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
    expect(applyPendingHandoff).not.toHaveBeenCalled();
  });

  it('resolves provider-prefixed runtime models and carries the full ID on auto-send', async () => {
    const record = {
      id: 'h-provider-prefixed-model',
      createdAt: Date.now(),
      ownerKind: 'authenticated' as const,
      ownerAccountId: 'app-user-1', ownerWorkspaceId: 'workspace-a',
      rolloutAutoSend: true,
      prompt: 'Build a landing page with the selected cloud model',
      mode: 'website' as const,
      model: 'gpt-6.3-astra',
      media: {},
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

    expect(markModelPicked).not.toHaveBeenCalled();
    expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledTimes(1);
    const dispatched = mocks.holdSuperAgentHandoff.mock.calls[0]?.[0] as SuperAgentHandoffPayload;
    expect(dispatched.autoSend).toBe(true);
    const guard = landingSubmissionGuard(dispatched)!;
    await act(async () => { expect(await guard()).toBe(true); });
    expect(markModelPicked).toHaveBeenCalledTimes(1);
    expect(harness.selection.model).toBe('vela/gpt-6.3-astra');
    const { turn } = buildAutoSendTurnPayload({
      payload: dispatched,
      handoffAttachments: dispatched.attachments ?? [],
      reuse: null,
      selection: harness.selection,
      turnModel: guard.model()!,
      permissionMode: 'auto',
    });
    expect(turn.model).toBe('vela/gpt-6.3-astra');
    expect(applyPendingHandoff).toHaveBeenCalledTimes(1);
  });
});
