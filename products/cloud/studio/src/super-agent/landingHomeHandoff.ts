import { isSfxModel } from '../../../shared/audio-kind';
import { landingRollout } from '../../../shared/landing-flow';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { openDesignModels } from '../../../shared/opendesign-models';
import type { SuperAgentContextTag } from '../../../shared/super-agent';
import { safeSessionStorage } from '../utils/safeStorage';

const LANDING_HOME_HANDOFF_DB = 'opendesign.home-studio-handoff.v1';
const LANDING_HOME_HANDOFF_STORE = 'drafts';
export const LANDING_HOME_HANDOFF_POINTER_KEY = 'opendesign.home-studio-handoff-id';
const LANDING_HOME_TAB_ID_KEY = 'opendesign.home-studio-tab-id';
const LANDING_HOME_HANDOFF_TTL_MS = 15 * 60 * 1000;
const WORKSPACE_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const LANDING_HOME_QUERY_PARAMS = [
  'home_handoff',
  'new_session',
  'auto_send',
  'source',
  'model',
  'ratio',
  'duration',
  'resolution',
  'sampleRate',
  'material',
  'texture',
  'quality',
  'format',
] as const;

const VALID_MODES = new Set<NonNullable<SuperAgentHandoffPayload['mode']>>([
  'game', 'design', 'website', 'motion', 'deck', 'image', 'media', 'audio',
]);

const CLOUD_MODEL_ID_ALIASES: Readonly<Record<string, string>> = {
  'gpt-image-2-6-flare': 'gpt-image-2.6-flare',
  'seedream-5-5': 'seedream-5.5',
  'seedance-2-5': 'doubao-seedance-2-5-260628',
  'wan-2-7': 'wan-2.7',
};

function normalizeLandingCloudModelId(model: unknown): string | undefined {
  if (typeof model !== 'string') return undefined;
  const trimmed = model.trim();
  if (!trimmed) return undefined;
  return CLOUD_MODEL_ID_ALIASES[trimmed] ?? trimmed;
}

const MEDIA_PARAM_LABELS: ReadonlyArray<readonly [string, string]> = [
  ['ratio', 'Aspect ratio'],
  ['duration', 'Duration'],
  ['resolution', 'Resolution'],
  ['sampleRate', 'Sample rate'],
  ['material', 'Material'],
  ['texture', 'Texture'],
  ['quality', 'Quality'],
  ['format', 'Format'],
];

type LandingHandoffOwnerKind = 'authenticated' | 'guest' | 'unknown';

export type HostedAccountIdentity = { appUserId: string; workspaceId: string; userId?: string };

export function sameHostedAccountIdentity(a: HostedAccountIdentity | null, b: HostedAccountIdentity | null) {
  return a?.appUserId === b?.appUserId && a?.workspaceId === b?.workspaceId &&
    (!a?.userId || !b?.userId || a.userId === b.userId);
}

// A missing workspace can be filled in later. Never replace a known user or workspace.
export function conflictsWithLandingOwner(bound: HostedAccountIdentity, current: HostedAccountIdentity) {
  return bound.appUserId !== current.appUserId || Boolean(bound.userId && current.userId && bound.userId !== current.userId) ||
    Boolean(bound.workspaceId && current.workspaceId && bound.workspaceId !== current.workspaceId);
}

interface LandingHomeHandoffRecord {
  processingUploads?: unknown[];
  hasAttachments?: boolean;
  fileCount?: number;
  attachmentCount?: number;
  processingOwner?: HostedAccountIdentity;
  guestIdentityUncertain?: boolean;
  manualOnly?: boolean;
  id: string;
  createdAt: number;
  ownerKind?: 'authenticated' | 'guest' | 'unknown';
  ownerAccountId?: string | null;
  ownerWorkspaceId?: unknown;
  rollout?: { autoSend?: unknown } | null;
  processingTabId?: string;
  processingAt?: number;
  prompt: string;
  studio?: string;
  mode?: SuperAgentHandoffPayload['mode'];
  model?: string;
  media?: Record<string, string>;
  files?: unknown[];
}

export interface ConsumedLandingHomeHandoff {
  id: string;
  createdAt?: number;
  ownerKind: LandingHandoffOwnerKind;
  ownerAccountId: string | null;
  ownerWorkspaceId?: string;
  hasAttachments?: boolean;
  rolloutAutoSend: boolean;
  prompt: string;
  studio?: string;
  mode?: SuperAgentHandoffPayload['mode'];
  model?: string;
  media: Record<string, string>;
}

type HandoffAccountMatch = 'match' | 'mismatch' | 'pending';

type ClaimLandingHomeHandoffResult =
  | { status: 'missing' }
  | { status: 'expired' }
  | { status: 'unavailable'; writeFailed?: boolean }
  | { status: 'unverified-guest' }
  | { status: 'mismatch' }
  | { status: 'bound' }
  | { status: 'claimed-by-other' }
  | { status: 'claimed'; record: ConsumedLandingHomeHandoff; canAutoSend: boolean };

function closeDbQuietly(db: IDBDatabase): void {
  try {
    db.close();
  } catch (error) {
    console.warn('[landingHomeHandoff] failed to close IndexedDB handle', error);
  }
}

export function isHandoffExpired(createdAt: unknown): boolean {
  return typeof createdAt !== 'number' || !Number.isFinite(createdAt) || Date.now() - createdAt >= LANDING_HOME_HANDOFF_TTL_MS;
}

/**
 * Checks whether a landing-page model ID/label belongs to the media (image/video/audio)
 * model catalog rather than a chat/text Agent model.
 */
export function isKnownLandingMediaModel(
  model: string | undefined,
  mode?: SuperAgentHandoffPayload['mode'],
): boolean {
  return Boolean(landingMediaModel(normalizeLandingCloudModelId(model), mode));
}

function landingMediaModel(canonical: string | null | undefined, mode?: SuperAgentHandoffPayload['mode']) {
  const wanted = canonical?.toLowerCase();
  if (!wanted) return;
  return openDesignModels.find(entry =>
    (entry.modelId.toLowerCase() === wanted || entry.label.toLowerCase() === wanted) &&
    (mode !== 'image' && mode !== 'audio' || entry.modality === mode));
}

function readPointerId(): string | null {
  const storage = safeSessionStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(LANDING_HOME_HANDOFF_POINTER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { id?: unknown; createdAt?: unknown } | null;
    if (!parsed || typeof parsed.id !== 'string' || !parsed.id.trim()) {
      storage.removeItem(LANDING_HOME_HANDOFF_POINTER_KEY);
      return null;
    }
    if (isHandoffExpired(parsed.createdAt)) {
      storage.removeItem(LANDING_HOME_HANDOFF_POINTER_KEY);
      return null;
    }
    return parsed.id.trim();
  } catch (error) {
    console.warn('[landingHomeHandoff] failed to read handoff pointer', error);
    return null;
  }
}

export function getOrCreateLandingTabId(): string | null {
  const storage = safeSessionStorage();
  if (storage) {
    try {
      const existing = storage.getItem(LANDING_HOME_TAB_ID_KEY)?.trim();
      if (existing) return existing;
      const created = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      storage.setItem(LANDING_HOME_TAB_ID_KEY, created);
      return storage.getItem(LANDING_HOME_TAB_ID_KEY) === created ? created : null;
    } catch (error) {
      console.warn('[landingHomeHandoff] failed to persist tab id', error);
    }
  }
  return null;
}

/**
 * Guest handoffs may only auto-send inside the same browser tab that wrote the
 * sessionStorage pointer before sign-in (prevents a copied link in another tab
 * on a shared machine from auto-spending another user's credits).
 */
export function isGuestHandoffAuthorizedInCurrentTab(handoffId: string): boolean {
  // Reject tabs opened via `window.open` with a live opener, which clone sessionStorage.
  if (typeof window !== 'undefined' && window.opener !== null) return false;
  const pointer = readPointerId();
  return Boolean(pointer && pointer === handoffId.trim());
}

export function clearLandingHomeHandoffPointer(expectedId?: string): void {
  const storage = safeSessionStorage();
  if (!storage) return;
  try {
    if (expectedId) {
      const current = readPointerId();
      if (current && current !== expectedId.trim()) return;
    }
    storage.removeItem(LANDING_HOME_HANDOFF_POINTER_KEY);
  } catch (error) {
    console.warn('[landingHomeHandoff] failed to clear handoff pointer', error);
  }
}

/**
 * Detects a pending same-origin landing homepage handoff from either the URL
 * (`?home_handoff=<id>`) or the same-tab `sessionStorage` pointer written right
 * before sign-in.
 */
export function peekLandingHomeHandoffId(search: string): string | null {
  try {
    const params = new URLSearchParams(search);
    const fromUrl = params.get('home_handoff')?.trim();
    if (fromUrl) return fromUrl;
  } catch (error) {
    console.warn('[landingHomeHandoff] failed to parse URL search', error);
  }
  return readPointerId();
}

/**
 * Compares the landing draft's owner against the authenticated Studio account's
 * `appUserId` (never Studio's internal `user.id`).
 * - Explicit `guest`: allowed (`'match'`).
 * - Explicit `authenticated`: waits (`'pending'`) until `currentAppUserId` is loaded,
 *   then requires exact equality with `ownerAccountId` (otherwise `'mismatch'`).
 * - Missing/unrecognized `ownerKind`: also require an exact account match for manual prefill.
 */
export function evaluateHandoffAccountMatch(
  handoff: Pick<ConsumedLandingHomeHandoff, 'ownerKind' | 'ownerAccountId'>,
  currentAppUserId: string | null | undefined,
): HandoffAccountMatch {
  if (handoff.ownerKind === 'guest') return 'match';
  if (!handoff.ownerAccountId) return 'mismatch';
  const normalizedCurrent = typeof currentAppUserId === 'string' && currentAppUserId.trim()
    ? currentAppUserId.trim()
    : null;
  if (!normalizedCurrent) return 'pending';
  if (!handoff.ownerAccountId || handoff.ownerAccountId !== normalizedCurrent) return 'mismatch';
  return 'match';
}

function openHandoffDb(): Promise<IDBDatabase | null> {
  return new Promise(resolve => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(LANDING_HOME_HANDOFF_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(LANDING_HOME_HANDOFF_STORE)) {
          db.createObjectStore(LANDING_HOME_HANDOFF_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch (error) {
      console.warn('[landingHomeHandoff] failed to open IndexedDB', error);
      resolve(null);
    }
  });
}

function normalizeMedia(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const result: Record<string, string> = {};
  for (const [key] of MEDIA_PARAM_LABELS) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === 'string' && value.trim()) {
      result[key] = value.trim();
    }
  }
  return result;
}

// IndexedDB returns the whole record. Inspect presence only, never individual files or blobs.
function hasAttachments(record: LandingHomeHandoffRecord) {
  return record.hasAttachments === true || Number(record.fileCount) > 0 || Number(record.attachmentCount) > 0 ||
    [record.files, record.processingUploads].some(list => list != null && (!Array.isArray(list) || list.length > 0));
}

function normalizeOwnerKind(raw: unknown): LandingHandoffOwnerKind {
  if (raw === 'authenticated') return 'authenticated';
  if (raw === 'guest') return 'guest';
  return 'unknown';
}

export function isRolloutAutoSendEnabled(rollout: unknown): boolean {
  return landingRollout(rollout)?.autoSend === true;
}

function toConsumedRecord(record: LandingHomeHandoffRecord): ConsumedLandingHomeHandoff | null {
  const prompt = typeof record.prompt === 'string' ? record.prompt : '';
  const ownerWorkspaceId = typeof record.ownerWorkspaceId === 'string' && WORKSPACE_UUID.test(record.ownerWorkspaceId)
    ? record.ownerWorkspaceId : undefined;
  const attached = hasAttachments(record);
  if (!prompt.trim() && !attached) return null;
  const mode = typeof record.mode === 'string' && VALID_MODES.has(record.mode as NonNullable<SuperAgentHandoffPayload['mode']>)
    ? record.mode as NonNullable<SuperAgentHandoffPayload['mode']>
    : undefined;
  const canonicalModel = normalizeLandingCloudModelId(record.model);
  return {
    id: record.id,
    createdAt: record.createdAt,
    ownerKind: normalizeOwnerKind(record.ownerKind),
    ownerAccountId: typeof record.ownerAccountId === 'string' && record.ownerAccountId.trim()
      ? record.ownerAccountId.trim()
      : null,
    ownerWorkspaceId,
    hasAttachments: attached,
    rolloutAutoSend: isRolloutAutoSendEnabled(record.rollout),
    prompt,
    ...(typeof record.studio === 'string' && record.studio.trim() ? { studio: record.studio.trim() } : {}),
    ...(mode ? { mode } : {}),
    ...(canonicalModel ? { model: canonicalModel } : {}),
    media: normalizeMedia(record.media),
  };
}

/**
 * Peeks a landing handoff record without claiming or deleting it (used to verify
 * account ownership before acquiring the cross-tab processing lock).
 */
export async function readLandingHomeHandoff(id: string, observe?: (rollout: unknown, processingTabId?: string) => void): Promise<ConsumedLandingHomeHandoff | null | 'unavailable' | 'expired'> {
  const trimmedId = id.trim();
  if (!trimmedId) return null;
  const db = await openHandoffDb();
  if (!db) return 'unavailable';
  const record = await new Promise<LandingHomeHandoffRecord | null | 'unavailable'>(resolve => {
    try {
      const tx = db.transaction(LANDING_HOME_HANDOFF_STORE, 'readonly');
      let found: LandingHomeHandoffRecord | null = null;
      const getReq = tx.objectStore(LANDING_HOME_HANDOFF_STORE).get(trimmedId);
      getReq.onsuccess = () => {
        found = (getReq.result as LandingHomeHandoffRecord | undefined) ?? null;
      };
      tx.oncomplete = () => { closeDbQuietly(db); resolve(found); };
      tx.onerror = () => { closeDbQuietly(db); resolve('unavailable'); };
      tx.onabort = () => { closeDbQuietly(db); resolve('unavailable'); };
    } catch {
      closeDbQuietly(db);
      resolve('unavailable');
    }
  });
  if (!record || record === 'unavailable') return record;
  observe?.(record.rollout, record.processingTabId);
  if (isHandoffExpired(record.createdAt)) {
    await deleteLandingHomeHandoff(trimmedId);
    return 'expired';
  }
  return toConsumedRecord(record);
}

export function landingOwnerAccess(record: ConsumedLandingHomeHandoff, owner: HostedAccountIdentity | null) {
  if (owner && evaluateHandoffAccountMatch(record, owner.appUserId) === 'mismatch') return 'mismatch';
  if (record.ownerWorkspaceId !== undefined && owner?.workspaceId && record.ownerWorkspaceId !== owner.workspaceId) return 'mismatch';
  return record.ownerKind === 'authenticated' && owner?.appUserId && owner.workspaceId &&
    record.ownerAccountId === owner.appUserId && record.ownerWorkspaceId === owner.workspaceId ? 'auto' : 'manual';
}

/**
 * Atomically claims a handoff record in a single `readwrite` IndexedDB transaction:
 * - Only the first claim by a matching authenticated owner may allow automatic submission.
 * - A second tab opening the same link sees `processingTabId !== tabId` and gets
 *   `claimed-by-other` so only one tab ever sends.
 * - The same tab refreshing after a claim sees `processingTabId === tabId` and gets
 *   `canAutoSend: false` (prefill only, no duplicate send).
 */
export async function claimLandingHomeHandoff(
  id: string,
  tabId: string | null,
  owner: HostedAccountIdentity | null,
  bindOnly = false,
  uncertainIdentity = false,
): Promise<ClaimLandingHomeHandoffResult> {
  const trimmedId = id.trim();
  if (!trimmedId) return { status: 'missing' };
  const db = await openHandoffDb();
  if (!db) return { status: 'unavailable' };
  return new Promise<ClaimLandingHomeHandoffResult>(resolve => {
    let outcome: ClaimLandingHomeHandoffResult = { status: 'missing' };
    try {
      const tx = db.transaction(LANDING_HOME_HANDOFF_STORE, 'readwrite');
      const store = tx.objectStore(LANDING_HOME_HANDOFF_STORE);
      let writing = false;
      const put = (value: LandingHomeHandoffRecord) => { writing = true; store.put(value); };
      const getReq = store.get(trimmedId);
      getReq.onsuccess = () => {
        const raw = (getReq.result as LandingHomeHandoffRecord | undefined) ?? null;
        if (!raw) {
          outcome = { status: 'missing' };
          return;
        }
        if (isHandoffExpired(raw.createdAt)) {
          store.delete(trimmedId);
          outcome = { status: 'expired' };
          return;
        }
        const parsed = toConsumedRecord(raw);
        if (!parsed) {
          outcome = { status: 'missing' };
          return;
        }
        if (raw.processingTabId && raw.processingTabId !== tabId) {
          outcome = { status: 'claimed-by-other' };
          return;
        }
        // Check the transaction's current record, not just the earlier peek. A guest
        // claim must remain bound even after reload or a failed verification.
        if (raw.guestIdentityUncertain && !raw.processingOwner) {
          // No user was identifiable at first login. Later credentials cannot prove continuity.
          outcome = { status: 'unverified-guest' };
          return;
        }
        if ((raw.processingOwner || parsed.ownerWorkspaceId !== undefined) && !owner) {
          outcome = { status: 'unavailable' };
          return;
        }
        const access = landingOwnerAccess(parsed, owner);
        if (access === 'mismatch' || (raw.processingOwner && owner && conflictsWithLandingOwner(raw.processingOwner, owner))) {
          outcome = { status: 'mismatch' };
          return;
        }
        // Persist the first verified login even while the model directory is loading.
        // Binding alone does not reserve the right to submit.
        if (bindOnly || (owner && !owner.workspaceId)) {
          if (!raw.processingTabId) {
            const guestIdentityUncertain = parsed.ownerKind === 'guest' && (uncertainIdentity || Boolean(owner && !owner.workspaceId));
            const processingOwner = raw.processingOwner?.workspaceId ? raw.processingOwner : owner ?? raw.processingOwner;
            if (guestIdentityUncertain || processingOwner !== raw.processingOwner) {
              put({
                ...raw,
                ...(processingOwner ? { processingOwner } : {}),
                ...(guestIdentityUncertain ? { guestIdentityUncertain } : {}),
              });
            }
          }
          outcome = { status: 'bound' };
          return;
        }
        if (raw.processingTabId) {
          // A legacy guest claim has no durable proof of the first signed-in owner.
          if (owner && !raw.processingOwner) {
            if (parsed.ownerKind === 'guest') {
              outcome = { status: 'unavailable' };
              return;
            }
            put({ ...raw, processingOwner: owner });
          }
          outcome = { status: 'claimed', record: parsed, canAutoSend: false };
          return;
        }
        put({
          ...raw,
          ...(owner ? { processingOwner: owner } : {}),
          // A tab without persistent credentials can bind the owner but cannot own an exclusive lock.
          ...(tabId ? { processingTabId: tabId, processingAt: Date.now() } : { manualOnly: true }),
        });
        const canAutoSend = !parsed.hasAttachments && access === 'auto' && Boolean(tabId) && !raw.manualOnly && !raw.guestIdentityUncertain;
        outcome = { status: 'claimed', record: parsed, canAutoSend };
      };
      tx.oncomplete = () => { closeDbQuietly(db); resolve(outcome); };
      tx.onerror = tx.onabort = () => { closeDbQuietly(db); resolve({ status: 'unavailable', writeFailed: writing }); };
    } catch {
      closeDbQuietly(db);
      resolve({ status: 'unavailable' });
    }
  });
}

export async function deleteLandingHomeHandoff(id: string): Promise<void> {
  const trimmedId = id.trim();
  clearLandingHomeHandoffPointer(trimmedId || undefined);
  if (!trimmedId) return;
  const db = await openHandoffDb();
  if (!db) return;
  await new Promise<void>(resolve => {
    try {
      const tx = db.transaction(LANDING_HOME_HANDOFF_STORE, 'readwrite');
      tx.objectStore(LANDING_HOME_HANDOFF_STORE).delete(trimmedId);
      tx.oncomplete = () => { closeDbQuietly(db); resolve(); };
      tx.onerror = () => { closeDbQuietly(db); resolve(); };
      tx.onabort = () => { closeDbQuietly(db); resolve(); };
    } catch (error) {
      console.warn('[landingHomeHandoff] failed to delete IndexedDB record', error);
      closeDbQuietly(db);
      resolve();
    }
  });
}

export function buildLandingHomeHandoffPayload(
  handoff: ConsumedLandingHomeHandoff,
  options?: { autoSend?: boolean },
): SuperAgentHandoffPayload {
  const contextTags: SuperAgentContextTag[] = [];
  const instructionLines: string[] = [];

  const canonicalModel = normalizeLandingCloudModelId(handoff.model);
  const mediaModel = landingMediaModel(canonicalModel, handoff.mode);
  const modality = mediaModel?.modality ?? (handoff.mode === 'image' || handoff.mode === 'audio' ? handoff.mode
    : handoff.studio === 'image' || handoff.studio === 'audio' ? handoff.studio : 'video');
  if (canonicalModel && mediaModel) {
    contextTags.push({
      kind: 'param',
      label: canonicalModel,
      source: 'explicit',
      optionKey: `${modality}ModelId`,
    });
    instructionLines.push(`Preferred model selected on landing page: ${canonicalModel}`);
  }
  for (const [key, label] of MEDIA_PARAM_LABELS) {
    let value = handoff.media[key];
    if (!value) continue;
    let field = key === 'ratio' && modality === 'image' ? 'aspect_ratio'
      : key === 'sampleRate' ? 'sample_rate' : key === 'format' && modality === 'image' ? 'output_format' : key;
    if (key === 'duration' && mediaModel?.modality === 'audio') {
      if (isSfxModel(mediaModel)) field = 'duration_seconds';
      else if (mediaModel.modelId === 'elevenlabs-music-v2') field = 'music_length_ms';
      // Option keys use the model's wire units. Composer context labels always display seconds.
      const duration = /^(\d+(?:\.\d+)?)\s*(ms|s)?$/i.exec(value);
      if (duration) value = `${Number(duration[1]) / (duration[2]?.toLowerCase() === 'ms' ? 1000 : 1)}s`;
    }
    contextTags.push({
      kind: 'param',
      label: value,
      source: 'explicit',
      optionKey: `${modality}Params.${field}`,
    });
    instructionLines.push(`${label}: ${value}`);
  }

  const autoSend = !handoff.hasAttachments && options?.autoSend === true && handoff.rolloutAutoSend === true;
  const hiddenInstructions = autoSend && instructionLines.length > 0
    ? `[Landing Home Composer Parameters]\n${instructionLines.join('\n')}`
    : undefined;

  return {
    prompt: handoff.prompt,
    ...(handoff.mode ? { mode: handoff.mode } : {}),
    ...(contextTags.length > 0 ? { contextTags } : {}),
    ...(hiddenInstructions ? { hiddenInstructions } : {}),
    newChat: true,
    autoSend,
    requestId: handoff.id,
  };
}
