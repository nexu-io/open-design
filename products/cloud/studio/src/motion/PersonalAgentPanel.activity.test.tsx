// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as taskContext from '../contexts/AgentTasksContext';
import { makeSnapshot } from './personalAgentFixtures';
import { I18nProvider } from '../i18n/I18n';
import { jsonResponse } from './personalAgent.test-utils';
import { PersonalAgentPanel, preloadPersonalAgentDrawer } from './PersonalAgentPanel';
import { clearPrivateSwrCache } from './swrCache';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() => preloadPersonalAgentDrawer());
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  vi.useRealTimers();
  act(() => root.unmount());
  container.remove();
  clearPrivateSwrCache();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Odi sidebar and activity updates', () => {
  it.each([-1, 1])('compares the Odi ISO timestamp to sidebar milliseconds (offset %i)', async offset => {
    const snapshot = makeSnapshot();
    const session = snapshot.sessions[0]!;
    const refresh = vi.fn();
    const chat = { id: session.chatId, state: 'idle', updatedAt: Date.parse(session.updatedAt) + offset };
    vi.spyOn(taskContext, 'useOptionalAgentTasks').mockReturnValue({
      conversations: [chat], refresh,
    } as unknown as taskContext.AgentTasksContextValue);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(snapshot)));
    await act(async () => {
      root.render(<I18nProvider initialLocale="en"><PersonalAgentPanel channels={[]} /></I18nProvider>);
    });
    expect(refresh).toHaveBeenCalledTimes(offset < 0 ? 1 : 0);
  });

  it('refreshes the sidebar once when a channel task appears during an Odi poll', async () => {
    vi.useFakeTimers();
    const snapshot = makeSnapshot();
    const session = snapshot.sessions.pop()!;
    snapshot.activities = [];
    const refresh = vi.fn();
    vi.spyOn(taskContext, 'useOptionalAgentTasks').mockReturnValue({
      conversations: [], refresh,
    } as unknown as taskContext.AgentTasksContextValue);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(snapshot)));
    await act(async () => {
      root.render(<I18nProvider initialLocale="en"><PersonalAgentPanel channels={[]} /></I18nProvider>);
    });
    expect(refresh).not.toHaveBeenCalled();
    snapshot.sessions.push(session);
    await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
    expect(refresh).toHaveBeenCalledWith({ fresh: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(refresh).toHaveBeenCalledTimes(1);
    session.state = 'failed';
    session.pendingApprovalCount = 0;
    await act(async () => { await vi.advanceTimersByTimeAsync(2_500); });
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['running', 'In progress'], ['waiting', 'Awaiting your input'], ['failed', 'Failed'], ['cancelled', 'Cancelled'],
  ] as const)('shows the newest Feishu session first when its activity is stale (%s)', async (state, label) => {
    const snapshot = makeSnapshot();
    const session = snapshot.sessions[0]!;
    Object.assign(session, { title: 'Odi TikTok', state, pendingApprovalCount: 0, updatedAt: '2026-12-29T12:00:00Z' });
    const activity = snapshot.activities[0]!;
    Object.assign(activity, { platform: 'feishu', status: 'completed', updatedAt: '2026-12-27T12:00:00Z' });
    snapshot.activities.push(
      { ...activity, id: 'other', chatId: 'other', title: 'Other task', updatedAt: '2026-12-28T12:00:00Z' },
      { ...activity, id: 'earlier', title: 'Earlier turn', updatedAt: '2026-12-26T12:00:00Z' },
    );
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(snapshot)));
    await act(async () => {
      root.render(<I18nProvider initialLocale="en"><PersonalAgentPanel channels={[]} /></I18nProvider>);
    });
    await act(async () => container.querySelector<HTMLButtonElement>('.om-pa-drawer-trigger-wrap button')!.click());
    const rows = container.querySelectorAll('.om-pa-activity-row');
    expect(rows).toHaveLength(3);
    expect(rows[0]?.querySelector('.om-pa-activity-title')?.textContent).toBe('Odi TikTok');
    expect(rows[0]?.querySelector('.om-pa-activity-status-label')?.textContent).toBe(label);
    expect(rows[2]?.querySelector('.om-pa-activity-status-label')?.textContent).toBe('Completed');
  });
});
