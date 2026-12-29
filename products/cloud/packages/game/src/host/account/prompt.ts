import type { PendingIntent } from '@opendesignai/contracts';
import type { GameInteractionSignInOptions } from '../../../../../studio/src/motion/game/gameAuthPrompt.ts';
import type { gameApi } from '../../../../../studio/src/motion/game/gameCatalogRuntime.ts';
import { getGameHost, isCurrentGameHost } from '../binding.ts';
import type { PopupSignIn } from './session.ts';
import { SIGN_IN_TIMEOUT_MS } from './signIn.ts';
import { currentReturnToPath, gameAccount, matchesAuthReturnPath } from './index.ts';
import { showGuestPrompt, startGuestRedirect, type GuestSignInOutcome } from './guestPrompt.ts';

export const isConfirmedCloudGuest = () => gameAccount().read().state === 'signed-out';
export const canPromptGameInteractionSignIn = () => gameAccount().read().state !== 'unavailable';

export function requestInteractionSignIn(options: GameInteractionSignInOptions) {
  if (!canPromptGameInteractionSignIn()) return false;
  const { action, gameId, gameSource, reactionValue, favoriteValue, onAuthSuccess, onAuthCancel } = options;
  const account = gameAccount();
  const failed = account.failureHandler('sign-in');
  function fullPage(hookId: string, entryId?: string, signal?: AbortSignal) {
    const returnTo = currentReturnToPath();
    const owner = account.owner();
    const intent: PendingIntent = {
      action, returnTo, idempotencyKey: 'game:' + crypto.randomUUID(),
      data: {
        gameId, savedAt: Date.now(), ...(owner && { owner }),
        ...(gameSource && { gameSource }),
        ...(reactionValue !== undefined && { reactionValue }),
        ...(favoriteValue !== undefined && { favoriteValue }),
      },
    };
    return account.login({
      mode: 'guest', hookId, entryId, returnTo, intent, onAuthSuccess, signal, onAuthCancel: signal ? undefined : onAuthCancel,
    });
  }
  const hookId = 'community_signin';
  const entryId = crypto.randomUUID();
  const shown = showGuestPrompt({
    hookId, entryId,
    attribution: { studioId: 'game', gateReason: 'guest_signin' },
    cancel: () => onAuthCancel?.(),
    async start(options) {
      const { signal } = options;
      const redirect = () => startGuestRedirect(options, () => fullPage(hookId, entryId, signal));
      // Production signs in through a window so the running game stays in place.
      // Older shells only offer the full-page sign-in with a saved intent.
      const popup = account.popupSignIn;
      if (!popup) return redirect();
      const pending = () => popup({ mode: 'guest', hookId, entryId, returnTo: currentReturnToPath() }, signal);
      return resumeAfterPopup(pending, onAuthSuccess, redirect, signal);
    },
  });
  if (!shown) void fullPage('header_signin').catch(failed);
  return true;
}

async function resumeAfterPopup(
  pending: () => ReturnType<PopupSignIn>,
  resume: () => void | Promise<void>,
  redirect: () => Promise<GuestSignInOutcome>,
  signal: AbortSignal,
): Promise<GuestSignInOutcome> {
  const host = getGameHost();
  const account = gameAccount();
  const lifetime = account.lifetime();
  const active = () => !signal.aborted && isCurrentGameHost(host) && !lifetime.aborted;
  if (!active()) return 'retry';
  let result;
  try {
    result = await pending();
  } catch {
    return active() ? 'failed' : 'retry';
  }
  if (!active()) return 'retry';
  if (!result.ok) {
    switch (result.error.code) {
      // Production falls back to the full-page sign-in when the browser blocks the window.
      case 'POLICY_DENIED':
      case 'UNSUPPORTED':
        return redirect();
      case 'USER_DENIED':
      case 'ABORTED':
      case 'BUSY':
        return 'retry';
      default:
        return 'failed';
    }
  }
  if (!result.data.started) return 'failed';
  // Publish the new owner before replaying, so the action runs in the signed-in scope.
  try {
    await account.refresh();
  } catch {
    // fail-open: accountChanged may already have published the owner. Check that scope below.
  }
  if (!active()) return 'retry';
  if (!account.owner()) return 'failed';
  try {
    await resume();
  } catch {
    // fail-open: The resumed action reports its own failure, as production does.
  }
  return 'success';
}

// A full-page redirect has no surviving onAuthSuccess callback. Consume the shell's
// owner-bound intent before replay, just once for this mount.
const restoring = new WeakSet<object>();
export async function resumeGameInteraction(api: Pick<typeof gameApi, 'react' | 'favorite'>) {
  const host = getGameHost();
  const account = gameAccount();
  const cancelled = host.route.current().searchParams.has('auth_cancelled');
  if ((!account.owner() && !cancelled) || restoring.has(account)) return false;
  restoring.add(account);
  const lifetime = account.lifetime();
  const active = () => isCurrentGameHost(host) && !lifetime.aborted;
  const result = await host.session.readPendingIntent();
  if (!active() || !result.ok) return false;
  const intent = result.data.intent;
  if (!intent?.idempotencyKey?.startsWith('game:') || !intent.data ||
      (intent.action !== 'game_reaction' && intent.action !== 'game_favorite')) return false;
  const { gameId, gameSource, reactionValue, favoriteValue, savedAt } = intent.data;
  const cleared = await host.session.clearPendingIntent();
  const now = Date.now();
  if (!active() || !cleared.ok || (intent.data.owner !== undefined && intent.data.owner !== account.owner()) ||
      !matchesAuthReturnPath(intent.returnTo) ||
      cancelled || host.route.current().searchParams.has('auth_cancelled') ||
      typeof savedAt !== 'number' || savedAt > now || now - savedAt > SIGN_IN_TIMEOUT_MS ||
      typeof gameId !== 'string' || !gameId ||
      (gameSource !== undefined && gameSource !== 'template' && gameSource !== 'community' && gameSource !== 'mine')) return false;
  const options = { suppressAuthRecovery: true };
  if (intent.action === 'game_reaction' && (reactionValue === 0 || reactionValue === 1 || reactionValue === -1)) {
    await api.react(gameId, reactionValue, gameSource, options);
  } else if (intent.action === 'game_favorite' && typeof favoriteValue === 'boolean') {
    await api.favorite(gameId, favoriteValue, gameSource, options);
  } else {
    return false;
  }
  if (active()) account.notify();
  return active();
}
