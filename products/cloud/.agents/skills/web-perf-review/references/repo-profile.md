# OpenGame Repository Performance Profile

This profile maps `web-perf-review` to the OpenGame repository layout and validation boundaries. Always follow the root [AGENTS.md](../../../../AGENTS.md) alongside this profile.

## 1. Build and Local Measurement Entry Points

- **Production Studio build:** `npm run build:studio` (outputs to `studio/build/`).
- **Local static measurement (fast, deterministic):** Serve `studio/build` directly via `measure-runtime.mjs --serve-dir studio/build --spa-fallback --stub-api`.
  - Use `--stub-api` for reproducible client-only Before/After comparisons (Studio shell, Explore hero, campaign modals, layout/motion/rAF). Clearly label the result `L2 (local production build, stubbed API)`.
- **Full local server measurement (when API/game-feed/template routes are in scope):** Build first, then launch the isolated local server (`node --experimental-strip-types server.ts` with an isolated data dir and port) and pass `--url http://127.0.0.1:<port>/` to `measure-runtime.mjs`.

## 2. High-Value Surfaces to Check When Touched

| Surface | Key trigger / route | What to inspect |
|---|---|---|
| **Studio entry shell & i18n** | `/`, `/agent`, `/design/projects`, `/explore` (`studio/src/main.tsx`, `StudioShellHost.tsx`, `vite-i18n-plugin.ts`) | Initial `index.html` script/modulepreload/CSS gzip, static decoupling from heavy catalogs/editor host (`MotionStudioHost.tsx`, `modelHubs.ts`, `curatedCases.ts`, `gemini4Videos.ts`, `@hyperframes/parsers`, `capability-registry.ts`, `SettingsCenter`, route-scoped CSS, raw locale JSON), and disjoint route-scoped i18n namespace loading. *Reference snapshot (`main` after `#364`, informational):* `index-*.js` ~1,079 kB raw (~379 kB gzip); cold-boot `zh-CN` locale ~267 kB raw (~105 kB gzip) on `/design/projects` and ~406 kB raw (~162 kB gzip) on `/explore`. |
| **Explore Hero & KeepAlive (`<Activity>`)** | `/` or `/explore` (`routeRegistry.ts`, `KeepAliveOutlet.tsx`) | Hero artwork count/format/priority, `RecalcStyle`/`Layout` time during animated/3D surfaces, zero idle `rAF/s` when paused, offscreen, tab hidden, or covered by a modal; `<Activity>` hide -> re-show recovery for preview iframes, videos, and listeners (while keeping `agent`, `assets`, and `editor` on `KeepAliveFreeze`). |
| **Large Media / Project Grids & Base UI Hot Paths** | `/design/projects`, `/assets`, `/skills` (`useVirtualGridRows.ts`, `DesignProjectList.tsx`, `AssetBrowser.tsx`, `MediaGenerationHistory.tsx`) | Row virtualization active above threshold (`@tanstack/react-virtual`), list-level shared `Popover`/`Menu` handles instead of per-card roots, root `Tooltip.Provider` with lazy portals, and `useDeferredValue` on heavy client-side search/ranking. |
| **Feature / Promotional Modals** | Click trigger or preview query (`--trigger-url-query <param>=1`) | Zero Portal mount and zero media fetch when suppressed; `open -> ready` latency with local WebP poster before MP4; compositor-only CTA animation; video/rAF release on close |
| **Game Feed / Hosted Game Previews** | Game Studio / Surprise Me feed | Bounded warm iframe pool, foreground load priority over prewarming, cover-first poster transitions, zero background playback when offscreen |
| **Static Assets & Packaging** | `studio/src/**`, `templates/**`, `scripts/distribution.ts` | No multi-MB promo videos or unreferenced assets leaking into offline/npm packages (`npm run storage:check`) |

## 3. Existing Repository Gates and Guards

Reuse these instead of inventing duplicate checks:

- **Static import boundary & metadata parity guard:** `studio/src/shellBoundary.test.ts` — extend this when decoupling heavy modules or route stylesheets from `main.tsx`, `SuperAgentWorkspace.tsx`, or `ExploreStudios.tsx`, or when extracting lightweight `*Meta`/`*-enums` modules.
- **Route-scoped i18n coverage & disjointness guard:** `studio/src/i18n/lazyLocaleLoading.test.tsx` — full AST audit ensuring all 11 locale namespaces stay disjoint and every lazy route/sub-chunk loads all reachable `t()`/`translate()` keys.
- **Compiled static icon parity guard:** `studio/src/icons/RemixIcons.test.tsx` — validates build-time compiled ESM icon path tables (`design:tokens`) with zero runtime SVG parsing or icon-library barrels.
- **Storage & asset guard:** `npm run storage:check` — prevents oversized/disallowed repository media regressions.
- **Design system & UI guard:** `npm run design:check` — enforces opaque surfaces (no `backdrop-filter`), shared controls, and tokens.
- **Core validation gates for Studio/runtime edits:**
  - `npm run check`
  - `npm run typecheck:studio`
  - `npm run build:studio`
  - `npx vitest run --config studio/vitest.config.ts <affected tests>`
- **Language rule:** All code comments, test descriptions, commit messages, PR titles/bodies, and `.agents/skills/` files in OpenGame must be in English.
