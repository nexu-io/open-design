import { workspaceRetryKey } from '../../../../../shared/chat-submission.ts';
import type { PendingIntent } from '@opendesignai/contracts';
import { getGameHost, isCurrentGameHost } from '../binding.ts';
import { gameAccount, matchesAuthReturnPath } from './index.ts';
import { SIGN_IN_TIMEOUT_MS } from './signIn.ts';

// The Studio composer is synchronous. Only session@1 may carry its text across
// a redirect. An unbound legacy storage value cannot prove who signed in.
export const draftKey = 'om:sa-guest-send-draft';
const drafts = new WeakMap<AbortSignal, string>();
const interactions = new WeakSet<AbortSignal>();

// The shell scopes drafts to the live session. Its pending intent is not a Studio login receipt.
export function canAccessGuestDraft() {
  return !gameAccount().publishSession().aborted;
}

export function useGuestSendPermission() {
  return null;
}

export function hasWorkspaceIntent() {
  const scope = gameAccount().publishSession();
  return drafts.has(scope) || interactions.has(scope) || Boolean(getGameHost().storage.read?.('session', workspaceRetryKey));
}

export function readDraft() {
  return drafts.get(gameAccount().publishSession()) ?? null;
}

export function writeDraft(value: string | null) {
  const scope = gameAccount().publishSession();
  if (value === null) drafts.delete(scope);
  else drafts.set(scope, value);
}

export function captureDraft(save: (() => void) | undefined, returnTo: string): PendingIntent | undefined {
  if (!save) return;
  writeDraft(null);
  save();
  const draft = readDraft();
  writeDraft(null);
  if (!draft) return;
  return {
    action: 'game_draft', returnTo, idempotencyKey: 'game:' + crypto.randomUUID(),
    data: { draft, savedAt: Date.now(), owner: gameAccount().owner() },
  };
}

export async function restoreDraft() {
  const host = getGameHost();
  const account = gameAccount();
  if (account.read().state === 'unavailable') {
    // Mount the retry UI immediately. A refresh or an accountChanged event can
    // confirm the session. The mount owns this subscription until then.
    const off = account.subscribeView(() => {
      const { state } = account.read();
      if (state !== 'signed-in' && state !== 'signed-out') return;
      off();
      if (isCurrentGameHost(host)) void restoreDraft().catch(account.failureHandler('sign-in'));
    });
    return;
  }
  const scope = account.publishSession();
  const active = () => isCurrentGameHost(host) && !scope.aborted;
  const result = await host.session.readPendingIntent();
  if (!active() || !result.ok) return;
  const intent = result.data.intent;
  // The workspace owns replay of these intents, even on a bare home URL.
  if (intent?.action === 'game_reaction' || intent?.action === 'game_favorite') {
    interactions.add(scope);
    host.storage.notify('session', draftKey);
    return;
  }
  if (intent?.action !== 'game_draft' || !intent.idempotencyKey?.startsWith('game:')) return;
  const cleared = await host.session.clearPendingIntent();
  if (!active() || !cleared.ok || !intent.data || host.route.current().searchParams.has('auth_cancelled') ||
      !matchesAuthReturnPath(intent.returnTo)) return;
  const { draft, savedAt, owner } = intent.data;
  const now = Date.now();
  if (typeof draft !== 'string' || typeof savedAt !== 'number' || savedAt > now || now - savedAt >= SIGN_IN_TIMEOUT_MS ||
      (owner !== null && owner !== account.owner()) || (!account.owner() && account.read().state !== 'signed-out')) return;
  writeDraft(draft);
  host.storage.notify('session', draftKey);
}
