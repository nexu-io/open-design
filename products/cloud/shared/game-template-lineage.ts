import type { CloudBridgeWorkCreatedEvent, CloudTrackingBridgeActor } from './cloud-tracking-bridge.ts';
import type { GameCard } from './game-contract.ts';

export interface GameTemplateLineageLookup {
  readonly locateCard: (id: string) => Promise<{ source: 'mine' | 'template'; resolvedId: string } | null>;
  readonly readStored: (id: string) => Promise<{ remixOf?: string | null; rootTemplateId?: string | null }>;
  readonly isCommunityGameId: (id: string) => boolean;
}

const MAX_LEGACY_LINEAGE_HOPS = 64;

/**
 * Resolves the canonical root catalog/community template ID for a user game.
 * Prefers the persisted `rootTemplateId` (O(1), survives ancestor deletion and template delisting),
 * and falls back to walking `remixOf` links for legacy copies created before persistence existed.
 */
export async function resolveGameRootTemplateId(
  id: string,
  lookup: GameTemplateLineageLookup,
): Promise<string | null> {
  let current: string | null | undefined = id;
  const visited = new Set<string>();
  for (let hop = 0; hop < MAX_LEGACY_LINEAGE_HOPS && current; hop += 1) {
    if (visited.has(current)) return null;
    visited.add(current);
    const card = await lookup.locateCard(current);
    if (!card) {
      return lookup.isCommunityGameId(current) ? current : null;
    }
    if (card.source === 'template') return card.resolvedId;
    const stored = await lookup.readStored(card.resolvedId);
    if (stored.rootTemplateId) return stored.rootTemplateId;
    current = stored.remixOf ?? null;
  }
  return null;
}

export function buildGameRemixWorkCreatedEvent(input: {
  readonly actor: CloudTrackingBridgeActor;
  readonly game: Pick<GameCard, 'id' | 'createdAt' | 'rootTemplateId'>;
  readonly sourceId: string;
  readonly isUserRemix: boolean;
  readonly cleanScaffold: boolean;
  readonly inheritedTemplateId?: string | null;
  readonly refShareId?: string;
}): CloudBridgeWorkCreatedEvent {
  const { actor, game, sourceId, isUserRemix, cleanScaffold, inheritedTemplateId, refShareId } = input;
  const lineageFields = cleanScaffold
    ? { createMode: 'blank' as const }
    : isUserRemix
      ? {
          createMode: 'remix' as const,
          sourceWorkId: sourceId,
          ...(inheritedTemplateId ? { templateId: inheritedTemplateId } : {}),
        }
      : {
          createMode: 'template' as const,
          templateId: sourceId,
        };

  return {
    workId: game.id,
    workType: 'game',
    studio: 'game',
    ...lineageFields,
    ...(refShareId ? { refShareId } : {}),
    ...(actor.chatId ? { chatId: actor.chatId } : {}),
    caller: actor.caller ?? 'user',
    ...(actor.clientApp ? { clientApp: actor.clientApp } : {}),
    createdAt: game.createdAt ? new Date(game.createdAt) : new Date(),
  };
}
