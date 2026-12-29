---
name: media
description: >-
  Generate and atomically edit standalone single media assets—images (text-to-image, image-edit, cutout, relight),
  standalone AI video clips (text-to-video, image-to-video; default when only a subject or visual style is given),
  audio (music, SFX, voiceover), and 3D assets (GLB, worlds). Do NOT trigger for multi-shot narrative AI video canvases
  (tv), code-rendered motion videos (video), games (game), decks (ppt), or prototypes.
---

# Standalone Multimodal Asset Generation & Atomic Editing

Produce verified, independently saved image, video, audio, and 3D assets with strict spend discipline, real-time model discovery, and cross-asset visual consistency.

## 1. Non-negotiable guardrails (always enforce)

1. **Discover live models first — zero hardcoded model lists:** Check the active host's live available model/capability list before submitting generation requests; never rely on memorized model IDs or deprecated model exclusions.
2. **Respect spend, access & deliverable boundaries:**
   - Never replace a requested standalone media asset (PNG, MP4, MP3/WAV, GLB) with code-rendered Canvas/HTML motion graphics, a webpage, or an unrelated game.
   - Visual style alone does not determine the workflow: use TV Studio for multi-shot narrative production and Motion Studio for editable motion graphics, typography, or template-based animation.
   - When sign-in, plan entitlement, or balance blocks generation, present the host-provided sign-in, upgrade, or top-up prompt when applicable, explain the blocker, and pause.
   - Respect explicit no-spend requests and approval decisions with zero paid calls; for transient or uncertain failures, follow job recovery and idempotency rules rather than claiming permanent unavailability.
3. **Billing & idempotency redline:**
   - Every distinct prompt, edit, or variant uses a fresh unique request identifier; identical retries reuse the **exact same** request identifier.
   - Never resubmit a timed-out or uncertain paid job with a new request identifier—poll status or recover the existing task first to prevent double-billing.
   - Cap parallel 3D / 3D-world tasks to at most 2 concurrent runs per turn.
4. **Modality accuracy:**
   - Match the exact requested modality: `sound-effects` for SFX, `speech` for spoken voiceover/dialogue (with distinct speaker voices when multi-character), `music` for BGM/loops—never substitute background music when SFX or speech was requested.
   - Standalone single clips (`text-to-video` / `image-to-video`) belong here as independent MP4 files—do not create a Motion project unless a code-rendered motion video was requested, and do not create a TV Studio canvas unless a multi-shot narrative AI video production was requested.

## 2. Core workflow (80% path)

1. **Plan concise asset specs:** Lock exact deliverable count, aspect ratio/resolution, duration, format (`PNG`/`WebP`, `MP4`, `MP3`/`WAV`, `GLB`), and visual/audio continuity anchors before calling generation.
2. **Maintain cross-turn & cross-asset continuity:** When extending a prior turn's style or editing a user attachment, pass the approved image as reference and explicitly lock preserved elements (character face/outfit, transparent glass/bottle geometry, brand text, first-frame vehicle details).
3. **Execute, await in batch & inspect honestly:**
   - Submit independent parallel image/audio/video/3D generations concurrently with stable unique request IDs (use dry-run quotes when confirming pricing or inputs before spend).
   - Await submitted jobs together in batch (`wait_all`), and recover/cancel cleanly via job management without re-billing on uncertain outcomes—never treat queued or running jobs as completed assets.
   - Visually or structurally verify every generated asset (non-empty file, clean edges/transparency for cutouts, legible preserved text on poster edits, valid watertight `.glb` for 3D props, audible voice/SFX match) before handoff.
   - Report exact saved deliverables concisely in the user's language without naming internal tools or credentials.

## 3. Hard pre-read triggers for Tier-3 references (20% specialized branches)

Read the matching reference **before generating** whenever a condition below applies:

| Trigger condition | Mandatory reference to read first |
| --- | --- |
| Choosing modalities, planning multi-asset batches, or scoping shot/audio requirements | [Planning & Modality Selection](references/planning.md) |
| Asset naming, cross-shot continuity, or generation vs. native-asset boundary | [Materials & Consistency](references/materials.md) |
| Transparent cutout (`remove-background`), studio relighting, poster region editing, camera-controlled video, or 3D GLB/world prompting | [Atomic Multimodal Recipes](references/atomic-recipes.md) |
