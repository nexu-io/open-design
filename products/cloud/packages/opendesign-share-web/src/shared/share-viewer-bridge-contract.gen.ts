/** Generated exact OD bridge section; do not hand-edit.
 * Source: packages/contracts/src/api/share.ts @ 4da8402a28d69bffe01c588dca5f7dfb9e03ee48
 * Boundaries: Share page ↔ preview frame bridge through SHARE_BRIDGE_ORDERING_AND_REVOCATION_REQUIRED.
 * Block SHA256 (UTF-8, final LF): 33b4ad9c06c28272a7037422a09ed28c94eaa8f921b2ff8016610cb9bfcda8f8
 * Regenerate: node packages/shared/scripts/generate-share-bridge.mjs --source /path/to/OD --revision 4da8402a28d69bffe01c588dca5f7dfb9e03ee48
 * Verify: same command with --check. Source is git show of the commit, never working-tree bytes.
 */
/* ------------------------------------------------------------------ *
 * Share page ↔ preview frame bridge
 * ------------------------------------------------------------------ */

/**
 * The postMessage envelope between the share page (host) and the previewed
 * artifact (frame).
 *
 * Sent as a JSON STRING, not a structured clone: the frame renders untrusted
 * authored content, and a string forces both sides through an explicit parse
 * and schema check instead of receiving whatever object shape arrives.
 */
/** Strict wire revision: reject v1; never silently negotiate down to it. */
export const SHARE_VIEWER_BRIDGE_VERSION = 2 as const;

export interface ShareViewerBridgeEnvelope {
  version: typeof SHARE_VIEWER_BRIDGE_VERSION;
  type: ShareViewerBridgeMessageType;
  /** See {@link SHARE_BRIDGE_NONCE_IS_FRESHNESS_NOT_PERMISSION}. */
  nonce: string;
  payload: unknown;
}

export const SHARE_VIEWER_BRIDGE_HOST_TO_FRAME = [
  'share:init',
  'share:mode',
  'share:locate',
  'share:pins',
] as const;

export const SHARE_VIEWER_BRIDGE_FRAME_TO_HOST = [
  'share:ready',
  'share:target',
  'share:pin',
  'share:located',
  'share:geometry',
] as const;

export type ShareViewerBridgeMessageType =
  | (typeof SHARE_VIEWER_BRIDGE_HOST_TO_FRAME)[number]
  | (typeof SHARE_VIEWER_BRIDGE_FRAME_TO_HOST)[number];

/**
 * CSS pixels relative to the iframe's OWN viewport, not the page or host.
 * Exact six keys, all finite numbers. Signed positions allow offscreen
 * elements; sizes are nonnegative. Positions, sizes and right/bottom edges
 * are bounded by coordinateAbsMax; viewport dimensions are in (0, viewportMax].
 * Host placement accounts for the iframe's real rect and scale, then clamps
 * its own card to its viewport. Geometry is untrusted layout data, not authority.
 */
export interface ShareBridgeViewportRect {
  left: number;
  top: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
}

/** Exact keys; render label as text, never markup. No identity is transported. */
export interface ShareBridgePinDisplay {
  /** 1–3 ASCII letters/digits/question marks; normally the public pin number. */
  label: string;
  /** Integer index into the fixed shared 30-color palette, never a CSS value. */
  colorIndex: number;
}

/** host → frame. Turns the comment affordance on or off in the frame. */
export interface ShareBridgeInitPayload { enabled: boolean }
/** host → frame. Enters or leaves element-selection mode. */
export interface ShareBridgeModePayload { enabled: boolean }
/** host → frame. Asks the frame to find and highlight one anchored comment. */
export interface ShareBridgeLocatePayload {
  id: string;
  elementId: string;
  selector: string;
}
/**
 * Exact snapshot metadata; nonce + epoch identifies one full pin set.
 * epoch is a positive safe integer, increasing for each snapshot within a nonce.
 * offset and total are nonnegative safe integers; total <= pinsMaxItems.
 * offset + items.length <= total. Positive totals require nonempty chunks;
 * total=0 permits only offset=0 and no items (an atomic clear).
 */
export interface ShareBridgePinsSnapshot {
  epoch: number;
  offset: number;
  total: number;
}

/**
 * host → frame. Exact payload variants: {items} OR {items, snapshot}.
 * Legacy {items} immediately replaces the whole drawn set, including an empty
 * clear; it invalidates pending chunks and fences their epoch against revival.
 * Metadata chunks follow the atomic receiver rules below. Items retain their
 * existing exact keys, original locators and id/display/geometry guards.
 */
export interface ShareBridgePinsPayload {
  snapshot?: ShareBridgePinsSnapshot;
  items: ReadonlyArray<{
    id: string;
    elementId: string;
    selector: string;
    display?: ShareBridgePinDisplay;
    /** Old-publication comments never bind to same-named targets in a newer document. */
    forceGhost?: boolean;
    /** Stored comment geometry, displayed only as untrusted layout fallback. */
    ghostPosition?: ShareBridgeViewportRect;
  }>;
}

/** frame → host. The frame has loaded and will accept the other three types. */
export interface ShareBridgeReadyPayload { }
/** frame → host. The viewer picked an element to comment on. */
export interface ShareBridgeTargetPayload {
  elementId: string;
  selector: string;
  htmlHint: string;
  /** Actual selected element bounds, not bounds of a pin or fabricated hit. */
  rect: ShareBridgeViewportRect;
}
/**
 * frame → host. A drawn pin was activated. Rect is the DRAWN PIN's bounds.
 * found describes the anchor, not whether the pin exists. For found=false,
 * rect must pass isShareBridgeFallbackRect: a visible pin remains activatable.
 */
export interface ShareBridgePinPayload {
  id: string;
  found: boolean;
  rect: ShareBridgeViewportRect;
}
/** frame → host. One locate answer; same anchor/fallback semantics as pin. */
export interface ShareBridgeLocatedPayload extends ShareBridgePinPayload { }

/**
 * frame → host. Updates ONLY an already selected target or pin on scroll,
 * resize or redraw; never selects, focuses, scrolls or submits by itself.
 * Target removal invalidates its selection with found=false/rect=null.
 * Pin removal from the supplied pin set REVOKES it instead of creating a
 * geometry message. An unmatched anchor in that set still has a fallback pin.
 * Each variant has EXACT keys; no htmlHint or display data on updates.
 */
export type ShareBridgeGeometryPayload =
  | ({ kind: 'target'; elementId: string; selector: string } & (
    | { found: true; rect: ShareBridgeViewportRect }
    | { found: false; rect: null }
  ))
  | ({ kind: 'pin' } & ShareBridgePinPayload);

/**
 * The nonce proves FRESHNESS, not permission.
 *
 * It says "this message belongs to the current document load", which is what
 * makes a message from a previous load — after a navigation, a re-render, or
 * a restored bfcache page — discardable instead of acted on.
 *
 * It is NOT an authorization secret, and it cannot be:
 *
 * - Any script running in the SAME document can read it. It defends against
 *   staleness, never against code already inside the frame.
 * - The host cannot observe when a cross-origin frame BEGINS navigating, so
 *   there is a window in which a rotated nonce has not reached the frame yet.
 *   Treating the nonce as a capability would make that window a hole; treating
 *   it as freshness makes it merely a dropped message.
 *
 * Authorization lives where it always lived: the origin check on the message
 * source, and the server's own checks on anything that changes state.
 */
export const SHARE_BRIDGE_NONCE_IS_FRESHNESS_NOT_PERMISSION = true;

/**
 * What must never cross this bridge.
 *
 * The frame renders content the viewer did not write and the host cannot
 * vouch for. Everything the frame is handed becomes readable by that content.
 *
 * - **No `filePath`** — the bridge speaks in elements and ids; which file is
 *   being viewed is the host's business, and the frame has no use for it.
 * - **No credentials, tokens or session material** of any kind.
 * - **No comment bodies** — the frame needs to know WHERE a comment is
 *   anchored, never what it says. Pins carry comment ids and optional bounded
 *   display tokens, never author ids, author keys, names, HTML or CSS. The host
 *   resolves the palette index; the frame uses a fixed palette and textContent.
 *
 * A message that would need any of these is a message that belongs on the
 * host side of the boundary instead.
 */
export const SHARE_BRIDGE_CARRIES_NO_PATHS_BODIES_OR_CREDENTIALS = true;

/**
 * `selector` and `htmlHint` are data, never code.
 *
 * They are matched and displayed. They are never evaluated, never written
 * into the DOM as markup, and never used to build a selector string that is
 * then evaluated. An unparseable or unmatched selector clears the highlight
 * and answers `found: false`; it does not throw the frame into an error path
 * a page could steer.
 */
export const SHARE_BRIDGE_SELECTOR_IS_DATA_NOT_CODE = true;

/**
 * Size and rate ceilings, so one side cannot wedge the other.
 *
 * These bound the transport only. The comment body has no product-level
 * length limit (that decision is recorded elsewhere) and does not travel
 * here, so nothing about these numbers constrains what a person may write.
 */
export const SHARE_BRIDGE_LIMITS = {
  /** A UUID string. */
  nonceLength: 36,
  idMaxLength: 200,
  elementIdMaxLength: 4100,
  selectorMaxLength: 4096,
  htmlHintMaxLength: 2000,
  /** Bounds for positions, dimensions AND right/bottom edges in CSS pixels. */
  coordinateAbsMax: 1_000_000,
  /** Positive iframe viewport dimensions, in CSS pixels. */
  viewportMax: 32_768,
  pinLabelMaxLength: 64,
  paletteSize: 30,
  /** Items in one `share:pins` AND in a complete staged pin snapshot. */
  pinsMaxItems: 200,
  /** Bytes of one serialized envelope. */
  messageMaxBytes: 64 * 1024,
  /** Messages per second, per direction. */
  messagesPerSecond: 20,
} as const;

/** Shared pure guards: consumers still check envelope, origin, nonce and gates. */
function shareBridgeExactRecord(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const own = Object.keys(value);
  return own.length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key));
}

/**
 * Pure exact metadata/count guard, not an item/envelope or temporal validator.
 * Receiver state must enforce epoch freshness, offsets and unique comment ids.
 */
export function isShareBridgePinsSnapshot(value: unknown, itemCount: unknown): value is ShareBridgePinsSnapshot {
  if (!shareBridgeExactRecord(value, ['epoch', 'offset', 'total'])) return false;
  const { epoch, offset, total } = value;
  return typeof epoch === 'number' && Number.isSafeInteger(epoch) && epoch > 0
    && typeof offset === 'number' && Number.isSafeInteger(offset) && offset >= 0
    && typeof total === 'number' && Number.isSafeInteger(total) && total >= 0
    && total <= SHARE_BRIDGE_LIMITS.pinsMaxItems
    && typeof itemCount === 'number' && Number.isSafeInteger(itemCount) && itemCount >= 0
    && offset + itemCount <= total
    && (total === 0 ? offset === 0 && itemCount === 0 : itemCount > 0);
}

export function isShareBridgeViewportRect(value: unknown): value is ShareBridgeViewportRect {
  if (!shareBridgeExactRecord(value, ['left', 'top', 'width', 'height', 'viewportWidth', 'viewportHeight'])) return false;
  const { left, top, width, height, viewportWidth, viewportHeight } = value;
  if (typeof left !== 'number' || !Number.isFinite(left)
    || typeof top !== 'number' || !Number.isFinite(top)
    || typeof width !== 'number' || !Number.isFinite(width)
    || typeof height !== 'number' || !Number.isFinite(height)
    || typeof viewportWidth !== 'number' || !Number.isFinite(viewportWidth)
    || typeof viewportHeight !== 'number' || !Number.isFinite(viewportHeight)) return false;
  const max = SHARE_BRIDGE_LIMITS.coordinateAbsMax;
  return Math.abs(left) <= max && Math.abs(top) <= max
    && width >= 0 && width <= max && height >= 0 && height <= max
    && Math.abs(left + width) <= max && Math.abs(top + height) <= max
    && viewportWidth > 0 && viewportWidth <= SHARE_BRIDGE_LIMITS.viewportMax
    && viewportHeight > 0 && viewportHeight <= SHARE_BRIDGE_LIMITS.viewportMax;
}

/** A missing anchor must not disappear or pretend to have been found. */
export function isShareBridgeFallbackRect(value: unknown): value is ShareBridgeViewportRect {
  return isShareBridgeViewportRect(value) && value.left >= 0 && value.top >= 0
    && value.width > 0 && value.height > 0
    && value.left + value.width <= value.viewportWidth
    && value.top + value.height <= value.viewportHeight;
}

/** One bounded visible grapheme, or the legacy short ASCII pin token.
 * Labels are rendered as textContent, never HTML. Keep controls, whitespace,
 * markup and unbounded combining sequences out of the bridge. */
function isShareBridgePinLabel(label: string): boolean {
  if (/^[A-Za-z0-9?]{1,3}$/.test(label)) return true;
  if (/[<>&]/u.test(label) || !/^[\p{L}\p{N}\p{P}\p{S}][\p{L}\p{N}\p{P}\p{S}\p{M}\u200d\u{E0020}-\u{E007F}]*$/u.test(label)) return false;
  type Segmenter = new (locale: undefined, options: { granularity: 'grapheme' }) => {
    segment(value: string): Iterable<{ segment: string }>;
  };
  const Segmenter = (Intl as typeof Intl & { Segmenter?: Segmenter }).Segmenter;
  if (!Segmenter) return /^\p{L}$/u.test(label);
  const parts = new Segmenter(undefined, { granularity: 'grapheme' }).segment(label)[Symbol.iterator]();
  return parts.next().value?.segment === label && parts.next().done === true;
}

export function isShareBridgePinDisplay(value: unknown): value is ShareBridgePinDisplay {
  return shareBridgeExactRecord(value, ['label', 'colorIndex'])
    && typeof value.label === 'string' && value.label.length >= 1
    && value.label.length <= SHARE_BRIDGE_LIMITS.pinLabelMaxLength
    && isShareBridgePinLabel(value.label)
    && typeof value.colorIndex === 'number' && Number.isInteger(value.colorIndex)
    && value.colorIndex >= 0 && value.colorIndex < SHARE_BRIDGE_LIMITS.paletteSize;
}

/**
 * Fallback placement is local to the runtime and never persisted as an anchor:
 * when no matched/usable anchor or prior visible pin position exists, allocate
 * a deterministic viewport-clamped fallback region ordered by the supplied pin
 * list, with pointer AND keyboard access to every missing pin (scroll/paging
 * when necessary). Never claim found=true for that region. Recompute visible
 * fallback bounds on resize/scroll; do not replay stale viewport coordinates.
 * A hidden/zero-size viewport defers geometry until it can be measured.
 * Do not silently discard an unmatched selector or an otherwise valid pin.
 *
 * Ordering and revocation — the rules that make a stale message harmless.
 *
 * **Gates.** `share:ready` carrying the current nonce must arrive before the
 * host sends `mode`, `locate` or `pins`. A `share:target` is accepted only
 * while the frame is both ready and in selection mode; a `share:located` only
 * for an id the host actually has in flight; a `share:pin` only for an id in
 * the set the host last drew. Each gate exists so that a message which is
 * merely late cannot be mistaken for one that is meaningful.
 *
 * **Geometry gates.** Require enabled + ready + current nonce/source. A pin
 * update requires both membership in the current drawn set AND the currently
 * selected id (selected by an accepted pin or successful locate exchange).
 * A target update requires current selection mode AND an exact match of BOTH
 * elementId and selector to the last accepted, still-selected target. Ignore
 * unsolicited/late updates; a target invalidation clears the selection/card.
 * Changing selection invalidates the previous geometry subscription. Leaving
 * selection mode revokes target updates; clearing a selected pin revokes its
 * updates. The host never treats geometry as a fresh click or locate response.
 * Coalesce changed geometry and obey messagesPerSecond across ALL messages,
 * not per type. No snapshot/metadata polling is introduced by geometry updates.
 *
 * **Atomic pin snapshots.** Preserve the last COMPLETE rendered snapshot while
 * staging at most one epoch and <=200 unique comment ids. A first chunk must
 * have offset=0 and an epoch higher than any completed/fenced or pending epoch;
 * a valid higher epoch replaces only pending state. Continuations must match
 * the pending epoch and immutable total, with offset equal to the staged item
 * count. Reject duplicate ids, duplicate/out-of-order chunks, mismatched totals
 * and stale epochs (including equal completed epochs). Validate the entire
 * chunk before mutation: invalid metadata/items leave rendered AND valid pending
 * state unchanged. Append in supplied order; atomically replace the rendered
 * set only when the staged count equals total, including an empty atomic clear.
 * Legacy {items} atomically replaces immediately, discards pending state and
 * fences its epoch; late chunks must never resurrect it.
 *
 * New hosts use metadata for ALL snapshots, including single packets and clears,
 * with monotonically increasing safe epochs; never wrap/reuse an exhausted epoch
 * within a nonce. This avoids ambiguous metadata/legacy ordering. No ack, retry
 * queue, persistence, capability negotiation or automatic downgrade is implied.
 * Each actual envelope remains <=64KiB and all chunks share the existing 20/s
 * directional budget with other messages. A complete <=200-item snapshot may
 * span multiple envelopes over time; no truncation or locator rewriting is allowed.
 * Same-revision canonical/generated consumers are required: old strict receivers
 * reject metadata fail-closed, not backwards-compatible deployment negotiation.
 *
 * Nonce/frame/identity changes, disabling or revocation discard pending snapshots
 * and stale-epoch bookkeeping along with the existing lifecycle cleanup. Selection
 * mode changes retain their original semantics: merely ending selection does not
 * clear ordinary pins. Source, nonce, readiness and authorization gates apply to
 * every chunk. These are runtime obligations, not proved by the pure shape guard.
 *
 * **Strict schemas.** Envelopes and every payload/nested item use exact keys;
 * pins accept exactly {items} or {items, snapshot}, with snapshot exactly
 * {epoch, offset, total}. Pin-item optional keys remain display, forceGhost and
 * ghostPosition as declared above. Unknown/missing keys and v1 fail
 * closed. A failed handshake must surface bridge unavailability, not a working
 * comment affordance. JSON strings, byte limits and rate ceilings still apply.
 *
 * **Revocation.** A frame load, leaving the view, or any identity change
 * immediately drops the pending selection, the drawn pins and every in-flight
 * locate. Not doing so is how a pin from one viewer's session ends up
 * answering for another's.
 *
 * **Never auto-submit.** Nothing arriving on this bridge may cause a POST on
 * its own. The frame proposes a target; a person decides to comment.
 */
export const SHARE_BRIDGE_ORDERING_AND_REVOCATION_REQUIRED = true;
