# Shared Edit Workflow

Use this page whenever an existing project needs content changes: localized copy/style edits, audio changes, template content replacement, or major restructuring explicitly requested by the user. Keep the active discipline track and quality standards—this page does not add a separate routing entry. Do not invoke this edit workflow merely to view previews, reuse download links, verify files, or export already-confirmed content.

## Define This Round's Changes and Preserved Items

Determine from the current request, confirmed decisions, and actual project files: the edit targets and time span, expected result, content that must stay preserved, and necessary knock-on effects. Reuse the existing continuation notes or conversation record—one sentence suffices for simple copy edits; do not require filling out tables or redoing the creative brief every round. Keep working notes outside the active project files.

- "Only change the ending copy": locate the actual instance at the end; if the same sentence plays another narrative role earlier, do not globally replace it. If the ending is rendered by a shared component, adjust scope according to the current implementation.
- "Swap the music, keep SFX positions": replace the music source and re-check audiovisual relationships while preserving agreed SFX start points, asset trims, and motion anchors; when visuals are locked, do not alter visuals on the side.
- "Borrow the reference's color palette, keep the motion": transfer only the requested styling—do not switch to full recreation just because a video link was provided. If the user later explicitly changes structure, update the affected preserved items while keeping still-valid project, brand, and silent-mode decisions intact.

These examples illustrate scope judgment—they do not constrain object form, shot structure, or implementation technique. Longer copy may require layout adjustments, and duration shifts may affect adjacent transitions and audio; handle necessary dependencies within the authorized scope and explain the actual impact rather than leaving broken results just to touch fewer lines. Ask follow-up questions only when a material ambiguity affects the goal or requires expanding authorization.

## Present the latest preview without switching chats

Before the first content write and after the saved batch, apply the continuing-edit preview rules. Confirm the latest version and live content before recording display evidence. Only an explicit show-now request permits switching back for this turn. Explicit background requests take precedence.

## Edit From the Current Project State

First load any required references already relevant to this edit and complete the decision boundary, then inspect the target project, latest revision, and affected source files. Prior working notes restore confirmed decisions but cannot replace reading the current source files. Before modifying an object for the first time, keep sufficient before-edit evidence—source snippets, relevant file snapshots/hashes, timeline events, or corresponding frames—scaled to risk; do not copy the entire project every round.

Locate the actually referenced components, assets, timelines, and repeated recurrences, paying attention to shared styles, variables, and parent transforms. When generated image, video, voiceover, or cutout assets need localized regeneration, first inspect that asset's metadata via the host's asset-read capability to recover its `capabilityId`, `capabilityOptions`, `references`, and `parentVersionId` provenance; regenerate only the affected clip using the original `assetId` and `parentVersionId` to produce a new version and swap the corresponding reference—never tear down and rebuild untouched shots, motion choreography, or background music. Form the required edit set against the planned scope, then execute through [Production Workflow](workflow-production.md). Preserve other confirmed content, source IDs, trims, and Studio edits; do not reapply a template or spin up a fresh project simply because a workflow guide changed. On revision conflict, read the real diff and re-derive the edits on top of the new revision instead of overwriting everything with stale files.

## In-Place Surgical Editing and Pre-Save Structure Checks

When modifying large or minified single-line HTML, CSS, or JS source files, work from the raw bytes of the same read revision and perform targeted substring replacements anchored on unique element IDs or exact original text (confirming each target matches exactly once). Do not rewrite the whole file from scratch, and do not reformat or pretty-print before editing (extra whitespace affects inline layout and interferes with diff verification).

Before saving any in-place edit or template adaptation, check structural preservation **outside this round's authorized edit scope** against the baseline from that same read revision: the list of `data-composition-src` files referenced in root `index.html` must remain unchanged; scene segment IDs, animation targets, and unreplaced element IDs not authorized for deletion must remain intact; outside authorized replacement media-slot subtrees, caption tracks, and inline `data:`/base64 payloads, treat it as a suspected accidental-rewrite alert if the primary composition's `data-hf-id` count (when the baseline carried `data-hf-id`) drops below 90% of baseline, or if non-whitespace byte count excluding inline payloads drops below 70% of baseline. When the alert triggers, inspect the real diff first: if unauthorized structural rewriting or pruning occurred, discard that rewrite and redo using targeted in-place replacement (at most 1 retry; if file size or tool limits still prevent passing, stop looping and report the exact blocker honestly to the user).

## Verify Both Target Changes and Preserved Items

Compare actual before- and after-edit source files and outputs to answer two questions: did the target change as intended, and do the agreed preserved items still hold? When out-of-scope differences appear, trace their source and fix this round's unintended changes without rebuilding unrelated sections.

Choose verification evidence proportional to the change so every edit does not expand into full-film production:

| Edit Impact | Priority Checks |
| --- | --- |
| Copy, color, layout | Frames at edited timestamps, readability, other call sites of shared styles, and entry/exit states of adjacent shots |
| Motion, duration, shot structure | Motion quality across the edited span, entry and exit handoffs, downstream time offsets, audio anchors, and total duration |
| Audio only | Visual sources/timelines stay preserved; actual track assets, trims, event placement, and auditioning; verify original SFX survive a music swap |
| Same object recurring in later shots | Confirm updated content and temporal state carry through downstream displays, previews, and delivery; identical thumbnails alone do not prove motion carried over |

Whenever a motion's start, end, phase, or visible completion moment changes—or whenever a linked audio track (music, SFX, narration, etc.) changes source, trim, or offset—prior audiovisual sync conclusions for the affected span become invalid, even if total duration stays unchanged. Re-check perceived focal points, actual sound events, and adjacent transitions in the current output, and update the corresponding version and evidence. If the relationship still holds after re-checking, keep the original audio track without forcing a music swap or full rebuild. Color, styling, or overall gain changes that do not affect those timing relationships do not restart choreography, though their direct impact still gets checked.

For fully locked source files, byte or hash checks can confirm preservation; document engine caches, history metadata, and auto-populated IDs separately from content changes rather than dismissing all diffs wholesale. Modified files must also be checked for unauthorized changes—checking only the "list of modified files" is not enough to prove locality. Technical lint does not replace visual, motion, or audio inspection; when inspection capabilities are limited, note the exact gap.

Follow [Review Standards](review.md), and apply [Production Decisions](decisions.md) and [Sound Execution](sound.md) according to impact. Use reference bodies already read directly—do not re-read them every round or load unrelated creative specs for an edit task.

## Continue From the Current Result

Update the same concise record: what actually changed, preserved items still in force, current project and revision, checks completed, and unverified gaps. On the next round, restore only currently relevant information—do not copy forward stale source files or superseded decisions.

When the user requests delivery, export the currently confirmed version per [Verification](verification.md). If an export already exists, first check whether its job/revision matches the current result; never hand back a stale render after an edit, and never trigger a new export when the user only requests an existing render's link. Verify the actual output file and spot-check edited timestamps plus necessary downstream recurrences to confirm the latest changes made it into delivery.

## Inline playback for an edit round

For an actual content edit in a host that supports inline work rounds, follow [the inline work-round contract](workflow-production.md#final-video-delivery) in modify mode before writing. Explicit editor-only, review-only and existing-link requests retain their scope. Preserve previous work frames; the new round must bind its own saved version and final export.
