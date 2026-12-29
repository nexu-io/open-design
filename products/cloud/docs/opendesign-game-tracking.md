# Mounted Game tracking

[Game's manifest](../packages/game/open-design.json) declares optional `tracking@1` and product `opengame`. The mounted adapters use one SDK tracker per mount. The shell supplies identity, applies consent and decides admission. Neither the standalone Studio transport nor a second protocol retries a refused event. Without the capability the tracker stays disconnected. No share referral goes into a business request without an enabled attribution source. The mount currently supplies none.

## Event ownership

This is the **provisional** product routing table pending platform and data review. See [routes](../packages/game/src/host/tracking/routes.ts), [paired clicks](../packages/game/src/host/tracking/pairs.json) and [Studio producers](../studio/src/motion/game/gameTracking.ts). The table covers the nine legacy and four v2 event names in the mounted adapter. Both schemas use the same bridge. A bridge call alone cannot establish downstream delivery.

| Event | Single sending path | Current shell admission |
| --- | --- | --- |
| `game_create_result` | Legacy brief/remix success or failure, once per `create_attempt_id`. No equivalent v2 completion. | Missing |
| `game_action_result` | Legacy outcome. Suppress the settled instruction-copy and preview-refresh click mirrors and remix-ready/level-clear view mirrors. The producer owns each attempt. | Play, copy_instruction, like and favorite with success/failure fit Motion. Other actions or unavailable outcomes need schema expansion. |
| `game_search_result` | Legacy settled market search per `search_id`, including sanitized keyword and counts. The legacy call reserves the paired v2 ID synchronously. | Motion subset |
| `ui_click` | Legacy market open/remix, detail remix, market search focus and collection open, host handoff prompt and agent clicks. | Market and detail subset. Host handoff needs registration. |
| `surface_view` | Legacy game detail and collection banner impressions, keyed by game or collection. | Motion subset |
| `studio_notice_shown` | Legacy notice from the producer. | Host handoff missing, event excluded by cloud policy |
| `web_publish_result` | Legacy publish result per `publish_attempt_id`. The platform chooser click is separate. | Missing |
| `entitlement_refresh_result` | Legacy refresh result with compatible billing fields. | Shared subset, hook and modality enums need agreement |
| `upgrade_resume_open` | Legacy resumed upgrade with original entry and hook. | Missing |
| `element_clicked` | V2 for other paired clicks such as leaderboard and publish, and v2-only controls. Repeat clicks remain distinct. | Missing |
| `element_viewed` | V2 for other impressions, including the ID-only remix panel, once per view key. | Missing |
| `search_finished` | V2 for independent work, asset, community and template searches, keyed by search ID. | Missing |
| `work_load_finished` | V2 frame lifecycle per load ID, including cancellation. A load and a play outcome have different producers and cardinalities. | Missing |

Reservations are in memory. Account changes, inactivity of 30 minutes, a local day change or unmount end the deduplication scope. A refused or failed admission releases its reservation for a future explicit report. There is no product queue or automatic replay.

## Decisions before rollout

Compared with od-platform `e930e8e` (`registry/tracking/motion-{shell,studio}.jsonl` and `motion-source.json`) and Motion `5044990c` (`studio/src/game/gameTracking.ts`).

- **Platform registry and shell** — Register the missing events and Game fields by product, review the cloud allowlist, and verify sink routing for `opengame`. Confirm the accepted action, outcome, area and hook sets. A shell-generated envelope ID is separate from a v2 property ID.
- **Data owners** — Confirm `product_surface` coverage. The adapter follows Motion on compatible market card, detail, search and action payloads only. It retains `studio_id=game` on legacy schemas that admit it. Confirm how to join v2 `studio=game` and `work_type=game`, whether to retain Game-only fields such as search category, and how to count play versus frame load. Decide mappings for copy_link versus share_link, unavailable versus fallback, external versus community, and creation versus generation completion. The adapter does not rename these outcomes.
- **Integration verification** — After registration, check counts and identity in an approved shell session across denial, grant, account change and remount. Run `node --test packages/game/src/host/tracking/replay.test.mjs` for local producer-to-bridge coverage.
