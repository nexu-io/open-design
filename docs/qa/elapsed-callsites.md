# OPEND-3378: the ten `elapsed()` consumers in the touchpoint lifecycle

The markers C1–C10 in `apps/web/src/components/touchpoint-lifecycle.ts`
identify the ten uses of elapsed time at the original decision points.

## Clocks

- `monotonicElapsed(start)`: non-negative `performance.now()` delta.
  Monotonic expiry is final.
- `elapsed(start)`: the larger of the monotonic delta and the wall
  delta `Date.now() - start.wall`. Both clocks are kept; neither replaces the
  other. A wall rollback can never make `elapsed` smaller than the monotonic
  delta, so it cannot extend a grant. A forward wall jump (or a monotonic stall
  across sleep on some platforms) still hides the presentation.
- Wall-only expiry is a display fence, not revocation. The lease is set aside
  (`suspendClockLease`) with its original `start` and `validForMs`;
  `recoverClockLease` checks at most once per second, without
  fetching, renewing, or touching `serverTime`, and restores only while both
  clocks are inside the original window. Monotonic expiry, server withdrawal,
  `clear`, identity change, disable, and unmount end recovery permanently.

## Scenario: wall clock jumps forward, then back

| Id | Use | Forward jump | Then corrected back | Verdict |
|---|---|---|---|---|
| C1 | `isCurrent`: mount / interaction gate | False past the window; in-flight mounts are fenced | True again for the same generation only while both clocks are inside the window; a lease restored from suspension gets a fresh generation, so stale async mounts cannot apply | Acceptable (dual clock, unchanged) |
| C2 | Keep or drop grant after a request failure | Was: dropped permanently. Now: suspended unless withdrawn or monotonic-expired | Recovered within the original window | Fixed (red test: failure during forward jump) |
| C3 | Fast-retry budget inside the poll cycle | Was: wall jump spent the budget and skipped retries. Now monotonic only | Budget unchanged; no extra retry scheduled by the correction | Fixed (red test: retry budget) |
| C4 | Expiry timer | Was: revoked permanently. Now: hides and suspends while monotonic-live; revokes when monotonic-expired | Restored by the 1s observer; true expiry still triggers the offline reclaim request | Fixed (red tests: expiry callback, offline reclaim) |
| C5 | `retain` restores a set-aside lease | Does not restore; keeps the suspended lease observing | Restores only the original window; `retain` never creates or renews time | Fixed |
| C6 | Waiting / start-boundary re-request delay | Was: a forward jump collapsed a long wait to 100ms. Now monotonic only | Original boundary kept; still chunked by `MAX_TIMER_MS`; only a server answer grants display | Fixed (red test: waiting boundary) |
| C7 | Did response latency exhaust validity | Permanent drop only on monotonic latency; a valid answer that looks wall-expired is suspended | Mounts without another request; request start not reset | Fixed (red test: valid response) |
| C8 | Same-key renewal keeps value / generation | Mounted renewal keeps generation; a resumed lease needs both clocks | Fenced / hidden leases get a mountable generation on restore or the next valid decision | Acceptable (unchanged logic) |
| C9 | Resume: refresh, hide, or revoke | Hides first; monotonic-live leases are suspended (offline and server-fallback paths too) | Restores the original grant; identity and withdrawal still win; never restores to a previous account | Fixed (previously offline paths revoked permanently) |
| C10 | Exported absolute `deadline` | Projection may become `now + 0`; exports 0 while suspended | Returns to the original timeline after restore | Acceptable: projection only, never authority |

## Wall clock jumps backward only

All consumers keep the monotonic lower bound, so no grant, retry budget, or
wait gets longer. C10 rebases the projected deadline onto the new wall clock
without extending monotonic life.

## Validation

`touchpoint-clock-recovery.test.ts` exercises wall-clock steps while the monotonic
clock continues. The original OPEND-3376 invariant is in
`touchpoint-lifecycle.test.ts`. Test-channel leases use a separate clock in
`TestCampaignModal.tsx` that keeps the largest elapsed value seen and waits
for a fresh server decision after expiry.

## Limits

Browser `Date` / `performance` cannot tell every system sleep apart from a
clock change. The 1s observer period is best effort under background
throttling. Validation is local virtual clock plus mocks. Native sleep/wake,
real Windows clock changes, and remote QA are not claimed.
