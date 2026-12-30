import { fromPublic, readPublicBase, type PublicBase } from '../../../shared/public-base';
import {
  CARRY_CONVERSATION_DRAFT_PREFIX,
  CARRY_GUEST_SEND_DRAFT_KEY,
  CARRY_HOME_DRAFT_KEY,
  CARRY_PENDING_DRAFT_KEY,
  CARRY_PRIVATE_SCOPE_KEY,
  CARRY_STUDIO_DRAFTS_KEY,
  DRAFT_CARRY_EXPECTED_KEY,
  DRAFT_CARRY_EXPECTED_TTL_MS,
  decodeDraftCarry,
  draftCarryArea,
  readDraftCarryHash,
  type DraftCarryArea,
} from '../../../shared/draft-carry';
import { bindStudioStorage, PENDING_DRAFT_TTL_MS } from '../motion/studioDraftSession';
import { safeLocalStorage, safeSessionStorage } from './safeStorage';

/**
 * Merged host side of the draft carry (see `shared/draft-carry.ts`): before any route renders, write the drafts
 * carried in `#og_carry` back to this origin's storage, then remove the fragment from the address bar.
 *
 * Only active when the document carries the public base element (the merged-site switch). Without it the function
 * returns `disabled` and touches neither storage nor history.
 *
 * A carry is only accepted by the tab that started the handoff: the merged host calls `expectDraftCarry()` right before
 * its full-page jump to `{authPrefix}/auth/legacy-handoff/start`, which records a short-lived marker in this origin's
 * sessionStorage (per tab, unreadable and unwritable by other origins). Without a fresh marker the fragment is cleared
 * and discarded (`unexpected`), so a crafted link cannot seed drafts. The marker is consumed on every carry.
 *
 * Carried drafts lose both autoResume and autoSend so that the user resumes them manually.
 *
 * Merge rules (a value already on this host is never replaced by an older carried one):
 * - sign-in pending draft and Game Studio guest draft: written when this host has none, or when the carried `savedAt`
 *   is newer. An existing draft without `savedAt` counts as newer. An expired pending draft (30 minutes) is skipped.
 * - generation workspace drafts: merged per draft key; existing keys win.
 * - Motion home and conversation drafts (plain text): written only when this host has no non-empty value.
 * - Conversation drafts are account-private: they are written only when the carried account scope equals this host's
 *   scope, or when this host has no scope yet (the carried scope is then written too). If a different account then
 *   signs in here, the existing account boundary removes them as it does for any other private draft.
 *
 * `returnTo` in the pending and guest drafts is rewritten for this host: it stays a root-relative internal path (a
 * public `/studio/...` path is translated back to its internal form, anything else falls back to `/`), so
 * `matchesAuthReturnPath` resolves it against this origin and keeps its origin check unchanged. `savedAt` is kept, so
 * the 30-minute expiry continues from when the user saved the draft on the original host.
 */

export type DraftCarryStatus = 'disabled' | 'absent' | 'unexpected' | 'invalid' | 'applied';

export interface DraftCarryResult {
  readonly status: DraftCarryStatus;
  /** Storage keys written on this host. */
  readonly written: readonly string[];
  /** Carried keys left alone because this host already had a newer value, or the carried value was unusable. */
  readonly skipped: readonly string[];
}

export interface ApplyDraftCarryOptions {
  readonly base?: PublicBase | null;
  readonly location?: Pick<Location, 'pathname' | 'search' | 'hash'>;
  readonly history?: Pick<History, 'replaceState' | 'state'>;
  readonly sessionStorage?: Storage | null;
  readonly localStorage?: Storage | null;
  readonly now?: number;
}

type ProductCarry = { scope: string; products: readonly unknown[] };
let carriedProducts: ProductCarry | null = null;

/** The "My products" entries carried with the drafts, handed to their owner once. */
export function takeCarriedProducts(): ProductCarry | null {
  const products = carriedProducts;
  carriedProducts = null;
  return products;
}

type JsonRecord = Record<string, unknown>;

function parseRecord(raw: string | null): JsonRecord | null {
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as JsonRecord : null;
  } catch {
    // fail-open: an unparsable stored value counts as absent.
    return null;
  }
}

function carryDisabled(): boolean {
  return Boolean(globalThis.document?.head?.querySelector('meta[name="od-disable-draft-carry"]'));
}

/** Records that this tab is about to start the legacy handoff, so the carry it brings back is accepted once. */
export function expectDraftCarry(storage: Storage | null = safeSessionStorage(), now = Date.now()): void {
  try {
    if (carryDisabled()) return;
    storage?.setItem(DRAFT_CARRY_EXPECTED_KEY, String(now));
  } catch {
    // fail-open: without the marker the carried drafts are discarded; sign-in itself is unaffected.
  }
}

/** Consumes the marker; true when this tab started a handoff within the allowed window. */
function consumeExpectedCarry(storage: Storage | null, now: number): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(DRAFT_CARRY_EXPECTED_KEY);
    storage.removeItem(DRAFT_CARRY_EXPECTED_KEY);
    const startedAt = raw === null ? Number.NaN : Number(raw);
    return Number.isFinite(startedAt) && now >= startedAt && now - startedAt <= DRAFT_CARRY_EXPECTED_TTL_MS;
  } catch {
    // fail-open: an unreadable marker means the carry was not requested here; it is discarded.
    return false;
  }
}

const UNSAFE_PATH_CHARACTERS = /[\\\u0000-\u001f\u007f]/;

function isInternalPath(value: string, origin: string): boolean {
  if (!value.startsWith('/') || value.startsWith('//') || UNSAFE_PATH_CHARACTERS.test(value)) return false;
  try {
    return new URL(value, origin).origin === origin;
  } catch {
    // fail-open: an unparsable path is not internal; the caller falls back to `/`.
    return false;
  }
}

/** Root-relative internal path for this host, validated before and after translation; `/` otherwise. */
export function mergedHostReturnTo(value: unknown, base: PublicBase | null): string {
  const origin = base?.origin ?? 'http://internal.invalid';
  if (typeof value !== 'string' || !isInternalPath(value, origin)) return '/';
  const internal = fromPublic(value, base);
  return isInternalPath(internal, origin) ? internal : '/';
}

function savedAt(record: JsonRecord | null): number | null {
  return record && typeof record.savedAt === 'number' && Number.isFinite(record.savedAt) ? record.savedAt : null;
}

/** A missing time on either side leaves this host's draft alone. */
function isNewer(carried: JsonRecord, own: JsonRecord | null): boolean {
  if (!own) return true;
  const ownAt = savedAt(own);
  const carriedAt = savedAt(carried);
  return ownAt !== null && carriedAt !== null && carriedAt > ownAt;
}

// Matches the slots in guestDraftStore: the main composer keeps one draft per studio.
const ownerOf = (draft: JsonRecord) => `${draft.composer ?? 'agent'}:${(draft.composer ?? 'agent') === 'agent' && draft.modeId || ''}`;

function guestDrafts(record: JsonRecord | null): JsonRecord[] {
  if (!record) return [];
  const { parked, ...current } = record;
  return [current, ...(Array.isArray(parked) ? parked.filter((item): item is JsonRecord => Boolean(item) && typeof item === 'object') : [])];
}

interface MergeContext {
  readonly base: PublicBase;
  readonly now: number;
  readonly existing: string | null;
}

/** The value to store for a carried key, or null to leave this host's value alone. */
function mergeValue(key: string, carried: string, context: MergeContext): string | null {
  const { existing, base, now } = context;
  if (key === CARRY_PENDING_DRAFT_KEY || key === CARRY_GUEST_SEND_DRAFT_KEY) {
    const draft = parseRecord(carried);
    if (!draft) return null;
    if (key === CARRY_PENDING_DRAFT_KEY) {
      const carriedAt = savedAt(draft);
      if (typeof draft.idempotencyKey !== 'string' || carriedAt === null || now - carriedAt > PENDING_DRAFT_TTL_MS) return null;
    } else if (typeof draft.text !== 'string') {
      return null;
    }
    const current = parseRecord(existing);
    const rewrite = ({ autoResume: _ignored, autoSend: _send, ...rest }: JsonRecord) =>
      rest.returnTo === undefined ? rest : { ...rest, returnTo: mergedHostReturnTo(rest.returnTo, base) };
    if (key === CARRY_PENDING_DRAFT_KEY) return isNewer(draft, current) ? JSON.stringify(rewrite(draft)) : null;
    // Each editor keeps its newer draft, whichever host saved it.
    const here = guestDrafts(current);
    const newer = guestDrafts(draft).filter(item => isNewer(item, here.find(own => ownerOf(own) === ownerOf(item)) ?? null));
    if (!newer.length) return null;
    const kept = here.filter(own => !newer.some(item => ownerOf(item) === ownerOf(own)));
    const added = newer.map(rewrite);
    const [first, ...parked] = kept[0] && kept[0] === here[0] && !isNewer(newer[0]!, kept[0]) ? [...kept, ...added] : [...added, ...kept];
    return JSON.stringify(parked.length ? { ...first, parked: parked.map(({ autoSend: _send, ...item }) => item) } : first);
  }
  if (key === CARRY_STUDIO_DRAFTS_KEY) {
    const drafts = parseRecord(carried);
    if (!drafts) return null;
    const current = parseRecord(existing) ?? {};
    let added = false;
    const merged: JsonRecord = { ...current };
    for (const [draftKey, draft] of Object.entries(drafts)) {
      if (draftKey in current || !draft || typeof draft !== 'object' || Array.isArray(draft)) continue;
      merged[draftKey] = draft;
      added = true;
    }
    return added ? JSON.stringify(merged) : null;
  }
  if (key === CARRY_HOME_DRAFT_KEY || key.startsWith(CARRY_CONVERSATION_DRAFT_PREFIX)) {
    if (existing?.trim() || !carried.trim()) return null;
    return carried;
  }
  return null;
}

function clearCarryFragment(
  location: Pick<Location, 'pathname' | 'search'>,
  history: Pick<History, 'replaceState' | 'state'> | undefined,
  rest: string,
): void {
  try {
    history?.replaceState(history.state, '', `${location.pathname}${location.search}${rest}`);
  } catch {
    // fail-open: history is locked in some embedded frames; the fragment is already consumed and never re-applied.
  }
}

/** Whether carried conversation drafts may be written under this host's account scope; see the module comment. */
function conversationScope(
  carried: string | undefined,
  local: Storage | null,
  needed: boolean,
): { allowed: boolean; write: string | null } {
  const carriedScope = carried?.trim() || null;
  if (!needed || !carriedScope || !local) return { allowed: false, write: null };
  let current: string | null;
  try {
    current = local.getItem(CARRY_PRIVATE_SCOPE_KEY)?.trim() || null;
  } catch {
    // fail-open: an unreadable scope cannot be matched, so conversation drafts are not written.
    return { allowed: false, write: null };
  }
  if (current === null) return { allowed: true, write: carriedScope };
  return { allowed: current === carriedScope, write: null };
}

export function applyDraftCarry(options: ApplyDraftCarryOptions = {}): DraftCarryResult {
  const base = options.base !== undefined ? options.base : readPublicBase();
  const location = options.location ?? globalThis.location;
  if (!base || !location) return { status: 'disabled', written: [], skipped: [] };
  const { value, rest } = readDraftCarryHash(location.hash);
  if (value === null) return { status: 'absent', written: [], skipped: [] };
  const history = options.history ?? globalThis.history;
  try {
    if (carryDisabled()) return { status: 'disabled', written: [], skipped: [] };
    const areas: Record<DraftCarryArea, Storage | null> = {
      sessionStorage: options.sessionStorage !== undefined ? options.sessionStorage : safeSessionStorage(),
      localStorage: options.localStorage !== undefined ? options.localStorage : safeLocalStorage(),
    };
    const now = options.now ?? Date.now();
    if (!consumeExpectedCarry(areas.sessionStorage, now)) return { status: 'unexpected', written: [], skipped: [] };
    const payload = decodeDraftCarry(value);
    if (!payload) return { status: 'invalid', written: [], skipped: [] };
    const written: string[] = [];
    const skipped: string[] = [];
    const conversationKeys = Object.keys(payload.drafts).filter(key => key.startsWith(CARRY_CONVERSATION_DRAFT_PREFIX));
    const sessionKeys = [CARRY_STUDIO_DRAFTS_KEY, CARRY_GUEST_SEND_DRAFT_KEY, CARRY_PENDING_DRAFT_KEY];
    const scope = conversationScope(payload.drafts[CARRY_PRIVATE_SCOPE_KEY], areas.localStorage,
      conversationKeys.length > 0 || sessionKeys.some(key => key in payload.drafts));
    if (scope.write) {
      try {
        areas.localStorage!.setItem(CARRY_PRIVATE_SCOPE_KEY, scope.write);
        written.push(CARRY_PRIVATE_SCOPE_KEY);
      } catch {
        // fail-open: without the scope the conversation drafts would be dropped at the account boundary; skip them.
        scope.allowed = false;
      }
    }
    for (const [key, carried] of Object.entries(payload.drafts)) {
      if (key === CARRY_PRIVATE_SCOPE_KEY) continue;
      if (key.startsWith(CARRY_CONVERSATION_DRAFT_PREFIX) && !scope.allowed) {
        skipped.push(key);
        continue;
      }
      const storage = areas[draftCarryArea(key) ?? 'localStorage'];
      try {
        if (storage && sessionKeys.includes(key)) {
          const owner = areas.localStorage?.getItem(CARRY_PRIVATE_SCOPE_KEY) ?? null;
          if (!scope.allowed && (owner || payload.drafts[CARRY_PRIVATE_SCOPE_KEY])) {
            skipped.push(key);
            continue;
          }
          bindStudioStorage(storage, areas.localStorage, owner);
        }
        const next = storage ? mergeValue(key, carried, { base, now, existing: storage.getItem(key) }) : null;
        if (storage && next !== null) {
          storage.setItem(key, next);
          written.push(key);
        } else {
          skipped.push(key);
        }
      } catch {
        // fail-open: storage quota or a disabled area loses this one draft; the others are still written.
        skipped.push(key);
      }
    }
    const owner = payload.drafts[CARRY_PRIVATE_SCOPE_KEY]?.trim();
    carriedProducts = owner && payload.products?.length ? { scope: owner, products: payload.products } : null;
    return { status: 'applied', written, skipped };
  } finally {
    // Clear right after the write-back, including for a discarded value, so a reload or a copied URL never re-applies it.
    clearCarryFragment(location, history, rest);
  }
}
