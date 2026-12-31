import {
  CARRY_GUEST_SEND_DRAFT_KEY,
  CARRY_PENDING_DRAFT_KEY,
  CARRY_STUDIO_DRAFTS_KEY,
  STUDIO_DRAFT_OWNER_KEY as ownerKey,
} from '../../../shared/draft-carry';
import { clearAdsHeroGuestDraft, clearAdsStudioSeed, RUN_VISUAL_PREFIX } from '../scenario/adsStudioSeed';
import { resourceAttachmentKey } from '../../../shared/resourceAttachmentKey';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { PRIVATE_SCOPE_STORAGE_KEY, STUDIO_LOGOUT_REVISION } from './privateAccountStorage';
import { checkMissedLogout, getPrivateSwrIdentity, subscribePrivateStorageInvalidation } from './swrCache';

export const STUDIO_DRAFTS_STORAGE_KEY = CARRY_STUDIO_DRAFTS_KEY;
export const ODI_LOGIN_INTENT_KEY = 'om:odi-login-intent';
export const GUEST_STUDIO_AUTOSUBMIT_KEY = 'om:guest-studio-autosubmit';
export const PENDING_DRAFT_TTL_MS = 30 * 60_000;
const listeners = new Set<() => void>();
const storeCleanups = new Set<() => void>();

/** For stores that outlive React. They register themselves, so this module does not load them. */
export function onStudioDraftsRetired(listener: () => void) {
  storeCleanups.add(listener);
}

export function subscribeStudioDraftReset(listener: () => void, onDeparture: () => void) {
  getPrivateSwrIdentity();
  listeners.add(listener);
  const onResume = () => { if (globalThis.document?.visibilityState !== 'hidden') checkMissedLogout(); };
  globalThis.window?.addEventListener?.('pageshow', onResume);
  globalThis.document?.addEventListener?.('visibilitychange', onResume);
  return () => {
    globalThis.window?.removeEventListener?.('pageshow', onResume);
    globalThis.document?.removeEventListener?.('visibilitychange', onResume);
    listeners.delete(listener);
    // Login may have completed since this workspace mounted.
    const owner = getPrivateSwrIdentity();
    if (!owner || listeners.size) return;
    // A synchronous replacement (including Strict Mode) is still the same workspace.
    queueMicrotask(() => {
      if (!listeners.size && getPrivateSwrIdentity() === owner) onDeparture();
    });
  };
}

function removeStoredValue(storage: Storage, key: string) {
  try {
    storage.removeItem(key);
  } catch {
    // A failed removal must not leave readable content under the next owner.
    storage.setItem(key, '');
  }
}

export function revokeStudioIntent(storage: Storage) {
  removeStoredValue(storage, GUEST_STUDIO_AUTOSUBMIT_KEY);
}

export type SkillPreviewText = { skillKey: string; text: string };
export type RecoveredText = {
  text: string; returnTo?: string; composer?: string; modeId?: string | null;
  parked?: RecoveredText[]; skillPreviews?: SkillPreviewText[];
};

// A retry can restore words to their editors, never a selection or permission to send.
export function readSkillPreviews(values: unknown): SkillPreviewText[] | undefined {
  const previews = new Map<string, string>();
  for (const value of Array.isArray(values) ? values : [values]) {
    if (typeof value?.text !== 'string' || !value.text || typeof value.skillKey !== 'string') continue;
    if (/^(?:skill|design-skill|workflow):.+:$/.test(value.skillKey)) previews.set(value.skillKey, value.text);
  }
  return previews.size ? Array.from(previews, ([skillKey, text]) => ({ skillKey, text })) : undefined;
}

export function readParkedText(items: unknown): RecoveredText[] | undefined {
  if (!Array.isArray(items)) return;
  const drafts: RecoveredText[] = [];
  for (const item of items) {
    if (typeof item?.text !== 'string') continue;
    const { text, returnTo, composer, modeId } = item;
    const skillPreviews = readSkillPreviews(item.skillPreviews ?? item.skillPreview);
    if (text || skillPreviews) drafts.push({ text, returnTo, composer, modeId, skillPreviews });
  }
  return drafts;
}

// A different tab may have populated the cold account cache while this tab was at the identity provider.
export function guestDraftForLogin(key: string, revision: string | null) {
  const storage = safeSessionStorage();
  if (!storage || storage.getItem(ownerKey) !== JSON.stringify([null, null, revision])) return;
  const raw = storage.getItem(CARRY_GUEST_SEND_DRAFT_KEY);
  if (!raw) return;
  const draft = JSON.parse(raw);
  if (typeof draft?.text !== 'string' || (key ? draft.idempotencyKey !== key : draft.autoSend)) return;
  const preview = draft.composer === 'agent' && draft.previewHome?.composer === 'agent'
    && draft.previewHome.modeId === null && typeof draft.previewHome.text === 'string';
  const item = preview && draft.attachments?.[0];
  const skillPreviews = readSkillPreviews(draft.skillPreviews ?? draft.skillPreview) ?? [];
  if (item && ['skill', 'design-skill', 'workflow'].includes(item.kind) && typeof item.id === 'string' && item.id && draft.text) {
    skillPreviews.push({ skillKey: resourceAttachmentKey({ kind: item.kind, id: item.id }), text: draft.text });
  }
  return {
    raw, text: (preview ? draft.previewHome.text : draft.text) as string,
    skillPreviews: skillPreviews.length ? skillPreviews : undefined,
    returnTo: draft.returnTo as string | undefined,
    composer: draft.composer as string | undefined,
    modeId: draft.modeId as string | null | undefined,
    // Other editors' unsent text. The retry record keeps text only, so their selections stay behind.
    parked: readParkedText(draft.parked),
  };
}

function discardSession(storage: Storage) {
  revokeStudioIntent(storage);
  removeStoredValue(storage, STUDIO_DRAFTS_STORAGE_KEY);
  removeStoredValue(storage, ownerKey);
}

/** Also check ownership on cold loads, when the previous document missed storage events. */
export function studioSessionStorage(): Storage | null {
  const storage = safeSessionStorage();
  if (!storage) return null;
  const shared = safeLocalStorage();
  const scope = getPrivateSwrIdentity();
  const sharedScope = shared?.getItem(PRIVATE_SCOPE_STORAGE_KEY);
  if (sharedScope && sharedScope !== scope) return null;
  bindStudioStorage(storage, shared, scope);
  return storage;
}

/** Only an explicitly marked guest session may pass through first sign-in. */
export function bindStudioStorage(storage: Storage, shared: Storage | null, scope: string | null) {
  const revision = shared?.getItem(STUDIO_LOGOUT_REVISION);
  const guest = JSON.stringify([null, null, revision]);
  const binding = JSON.stringify([scope, shared?.getItem(PRIVATE_SCOPE_STORAGE_KEY), revision]);
  const owner = storage.getItem(ownerKey);
  if (owner === binding) return;
  if (owner !== guest) {
    discardSession(storage);
    if (owner) {
      removeStoredValue(storage, CARRY_GUEST_SEND_DRAFT_KEY);
      removeStoredValue(storage, CARRY_PENDING_DRAFT_KEY);
    }
  }
  storage.setItem(ownerKey, binding);
}

export function retireStudioDrafts() {
  try {
    clearAdsHeroGuestDraft();
    clearAdsStudioSeed();
    const storage = safeSessionStorage();
    if (storage) {
      discardSession(storage);
      removeStoredValue(storage, CARRY_GUEST_SEND_DRAFT_KEY);
      removeStoredValue(storage, CARRY_PENDING_DRAFT_KEY);
      removeStoredValue(storage, ODI_LOGIN_INTENT_KEY);
      for (let i = storage.length - 1; i >= 0; i--) {
        const key = storage.key(i);
        if (key?.startsWith(RUN_VISUAL_PREFIX)) removeStoredValue(storage, key);
      }
    }
  } finally {
    for (const cleanup of storeCleanups) cleanup();
    for (const listener of listeners) listener();
  }
}

// Session storage outlives the workspace and must be retired even with no React subscribers.
subscribePrivateStorageInvalidation(leavingAccount => {
  if (leavingAccount) retireStudioDrafts();
  else studioSessionStorage(); // Adopt a guest's draft on first sign-in.
});

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key !== PRIVATE_SCOPE_STORAGE_KEY) return;
    if (event.storageArea && event.storageArea !== safeLocalStorage()) return;
    // Even if the final scope is unchanged, consent cannot span a queued logout or A → B → A.
    const scope = getPrivateSwrIdentity();
    if (scope && event.newValue !== scope && (!event.oldValue || event.oldValue === scope)) retireStudioDrafts();
  });
}
