import { useEffect, useRef, useState } from 'react';
import { getPrivateStorageEpoch, isCurrentPrivateStorageEpoch, subscribePrivateStorageInvalidation } from '../motion/swrCache';
import { safeLocalStorage } from '../utils/safeStorage';
import { readScenarioAgentChat } from './scenarioClient';

export type AgentTask = { chatId: string; runId: string | null; state: 'idle' | 'running' | 'waiting' | 'failed' | 'cancelled' };
const KEY = 'om-studio-agent-task:';
const STATES = ['idle', 'running', 'waiting', 'failed', 'cancelled'];
const POLL_INTERVAL_MS = 4000;
const MAX_BACKOFF_MS = 30_000;
const MAX_TRANSIENT_ERRORS = 5;
const POST_IDLE_TAIL_DELAYS_MS = [8_000, 14_000, 22_000, 20_000] as const;

class PermanentTaskError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentTaskError';
  }
}

function isPermanentTaskError(error: unknown): boolean {
  if (error instanceof PermanentTaskError) return true;
  const status = (error as { status?: unknown } | null)?.status;
  return status === 404 || status === 410;
}

export function readAgentTask(runId: string | null | undefined): AgentTask | null {
  if (!runId) return null;
  const storage = safeLocalStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(KEY + runId);
    if (!raw) return null;
    const value = JSON.parse(raw);
    if (value && typeof value.chatId === 'string' && value.chatId.trim() && STATES.includes(value.state)
      && (!value.runId || value.runId === runId)) {
      return { chatId: value.chatId, runId, state: value.state };
    }
    storage.removeItem(KEY + runId);
  } catch {
    // fail-open: Treat invalid or unavailable storage as no association.
  }
  return null;
}

export function writeAgentTask(task: AgentTask): void {
  if (!task.runId) return;
  try {
    safeLocalStorage()?.setItem(KEY + task.runId, JSON.stringify(task));
  } catch {
    // fail-open: Persisting the task locator is optional when storage is full or restricted.
  }
}

export function isAgentTaskActive(task: AgentTask | null | undefined): boolean {
  return task?.state === 'running' || task?.state === 'waiting';
}

function removeAgentTask(runId: string): void {
  try {
    safeLocalStorage()?.removeItem(KEY + runId);
  } catch {
    // fail-open: Clearing a stale task locator is optional when storage is restricted.
  }
}

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && document.hidden;
}

function startVisibilityScheduledLoop(config: {
  run: (alive: () => boolean) => Promise<void>;
  getDelayMs: () => number | null;
  immediate: boolean;
  runOnVisible: boolean;
}): () => void {
  let cancelled = false;
  let inFlight = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const epoch = getPrivateStorageEpoch();
  const alive = () => !cancelled && isCurrentPrivateStorageEpoch(epoch);
  const clearTimer = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  const schedule = () => {
    clearTimer();
    if (!alive() || isDocumentHidden()) return;
    const delay = config.getDelayMs();
    if (delay === null) return;
    timer = setTimeout(() => void tick(), delay);
  };
  const tick = async () => {
    if (!alive() || inFlight || isDocumentHidden()) return;
    inFlight = true;
    try {
      await config.run(alive);
    } finally {
      inFlight = false;
      schedule();
    }
  };
  const onVisibilityChange = () => {
    if (!alive()) return;
    if (isDocumentHidden()) clearTimer();
    else if (config.runOnVisible && config.getDelayMs() !== null) {
      clearTimer();
      void tick();
    } else {
      schedule();
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  if (config.immediate) {
    if (!isDocumentHidden()) void tick();
  } else {
    schedule();
  }
  return () => {
    cancelled = true;
    clearTimer();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
  };
}

/** Cached task state is a locator, never evidence that generation is still running. */
export function useScenarioAgentTask(
  runId: string | null,
  refresh: (options?: { throwOnError?: boolean }) => Promise<void>,
  options?: { tailRefresh?: boolean },
) {
  const [task, setTask] = useState<AgentTask | null>(() => readAgentTask(runId));
  const [sync, setSync] = useState<'checking' | 'verified' | 'error'>('checking');
  const [attempt, setAttempt] = useState(0);
  const [tailRefreshSeq, setTailRefreshSeq] = useState(0);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const sawActiveChatRef = useRef(false);
  const tailRefreshEnabled = Boolean(options?.tailRefresh);
  const current = task?.runId === runId ? task : null;
  const chatId = current?.chatId;

  useEffect(() => {
    sawActiveChatRef.current = false;
    setTailRefreshSeq(0);
    setTask(readAgentTask(runId));
    setSync('checking');
  }, [runId]);

  useEffect(() => subscribePrivateStorageInvalidation(() => {
    sawActiveChatRef.current = false;
    setTailRefreshSeq(0);
    setTask(null);
    setSync('checking');
  }), []);

  useEffect(() => {
    if (!runId || !chatId) return;
    let stopped = false;
    let terminal = false;
    let transientErrors = 0;
    setSync('checking');
    return startVisibilityScheduledLoop({
      immediate: true,
      runOnVisible: true,
      getDelayMs: () => {
        if (stopped || terminal) return null;
        return transientErrors <= 0
          ? POLL_INTERVAL_MS
          : Math.min(POLL_INTERVAL_MS * (2 ** Math.min(transientErrors - 1, 3)), MAX_BACKOFF_MS);
      },
      run: async active => {
        if (stopped || terminal) return;
        try {
          const { conversation } = await readScenarioAgentChat(chatId);
          if (!active()) return;
          if (conversation.id !== chatId || !STATES.includes(conversation.state)) {
            throw new PermanentTaskError('Invalid task snapshot');
          }
          const messages = conversation.messages ?? [];
          const hasBoundWorkflow = messages.some(message => message.attachments?.some(item => item.kind === 'workflow' && item.runId));
          if (hasBoundWorkflow && !messages.some(message => message.attachments?.some(item => item.kind === 'workflow' && item.runId === runId))) {
            throw new PermanentTaskError('Workflow task association mismatch');
          }
          const next = { chatId, runId, state: conversation.state };
          writeAgentTask(next);
          setTask(next);
          terminal = next.state !== 'running' && next.state !== 'waiting';
          if (!terminal) sawActiveChatRef.current = true;
          // A finished conversation is not a finished kit: only workflow outputs establish delivery.
          await refreshRef.current({ throwOnError: true });
          if (!active()) return;
          transientErrors = 0;
          setSync('verified');
          if (next.state === 'idle' && sawActiveChatRef.current) {
            sawActiveChatRef.current = false;
            setTailRefreshSeq(value => value + 1);
          }
        } catch (error) {
          if (!active()) return;
          setSync('error');
          if (isPermanentTaskError(error)) {
            removeAgentTask(runId);
            setTask(null);
            stopped = true;
          } else if (!terminal) {
            transientErrors += 1;
            if (transientErrors >= MAX_TRANSIENT_ERRORS) stopped = true;
          }
        }
      },
    });
  }, [runId, chatId, attempt]);

  useEffect(() => {
    if (!runId || tailRefreshSeq === 0 || !tailRefreshEnabled) return;
    let index = 0;
    return startVisibilityScheduledLoop({
      immediate: false,
      runOnVisible: false,
      getDelayMs: () => (index < POST_IDLE_TAIL_DELAYS_MS.length ? POST_IDLE_TAIL_DELAYS_MS[index] : null),
      run: async () => {
        if (index >= POST_IDLE_TAIL_DELAYS_MS.length) return;
        index += 1;
        try {
          await refreshRef.current({ throwOnError: false });
        } catch {
          // fail-open: Bounded tail refresh surfaces late-indexed outputs opportunistically.
        }
      },
    });
  }, [runId, tailRefreshSeq, tailRefreshEnabled]);

  return {
    task: current,
    sync,
    working: sync === 'verified' && (current?.state === 'running' || current?.state === 'waiting'),
    pending: Boolean(current && sync !== 'verified'),
    retry: () => setAttempt(value => value + 1),
    start: (next: AgentTask) => {
      sawActiveChatRef.current = next.state === 'running' || next.state === 'waiting';
      writeAgentTask(next);
      setSync('checking');
      setTask(next);
    },
  };
}
