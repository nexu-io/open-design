import { currentReturnToPath, matchesAuthReturnPath } from '../motion/authRecoveryStore';
import { readStorage, writeStorage } from '../gameHostBoundary/storage';
import { getPrivateSwrIdentity } from '../motion/swrCache';
import { captureChatSubmission } from '../motion/chatOwner';
import { parseWorkspaceRetry, workspaceRetryKey, type ChatOwner, type ChatSubmission } from '../../../shared/chat-submission';
import type { Translate } from '../i18n/I18n';

// Restore text only, never a command, an attachment or an automatic retry.
export function takeWorkspaceRetry(restore: (text: string) => boolean) {
  try {
    const raw = readStorage('session', workspaceRetryKey);
    if (!raw) return;
    const owner = captureChatSubmission()?.binding.owner;
    if (!owner) return;
    const saved = parseWorkspaceRetry(raw);
    if (saved && saved.user === owner.user && (saved.card || saved.workspace !== owner.workspace || !matchesAuthReturnPath(saved.route))) return;
    if (saved?.user === owner.user && !restore(saved.text)) return;
    writeStorage('session', workspaceRetryKey, null);
    if (saved?.user === owner.user) return saved.text;
  } catch {
    // fail-open: Storage is optional. Never replay a malformed draft.
  }
}

// An action card already holds the instructions. Keep only its locator across a workspace reload.
export function hasCardRetry(card: string) {
  try {
    const saved = parseWorkspaceRetry(readStorage('session', workspaceRetryKey));
    return saved?.card === card && getPrivateSwrIdentity() === `${saved.user}:${saved.workspace}` && matchesAuthReturnPath(saved.route);
  } catch {
    // fail-open: Storage is optional. The live card can still retry.
    return false;
  }
}
export function clearCardRetry(card: string) {
  try {
    if (hasCardRetry(card)) writeStorage('session', workspaceRetryKey, null);
  } catch {
    // fail-open: The in-memory card has already finished.
  }
}

export function clearQueueRetry(queueId: string, route = currentReturnToPath()) {
  try {
    const saved = parseWorkspaceRetry(readStorage('session', workspaceRetryKey));
    if (saved?.queueId === queueId && saved.route === route && saved.user === captureChatSubmission(true)?.binding.owner?.user) {
      writeStorage('session', workspaceRetryKey, null);
    }
  } catch {
    // fail-open: Storage is optional. The live edit has already finished.
  }
}

export type RetryTarget = { card?: string; queueId?: string };

export function chatConflict(error: unknown, t: Translate, submission?: ChatSubmission, text?: string, { card, queueId }: RetryTarget = {}) {
  const conflict = error as { status?: number; code?: string; current?: ChatOwner & { label: string } };
  if (conflict?.status !== 409) return;
  const { user, workspace } = conflict.current ?? {};
  if (conflict.code === 'DRAFT_WORKSPACE_MISMATCH') {
    if ((text || card) && user && workspace && user === submission?.binding.owner?.user && user === captureChatSubmission()?.binding.owner?.user) {
      try {
        writeStorage('session', workspaceRetryKey, JSON.stringify({
          user, workspace, text: text ?? '', card, queueId, route: currentReturnToPath(), expires: Date.now() + 15 * 60_000,
        }));
      } catch {
        // fail-open: The live composer still owns the text when storage is disabled.
      }
    }
    return t('Your workspace changed. Nothing was sent. Check your workspace before sending again.');
  }
  if (conflict.code !== 'DRAFT_OWNER_MISMATCH') return;
  if (submission) submission.ownerMismatch = { revision: submission.session?.revision };
  return t('Account changed. Nothing was sent. Switch back to the original account to retry.');
}

export function canRetryCard(submission?: ChatSubmission) {
  if (!submission?.ownerMismatch) return true;
  const current = captureChatSubmission(true);
  const owner = submission.binding.owner;
  return Boolean(owner && current?.session && current.session === submission.session
    && current.session.revision !== submission.ownerMismatch.revision
    && current.binding.owner?.user === owner.user && current.binding.owner.workspace === owner.workspace);
}
