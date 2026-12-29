/**
 * Hooks of the application host's hand-off page, which carries local data to the merged host in the URL fragment
 * `#og_carry=<base64url(UTF-8 JSON)>`. The fragment never reaches a server or an access log.
 *
 * Contract (merged-site hand-off, A/B/C):
 * - Drafts (B, `shared/draft-carry.ts`): `DRAFT_CARRY_COLLECTOR_SOURCE`, a self-contained function source called as
 *   `(source)(window, { products })`. It reads the drafts and the account scope, applies the size limit and priorities,
 *   and returns `{ value }`, the base64url fragment value (empty when there is nothing to carry).
 * - Products: the production collector takes window. Optional test readers take localStorage.
 */
/** Upper bound of the fragment value the page appends (base64url characters), as in `shared/draft-carry.ts`. */
export const LEGACY_HANDOFF_CARRY_MAX_CHARS = 32 * 1024;

/** Source of `(win, { products }) => { value: string }`; must not reference anything outside itself. */
export type LegacyHandoffCarryCollectorSource = string;

/** Reads the "My products" list; self-contained, inlined with `Function#toString`. */
export type LegacyHandoffProductCollector = (local: Storage) => unknown[];
