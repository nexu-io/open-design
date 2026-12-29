/**
 * Draft carry for the merged-site host move: unsent local drafts travel from the original host to the merged host in
 * the URL fragment of the sign-in handoff (`#og_carry=<base64url(JSON)>`). The fragment never reaches a server or an
 * access log.
 *
 * - The original host's handoff page runs `DRAFT_CARRY_COLLECTOR_SOURCE` (a self-contained script, so the server can
 *   inline it under its nonce CSP) in the same tab that wrote the drafts. sessionStorage is per tab, and the handoff is
 *   a full-page navigation in that tab, so session drafts are readable there.
 * - The merged host validates the fragment with `decodeDraftCarry` before any route renders and writes the drafts back
 *   (`studio/src/utils/draftCarry.ts`).
 *
 * Payload: `{ v: 1, drafts: { [storageKey]: string }, products?: unknown[] }`. Draft values are the raw storage strings,
 * so a value written back is byte-for-byte what the original host stored (minus inline binary data, see below).
 *
 * Browser safe: no Node built-ins and no imports.
 */

const DRAFT_CARRY_PARAM = 'og_carry';
const DRAFT_CARRY_VERSION = 1;
/** Upper bound for the encoded fragment value (base64url characters). */
export const DRAFT_CARRY_MAX_BYTES = 32 * 1024;

export const CARRY_PENDING_DRAFT_KEY = 'openmotion.auth.pending-draft.v1';
export const CARRY_GUEST_SEND_DRAFT_KEY = 'om:sa-guest-send-draft';
export const STUDIO_DRAFT_OWNER_KEY = 'om:studio-draft-owner';
export const STUDIO_LOGOUT_REVISION = 'om:studio-logout-revision';
export const CARRY_STUDIO_DRAFTS_KEY = 'openmotion.studio.drafts.v1';
export const CARRY_HOME_DRAFT_KEY = 'motion.home.draft.v1';
export const CARRY_CONVERSATION_DRAFT_PREFIX = 'motion.conversation.draft.v1:';
/**
 * Account scope (`<userId>:<workspaceId>`) that owns the account-private conversation drafts. The merged host writes
 * conversation drafts only under the same scope, or under this scope when it has none yet, so its existing account
 * boundary (`clearPrivateAccountStorage`) still removes them if a different account signs in.
 */
export const CARRY_PRIVATE_SCOPE_KEY = 'om:swr:v1:private-scope';

/**
 * sessionStorage marker the merged host writes right before it starts the legacy handoff in a tab (value: epoch ms).
 * The write-back only accepts a carry in a tab holding a fresh marker; see `studio/src/utils/draftCarry.ts`.
 */
export const DRAFT_CARRY_EXPECTED_KEY = 'og:draft-carry-expected';
/** How long a started handoff may take before its carry is refused. */
export const DRAFT_CARRY_EXPECTED_TTL_MS = 10 * 60_000;

export type DraftCarryArea = 'sessionStorage' | 'localStorage';

/** Storage area of every carried key; the merged host writes each value back to the same area. */
const DRAFT_CARRY_AREAS: Readonly<Record<string, DraftCarryArea>> = Object.freeze({
  [CARRY_PENDING_DRAFT_KEY]: 'sessionStorage',
  [CARRY_GUEST_SEND_DRAFT_KEY]: 'sessionStorage',
  [CARRY_STUDIO_DRAFTS_KEY]: 'sessionStorage',
  [CARRY_HOME_DRAFT_KEY]: 'localStorage',
  [CARRY_PRIVATE_SCOPE_KEY]: 'localStorage',
});

/** Conversation IDs are UUIDs today; accept any short token-like ID and nothing that could escape the key namespace. */
const CONVERSATION_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export function draftCarryArea(key: string): DraftCarryArea | null {
  if (Object.prototype.hasOwnProperty.call(DRAFT_CARRY_AREAS, key)) return DRAFT_CARRY_AREAS[key] ?? null;
  if (key.startsWith(CARRY_CONVERSATION_DRAFT_PREFIX)
    && CONVERSATION_ID_PATTERN.test(key.slice(CARRY_CONVERSATION_DRAFT_PREFIX.length))) {
    return 'localStorage';
  }
  return null;
}

export interface DraftCarryPayload {
  readonly v: typeof DRAFT_CARRY_VERSION;
  readonly drafts: Readonly<Record<string, string>>;
  readonly products?: readonly unknown[];
}

export interface DraftCarryCollection {
  /** base64url fragment value; empty when there is nothing to carry. */
  readonly value: string;
  /** Number of drafts (and product entries) left behind to stay under the size limit. */
  readonly dropped: number;
  /** Storage keys left behind, plus `products[<index>]` for product entries. */
  readonly droppedKeys: readonly string[];
  /** Length of `value`. */
  readonly bytes: number;
}

export interface DraftCarryCollectOptions {
  /** Verified account on the handoff page, when available. */
  readonly expectedScope?: string;
  /** C path: the "My products" list, carried after the drafts it outranks. */
  readonly products?: readonly unknown[];
  /** Tests only: a smaller size limit. */
  readonly maxBytes?: number;
}

/**
 * Collector run by the original host's handoff page. Plain ES2017 with no outer references, so it can be inlined
 * verbatim: `(${DRAFT_CARRY_COLLECTOR_SOURCE})(window, { products })` returns a `DraftCarryCollection`.
 *
 * Priority, highest first (lower entries are dropped first when the encoded value exceeds the limit): the account
 * scope (a few bytes, needed for conversation drafts), sign-in pending draft, Game Studio guest draft, generation workspace drafts, Motion home draft, products, then
 * conversation drafts in key order. Every entry that does not fit is skipped and counted; smaller later entries may
 * still fit. Inline binary data (`data:` and `blob:` URLs) is removed from JSON drafts: reference images travel as
 * workspace asset references only, and `blob:` URLs are bound to the original origin anyway.
 */
export const DRAFT_CARRY_COLLECTOR_SOURCE = `function collectOgCarry(win, options) {
  var opts = options || {};
  var max = typeof opts.maxBytes === 'number' && opts.maxBytes > 0 ? opts.maxBytes : ${DRAFT_CARRY_MAX_BYTES};
  var conversationPrefix = ${JSON.stringify(CARRY_CONVERSATION_DRAFT_PREFIX)};
  var conversationId = ${CONVERSATION_ID_PATTERN.toString()};
  function read(area, key) {
    try { var value = win[area].getItem(key); return typeof value === 'string' ? value : null; } catch (e) { return null; }
  }
  function strip(value) {
    if (typeof value === 'string') return /^(?:data|blob):/i.test(value) ? undefined : value;
    if (Array.isArray(value)) {
      var list = [];
      for (var i = 0; i < value.length; i++) { var item = strip(value[i]); if (item !== undefined) list.push(item); }
      return list;
    }
    if (value && typeof value === 'object') {
      var copy = {};
      for (var name in value) {
        if (!Object.prototype.hasOwnProperty.call(value, name)) continue;
        var field = strip(value[name]);
        if (field !== undefined) copy[name] = field;
      }
      return copy;
    }
    return value;
  }
  function json(raw, guest) {
    if (raw === null) return null;
    try {
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      if (guest) delete parsed.autoSend;
      return JSON.stringify(strip(parsed));
    } catch (e) { return null; }
  }
  function text(raw) { return raw !== null && raw.trim() ? raw : null; }
  function encode(payload) {
    var bytes = new TextEncoder().encode(JSON.stringify(payload));
    var binary = '';
    for (var i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(binary).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
  }
  var drafts = {};
  var payload = { v: ${DRAFT_CARRY_VERSION}, drafts: drafts };
  var dropped = [];
  var hasContent = false;
  function fits() { return encode(payload).length <= max; }
  function add(key, value) {
    if (value === null) return;
    drafts[key] = value;
    if (fits()) { if (key !== ${JSON.stringify(CARRY_PRIVATE_SCOPE_KEY)}) hasContent = true; return; }
    delete drafts[key];
    dropped.push(key);
  }
  // The session may have missed an account change while the tab was away.
  var scope = text(read('localStorage', ${JSON.stringify(CARRY_PRIVATE_SCOPE_KEY)}));
  add(${JSON.stringify(CARRY_PRIVATE_SCOPE_KEY)}, scope);
  var revision = read('localStorage', ${JSON.stringify(STUDIO_LOGOUT_REVISION)});
  var owner = read('sessionStorage', ${JSON.stringify(STUDIO_DRAFT_OWNER_KEY)});
  var matchesAccount = !scope || (drafts[${JSON.stringify(CARRY_PRIVATE_SCOPE_KEY)}] && (!opts.expectedScope || scope === opts.expectedScope));
  var bound = owner === JSON.stringify([scope, scope, revision]);
  if (matchesAccount && (bound || (!owner && !opts.expectedScope))) {
    add(${JSON.stringify(CARRY_PENDING_DRAFT_KEY)}, json(read('sessionStorage', ${JSON.stringify(CARRY_PENDING_DRAFT_KEY)})));
    add(${JSON.stringify(CARRY_GUEST_SEND_DRAFT_KEY)}, json(read('sessionStorage', ${JSON.stringify(CARRY_GUEST_SEND_DRAFT_KEY)}), true));
  }
  if (matchesAccount && bound) {
    add(${JSON.stringify(CARRY_STUDIO_DRAFTS_KEY)}, json(read('sessionStorage', ${JSON.stringify(CARRY_STUDIO_DRAFTS_KEY)})));
  }
  add(${JSON.stringify(CARRY_HOME_DRAFT_KEY)}, text(read('localStorage', ${JSON.stringify(CARRY_HOME_DRAFT_KEY)})));
  if (Array.isArray(opts.products) && opts.products.length) {
    payload.products = opts.products.slice();
    while (payload.products.length && !fits()) dropped.push('products[' + (payload.products.length - 1) + ']'), payload.products.pop();
    if (payload.products.length) hasContent = true; else delete payload.products;
  }
  var conversationKeys = [];
  try {
    for (var k = 0; k < win.localStorage.length; k++) {
      var key = win.localStorage.key(k);
      if (key && key.indexOf(conversationPrefix) === 0 && conversationId.test(key.slice(conversationPrefix.length))) conversationKeys.push(key);
    }
  } catch (e) { conversationKeys = []; }
  conversationKeys.sort();
  for (var c = 0; c < conversationKeys.length; c++) add(conversationKeys[c], text(read('localStorage', conversationKeys[c])));
  var value = hasContent ? encode(payload) : '';
  return { value: value, dropped: dropped.length, droppedKeys: dropped, bytes: value.length };
}`;

interface CarryWindow {
  readonly sessionStorage: Storage;
  readonly localStorage: Storage;
}

/** Runs the collector in the current realm (tests and the stub handoff page share this exact source). */
export function collectDraftCarry(win: CarryWindow, options: DraftCarryCollectOptions = {}): DraftCarryCollection {
  // The collector is a fixed module constant, never user input.
  const collect = new Function(`return (${DRAFT_CARRY_COLLECTOR_SOURCE});`)() as (w: CarryWindow, o: DraftCarryCollectOptions) => DraftCarryCollection;
  return collect(win, options);
}

/** `#og_carry=<value>` for a collection, or an empty string when there is nothing to carry. */
export function draftCarryFragment(collection: Pick<DraftCarryCollection, 'value'>): string {
  return collection.value ? `#${DRAFT_CARRY_PARAM}=${collection.value}` : '';
}

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

function decodeBase64Url(value: string): string | null {
  if (!BASE64URL_PATTERN.test(value) || value.length % 4 === 1) return null;
  try {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // fail-open: a value that is not base64url UTF-8 is not a carry; the caller discards it.
    return null;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

/**
 * Validates and decodes a fragment value. Returns null, discarding the whole carry, for a value over the size limit,
 * a wrong version, unknown top-level fields, an unknown storage key or a non-string draft value.
 */
export function decodeDraftCarry(value: string): DraftCarryPayload | null {
  if (!value || value.length > DRAFT_CARRY_MAX_BYTES) return null;
  const json = decodeBase64Url(value);
  if (json === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    // fail-open: malformed JSON is not a carry; the caller discards it.
    return null;
  }
  if (!isPlainObject(parsed) || parsed.v !== DRAFT_CARRY_VERSION || !isPlainObject(parsed.drafts)) return null;
  if (Object.keys(parsed).some(key => key !== 'v' && key !== 'drafts' && key !== 'products')) return null;
  if (parsed.products !== undefined && !Array.isArray(parsed.products)) return null;
  const drafts: Record<string, string> = {};
  for (const [key, draft] of Object.entries(parsed.drafts)) {
    if (!draftCarryArea(key) || typeof draft !== 'string') return null;
    drafts[key] = draft;
  }
  return {
    v: DRAFT_CARRY_VERSION,
    drafts,
    ...(parsed.products !== undefined ? { products: parsed.products as unknown[] } : {}),
  };
}

/** Splits `#og_carry=<value>` out of a location hash; `rest` is the hash to keep (with `#`, or empty). */
export function readDraftCarryHash(hash: string): { readonly value: string | null; readonly rest: string } {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!raw) return { value: null, rest: '' };
  const parts = raw.split('&');
  const prefix = `${DRAFT_CARRY_PARAM}=`;
  const index = parts.findIndex(part => part.startsWith(prefix));
  if (index < 0) return { value: null, rest: hash };
  const value = parts[index]!.slice(prefix.length);
  parts.splice(index, 1);
  const kept = parts.filter(Boolean).join('&');
  return { value, rest: kept ? `#${kept}` : '' };
}
