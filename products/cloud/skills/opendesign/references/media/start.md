# OpenDesign Media & Capabilities

Discover live multimodal capabilities and configured providers, inspect dry-run quotes safely, run atomic media generation when authorized, track async jobs, and inspect pinned workspace assets through the unified `opendesign_*` MCP kernel.

## Strict billing, authorization, and credential redlines

1. **Discover live availability first**: Always call `opendesign_discover(target="capabilities", action="list"|"describe"|"quote", ...)` (and `target="providers"|"models"` if checking configured providers) before assuming any capability or model is live. Never hardcode or guess model availability.
2. **Dry-run before paid execution**: When inspecting options, validating inputs, checking spend/executor quotes, or whenever the user has not explicitly authorized paid execution yet, call `opendesign_capability_run(..., dryRun=true, requestId=...)`. Never submit a paid job (`dryRun=false`) until the user explicitly requests or confirms generation.
3. **Anti-double-billing idempotency**: Always pass a stable `requestId` to `opendesign_capability_run`. On timeout, uncertain status, or `retrySafe: false` error, **never resubmit with a new `requestId`**—poll via `opendesign_job_read(action="status", ...)` or recover via `opendesign_job_write(action="resume"|"retry_save", ...)`, or re-invoke script capabilities (`3d-asset`, `3d-world`) with the exact same `requestId`.
4. **Credential isolation & paywall links**: Never read `secrets.json`, log API keys, or ask the user to paste keys into chat. When `opendesign_discover` or `opendesign_present` returns `upgrade.url` (signed-in Free/Go plan) or `topup.url` (low balance), present that direct clickable link first so the user can upgrade or top up in one step, and offer `opendesign_present(target="workspace_surface", surface="providers")` for sign-in or BYOK API key setup.

## Core Kernel v2 lifecycle

1. **Discover capabilities & quotes**:
   - List/search atomic capabilities: `opendesign_discover(target="capabilities", action="list", modality?, query?)`.
   - Inspect exact schema & providers for one capability: `opendesign_discover(target="capabilities", action="describe"|"quote", id="<capabilityId>", options?)`.
   - Inspect providers / live models: `opendesign_discover(target="providers"|"models", modality?, provider?, query?)`.
2. **Dry-run or execute capability**:
   - `opendesign_capability_run(requestId, capabilityId?, model?, modality?, mode?, prompt?, options?, parameters?, sourcePath?, references?, dryRun=true|false)`.
   - Prefer dedicated atomic `capabilityId` (such as `remove-background`, `relight`, `speech`, `music`, `sound-effects`, `3d-asset`, `asr-transcribe`) over simulating edits with generic prompts.
3. **Track, resume, or cancel async jobs**:
   - Read-only status/list (tool-level `readOnlyHint: true`, approval-free polling): `opendesign_job_read(action="status"|"list", jobId?, requestId?)`.
   - Cancel / save / resume without re-billing: `opendesign_job_write(action="cancel"|"retry_save"|"resume", jobId?, requestId?)`.
4. **Inspect and manage workspace assets**:
   - Read metadata or native visual/audio blocks: `opendesign_asset_read(action="list"|"get"|"read"|"brand_kit_list"|"brand_kit_get", assetId?, versionId?, modality?)`.
   - Import local files or acquire free catalog models: `opendesign_asset_write(action="import"|"update"|"acquire_catalog"|"brand_kit_write", requestId, ...)`.
   - Present asset or provider settings: `opendesign_present(target="artifact"|"workspace_surface", assetId?, versionId?, surface?)`.

## L2 reference resources on demand

Read `opendesign://workflow/media/<section>` (`materials`, `planning`, `setup`, `jobs`, `inspection`) or `opendesign_catalog(kind="workflows", action="get", id="media/<section>")` when detailed asset naming or provider troubleshooting guidance is needed.
