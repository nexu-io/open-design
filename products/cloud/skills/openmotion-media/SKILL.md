---
name: openmotion-media
description: >-
  Discover and run atomic media capabilities (remove-background, relight, image-blend, camera-control, multi-shot,
  native-audio, speech, music, sound-effects, 3d-asset, 3d-world, asr-transcribe) and standalone image, video, audio or 3D generation through the Unified
  Capability Center (openmotion_capability_discover, openmotion_capability_run, openmotion_job_manage, openmotion_asset_manage,
  with openmotion_media_use and openmotion_assets_use retained for compatibility) across configured BYOK providers or a signed-in
  OpenDesign account. Prefer dedicated capabilityId execution over simulating atomic edits with generic model prompts. Native-only tasks with no new speech or music stay outside generation unless explicitly requested. Not a whole-film entry point: creating, recreating, templating, editing or exporting a whole video
  belongs to openmotion-video.
---

# OpenMotion Media Generation

Produce verified image, video, speech, music, SFX, or 3D assets with pinned asset/version provenance and honest quality checks; import only selected versions into projects.

- Apply [material policy](references/materials.md#tool-selection-and-discovery), [asset naming](references/materials.md#asset-naming), and [generation boundary](references/materials.md#generation-boundary) before discovery or generation.
- **Credentials & voice:** Keys stay in the local service; never read `secrets.json`, print keys, or ask users to paste keys. Keep user-facing replies concise in the user's language without naming internal Skills, Tools, file paths, or internal labels (`mg`, `media`, `replaced — not scored`).

## Provider preference and authorization

Prefer dedicated capabilities (`openmotion_capability_discover` → `openmotion_capability_run` with `capabilityId` such as `remove-background`, `relight`, `image-blend`, `camera-control`, `multi-shot`, `native-audio`, `speech`, `music`, `sound-effects`, `3d-asset`, `3d-world`, `asr-transcribe`) over generic prompts. Track jobs via `openmotion_job_manage` (use `action: "wait_all"` for parallel bursts) and inspect via `openmotion_asset_manage` (`openmotion_media_use` and `openmotion_assets_use` remain compatible).

1. **Check `paidGenerationPolicy` & choose providers yourself (never ask the user to pick):**
   - If `inspect` / discovery reports `paidGenerationPolicy: "forbid"`, skip paid generation upfront and fall back to local, procedural, or free catalog assets.
   - Priority: signed-in OpenDesign account (`account`) → OpenDesign Cloud (`opendesign`) → other available BYOK providers (preferring `defaults` when fitting, else best documented match). An explicit provider/model named by the user overrides this order. (Scoped TapTap store-visuals exception in `openmotion-game`'s `taptap` reference still applies there.)
   - Follow [setup](references/setup.md) for `mediaEntitlement`: use live models listed in `entitledModelIds` (or `available: true` modality capabilities) directly even when `mediaEntitlement` is `not-included`; otherwise `not-included` requires Plus-or-above or another usable provider; `unknown` proceeds only for signed-in `available: true`; signed-out requires sign-in setup. Call `action: "models", provider, modality, refresh: true` (with `query` when narrowing large catalogs) only when `inspect`/`list` lacks the needed model ID or schema.
2. **Ask for spend approval before generating (when not host-managed):**
   - Inside Studio or any host that manages multimodal generation consent automatically via workspace settings or a built-in approval card, skip redundant text spend-consent prompts when the asset plan is clear and submit directly so the host setting/card governs execution (keep sign-in, OpenDesign Plus upgrade, and low-balance setup handoffs unchanged).
   - In external MCP hosts without built-in generation approval controls—unless the user already approved this exact plan—list one plain line per planned asset (modality, count/duration, provider/model) plus any unsupported alternative, ask whether they agree to spend their configured API key or OpenDesign credits, and end the turn waiting for the reply (never mention rules/tools, never substitute free placeholders unless the user declines or chooses them). Batch with other upfront questions and cover only named assets (list optional extras separately).

## Read for the current operation

Load only the references needed for the current step; reuse bodies already in context.

| Operation | Required reference |
| --- | --- |
| Define or revise an asset for a film or standalone request | [Planning and modality](references/planning.md) |
| Discover providers, resolve setup or handle the MCP handbook example | [Discovery and setup](references/setup.md); read-only onboarding needs no project or generation |
| Submit a new asset, batch-wait (`wait_all`), resume or recover a job | [Submission and job recovery](references/jobs.md); prefers `openmotion_capability_run` / `openmotion_job_manage` (`openmotion_assets_use` compatible) |
| Inspect completed candidates, import selected versions or deliver results | [Inspection, adoption and handback](references/inspection.md) |

MCP-only clients read this entry at `openmotion://workflow/media/start`; references are `media/materials`, `media/planning`, `media/setup`, `media/jobs`, `media/inspection`, and provider guides `media/<provider ID>`.
