import { parseTvStudioArtifactUrl } from '../../../shared/tv-studio-host.ts';
import type { ChatProjectRecord } from '../../../src/contracts/agent-chat-projects.ts';
import { attachedProjectTarget } from './attachments.ts';
import type { PilotSessionGame, PilotTurn } from './sessions.ts';

/** Media routing requires one verified writable project. Context hints alone cannot authorize it. */
export function verifiedMediaTarget(
  turn: PilotTurn,
  projects: ChatProjectRecord[],
  game: PilotSessionGame | undefined,
  designs: readonly { projectId: string; shelfProjectId?: string; access: 'rw' | 'ro' }[],
): ChatProjectRecord | undefined {
  const { chat, turnUserMessageId } = turn;
  const attachments = chat.messages.find(item => item.role === 'user' && item.id === turnUserMessageId)?.attachments;
  const active = chat.artifacts.find(item => item.id === chat.activeArtifactId);
  const visibleStudio = active?.kind === 'design-project' ? 'design' : active?.kind === 'game-project' ? 'game' : undefined;
  if (active?.kind === 'motion-project' || active?.kind === 'motion-export'
    || (active?.kind === 'web' && parseTvStudioArtifactUrl(active.url))) return;
  const selected = attachedProjectTarget(attachments);
  const studio = selected?.studio ?? visibleStudio;
  const projectId = selected?.projectId ?? active?.projectId;
  if ((studio !== 'design' && studio !== 'game') || !projectId || (visibleStudio && visibleStudio !== studio)) return;
  // Ambient designs may be mounted for context. Only an explicit design target opts into routing.
  if (studio === 'design' && !selected) return;
  if (attachments?.some(item => {
    const target = attachedProjectTarget([item]);
    return target && (target.studio !== studio || target.projectId !== projectId);
  })) return;
  const located = studio === 'design'
    ? designs.find(item => item.projectId === projectId && item.access === 'rw')
    : game?.gameId === projectId ? game : undefined;
  if (!located?.shelfProjectId) return;
  return projects.find(item => item.studio === studio && item.projectId === projectId
    && item.access === 'rw' && item.shelfProjectId === located.shelfProjectId);
}
