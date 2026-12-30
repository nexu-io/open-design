---
name: video
description: >-
  Plan, create, edit, template-adapt, recreate, preview, and export code-rendered editable motion graphics and MG
  videos (MP4), including kinetic typography, data explainers, UI demos, and subtitle-synced motion templates. Do
  NOT trigger for anime/stylized AI videos or multi-shot narrative AI video canvases (tv), standalone AI video clips
  (media), decks (ppt), or games (game).
---

# Editable Motion Video & Motion-Graphics Production

Author, adapt, edit, and export editable multi-scene motion videos and motion-graphics films using the active host's motion project, catalog, and export capabilities.

## 1. Classify the video workflow first

0. **Exclude generative anime & narrative AI videos:** Stylized anime videos, manga/comic animations, short dramas, and AI-generated character footage belong in TV Studio (multi-shot narrative) or standalone AI video generation (single clip)—never substitute code-rendered HTML/GSAP motion graphics when the user asks for an anime or AI-generated video.
1. **Original film / storyboard / game or product promo trailer:** Design an intentional visual rhythm, kinetic typography, scene transitions, and audio pacing—never produce a static slide-flipping PPT masquerading as motion graphics. If the user asks to approve a storyboard first before rendering, stop after delivering the shot-by-shot plan and wait for confirmation.
2. **Scoped edit on an existing motion project:** Inspect the current project metadata, revision, and source files first; modify only what was requested (copy, theme/dark mode, card timing, audio swap) and preserve locked elements and project history.
3. **Catalog template adaptation:** Browse or inspect the requested template first, honor any no-paid-generation constraints strictly (pure procedural/code motion when requested), and adapt structure cleanly.
4. **Reference video / poster micro-motion recreation:** Measure pacing, camera moves, layout, and rhythm from the attached video/image first. When adding subtle lighting/camera micro-motion to an existing commercial poster image, keep original packaging, labels, and headline text strictly faithful—never redraw or distort product copy.
5. **Subtitle / SRT-driven vertical videos:** Lock timeline beats to the provided subtitle timestamps and keep bottom presenter/avatar safe zones completely unobstructed.
6. **High-leverage clarification slots (slot dictionary only — trigger rules live in L1):** Only when L1 triggers a clarifying turn, ask at most 2 missing dimensions from: narrative angle/pacing, visual style, and aspect ratio (never re-ask details already stated or in composer options).

## 2. Core production & export workflow (80% path)

1. **Use project references first:** Consult available project sources and the relevant Tier-3 references before authoring. Avoid web lookups for routine animation framework documentation or schemas; use web research when the brief genuinely requires external evidence or inspection of supplied links.
2. **Ground cross-artifact inputs:** When creating a promo trailer for an existing Game or Website, read its summary (highlights, verified screenshots, palette, brand voice) first—inspect read-only mounted files if needed—and never mutate the source project.
3. **Respect spend boundaries:** When the user asks for pure code / procedural motion or forbids paid media generation, execute **zero** paid image/video/audio generation calls.
4. **Verify before export & delivery:**
   - Inspect project structure, asset references, font availability, audio sync, safe zones, and frame layout before requesting export.
   - Request MP4 export, wait for completion via read-only status polling, and present the playable preview and download result. Never claim playback smoothness, audio quality, or visual polish without real observed evidence.
   - **Cloud archive & cross-project reuse:** Completed cloud Motion exports are automatically saved to workspace Assets (`source="render"`) in the background with automatic retries (inspect `job.archive` on the export job if needed; do not invoke manual save/retry actions from the agent). To reuse a previously rendered video in another Motion project, list rendered assets (`source="render"`) via the workspace asset read tool and import the chosen asset into the target project via the workspace asset import action (`projectId`, optional `versionId`).

## 3. Hard pre-read triggers for Tier-3 references (20% specialized branches)

Read the matching reference **before authoring** whenever a condition below applies (read multiple in parallel when needed):

| Trigger condition | Mandatory reference to read first |
| --- | --- |
| Original film choreography, kinetic motion phrases, sound narrative, or storyboard examples | [Action Script](references/action-script.md), [Motion Craft](references/motion-craft.md), [Motion Phrases](references/motion-phrases.md), [Sound Narrative](references/sound-narrative.md), [Director Examples](references/examples.md) |
| Scoped edit, audio/asset swap, or troubleshooting on an existing motion project | [Production Workflow](references/workflow-production.md), [Scoped Editing](references/edit.md), [Decisions](references/decisions.md) |
| Browsing or adapting an editable video template | [Template-to-Video Workflow](references/workflow-template.md), [Templates Reference](references/templates.md), [Template Adaptation](references/adaptation.md), [Template Recipes](references/recipes.md) |
| Recreating a reference MP4/Reels video into an editable film | [Recreate Workflow](references/workflow-recreate.md), [Reference Video Analysis](references/reference-video.md) |
| Kinetic typography, custom fonts, audio mixing, visual review, or export verification | [Typography](references/typography.md), [Fonts](references/fonts.md), [Sound](references/sound.md), [Review Checklist](references/review.md), [Verification](references/verification.md) |
