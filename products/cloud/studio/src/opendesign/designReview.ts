import type { SuperAgentChat } from '../../../shared/super-agent';

type Snapshot = Pick<SuperAgentChat, 'id' | 'state' | 'messages'>;

// Never replay a completed turn when opening a chat, or borrow a later turn's version.
export function completedDesignReviews(previous: Snapshot | null, current: Snapshot) {
  const batches = new Map<string, Set<string>>();
  if (!previous || previous.id !== current.id || current.state !== 'idle' ||
      (previous.state !== 'running' && previous.state !== 'waiting')) return batches;
  const user = current.messages.findLast(message => message.role === 'user');
  if (!user?.savedDesignProjectIds?.length ||
      previous.messages.findLast(message => message.role === 'user')?.id !== user.id) return batches;
  for (const item of user.attachments ?? []) {
    const note = item.annotation;
    if (item.kind !== 'browser-annotation' || note?.mode !== 'design-comment' ||
        !note.commentId || !note.projectId || !user.savedDesignProjectIds.includes(note.projectId)) continue;
    const ids = batches.get(note.projectId) ?? new Set<string>();
    ids.add(note.commentId);
    batches.set(note.projectId, ids);
  }
  return batches;
}
