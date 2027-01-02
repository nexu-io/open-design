---
name: prototype
description: >-
  Design, author, iterate, and verify interactive HTML/CSS/JS web prototypes, brand landing pages, mobile app
  prototypes, data-backed live dashboards, print-ready HTML documents, website clones, and WebGL2 demos.
  Do NOT trigger for 16:9 slide decks (use ppt), playable games (use game), standalone raster posters/covers
  (use poster), or motion videos (use video).
---

# Interactive Web & App Prototype Production

Build responsive, genuinely interactive HTML/CSS/JS prototypes, brand websites, mobile UIs, live dashboards, print documents, and WebGL2 experiences in the active design project.

## 1. Core workflow (80% path)

1. **Scope strictly to what the user asked for:**
   - Classify the exact scenario (`prototype`, `mobile-app`, `live-artifact`, `document`, `web-clone`, or `webgl`).
   - If no writable design project is currently mounted in the conversation, create and mount a real design project with the matching scenario first—never write HTML, CSS, JS, or `data.json` deliverables into a conversation outputs folder (`_outputs`).
   - Deliver **only** the requested artifact—never fabricate unrequested companion PPTs, posters, or marketing emails.
   - If referencing an existing project or brand brief, read its summary/brand tokens first and never mutate the referenced source project.
   - Before structuring page copy, fact-check real products, brands, specs, industry benchmarks or current events with built-in web search. Use short entity queries, at most 2 calls per turn. Stop on sufficient evidence, error or unavailability. No bash crawling. Cite returned sources for claims and numbers. Make 0 calls for fictional briefs, forbidden web access or missing tools.
   - **High-leverage clarification slots (slot dictionary only — trigger rules live in L1):** Only when L1 triggers a clarifying turn, ask at most 2 missing dimensions from: primary user flow / product type, visual style, and target device (never re-ask details already stated or in composer options).
2. **Source the main visual before writing the page:**
   - Honor user restrictions (if the user forbids web/network search, run **zero** web or stock image search/import calls—note the offline limit and reuse existing/uploaded assets or ask for uploads) and reuse matching user or project assets first without re-searching or overwriting user originals. Keep wireframes, code-only requests and requested vector work procedural. Use SVG or CSS for icons, charts and decoration.
   - For real subjects and products, use authentic, permitted images. When the active session includes built-in image search and project image import tools:
     - Search named landmarks, real brand products, and identifiable people with `scene="specific"` (**never** impersonate a specific real-world subject with AI-generated art or unrelated generic stock), and search generic live-action photography (scenery, food categories, interiors, offices) with `scene="general"` (batching up to 10 slots per call).
     - **Inspect before import:** View the numbered `#1..#N` contact-sheet preview and candidate metadata first—confirm exact subject match, crisp watermark-free quality, and compliant license (`verified_free`, `verified_attribution`, or a verifiable official public source page; skip `restricted`, paid/watermarked, missing-source, or unverifiable `unknown` candidates, and never blind-pick `#1`).
     - **Local `assets/stock/` paths, credits & 2-retry cap:** Import chosen candidates into `assets/stock/` and reference **only** returned project-relative `assets/stock/...` paths in HTML/CSS—never fall back to external hotlinks on download failure. Keep `assets/stock/credits.json` intact without cluttering page footers with photographer credits, and cite source page + author in your final reply whenever `attribution_required` is true. Retry an unmatched, watermarked, restricted, or failed slot at most **2 times**; if still unmet, record the exhausted slot reason without blocking sibling images, use a clearly disclosed neutral placeholder if needed, and state the missing slot and reason honestly.
   - **Missing original artwork:** When a landing page or app needs a featured character, scene or campaign illustration, check live image capabilities and the current turn’s media policy first. A catalog miss alone is no reason to switch to code.
     - When automatic generation is allowed, submit the key visual before coding and build the layout while it renders. Place the finished asset in the page. Reuse it across placements and keep any additional art consistent.
     - If generation is forbidden, declined, unavailable or fails, use suitable free assets or a disclosed coded fallback.
3. **Author real interactive craftsmanship:**
   - Build the requested journeys around shared data, components and styles. Use representative content and reuse patterns for repeated items. Avoid speculative features and parallel implementations of the same flow.
   - For multi-section sites and prototypes, split the work into small files. Use one `write` per file, aiming for at most 300 lines per call (e.g. `assets/css/tokens.css`, `assets/css/sections.css`, `index.html`, `assets/js/main.js`). Keep paths relative for portability. Never inline all site CSS, JS and complex SVG into a single `index.html` write.
   - Design real interactive states (hover, focus, active, selected, empty, loading, error, modal/drawer toggles, tab switches, realistic mock presets/data) rather than static dead mockups.
   - Reject generic template aesthetics: establish deliberate typography scale, clear spacing rhythm, WCAG AA contrast, and intentional visual identity tailored to the domain.
   - For follow-up iterations or attached preview comments, edit the existing project in place—never recreate a duplicate project when iterating.
4. **Verify the deliverable in a headless browser and finish:**
   - Before the single full review, finish the requested flows and plan the main journeys, expected outcomes and defining visual details. Include desktop 1280×768 and mobile 390×844, or portrait 390×844 for mobile-first prototypes. Check below the fold and exercise real interactions. Confirm zero horizontal overflow, console errors, page errors and broken images. Preserve scrolling and animations.
   - Run all journeys together on the same mounted project revision, with stable IDs and viewports. Give independent flows a fresh browser context each and keep dependent actions together. Use real inputs on visible and enabled targets. Assert the expected visible result or state change, including dismissal and focus return. Use host checks for routine measurements when available.
   - Record each result, continue independent checks after a failure and close resources even on timeout. Missing, skipped or interrupted checks remain unverified even on exit zero. Follow the host's recovery scope and stop when its review closes.
   - In the full review create and read at most three JPEGs across all viewports combined. Use scaled overviews and crops. Check final JPEG dimensions before opening (800 px wide and 2000 px tall maximum). Rescale or split within that budget. Confirm the intended artwork is visible at each target size. Review hierarchy, legibility, key states and visual identity together with the test results. Include overlapping controls, clipped text or lifeless layouts in the repair batch. If no material defect or required evidence gap remains, present and finish. Do not reopen for optional polish.
   - Separate user-facing defects from test mistakes and advisory notices. Keep the intended behavior and assertions intact. For a material defect or missing required evidence, make one repair batch and at most one targeted confirmation. Identify affected original checks and explain the repair. Include affected boundaries for shared styles, navigation, scripts or breakpoints. Allow one additional JPEG for a changed detail. Stop after confirmation. Report failed or unverified flows and later edits. Present the same project and verify delivery separately.

## 2. Conditional style catalog lookup

- When the user requests a specific visual style, editorial aesthetic, or domain UI look (e.g., Swiss publication, brutalist web, Apple-style clean UI, financial dashboard), query the read-only **design style catalog** by keyword first and load **only the single best-matching style recipe**.
- To apply a catalog design system, pass its ID on project creation for new projects, or install `design-system:<id>` server-side directly onto an existing project so `DESIGN.md`, `tokens.css`, and the stylesheet link are written in place without copy-pasting raw CSS.

## 3. Hard pre-read triggers for Tier-3 references (20% specialized branches)

Read the matching reference **before authoring** whenever a condition below applies:

| Trigger condition | Mandatory reference to read first |
| --- | --- |
| Multi-screen web app, control panel, or complex interactive UI prototype | [Prototype Guide](references/prototype.md), [Laws of UX](references/laws-of-ux.md), [State Coverage](references/state-coverage.md) |
| Mobile-first portrait app prototype (bottom tabs, sheets, touch targets) | [Mobile App Guide](references/mobile-app.md) |
| Data-driven live dashboard / `data.json` visualization | [Live Artifact Guide](references/live-artifact.md) |
| Print-ready report, spec, or `@media print` PDF document | [Document Guide](references/document.md) |
| Rebuilding a website from a reference URL or screenshots | [Website Clone Guide](references/web-clone.md) |
| Real-time WebGL2 shader / canvas interactive demo | [WebGL2 Guide](references/webgl.md) |
| Forms, accessibility, motion polish, anti-template craft, or RTL/BiDi layouts | [Form Validation](references/form-validation.md), [Accessibility Baseline](references/accessibility-baseline.md), [Animation Discipline](references/animation-discipline.md), [Anti-AI-Slop](references/anti-ai-slop.md), [RTL & BiDi](references/rtl-and-bidi.md) |
| Iterating on user preview comment pins / region annotations | [Iterating from Annotations](references/iterate-annotations.md) |
