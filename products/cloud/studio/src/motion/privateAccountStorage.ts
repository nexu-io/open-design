import { STUDIO_LOGOUT_REVISION } from '../../../shared/draft-carry';
import { ACCOUNT_SCOPE_STORAGE_KEY, IMPORTED_PRODUCTS_MARKER_PREFIX } from '../../../shared/studio-products';
import { clearTvDrafts } from '../../../shared/tv-draft-storage';

// LocalStorage entries that contain account-owned task, project or workspace
// identifiers outside the private SWR namespace. Keep device-wide preferences
// and public caches out of this allowlist.
export const READ_TASK_RESULT_PREFIX = 'motion.super-agent.read-result.';
/** The verified `userId:workspaceId` scope of the signed-in account in this browser; absent for guests. */
export const PRIVATE_SCOPE_STORAGE_KEY = ACCOUNT_SCOPE_STORAGE_KEY;
export { STUDIO_LOGOUT_REVISION };
/** Products carried from the legacy host; kept until imported into the product library or the account is left. */
export const HANDOFF_PRODUCTS_STORAGE_KEY = 'om.studio.products.handoff.v1';

const PRIVATE_PREFIXES = [
  READ_TASK_RESULT_PREFIX,
  'motion.conversation.draft.v1:',
  'opendesign.artifact-browser.v1:',
  'hf-studio-hidden-renders:',
  'hf-studio-ui-preferences:',
  'motion.mvp.dock.v1:',
  'om:multipart:v1:',
  'om-studio-agent-task:',
  'openmotion.template-guide.v1:',
  'opengame.build-wait.v1:',
  'opengame.first-export-upsell.dismissed.v1:',
  'om.game-feed.reactions.v2:',
  'og.remix-flow.copies.v2:cloud:',
  'og.remix-flow.ai-themes.v1:cloud:',
  IMPORTED_PRODUCTS_MARKER_PREFIX,
];

const PRIVATE_KEYS = new Set([
  'opengame.share-guide.seen.v1', // Contains private game IDs.
  'opengame.build-wait.v1', // Legacy unscoped record.
  'openmotion.studio.products.v1', // User-authored product details and workspace asset IDs.
  'om.game-feed.reactions.v1', // Legacy unscoped game-ID map.
  'om-game-instructions', // Legacy map indexed by game ID.
]);

/** Shared storage is purged only by the tab establishing the account boundary. */
export function clearPrivateAccountStorage(storage: Storage, leavingAccount: boolean, leavingUser = leavingAccount): void {
  const keysToRemove: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key) continue;
    // Guest remix selections support the existing guest-to-sign-in handoff.
    if (key === 'og.remix-flow.copies.v2:cloud:guest' || key === 'og.remix-flow.ai-themes.v1:cloud:guest') continue;
    if (PRIVATE_KEYS.has(key) || PRIVATE_PREFIXES.some(prefix => key.startsWith(prefix))
      || (leavingAccount && (key === 'motion.home.draft.v1' || key === 'opengame.upgradeIntent.v1' || key === HANDOFF_PRODUCTS_STORAGE_KEY))) {
      keysToRemove.push(key);
    }
  }
  for (const key of keysToRemove) storage.removeItem(key);
  if (!leavingAccount) return;
  // Film & Drama keeps text per account and workspace. Another workspace, or signing in again after the
  // session expired, still needs it. Only a sign-out or a different user ends it.
  if (leavingUser) clearTvDrafts(storage);
  // A returning tab may have missed the entire sign-out and sign-in sequence.
  storage.setItem(STUDIO_LOGOUT_REVISION, crypto.randomUUID());
}
