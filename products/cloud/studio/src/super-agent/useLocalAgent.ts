import { useEffect, useRef, useState } from 'react';
import {
  LOCAL_AGENT_ENGINES, LOCAL_TURN_PREFIX, LocalTurnSequenceGap, applyLocalTurnEvents,
  type LocalAgentStart, type LocalTurnEvent,
} from '../../../shared/local-agent-turn';
import type { SuperAgentChat } from '../../../shared/super-agent';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import { isCloudFeatureEnabled } from '../utils/cloudFeatures';
import { getSuperAgentChat } from './superAgentClient';

const capability = 'localAgent.v1';
export type LocalAgentChoice = { selected: boolean; select: (selected: boolean) => void; readOnly: boolean };
type Address = { chatId: string; turnId: string };
type Pending = { approvalId: string; kind: 'command' | 'file'; summary: string };
type Replay = { ackSeq: number; events: LocalTurnEvent[]; pending?: Pending | null };
type DocumentAgent = {
  invoke(name: string, params: Record<string, unknown>): Promise<{ ok: boolean; data?: unknown; error?: { code?: string } }>;
  subscribe(listener: (event: LocalTurnEvent) => void): () => void;
};

declare global {
  interface Window { odLocalAgentV1?: DocumentAgent }
}

async function invoke<T>(host: DocumentAgent, method: string, input: Record<string, unknown>) {
  if (host !== window.odLocalAgentV1) throw new Error('Local Agent unavailable');
  const result = await host.invoke(method === 'host.info' ? method : capability + '.' + method, input);
  if (!result?.ok) {
    throw new Error(result?.error?.code === 'LOCAL_AGENT_BUSY'
      ? 'Codex is running in another conversation on this device.' : 'Local Agent unavailable');
  }
  return result.data as T;
}

function useDocumentAgent(enabled: boolean) {
  const [bridge, setBridge] = useState<DocumentAgent>();
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    async function discover() {
      const candidate = window.odLocalAgentV1;
      if (!candidate) return;
      try {
        const info = await invoke<{ features: string[]; localAgents?: { id: string }[] }>(candidate, 'host.info', {});
        if (!disposed && candidate === window.odLocalAgentV1) {
          const available = info?.features?.includes(capability) && info.localAgents?.some(agent => agent.id === 'codex');
          setBridge(available ? candidate : undefined);
        }
      } catch {
        if (!disposed) setBridge(undefined);
      }
    }
    function ready(event: MessageEvent) {
      if (event.source === window && event.origin === location.origin && event.data?.type === 'od-local-agent-v1-ready') void discover();
    }
    window.addEventListener('message', ready);
    void discover();
    return () => { disposed = true; window.removeEventListener('message', ready); };
  }, [enabled]);
  return enabled ? bridge : undefined;
}

/** Page state is an overlay. Only acknowledged cloud snapshots go into the shared conversation cache. */
export function useLocalAgent(
  cloud: boolean, owner: string, chat: SuperAgentChat | null, apply: (chat: SuperAgentChat) => void,
) {
  const host = useDocumentAgent(cloud && isCloudFeatureEnabled('localAgentV1', true));
  const [choice, setChoice] = useState<{ owner: string; chatId?: string; selected: boolean }>();
  const [overlay, setOverlay] = useState<{ owner: string; chat: SuperAgentChat }>();
  const currentOwner = useRef(owner);
  currentOwner.current = owner;
  const snapshot = useRef(chat);
  snapshot.current = chat;
  const chatId = chat?.id;
  const running = chat?.localTurn?.status === 'running';
  const turnId = running ? chat?.localTurn?.turnId : undefined;
  const owned = useRef<Address | undefined>(undefined);
  const [attached, setAttached] = useState<string>();
  const [pending, setPending] = useState<Pending | null>(null);
  const poll = useRef<(() => Promise<void>) | undefined>(undefined);
  const lastOwner = useRef(owner);
  useEffect(() => {
    if (owner === lastOwner.current) return;
    lastOwner.current = owner;
    if (owned.current && host) void invoke(host, 'stop', owned.current).catch(error => console.warn('Local stop failed', error.name));
    owned.current = undefined;
    setChoice(undefined);
    setOverlay(undefined);
    setPending(null);
    setAttached(undefined);
  }, [owner, host]);

  useEffect(() => {
    if (!chatId || !turnId) return;
    const address = { chatId, turnId };
    let disposed = false;
    let loading = false;
    let replaying = false;
    let live = snapshot.current!;
    const valid = () => !disposed && currentOwner.current === owner;
    async function refresh() {
      if (loading || !valid()) return;
      loading = true;
      try {
        const { conversation } = await getSuperAgentChat(address.chatId, { fresh: true });
        if (!valid()) return;
        apply(conversation);
        if (conversation.localTurn?.turnId !== turnId || conversation.localTurn?.status !== 'running') {
          if (owned.current?.turnId === turnId) owned.current = undefined;
        } else if (conversation.localTurn.seq >= live.localTurn!.seq) live = conversation;
      } catch {
        if (valid()) setAttached(undefined);
      } finally {
        loading = false;
      }
    }
    function merge(events: LocalTurnEvent[]) {
      if (!valid()) return;
      try {
        live = applyLocalTurnEvents(live, events);
        setOverlay({ owner, chat: live });
        for (const { event } of events) {
          if (event.type === 'approval.requested') setPending(event);
          if (event.type === 'approval.resolved') setPending(value => value?.approvalId === event.approvalId ? null : value);
          if (event.type === 'turn.completed' || event.type === 'turn.failed') void refresh();
        }
      } catch (error) {
        if (!(error instanceof LocalTurnSequenceGap)) throw error;
        void refresh();
      }
    }
    async function replay() {
      if (!host || replaying || !valid()) return;
      replaying = true;
      try {
        for (;;) {
          const afterSeq = live.localTurn!.seq;
          const data = await invoke<Replay>(host, 'replay', { ...address, afterSeq });
          if (!valid() || !Array.isArray(data?.events)) return;
          owned.current = address;
          setAttached(address.turnId);
          merge(data.events);
          if (data.pending !== undefined) setPending(data.pending);
          if (data.events.length < 8 || live.localTurn!.seq <= afterSeq) break;
        }
      } catch {
        // Other devices can read the saved prefix but have no right to approve or stop this turn.
        if (valid()) setAttached(undefined);
      } finally {
        replaying = false;
      }
    }
    const unsubscribe = host?.subscribe(payload => {
      if (payload.turnId === turnId) merge([payload]);
    });
    setPending(null);
    void replay();
    poll.current = async () => { await refresh(); await replay(); };
    return () => { disposed = true; poll.current = undefined; unsubscribe?.(); };
  }, [chatId, turnId, host, owner, apply]);
  useVisibilityPolling(() => poll.current?.(), {
    enabled: Boolean(chatId && turnId), intervalMs: 3000, immediate: false, resetKey: turnId,
  });

  const selected = Boolean(host && (choice?.owner === owner && choice.chatId === chatId
    ? choice.selected : chat?.localTurn && LOCAL_AGENT_ENGINES.includes(chat.localTurn.engine)));
  const readOnly = Boolean(turnId && (!host || attached !== turnId));
  const select = (selected: boolean) => setChoice({ owner, chatId, selected });
  const picker = host ? { selected, select, readOnly } : undefined;

  async function start(input: LocalAgentStart) {
    if (!host || owner !== currentOwner.current || running) throw new Error('Local Agent unavailable');
    const attachments = input.attachments?.map(({ kind, id, title, versionId, assetId }) => ({ kind, id, title, versionId, assetId }));
    const result = await invoke<{ turnId: string }>(host, 'start', { ...input, engine: 'codex', attachments });
    if (!result?.turnId?.startsWith(LOCAL_TURN_PREFIX)) throw new Error('Local Agent unavailable');
    const address = { chatId: input.chatId, turnId: result.turnId };
    if (owner !== currentOwner.current) {
      await invoke(host, 'stop', address);
      return;
    }
    owned.current = address;
    setAttached(address.turnId);
    setChoice({ owner, chatId: input.chatId, selected: true });
    const { conversation } = await getSuperAgentChat(input.chatId, { fresh: true });
    if (owner === currentOwner.current) apply(conversation);
  }

  async function control(method: 'stop' | 'approve', details: Record<string, unknown> = {}) {
    if (!host || !chatId || !turnId || readOnly) throw new Error('Local Agent unavailable');
    await invoke(host, method, { chatId, turnId, ...details });
    setPending(null);
    const { conversation } = await getSuperAgentChat(chatId, { fresh: true });
    if (owner === currentOwner.current) apply(conversation);
  }

  const view = overlay?.owner === owner && turnId && overlay.chat.localTurn?.turnId === turnId
    && overlay.chat.localTurn.seq >= chat!.localTurn!.seq ? overlay.chat : chat;
  return {
    picker, selected, running, start, control,
    chat: running && view ? { ...view, approvals: readOnly || !pending ? []
      : [{ id: pending.approvalId, kind: pending.kind, title: 'Codex', detail: pending.summary, singleUse: true }] } : chat,
  };
}
