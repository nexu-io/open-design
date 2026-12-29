# Remix Theme & Hero AI Customization

Follow this workflow whenever the user asks to generate or redraw an AI theme skin or hero character for an owned game remix copy.

## 1. Inspect current Remix specification

1. Invoke the host studio customization action with `subAction: "get"` on the target game project.
2. Read the returned fields:
   - `remix`: template customization schema (`remix.themeAi.parts`, `remix.heroAi`, `remix.skins`).
   - `shelfRevision`: current stored revision receipt.
   - `customization`: the copy's persisted selection in ready-to-save form (preserve existing fields you are not replacing).

## 2. Generate theme or hero artwork into `assets/remix/`

1. Discover live image capabilities first (respecting `paidGenerationPolicy` and dry-run quotes when needed), then submit PNG, JPEG, or WebP generations of **at most 4 MiB** (decoded bytes) inside the mounted game directory under `assets/remix/` with a fresh unique request ID per distinct part:
   - **Full theme**: choose a fresh `<themeId>` that **must start with `ai-` followed by 1–76 `[a-zA-Z0-9_-]` characters** (`/^ai-[a-zA-Z0-9_-]{1,76}$/`, for example `ai-candy-volcano`; IDs without the `ai-` prefix fail validation with `Invalid drawn theme`), and **concurrently submit** one image per `remix.themeAi.parts` entry under `assets/remix/<themeId>/`, unified in one cohesive visual style derived from the user's request.
   - **Hero only**: submit one cutout image under `assets/remix/` matching `remix.heroAi`.
2. **Await all submitted parts together in batch (`wait_all`)** and verify every returned file exists on disk (recover/retry-save without re-billing if interrupted; never treat a queued job as written).
3. Match each part's `describe`, `role`, and `width × height`:
   - `scene` and `sky` parts must fill the entire frame edge-to-edge.
   - `hero` and `prop` parts must depict a single isolated subject on a transparent background. If the active image model cannot output native alpha transparency, use the background-removal capability or remove the plain background cleanly in the workspace before saving.

## 3. Re-read fresh `shelfRevision` before saving (mandatory two-get rule)

1. Writing generated image files into the mounted project directory advances the project's `shelfRevision`. Saving against the `shelfRevision` from your initial `get` will fail with a revision conflict (`409`).
2. Once **every** generated image file exists on disk, call customization `subAction: "get"` **a second time**.
3. Build the updated `customization` object starting from that **second** read's `customization`:
   - **For a theme**: set `skinId` to `remix.skins[0].id`, set `themeId` to the new `<themeId>`, map `images` from each `part.asset` key to its game-relative file path, and omit `hero` and `agentHero` so the new theme's own hero is displayed.
   - **For a hero**: set `hero` to the game-relative file path and omit `agentHero` (keeping any existing theme fields intact).
4. Call customization `subAction: "save"` passing `params: { subAction: "save", shelfRevision: <second get's shelfRevision>, customization }`.

## 4. Path & file hygiene redlines

- Always pass **game-relative paths** (such as `assets/remix/ai-candy-volcano/scene.png`), never sandbox-prefixed `/workspace/...` paths.
- Saving moves draft files out of `assets/remix/` into managed remix storage (`remix-assets/`), so never reference `assets/remix/...` from other game files.
- Never hand-edit `remix-state.json` or the injected remix script inside `index.html`.
