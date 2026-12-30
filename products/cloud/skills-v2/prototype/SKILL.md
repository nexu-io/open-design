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
   - **High-leverage clarification slots (slot dictionary only — trigger rules live in L1):** Only when L1 triggers a clarifying turn, ask at most 2 missing dimensions from: primary user flow / product type, visual style, and target device (never re-ask details already stated or in composer options).
2. **Lock visual direction & brand system before writing code:**
   - **Active design system or user brand source:** When the project binds a `DESIGN.md` / `tokens.css` or the user supplies brand guidelines, a reference URL, or screenshots, extract and bind exact tokens into `:root` and keep them bound across every follow-up turn (never revert to generic hex defaults).
   - **No design system or brand source provided:** Deliberately commit to ONE fitting visual school below (adapting cleanly to dark obsidian/tinted surfaces when the brief calls for an atmospheric night venue, esports brand, pro audio hardware, or industrial cockpit—never muddy flat black with neon purple washes):
     - **Editorial (Monocle / FT):** Publishing, portfolios, galleries, hospitality, brand storytelling. Neutral paper `oklch(98% 0.004 95)`, ink `oklch(20% 0.018 70)`, hairline border `oklch(90% 0.006 95)`, restrained accent `oklch(52% 0.10 28)`. Distinct serif display + clean sans body + mono metadata; borders and generous whitespace replace heavy card shadows.
     - **Modern Minimal (Linear / Vercel):** SaaS, AI tools, product launches. Clean ground `oklch(99% 0.002 240)`, ink `oklch(18% 0.012 250)`, border `oklch(92% 0.005 250)`, cobalt accent `oklch(58% 0.18 255)`. Tight display tracking (`-0.02em`), hairline borders, `font-variant-numeric: tabular-nums`, restrained chrome with color focused on interactive product moments and states.
     - **Human Approachable (Airbnb / Mercury):** Consumer apps, mobile lifestyle/finance, marketplaces. Clean neutral ground `oklch(98% 0.004 240)`, ink `oklch(20% 0.02 240)`, brand-safe teal `oklch(56% 0.12 170)` (or warm domain accent). Strong display weight contrast, comfortable `12–18px` radii, crisp grid alignment, clear panel separation.
     - **Tech Utility (Datadog / GitHub / Pro Audio):** Consoles, developer tools, DSP/hardware rigs, data/3D cockpits. High information density, monospace readouts/IDs (`tabular-nums`), hairline grid rules (no zebra striping), semantic status pills (success/warn/danger), zero marketing fluff—open directly into the working instrument.
     - **Brutalist Experimental (Are.na / Yale):** Creative agencies, avant-garde art, esports/manifestos. Oversized expressive display typography, visible structural grid, full-strength borders (`1.5–2px`), asymmetric proportions (`70/30`), sharp corners (`0–2px`), one decisive accent (`oklch(60% 0.22 25)` or domain signature).
3. **Source real facts & visuals before writing the layout:**
   - Honor user restrictions and reuse matching user or project assets first. Keep wireframes, code-only requests, and requested vector/procedural diagrams in code; use crisp SVG or CSS for icons, charts, and decoration.
   - **Real subjects and products:** For real-world brands, people, venues, teams, or products, use authentic, permitted images and verified facts—when web research is available in the session, verify real names, milestones, specs, and permitted authentic imagery first rather than inventing facts or substituting AI look-alikes. If an exact real image is unavailable, disclose a neutral placeholder—never hotlink fragile external placeholder CDNs (`unsplash.com`, `placehold.co`, `picsum.photos`).
   - **Missing original artwork:** When a landing page or app needs a featured character, hero scene, editorial photo, or campaign illustration, check live image capabilities and the current turn's media policy first (a catalog miss alone is no reason to fall back to crude hand-drawn SVG people/scenes). When automatic generation is allowed, submit the key hero visual early so it renders while you build the layout, save all assets under `./assets/` via relative paths, preserve intrinsic aspect ratios (`object-fit`), and reuse generated imagery consistently across placements. If generation is forbidden, declined, unavailable, or fails, use suitable free assets or a disclosed coded visual.
4. **Author real interactive craftsmanship (non-negotiable craft floor):**
   - **Build around shared data & real states:** Organize multi-section sites into focused relative files (`assets/css/tokens.css`, `assets/css/sections.css`, `index.html`, `assets/js/main.js`, aiming for `<= 300` lines per write). Implement real working interactive flows (hover, focus-visible, active, selected, empty, loading, error, modal/drawer toggles, tab switches, realistic presets/data) rather than static dead mockups.
   - **Cloud preview & export portability:** Keep multi-screen flows inside `index.html` via client-side state, tabs, drawers, or `#hash` routes by default—do not rely on cross-page `<a href="other.html">` links, popups, or `<a download>` links to local binary files, which sandboxed previews block and single-file HTML export does not bundle.
   - **Zero generic "AI Gloss" (P0 regressions — never ship):**
     - No default Tailwind indigo/purple accent (`#6366f1`, `#4f46e5`, `#8b5cf6`, `#7c3aed`) or two-stop purple→blue hero washes; derive surfaces and states cleanly in `oklch()` with one accent used sparingly (at most twice per viewport).
     - No emojis (`✨`, `🚀`, `🎯`, `⚡`, `🔥`, `💡`) as UI/feature icons—use crisp `1.6–1.8px` monoline SVG icons inheriting `currentColor`.
     - No cliché "colored vertical left-border + rounded card" callout boxes, decorative blob/wave SVG backgrounds, or repetitive identical 3-column icon-card grids across consecutive sections; vary section density and include at least one distinctive product-native moment (live interactive demo, rich data readout, editorial pull-quote, or real tool panel).
     - Pair a distinct display typeface with a clean body stack on brand/editorial sites (never default to bare Inter/Roboto/Arial for display headings unless building a utilitarian tool).
     - No invented vanity metrics ("10× faster", "99.9% uptime") or filler copy (`lorem ipsum`, `Feature 1/2/3`)—write concrete, domain-authentic copy and realistic sample data.
   - **Action economy, contrast & layout integrity:**
     - **One action, one primary CTA per viewport:** Never place two solid primary buttons for the same action in one viewport, and keep at most one solid primary button per button group; secondary entries use ghost, outline, or text styles.
     - **Paired state contrast:** Always pair foreground and background in `:hover`, `:focus-visible`, `:active`, and selected states (`>= 4.5:1` normal text, `>= 3:1` large text/icons). Never let hover wash text toward muted/low contrast; shift surface luminance by `±0.06–0.12` in OKLch or adjust border/elevation instead, and include visible `:focus-visible` rings.
     - **Typography, charts & overlays:** Prevent accidental overlaps, clipped containers, orphaned 1–2 word/character widows on display lines, and hollow outline-only charts (always render filled data encodings with clear labels). Anchor any badge or text overlay on an image inside image bounds with consistent inset spacing and a dark/light scrim or dedicated band—never over faces or key subjects. Keep mobile touch targets `>= 44px` with zero horizontal scroll at `390px`.
   - For follow-up iterations or attached preview comments, edit the existing project in place—never recreate a duplicate project when iterating.
5. **Verify the deliverable in a headless browser and finish:**
   - Before the single full review, finish the requested flows and plan the main journeys, expected outcomes and defining visual details. Include desktop 1280×768 and mobile 390×844, or portrait 390×844 for mobile-first prototypes. Check below the fold and exercise real interactions. Confirm zero horizontal overflow, console errors, page errors and broken images. Preserve scrolling and animations.
   - Run all journeys together on the same mounted project revision, with stable IDs and viewports. Give independent flows a fresh browser context each and keep dependent actions together. Use real inputs on visible and enabled targets. Assert the expected visible result or state change, including dismissal and focus return. Use host checks for routine measurements when available.
   - Record each result, continue independent checks after a failure and close resources even on timeout. Missing, skipped or interrupted checks remain unverified even on exit zero. Follow the host's recovery scope and stop when its review closes.
   - In the full review create and read at most three JPEGs across all viewports combined. Use scaled overviews and crops. Check final JPEG dimensions before opening (800 px wide and 2000 px tall maximum). Rescale or split within that budget. Confirm the intended artwork is visible at each target size. Audit screenshots explicitly against the P0 craft floor above (palette cohesion, typography hierarchy, paired state contrast, filled charts, clean overlays, zero AI gloss, zero clipped text or awkward widows) together with the test results. Include overlapping controls, clipped text, generic template look, or broken visuals in the repair batch. If no material defect or required evidence gap remains, present and finish. Do not reopen for optional polish.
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
