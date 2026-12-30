# Motion composer funnel

Scope: editable Motion landing only, not the template filter, media generator, or follow-up turns.
Use the V2 client stream for behaviour and the server turn ledger for starts. No new event name,
private parameter, or common field. Keep the route scene as `video` and studio as `motion`.

## Attribution and QA handoff

| Entry | Expected client evidence | Controls |
| --- | --- | --- |
| Open the landing | `element_viewed` for `motion_scene_tabs` once per visit and `motion_media_add` once per category per visit | No automatic category click |
| Choose a tab | `element_clicked` in `composer`, `scene_select` with option and 1-based position | explain, launch, social, logo, type. Clicking again emits only `scene_clear` for the old option and starts an unselected period |
| Open the media menu and choose a source | `motion_media_add` with category or none, then `motion_media_source` with local_upload or asset_library | Cancel before picking a file. No new preview |
| Add media | `element_viewed` for `motion_media_preview` once per selection and source, area motion_media_{local_upload,asset_library,drop,paste,retry} | Count new draft previews including guest local files. Exclude carried files, duplicates, failed uploads and template cards. A guest preview does not prove cloud upload |
| Open a category and use a capsule | `onboarding/prompt` views and clicks keyed by template_id and position. Click retains the existing option_value | Exclude the generic group view without template_id. Four distinct templates per category, once per visit. Random inspiration and Tab fill retain random_inspiration and starter_prompt |
| Submit with Send or Enter | `motion_submit` click with category or none and area motion_with_media or motion_without_media | Removing the last file before sending preserves preview history but changes the submit area. Login alone is not a submit. Recheck sign-in via popup and redirect |
| Start the first turn | Join submit.event_id to tracking_turn_runs.trace_id, turn_index = 1, then join turn_id to turn_finished | Ignore submit attempts without starts. Deduplicate retries by turn_id. Never infer a start from a created project, template or click |

Count category choices using the existing [Studio entry](studio-entry.md) events. Each tab
click emits exactly one `element_clicked`, either `scene_select` or `scene_clear`. Both carry a
fresh client `trace_id` shared with the following media actions, previews and `motion_submit`.
A clear starts the `none` period. Switching resets attribution even when the draft
retains attachments. A preview is attributed to the selection that initiated the addition.
Keep `send_button` and `send_enter` for entry intent, including sign-in attempts. Use
`motion_submit` for eligible manual submissions. Its `clickId` is a new random UUID used as
both client `event_id` and turn request ID.
The gateway already records that request ID as the server trace_id. It has a different purpose
from the client selection trace. Existing caller-owned request IDs take precedence; exclude
auto-sends and unmatched seeded requests from the attributed cohort. Track unmatched submits
separately. Ledger writes are best-effort; reconcile late turns with turn_finished by trace_id
and turn_id before closing a report. Snapshot starts before ledger retention expires.

Test in an isolated test environment with a unique test_run_id. Use product, environment,
workspace and account boundaries for server joins. Verify that launch → add → social → send
attributes the addition to launch and the start to social. Check guest identity stitching,
DNT/opt-out, no prompt or file name in packets, local tracking off and separate production keys.
Login, payment and share attribution are unchanged. L3 readback remains pending.

## Ranking query

Map the two input views in the warehouse before running. Use a single environment, exclude
bots and staff, deduplicate client event_id, flatten properties, and resolve person_id using
the approved guest-to-account map. Use a cohort of selection clicks in the reporting period
and include 24 hours of follow-up events, allowing 48 hours for late data. Times below are
UTC epoch seconds. Scope the starts view to first turns with verified submit account/workspace
and matching environment. A selection can convert once for the selection rate. One person
can convert once per category for the UV rate. Keep the unselected cohort separate, using
unselected visits as its denominator. Do not sum category UVs to obtain overall UVs.

```sql
WITH selections AS (
  SELECT event_id, trace_id, person_id, option_value AS category, ts
  FROM motion_client
  WHERE in_cohort = 1 AND event_name = 'element_clicked'
    AND area = 'composer' AND element = 'scene_select'
    AND option_value IN ('explain','launch','social','logo','type')
), per_selection AS (
  SELECT s.category, s.person_id, s.event_id,
    MAX(CASE WHEN e.element = 'motion_media_add' AND e.event_name = 'element_clicked' THEN 1 ELSE 0 END) AS opened,
    MAX(CASE WHEN e.element = 'motion_media_preview' AND e.event_name = 'element_viewed' THEN 1 ELSE 0 END) AS added,
    MAX(CASE WHEN e.element = 'prompt' AND e.template_id IS NOT NULL AND e.event_name = 'element_clicked' THEN 1 ELSE 0 END) AS capsule,
    COUNT(DISTINCT t.turn_id) AS starts
  FROM selections s
  LEFT JOIN motion_client e ON e.trace_id = s.trace_id AND e.person_id = s.person_id
    AND e.ts BETWEEN s.ts AND s.ts + 86400
  LEFT JOIN verified_first_turns t ON e.event_name = 'element_clicked'
    AND e.element = 'motion_submit' AND e.option_value = s.category
    AND t.trace_id = e.event_id AND t.turn_index = 1
  GROUP BY s.category, s.person_id, s.event_id
)
SELECT category, COUNT(*) AS click_pv, COUNT(DISTINCT person_id) AS click_uv,
  COUNT(DISTINCT CASE WHEN opened = 1 THEN person_id END) AS open_uv,
  COUNT(DISTINCT CASE WHEN capsule = 1 THEN person_id END) AS capsule_uv,
  COUNT(DISTINCT CASE WHEN added = 1 THEN person_id END) AS add_uv,
  1.0 * COUNT(DISTINCT CASE WHEN added = 1 THEN person_id END) / NULLIF(COUNT(DISTINCT person_id),0) AS add_rate,
  SUM(starts) AS starts, COUNT(DISTINCT CASE WHEN starts > 0 THEN person_id END) AS start_uv,
  1.0 * COUNT(DISTINCT CASE WHEN starts > 0 THEN person_id END) / NULLIF(COUNT(DISTINCT person_id),0) AS start_rate,
  AVG(CASE WHEN starts > 0 THEN 1.0 ELSE 0.0 END) AS selection_start_rate
FROM per_selection GROUP BY category ORDER BY start_rate DESC, click_uv DESC
```
