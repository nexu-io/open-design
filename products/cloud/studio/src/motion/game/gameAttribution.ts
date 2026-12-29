import { V2_UUID_RE, sanitizeV2EntityId } from '../../../../tracking/v2/contract.ts';
import {
  rememberActiveTemplateAttribution,
  syncTemplateAttributionForProject,
} from '../entitlementAttribution';

const VALID_GAME_ID_RE = /^[A-Za-z0-9_.-]{1,128}$/;

export function safeGameAttributionId(gameId?: string | null): string | undefined {
  return gameId && VALID_GAME_ID_RE.test(gameId) ? gameId : undefined;
}

function safeTemplateAttributionId(candidate?: string | null): string | undefined {
  const safe = safeGameAttributionId(candidate);
  return safe && !V2_UUID_RE.test(safe) ? safe : undefined;
}

export function attributedGameIdFor(game: {
  id: string;
  source?: string;
  remixOf?: string | null;
  rootTemplateId?: string | null;
}): string | undefined {
  if (game.source === 'mine') {
    return safeTemplateAttributionId(game.rootTemplateId ?? game.remixOf);
  }
  return safeGameAttributionId(game.id);
}

export function syncOpenedGameAttribution(
  openedId?: string,
  openedSource?: string,
  openedRemixOf?: string | null,
): void {
  if (!openedId) return;
  if (openedSource === 'mine') {
    const templateId = safeTemplateAttributionId(openedRemixOf);
    syncTemplateAttributionForProject(
      templateId ? { templateId, gameId: openedId, hookOrigin: 'game_detail' } : null,
    );
    return;
  }
  rememberActiveTemplateAttribution({ gameId: openedId, hookOrigin: 'game_detail' });
}

export function gameStudioAttribution(gameId?: string | null) {
  const safeId = safeGameAttributionId(gameId);
  return { studioId: 'game' as const, ...(safeId ? { gameId: safeId } : {}) };
}

export function gameModalTrackingExtras(gameId?: string | null, workGameId?: string | null) {
  const safeId = safeGameAttributionId(gameId);
  const v2WorkId = sanitizeV2EntityId(safeGameAttributionId(workGameId) ?? safeId);
  return {
    safeGameId: safeId,
    v2WorkId,
    v1GameField: safeId ? ({ game_id: safeId } as const) : {},
    v2WorkField: v2WorkId ? ({ work_id: v2WorkId } as const) : {},
    contextGameField: safeId ? ({ gameId: safeId } as const) : {},
  };
}
