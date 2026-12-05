# Canvas vs design-file viewer parity

## Purpose

Canvas should read as a **layout view over the same design files**, not a parallel product surface. This spec records the 2026-12 audit, delivery phases, and acceptance checks. It does not restate daemon data-path rules; see root `AGENTS.md` for boundaries.

**Related code**

| Area | Primary paths |
|------|----------------|
| Workspace tabs | `apps/web/src/components/FileWorkspace.tsx` |
| Canvas UI | `apps/web/src/components/canvas/CanvasWorkspaceView.tsx`, `CanvasArtboardFrame.tsx`, `canvas-viewport.ts` |
| HTML viewer | `apps/web/src/components/FileViewer.tsx` |
| Canvas API (web) | `apps/web/src/providers/canvas.ts` |
| Canvas API (daemon) | `apps/daemon/src/routes/canvas.ts`, `apps/daemon/src/services/canvas-service.ts` |
| Manifest contract | `packages/contracts/src/api/canvas.ts` |
| Chat workspace context | `packages/contracts/src/api/context.ts`, `apps/daemon/src/runtimes/chat-run-context.ts` |

## Current state (audit summary)

### Routing and ownership

- Projects own **files**; **canvas** is layout metadata (`canvas.json` or auto manifest) with artboards pointing at HTML paths.
- UI uses peer tabs: `__design_files__` vs `__canvas__` under `FileWorkspace`, not a separate route.
- Opening a file while Canvas tab is active usually **focuses** the artboard via `resolveWorkspaceOpenInCanvasMode` (`canvas-viewport.ts`) instead of opening a file tab, unless `allowTabInCanvas` / `open-tab` applies.

### Two viewer chrome stacks

| Surface | Chrome |
|---------|--------|
| File tab | Full `FileViewer` toolbar + shell `chrome-action` (share/export) |
| Canvas overview | `topBar` + floating `CanvasToolbarCapsule` (tools, presets, Ask AI) |
| Canvas single-artboard detail | `singleDetailChrome` hosts the portaled `FileViewer` toolbar (manual edit included) and file actions (`canvasArtboardDetailEmbed`), plus canvas fill/fit/% zoom |

Detail embed portals the `FileViewer` toolbar. Manual edit uses that toolbar's `manual-edit-mode-toggle` only. Preview zoom % stays hidden. Fill/fit/% stay on the canvas row. Same HTML file therefore still differs on zoom.

### Selection and chat context

- `selectedArtboardId`, `pickedElement`, and related state live only in `CanvasWorkspaceView` React state. They are **not** lifted to `FileWorkspace` / `ChatComposer`.
- `activeWorkspaceContext` on Canvas tab is a single item: `kind: 'canvas'`, `id: workspace:canvas'`, with **no** artboard id, title, or `path`.
- `normalizeWorkspaceContextItems` in `apps/daemon/src/runtimes/chat-run-context.ts` **does not include** `'canvas'` in `WORKSPACE_CONTEXT_KINDS`, so canvas workspace chips are **dropped** before `renderRunContextPrompt`. There is no canvas-specific tool hint in that prompt.
- Capsule **Ask AI** (`handleAskAi`) can attach artboard/file context when the user submits from the overview capsule with non-empty text and `onSendBoardCommentAttachments`; main chat free text such as 「我选中了这个页面」 has **no** automatic binding.

### Artboard / “frame” creation

- **Shipped path**: capsule artboard tool → preset popover → `createCanvasArtboard` → `POST .../canvas/artboards` → new HTML + manifest update.
- **Not shipped**: Figma-style **drag on empty canvas** to create a frame; `rect` / `ellipse` / `draw` tools create **ephemeral stage annotations** in component state, not `canvas.json` entries.
- Failures on create are only `console.warn`; no user-facing toast in the audited path.

### Manual edit on canvas

- Inline manual edit is **detail-only**. The visible entry is the portaled `FileViewer` toggle `manual-edit-mode-toggle`. Escape still exits through `manualEditExitRequest`.

## Phase delivery

### P0 — Visual ground (Done)

| Item | Status | Evidence |
|------|--------|----------|
| Remove infinite-canvas dot grid; align stage and single-detail ground with design-file viewer | **Done** | `136bc436a5` — `.stage` / `.singleStage` use `var(--veil-canvas)` (same token family as `.viewer` in `apps/web/src/styles/viewer/core.css`) |

**P0 regression checks**

- `pnpm --filter @open-design/web exec vitest run tests/canvas-viewport.test.ts`
- `pnpm --filter @open-design/web typecheck`
- Manual: Canvas overview and single-artboard detail backgrounds match an open HTML file tab (light and dark).

### P1 — Viewer parity (file tab vs canvas detail)

**Product premise (to confirm before P1b code)**

> For a given project-relative HTML path `P`, opening `P` in a **file tab** and opening the same `P` through **canvas single-artboard detail** should expose the **same viewer capabilities**, except for canvas-only layout affordances (artboard index, multi-artboard navigation, world zoom on overview).

**Capability matrix (target)**

| Capability | File tab today | Canvas detail today | P1 target |
|------------|----------------|---------------------|-----------|
| Preview / source tabs | `viewer-tabs` in toolbar | Portaled toolbar | Same controls, same order policy |
| Reload preview | ✓ | ✓ (in portaled toolbar) | ✓ |
| Desktop / viewport presets | ✓ | ✓ | ✓ |
| Comment / mark / inspect tools | ✓ | ✓ (toolbar) | ✓ |
| Manual edit | Toolbar toggle `manual-edit-mode-toggle` | Same toggle in the portaled toolbar. No canvas-row edit or exit button | ✓ one entry (`manual-edit-mode-toggle`) |
| Preview zoom % menu | ✓ | Hidden; canvas fill/fit/% | **Decide**: unify on one model or document dual model with labels |
| Share / export | `chrome-action` | Portaled to detail host | Same components and placement policy |
| Present / deck / version / more menu | ✓ | Subset via toolbar more | Parity or explicit “N/A on canvas” |
| Canvas-only: Index / pages / overview zoom | N/A | `topBar`, capsule, camera | Remain canvas-only |

**P1a — This spec** (Done when this file merges)

**P1b — Implementation slices** (suggested PR order)

1. **Chrome policy doc in code** — short module comment or shared constant listing “detail embed defers to FileViewer for {…}”.
2. **Zoom semantics** — either hide canvas fill/fit when embed shows preview zoom, or map % both ways; add Vitest for routing flags on `canvasArtboardDetailEmbed`.
3. **Reduce `singleDetailChrome` duplication** — **Done (manual edit).** Canvas-row edit/exit CTAs removed. Detail uses the portaled `FileViewer` `manual-edit-mode-toggle` (same test id as the file tab). Zoom fill/fit/% stays on the canvas row (slice 2).

   Manual check. Open one HTML file in a file tab and the same path from canvas single-artboard detail. Both show one `manual-edit-mode-toggle`. Detail has no `canvas-detail-edit-btn` or `canvas-detail-exit-edit-btn`. Clicking the toggle enters and leaves manual edit the same way. Detail still shows fill/fit/% and does not show `.viewer-toolbar-zoom`.
4. **Overview chrome** (optional P1.5) — `topBar` vs file workspace tabs; out of scope for strict “same file” parity but affects “canvas feels different”.

**P1 acceptance**

| Check | Type |
|-------|------|
| Matrix rows marked ✓ in target column for one fixture HTML opened both ways | Manual QA script in PR |
| `FileViewer.canvas-manual-edit-request.test.tsx`, `canvas-viewport.test.ts` green | CI / local Vitest |
| `pnpm --filter @open-design/web typecheck` | CI / local |
| No new duplicate zoom or edit entry in detail embed (grep / test ids) | Code review + optional RTL assertion |

### P2 — Frames, selection semantics, optional view model

**P2a — Artboard / frame creation**

| Gap | Direction |
|-----|-----------|
| Users expect drag-to-frame | Implement drag on stage → `createCanvasArtboard` with computed x/y/width/height **or** rename UI (rect tool ≠ new artboard) and add onboarding copy |
| Silent API failure | Surface toast + structured error from `handleCreateArtboard` |
| CLI parity | Keep `od canvas add` / HTTP as sole write path; UI and CLI share contracts |

**Acceptance**

- Vitest or e2e: create artboard from preset increases manifest artboard count and creates file on disk (tools-dev fixture project).
- Manual: drag-create (if implemented) matches preset-create persistence shape in `canvas.json`.

**P2b — Annotation tools vs product frames**

- Document: `draw` / `rect` / `ellipse` on stage are **session annotations**, not persisted frames.
- Acceptance: spec section + in-app tool tooltips i18n; no test unless persistence is added later.

**P2c — Selection → chat / run context**

| Change | Owner |
|--------|--------|
| Extend `WorkspaceContextItem` (contracts) with optional `artboardId`, artboard `title`, and always `path` when a artboard is selected | `packages/contracts` |
| Lift selection: `CanvasWorkspaceView` → `FileWorkspace` → `activeWorkspaceContext` or staged chip when selection changes | `apps/web` |
| Add `'canvas'` to daemon `WORKSPACE_CONTEXT_KINDS`; add prompt hint for canvas + path | `apps/daemon` |
| When canvas tab active and artboard selected, prompt lists `path: \`foo.html\`` and artboard title | `chat-run-context.test.ts` |

**Acceptance**

- Unit: `normalizeWorkspaceContextItems` retains `kind: 'canvas'` with path.
- Unit: `renderRunContextPrompt` includes artboard file path when workspace item carries `path`.
- Manual: select artboard A, send chat 「优化这个页面」; run prompt or analytics shows `foo.html` / title (no reliance on user @-mention).

**P2d — Canvas as design-file view (optional, product gate)**

- Model: Canvas tab = spatial index over design files; detail = same `FileViewer` instance policy as file tab.
- May require routing/URL deep-link (`?artboard=`); **do not start** until P1 matrix is signed off.

## Gap vs external references (non-binding)

| Expectation (Figma / Claude canvas) | OpenDesign today |
|-------------------------------------|------------------|
| Drag-create frame | Preset menu only |
| Layers panel | None |
| Unified tool bar | Three chrome layers on canvas |
| AI knows current artboard | Weak; context stripped at daemon |
| Clean canvas background | P0 addressed |

## Delivery order

```text
P0 (done) → P1b slices (1→n PRs) → P2c → P2a → P2b → P2d (if approved)
```

## Commit references

| Commit | Summary |
|--------|---------|
| `ce46d320c8` | Unified canvas detail toolbar, artboard chrome, detail-only inline edit |
| `136bc436a5` | Canvas stage background `var(--veil-canvas)` |
| `2adc8bc9a3` | Unrelated: FileOpsSummary syntax highlight (not part of this spec) |

## Changelog

| Date | Change |
|------|--------|
| 2026-12-06 | Initial audit and P0–P2 plan from canvas UX review |
| 2026-12-06 | P1 manual-edit slice: one `manual-edit-mode-toggle` in canvas detail. Zoom semantics unchanged |