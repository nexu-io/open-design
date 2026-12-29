import { useEffect, useEffectEvent, useRef } from 'react';
import type { PersonalAgentStateSnapshot } from '../../../../shared/personal-agent';
import { useOptionalAgentTasks } from '../../contexts/AgentTasksContext';

export function useOdiActivitySync(
  state: PersonalAgentStateSnapshot | null,
  authRequired: boolean,
  setReaction: (reaction: { mood: 'happy' | 'concerned' }) => void,
) {
  const previousState = useRef<PersonalAgentStateSnapshot | null>(null);
  const tasks = useOptionalAgentTasks();
  // The sidebar only polls tasks it already knows. Revalidate once when Odi
  // discovers a new chat or a state transition, even if Studio stays focused.
  const syncSidebar = useEffectEvent((next: PersonalAgentStateSnapshot, previous: PersonalAgentStateSnapshot | null) => {
    if (!tasks || authRequired || !next.sessions.length) return;
    const before = new Map(previous?.sessions.map(session => [session.chatId, session.state]));
    const sidebar = new Map(tasks.conversations.map(chat => [chat.id, chat]));
    const stale = next.sessions.some(session => {
      if (before.get(session.chatId) === session.state) return false;
      const chat = sidebar.get(session.chatId);
      return !chat || (chat.state !== session.state && Date.parse(session.updatedAt) >= chat.updatedAt);
    });
    if (stale) tasks.refresh({ fresh: true });
  });

  // A poll may finish a background task long after the turn that started it.
  // React only to observed transitions, never to history on load or refresh.
  useEffect(() => {
    const previous = previousState.current;
    previousState.current = state;
    if (state) syncSidebar(state, previous);
    if (!state || !previous || state.profile.paused || previous.profile.paused) return;
    const pending = new Set(previous.activities
      .filter((a) => a.status === 'in_progress' || a.status === 'waiting')
      .map((a) => a.id));
    const settled = state.activities.filter((a) => pending.has(a.id));
    if (settled.some((a) => a.status === 'failed')) setReaction({ mood: 'concerned' });
    else if (settled.some((a) => a.status === 'completed')) setReaction({ mood: 'happy' });
  }, [state, setReaction]);
}
