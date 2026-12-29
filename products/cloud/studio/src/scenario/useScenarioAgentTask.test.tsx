// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { safeLocalStorage } from '../utils/safeStorage';
import { readScenarioAgentChat } from './scenarioClient';
import { readAgentTask, useScenarioAgentTask } from './useScenarioAgentTask';

vi.mock('./scenarioClient', () => ({ readScenarioAgentChat: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLDivElement;
let snapshot: ReturnType<typeof useScenarioAgentTask>;
let runId: string | null;
let tailRefresh = false;
const refresh = vi.fn(async () => {});
function Probe({ onSnapshot }: { onSnapshot: (value: ReturnType<typeof useScenarioAgentTask>) => void }) {
  onSnapshot(useScenarioAgentTask(runId, refresh, { tailRefresh }));
  return null;
}
async function render() {
  await act(async () => {
    root.render(<Probe onSnapshot={value => { snapshot = value; }} />);
  });
}
function response(state: 'idle' | 'running' | 'waiting' | 'failed' | 'cancelled', id = 'chat-a') {
  return { conversation: { id, state } } as Awaited<ReturnType<typeof readScenarioAgentChat>>;
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(readScenarioAgentChat).mockReset();
  refresh.mockClear();
  safeLocalStorage()?.clear();
  runId = 'run-a';
  tailRefresh = false;
  safeLocalStorage()?.setItem('om-studio-agent-task:run-a', JSON.stringify({ chatId: 'chat-a', runId, state: 'running' }));
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
  safeLocalStorage()?.clear();
});
describe('workflow task reconciliation', () => {
  it.each(['cancelled', 'failed', 'idle'] as const)('reconciles a restored running task to %s and refreshes saved outputs', async state => {
    vi.mocked(readScenarioAgentChat).mockResolvedValue(response(state));
    await render();
    expect(readScenarioAgentChat).toHaveBeenCalledWith('chat-a');
    expect(snapshot.task?.state).toBe(state);
    expect(snapshot.working).toBe(false);
    expect(snapshot.sync).toBe('verified');
    expect(readAgentTask(runId)?.state).toBe(state);
    expect(refresh).toHaveBeenCalledOnce();
    await act(async () => { await vi.advanceTimersByTimeAsync(12000); });
    expect(readScenarioAgentChat).toHaveBeenCalledOnce();
  });
  it('polls running and approval states until cancellation without overlapping requests', async () => {
    vi.mocked(readScenarioAgentChat).mockResolvedValueOnce(response('running')).mockResolvedValueOnce(response('waiting')).mockResolvedValueOnce(response('cancelled'));
    await render();
    expect(snapshot.working).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(snapshot.task?.state).toBe('waiting');
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(snapshot.working).toBe(false);
    expect(refresh).toHaveBeenCalledTimes(3);
  });
  it('does not present cached running state as live while checking or after a read error, and retries', async () => {
    vi.mocked(readScenarioAgentChat).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(response('cancelled'));
    await render();
    expect(snapshot.sync).toBe('error');
    expect(snapshot.working).toBe(false);
    expect(snapshot.pending).toBe(true);
    await act(async () => { snapshot.retry(); });
    expect(snapshot.task?.state).toBe('cancelled');
    expect(snapshot.pending).toBe(false);
  });
  it('keeps a workflow read failure visible even when the chat ended', async () => {
    vi.mocked(readScenarioAgentChat).mockResolvedValue(response('idle'));
    refresh.mockRejectedValueOnce(new Error('workflow unavailable'));
    await render();
    expect(snapshot.sync).toBe('error');
    expect(snapshot.working).toBe(false);
  });
  it('ignores a late response after switching workflows', async () => {
    let complete!: (value: Awaited<ReturnType<typeof readScenarioAgentChat>>) => void;
    vi.mocked(readScenarioAgentChat).mockReturnValue(new Promise(resolve => { complete = resolve; }));
    await render();
    expect(snapshot.sync).toBe('checking');
    expect(snapshot.working).toBe(false);
    runId = 'run-b';
    await render();
    await act(async () => { complete(response('running')); });
    expect(snapshot.task).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });
  it('rejects a mismatched persisted run association', () => {
    safeLocalStorage()?.setItem('om-studio-agent-task:run-a', JSON.stringify({ chatId: 'chat-b', runId: 'run-b', state: 'running' }));
    expect(readAgentTask('run-a')).toBeNull();
  });
  it('does not refresh or accept task state when the server binds the conversation to another run', async () => {
    vi.mocked(readScenarioAgentChat).mockResolvedValue({ conversation: { id: 'chat-a', state: 'running', messages: [{ role: 'user', attachments: [{ kind: 'workflow', id: 'black-friday', title: 'Other workflow', runId: '11111111-1111-4111-8111-111111111111' }] }] } } as Awaited<ReturnType<typeof readScenarioAgentChat>>);
    await render();
    expect(snapshot.sync).toBe('error');
    expect(snapshot.working).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
    expect(readAgentTask(runId)).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(20000); });
    expect(readScenarioAgentChat).toHaveBeenCalledOnce();
  });

  it('stops polling and clears the stale task locator on permanent 404 responses', async () => {
    vi.mocked(readScenarioAgentChat).mockRejectedValue(Object.assign(new Error('HTTP_404'), { status: 404 }));
    await render();
    expect(snapshot.sync).toBe('error');
    expect(snapshot.task).toBeNull();
    expect(snapshot.pending).toBe(false);
    expect(readAgentTask(runId)).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(20000); });
    expect(readScenarioAgentChat).toHaveBeenCalledOnce();
  });

  it('preserves terminal chat state without looping when final workflow refresh fails', async () => {
    vi.mocked(readScenarioAgentChat).mockResolvedValue(response('idle'));
    refresh.mockRejectedValueOnce(new Error('workflow unavailable'));
    await render();
    expect(snapshot.sync).toBe('error');
    expect(snapshot.task?.state).toBe('idle');
    await act(async () => { await vi.advanceTimersByTimeAsync(20000); });
    expect(readScenarioAgentChat).toHaveBeenCalledOnce();
  });

  it('pauses polling while hidden and resumes when the document becomes visible', async () => {
    const originalHidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
    let hiddenValue = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hiddenValue });
    const listeners: Array<() => void> = [];
    const addSpy = vi.spyOn(document, 'addEventListener').mockImplementation((type, listener) => {
      if (type === 'visibilitychange' && typeof listener === 'function') {
        listeners.push(() => listener(new Event('visibilitychange')));
      }
    });
    const emitVisibility = () => { for (const fn of listeners) fn(); };
    try {
      vi.mocked(readScenarioAgentChat).mockResolvedValue(response('running'));
      await render();
      expect(readScenarioAgentChat).toHaveBeenCalledTimes(1);
      hiddenValue = true;
      emitVisibility();
      await act(async () => { await vi.advanceTimersByTimeAsync(20000); });
      expect(readScenarioAgentChat).toHaveBeenCalledTimes(1);
      hiddenValue = false;
      await act(async () => { emitVisibility(); });
      expect(readScenarioAgentChat).toHaveBeenCalledTimes(2);
    } finally {
      addSpy.mockRestore();
      if (originalHidden) Object.defineProperty(Document.prototype, 'hidden', originalHidden);
      else delete (document as { hidden?: boolean }).hidden;
    }
  });

  it('stops automatic polling after bounded consecutive transient failures', async () => {
    vi.mocked(readScenarioAgentChat).mockRejectedValue(new Error('temporary network outage'));
    await render();
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(readScenarioAgentChat).toHaveBeenCalledTimes(5);
  });

  it('runs bounded post-idle tail refreshes for pending slow videos and cancels once outputs arrive', async () => {
    tailRefresh = true;
    vi.mocked(readScenarioAgentChat)
      .mockResolvedValueOnce(response('running'))
      .mockResolvedValueOnce(response('idle'));
    await render();
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(snapshot.task?.state).toBe('idle');
    expect(refresh).toHaveBeenCalledTimes(2);
    // First tail refresh at +8s surfaces late-indexed outputs without re-polling the chat endpoint.
    await act(async () => { await vi.advanceTimersByTimeAsync(8000); });
    expect(refresh).toHaveBeenCalledTimes(3);
    expect(readScenarioAgentChat).toHaveBeenCalledTimes(2);
    // Once the video output lands (tailRefresh -> false), remaining tail refreshes cancel immediately.
    tailRefresh = false;
    await render();
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it('does not trigger post-idle tail refreshes when a restored task is already idle', async () => {
    tailRefresh = true;
    vi.mocked(readScenarioAgentChat).mockResolvedValue(response('idle'));
    await render();
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(70_000); });
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
