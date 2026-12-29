import type { GameCard } from '../../../../shared/game-contract';
import { isCommunityGameId } from './bundledGameIds';
import { motionApi } from '../useWorkspace';

// Featured cards can be missing from the service build's pruned template manifests.
export function fetchCloudGameCard(id: string, signal?: AbortSignal, playDetails = false) {
  return motionApi<GameCard>(`/games/${encodeURIComponent(id)}/card${playDetails ? '?details=play' : ''}`, { signal });
}

const communityCovers = import.meta.glob('./community/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
export function communityCover(id: string) {
  if (!isCommunityGameId(id)) return undefined;
  return communityCovers[`./community/${id.replace(/^community-/, '')}.webp`];
}
