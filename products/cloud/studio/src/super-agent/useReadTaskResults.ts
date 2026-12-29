import { useEffect, useMemo, useRef, useState } from 'react';
import { readStorage, storageKeys, subscribeStorage, writeStorage } from '../gameHostBoundary/storage';
import { summarizeSuperAgentChatResultVersion } from '../../../shared/super-agent-shell';
import type { SuperAgentChat, SuperAgentChatSummary } from '../../../shared/super-agent';

import { READ_TASK_RESULT_PREFIX as STORAGE_PREFIX } from '../motion/privateAccountStorage';
import { getPrivateStorageEpoch, getPrivateSwrIdentity, isCurrentPrivateStorageEpoch, subscribePrivateStorageInvalidation } from '../motion/swrCache';
import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';

type ResultVersion = Pick<SuperAgentChatSummary, 'state' | 'messageCount' | 'lastTurnId' | 'updatedAt'>;

function hasResult({ state, messageCount }: ResultVersion): boolean {
  return state === 'idle' && messageCount > 0;
}

function sameResult(read: ResultVersion | undefined, result: ResultVersion): boolean {
  if (!read || read.state !== result.state) return false;
  return read.lastTurnId && result.lastTurnId
    ? read.lastTurnId === result.lastTurnId
    : read.messageCount === result.messageCount;
}

function parseResult(value: string | null): ResultVersion | undefined {
  if (!value) return undefined;
  try {
    const result = JSON.parse(value) as ResultVersion | null;
    if (result && hasResult(result) && Number.isInteger(result.messageCount) && Number.isFinite(result.updatedAt)) {
      return result;
    }
  } catch { /* Ignore unreadable browser data. */ }
}

function restoreReadResults(): Map<string, ResultVersion> {
  const results = new Map<string, ResultVersion>();
  try {
    for (const key of storageKeys('local', STORAGE_PREFIX)) {
      const result = parseResult(readStorage('local', key));
      if (result) results.set(key.slice(STORAGE_PREFIX.length), result);
    }
  } catch { /* Reading still works in memory when storage is unavailable. */ }
  return results;
}

export function useReadTaskResults(viewedChat: SuperAgentChat | null): (item: SuperAgentChatSummary) => boolean {
  const [readResults, setReadResults] = useState(restoreReadResults);
  const [visible, setVisible] = useState(() => !document.hidden);
  const currentChat = useRef(viewedChat?.id);
  currentChat.current = viewedChat?.id;
  const blockedChat = useRef<string | undefined>(undefined);
  const resultsRef = useRef(readResults);
  resultsRef.current = readResults;
  const epoch = getPrivateStorageEpoch();
  if (blockedChat.current !== currentChat.current) blockedChat.current = undefined;

  useEffect(() => {
    const unsubscribe = subscribePrivateStorageInvalidation(() => {
      // Until the owner-dependent view supplies a different chat, it may still
      // contain the old account's result (including in another open tab).
      blockedChat.current = currentChat.current;
      setReadResults(new Map());
    });
    const updateVisibility = () => setVisible(!document.hidden);
    const offStorage = subscribeStorage('local', event => {
      if (event.key === null) {
        setReadResults(new Map());
        return;
      }
      if (!event.key.startsWith(STORAGE_PREFIX)) return;
      const id = event.key.slice(STORAGE_PREFIX.length);
      if (!isCurrentPrivateStorageEpoch(getPrivateStorageEpoch())) return;
      // A queued storage event may describe a value already removed by sign-out.
      let result: ResultVersion | undefined;
      try { result = parseResult(readStorage('local', event.key)); } catch { return; }
      setReadResults(previous => {
        const known = previous.get(id);
        if (result && known && known.updatedAt > result.updatedAt) return previous;
        const next = new Map(previous);
        if (result) next.set(id, result);
        else next.delete(id);
        return next;
      });
    });
    document.addEventListener('visibilitychange', updateVisibility);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', updateVisibility);
      offStorage();
    };
  }, []);

  const viewedResult = useMemo(() => {
    if (!visible || viewedChat?.state !== 'idle') return null;
    const summary = summarizeSuperAgentChatResultVersion(viewedChat);
    return hasResult(summary) ? summary : null;
  }, [visible, viewedChat]);

  useEffect(() => {
    if (!viewedResult || blockedChat.current === viewedResult.id || !isCurrentPrivateStorageEpoch(epoch)) return;
    if (getCachedCloudDisklessMode() && !getPrivateSwrIdentity()) return;
    const { id, state, messageCount, lastTurnId, updatedAt } = viewedResult;
    const known = resultsRef.current.get(id);
    if (sameResult(known, viewedResult) || (known && known.updatedAt > updatedAt)) return;

    let version: ResultVersion = { state, messageCount, lastTurnId, updatedAt };
    try {
      const key = STORAGE_PREFIX + id;
      const stored = parseResult(readStorage('local', key));
      if (stored && (stored.updatedAt > updatedAt || sameResult(stored, version))) {
        version = stored;
      } else {
        writeStorage('local', key, JSON.stringify(version));
      }
    } catch { /* Keep the read marker for this session. */ }
    setReadResults(previous => new Map(previous).set(id, version));
  }, [epoch, viewedResult]);

  return item => hasResult(item) && (
    (blockedChat.current !== item.id && viewedResult?.id === item.id && sameResult(viewedResult, item)) || sameResult(readResults.get(item.id), item)
  );
}
