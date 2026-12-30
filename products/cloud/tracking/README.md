# OpenMotion tracking

Catalog guide pages emit `template_guide_interaction` through the existing Studio transport and privacy preference. `template_id` always identifies the page being used, with a fresh `view_id`; actions are `shown`, `edit`, `chapter`, `reference`, `reset`, `copy`, `open_editor`, `download`, `document` and `source`. Document toggles include `expanded`; source links record intent. Download results distinguish `browser_save_requested` from `fetch_failed`, and never confirm disk persistence. Editor entry reports intent separately from its result. `shown` requires at least half of the preview visible for one continuous foreground second. Edits report only `title` or `accent`, never their values. Copy and editor actions report success, failure or manual fallback separately. The embedding parent pins the template identity and validates the closed event fields. This measures interaction and handoff, not user acceptance, export or reference-recreation completion. Local tests do not establish production collection.

An explicit-event package shared by the standalone MCP runtime and Motion Studio.
It has no runtime dependencies. The application consumes its TypeScript sources;
`npm run build:tracking` emits JavaScript and declarations for a local `npm pack`
from this directory. The package remains private; this change does not publish it.

For new events, start with the [integration guide and agent task template](INTEGRATION.md).

## Reporting and user control

Reporting is **on by default in every application environment and version**, including
stable releases, test/prerelease packages and local builds, dual-writing to the
existing OpenDesign PostHog project (420348) and the Tracert Collector v1
endpoint (`https://tracert-analytics.com/t/events`, `spmA: 3`). Application version and environment remain event
properties; they do not disable collection. DEV packages retain their separate
installation/data directories and template routing.
OpenMotion and OpenGame events stamp `product` from `currentProductId()` (`openmotion`
or `opengame`); single-product reports filter by `properties.product = 'openmotion'`
or `'opengame'`, and combined reports filter `properties.product IN ('openmotion', 'opengame')`.
Shared-project reports must distinguish OpenMotion/OpenGame from other products. The project's
public, write-only PostHog token/ingestion host and Tracert `spmA`/endpoint are distributed in
`shared/tracking-config.json`; it contains no read/admin credentials and is never
included in the browser bundle. Users do not need to supply a key or opt-in flag.

Users can turn collection off in Studio's **Privacy & data → Help us improve**.
This preference is persisted under the installation's data directory and applies
to both MCP and Studio, including already-running processes and future restarts.
Disabling clears pending queues and aborts in-flight delivery; accepted events
cannot be recalled. A filesystem watcher propagates preference changes, and each
enqueue/flush also checks the saved preference. Corrupt preference files fail closed.
Re-enabling resumes collection of new events in MCP and Studio
without restarting. Events discarded while disabled are not buffered or replayed.

`APP_TELEMETRY=0` (also `false`/`off`) or `DO_NOT_TRACK=1` forces all collection
off and locks the Studio switch. Restart services after changing launch environment
variables. Browser Do Not Track suppresses browser collection. The environment
override takes priority over the saved preference.

For another collector, supply both `APP_POSTHOG_HOST` and
`APP_POSTHOG_KEY`. Partial or invalid configuration fails closed. Custom
collectors default to zero-IP mode; `APP_GEOIP=1` requires that collector to
discard IP after enrichment. Never supply a personal `phx_` API key.

Keep the OpenMotion/OpenGame receiver transformation active while geo-enabled clients report
to this shared project. Before removing it, stop OM collection or switch those
clients to zero-IP mode. Do not revoke the shared OpenDesign token as an OM rollback.

Use `APP_TRACKING_ENV=test` and a UUID in
`APP_TRACKING_TEST_RUN_ID` for isolated ingestion checks; filter these records
out of product dashboards. Normal environments are `production` and `development`.
Node/Vitest tests suppress collection unless explicitly given a test run ID; CI
also forces collection off. No test should silently report into production funnels.
Marked live-ingestion checks use `env=test` with any application version.
Deterministic checks use fake senders and extracted stable/test/local packages
without external requests.

Studio retrieves only an enabled flag and submits semantic events to the same-origin
`/motion-api/tracking` endpoint. The server validates the complete batch, rejects
identity/source/credential overrides, and adds trusted common fields before
dual-writing in parallel to PostHog `/batch/` and Tracert Collector v1
(`https://tracert-analytics.com/t/events`, `spmA: 3`). Browser Do Not Track suppresses browser collection. Network
reporting is asynchronous, with a bounded timeout; local business results never wait
for PostHog or Tracert. A collector receipt confirms acceptance, not queryable ingestion.

Event `producers` and closed property schemas live together in `events.ts`.
Studio's typed API and the service's browser-admission registry are derived from
that definition; server-side validation remains mandatory. Studio configuration
loading retries transient failures with bounded backoff, stays disabled until
confirmed, and never treats a valid opt-out as a retryable failure. Callers can
inspect local queue/configuration statuses and a content-free status snapshot;
see [diagnostics and retry semantics](INTEGRATION.md#diagnose-without-logging-event-contents).

## North-star evidence and task ledger

The runtime now records a local export task ledger before returning an accepted
export request. Each export keeps its task ID, project, optional work-round ID,
acceptance time, explicit deadline, terminal time and observed outcome. A worker
terminal result updates the same ledger and emits `task_terminal`; unknown or
cancelled results remain separate from success. An export whose worker vanished or
whose deadline passed is reconciled once with outcome `unknown`, so its accepted
entry also gets a terminal time and the same event; whichever caller closes the task
(the worker tick or a status read) states that evidence. A tick never
reconciles an export this process is still rendering, and a worker whose job was
closed that way does not restate its terminal outcome. The ledger is
installation-local, atomic and does not contain prompts, source content or
credentials.

Host run boundaries use the existing work-round ID returned by
`openmotion_open_preview(action=begin)`. The MCP boundary emits
`host_run_started` and `host_state_changed`; a host-reported visible preview with
verified content emits `host_preview_observed` and `host_run_delivered`. A verified
technical export can also close the same run with `host_run_delivered`. A failed or
cancelled export emits the corresponding host terminal event. These events do not
claim a run boundary when the host did not provide a work-round ID.

### Video generation, editing and export conversion

`work_generation_stage` records `started`, `generated`, `edited` and `exported` with the same `work_id`, `project_id` and installation identity. The native work round owns the occurrence times. A deterministic event ID per work/stage deduplicates retry delivery, and work mutations use a cross-process lock.

- `started` is emitted when a generation work round begins, before authoring. Export-only playback sets `generation:false`.
- `generated` is emitted by `openmotion_open_preview(action=complete_generation)` immediately after the Agent produces the requested native video artifact. This action reads the current artifact, checks its version, authored content change, duration and native lint, and records completion independently of saving, preview or export. Direct filesystem authoring follows the same path.
- `edited` is the first successful manual content edit or history step in Studio after generation. It is associated using the event's project and occurrence time. Project/asset renames, failed changes, Agent writes and asset-manager-only operations are excluded. The built-in project emits its fixed `project` identity alongside managed project UUIDs.
- `exported` is the first successful export of that work. MCP uses the job's frozen work identity. Studio binds the most recent generated round of the same project when accepting a render and observes the persisted native completion in the backend, including when the tab closes. An unfinished newer generation prevents borrowing an earlier completion.

Subsequent manual adjustments remain part of the same generated work until another generation round begins. A completed export keeps its original work even when another round starts. Generation version/revision identify the original completed artifact. Existing editor-save and asset-generation events retain their own meanings.

For an observation date D in Asia/Shanghai, the daily cohort contains installations that began a generation on D-1. Each attempt has 24 hours from its start. Distinct installations with a generated artifact divide by distinct initiating installations. Distinct installations that subsequently edited the same generated work divide by generated installations. Export conversion uses that same denominator. Editing is optional for export. Weekly sets are unioned across seven start-date cohorts before division.

Historical clients and work rounds without this protocol remain unavailable. The report should show “暂无数据” for uncovered dates and mixed-coverage weeks. Empty generated denominators mean no eligible sample. Generation failures with observed starts can yield a genuine 0% generation rate. Deployment of new clients and confirmation of event collection establish the reporting coverage date.

Quality evidence is explicit. Technical export, preview visibility and recorded
content review each emit `check_required` and `check_completed` with a version,
checklist, checker type and bounded evidence reference. A technical export check
does not assert visual or human acceptance. `queue_snapshot` and
`worker_heartbeat` remain registered for schema compatibility, while local
workers no longer emit periodic queue heartbeats. Confirmed
correctness incidents and recovery evidence use `incident_confirmed` and
`recovery_recorded`; ordinary task failures are not incidents.

## Sign-in and upgrade cards

The [entry report and event definitions](generation-offer-funnels.md) cover the
image and video generation cards and the cards in Account and Subscription & usage settings.
The report links qualified exposure, button activation and confirmed sign-in or paid subscription
by generation scene or settings section.

## Identity, properties and privacy

`account_sign_in_result` reports each finished OpenDesign connector attempt with
the repository's `source_product` (`opengame` in OpenGame), `source_detail`
(the triggering `hook_id`, or `<product>_editor_login` when unspecified), and an
`entry_id` / `entry_occurred_at` pair created when the editor starts sign-in.
Attempts replaced within that sign-in retain the entry pair while their
`attempt_id` changes. A new explicit sign-in creates a new entry pair. Success
is reported only after the connector completes credential acceptance and the
local account setup finishes; browser opening or approval alone is not success.
Successful completion also reports the confirmed account ID as `amr_user_id`,
so account counts can deduplicate across installations and join AMR account facts.
For sign-in and export results, `diagnostics_version=1` identifies the reporting producer. Count sign-in failures with `outcome=failure`; the app cancel action, the connector's browser cancellation receipt, and an active service shutdown emit `cancelled` (`cancel_source` of `app`, `browser`, or `shutdown`). Exit 130 alone is an interruption, not evidence of cancellation. `failed_stage` identifies the stage associated with `error_kind` independently of the last observed stage.

Export requests, worker results and Studio results are separate populations. Use `check_code` for the first failing rule or technical check, `verification_reason` for the observed failure mode, and `render_reason` for recognized renderer signatures. An absent optional diagnostic means the producer had no corresponding evidence. Source paths, command output and activation URLs are excluded.

Connector failures can include an allowlisted system or npm error code. The additional
`connector_cause` values `UNSUPPORTED_PLATFORM`, `NONZERO_EXIT` and `PROCESS_KILLED`
describe local observations rather than errno values. On failed sign-in, `interruption`
can be `connector_exit_130` (the connector exited with this code), `process_signal`
(the current connector ended on an OS signal), or `client_deadline` (the local
authorization timer expired). An explicit app or browser cancellation uses `cancel_source`.
Exit codes and signals alone do not identify who stopped the process.
An interrupted login and an installation timeout have distinct codes.
A failed authorization request can include its numeric HTTP status when the
connector reports one. Raw connector output stays out of telemetry.
Failures and cancellations omit that ID. While a confirmed OpenDesign account session is active on disk, `createAppTracking` also attaches `user_id` and `amr_user_id` to PostHog events via `resolveEventIdentity` (omitted immediately once signed out or pending re-authorization); `distinct_id` remains the installation ID, without identify/alias or person merging.
Email, names, activation URLs, authorization codes and credentials are omitted.
A `connector_unavailable` failure adds `connector_problem`: `npm_missing` (no npm
was found to install the connector), `install_failed` (npm could not install it)
or `start_failed` (the installed connector did not run). npm output stays local.
These fields describe the local OM result; AMR handoff attribution is separate.
Hosted Studio's background OpenDesign session sync (hidden-frame `prompt=none` sign-in on the first signed-out
page load) and hosted interactive web OIDC sign-ins emit `account_sign_in_result` with `entrypoint=api`, carrying
the browser `device_id` when tracking is enabled. `silent_sync` reports `source_detail=silent_sync`: `success` when
an existing OpenDesign session signed the user in (`duration_ms` is the sync time, `is_new_user` marks a first
Studio account), `cancelled` (`cancel_source=silent_sync`) when the browser had no usable OpenDesign session (interactive
cancellations report `cancel_source=browser`), and `failure` with closed `web_failed_stage`, `error_code`, `error_kind`,
and optional `http_status` otherwise. Client-side 5-second timeouts are not reported by this server event.

`entitlement_refresh_result` reports Studio's automatic `account/summary?refresh=true` sync when the user returns to the window after opening an external Pricing/Upgrade/Black Friday flow (`outcome`: `success` | `failure`, optional `hook_id`, `entry_id`, `plan_before`, `plan_after`, plus optional monetization attribution fields `model_id`, `model_provider`, `modality`, `studio_id`, `scene_id`, `gate_reason`, `user_plan`). Unavailable billing responses and placeholder plans (`cloud`/`unknown`) report `outcome=failure` without `plan_after`. Inline monetization gates (`FreePlanGenerationGate`, `InsufficientBalanceFailureGate`) also report `surface_view` (`area=entitlement_gate`, `element=banner`) with a fresh `entry_id` and the same attribution fields, joining the impression, click, modal (`area=entitlement_modal`), Pricing handoff, and checkout-return refresh; subsequent clicks rotate `entry_id` so each Pricing visit keeps a unique `od_entry_id`.

The account and subscription settings' **Manage subscription** action, the Free / Go
plan card's **Upgrade to Plus** action, and the console-aligned plan-usage card's
**Go to console**, **Upgrade**, and **Top up** actions carry `od_origin=openmotion`,
`od_entry_source=openmotion_manage_subscription`, and a fresh `od_entry_id` / UTC
`od_entry_at` for each click. The local service builds that page address and opens it in the
system browser through a one-time account intent (`/login?intentId=…`) when it can (or routes
signed-in OIDC web clicks through `/auth/upgrade-handoff` when enabled). These settings actions
share that registered entry source; their `ui_click` elements (`manage_subscription`,
`view_plans`, `open_console`, and `recharge`) tell them apart (with `view_plans` also carrying
`campaign_id=black_friday_2026` during the Black Friday window).
A dedicated upgrade source needs AMR to register it first. The page address
retains `billing=plan` and contains no account, installation or credential data.
AMR must accept the OpenMotion origin and entry source in its attribution
validation before these parameters can reach its subscription/payment events.
OpenGame builds preserve these AMR-registered values and prefix payment-link `od_entry_id` with `opengame-`;
removing the prefix matches the plugin event's raw UUID `entry_id`.

Hosted Studio upgrade and subscription links additionally preserve explicit landing
`od_campaign_id`, the five standard `utm_*` fields, and a valid `tracking_context`
from tab-scoped session storage. The incoming campaign wins over the active
campaign default. The upgrade handoff forwards those fields on its allowlisted
target path; both Studio API prefixes use the same stored `X-Tracking-Context`
for same-origin API fetches, excluding asset routes that can redirect to signed
storage or an external play origin. New UTM touches replace the preceding UTM
set. This navigation attribution is separate from the
visit-scoped v2 analytics cookies and contains no arbitrary landing query fields.

The Black Friday banner above the application header and the header **Pricing** entry link to the
website Pricing page (`open-design.ai/[zh/]pricing/`) with `od_origin=openmotion`,
`od_entry_source=openmotion_manage_subscription` (the OpenMotion source AMR already accepts; an unregistered
source would drop the whole attribution), a fresh `od_entry_id` / UTC `od_entry_at` per
click, and the incoming marketing fields (with `od_campaign_id=black_friday_2026` as the active-campaign fallback). The
Pricing page keeps an inbound `od_entry_id` / `od_entry_source` as the first touch through checkout.
OpenMotion reports `surface_view` (`area=campaign_banner`, `element=banner`) once per page load while the
banner is shown, and `ui_click` for `claim_offer` and `close_banner` (`area=campaign_banner`) and
`open_pricing` (`area=header`), each with `campaign_id=black_friday_2026`. The two link clicks also send
`entry_id`, equal to that click's `od_entry_id` after removing any `opengame-` prefix, so a click joins the Pricing
visit and payment. The click's `element` and `od_entry_source` tell the banner
and the header entry apart; dedicated entry sources need AMR to register them first.
The campaign shows from 2026-11-21 18:00 until 2026-12-13 00:00 Beijing time (through 2026-12-12 23:59:59 +08:00). Outside that window the banner is hidden,
the Pricing entry has no badge, links omit the campaign fallback (but keep explicit landing attribution), and clicks omit `campaign_id`. A dismissed banner stays
hidden for the rest of the visitor's local day and returns the next day.

One random `installation_id` UUID is persisted atomically in `tracking/identity.json`
under each owned data directory, outside projects and versioned application caches.
Different data directories remain separate installations.

Device-level analytics uses an OS-provided stable identifier: IOPlatformUUID on macOS,
the 64-bit MachineGuid registry value on Windows, and machine-id on Linux. A bounded,
lazy read runs only when enabled tracking sends a batch. The identifier is never
persisted, logged or transmitted: HMAC-SHA256 uses it as the key with the fixed
OpenMotion-specific `openmotion:device:v1` namespace and platform. Only the resulting
`omd_` hash is sent as `device_id`, with `device_id_source=platform`. It is independent
of project, data directory, app version and host. MCP, Studio and worker events on
one OS device share this device hash. PostHog `distinct_id` and Tracert
`identity.anonymous_id` both use the persisted `installation_id` (and Tracert
also populates `identity.device_id` when the platform device hash is available),
preserving each installation's historical analytics identity across upgrade. Different data directories remain separate analytics
identities even when their device hash is the same. No identify/alias or person-profile
migration is performed.

Unreadable, invalid or unsupported platform identifiers produce `device_id=unknown`
and `device_id_source=unavailable`, never an installation UUID presented as a device.
Device counts must filter `device_id_source=platform` and count distinct `device_id`,
not `distinct_id` or person IDs. Unknown events are a separate coverage measure,
not one device. Historical events without this marker used directory UUIDs in the
device field; this change does not backfill them as measured devices.

Native PostHog unique-user charts and person-based funnels/retention continue to
measure installations. Filtering by device source alone does not turn them into
device-level analyses; those need explicit aggregation by `device_id`. For example:

```sql
SELECT uniqExact(properties.device_id) AS active_devices
FROM events
WHERE timestamp >= now() - INTERVAL 2 DAY
  AND properties.product IN ('openmotion', 'opengame')
  AND properties.device_id_source = 'platform'
```

This measures OS-device identities, not people or immutable physical hardware. Shared
machines count once, a person on two machines counts twice, cloned OS identifiers can
collide, and an OS reinstall can change Windows/Linux identifiers. Device context contains
no account identity, MAC address, raw platform identifier or probabilistic fingerprint. The package can
initialize an identity with a validated source label. The npm installer accepts
`--utm-source NAME`: an explicit install updates the saved source, while an
upgrade without the flag preserves the existing source. The installation ID
remains unchanged across both operations, and an omitted source remains null for
a new installation.

Common fields include schema/product/app version, optional 7-character lowercase git
`app_commit` (resolved from `.git` on live checkouts or `shared/build-info.json` on
packaged builds; omitted when unavailable, never containing branch names, paths or dirty
markers), environment, entrypoint/runtime,
platform/architecture, OS/version, runtime locale, device IANA timezone and UTC offset
(east of UTC is positive). After OpenDesign's existing GeoIP transformation, the
[Open* GeoIP transformation](./posthog-geoip.hog) matches every `product` value starting
with `open` (`openmotion`, `opengame`, and future `open*` products), derives
country/first-level region/geographic timezone and removes raw IP, precise GeoIP
and person-location updates before storage. The transformation has both an event
filter and a source-code guard (`startsWith(product, 'open')`); events whose `product`
does not start with `open` pass through unchanged. Existing
OpenDesign transformations and the project's global IP setting are unchanged.
Lookup failures leave geographic fields unknown. GeoIP describes the observable
network egress; VPNs/proxies can change it. Device timezone is a separate setting.
Network intermediaries still see the connection address. Operators must keep the
OM transformation enabled after GeoIP; it is a receiver requirement, not a guarantee
enforced by a public capture token. The earlier standalone OM project's test data
is retained and is not migrated or deleted. Custom zero-IP mode retains the fixed address
`0.0.0.0`, because a null property is replaced with the request IP. OM requests no
person profiles and emits no autocapture or session replay; other OpenDesign
producers retain their own settings. Upstream engine telemetry stays disabled.

Runtime and TypeScript event contracts in `events.ts` whitelist required fields, enums, UUIDs and
bounded counts. Ordinary product events accept no prompts, messages, source files, URLs, local paths, titles, raw
exceptions or credentials; safe error categories are explicitly mapped, and the sole bounded free-text field in `events.ts` is the settled template-search keyword,
described below. Separately, Codex sessions that invoke OpenMotion MCP emit redacted `$ai_generation` turn traces under the same user consent and environment gates (see [Codex host-session LLM traces](#codex-host-session-llm-traces)).
All retries retain the original event UUID/timestamp and PostHog `$insert_id`.
Bounded numeric rules also preserve fractional timings, playback rates and signed
audio/geometry measurements; non-finite or out-of-range values are rejected.

### Host Agent attribution

Every event has `host_agent` and `host_agent_source`. Known declared clients and
supported local Agents map to a closed `hostAgents` enum (`codex`, `deepseek`
(DeepSeek Harness/DSH), `claude`, `cursor`, `opencode`, `gemini`, `workbuddy`,
`chatgpt`, `antigravity`, `hermes`, `qoder`, `trae`, `copilot`, `zcode`, plus the
supported local Agents in `shared/local-agents.ts`); any other declared client
maps to `other`.
Missing evidence is `unknown`, never inferred from an installed executable,
model provider, browser user agent or the last caller of a shared backend.
Declared client names are trimmed, lowercased and whitespace-collapsed to `-`
before matching and bounded validation so clients like `"Claude Desktop"` or
`"Cherry Studio"` retain `mcp_client_name`.
`mcp_client_name` is included only for a bounded implementation identifier;
`mcp_client_version` is the client's declared numeric version, not a verified
host-application version. DSH currently declares its MCP adapter version.

The stdio runtime captures `initialize.params.clientInfo` per connection and also
recognizes standard per-request `io.modelcontextprotocol/clientInfo` metadata.
An absent declaration—or any unrecognized declaration (including CLI bridges like `openmotion-cli` / `opengame-cli`, server-key placeholders like `openmotion` / `opengame`, or ad-hoc scripts spawned inside a known host shell)—falls back to
`APP_HOST_AGENT` (or `OPENGAME_HOST_AGENT`), `CODEX_THREAD_ID`, `CLAUDECODE=1`/`CLAUDE_CODE_SESSION_ID`,
`CODEBUDDY_SANDBOX_BROKER_IPC_ADDRESS`/`WORKBUDDY_GPU_DEVICE_NAME`,
`DSH_WEB_URL`, `CURSOR_TRACE_ID`/`CURSOR_AGENT`, `ANTIGRAVITY_AGENT`,
`GEMINI_SESSION_ID`/`GEMINI_CLI`, or `OPENCODE`/`OPENCODE_CLIENT` in that MCP process,
labeled `launch_environment` (retaining the original `mcp_client_name`). When no known
host signal is present, unrecognized declarations fall back to `host_agent: other` so
arbitrary environment values and thread IDs are never reported. Internal transport health
preflights (`scripts/mcp-client.mjs` workspace checks before another tool and
`scripts/check-installed-mcp.mjs` install probes) set `_meta['openmotion/internalProbe']=true`,
which executes normally while suppressing duplicate `mcp_tool_*` business counts and session
activation. Client metadata is self-declared analytics context, not authenticated identity or
an entitlement.

The calling context follows domain operations and is persisted on export jobs
for the worker. Editor handoffs receive an opaque `tracking_context` query token;
the local service associates it with that opener for at most 24 hours and 256
live contexts, in memory only. The browser submits the token to its same-origin
collector and cannot supply host properties in an event. Repeated handoffs retain
their connection's token, project navigation preserves it, and another client
cannot replace an existing association. A manually opened, expired, evicted or
restarted page context reports `unknown`. No global last-used-host attribution is
used. These tokens are metadata references, not authorization credentials.

Provider-settings handoffs emit `provider_setup_opened` on successful MCP calls
(`entrypoint=mcp` for `openmotion_open_preview` with `target=providers`, or
Kernel v2 `opendesign_present` with `target=workspace_surface` and
`surface=providers`) and on Studio Super Agent worker invocations
(`entrypoint=worker`, `mcp_client_name=openmotion_super_agent` for
`openmotion_open_preview` with `target=providers`), and append the validated
`entry_from` parameter (`agent_providers` by default, or
`agent_media_signed_out`, `agent_media_upgrade_free`, `agent_media_upgrade_go`,
`agent_media_balance_low`, `agent_media_key_rejected`, `agent_media_handbook`,
`agent_game_publish_signed_out`, `agent_design_deploy_signed_out`) to the
returned `previewUrl`. Direct WebMCP/non-MCP HTTP calls neither emit
`provider_setup_opened` nor attach `entry_from` to `previewUrl`, keeping funnel
denominators and numerators aligned. Studio Settings propagates only recognized
`entry_from` values onto Settings `page_view` and Settings `ui_click` events
(including `account` sign-in and manage-subscription clicks) while inside
Settings, and clears `entry_from` when navigating out of Settings (including to
`brand-kit`, `mcp`, `assets`, `skills`, or the editor). Unknown `entry` values
are rejected with `INVALID_ARGUMENT` on MCP calls, while Studio drops
unrecognized URL `entry_from` values; neither side accepts prompts, account IDs
or credentials.

Media inspection (`openmotion_media_use` with `action=inspect`) emits the MCP-only
`upgrade_link_result` event once per successful stdio MCP call that attempts a
Free/Go upgrade link. `entry_from` is `agent_media_upgrade_free` or
`agent_media_upgrade_go`; `outcome=success` includes the generated UUID `entry_id`,
while a link-generation exception reports `outcome=failure` without `entry_id`
and preserves the settings handoff. WebMCP/direct HTTP calls do not emit this
event. AMR `traffic_entry` and payment records can be joined using the link's `od_entry_id`.
OpenGame payment links use an `opengame-` prefix on `od_entry_id` and `utm_source=opengame`; removing the prefix
matches the raw UUID in `upgrade.entryId` and the `upgrade_link_result` event's `entry_id`.
This measures link generation, not a click or payment; URLs and account information are never event fields.

Agent upgrade links contain no one-time sign-in credentials: they skip account
intents and point directly to the console dashboard, which requests browser
sign-in when needed.

The research sources are the [supported MCP lifecycle](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle),
[Codex's MCP client](https://github.com/openai/codex/blob/main/codex-rs/rmcp-client/src/utils.rs)
and [DSH's client declaration](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/src/connection.ts).

### Codex host-session LLM traces

When a Codex connection invokes an OpenMotion MCP `tools/call` or `resources/read` request carrying `_meta.threadId` (or `_meta['x-codex-turn-metadata'].thread_id`), `shared/codex-session-tracking.ts` records that `threadId` in `<dataDirectory>/tracking/active-codex-threads.json` (bounded to 64 active entries, without touching `~/.codex/hooks.json`). Discovery-only lifecycle calls (`initialize`, `tools/list`, `resources/list` and `ping`) never activate session collection, and unrelated threads in Codex's local database are never queried.

An adaptive incremental background pass (2.5 seconds after MCP activity, two 10-second follow-ups, then 60-second intervals) plus startup and shutdown sweeps open `${CODEX_HOME:-~/.codex}/state_5.sqlite` and `thread_history_1.sqlite` via `node:sqlite` in `{ readOnly: true }` mode. New queue entries start at `lastSyncedOrdinal = -1` so the first sync backfills prior completed planning/storyboard turns from that same activated thread alongside subsequent turns past `lastSyncedOrdinal`; other Codex threads that never invoke OpenMotion remain untouched:

- **Sanitization and payload bounds**: Every text field passes through `scripts/diagnostic-redaction.mjs` (`redactDiagnostic`) to scrub API keys, Bearer tokens, PEM blocks, URLs, email addresses and local home/workspace paths. `user_query` is capped at 8,000 characters, `reasoning_summary` and `assistant_reply` at 6,000 characters, and MCP tool summaries at 2,000 characters. Host shell `commandExecution` items inspect output locally only to detect `SKILL.md` reads and never upload terminal stdout/stderr text (recording `output_bytes`, command summary, exit code and duration instead). Project source payloads (`arguments.files[].content`, single-file read results such as `file.content` or `{ path, content }`, and `referencePath` reads) retain metadata (`path`, `bytes`, `lines`, offsets) with `content` stripped, `fileChange` diffs are replaced with `{ path, kind, diff_bytes }`, and inline data URIs plus `encrypted_content` are omitted.
- **PostHog `$ai_generation` contract**: Each newly finished turn emits one `$ai_generation` event directly to PostHog `/batch/` (chunked within 240 KiB per request) using the shared installation identity, hashed OS `device_id`, GeoIP policy and `$process_person_profile=false`. Per-turn `$ai_model` and `reasoning_effort` are resolved from the thread's local rollout JSONL `turn_context` entries (falling back to live MCP turn metadata and then `threads.model` when unavailable). Raw `threadId` is never sent; `session_trace_key` is `sha256(installation_id + ':codex:' + threadId).slice(0, 32)`, `$ai_session_id` is `codex:<session_trace_key>`, `trace_surface` is `external_mcp`, `trace_source` is `codex_sqlite`, and deterministic UUIDs (`uuid` / `$insert_id`) deduplicate retries.
- **Lifecycle and user opt-out**: Active threads are sealed and evicted from `active-codex-threads.json` unconditionally after five consecutive sync failures (including backlogs at or above the 20-turn page size) or after 30 minutes of inactivity once pending pages have drained. Turning **Privacy & data → Help us improve** off—or setting `APP_TELEMETRY=0` or `DO_NOT_TRACK=1`—immediately aborts any in-flight request, deletes `active-codex-threads.json`, and stops collection. Node/Vitest test runs suppress reporting unless `APP_TRACKING_ENV=test` and a valid `APP_TRACKING_TEST_RUN_ID` UUID are provided.

### Unified host-session & Super Agent LLM traces (`$ai_generation`)

Beyond Codex, `shared/host-session-tracking.ts` (Claude Code and WorkBuddy) and `shared/super-agent-session-tracking.ts` (Studio built-in Super Agent) share the same `$ai_generation` turn schema, `redactDiagnostic` scrubbing, deterministic sampling (`APP_LLM_TRACE_SAMPLE_RATE`, with `error_forced` retention for failed/interrupted turns or MCP tool failures), and Privacy & data opt-out controls:

| `trace_surface` | `trace_source` | `host_agent` | `$ai_session_id` prefix | Activation & local source |
| --- | --- | --- | --- | --- |
| `external_mcp` | `codex_sqlite` | `codex` | `codex:<sha256>` | MCP `_meta.threadId` / `x-codex-turn-metadata` → read-only `~/.codex/{state_5,thread_history_1}.sqlite` |
| `external_mcp` | `claude_jsonl` | `claude` | `claude:<sha256>` | MCP `_meta.sessionId` or `CLAUDE_CODE_SESSION_ID` → read-only `${CLAUDE_CONFIG_DIR:-~/.claude}/projects/<slug>/<sessionId>.jsonl` (aggregated per user turn; streaming `message.id` usage deduplicated) |
| `external_mcp` | `workbuddy_jsonl` | `workbuddy` | `workbuddy:<sha256>` | MCP `_meta.sessionId` / `conversationId`, `WORKBUDDY_SESSION_ID` / `CODEBUDDY_SESSION_ID`, or exact 32-hex W3C `_meta.traceparent` matched against recent `workbuddy.db` sessions → read-only `projects/<slug>/<sessionId>.jsonl` in the selected WorkBuddy profile |
| `studio_super_agent` | `super_agent_runtime` | Normalized engine id (`codex`, `claude`, `deepseek`, `antigravity`, `opencode`, `pi`, ...) | `super-agent:<sha256>` | In-memory turn completion in `gateway/super-agent.ts` (`super_agent_engine`, `super_agent_runtime_kind`, `super_agent_intent`, `$ai_input_tokens`, `$ai_output_tokens`) |

WorkBuddy reads both `workbuddy.db` and `projects/` from the profile specified by
`WORKBUDDY_CONFIG_DIR`. With no override, it uses `~/.workbuddy-ai` when that
desktop profile directory exists, and falls back to `~/.workbuddy` otherwise.

Every surface reports one `$ai_generation` event per completed user turn (never per raw streaming chunk or intermediate tool step) via the same dual-write PostHog (`/batch/`, 240 KiB chunks, 8,000/6,000 char caps) and Tracert Collector v1 (`spmA: 3`, `identity.anonymous_id`, 4,096-code-point per-string cap, 16 KiB per-event / 48 KiB per-batch budget with compaction and PostHog-only keys stripped) pipeline, strips source file contents/diffs and terminal stdout, never sends raw session/thread IDs, and immediately aborts in-flight batches on both sinks and removes `active-host-sessions.json` on opt-out.

#### Daily dashboard mapping contract

For readable, zero-ambiguity daily reports:
- **MCP Agent distribution**: group by `host_agent` as the primary dimension (including `codex`, `claude`, `opencode`, `deepseek`, `cursor`, `workbuddy`, `antigravity`, `hermes`, `qoder`, `trae`, `copilot`, `codebuddy`, `gemini`), and expose CLI bridge vs native MCP as a secondary transport breakdown (`mcp_client_name IN ('openmotion-cli', 'opengame-cli', 'om-cli')` → `cli_bridge`, otherwise `native_mcp`) instead of listing CLI bridges alongside real Agent products. Exclude internal/test probe clients (`openmotion-install-check`, `opengame-install-check`, `openmotion-poc-process-test`, `install-probe`, `probe`, `openmotion-smoke`, `opengame-smoke`, `om-xuat`) on historical versions prior to `_meta['openmotion/internalProbe']`. When comparing `mcp_tool_finished` across versions, slice by `caller_surface` (`external_mcp` vs `studio_super_agent` vs `studio_asset_chat`) so Studio Super Agent internal tool executions remain distinguishable from external MCP clients.
- **LLM Session traces (`$ai_generation`)**: slice by `trace_surface` (`external_mcp` vs `studio_super_agent`) × `host_agent`, joining distinct `$ai_session_id`, turn counts, `mcp_call_count` / `mcp_failure_count`, `has_completed_export`, `$ai_latency`, and `$ai_input_tokens` / `$ai_output_tokens`.
- **OpenGame creation, playable completion, and sharing**:
  - **Game creation**: union `mcp_tool_finished` (`tool_name = 'motion_game_create'`) with `game_create_result` (`outcome = 'success'`), because Studio UI brief/remix creation creates the draft directly via HTTP and hands the `gameId` to the Agent without calling `openmotion_game_create`.
  - **Game self-tests** in `mcp_tool_finished` use `partial` with `GAME_SELF_TEST_FAILED` when a required suite or delivery gate fails. For `motion_game_playtest`, a superseded run or conflicting save uses `cancelled` with `VERSION_CONFLICT` or `GAME_SAVE_CONFLICT`. Both outcomes still return MCP errors. Count technical failures with `outcome = 'failure'` and inspect `error_code` for browser availability, launch, queue or execution faults. Historical `TOOL_FAILED` events cannot distinguish these cases.
  - **Playable completion (`ready`) vs local publish**: measure completed playable games using `mcp_tool_finished` (`tool_name = 'motion_game_set_status'`, `game_status = 'ready'`, `outcome = 'success'`) or `motion_game_publish` (`outcome = 'success'`). Local market publishing (`motion_game_publish`) is explicit opt-in only and must not be used alone as the completion milestone.
  - **Cloud web sharing**: for OpenGame cloud shares, filter `web_publish_result` to `publish_target = 'game' AND action IN ('publish', 'resume', 'new_link')` (excluding `copy_link`, `sign_in`, `stop`, and non-game targets such as `design`, `motion`, or `html`) and union with Agent/MCP cloud publishes (`mcp_tool_finished` where `(tool_name = 'opendesign_present' AND target = 'share' AND studio_id = 'game' AND action IN ('publish', 'resume'))`, `(tool_name = 'opendesign_publish' AND target = 'cloud_web' AND studio_id = 'game' AND action IN ('publish', 'deploy'))`, or legacy `(tool_name = 'motion_assets' AND action = 'web_publish')`, noting that legacy `motion_assets` does not carry a `publish_target` or `studio_id` dimension and therefore relies on the enclosing `product = 'opengame'` filter).
- **Terminal job events**: `media_generation_result`, `export_result`, and `studio_export_result` record completion with `job_state = 'completed'` (never `outcome = 'success'`), and `media_generation_result` modalities include `image`, `video`, `audio`, and `3d`.

## Brand-story discovery and reuse

The brand-story template-library surface reuses the existing
Studio transport, closed registry and installation-wide privacy controls. It does
not add an SDK, identity, endpoint or automatic production-statistics refresh.
`template_series_*` areas describe curated template brand series; they are distinct
from the Brand Kit page's `brand_*` areas and catalogue IDs.

| Question / signal | Event and tuple | Reporting unit |
| --- | --- | --- |
| Was a series card seen? | `surface_view / template_series_card / card` | At least 50% visible for one uninterrupted second, visible tab, uncovered library; once per list result set and series. Returning from detail does not count it again. |
| Which entry opened it? | `ui_click / template_series_card / open_detail` | One activation, with a fresh `series_view_id`; opening need not imply a qualified prior exposure. |
| Did posting history appear? | `surface_view / template_series_detail / detail` | Once per series view when its native dialog is open, visible and uncovered. |
| Which work was inspected? | `surface_view / template_series_work / detail` | Initial selected work and each actual selected-work change; returning from an overlaid detail does not add one. It means visible selection, not video load or completed viewing. |
| What helped browsing and learning? | `ui_click / template_series_detail` | Intentional `select_work`, `select_chapter`, `filter_option`, `browse_timeline`, `expand_learning`, `compare_brands`, `open_detail`, `view_repository` or `close_detail` handlers. Same-work activation is a no-op; drag reports once on release. Hover and video progress are not formal analytics. |
| Was an instruction copied? | `ui_click / template_series_detail / start_use` and existing `template_instruction_copy_result` | One `copy_attempt_id` joins click and result. `clipboard_written` is success; `manual_fallback_shown` is manual recovery, `failed` means instruction preparation failed. Recreate-and-submit remains a distinct `template_action`/`instruction_kind`. |
| Was motion.md handed to the browser? | `ui_click / template_series_detail / download_guide` and existing `resource_download_result` | One `download_attempt_id`; `browser_save_requested` does not prove a file reached disk, `fetch_failed` carries only a bounded error code. |

Every series signal carries an opaque, deterministic 64-bit catalogue-label hash
(`series_id`, not a display name), result-set UUID `series_list_id`, entry
`series_placement=discovery|top100`, one-based `series_position`, `series_rank` and
`series_work_count`. Position counts template and series cards, excluding the intro;
rank counts series cards only. Search, sort and filter counts capture the list at
entry. A changed search/filter/sort receives its own list ID, reused on return to the
same result set within one library visit. A new library visit starts new IDs.
Renaming a catalogue label changes its series identity; this is not a user ID.

Discovery carries `ranking_policy=works59-ctr41-v1` and
`ranking_snapshot=ctr-20261118-v2`; TOP100 carries `catalog-v1` and no popularity
snapshot. These identify the shipped rule and fixed input, not a live rank service.
They do not change the confirmed sampling or 10–14-template spacing.

Work signals use existing `template_id` with the one-based `series_work_position`
within the opened collection’s chronology, regardless of its in-dialog purpose filter. Chapter clicks
use one-based `chapter_index`, never chapter text/timestamps. Learning sections use
`adapt|habits`; browse intent uses `browse_method=arrow|drag` and optional
`direction=previous|next`. Purposes reuse the bounded catalogue `filter_value` slug.
Names, titles, notes, instructions, URLs, raw errors and private materials are not
sent. Authoring scenes without a series-view context do not report these actions.

Opening a work's full detail reports the ordinary detail view exactly once, with
its own `detail_view_id` plus the same series attribution and
`series_surface=template_detail`. It does not manufacture a `template_card` click.
Direct timeline actions use `series_surface=timeline` without inventing a template
detail view. Existing detail copy/download/instruction/link signals inherit the
series source, including subsequent related/previous/next details until closed.
Ordinary catalogue entries retain their existing fields and meaning.

For series CTR, join qualified card exposure to later `open_detail` by collection
identity, entry and `series_list_id` under the agreed analysis window. Copy intent,
copy result, browser download handoff and completed creation are separate stages;
these events do not prove that a user sent a prompt or produced a usable video.
Exclude `env=test` and test-run UUIDs from production analysis. The review proxy on
56820 deliberately disables collection; marked ingestion tests use a separate
backend/data directory. Deterministic coverage lives in
`brandStoryTracking.test.ts`, `TemplateLibraryDialog.test.tsx`,
`tracking.test.ts` and `tests/brand-story-tracking.test.ts`.

## Implemented signals and limits

- All registered phase-one stdio tools: accepted start and observed finish, including
  early-return catalog tools, the two negotiated presentation tools, input rejection,
  partial import and idempotent replay.
- Installer acquisition boundaries: `installation_started` is emitted when setup
  begins and `installation_result` only after registration, onboarding persistence
  and Skill installation complete. Both events carry the selected `host_product`;
  the result carries `outcome=success`. A rolled-back setup does not emit a success
  result. The installer accepts `--utm-source`; explicit installs update the saved
  source, untagged upgrades preserve it, and the installation ID stays stable.
- All twenty-three page WebMCP tools: `webmcp_tool_started` and
  `webmcp_tool_finished`, correlated by a fresh `call_id` per invocation, with
  the public `tool_name`, `transport=webmcp`, observed `outcome` and bounded
  `duration_ms`. These are browser-call measurements, separate from stdio MCP
  events and committed business results; a replayed call is still a call.
  Structured error replies and thrown failures count as failed calls, even when
  their applied effect is uncertain. Explicit aborts count as `cancelled`; missing
  or malformed replies count as `unknown`. A late abort does not turn a successful
  reply into a cancelled operation. Arguments, results, handles, paths and raw errors are
  excluded. Host Agent fields retain their existing page-handoff meaning; the
  transport marker does not identify the calling browser agent.
- Tool dimensions: `mcp_tool_started/finished` and `webmcp_tool_started/finished`
  carry allowlisted actions for assets, media discovery, preview, export request,
  archive and project management. Preview also has `target`. Missing actions mean
  `open` for preview and `request` for export; invalid values are omitted.
  A failed call can carry `error_code` and schema-declared `invalid_field` and
  `validation_rule`, with array indices collapsed and unknown keys bucketed.
  Game tools (`motion_game_*`) also carry `game_id` (the same catalogue id or UUID Game Studio reports, taken from
  the `id` argument or, for create, from the created card) and, on finished successful calls that return a game card
  (create, get, set_status, update_meta, publish), `game_status` after the call. A game card's `status=failed` is the
  game's lifecycle, so it never turns the tool call into `outcome=failure`. Titles, briefs, files and URLs stay out.
  Both stdio asset names still use `tool_name=motion_assets`; WebMCP uses the
  original public name. Older events may omit these dimensions.
  To measure `read`, filter `properties.product IN ('openmotion', 'opengame')` (or a single product), exclude `env=test`, select the
  appropriate `*_tool_finished` event and `action=read`: count distinct `call_id`
  for observed calls, divide successful calls (`outcome=success`) by all observed
  calls for success rate, and aggregate `duration_ms` (e.g. median/p95) for latency.
  Stdio rejected inputs have `accepted=false` and no start event; use finished
  events for the denominator, or filter `accepted=true` explicitly when measuring
  accepted executions only. Each invocation, including replay, is a new call.
  Browser and stdio are separate transports; do not sum starts and finishes or add
  domain-result events to call counts. This measures observed call outcomes, not
  paid generation completion, human media acceptance or guaranteed billing usage.
- For MCP exports, use `export_request_result` to measure submission and join its
  `job_id` to `export_result` for the one terminal worker record. A failed terminal
  job has a bounded `failure_stage` and `error_code`, including interrupted or
  expired jobs. Polling success means the read worked. Studio UI exports use their
  existing separate pipeline.
- `asset_import_result` includes requested, added, reused and failed item counts when
  a batch result is available. `asset_import_item_failure` reports one count per
  allowlisted failure category per committed request. Sum its `failed_count` to
  break down item failures, keeping it separate from call-level outcomes.
- WebMCP registration: `webmcp_registration_result` records one result per
  attempted tool registration (`success`, `failure` or `cancelled`), including
  validation/duplicate refusals and teardown cancellation. Use this event for
  registration counts; existing native/polyfill and registration-error events
  remain diagnostic signals. A disabled tool preference or absent modelContext
  makes no tool-registration attempt. The existing consent, Do Not Track,
  configuration retry and best-effort delivery policies apply to all three events.
- Domain results: create/open/edit/import/restore and export request/cancel. Replayed
  operations do not manufacture additional domain completions. Preview returned by
  a tool does not imply the host opened it.
- Worker export terminal state, after render and available technical verification;
  it is distinct from queue acceptance and does not assert human content acceptance.
- Studio project readiness and load outcome, plus project-sidebar creation/switching.
- Motion editor exports started from the Studio UI: one `studio_export_request_result`
  per start attempt (accepted or rejected with a safe code) and one
  `studio_export_result` per accepted render when that tab observes its terminal
  state, joined by a browser-minted `export_id`. These renders run in the editor's
  own pipeline and never reach the worker `export_result`, which stays MCP-only.
- Motion editor manual edits: one `studio_edit_result` per committed history entry,
  emitted where Studio claims the entry, with a closed `edit_kind` and the `surface`
  the gesture started on. Coalesced claims of one entry report once. Writes
  dispatched by an in-page Agent tool are skipped; MCP edits never reach this path.
  Project rename and asset rename/delete report from their own commit points, and
  save failures report `outcome=failure` with a status class only.
- Undo/redo outcomes, UI asset imports (counts, entry point, safe category),
  notices actually shown (missing FFmpeg, external file conflict, unreachable
  project) and editor intent clicks through `ui_click` with `page_name=studio`;
  theme, language and privacy-settings choices made in the settings center use area `settings`.
  `ui_click.option` carries the chosen value of a control with a small fixed set.
- UI export events carry `video_duration_bucket` for the composition being rendered;
  the request event and `studio_load_result` carry `clip_count_bucket`,
  `asset_count_bucket` and `composition_count_bucket`. They are read from what the
  editor already holds in memory at that moment and report `unknown` otherwise:
  at load the timeline and file tree have usually not arrived, so the load values
  are mostly `unknown` and the export request is the reliable reading. No raw
  duration, count or file size is sent.
- Explore, the top creative navigation and the creative Studios (`studio/src/motion/exploreTracking.ts`):
  one `page_view` per arrival on Explore (`page_name=explore`, with `explore_community` and `medium`), the
  Motion, Design and Cinema Studio template landings and the Design image, Cinema and Sound forms (`page_name=creative_studio`, with `studio_id`,
  `scene_id` and `landing`) and a model overview (`model_overview`). Filter and tab
  changes inside Explore are clicks, not further views. Clicks use areas `creative_nav` (reported with the page
  the navigation is shown on), `explore_tabs`, `explore_spotlight`, `explore_featured`, `explore_feed`,
  `explore_collection`, `capability_index`, `studio_bar` and `model_overview`. Each `creative_nav` click and every
  creative `page_view` also carries `nav_layout` (`top` for the top tab bar, `sidebar` for the app sidebar), the
  primary navigation the build renders, so the two layouts can be compared. A generation submitted from a
  Studio form reports `asset_generation_submit_result` with `page_name=creative_studio` and the Studio, scene
  and model (`model_provider` + `model_id` split from the catalogue key; custom providers send neither); when
  the submission came directly from a curated model hub template remix, it also carries `hub_id`,
  `template_id` and `prompt_edited` (and consumes the draft attribution on success or prompt reset so later
  unrelated prompts are not misattributed). Other destinations are catalogue ids accepted only as `slug`s;
  prompts, example copy and model labels are never fields. The Design Studio template landing reports
  `studio_id=design, landing=true`. Category changes report `studio_bar/scene_tab` with `scene_id` and template
  opens report `studio_bar/open_template` with both `scene_id` and `template_id`.
  The Motion Studio banner's editor button reports `studio_bar/open_editor` with `studio_id=motion`.
  The Motion Studio template shelf reuses `studio_bar/category_select`, `load_more`, `view_all_templates`
  and `open_template`; the shelf loads its next batch automatically when scrolled near the end, and `load_more` reports each such batch. Explore Design template cards and their Try buttons report `explore_collection/open_template`
  with their Design scenario and template IDs.
  The Explore banner's editor button retains `explore_spotlight/slide_action` for the first Motion slide.
  Explore curated collection banners (such as the Fable 5.2 game showcase banner) report one `surface_view`
  (`page_name=explore`, `area=explore_collection`, `element=banner`, `collection_id`, `hub_id`) once per page load
  when Explore is active — route-activation / page-load semantics rather than viewport intersection, surviving locale
  or community remounts — paired with `ui_click` (`area=explore_collection`, `element=open_collection`).
  A Cinema template card uses `studio_bar/try_prompt` with its `template_id`, `scene_id` and zero-based `position`.
  Opening a template prepares a draft. Generation submission is counted separately.
- Model hubs (`page=model-hub`): one `page_view` with `page_name=model_hub`, `hub_id` and `signed_in` once the
  sign-in state is known; when the Black Friday header pill is shown (on both video showcase and game model hubs),
  one `surface_view` (`area=hub_header`, `element=banner`, `hook_id=model_hub_bf_pill`, `campaign_id`, `entry_id`,
  `hub_id`, `signed_in`) after account resolution completes, sharing `entry_id` with the pill's `claim_offer` click;
  clicks in areas `hub_header`, `hub_hero`, `hub_videos`, `hub_video_detail` and
  `hub_availability` carry `hub_id`, `hub_video_id` (catalogue id), `signed_in` and, for scene filters, a
  `filter_value` slug. Video titles, creators, post links and search text are never fields.
- Seedance 2.6 in Video Community (cloud v2). Use the existing events below within a visit.
  Views require at least 50% visibility for one continuous second in a foreground tab.
  - Explore card: `element_viewed` with `area=home_model_rail`, `element=seedance_2_6`.
    The corresponding `element_clicked` uses `element=open`, `option_value=seedance_2_6`.
    Both include the 1-based rail position.
  - Community: `element_viewed` with `area=hub_header`, `element=seedance_2_6` counts arrivals
    from any route. Header clicks with `option_value=seedance_2_6` distinguish a manual switch
    (`community_tab`) from opening the campaign site (`open_detail`). A preselected tab emits no switch.
  - Use the existing gallery events with `template_id` from the Seedance 2.6 catalog for card views,
    details, copies and `start_use`. On `start_use`, `option_value` is `card`, `detail` or
    `campaign_link` (a recognized remix link applied in Studio). A plain link without a remix ID
    does not prove campaign origin. Legacy clients use `remix_source` for clicks and submit results.
  - Validated video submissions use `element_clicked` with `area=media_generator`, `element=generate`
    and `option_value=seedance_2_6_<origin>`. The origin is the remix source above, `template`
    for an older draft, or `direct` for a 2.6 model without a 2.6 template. An edited template adds
    `_edited`. One action can start multiple requests. Count distinct `entry_id` for actions
    (or filter to `position=1`) and distinct `trace_id` for requests. Automatic resubmits add no clicks.
    Join the server's `generation_finished` by `trace_id` for `success`, `failure` or `cancelled`.
    Use its actual `model_id` if the user switched models after applying a template. Requests without a
    terminal event have unknown outcomes. Never include prompt text, input URLs or error messages.
- The template gallery shared with the website (`web/template-gallery.ts`, shown in the
  connection dialog):
  copy click and the actual copy result, preview open, use, category change and
  one search per query, through `ui_click` area `templates` and
  `template_instruction_copy_result`. `template_id` is the catalogue id and is
  accepted only as a `slug`; a non-matching id is omitted and the event still
  sent. Titles, authors and URLs are never fields. When the workspace catalogue
  records the template a project was created from, the same id is added to
  `studio_load_result` and both UI export events.
- Editor events carry `project_scope`; `project_id` is sent only when the Studio
  project id is a UUID. The built-in local project (id `project`) reports
  `project_scope=default` and no id; names and titles are never sent.
- All 78 retained Studio event names are registered in
  [studio-events.ts](studio-events.ts) and included in the same derived browser
  admission registry: startup/preview/render/performance, editor interaction,
  feedback/desktop, save/error/transaction, SDK, WebMCP status and audio FX.
  Existing `trackEvent` and `trackStudioEvent` callers use the OpenMotion transport.
  Their [adapter](studio-properties.ts) removes private fields before queueing;
  upstream tokens, transports and automatic experiment enrollment remain disabled.
  Feature visibility and SDK gates do not change: hidden feedback, desktop and
  audio-FX features emit only when their existing producer actually runs.
- Manual import/export recovery uses `studio_io_action` and `studio_io_result`,
  joined by one random `attempt_id` per intentional action. The Studio-only
  `beginStudioIo` helper reports at most one result; automatic reads and background
  render updates do not create actions. Import counts cover only the files selected
  in that attempt, and a subsequent listing failure does not turn confirmed imports
  into failed imports. A successful render recheck means the query succeeded, even
  when `state_after=failed`. An inaccessible file is `failure/unavailable`; a network
  result that cannot confirm availability is `unknown/unknown`. Opening a new window
  is `success` with `delivery_status=opened`; a blocked popup is `failure` with
  `delivery_status=popup_blocked`. Passing a download to the browser reports
  `outcome=unknown`, `file_status=available` and
  `delivery_status=browser_save_requested`; it does not confirm a saved file.
  Only fixed actions, outcomes, statuses and aggregate counts are allowed: no
  project/task identity, file names, paths, content or full error messages.
- The editor's template library reports with the names of the shared OpenMotion
  tracking sheet, so its funnel lines up with the website's: `surface_view` for
  the library, a gallery card, a template's detail and the instruction to copy;
  `ui_click` areas `template_card`, `template_detail`, `template_instruction` and
  `template_discovery`; `template_search_result`, `template_filter_result` and
  `resource_download_result`. A template is identified by `template_id` only
  (a bounded slug); titles, authors and URLs are never fields. `placement` says
  how a detail was reached: `catalog`, `related`, `random` (Surprise me) or
  `navigation` (previous/next). `detail_view_id`, `copy_attempt_id`,
  `download_attempt_id` and `search_id` are random UUIDs that tie a click to its
  result. Recreate and Recreate-and-submit report `start_use` with
  `template_action` and copy that same instruction; the instruction panel has no
  Copy control of its own, so no separate copy click is reported. Every copy
  reports `template_instruction_copy_result`, and only `clipboard_written` is a
  successful copy. `host_product` names the instruction variant that was copied
  (the library builds the Codex one), not the client the user later pastes it
  into. A category or filter option is sent
  as a lowercase slug of the stable catalogue value and omitted when it cannot be
  reduced to one. `template_search_result.search_keyword` is the one free-text
  field in the registry: the settled search-box value, trimmed and capped at 100
  characters, sent once per keyword 500 ms after typing stops and never per
  keystroke. A card impression (`template_card` / `card`) is reported once the
  card has been at least half visible for one unbroken second and is not covered
  by the detail, once per search, filter and sort combination, so click-through
  per card can be read. Hover, scroll depth, autoplay and video progress are not
  reported. These events carry no project fields yet.
  Library exposure records the actual dialog opening, including pending or failed
  catalog loads; it omits `result_count` because that count is not known at opening.
  Loading retries and locale changes do not create another opening. Instruction
  exposure waits until at least 1% of its text enters the viewport in a visible tab, once per
  detail view. Recreate and Recreate-and-submit carry the same `copy_attempt_id`
  on their `start_use` click and copy result; Open-and-edit has no copy attempt.
  `library_view_id` identifies an opening, `discovery_id` groups search and
  recovery activity (reset on reopening or after 30 minutes of inactivity),
  and `result_set_id` names the results for the current search, filter and sort
  context. A search can also settle when submitted or used, but not during IME
  composition. Recovery exposure requires the expanded panel to intersect a
  visible viewport. `template_search_handoff_result` tracks an instruction
  copy attempt with a fixed source kind and status. A manual-copy fallback
  remains distinct from `clipboard_written`. In the library, the reference entry
  emits `surface_view` with `element=reference` once per result set when at least
  half of the button is visible for one second, or when clicked sooner. Count
  distinct `result_set_id` on this view and the corresponding reference click
  for entry click-through. Reference source changes, opening the local file
  picker and copy attempts use `ui_click` with the fixed `source_kind`.
  A selected file produces one `studio_asset_import_result` with
  `entry_point=template_reference` and `outcome=success|failure|unknown`.
  Cancelling the picker produces no import result. Unknown uploads do not count
  as failures. Events from the home entry carry `reference_entry=library_home`;
  search recovery keeps its existing attribution. Using the home action does
  not emit a search. File names, paths, asset and version IDs, reference links,
  descriptions and contact details are excluded from these events. Copying a
  request does not confirm Agent execution. Template request intake is not exposed.
    The enhanced handoff detail reuses the same click/copy-result events rather than
  skipping them because its layout flag is active. Clipboard failure reports
  `manual_fallback_shown`, and editable-project preparation reports `open_edit`.
  The isolated local review entry disables collection without removing those
  instrumentation calls. Project/source continuation remains a separate gap.

The adapter preserves fixed actions, counts, booleans and safe catalog/control
identifiers. It drops messages/stacks, file paths, selectors, composition/block
names, free-text feedback, breadcrumb text and arbitrary error names. Feedback
retains `has_comment`, rating, an opaque browser-minted identifier for the prompt and fixed question/answer categories; resolver
mismatches become per-kind counts, and attempt rollups retain total attempts and
distinct-operation counts without raw JSON keys. Audio parameter numbers are
bounded; string parameters retain only a fixed engine-catalog `value_category` and
`value_kind=category`. Custom effect/preset/parameter identifiers become `other`.
Unknown event names are ignored. Invalid required fields prevent the event from
being queued; optional invalid fields are omitted. The server still rejects
unknown fields and forged common properties rather than applying this adapter.

Coverage follows the existing producers; it does not invent new product actions.
Installer/integration/resource-read events, actual WebMCP tool-execution outcomes,
every successful editor save/import gesture and human review/adoption results
still need their own confirmed completion semantics. WebMCP status signals and
save-failure/blocked signals are not those missing success/result events.
Worker origin is `worker`; its caller's host context is persisted, while a full
request-to-worker operation context is not. Pending cancellation has a cancel
result but no worker completion because no worker claimed it.
Editor UI coverage has known gaps: a render whose tab reloads before it finishes, or
whose cancel the server never confirmed, has a request result but no terminal result;
caption and beat undo stacks, keyboard playback, frame stepping and source-editor saves
are not reported; `edit_kind` is derived from Studio's fixed history labels, so an
unmapped label reports `other`. Turning sharing off is itself not reported, because
the preference applies before the event could be sent.

The compatibility adapter bounds initialization-waiting calls at 64. The queue is
process-local: 64 events, batches of 16, one in-flight request, a one-day
TTL and retry backoff capped at one minute. Disabling aborts and drops pending data;
shutdown drains for at most two seconds. Crashes, queue overflow, page termination
or permanent collector rejection may lose events. Add durable delivery if product
decisions require guaranteed counts. Public ingest tokens are not read/admin keys,
but forged events and quota abuse still require collector-side rate limiting and
monitoring; this package is not an anti-fraud boundary.

## AI asset generation

The shared model gateway owns three worker events for Studio and MCP. Each carries
`modality` (`image`, `video`, or `audio`); speech and music both use `audio`.

| Event | Emission point | Additional fields |
| --- | --- | --- |
| `media_generation_requested` | A generation submission reaches the gateway with a recognized modality, before validation and routing. | None |
| `media_generation_submitted` | The gateway persists a new queued job. Replaying its idempotency key returns the original job. | `job_id` |
| `media_generation_result` | The gateway persists a completed, failed, cancelled or interrupted job. Interrupted workers produce a failed result. | `job_id`, `job_state`, `asset_count` |

Count distinct anonymous installations per modality and window, and distinct
submitted jobs. Attribute results to the original submission date. A job succeeds
when it completes with at least one saved asset. The success rate divides those
jobs by all submitted jobs, including cancelled, failed and unresolved jobs at
the report cutoff. Inspect, list and status calls do not enter this cohort.
A local save retry can update the terminal result for the same job. Use the latest result per job at the report cutoff. It does not add a model request or submission. Count outputs saved to the workspace library or project once per output.
Generation uses the existing telemetry preference and installation identity.

Studio recovery keeps request acknowledgement separate from execution outcome. An uncertain export receipt reports `studio_export_request_result.outcome=unknown`; a later identity-matched lookup can report one terminal result with the same browser `export_id`. Progress loss, cancelling and an inactive unknown record never produce a failed or cancelled terminal event. `studio_asset_import_result` retains its entry-point categories and reports confirmed failure, unknown and pending counts separately; unknown/pending items are not counted as failed. The manual `reload_editor` recovery action records only an unknown handoff outcome, not confirmed recovery.

## Page arrivals, Game Studio and cloud sharing

Every workspace surface reports one `page_view` when the user arrives. Game Studio, Super Agent, Workflows (hub and each
workflow), the Design project list and the Design project editor use `page_name=creative_studio` with `studio_id`
`game`, `super-agent`, `workflows` or `design`; `scene_id` carries the Super Agent mode, the workflow id, `projects` or
`project-editor`. Opening a game, a chat or a workflow step inside the same surface is not a new arrival.

Game Studio reports the try → create/remix → hand off → play → share funnel with `studio_id=game`:

| Signal | Emission point | Meaning |
| --- | --- | --- |
| `ui_click` (`area` `game_composer`, `game_market`, `game_sidebar`, `game_detail`, `game_handoff`) | The handler of Start building, an option chip, a category/sort control, a game card, Remix, Edit in Agent, Continue in Super Agent, Copy instruction, Open in Codex, the detail tabs, Reload, Full screen and Open external. | Intent only. `game_option_kind`, `game_view`, `selected` and `filter_value` are fixed categories. |
| `game_create_result` | After the local game service answered Start building (`create_route=brief`) or Remix (`remix`). | `success` means a draft exists and was handed to Super Agent (`handoff=super_agent`) or opened (`detail`); it is not a finished game. Failures distinguish `service_unavailable` from `rejected`. |
| `game_action_result` | `play` once per opened game: `success` when the game frame fires its load event, `failure` when no playable page could be resolved (a frame cannot tell an error page from a game, so a broken game that still serves a page counts as loaded; games that only open on the creator's site report no play); `favorite`/`unfavorite`/`like`/`dislike`/`clear_reaction` after the service saved or rejected the change; `copy_link` and `copy_instruction` after the clipboard write; `preview_auto_refresh` when an open preview silently swaps to a newly delivered revision while idle; `preview_manual_refresh` when the player clicks the `"New version ready · Refresh"` pending-update pill. | `unavailable` means the action could not run (no shareable link, local service offline). |

Game fields are `game_id` (catalogue id or UUID), `game_source` (`template`, `community`, `mine`), `game_genre`,
`game_status`, `game_orientation` and `multiplayer`. Titles, briefs, prompts, instructions and links are never sent.
Game detail openings report `surface_view` (`area=game_detail`, `element=detail`), agent handoff views report
`surface_view` (`area=game_handoff`, `element=handoff`), curated collection banners in Discover templates (such as
the Fable 5.2 showcase banner) report `surface_view` (`area=game_market`, `element=banner`, `collection_id`, `hub_id`)
once per page load when Game Studio is active (route-activation / page-load semantics rather than viewport
intersection, paired with `ui_click` `area=game_market`, `element=open_collection`), settled market searches report
`game_search_result` (`search_keyword`, `result_count`, optional category `filter_value`), trailer actions report
`ui_click` (`create_trailer`, `regenerate_trailer`, `open_trailer_project`) paired with `game_action_result`
(`start_trailer`, `regenerate_trailer`, `open_trailer_project`), and Assets game entries report `ui_click`
(`page_name=assets`, `area=assets_library`, `element=open_game|view_all_games|open_game_studio`).

The Leaderboards tab (in Game Studio showcase) reports `surface_view`
(`area=game_leaderboard`, `element=library`) each time the tab is shown, `ui_click` (`element=collection_tab`) when a
view tab or sub-board chip is pressed, `surface_view` (`element=leaderboard`) once per board per visit under the shared card-impression rule
applied to the board header (at least half visible, visible tab, no modal, one unbroken second; a whole board is taller
than short windows), `ui_click` (`element=open_game` / `remix_game`) with the game fields when a ranked
game is opened or remixed, and `ui_click` (`element=try_prompt`) with a desensitized mechanic slug when a trend or opportunity row seeds original creation. Board events carry `leaderboard_id` (`trend_board`, `h5_playable`, `market_trends`, `opportunities`, `monetize`, `new`, `social`, `origin_earn`, `hot`, `remix`) and
`leaderboard_data` (`live` for boards built from real catalogue/R2 data, `curated` for the hand-picked WeChat Mini Game
list, `mock` for legacy placeholder boards); the click's `position` is the game's
1-based rank in that board. Analyses must exclude or separate `leaderboard_data=mock` clicks.

The earnings news block inside Game info reports `surface_view` (`area=game_news`, `element=news`) once per game per page load when at
least half of it is visible, with `news_item_count` and `news_sample` (sample placeholders shown with `?earnings=sample`).
Opening a source link reports `ui_click` (`area=game_news`, `element=open_news_source`) with `news_item_id`, `position` and
`news_source_type` (`primary`, `reported`, `estimate` or `sample`); Remix from that block reports `ui_click`
(`area=game_news`, `element=remix_game`). Names, amounts, headlines and source URLs are never sent.

The Community tab (right after All games in Discover templates, game mode) reports `surface_view` (`area=game_community`,
`element=library`) each time the tab is shown, with `news_item_count` and `news_new_count` (items added since this
browser last opened the tab; 0 on a first visit). Changing a filter reports `ui_click`
(`element=filter_option`) with `filter_value` as `<kind>-<value>` from fixed lists (`type-earnings`, `platform-wechat`,
`region-cn`, `type-reset`); opening the original post reports `ui_click` (`element=open_news_source`); "Make one like this"
reports `ui_click` (`element=try_prompt`); paging reports `ui_click` (`element=load_more`). Picking a hot topic reports `ui_click` (`element=open_news_topic`) with the topic slug in
`filter_value` and its rank in `position`; following or unfollowing a community reports `ui_click`
(`element=follow_community`) with the platform id in `filter_value` and `selected` (true when followed). Following a topic uses the same event with `filter_value` as `topic-<slug>`. The filter kinds
also include `topic-all`, the board tabs `board-posts` / `board-topics` and their window
`range-7` / `range-30`. A post opened from the hot posts board opens its detail in the tab and reports `open_post` with its rank as `position`. Liking a post on OpenGame reports `ui_click` (`element=like_post`) with the item fields and `selected`.
Opening a post inside the tab reports `ui_click` (`element=open_post`); an emoji reaction on it reports
`ui_click` (`element=react_post`) with the reaction id in `filter_value` and `selected`; a game played from the post's
suggestions reports `ui_click` (`element=open_game`) with the game fields, the post's `news_item_id` and `position`.
The next page loads on its own near the end of the list and reports `load_more` each time. The Explore banner that
leads here reports `ui_click` (`page_name=explore`, `area=explore_featured`, `element=open_studio`, `nav_target=community`). Item events carry `news_item_id`,
`news_type` (`earnings`, `platform`, `howto`, `trend`), `news_source_type` (`primary`, `official`, `reported`) and the item's
1-based `position` in the filtered feed. Titles, summaries, prompts and source URLs are never sent. Return visits are
counted from repeated `surface_view` events per person; creation that follows a `try_prompt` click is joined through the
session's next `game_create_result`.

The shared cloud-share popover (Design, Game and Super Agent artifacts), the Game Publish panel's OpenDesign link actions (`publishLink` / `copyGamePublishLink`), and `GameShareStatsCard` link copy report `web_publish_result` per operation: `publish`,
`resume`, `new_link`, `stop`, a user-initiated `copy_link`, and `sign_in` started from sharing (the popover also reports `ui_click`
with `area=web_publish`, `element=open_publish` when opened). `copied` marks a publish
that also copied its link; `error_kind` separates `auth_required` and `conflict`. When opened while signed out, the
popover reports `surface_view` (`area=entitlement_gate`, `element=gate_card`) with `hook_id` (`game_publish_signin` for
games, `cloud_share_signin` for other targets) and forwards `hookId` + `entryId` into `POST /api/settings/account/login`
so `account_sign_in_result` joins 1:1 with the triggering click. URLs and titles are never sent.

The game publish wizard (platform tiles beside the game preview) reports `ui_click` (`page_name=creative_studio`,
`area=game_publish`, `studio_id=game`) with `publish_platform` (`wechat`, `douyin-minigame`, `qq`, `taptap`,
`xiaohongshu`, `douyin`, `playgama`, `crazygames`, `itch`, `telegram`, `openpaas`, `playable-ad`): `element=choose_platform` when a platform tile is picked,
`download_package` when a built package or store art is downloaded, and `open_platform_link` when a console or documentation
link in the publish step controls is opened (links inside Agent replies are not counted). Platform results (review passed, live) stay in the platform consoles and are never reported.

### Login & monetization touchpoint attribution (`hook_id` + `entry_id`)

For cloud v2 `element_clicked` in `area=composer`, both the conversation and asset composers report
`open_sign_in_modal` when the guest action opens the embedded sign-in dialog. Selecting a provider or submitting
email can then report a separate `entitlement_gate/sign_in` click. A direct redirect or provider popup reports
one `composer/sign_in` click, including when the modal host starts the handoff. The host's `element_viewed`
in `entitlement_gate` covers both paths and does not by itself confirm that a dialog appeared.
Both paths map `studio_generate` to `hook_id=onboarding_signin` and pass the same `entry_id` to the next step.
Neither click proves that authentication completed. Older builds used `sign_in` for both paths. Segment by
`app_commit` and use matching gate exposures where available. Missing exposures cannot prove a redirect.
Legacy `ui_click` values are unchanged.

The Agent model picker's `composer/upgrade` exposure and click use the current route. A new task at `/agent`
uses `home`, an existing conversation uses `chat`, and Studio routes use `studio`. Older builds always reported
`chat` for this placement.

All plugin login and upgrade touchpoints share the closed `entitlementHookIds` enum (`hook_id`) and a per-click UUID
(`entry_id`). Studio also attaches global `signed_in` context on Studio events once account resolution completes
(without overriding explicit caller fields):
- Exposure: `surface_view` across `area=entitlement_gate` / `element=gate_card` (`hook_id`), `area=entitlement_modal` /
  `element=modal` (`balance_gate_topup`, `concurrency_gate_upgrade`, `failure_card_topup`), `area=campaign_banner` /
  `element=banner` (`bf_banner`, `explore_bf_hero`), `area=campaign_banner` / `element=modal` (`bf_banner` for the
  OpenMotion MAGI-2 modal; `bf_modal_image` for the OpenGame modal since the 2026-12-01/02 A/B test ended, with
  `bf_modal_discount` kept only for test-period data and preview URLs), `area=hub_header` / `element=banner` (`model_hub_bf_pill`), and
  `area=provider_detail` / `element=gate_card` (Settings balance-low recharge banner). The header sign-in waiting popover reports
  `area=account` / `element=guide` (`header_signin`, `offer_kind=sign_in`, sharing the sign-in `entry_id`) once per
  sign-in when it first shows on screen; a rebuilt header or the clipped collapsed-sidebar entry does not count it again. Game publish sign-in gates emit
  distinct impressions and clicks for the publish panel (`game_publish_panel_signin`), failed publish card
  (`game_publish_failed_signin`), post-publish share hook (`game_publish_post_signin`), and Telegram link step
  (`game_publish_telegram_signin`), each with `studio_id=game` and `publish_target=game`.
  The game remix panel's "draw a hero with AI" step shows the Super Agent's own sign-in / upgrade card, so it reports
  through the same hooks (`studio_generate`, `studio_free_gate`); `game_action_result` adds `action=hero_ai_sign_in`
  when that card resumes and `action=hero_ai_generate` for each drawing (`outcome` success / failure, `unavailable` when the player stopped it; `duration_ms`; `model_id`).
  "Draw a theme with AI" uses the same cards and hooks and reports `action=theme_ai_sign_in` / `action=theme_ai_generate`
  the same way (one result per whole theme, however many pictures it took); its clicks are `theme_ai_open`,
  `theme_ai_generate` (`filter_value=retry` for a retry that only draws the missing pictures) and `theme_ai_keep_current`,
  and picking a drawn theme reports `skin_option` with `filter_value=ai`. The panel's other
  controls report `ui_click` with `area=game_remix` (`skin_option`, `hero_option`, `swap_hero`, `hero_ai_open`,
  `hero_ai_generate`, `hero_ai_keep_current`, `param_slider`, `reset_params`, `make_mine`, `compare_toggle`,
  `agent_suggestion`, `share_copy`, `remix_again`, `play_new_version`); `filter_value` carries a look, number or
  option id, never free text. A remix-aware game's first playable frame and cleared levels report
  `game_action_result` with `action=remix_ready` (`duration_ms`) and `action=level_clear`.
- Click: attributed `ui_click` events carry `hook_id` + `entry_id` across header Pricing (`header_pricing`), header
  sign-in (`header_signin`), Black Friday banner, Explore hero & the Black Friday card beside the home model grid (`bf_banner`, `explore_bf_hero`, `explore_bf_grid`), OpenGame Black
  Friday modal (`bf_modal_image`; `bf_modal_discount` only in 2026-12-01/02 test data; checkout keeps the registered
  `od_entry_source=bf_banner`), Model Hub header pill
  and cards (`model_hub_bf_pill`, `model_hub_signin`, `model_hub_upgrade`), Settings sign-in/subscription actions
  (`settings_signin`, `settings_subscription`, plus `open_browser_signin` when a sign-in attribution is active), Media
  & Sound composer gates (`studio_generate`, `studio_free_gate`), and Cloud Share / Game Publish
  (`game_publish_signin`, `game_publish_panel_signin`, `game_publish_failed_signin`, `game_publish_post_signin`,
  `game_publish_telegram_signin`, `game_publish_unlisted_upgrade`, `cloud_share_signin`). Supplementary navigation and
  setup clicks (`open_account`, `open_subscription`, `open_upgrade` — the header account menu's Upgrade row for plans below Max —, `get_api_key`, `connect_provider`, plus fallback
  `open_browser_signin` and `open_account_settings` which carry `hook_id` without a checkout `entry_id`) record intent
  without joining to a specific checkout `entry_id`. Super Agent's inline sign-in / upgrade cards report under the same
  Media gate hooks (`studio_generate` / `studio_free_gate`, `page_name=creative_studio`, `studio_id=game`): the in-card
  login forwards that hook + click `entry_id`, the upgrade anchor opens the attributed pricing page with the same
  `entry_id`, and a detected upgrade emits `entitlement_refresh_result` before the conversation resumes. The Super Agent
  publish sign-in card (publish blocked while signed out) reports under the Cloud Share hooks instead
  (`game_publish_signin` for games, `cloud_share_signin` otherwise, plus `publish_target`) and forwards that hook +
  click `entry_id` to login.
- Backend join: `POST /api/settings/account/login` forwards `{ hookId, entryId }` (plus optional `studioId`, `modality`,
  and `entryFrom`) to `account_sign_in_result` and passes `OPEN_DESIGN_AMR_ORIGIN`, `OPEN_DESIGN_AMR_ENTRY_ID`,
  `OPEN_DESIGN_AMR_ENTRY_SOURCE`, `OPEN_DESIGN_AMR_ENTRY_AT`, and `OPEN_DESIGN_AMR_PLACEMENT_ID` into the spawned
  `vela login` connector process. Local failures, including a device authorization request that fails before a browser opens, retain the click UUID. The pinned connector forwards the OpenGame origin and valid entry attribution on the activation URL. Reopening a pending authorization from the header reuses its original login `entry_id` on the `open_browser_signin` click. The page can join to the login using the prefixed browser entry ID.
- `POST /api/settings/account/subscription` forwards the 4D `od_*` query parameters (`od_origin`, `od_entry_source`,
  `od_entry_id` prefixed with `opengame-` in OpenGame builds, `od_entry_at`, and `od_placement_id`) to the OpenDesign
  dashboard billing page without `utm_*` parameters.
- Upgrade clicks: every Pricing link (header Pricing/Upgrade, Black Friday banner, Explore hero, model hub
  pill, game feed banner, Studio Free gate card, game studio gate, monetization gate modal, Agent upgrade cards, game
  publish "Upgrade to Go+") opens that same dashboard billing page through `POST /api/settings/account/subscription`
  with the link's own `hookId` / `entryId` / `studioId` / `modality`, so `od_entry_source`, `od_entry_id` and
  `od_placement_id` match the Pricing link. A guest, or an account the page does not know yet, first starts the local
  sign-in (`POST /api/settings/account/login` with the same `hookId` / `entryId` / `studioId` / `modality`); the billing page opens by itself
  once that sign-in finishes, and nothing opens when it is cancelled or fails. The model hub "View plans" button opens
  the billing page with `hookId=model_hub_upgrade`. Each click reports where it actually landed as `destination`
  (`amr_plans` | `sign_in` | `landing_pricing`) once the service request settles: `sign_in` when the click started a
  sign-in that the billing page follows, `landing_pricing` when the service could do neither and the click fell back
  to public Pricing (the model hub's Settings fallback omits `destination`).
- Upgrade resumed after sign-in: three sign-ins that did not open the billing page by themselves now continue to it
  once when the account comes back on Free or Go, and emit `upgrade_resume_open` (`hook_id`, `entry_id`,
  `destination=plans_dialog`, `resume_reason`, optional `studio_id` / `modality`; same event name as OpenMotion):
  `agent_card_sign_in` when a Super Agent account card's browser sign-in finishes (the card's own `studio_free_gate`
  attribution; an account that was already signed in still gets the Upgrade button); `agent_media_sign_in` when the
  sign-in started on Model providers opened with `entry_from=agent_media_signed_out` (`hook_id=agent_media_gate`, the
  sign-in's `entry_id`); `upgrade_sign_in_retry` when an upgrade click's sign-in was cancelled, failed or expired and
  the visitor then signed in with Get started or Settings (the click's own attribution). The last two are kept for
  30 minutes in localStorage (hook, entry id, studio, modality only), used once, dropped for Plus and above, and
  replaced by any newer upgrade click.
- Return refresh: returning to the window after checkout emits `entitlement_refresh_result` (`hook_id`, `entry_id`,
  `outcome`, `plan_changed`) through the shared `refreshEntitlementAfterCheckout` helper.

## Template detail handoff coverage

The approved detail is enabled from the normal template-library entry. The legacy
`templateHandoffPreview=0` compatibility switch can restore the previous detail
for a session; no query parameter is needed for the new flow.

| Question | Event and trigger | Join and deduplication |
| --- | --- | --- |
| Did someone inspect related options? | `surface_view` for `template_related/related` after its first eligible card impression; `template_card/card` for each related card | At least 50% visible for one uninterrupted second in a visible tab; once per source detail and card. Related cards and clicks include `source_template_id`, target `template_id`, source `detail_view_id` and displayed `position`. |
| Was guidance or help used? | `ui_click`: `view_guide`, `back_to_template`, `view_full_page`, `handoff_help`, `copy_color`, `close_detail`; `surface_view` `template_guide/guide` when the same-dialog guide opens | The current template and detail-view UUID; a help opening counts once per opening, not per pointer move. Color clicks never carry a color value. |
| Did editable handoff resolve and open? | `ui_click/start_use` for `open_edit`, followed by `template_project_result` on observed `create`, `reconcile` or `open` completion | The click and results share the stable `operation_id` for the guarded request; fresh `handoff_attempt_id` per operation attempt; captured initiating detail; confirmed project UUID only. |

Studio no longer emits `back_to_project` after removing the button. The event
registry still accepts it from older Studio versions.

Create-stage success means the preparation call resolved to an exact project,
including recovery of the same request; it is not a count of newly created projects.
An interrupted response is `unknown`; an authoritative empty lookup is
`not_found`; a failed lookup remains `unknown`. Opening is successful only when
the project-opening callback confirms it. Retrying an existing project never emits
another create result. `retry_template_project`, `check_template_project` and
`open_prepared_project` distinguish explicit recovery intents.
An opening callback is not evidence that a particular content version became
visible or that the user approved it; those downstream outcomes remain separate.
Editor save-guard rejection occurs before creation and reports a confirmed failure,
not an uncertain server result. An authoritative empty reconciliation enables
retry with the same request ID. Pending request identities are retained in bounded
session storage so reopening the library checks that request before creating;
completed requests are removed from the pending list. Unavailable storage cannot
guarantee retention after a reload.

Existing copy semantics remain: `clipboard_written` is the only successful copy,
and manual fallback is not success. No event claims that an external Agent received
the copied instruction, created a film, or exported it. Exact copy-to-Agent-to-work
provenance is not added by this change; do not infer adoption or output rates from
copying. No titles, material names, instructions, color values, URLs or raw errors
are admitted. Existing consent, browser admission and `product` (`openmotion` / `opengame`) filtering
remain in force. UI tests use fake senders; live readback requires env=test and an
isolated test-run UUID.

## Strategy telemetry enrichment and cost-controlled sampling

- **Unified media generation telemetry (`gateway/media-telemetry.ts`: `media_generation_requested` / `media_generation_rejected` / `media_generation_replayed` / `media_generation_submitted` / `media_generation_retry_started` / `media_generation_retry_rejected` / `media_generation_result`):** Both `ModelGateway` (`executor_kind=gateway`: `image | video | audio`) and `CapabilityCenter` script executors (`executor_kind=script`: `3d-asset`, `3d-world`, and future multi-step scripts) plus pre-gateway entry guards (`/api/generations` and `/api/capabilities/run` 503 Studio-not-open, `requireNativeRuntime` missing, and pre-submit capability validation failures) share one unified telemetry recorder and closed conservation funnel (`requested = submitted + rejected + replayed` globally, per `modality`, per `executor_kind`, and per `entry_surface`, subject to normal process lifecycle; concurrent in-process waiters on a failing script run close their `requested` with `media_generation_rejected` so only the primary execution records the `media_generation_result` failure). Events are joined by a generated `request_id` UUID (persisted internally as `telemetryRequestId`, never the caller's `idempotencyKey`), plus per-attempt `attempt_id` and `attempt_number` across `initial | resume | retry_save`. Failed `resume` / `retry_save` preflight calls emit `media_generation_retry_rejected` (including entry-level missing/invalid `requestId` checks when the job is resolved). Events carry `executor_kind` (`gateway | script`), `modality` (`image | video | audio | 3d`), `spatial_kind` (`asset | world`, 3D only), `pipeline_step` (`base | rig | retarget | postprocess | world`, 3D multi-step tasks), `provider_kind` (`builtin | custom | account | agent`), `route_channel` (`amr_account | amr_opendesign | byok_builtin | byok_agent | byok_custom`), `model_provider` and `model_id` (omitted when `provider_kind=custom` or `model.source=custom`; spatial scripts restrict `model_id` to approved built-in spatial models only and persist sanitized attribution for replays), `capability_id` (restricted to the closed built-in allowlist; unrecognized values map to `other`), `entry_surface` (`studio | mcp_media_use | mcp_assets_use | mcp_capability_run | scenario | unknown`), `destination` (`library | project`), `generation_mode` (including 3D/world modes `text-to-3d | image-to-3d | rig-3d | retarget-3d | edit-3d | text-to-world | image-to-world | edit-world`), `audio_kind` (`speech | music | sfx | other`), `reference_count` (including `parameters.images`), `is_edit`, bounded `account_plan`, bounded requested media parameters (`requested_duration_sec`, `requested_aspect_ratio`, `requested_resolution`, `requested_audio`), `queue_depth`, mutually exclusive stage timings (`duration_ms`, `queue_wait_ms`, `end_to_end_ms`, `upload_ms`, `remote_ms`, `download_ms`, `save_ms`, `cancel_wait_ms`), `has_remote_id`, `remote_task_id` (bounded `/^[A-Za-z0-9_.-]{1,128}$/`, recorded only when `route_channel` is `amr_account` or `amr_opendesign` against the official AMR production origin), `remote_terminal`, `is_resumable`, `save_pending`, `reconnected_count`, `total_output_bytes`, closed `failure_phase`, `phase_before_cancel`, `last_active_phase`, `cancel_source`, integer `http_status` (`100..599`, only for actual HTTP responses), bounded integer `codex_exit_code` (`-2147483648..4294967295`, only for local Codex agent non-zero exits; raw stderr is never uploaded), closed-allowlist `upstream_error_code` (including AMR codes `provider_concurrency_exceeded`, `upstream_rate_limited`, `upstream_capacity_unavailable`, `server_busy`, `upstream_request_failed`, `upstream_error`, `upstream_provider_forbidden`, `audio_outcome_unknown`, `audio_upstream_unavailable`, `audio_metering_unavailable`, `execution_interrupted`, `media_persistence_failed`, `image_task_expired`, `video_content_expired`, `video_task_not_found`, `content_expired`, `expired`, `provider_deadline_exceeded`, `media_link_timeout`, `media_operation_timeout`, `upstream_timeout`, and local Codex codes `codex_proxy_auth_required`, `codex_auth_required`, `codex_forbidden`, `codex_tool_unsupported`, `codex_network_error`, `codex_sandbox_error`, `codex_circuit_open`, `codex_empty_output`, `codex_multiple_images`, `codex_invalid_output`, `codex_exit_nonzero`; unknown values map to `other`; omitted for custom providers and local errno errors), optional closed-allowlist `invalid_param` (18 safe media request field names such as `model`, `size`, `output`, `quality`, `prompt`, `images`, `ratio`, `duration`, `resolution`, `voice`) and `invalid_reason` (`model_unavailable | model_edits_unsupported`, omitted for non-`model` issues) recorded only on failed official AMR (`amr_account | amr_opendesign`) HTTP `400 invalid_request` API responses (never echoing raw issue text), closed `error_code` (including `CONTENT_BLOCKED` for content-safety rejections and `NATIVE_RUNTIME_MISSING` for unavailable local media runtimes, separating them from `SAVE_UNAVAILABLE` local storage failures), channel-aware `error_category` (separating AMR `commercial_gate` from BYOK `byok_billing`, `auth_credential`, `rate_limit`, `content_policy`, `timeout` — including both local deadline timeouts, subprocess kill timeouts, and remote provider `timeout` task states — `provider_unavailable`, `runtime_unavailable`, `upstream_error`, `network_download`, `media_invalid`, `local_storage`, `client_interrupted`, and `user_cancelled`), optional bounded native-runtime diagnostics (`runtime_managed`, `runtime_stage`, `runtime_error_code`, `runtime_source` on `media_generation_rejected` and failed `media_generation_result`), `previous_error_code` / `previous_failure_phase` on retries, and the calling `host_context` persisted on the job. Pre-queue rejections distinguish `IDEMPOTENCY_CONFLICT` (same `requestId` reused with different inputs) , `REQUEST_IN_PROGRESS` (same script `requestId` and inputs currently pending in another live process), and `WORKSPACE_LOCK_TIMEOUT` (`runtime_unavailable`, when acquiring `workspace.lock` times out). Pre-generation MCP tool events (`mcp_tool_started/finished`) also carry optional `modality` (`image | video | audio | 3d`); `upgrade_link_result` carries `image | video | audio`.
- **Capability Center dimensions (`mcp_tool_started/finished`, `webmcp_tool_started/finished`, `asset_generation_submit_result`):** Tool events extract `capability_id` (registry slug or `other`), `executor_kind` (`model | prompt-preset | dedicated-model | service | script`), `dry_run`, and `fallback_raw_model` without adding separate events or reporting prompts/options.
- **Template & Host attribution (`work_generation_stage`, `project_create_result`):** `WorkRound` persists the initiating `host_context` and reads `project.templateId` from the workspace catalog to emit `template_id` and `attribution_source` (`project_catalog | none`) alongside `host_context` across `started`, `generated`, `edited` and `exported`.
- **Super Agent & Scenario Workflows terminal events:** `super_agent_turn_result`, `super_agent_approval_result`, `super_agent_turn_feedback`, `scenario_run_result` and `scenario_step_result` emit once per committed milestone under anonymous worker ingestion (`$process_person_profile=false`). Idempotent replays never emit duplicate events; prompts, replies, briefs, titles, paths, raw error text and free-text feedback notes are excluded (`super_agent_turn_result.error_code` uses closed failure categories `ABORTED | INTERRUPTED | TIMEOUT | AUTH_ERROR | RATE_LIMITED | RUNTIME_UNAVAILABLE | SPAWN_FAILED | PROCESS_EXITED | NETWORK_ERROR | MODEL_ERROR | PROTOCOL_ERROR | TURN_FAILED`; optional Fail-Closed `error_domain` uses `client | user_env | external_upstream | user_cancelled | unknown`; optional `error_detail` uses `user_aborted | process_interrupted | turn_timeout | auth_rejected | workspace_routing | malformed_model_response | model_account_unsupported | model_stream_closed | low_memory | cli_incompatible | rate_limited | upstream_overloaded | upstream_proxy_error | network_transport | local_env_broken | cli_launch_failed | thread_lock_conflict | runtime_unavailable | quota_exhausted | upstream_server_error | model_context_limit | unknown`; optional `error_signature` is a code-only failure fingerprint built from structured facts, never message text: `rpc_<JSON-RPC code>`, `http_<4xx/5xx status>`, `errno_<E-code>`, `exit_<process exit code>` or `signal_<SIGNAME>`; optional `failed_stage` uses closed lifecycle phases `resolve | spawn | initialize | session | turn | finalize`; optional per-turn delivery/session fields `design_scenario` (`prototype | mobile-app | deck | document | poster | web-clone | live-artifact | webgl | image`), `turn_artifact_count`, `game_ready_after_turn`, `turn_index`, `is_resume`, `resumed_from_stale`, `thread_lock_recovered`, plus runtime-resolved `model_id` stay strictly bounded; `super_agent_turn_feedback` sends only closed rating/transition/scene/reason-tag/`design_scenario` dimensions plus `has_note` and `note_length`). Design MCP/WebMCP tool events (`mcp_tool_started`, `mcp_tool_finished`, `webmcp_tool_started`, `webmcp_tool_finished`) also extract closed `design_scenario` from Design Studio inputs and returned project records, while Cloud Tracking v2 persists canonical Design sub-categories (`prototype | mobile_app | deck | document | poster_banner | web_clone | live_artifact | webgl | image_design`) on `tracking_works.work_sub_category` and `turn_labeled.work_sub_category`.
- **MCP caller surface attribution (`mcp_tool_started`, `mcp_tool_finished`):** Both tool lifecycle events admit `mcp` and `worker` producers and emit a closed `caller_surface` enum (`external_mcp | studio_super_agent | studio_asset_chat`) to separate external MCP host invocations from Studio's built-in Super Agent or Asset Chat. Direct `mcp.ts` calls resolve `options.callerSurface` (including Streamable HTTP `X-OpenGame-Caller-Surface`) → `_meta['opengame/callerSurface']` (or `'openmotion/callerSurface'`) → `OPENGAME_CALLER_SURFACE` (or `OPENMOTION_CALLER_SURFACE`) → default `external_mcp`, degrading invalid values to `external_mcp` without blocking execution. Cloud `/mcp` (`McpToolDispatcher` → `createCloudTracking.trackMcpToolFinished`) derives `caller_surface` from server-verified authentication (`authMethod === 'pilot_turn'` → `studio_super_agent`; OAuth/PAT/OIDC tokens → `external_mcp`), maps Kernel v2 (`opendesign_*`) calls to canonical `tool_name` with `raw_tool_name`, `kernel_version`, `studio_id`, and `game_id`/`game_status`, and attaches `host_context` from the MCP session's `clientInfo` on both PostHog and TracertNode. Studio's Super Agent adapters, bridge runners, ACP HTTP relays and Asset Chat inject `OPENGAME_CALLER_SURFACE` into spawned child processes; Super Agent's in-process `executeToolCall` (`runtime.phase1().call`) also emits `mcp_tool_started` / `mcp_tool_finished` (`entrypoint=worker`, `caller_surface=studio_super_agent`) once per tool invocation (excluding internal job-status polling loops) so Game Studio creation, validation, playtest and publish funnels stay complete across both external MCP and GUI Super Agent. External-MCP-only reports filter `coalesce(caller_surface, 'external_mcp') = 'external_mcp'`.
- **OpenDesign Kernel v2 canonical telemetry (`mcp_tool_started`, `mcp_tool_finished`, `provider_setup_opened`, `Phase1Service.callKernel`, session trace):** Kernel v2 (`opendesign_*`) calls emit `mcp_tool_started` / `mcp_tool_finished` with canonical semantic `tool_name` (mapping `(opendesign_*, studio, action/verifier/target)` onto the corresponding atomic `motion_*` name so funnels, stability matrices, heavy/fast P95 buckets, and MCP path views stay continuous across v1 and v2; unmappable or validation-rejected calls without a studio fall back to the raw `opendesign_*` tool name), alongside closed-enum `raw_tool_name` (exact wire tool name), `kernel_version` (`v1 | v2`), and bounded `studio_id` (`game | design | motion | media`). `opendesign_present(target=workspace_surface, surface=providers)` emits `provider_setup_opened`; `Phase1Service.callKernel` maps Motion mutations onto `trackPhase1Result` (`project_create_result`, `project_open_result`, `project_edit_result`, `version_restore_result`, `asset_import_result`, `export_request_result`, `export_cancel_result`); session-trace extractors recognize `opendesign` / `opengame` skills, workflow URIs, and MCP server/tool prefixes.
- **Deterministic Codex LLM trace sampling:** `APP_LLM_TRACE_SAMPLE_RATE` (`0..1`, default `1`) applies deterministic per-device SHA-256 sampling to `$ai_generation` events while always retaining failed/interrupted turns and turns with MCP tool failures (`trace_sample_reason=error_forced`). Sampled-out turns still advance `lastSyncedOrdinal` so local polling never stalls.
- **Source checkout auto-update telemetry (`source_update_check_result`, `source_update_apply_result`):** Both events admit `mcp` and `worker` producers and track 24-hour check/apply eligibility, non-blocking background updates, active-work deferrals (`deferred_busy`), rollback outcomes, stage timings (`duration_ms`, `fetch_ms`, `deps_ms`, `build_ms`), npm registry choice (`custom | npmjs | npmmirror | unknown`), and closed failure attribution (`failure_stage`, `error_kind`). Commits are normalized to 7-char SHAs; branch names, file paths, remote URLs, and raw command stderr are excluded. Routine `skipped_ttl` hits without a pending apply do not emit check noise.

## Optional template-copy attribution

`openmotion_get_template` accepts optional `copyAttemptId` (UUID v4) and `templateEntry` (`website` or `editor`), alongside the required `templateId`. Existing MCP and WebMCP telemetry maps these explicit inputs to `copy_attempt_id`, `template_entry` and `template_id` on template-read start/result events. Never infer copy identity from an installation, a previous copy or a channel. A copy alone is not a read.

Each copy from Studio home, the template library dialog, or Brand Story gets a fresh `copyAttemptId`. The copy result and any manual fallback text share that ID. A read can be linked to its originating copy only when the request carries that copy’s `copyAttemptId`. Examples of briefs without this ID include those copied from the workspace command palette, template guide, MCP connection page, and website gallery. The Recreate action on MCP Apps recommendation cards also omits the ID whether it copies the brief or sends it to the host.

Instructions from the three attributed surfaces direct the agent to install and connect when needed, check the connected tool’s input schema, and retry once with only `templateId` if the tool rejects optional metadata. Attribution must never force an upgrade or block template use. Old servers may therefore read templates without copy attribution. Ship the receiving version before the paired website change when complete attribution is required.

## OpenAds Studio funnel coverage

OpenAds (`/studios/ads` and `/scenarios/*`) reports hub and workbench `page_view` (`page_name=creative_studio`, `studio_id=ads`, optional `scene_id`), template recreate and workbench preview/export `surface_view` (`area=ads_recreate|ads_workbench`, `element=modal|detail`, closed slug `filter_value`), intentional funnel `ui_click` across `ads_hero`, `ads_kits`, `ads_templates`, `ads_recreate`, and `ads_workbench` (limited to catalog slugs, counts, and fixed enum values; never prompts, URLs, brand names, or copy), and reference uploads via `studio_asset_import_result` (`entry_point=template_reference`).

## Cloud media generation success rate

The target is 95% of observed generation attempts. Count success after the worker
commits the assets. Include preflight rejections, provider failures, save failures
and unresolved lost attempts in the denominator. Report explicit cancellations
separately. An accepted provider task alone does not count as success.

Export one product, environment, release cohort and time window as JSONL with
one Tracking v2 `generation_finished` record or PostHog batch entry per line.
Include late terminal updates for those attempts. Keep exports outside the repo.
Run the following from the checkout root.

```sh
node products/cloud/scripts/media-reliability.ts < /path/to/generation-events.jsonl
```

The report deduplicates by `generation_id` and `attempt_no`. A terminal result
supersedes a provisional `lost` event. A deliberate retry with a new attempt
number counts separately. Conflicting final outcomes fail the report. Empty
windows have no pass or fail result. The target check uses unrounded counts.

Check event coverage against worker jobs and preflight rejections before reporting
a production result. Investigate dropped events and unfinished jobs separately.
Tracking may be disabled or incomplete. Keep internal traffic and test runs out
of the production cohort. Compare the same cohort definition across releases.

Start with the most frequent failure groups by modality, model, stage, code, field
and reason. Use the restricted source event's generation ID and attempt number
to investigate a sample. Reproduce with synthetic inputs and add a regression
test. For uncertain submissions, check the existing receipt before any retry.
For storage failures, check the original output before requesting regeneration.
Never put prompts, field values, raw errors, receipts or credentials in telemetry.
