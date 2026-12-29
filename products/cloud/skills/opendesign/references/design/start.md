# OpenDesign Design Studio

Author, iterate, annotate, version, and export HTML design deliverables through the unified `opendesign_*` MCP kernel. Always pass explicit `studio="design"` on project, file, verify, studio_action, and present calls.

## Supported scenarios

| Scenario (`scenario`) | Deliverable |
| --- | --- |
| `prototype` | Responsive interactive HTML web app (`index.html`) |
| `mobile-app` | Mobile-first interactive HTML app prototype |
| `deck` | Single-file 1920×1080 interactive HTML slide deck with speaker notes |
| `document` | Print-ready semantic HTML document (`@media print`) |
| `web-clone` | Functional responsive HTML rebuild |
| `live-artifact` | Data-driven interactive dashboard (`data.json` + safe rendering) |
| `webgl` | Real-time WebGL2 canvas experience with DPR cap |

## Core Kernel v2 lifecycle

1. **Discover templates & design systems (optional)**:
   - `opendesign_catalog(kind="templates"|"design_systems"|"skills", action="list"|"search"|"get", studio="design", scenario?, query?)`.
   - `templates` and `design_systems` `get` return compact metadata, file lists, and token/guide summaries by default (never dumping raw template HTML or `tokens.css`). Pass `referencePath` only when inspecting a specific file.
2. **Create, inspect, or apply a Design System**:
   - Create (flat fields accepted directly—no nested `params` required): `opendesign_project_write(action="create", studio="design", scenario, title, requestId, templateId?, designSystemId?)` — copies all template files and/or writes `DESIGN.md` + `tokens.css` server-side.
   - Apply or switch a catalog Design System on an **existing** Design project server-side (zero CSS copy-paste): `opendesign_asset_write(action="acquire_catalog", catalogId="design-system:<id>", params={ projectId })` — writes `DESIGN.md` + `tokens.css`, idempotently ensures `./tokens.css` is linked in the entry HTML without clobbering existing content, updates `designSystemId`, and records a new version.
   - Inspect existing project (always read latest `revision` before editing): `opendesign_project_read(action="get"|"list"|"versions", studio="design", projectId?)`.
3. **Read before editing**:
   - `opendesign_file_read(studio="design", projectId, path?, offset?, length?)`.
4. **Write atomically with optimistic revision lock**:
   - `opendesign_file_write(action="write", studio="design", projectId, expectedRevision, requestId, summary, files=[{ path, content }], deletes?, entry?)`.
   - Always pass the exact latest `expectedRevision` from create/get/previous write and a fresh stable `requestId` per logical edit. Each write creates an immutable `vN` version snapshot.
   - Import a pinned workspace asset into the project: `opendesign_file_write(action="import_asset", studio="design", projectId, expectedRevision, requestId, assetId, versionId, path?)`.
5. **Annotations, version restore, verification, and export**:
   - Review comments: `opendesign_studio_action(studio="design", projectId, action="comments", requestId?, params={ subAction: "list"|"create"|"update"|"delete", expectedRevision?, commentId?, expectedCommentRevision?, text?, status?, anchor? })`. Note `subAction: "list"` is read-only.
   - Restore earlier version: `opendesign_project_write(action="restore_version", studio="design", projectId, versionId, expectedRevision, requestId)`.
   - Fast static check: `opendesign_verify(studio="design", projectId, verifier="check")`.
   - Full headless verification (prototypes, apps, and decks): `opendesign_verify(studio="design", projectId, verifier="verify", viewports?, steps?, checkExportedPptx?, exportId?)` audits horizontal overflow (`overflowX`), console/page errors, broken images, interactive flows, deck/exported `.pptx` 16:9 ratio & speaker-notes coverage, and saves a labeled `contactSheetPath` outside project files. Prefer `opendesign_verify` over host browsers (`ego-browser`) or ad-hoc Python scripts.
   - Export package/file (`zip`, `open-design`, `html`, `pdf`, `png`, `pptx`): `opendesign_studio_action(studio="design", projectId, action="export", requestId, params={ format, versionId?, outputPath? })` — returns a safe same-origin `downloadUrl`, Unicode-preserving `filename`, `sizeBytes`, and `exportId` without exposing host OS paths.
   - Cloud web publish (only when explicitly requested): `opendesign_publish(target="cloud_web", action="deploy"|"deploy_status"|"unpublish", studio="design", projectId, requestId?)`.
6. **Present in Design Studio**:
   - `opendesign_present(target="artifact", studio="design", projectId)`.

## Hard invariants

- **Never omit `expectedRevision`** on Design file writes, comment mutations, or version restores; re-read via `opendesign_project_read(action="get", studio="design", projectId)` if a revision conflict occurs.
- **Preserve Design System tokens across turns**: When a project binds `designSystemId` or includes `tokens.css`, keep `tokens.css` linked from the entry HTML, retain its core `--*` custom properties (adding tokens or refining values is fine), and consume `var(--...)` variables across follow-up edits.
- **Fix Design System diagnostics before presenting**: Run `opendesign_verify(studio="design", projectId, verifier="check"|"verify")` after edits and resolve any Design System hard errors (missing link or deleted/wiped `tokens.css`) before calling `opendesign_present`.
- **L2 craft guides on demand**: Read `opendesign://workflow/design/<section>` (`scenarios`, `iterate`, `export`, `systems`) when specific deck protocol, annotation anchors, or export details are needed.
