# Visual, Product, and Regression-Test Fidelity Guard

Performance optimizations fail when they quietly break product intent, degrade visible craft, or ship tests that cannot catch a regression. Check every item below before finishing an optimization.

## 1. Artwork Provenance and Slot Rules
- **Keep original product artwork sources:** When replacing heavy external images with local/CDN derivatives or a sprite atlas, preserve the exact curated asset set intended by design/product. Do not substitute unrelated fallback images just to reduce bytes.
- **Verify indexing and stride math:** When reducing repeated visual items (for example, 3D corridor rings `8 -> 6` or gallery batches), recompute deck strides and pinned slot indices so special brand tiles or featured cards are never silently skipped.
- **Keep full-resolution paths where users zoom or download:** Resize thumbnails and cards to their rendered slot density (`1x`–`2x` physical pixels), while preserving full-resolution assets for lightbox/enlarge or download actions.

## 2. Image & Static Asset Optimization Recipes (Quality-First)

Reduce bytes without softening artwork, breaking transparency, or harming LCP:

| Asset kind | Recommended format & recipe | Loading / delivery defaults |
|---|---|---|
| **Photos, gradients, rich artwork** | Prefer **WebP (`q=78–85`)** or **AVIF**; generate `1x`/`2x` slot-matched variants with `srcset`/`sizes` | **LCP hero:** never `loading="lazy"`; set `width`/`height` (or `aspect-ratio`) + `fetchpriority="high"`. **Below-fold:** `loading="lazy" decoding="async" fetchpriority="low"` |
| **Transparent PNG / crisp UI captures** | Prefer **near-lossless / lossless WebP** (`q >= 85`) or 2x Retina tier via `srcset` instead of aggressive lossy compression | Keep full-resolution originals for lightbox zoom or download paths |
| **Icons & flat vector graphics** | **SVGO-minified inline SVG** instead of multi-hundred-KB icon fonts; check that SVGs do not embed large base64 bitmaps | Inline critical UI icons; avoid duplicate raw SVG definitions inside large lists |
| **Motion loops & short promos** | Replace GIFs with short **MP4 / WebM** (`preload="none"` or viewport-gated) paired with a lightweight **WebP first-frame `poster`** | Show poster immediately on mount; pause and release media sources on modal close, offscreen, or `document.hidden` |
| **Webfonts & text static assets** | Serve **WOFF2**, subset display/CJK fonts to used glyphs, use `font-display: swap` (or `optional`) + metric-adjusted fallback | Enable **Brotli / gzip** on text responses (`>= 30 KB` JS/CSS/JSON/SVG/HTML) and immutable long-term caching on content-hashed assets |

- **Inspect 1:1 visual detail before lowering resolution or quality:** High-frequency textures (painterly brushstrokes, subtle grain, crisp UI text) soften visibly under aggressive downscaling or low WebP quality (`q < 75`). When a smaller variant visibly blurs or introduces gradient banding, keep the higher-resolution/quality tier for Retina screens and use `srcset`/`sizes` so smaller/1x screens avoid downloading it.
- **Never hide visual tradeoffs:** If removing blur, grain overlays, shadows, or animation layers changes appearance, capture Before/After screenshots (`--screenshot`) and mark the item **Needs Design/PM sign-off**.

## 3. Product Behavior, Tracking, and Accessibility
- **Attribution and analytics:** Confirm campaign/CTA links keep all attribution, UTM, and product-source query parameters and event names intact.
- **Deduplication and suppression:** Confirm cross-session cookies, preview query overrides, embedded-host suppression, and modal-to-background pause synchronization still work.
- **Accessibility and user preferences:** Keep dialog focus management, Tab trapping, `Escape` dismissal, keyboard navigation, `prefers-reduced-motion: reduce`, and `Save-Data` behavior intact.
- **Single source of truth when code-splitting:** When extracting lightweight metadata out of a heavy catalog module to slim an entry chunk, make the lightweight module the single source of truth and re-import/spread it in the heavy module—never copy fields into two files that can drift.

## 4. Regression-Test Sanity Check
- **Prove the test fails on unoptimized behavior:** Before trusting a new performance test, verify which branch it actually executes.
  - *Classic trap:* Testing "0 idle `rAF` calls" on a component gated by `IntersectionObserver` without stubbing `IntersectionObserver` to report `isIntersecting: true`. The test stays on the hidden early-return branch and passes even with an always-on `rAF` loop!
- **Watch React effect cleanup dependencies and `<Activity>` hide/restore round trips:** When adding media cleanup (`video.removeAttribute('src'); video.load()`) or iframe/WebGL disposal, ensure cleanup runs on **unmount** or hide (not on intermediate state changes), and when the component lives inside React 19 `<Activity>`, test the full hide -> re-show round trip to prove the preserved DOM re-initializes (e.g., via an epoch key or `src` restore) and does not leak duplicate window listeners.
- **Memoize per-file AST parses in static graph/coverage tests:** When a Vitest boundary or i18n coverage test walks overlapping TypeScript import graphs across dozens of entry points, cache parsed specifiers and extracted keys per file path and load chunks via `Promise.all` so slower CI runners never flake past the default 5 s test timeout.
- **Prefer structural/deterministic guards over flaky wall-clock assertions:** Guard static import graphs (`shellBoundary.test.ts`), i18n namespace coverage (`lazyLocaleLoading.test.tsx`), image byte budgets, absence of hotlink hosts, absence of forbidden heavy CSS selectors, and zero idle `rAF` calls in unit tests rather than asserting fragile millisecond timers in CI.
