# OpenDesign Motion Studio

Author, edit, template-adapt, lint, and export Hyperframes HTML/GSAP motion videos with `opendesign_*` tools, supplying explicit `studio="motion"` for every project, file, lint, action, and preview request.

## Choose the right motion route

| User intent | Sub-workflow guide (`opendesign://workflow/...`) |
| --- | --- |
| Original launch film, creative script, motion/sound direction | `opendesign://workflow/director/start` |
| Scoped edit on an existing project (copy, color, timing, lint, export) | `opendesign://workflow/production/start` |
| Browse catalog templates or adapt an existing editable template | `opendesign://workflow/template/start` |
| Rebuild a reference video URL or MP4 into an editable project | `opendesign://workflow/recreate/start` |
| Package a reference video into a reusable editable template | `opendesign://workflow/video-to-template/start` |

## Core Kernel v2 lifecycle

1. **Discover workspace projects, templates, and vertical recipes**:
   - Projects & version history: `opendesign_project_read(action="list"|"get"|"versions", studio="motion", projectId?)`.
   - Catalog templates & vertical video skills: `opendesign_catalog(kind="templates"|"skills", action="list"|"search"|"get", studio="motion", id?, query?)`.
2. **Create a Motion project**:
   - Flat fields accepted directly—no nested `params` required: `opendesign_project_write(action="create", studio="motion", projectType: "natural_language"|"template"|"reference_video", title, requirements, requestId, templateId?, referenceUrl?, namingLanguage?)`.
   - Always capture the returned `projectId`, `revision`, and `currentVersionId`.
3. **Read before editing**:
   - `opendesign_file_read(studio="motion", projectId, path?, offset?, length?)`. Always inspect `index.html` (and related files) before making scoped edits so untouched scenes, timings, and structure remain intact.
4. **Write atomically with dual concurrency lock (`expectedRevision` + `expectedVersionId`)**:
   - `opendesign_file_write(action="write", studio="motion", projectId, expectedRevision, expectedVersionId, requestId, summary?, files=[{ path, content }])`.
   - Import local or pinned assets: `opendesign_file_write(action="import_asset", studio="motion", projectId, expectedRevision, expectedVersionId, requestId, items=[{ itemId, sourcePath, name? }])`.
5. **Verify timeline and composition before delivery/export**:
   - Lint HTML/GSAP composition: `opendesign_verify(studio="motion", projectId, verifier="lint")`.
   - Inspect duration/tracks metadata: `opendesign_verify(studio="motion", projectId, verifier="info")`.
   - Fix any lint errors and re-run `opendesign_verify(studio="motion", verifier="lint")` before declaring source files clean.
6. **Version restore, studio actions, export, and preview**:
   - Restore version / rename / archive: `opendesign_project_write(action="restore_version"|"update_meta"|"archive", studio="motion", projectId, expectedRevision?, versionId?, requestId)`.
   - Aspect ratio / captions / MP4 export: `opendesign_studio_action(studio="motion", projectId, action="canvas"|"captions"|"export", requestId, params={ ... })`.
   - Poll async MP4 exports (read-only, approval-free): `opendesign_job_read(action="status"|"list", studio="motion", projectId, jobId?)`.
   - Cancel async MP4 exports: `opendesign_job_write(action="cancel", studio="motion", projectId, jobId, requestId)`.
   - Present preview: `opendesign_present(target="artifact", studio="motion", projectId, expectedRevision?, expectedVersionId?)`.

## Hard invariants

- **Dual lock required on Motion writes**: Always pass BOTH `expectedRevision` and `expectedVersionId` from the latest project state.
- **Scoped edits stay surgical**: When the user asks to change only specific copy, color, or a single scene, preserve all other scenes, timings, and GSAP structure verbatim.
- **Honest verification**: Never claim lint passed, visual alignment, or playback quality without actual `opendesign_verify` or observed render evidence.
