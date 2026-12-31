---
name: community-kling-ai
description: "Workflow guidance skill for generating and iterating AI videos, product visuals, reference stills, and audio with Kling AI's official dual-region Hosted Remote MCP (requires configuring Kling AI in Settings -> MCP servers)."
version: 1.0.0
---

# Kling AI

This plugin injects Kling AI workflow guidance (`prompt:inject`). It does not auto-register MCP servers or start OAuth flows by itself.

## Prerequisite: Add Remote MCP in Settings → MCP servers

Before invoking any Kling tool below, the user must add **one** of Kling AI's official Hosted Remote MCP servers in OpenDesign **Settings → MCP servers** and complete OAuth 2.1 sign-in with their own Kling account (preserving the trailing `/mcp/plugin` suffix):

- **Global:** `https://kling.ai/mcp/plugin` (Guide: https://kling.ai/app/mcp/guide)
- **China Mainland:** `https://klingai.com/mcp/plugin` (Guide: https://klingai.com/app/mcp/guide)

If Kling MCP tools are not yet exposed in the session or no region is configured, instruct the user to add the matching regional server in **Settings → MCP servers** (Global `kling.ai` vs China Mainland `klingai.com`) before proceeding.

## Workflow

1. **Preflight account & quota.** Before proposing or submitting any generation job, call `who_am_i` (to verify the active region, model catalog, and parameter schema) and `query_membership_and_credits` (to confirm available credits).
2. **Confirm intent & credit spend before submission.** Before calling any generation tool (`text_to_video`, `image_to_video`, `omni_ref_video`, `motion_control`, `draft_to_final_video`, `text_to_image`, `image_to_image`, `text_to_audio`), summarize the prompt, model tier, aspect ratio, duration, estimated credit usage, and reference assets and wait for explicit user confirmation.
3. **Draft-first for video iteration.** When exploring camera motion or product hero shots, prefer generating a draft preview first and upgrading approved takes with `draft_to_final_video` to preserve consistency while saving credits.
4. **Preserve brand & subject continuity.** Use `elements` / multi-image references (`omni_ref_video`) when locking character, product, or style frames across scenes.
5. **Poll asynchronously with backoff.** Query task status with `query_tasks` using exponential backoff until completion and return verified preview/download URLs without modifying or fabricating results.

See [`examples/product-showcase/README.md`](./examples/product-showcase/README.md) for a complete walkthrough.

## Companion CLI / Upstream Sources

- Claude / Agent Plugin (Global): https://github.com/klingai-tech/claude-plugin
- Official CLI packages: `@klingai/cli-global` (Global) / `@klingai/cli-cn` (China Mainland)
