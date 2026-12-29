# Measurement Protocol and Confidence Levels

Reliable before/after numbers matter more than long prose. Never invent metrics, mix environments, or measure a development server with HMR enabled.

## 1. Evidence Confidence Levels

Always label your report with the highest level actually achieved:

| Level | Source | What it proves |
|---|---|---|
| **L1** | Official CI perf runner / staging or production deployment (for example, Lighthouse CI or real CDN preview) | End-to-end delivery, CDN/compression, and CI gate compliance |
| **L2** | Local **production** build measured in headless Chrome/CDP under fixed viewport, throttling, and **3-run cold median** | Reproducible before/after engineering delta on identical code/machine (explicitly note: not production CDN LCP) |
| **L3** | Production build artifact inspection (`scan-diff-payload.mjs --build-dir` / chunk gzip / asset byte counts) | Exact bundle and static asset weight impact without live browser timing |
| **L4** | Source diff static inspection only | Code-level risk hypotheses; clearly mark as unmeasured runtime impact |

## 2. Fairness Rules for Before vs After Comparison

1. **Production build only:** Run the repository's production build (minified, tree-shaken, hashed assets) for both `base` and `head`. Never compare `vite dev` / `next dev` / `astro dev`.
2. **Identical environment:** Run Before and After on the same machine, same Chrome binary, same `--viewport`, `--dpr`, `--throttle-kbps`, `--latency-ms`, `--cpu-rate`, and `--runs` (default **3**). `compare-report.mjs` automatically flags any parameter mismatch.
3. **Cold contexts:** Each run uses a fresh cache/session so warm-cache runs do not masquerade as improvements.
4. **Record provenance:** Always include `base` SHA, `head` SHA (or working-tree dirty state), and whether API responses were real or stubbed.
5. **Distinguish local from live:** If measured against `127.0.0.1` with `--stub-api`, state clearly that server latency and real CDN transfer are not represented.
6. **Verify LCP candidate identity and HTTP status:** Always check `documentStatus === 200` and compare `lcpElementSample` between Before and After. In SPAs, if Before stalled so badly that real hero images never painted during the settle window, its LCP can stay stuck on a fast boot-loading splash text (`span.motion-loading-label`), making After's real hero image look slower on raw LCP even though above-fold image readiness jumped from partial/blank to 100%. `compare-report.mjs` flags this shift automatically.
7. **Attribute idle `rAF` callers:** When `idleAppRafPerSec > 2/s`, inspect `idleRafTopCallersSample` in the probe output to distinguish intentional foreground animations from leaked background/offscreen loops.

## 3. Built-in Zero-Dependency Scripts

All scripts live in `.agents/skills/web-perf-review/scripts/` and use only Node.js built-ins plus local Chrome/Chromium (no `npm install` or Playwright package required).

### A. Static Diff and Build Chunk Scanner (`scan-diff-payload.mjs`)

```bash
# Diff-only scan (fast pre-check)
node .agents/skills/web-perf-review/scripts/scan-diff-payload.mjs \
  --repo . --base origin/main --head HEAD

# Diff + Before/After build directory comparison (entry HTML initial graph + hash-normalized chunks)
node .agents/skills/web-perf-review/scripts/scan-diff-payload.mjs \
  --repo . --base origin/main --head HEAD \
  --base-build-dir /tmp/build-base --build-dir studio/build \
  --json /tmp/static-diff.json
```

Key flags:
- `--base <ref>`: base git ref (default `HEAD~1` or `origin/main` when specified).
- `--head <ref>`: head git ref or `WORKTREE` (default `WORKTREE`, includes staged/unstaged diff against `--base`).
- `--build-dir <dir>` / `--base-build-dir <dir>`: compares initial entry JS/CSS graph (parsed from `index.html`) plus overall JS/CSS/Image/Font/Media totals and largest hash-normalized chunk deltas.

### B. Runtime Browser Probe (`measure-runtime.mjs`)

```bash
# 1. Page load probe (serves a built directory directly)
node .agents/skills/web-perf-review/scripts/measure-runtime.mjs \
  --mode page \
  --serve-dir studio/build --spa-fallback --stub-api \
  --path / \
  --viewport 1440x900 --dpr 2 \
  --throttle-kbps 12000 --latency-ms 100 \
  --runs 3 --settle-ms 2500 --idle-ms 1500 \
  --label "after" --sha "$(git rev-parse --short HEAD)" \
  --out /tmp/runtime-after.json

# 2. Modal / motion probe (measures pre-trigger, open->ready, active 3s, and closed idle 1.5s)
node .agents/skills/web-perf-review/scripts/measure-runtime.mjs \
  --mode modal \
  --serve-dir studio/build --spa-fallback --stub-api \
  --path / \
  --trigger-click "#open-modal" \
  --modal-selector "[role='dialog']" \
  --close-key Escape \
  --viewport 1440x900 --dpr 2 \
  --throttle-kbps 12000 --latency-ms 100 \
  --runs 3 --active-ms 3000 --idle-ms 1500 \
  --out /tmp/modal-after.json

# 3. Interaction probe (clicks, tab switches, filters, search inputs -> INP / TBT / DOM delta)
node .agents/skills/web-perf-review/scripts/measure-runtime.mjs \
  --mode interaction \
  --serve-dir studio/build --spa-fallback --stub-api \
  --path /explore \
  --click "button[role='tab']" \
  --runs 3 --out /tmp/interaction-after.json

# 4. Existing preview or local server URL (no built-in server)
node .agents/skills/web-perf-review/scripts/measure-runtime.mjs \
  --mode page --url http://127.0.0.1:4321/community/ \
  --runs 3 --out /tmp/community.json
```

Useful optional flags:
- `--click <css>` / `--type-selector <css> --type-text <text>`: drive real mouse clicks or keyboard typing in `--mode interaction` to measure next-paint latency and Event Timing duration.
- `--allow-host <host>` (in `scan-diff-payload.mjs`): exclude trusted first-party or CDN hosts from external-media alerts.
- `--trigger-click <css>`: open a modal or interactive panel by clicking a button on the loaded page (instead of `--trigger-url-query`).
- `--ready-media-selector <css>`: override which `<img>`/`<video>` elements define `open -> ready` completion (defaults to visible `<img>` inside `--modal-selector`).
- `--close-click <css>` / `--close-key Escape`: close the modal before sampling post-close idle `rAF/s` and residual `<video>` sources.
- `--cpu-rate <n>`: optional CPU slowdown multiplier (for example `4` for mid-tier laptop simulation on heavy animations).
- `--reduced-motion`: emulate `prefers-reduced-motion: reduce`.
- `--screenshot <pngPath>`: save a PNG on the last run to compare visual parity between Before and After.
- `--chrome <path>`: override auto-detected Chrome/Chromium binary.

### C. Before/After Markdown Comparison (`compare-report.mjs`)

```bash
node .agents/skills/web-perf-review/scripts/compare-report.mjs \
  --before /tmp/runtime-before.json \
  --after /tmp/runtime-after.json \
  --static /tmp/static-diff.json
```

Prints a ready-to-paste Markdown table and flags any test-condition mismatch between Before and After.
