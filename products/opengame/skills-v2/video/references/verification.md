# Review and delivery verification

## Verification scope

Apply checks to the requested delivery stage and actual changes. Opening already accepted content checks the loaded source and editor preview without a fabricated export job. Draft or project-only requests need structural verification (`info` and `lint`) and editor preview checks; no MP4 render or playback is required unless requested. An explicit MP4 request or completed video delivery needs the completed job and revision checks in §3 plus playback verification in §4, covering opening, main content, and closing, even when the source was unchanged.

An unchanged source does not require creative redesign, a new storyboard, full reference comparison, or multiple prose reports. A defect returns to the affected repair flow. Modified content uses the relevant visual and sound review below. Keep unavailable evidence explicit and separate editor presentation from file verification.

Use separate evidence for creative quality, technical media integrity, and playback. Each check is `passed`, `failed`, or `not_run`; a missing tool or an unseen render cannot become `passed`. Scores are optional diagnostics, never the acceptance criterion.

For dynamic creative work, also read the shared [Motion review](review.md); use it within the current route without restarting original creative intake. Local changes review the affected interval and adjacent joins; full-film delivery reviews the whole film. Export-only checks the requested render without authorizing creative rewrites. Apply the checks relevant to the requested stage: draft and review tasks do not trigger export.

Keep audiovisual evidence tied to the actual picture/audio pair and export revision. After timing or audio-source changes, apply the affected-scope invalidation rules in [edit](edit.md); an earlier listen or an unchanged duration does not verify the new pair. Record technical integrity, player operation, event/phase timing, and normal-speed audiovisual perception separately. A running player, RMS peaks, matching timestamps, or a shared event table cannot establish audible continuity or perceived synchronization. If reliable listening is unavailable, prepare the actual auditionable result, mark that check `not_run`, and state the limitation; do not claim audiovisual acceptance or add a default user-approval gate.

## 1. Visual self-check: make the film specific

Inspect actual representative frames from every shot, the first and last frames, neighboring cut frames, and a moving preview whenever available. For a cut at frame N, inspect N−1 and N; when an important action can start and finish between overview samples, use its actual timeline/source interval or output-frame changes to inspect the intervening frames. Two endpoint frames cannot establish that action's perceptual phase. Review at roughly 360 px wide as well as the full canvas. Label evidence with revision, shot, and time or frame.

| Check | Failure to look for | Smallest useful correction |
| --- | --- | --- |
| Message | Opening could advertise any product; unclear subject/action | Show the concrete problem/object and use one specific line |
| Truth | Invented numbers/features, wrong screenshot, copied reference content | Replace with approved evidence or remove the unsupported claim |
| Demo residue | Unrelated sample brands, fictitious chart data, unapproved template slogans, or temporary labels | Replace inappropriate assets/copy; approved native graphics and intentionally requested starter defaults may remain |
| Copy | Repeated superlatives, empty "revolutionary/unleash/empower" language, AI production narration, unresolved placeholders | Express a visible action/result in the user's voice; preserve intentional approved wording |
| Hierarchy | Too many simultaneous messages; caption covers the product detail | Shorten/split copy, adjust placement, or use a better source crop |
| Readability | Wrapping outside the frame, tiny baked-in UI, insufficient contrast/reading time | Change fit/asset/copy/duration within actual controls; maximum character count does not guarantee fit |
| Visual variety | Every shot repeats the same centered title/background, irrelevant stock inserts | Choose purposeful alternate shots/scales; preserve intentional visual consistency |
| Rhythm | Unmotivated cuts, excessive movement, dead time, or abrupt ending | Adjust source range/shot length; hold long enough to understand the result |
| Continuity | Unexpected crop jump, duplicated moment, wrong before/after order | Repair the specific shot and recheck adjacent cuts |
| Closing | Unreadable CTA, unintended black tail, reference watermark, or wrong logo | Use an approved end card and verify the last visible frame |

These are evidence-based checks, not a ban on gradients, symmetry, or stillness. Native HTML/CSS/GSAP supports varied typography and layout; judge actual readability and relevance. Validate structural compliance via motion `lint` and `info` verification plus concrete previews rather than assuming every animation works.

When the deliverable includes spoken narration and captions, also confirm that cue copy matches the final script, cue intervals match actual speech windows (from provider timing metadata, `ffprobe` / `silencedetect`, or audible preview playback), captions stay clear of focal UI, display titles, presenter safe zones, and end cards in preview or rendered frames, and the composition holds a populated editable caption layer (verified via motion inspection or source review) rather than baked pixels.

## 2. Defect and repair record

Record each actionable defect in the working review notes:

```text
Defect ID / severity (delivery-blocking or minor)
Revision / shot ID / exact frame or timestamp
Observed problem and evidence reference
Why it harms the brief
Smallest proposed change
Preserve: approved copy, assets, timing, or adjacent shots
Attempt count / patch applied
Recheck: changed frames, neighboring cuts, and new result
Status: open or resolved with evidence
```

Prioritize a small set of consequential defects per pass and reinspect after each repair. When repeated local changes fail, record what each attempt changed and reassess the cause, source control, material, or representation before trying again. Continue repairs within the user's authorization. Request user direction when progress depends on missing user information, a changed requirement, or additional authorization; report a concrete capability gap when available methods cannot resolve it. Stop iterating when the requested result passes. Document minor intentional tradeoffs and resolve blocking defects before claiming final completion.

Scoped source edits are supported through revision-protected motion file writes; each cloud motion export renders a fresh snapshot of the whole composition. Reuse unaffected design decisions, not stale exported-file verification.

## 3. Technical checks on the completed MP4

Read the completed export job via the host's motion project-read capability (passing `projectId` and `exportJobId`) for its automatic technical verification report. When export is requested, the service captures dimensions, duration, and fps from the immutable native snapshot into `job.expected` before renderer normalization; subsequent active-project edits or template switches cannot change the verification target. Set `audio: "required"` on the export request for a soundtrack or voiceover brief, or `audio: "silent"` for a silent brief, before rendering; the status read has no audio-policy argument. The default `optional` allows either and cannot prove requested sound exists.

The verifier checks:

- File exists, is nonempty, and has a recorded SHA-256.
- `ffprobe` can read the MP4 container; exactly one H.264 video stream with `yuv420p`.
- Dimensions and nominal/average fps match the stored snapshot specification. Audio presence follows the selected policy; any audio stream must be AAC for this MP4 deliverable.
- Encoded duration matches the snapshot within the greater of 0.1 seconds or one frame; decoded frame count is consistent with that duration.
- FFmpeg decodes the entire video and all audio streams with errors treated as failures.
- First, middle, and final planned frame can be sought and decoded.

Missing `ffprobe`/FFmpeg is `blocked`, not a media pass. A successful check does not detect every duplicated frame, brand error, visual freeze, silent soundtrack, or wrong audio content. Inspect motion, continuity, intended sound, and synchronization separately.

Always compare the completed export's technical verification report against the immutable job snapshot (`job.expected`: width, height, fps, duration, and brief audio policy)—never derive expected values from the output being tested. If a verification check is unavailable or fails, report the concrete status (`failed` or `blocked`) without transcoding silently or claiming a pass.

## 4. Playback checks on the final file

When a supported player or browser is available to inspect the actual MP4 (not just the editor timeline), verify:

1. Metadata loads and a frame becomes visible; no media or decode error.
2. Play from start to end, observing transitions, motion, reading holds, intended sound, and synchronization. Playback time advances, ends near the intended duration, and no unexplained frozen or blank section appears.
3. Seek to beginning, middle, and near the end; picture updates and playback resumes.
4. Replay from the beginning after reaching the end.
5. Inspect the final export's opening, each shot, boundaries, and closing against the storyboard. Pay special attention to the last frame and source cuts.

Follow [final-video route selection](workflow-production.md#choose-one-final-video-preview) to present the verified video cleanly without duplicate players. Retain all actual-file playback checks above and their evidence status; presenting a preview surface does not complete missing checks or confirm the editable Studio preview's `record_display`.

Record the player or viewer used, time, export identity, and observations. When accessible, also inspect media error/readiness state and surfaced console/runtime errors. Do not fabricate console access or report "zero errors" from an unobserved log.

When the active cloud environment cannot directly play back or audition the exported MP4, mark full playback and perceptual audio review as `not_run`, state that boundary clearly, and ask the user to confirm playback in the delivered preview. Deliver the file as "exported; playback review pending" until confirmed. A technical pass alone is never a full production pass.

## 5. Final record and handoff

Keep a concise verification summary covering:

```text
Project ID / template or source / revision / versionId
Export job ID / snapshot dimensions, fps, duration / brief audio policy
Export artifact URL / SHA-256 / check time
Technical report: status and key verifier findings
Visual review: evidence, defect resolutions, and status
Playback & audio: observed checks, status, and unverified gaps
Outstanding limitations: specific missing check or intentional tradeoff
Overall: passed only when all required checks passed and no blocking defect remains
```

Distinguish "preview prepared," "export pending," "MP4 exported," and "verified final." Link only to real, existing preview or export outputs. Do not claim guaranteed playback on every device; report which checks were actually exercised.

Creation and edit delivery also completes the editable preview handoff. Recheck any outstanding display failure before the final reply and report it separately from export success; hidden-tab playback or unconfirmed presentation states do not establish visible editor delivery. Export-only requests do not require opening the editor.

Workflow sources: [rari](https://x.com/0xwhrrari/status/2105643919119696297), [Movez](https://x.com/0xMovez/status/2104216919033192746), [jmori](https://x.com/0xjmori/status/2111793914206171234). Their production principles are adapted to this platform's capabilities; their example tools, code, and performance claims are not assumed to be installed or verified here.

### Recover a failed cloud export

Read the failed export job and match its `projectId`, `revision`, `versionId`, and `compositionPath` to the requested work. `lintFindings`, when present, contains errors found by inspecting the render snapshot when preflight or rendering failed; you can also run the host's motion `lint` and `info` verification against the project to inspect current findings. An empty list applies only to the diagnostic that ran. Compare the original `error`, the reported file, and its authored source before making an edit. A finding alone does not establish the cause of a renderer crash. For historical jobs or unavailable diagnostics, use the original error.

Read the latest project metadata and affected files via the host's motion read capabilities. If the cause still applies and the intended correction is unambiguous, save the fix via revision-protected motion file writes using the current `expectedRevision` and `expectedVersionId`. On a conflict, read again and re-evaluate. Preserve concurrent edits, media, timing, and the requested creative intent. Ask for missing media or a creative decision when necessary. After saving, re-run motion `lint`, then retry export once with the new `versionId` and `revision`, a fresh stable `requestId`, and the same project, work round, composition, and export options. Poll that job and verify the output. If the same failure recurs, report the remaining rule codes and locations honestly.
