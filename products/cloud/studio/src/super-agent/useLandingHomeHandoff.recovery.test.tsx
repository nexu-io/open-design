// @vitest-environment happy-dom
import { HandoffHarness, mocks, root } from './useLandingHomeHandoff.testSetup';
import type { LocalAgent } from '../../../shared/local-agents';
import type { AgentSelection } from './ConversationStream';
import { act, useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { safeSessionStorage } from '../utils/safeStorage';
import { flush, type HandoffHarnessControls } from './landingHandoff.testHarness';
import { landingSubmissionGuard, useLandingHomeHandoff } from './useLandingHomeHandoff';

describe('useLandingHomeHandoff', () => {
  it.each(['back_forward', 'page cache', 'popstate', 'login redirect', 'in-place login', 'signed-out', 'reauth-required', 'queued restore'])(
    'allows a late model on the uninterrupted first visit but only prefills after %s', async scenario => {
      const workspace = crypto.randomUUID();
      const account = { state: 'signed-in', userId: 'user', appUserId: 'first', activeWorkspace: { id: workspace } };
      const record = { id: 'h-model-1', createdAt: Date.now(), ownerKind: 'authenticated', ownerAccountId: 'first',
        ownerWorkspaceId: workspace, rolloutAutoSend: true, prompt: 'Keep this text', model: 'default', media: {} };
      const navigation = vi.spyOn(performance, 'getEntriesByType');
      const navigate = (type: NavigationTimingType) => navigation.mockReturnValue([{ type } as PerformanceNavigationTiming]);
      navigate('navigate');
      mocks.readLandingHomeHandoff.mockResolvedValue(record);
      mocks.claimLandingHomeHandoff.mockImplementation(async (_, _tab, _owner, bindOnly) =>
        bindOnly ? { status: 'bound' } : { status: 'claimed', record, canAutoSend: true });
      mocks.readHostedAccountSummary.mockResolvedValue(account);
      const agents: LocalAgent[] = [{ id: 'pilot', label: 'Pilot', icon: 'codex', installed: true, auth: 'signed-in',
        models: [{ id: 'default', label: 'Default' }] }];
      function Harness({ ready, guest }: { ready: boolean; guest: boolean }) {
        const [selection, setSelection] = useState<AgentSelection>({ engine: 'pilot', model: 'default', reasoning: 'default' });
        useLandingHomeHandoff({ active: true, agents, agentsLoaded: ready, chatId: null, cloudGuest: guest,
          cloudAccountEpoch: guest ? 2 : 1, selection, setSelection, markModelPicked: vi.fn(), routedChatIdRef: useRef(null),
          onChatIdChange: vi.fn(), applyPendingHandoff: vi.fn() });
        return null;
      }
      const render = async (key: number, ready: boolean, guest = false) => {
        await act(async () => root.render(<Harness key={key} ready={ready} guest={guest} />));
        await flush();
      };
      const listen = vi.spyOn(window, 'addEventListener');
      const lifecycle = (event: Event) => {
        const handler = listen.mock.calls.findLast(([name]) => name === event.type)?.[1];
        if (typeof handler === 'function') handler.call(window, event);
      };

      // First prove a late catalog alone still permits exactly one submission.
      await render(1, false);
      expect(mocks.claimLandingHomeHandoff).toHaveBeenCalledWith(record.id, expect.any(String), expect.any(Object), true);
      expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
      lifecycle(Object.assign(new Event('pageshow'), { persisted: false }));
      await render(1, true);
      const first = mocks.holdSuperAgentHandoff.mock.calls[0][0];
      expect(first).toMatchObject({ autoSend: true, prompt: record.prompt });
      const submit = landingSubmissionGuard(first)!;
      if (scenario === 'queued restore') {
        lifecycle(Object.assign(new Event('pagehide'), { persisted: true }));
        await act(async () => { expect(await submit()).toBe(false); });
        await flush();
        expect(mocks.holdSuperAgentHandoff).toHaveBeenLastCalledWith(expect.objectContaining({ autoSend: false, prompt: record.prompt }));
        return;
      }
      expect(await submit()).toBe(true);
      expect(await submit()).toBe(false);
      expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledTimes(1);

      safeSessionStorage()?.clear();
      mocks.holdSuperAgentHandoff.mockClear();
      mocks.claimLandingHomeHandoff.mockClear();
      mocks.currentHref = 'https://example.test/agent?home_handoff=' + record.id;
      if (scenario === 'signed-out' || scenario === 'reauth-required') {
        mocks.readHostedAccountSummary.mockResolvedValueOnce({ state: scenario });
      }
      await render(2, false, scenario === 'login redirect');
      expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
      if (scenario === 'back_forward') {
        expect(mocks.claimLandingHomeHandoff).toHaveBeenCalledExactlyOnceWith(record.id, expect.any(String), expect.any(Object), true);
        navigate('back_forward');
      }
      if (scenario === 'page cache') lifecycle(Object.assign(new Event('pageshow'), { persisted: true }));
      if (scenario === 'popstate') lifecycle(new PopStateEvent('popstate'));
      if (scenario === 'in-place login') await render(2, false, true);
      await render(['back_forward', 'login redirect'].includes(scenario) ? 3 : 2, true);
      expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        prompt: record.prompt, autoSend: false,
      }));
    },
  );

  it.each(['prefill', 'edited', 'retyped', 'cleared', 'sent', 'queued', 'sending', 'confirmed', 'different user',
    'different workspace', 'logout', 'unknown', 'disabled', 'corrupt', 'reload before claim', 'legacy'])(
    'restores only a verified, unsent manual draft on %s', async scenario => {
      const id = 'restore';
      const prompt = '  '+ '中'.repeat(7990) + '\n😀&%+  ';
      const auto = ['queued', 'sending', 'confirmed', 'disabled', 'corrupt', 'reload before claim'].includes(scenario);
      const record = { id, createdAt: Date.now(), ownerKind: 'authenticated', ownerAccountId: 'first', ownerWorkspaceId: 'space',
        rolloutAutoSend: auto, prompt, media: {} };
      const account = { state: 'signed-in', userId: 'studio-user', appUserId: 'first', activeWorkspace: { id: 'space' } };
      const storage = safeSessionStorage()!;
      const key = 'om:studio:landing-draft:v1';
      mocks.currentHref = 'https://example.test/agent?home_handoff=restore';
      mocks.readLandingHomeHandoff.mockResolvedValue(record);
      mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'claimed', record, canAutoSend: true });
      mocks.readHostedAccountSummary.mockResolvedValue(account);
      if (scenario === 'disabled') vi.stubGlobal('sessionStorage', null);
      if (scenario === 'corrupt') vi.stubGlobal('sessionStorage', { setItem: vi.fn(), getItem: () => 'not the draft', removeItem: vi.fn() });
      if (scenario === 'reload before claim') vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: 'reload' } as PerformanceNavigationTiming]);
      const controls = {} as HandoffHarnessControls;
      const render = async (key: number) => {
        await act(async () => { root.render(<HandoffHarness key={key} controls={controls} applyPendingHandoff={vi.fn()} />); });
        await flush();
      };
      await render(1);
      const payload = mocks.holdSuperAgentHandoff.mock.calls[0]?.[0];
      if (scenario === 'disabled' || scenario === 'corrupt') {
        expect(payload).toMatchObject({ prompt, autoSend: false });
        expect(mocks.notice).toHaveBeenCalledWith('Your prompt was not saved. Copy it before leaving this page.');
        expect(mocks.deleteLandingHomeHandoff).not.toHaveBeenCalled();
        expect(mocks.currentHref).toContain('home_handoff');
        return;
      }
      expect(payload).toMatchObject({ prompt, autoSend: auto && scenario !== 'reload before claim' });
      expect(JSON.parse(storage.getItem(key) ?? 'null')).toMatchObject({ payload: { prompt, autoSend: false } });
      if (scenario === 'sending' || scenario === 'confirmed') expect(await landingSubmissionGuard(payload)!()).toBe(true);
      if (scenario === 'confirmed' || scenario === 'sent') await controls.onSent?.(id);
      if (scenario === 'retyped') controls.onEdit?.({ requestId: id, prompt: '', attachments: [], busy: false, occupied: false });
      if (['edited', 'retyped', 'cleared'].includes(scenario)) controls.onEdit?.({ requestId: id, prompt: scenario !== 'cleared' ? ' edited ' : '',
        attachments: [], busy: false, occupied: scenario === 'edited' });
      if (scenario === 'different user') mocks.readHostedAccountSummary.mockResolvedValue({ ...account, appUserId: 'other' });
      if (scenario === 'different workspace') mocks.readHostedAccountSummary.mockResolvedValue({ ...account, activeWorkspace: { id: 'other' } });
      if (scenario === 'logout') mocks.readHostedAccountSummary.mockResolvedValue({ state: 'signed-out' });
      if (scenario === 'unknown') mocks.readHostedAccountSummary.mockResolvedValue({ state: 'unavailable' });
      if (scenario === 'legacy') mocks.currentHref += '?prompt=legacy';
      if (scenario === 'queued') mocks.claimLandingHomeHandoff.mockResolvedValue({ status: 'claimed', record, canAutoSend: false });
      mocks.holdSuperAgentHandoff.mockClear();
      await render(2);
      if (scenario === 'legacy') expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ prompt: 'legacy' }));
      else if (['cleared', 'retyped', 'sent', 'confirmed', 'different user', 'different workspace', 'logout', 'unknown'].includes(scenario)) {
        expect(mocks.holdSuperAgentHandoff).not.toHaveBeenCalled();
        expect(storage.getItem(key) !== null).toBe(scenario === 'unknown');
      } else expect(mocks.holdSuperAgentHandoff).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        prompt: scenario === 'edited' ? ' edited ' : prompt, autoSend: false,
      }));
    },
  );
});
