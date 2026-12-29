# Frontend Performance Checklist and Thresholds

Use the diff to pick only the applicable dimensions below. Do not run unrelated checks on small copy, test, or backend changes.

## 1. Six Orthogonal Dimensions

### A. Loading, Network Hygiene, and Critical Path
- **LCP discoverability:** Is the hero/LCP image hidden inside CSS `background-image` or created only after heavy JS hydration instead of an `<img>` or `<link rel="preload" as="image">`?
- **Head ordering:** Do large inline `<style>` blocks or redundant font preloads sit ahead of the critical font or LCP image preload?
- **Blocking waits & waterfalls:** Does an initial view wait on a non-critical slow path (such as SSE or secondary catalog fetches) or issue sequential `await fetch()` waterfalls when requests are independent?
- **Duplicate requests & compression:** Does a single load fire identical GET requests multiple times, or transfer large text/JSON/JS/CSS responses (>= 30 KB) uncompressed?

### B. Media and Fonts
- **Unbounded or third-party hotlinks:** Does the PR embed multi-MB PNGs, external third-party image/video URLs, or proxy bursts directly into an above-the-fold view or modal?
- **Slot sizing:** Are raster images sized far larger than their rendered slot (`naturalWidth > renderedWidth * dpr * 2` on images >= 150 KB)? Should responsive `srcset` / `sizes` or a compact WebP/AVIF derivative be used while keeping originals for zoom/download?
- **Video poster & priority:** Do auto-playing or promo `<video>` elements display a lightweight WebP/JPEG poster first and defer video download until visible/painted, rather than blocking first paint on posterless MP4s?
- **Icon fonts & webfont blocking:** Does one icon pull a multi-hundred-KB icon font (prefer inline SVG)? Is `font-display: block` blocking text paint or causing a reflow jump on swap?

### C. Layout Stability (CLS)
- **Intrinsic dimensions:** Do newly added images, videos, cards, and deferred containers reserve explicit `width`/`height` or `aspect-ratio`?
- **Font swap shift:** Does switching from fallback font to webfont change line wrapping on hero headings (consider metric-adjusted fallback `@font-face` overrides)?
- **Late insertions:** Do campaign banners, badges, or toasts push down rendered above-the-fold layout instead of reserving space or floating?

### D. Rendering, Motion, Interaction (INP), and Large DOM
- **Interaction responsiveness (INP):** Do clicks, tab switches, filters, or search inputs run synchronous full-list recalculation, forced layout reads, or heavy DOM replacements that stall the next paint (> 200 ms)? Defer heavy client-side search/ranking with `useDeferredValue` paired with a memoized list/grid subtree.
- **Large lists, DOM bloat, and per-row floating controls:** Are tables, feeds, or catalogs rendering hundreds/thousands of rows eagerly (pushing DOM nodes > 2,000) instead of paginating, virtualizing (`@tanstack/react-virtual`), or applying `content-visibility: auto`? In large lists, replace per-card `Popover`/`Menu`/`Tooltip` roots with list-level shared handles (`Popover.createHandle` / `Menu.createHandle`) and a root `Tooltip.Provider` with lazy portals.
- **Scroll & touch listeners:** Are `scroll`/`wheel`/`touchstart`/`touchmove` listeners missing `{ passive: true }` when they do not call `preventDefault()`?
- **Heavy per-frame GPU effects:** Stacked CSS `filter: drop-shadow(...)`, per-tile `filter` + blurred `inset box-shadow`, full-viewport SVG `<feTurbulence>` + `mix-blend-mode`, or `backdrop-filter` over animated or scrolling scenes.
- **Non-compositor keyframes:** `@keyframes` animating `width`, `height`, `min-height`, `padding`, `margin`, `gap`, `letter-spacing`, `top`/`left`, or `filter: blur(...)` instead of compositor-only `transform` and `opacity`.
- **Per-frame style invalidation & layout thrashing:** Mutating inherited CSS custom properties (`--*`) on a parent container every `rAF` (recalculating styles across dozens/hundreds of descendants), rewriting unchanged `perspective`/`transform` strings every frame, or reading `getBoundingClientRect()` on every `pointermove`/`scroll` without caching.
- **React/UI re-render storms:** High-frequency timers (1s countdowns, digit rolls, hover states) stored in a parent component that re-renders a heavy canvas, 3D stage, or large card grid.
- **Containment:** Large animated or below-the-fold sections missing `contain: layout style paint` or `content-visibility: auto`.

### E. Bundle Size and Dependency Boundaries
- **Entry shell leaks (Meta-Split pattern):** Static imports accidentally pulling heavy catalogs, parsers, editors, icon packs, or polyfills into the initial entry chunk (`index.html` script/modulepreload graph). When the shell needs route tables, nav labels, or tracking enums from a heavy module, extract a zero-heavy-dependency `*Meta` / `*-enums` module backed by a parity test + static import boundary test (and update packaging allowlists when adding files outside the frontend directory).
- **Static icon & shell CSS boundaries:** Runtime SVG string parsing, `dangerouslySetInnerHTML`, or icon-library barrels (`@phosphor-icons/react`) on initial render instead of build-time compiled static ESM icon path tables; or route-specific stylesheets bundled into the root shell entry instead of co-located with their lazy routes.
- **Modal and route-scoped i18n bundling:** Campaign modals, heavy dialogs, or full multi-locale/single-locale dictionaries (500 KB–1 MB) bundled eagerly instead of lazy-loaded on trigger or partitioned into disjoint `core` + route-scoped namespace chunks loaded in parallel with lazy routes (auto-promoting keys shared across >= 2 namespaces into `core`).
- **Build/deployment budgets:** Adding unreferenced static files or large media that inflate build artifacts or offline packages.

### F. Component Lifecycle and Network Hygiene
- **Untriggered mount/fetch:** Campaign or feature modals mounting Portals or fetching media before trigger conditions match.
- **Idle and background leaks:** `requestAnimationFrame` loops, `setInterval` timers, DOM observers (`ResizeObserver`/`MutationObserver`/`IntersectionObserver`), `URL.createObjectURL` blobs, or videos left running/uncleaned on unmount, when scrolled offscreen, covered by a modal, or when `document.hidden === true`.
- **KeepAlive vs. React 19 `<Activity>` boundary:** Opt passive discovery/browse keep-alive routes into React 19.2 `<Activity mode="hidden">`, which runs effect cleanups, preserves DOM (`display: none`), and deprioritizes hidden updates. **`<Activity>` does not automatically pause resources**—timers, observers, and media playback/decoding must still be explicitly stopped or released inside effect cleanup (do not assume wrapping a route in `<Activity>` prevents idle timer or active `<video>` leaks). Keep routes with live SSE streams, in-flight uploads, or active editor sessions on freeze-only keep-alive so effect cleanup does not interrupt background work.
- **`<Activity>` effect-cleanup & DOM-preservation traps:** Because `<Activity>` runs effect cleanups while keeping DOM nodes mounted, any `<iframe>`, WebGL context, or `<video>` disposed in effect cleanup must explicitly re-initialize on re-show (for example via a remount epoch key or `src` restoration). Never hoist per-instance window listeners or pending flags into module-level singletons that leak across component lifetimes.
- **Media cleanup:** Video sources not released on unmount/close/offscreen, or conversely released prematurely on every intermediate prop/state change.
- **Save-Data and Reduced-Motion:** Ignoring `prefers-reduced-motion: reduce` or `navigator.connection.saveData` on decorative motion/video.
- **Mount/unmount churn:** Collapsible panels or tabs repeatedly unmounting and re-fetching thumbnails on every toggle.

---

## 2. Severity Thresholds (Default Guide)

Thresholds are practical defaults; respect stricter repository gates when configured. Static byte-size flags from `scan-diff-payload.mjs` (`P0-candidate` / `P1-candidate`) are conservative pre-screens—confirm eager/above-fold usage and rendered slot ratios before classifying an item as a merge blocker.

| Severity | Trigger signals (any of these) | Action |
|---|---|---|
| **P0 — Fix before merge** | Above-fold or modal adds **>= 1.0 MB** eager media or third-party hotlink burst; `LCP` or `modal open->ready` degrades **>= 300 ms** (or Lighthouse drops below repo gate); `CLS >= 0.05`; interaction `click/type -> paint` (INP) **>= 200 ms** due to main-thread block; active animation averages **< 45 FPS** or **> 25%** janky frames (>24ms) or >200 ms style+layout/3s; **idle/closed `rAF` > 2/s** or leaked active `<video>` after close; initial entry chunk grows **>= 100 KB gzip**; untriggered modal fetches media | Must fix or explicitly waive with owner sign-off |
| **P1 — High-ROI recommended** | Image **>= 150 KB** is **> 2x** wider than rendered physical slot; missing `width`/`height`, `decoding="async"`, or `fetchpriority="low"` on offscreen media; `LCP`/ready delta **+100..299 ms** or interaction **100..199 ms**; duplicate GET requests or uncompressed text >= 30 KB; DOM nodes > 2,000 from unvirtualized list; uncleaned `setInterval`/observer/`ObjectURL`; entry chunk grows **+30..99 KB gzip**; high-frequency timer/hover re-renders heavy sibling tree; missing `visibilitychange` / reduced-motion pause | Fix when low-risk and visual-neutral; ask design/PM if visual changes |
| **P2 — Observe only** | Sub-50 ms timing noise; < 30 KB gzip growth justified by feature; minor below-the-fold optimization requiring wide refactoring | Note briefly; do **not** churn code in this PR |

---

## 3. Restraint Anti-Noise List (Do NOT Flag)

Skip these unless measurements prove they are an actual bottleneck:

- Small static images (< 80 KB) or SVGs (< 15 KB) with no decode jank.
- High-resolution Retina images intentionally kept to protect fine textures or gradients where lower resolution causes visible softness.
- Lazy-loaded route or editor chunks that do **not** enter the initial page/modal load path.
- One-shot user interaction handlers (click/submit) taking < 16 ms.
- Adding `React.memo`, `useMemo`, or `useCallback` to light components without an observed re-render storm.
- Pre-existing issues in untouched routes (mention at most 1–2 lines under "Out-of-scope observations").
