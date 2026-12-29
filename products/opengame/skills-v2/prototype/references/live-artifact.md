# OpenDesign — Data-Driven Dashboard (`data.json`) Profile

Use for data-backed dashboards and refreshable reports (`scenario="live-artifact"` or `scenario="prototype"`). Resolve the actual data source first — user-attached files, read-only mounted reference data, or explicit user-supplied figures — and never present static sample data as live external synchronization.

## Data-truth and scope boundaries

- **Be honest about live synchronization:** The Cloud Pilot sandbox serves static mounted files (`index.html` + `./data.json`) and does not run background scheduled sync or unconfigured external API polling. If the user asks for live synchronization with an external tool (such as Notion, Linear, or a database) that is not connected in the current turn, explain the exact limitation upfront and deliver an honest `data.json`-backed snapshot rather than simulating live sync.
- **No silent format substitution:** If the user explicitly asks for a live CSV or external feed that cannot be synced automatically, explain the limitation and confirm before converting their data into `./data.json`.
- **No fabricated or stale derived metrics:** Compute totals, counts, percentages, and trends dynamically from the loaded `data.json` records at render time rather than hard-coding stale summary numbers that drift when `data.json` changes. Omit derived metrics that the underlying dataset cannot support accurately.
- **Keep secrets out of deliverables:** Store only the fields, labels, and timestamps needed for the dashboard. Never write credentials, API keys, request headers, cookies, or raw unfiltered API responses into `data.json`, `provenance.json`, or `index.html`.
- **Keep `data.json` bounded:** Stay within practical JSON limits — depth ≤ 8, ≤ 100 keys per object, ≤ 500 items per array, ≤ 16 KiB per string, and ≤ 256 KiB total. Pre-aggregate larger source datasets into the compact schema the view needs.

## Safe rendering and resilient states

- **Escaped DOM rendering only:** Load `./data.json` with `fetch('./data.json', { cache: 'no-store' })` and render values using `textContent` and explicit DOM properties or `setAttribute`. Never inject untrusted data via unescaped `innerHTML`, and never interpolate data into `<script>`, `<style>`, event-handler attributes, tag names, or `srcdoc`.
- **Honest empty state:** When an array in `data.json` is empty (`[]`), render zero stale rows and display a clear empty-state message explaining why no records appear and what to do next. Never fall back to dummy sample rows when real data is empty.
- **Stale-data and read-failure states:** Display the dataset's timestamp (`generatedAt` / `asOf` from `data.json` or `provenance.json`) so viewers know how fresh the numbers are. If fetching or parsing `./data.json` fails, show a clear, non-technical error banner, preserve the last valid rendered state during an in-page reload if one exists, and never label a failed load as a successful refresh.
- **Honest reload controls and real filters:** Do not add a decorative button labeled "Sync live API" when it only reloads `./data.json`. If you include a manual reload control, label it accurately (e.g., "Reload dataset") and re-fetch `./data.json` with `cache: 'no-store'`. Ensure all search inputs, date ranges, and status filters recompute visible rows, charts, and summary KPIs from the loaded dataset.

## Mounted project layout

Store `index.html`, `data.json`, and optional `provenance.json` together inside the active mounted project directory (`/workspace/projects/<projectId>/`):

- `index.html` — self-contained dashboard UI fetching `./data.json` at load time, with escaped rendering, responsive layout, accessible charts/tables, and explicit empty/stale/error states.
- `data.json` — clean, bounded structured dataset powering every rendered row, chart, and derived KPI.
- `provenance.json` *(optional)* — concise source attribution:
  ```json
  {
    "generatedAt": "2026-01-01T00:00:00Z",
    "sources": [
      { "label": "User-provided dataset", "type": "snapshot", "ref": "data.json" }
    ]
  }
  ```

## Cloud workspace delivery workflow

1. When starting from a named style or template, query the read-only design catalog for matching templates or design systems first.
2. Create a new design project (`scenario="live-artifact"` or `"prototype"`) only when starting fresh; for follow-up data updates or visual edits, modify the existing mounted project in place without creating a duplicate.
3. Write `data.json`, `index.html`, and any local `./assets/` directly inside `/workspace/projects/<projectId>/`, keeping paths relative and never mutating read-only reference mounts.
4. When revising from turn-attached preview annotations, apply scoped edits to the targeted widgets or data bindings while preserving untouched views and schema compatibility.
5. During the Skill's browser review, verify in headless Chromium across desktop and mobile viewports — confirming real `./data.json` loading, interactive filters, empty/error handling, zero console/page errors, and zero horizontal overflow — then present the artifact to the user.
