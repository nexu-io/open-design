import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentTaskSummary } from '@shared/types';
import { api } from '@/api/client';

const STORAGE_KEY = 'opentv.agent.readTurnIds.v1';

function readStoredMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function key(task: AgentTaskSummary) {
  return `${task.projectId}:${task.id}`;
}

function cachedTurn(task: AgentTaskSummary, cache: Record<string, string>) {
  // Older clients keyed the cache only by session ID.
  return cache[key(task)] ?? cache[task.id];
}

export function useReadTaskResults(tasks: AgentTaskSummary[]) {
  const synced = useRef(new Map<string, string>());
  const [stored, setStored] = useState(readStoredMap);
  // A different tab can replace browser storage without knowing any of our disk receipts.
  const [confirmed, setConfirmed] = useState<Record<string, string>>({});

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        setStored(readStoredMap());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const markRead = useCallback((task: AgentTaskSummary) => {
    const { projectId, id, lastTurnId: turn, state } = task;
    if (!turn || state === 'running' || state === 'waiting' || task.readTurnId === turn) return;
    const session = key(task);
    if (synced.current.get(session) === turn) return;
    synced.current.set(session, turn);
    const retry = () => {
      if (synced.current.get(session) === turn) synced.current.delete(session);
    };
    void api.markAgentSessionRead(projectId, id, turn).then(({ ok }) => {
      if (!ok) return retry();
      if (synced.current.get(session) !== turn) return;
      setConfirmed(prev => ({ ...prev, [session]: turn }));
      const next = { ...readStoredMap(), [session]: turn };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // The server receipt is sufficient when browser storage is unavailable.
      }
    }, retry);
  }, []);

  useEffect(() => {
    // Remember disk receipts across metadata-only session updates from the live stream.
    const receipts: Record<string, string> = {};
    // Migrate only visible, matching turns. Never infer that an unknown result was read.
    for (const task of tasks) {
      if (!task.lastTurnId || confirmed[key(task)] === task.lastTurnId) continue;
      if (task.readTurnId === task.lastTurnId) receipts[key(task)] = task.lastTurnId;
      else if (cachedTurn(task, stored) === task.lastTurnId) markRead(task);
    }
    if (Object.keys(receipts).length) setConfirmed(prev => ({ ...prev, ...receipts }));
  }, [tasks, stored, confirmed, markRead]);

  const isUnread = useCallback(
    (task: AgentTaskSummary) => Boolean(task.lastTurnId && task.state !== 'running' &&
      task.readTurnId !== task.lastTurnId && confirmed[key(task)] !== task.lastTurnId &&
      cachedTurn(task, stored) !== task.lastTurnId),
    [stored, confirmed],
  );

  return { markRead, isUnread };
}
