// Generated exact OD share.ts blocks from e095718c9a806963fa42ecb06f76aa9d0f5ca359 (includes 4b47d9799e).
// Boundaries: An OPEN share page docblock through ANNOUNCES_NEW_VERSION; Sync cadence through EOF.
// Generation: git show SHA:packages/contracts/src/api/share.ts, slice those boundaries verbatim.
// Block SHA256: 58dea4e393c6ae9d89200c4ce527b13cdf78dd6666daa698a7d3db9261a6fa76, 162149c7faec857b58876f9595def89f55edc28f0d1ef2c862e884e2e91460ea
// Do not hand-edit fields or upstream docblocks. Historical leading doc sentence is upstream verbatim.

/**
 * An OPEN share page does not poll for a newer snapshot. The viewer refreshes.
 *
 * ## The link is stable; what it points at moves
 *
 * A snapshot is immutable, but the share link is NOT a snapshot address — it
 * is a stable alias whose pointer the owner advances when they update. The
 * toast after a successful update says as much: "viewers see the latest
 * version after refreshing". A failed update leaves the server-side pointer
 * where it was, which is only a meaningful guarantee because there IS a
 * pointer. Stop-then-resume likewise restores the SAME link and mints no new
 * snapshot.
 *
 * So a share URL keeps working across updates, and a viewer who reloads gets
 * the current version.
 *
 * An open page DOES learn that a new version exists: the share page's poll
 * (see {@link SHARE_SYNC_INTERVALS_MS.sharePagePoll}) carries the share
 * version alongside comments, and a version increase raises a toast — the
 * owner deployed something new. See {@link SHARE_PAGE_ANNOUNCES_NEW_VERSION}.
 *
 * ⚠️ This constant previously read `false` with a docblock asserting "no
 * version poll, no second request, no push". That was wrong against D113 Q2
 * (product-set, 09-20), which had already decided the share page polls
 * comments AND share version every 30s. Corrected 2026-09-22.
 */
export const SHARE_SNAPSHOT_DISCOVERY_IN_P0 = true;

/**
 * A new deployment announces itself; it does not take over the page.
 *
 * When the polled share version increases, the viewer gets a toast saying a
 * new version has been deployed, with reloading left to them.
 *
 * ## Why it must not reload on its own
 *
 * The viewer may be part-way through writing a comment. Reloading discards
 * that draft to show them something they did not ask for at a moment they did
 * not choose — the page would be punishing them for the owner's timing. The
 * whole point of the stable alias is that the link keeps working; nothing
 * about a new version is urgent enough to interrupt someone mid-sentence.
 *
 * So: announce, and let them pick the moment.
 */
export const SHARE_PAGE_ANNOUNCES_NEW_VERSION = true;

/* ------------------------------------------------------------------ *
 * Sync cadence
 * ------------------------------------------------------------------ */

/**
 * Three different intervals, for three different operations.
 *
 * They were repeatedly read as one contested number. They are not: two are
 * downstream pulls on different surfaces, and the third is the upstream relay
 * going the other way.
 */
export const SHARE_SYNC_INTERVALS_MS = {
  /**
   * Share page → server, for comments and share version. 30s (D113 Q2,
   * product-set; the earlier 5s and D80's 10s are both void). Polling STOPS
   * while the page is hidden.
   */
  sharePagePoll: 30_000,
  /**
   * OD client fallback poll while SSE is connected. SSE carries the change in
   * practice; this is the floor when it does not. (D80, unaffected by D113.)
   */
  clientFallbackWithSse: 30_000,
  /** OD client poll when SSE is disconnected — the only path left, so faster. */
  clientFallbackWithoutSse: 5_000,
} as const;

/**
 * Sending a comment UP to the cloud may be faster than any of those.
 *
 * Ruled 2026-09-22: the 30s figure is the PAGE REFRESH, and the upward relay
 * is a separate question that may be quicker.
 *
 * No number is frozen here, deliberately. The downstream intervals are
 * budgets — each poll is a request from every open page, so the cost of
 * shortening them scales with viewers. The upward relay fires on an action a
 * person just took: it is bounded by how often people write comments, not by
 * how many pages are open, so the same reasoning does not apply and the
 * ceiling that produced 30s is not the ceiling here.
 *
 * Pick the value from the relay's own constraints — batching, backoff,
 * retry pressure on the API — not by copying a poll interval.
 */
export const SHARE_COMMENT_UPSTREAM_MAY_BE_FASTER_THAN_POLL = true;
