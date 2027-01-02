# Motion Video Production Workflow

## Scope and Objective

Execute cloud motion project operations and agreed deliverables under confirmed creative decisions, restore existing project state and locked elements, and inspect affected regions and actual outputs. Detailed procedures live in the sibling references; this entry handles routing and execution for general production tasks.

Select the entry workflow based on the current turn's intent; specialized tasks can jump straight into their corresponding workflow. Whether a project originated from a template, recreation, or original brief does not lock the entry route for subsequent turns—the same agent reuses the project and prior decisions to continue.

## 1. Restore the Current Turn's Scope

Reuse existing briefs, assets, projects, permissions, and still-valid reference content already in context. Restore the active stage, locked elements, and completed operations, then load only the missing dependencies for this turn. Continuation state comes from the conversation, working notes, and the actual cloud motion project—reading a workflow guide alone does not restore state.

Use this workflow for concrete modifications on an existing editable motion project: updating copy, colors, or local timing; swapping selected media/music or adjusting volume; opening previews; running `info` or `lint` verification; troubleshooting export failures; or export-only runs. When only a rendered video file or URL exists without an editable project, route to [Recreate Workflow](workflow-recreate.md)—never treat an MP4 as an editable project. When new narrative, motion choreography, or audio-visual design is needed, use the specialist routing below; scoped creative changes expand only the affected sections.

### Ground factual scripts and source stills

Reuse user and project material first. If web access is forbidden, make 0 web search, image search or image import calls. Request uploads for missing evidence. Skip unavailable tools.

Before scripting real products, brand stories, news or data explainers, fact-check specs, dates and numbers with built-in web search. Use short entity queries, at most 2 calls per turn. Stop on sufficient evidence, error or unavailability. Refine once only for irrelevant or background-only hits. No bash crawling. Cite this turn's supporting snippets with source links and leave gaps unverified.

When built-in image search and image import are both available, use `scene="specific"` for identifiable real subjects (never fake them with AI or unrelated stock) and `scene="general"` for generic live-action stills. Use actual clips for continuous footage. Inspect the `#1..#N` contact sheet and metadata for subject, quality, watermarks and license. Never blind-pick `#1`. Require `verified_free`, `verified_attribution` or a verified official public source with `official_source_confirmed=true` and `official_source_reason`. Skip restricted or unverifiable assets. Cap retries at 2 per slot and disclose exhausted slots. Preserve credits and cite `source_url` and `author` in the reply when `attribution_required` is true.

### Bring selected images into Cloud Motion

Motion projects have no writable filesystem mount. The shared materials guide's stock paths apply only to staging here. When authorized to assemble the project, use the following sequence for each selected still.

1. Check the current mounts. When conversation outputs are writable, set `"project": "_outputs"` on each image import item. If a writable Design or Game mount makes outputs read-only or absent, use that mount's project ID as `project` only if authorized to add files there. Otherwise reuse workspace Assets or disclose the missing writable destination.
2. Index the returned relative path in workspace Assets with the asset write tool, `action="import"`. For outputs pass `params={ source: "conversation_outputs", path: "assets/stock/<file>" }` without a project ID. For a mounted project pass `params={ projectId, path: "assets/stock/<file>" }` with that source project's ID instead. Check the matching receipt in `receipts`. For `pending`, keep the same source and path and add `params.checkJobId` set to its `jobId` within host check limits. Proceed only on `confirmed` with `assetId` and `versionId`. Report failed or unresolved receipts.
3. Use the asset write tool again with `action="import"`, top-level `assetId` from the receipt, a stable top-level `requestId` unique to this import, and `params={ projectId, versionId }`. Use the actual Motion project ID. The optional library version pins the confirmed image and defaults to the asset's current version. Reuse the request ID on retry.
4. Require `items[0].status="imported"` and use only the returned `items[0].path` in the composition. Never embed raw `assets/stock/...`, output mount paths or remote URLs. Refresh the project revision and version before editing.

## 2. Project Execution and Delivery

1. When modifying existing content, read the [Shared Editing Workflow](edit.md) to identify changes, preserved elements, and ripple effects; for read-only queries, previews, reviews, or exports, execute within the turn's scope.
2. Before mutating a cloud motion project (including scoped engineering edits), inspect the project via the host's motion project-read and file-read capabilities to confirm `projectId`, the latest `revision`, `currentVersionId`, and current source files, and reuse completed operations. Save edits through revision-protected motion file writes (`requestId`, `expectedRevision`, `expectedVersionId`), run motion `info` and `lint` verification before finalizing, and open the editable preview according to the continuing-edit preview rules once the updated revision is ready.
3. When selecting, sourcing, or replacing assets, read [Shared Materials Guidelines](../../media/references/materials.md). For stock images, follow [Cloud Motion import](#bring-selected-images-into-cloud-motion) above. Generated or swapped assets replace the originals in place while preserving approved motion, holds, and cuts—add new motion or re-edit only if requested; load any additional affected quality guides as needed. Swapping existing music or adjusting volume still requires checking audio-visual anchors and existing SFX; keep visuals untouched under picture lock.
4. Inspect affected intervals, transitions, and preserved items. For exports requiring a fresh render or final-video delivery, read [Verification](verification.md), export against the reviewed `revision`/`versionId`, and check for any existing matching job first. Verify template renders per [Template-to-Video Workflow](workflow-template.md), and inspect the completed export report and actual MP4 whenever exporting. Record technical pass status separately from creative quality, normal-speed playback, and audio auditioning.
5. Stop at the milestone requested by the user (plan, preview, project, or rendered video). Deliver concrete outputs, verification findings, and any caveats. Presenting the final video once in conversation follows [Final Video Preview Selection](#choose-one-final-video-preview); provide extra file copies or downloadable attachments only when requested.

## Final video delivery

- **Delivery scope**: Match the requested delivery stage—explicit draft, editor-only, unchanged template opening, review-only, or existing-link requests do **not** start an unwanted MP4 export. For actual video creation or content edits, keep intermediate saves out of the right-hand editor until the final revision is verified, run one final MP4 export for that verified revision/version, and complete technical + playback verification under [verification scope](verification.md#verification-scope) before presenting.
- **Work-round continuity**: In hosts that track inline work rounds, start a silent `create` or `modify` work round before authoring, carry its `workId` across saves and the final export, record generation completion against the exact `expectedRevision` and `expectedVersionId`, and keep the editable Studio preview handoff synchronized with that same revision.

### Choose one final-video preview

- **Single mutually exclusive player**: Prefer the host's native inline video preview (for example one Markdown video embed pointing to the verified version-specific MP4, never overwriting a path embedded for an earlier version) whenever supported. Use an optional host video-presentation UI action **only** when native inline playback is unavailable—never emit both a Markdown video embed and a separate video presentation player for the same export.
- **Bounded fallback & honest evidence**: If an optional presentation action does not complete within ~60 seconds, fall back once to a plain verified file/download link and note that inline chat playback is pending (never build custom wrapper pages or loop retries). Keep editable Studio display evidence separate from exported-file playback checks.

## Specialist Routing

Use the routing table below when choosing a specialist workflow; clear specialist tasks should enter their dedicated reference directly. General engineering edits do not need to restart an original creative workflow just to load quality guides.

| Current-Turn Task | Route / Reference |
| --- | --- |
| Original film, motion graphics, creative concept, or major narrative rework | [Action Script](action-script.md), [Motion Craft](motion-craft.md), [Motion Phrases](motion-phrases.md), [Sound Narrative](sound-narrative.md), and [Director Examples](examples.md) |
| Redesigning local motion, pacing, or sound narrative, or evaluating creative quality | Scoped creative or review pass using [Decisions](decisions.md), [Review](review.md), and [Sound](sound.md) (sound can be designed alone even under picture lock) |
| Adapting content into a selected editable template | [Template-to-Video Workflow](workflow-template.md), [Templates Reference](templates.md), and [Template Adaptation](adaptation.md) |
| Rebuilding a video from real footage, or only a rendered file/URL exists with no editable project (even for small copy edits) | [Recreate Workflow](workflow-recreate.md) and [Reference Video Analysis](reference-video.md) |
| Reference video provides style inspiration only | Original production path ([Action Script](action-script.md), [Motion Craft](motion-craft.md)) |
| Accepting a first-experience template recommendation | [Template-to-Video Workflow](workflow-template.md); preserve the exact accepted template ID, native duration, standalone project, and editable preview; decide whether clarification is needed via [Accepted template selection](templates.md#accepted-template-selection) |

Resolve ambiguous requests using the user's goal and available assets; ask only about critical gaps that affect routing or factual accuracy. URLs and files are input formats, not an automatic signal to recreate. Verify template sources and exact IDs against [Templates Reference](templates.md).
