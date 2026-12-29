import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';
import type { GameCard } from '../../../../shared/game-contract';
import { sanitizeV2EntityId } from '../../../../tracking/v2/contract.ts';
import {
  claimAutoResumePendingDraft,
  currentReturnToPath,
  disarmAutoResumePendingDraft,
  readAuthPendingDraft,
  saveAuthPendingDraft,
} from '../authRecoveryStore';
import { openEntitlementModal, type EntitlementHookId } from '../entitlementModalBus';
import { useGuestAction } from '../useStudioDraftBoundary';
import { trackV2ElementViewed } from '../trackingV2';
import { gameStudioAttribution } from './gameAttribution';

export interface CloudGameSignInModalRequest {
  action: string;
  hookId: EntitlementHookId;
  gameId?: string;
  safeGameId?: string;
  onSignedIn?: () => void | Promise<unknown>;
}

export function usePendingGameRemix(params: {
  cloud: boolean;
  deferred: boolean;
  guestNeedsSignIn: boolean;
  signedIn: boolean;
  opened: GameCard | null | undefined;
  all: readonly GameCard[];
  externalPlayableGames: readonly GameCard[];
  studioMountedRef: MutableRefObject<boolean>;
  remix: (game: GameCard) => void | Promise<unknown>;
}) {
  const {
    cloud,
    deferred,
    guestNeedsSignIn,
    signedIn,
    opened,
    all,
    externalPlayableGames,
    studioMountedRef,
    remix,
  } = params;
  const approved = useGuestAction();
  const mountedPendingRemixRef = useRef<boolean>((() => {
    const pending = readAuthPendingDraft();
    return Boolean(pending?.autoResume && pending.action === 'remix_game' && pending.gameId);
  })());
  const remixRef = useRef(remix);
  remixRef.current = remix;

  const openCloudGameSignInModal = useCallback((request: CloudGameSignInModalRequest) => {
    const returnTo = currentReturnToPath();
    const pendingRedirectDraft = request.action === 'remix' && request.gameId
      ? { action: 'remix_game' as const, gameId: request.gameId }
      : undefined;
    if (pendingRedirectDraft) {
      saveAuthPendingDraft({ ...pendingRedirectDraft, returnTo, autoResume: true });
    }
    openEntitlementModal({
      mode: 'guest',
      hookId: request.hookId,
      returnTo,
      preferPopup: true,
      attribution: gameStudioAttribution(request.safeGameId),
      ...(pendingRedirectDraft ? { pendingRedirectDraft } : {}),
      ...(!pendingRedirectDraft && request.onSignedIn
        ? { onAuthSuccess: async () => { if (studioMountedRef.current) await request.onSignedIn?.(); } }
        : {}),
    });
  }, [studioMountedRef]);

  useEffect(() => {
    if (!cloud || !guestNeedsSignIn || !mountedPendingRemixRef.current) return;
    mountedPendingRemixRef.current = false;
    disarmAutoResumePendingDraft(item => item.action === 'remix_game');
  }, [cloud, guestNeedsSignIn]);

  useEffect(() => {
    if (!cloud) return;
    const findGame = (id: string) =>
      (opened?.id === id ? opened : undefined)
      ?? all.find(item => item.id === id)
      ?? externalPlayableGames.find(item => item.id === id);
    const pending = readAuthPendingDraft();
    if (!pending?.autoResume || pending.action !== 'remix_game' || !pending.gameId) return;
    if (opened && opened.id !== pending.gameId) {
      disarmAutoResumePendingDraft(item => item.action === 'remix_game');
      return;
    }
    if (!approved || deferred || guestNeedsSignIn || !signedIn) return;
    const target = findGame(pending.gameId);
    if (!target) return;
    const claimed = claimAutoResumePendingDraft(item => item.action === 'remix_game' && item.gameId === target.id);
    if (!claimed) return;
    const safeWorkId = sanitizeV2EntityId(target.id);
    trackV2ElementViewed({
      page: 'studio',
      scene: 'game',
      area: 'onboarding',
      element: 'handoff',
      hook_id: 'onboarding_signin',
      entry_id: claimed.idempotencyKey,
      ...(safeWorkId ? { work_id: safeWorkId } : {}),
    }, { studio: 'game', workType: 'game', viewKey: `game_remix_autosend:${claimed.idempotencyKey}` });
    void remixRef.current(target);
  }, [cloud, deferred, guestNeedsSignIn, signedIn, approved, opened, all, externalPlayableGames]);

  return { openCloudGameSignInModal };
}
