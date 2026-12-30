---
name: poster
description: >-
  Create single-frame promotional posters, campaign key visuals, game/app store covers (16:9, 3:4, 1:1, 9:16),
  product banners, and social visual cards (Xiaohongshu, X/Twitter, ad creatives), standalone or from a game/brand.
  Do NOT trigger for slide decks (ppt), web prototypes (prototype), motion videos (video), or audio/3D/raw clips (media).
---

# Poster, Key Visual & Store Cover Production

Produce striking, legible single-frame promotional visuals—either as standalone generated raster images (PNG) or editable HTML/SVG posters—strictly matching the user's requested output format.

## 1. Choose the exact deliverable format first (hard redline)

1. **Standalone raster image (PNG) — default for key visuals, store covers & campaign posters:**
   - When the user asks for an independent poster image, store box art, promotional cover, PNG/JPG file, or explicitly forbids HTML boxes, produce a real image file via multimodal generation/editing—**never fake a requested PNG poster with an HTML page or CSS frame**.
   - Never take a raw gameplay or product-page screenshot with UI buttons, browser chrome, or webpage card frames and slap text on top when commercial store art or an independent poster was requested—extract only the real subject and compose a clean focal visual with concise copy.
2. **Editable HTML/SVG poster — only when requested or text-dense:**
   - Use an editable design project when the user explicitly requests editable HTML/SVG layout, printable layout, or dense multi-paragraph CJK typography where pixel-perfect editable copy is essential (verify requested exports before promising files).

## 2. Core workflow (80% path)

1. **Ground visual truth (especially from a referenced Game / Brand / Product):**
   - When creating promotional art for an existing game or product, read its summary (highlights, verified screenshots, palette) first; inspect read-only source files if the summary is missing or stale. Never mutate the source project.
   - Lock exact brand name spelling (CJK/Latin), hero hex palette, visual motif, and requested aspect ratio (`1:1`, `3:4`, `9:16`, `16:9`) before generating.
   - **High-leverage clarification slots (slot dictionary only — trigger rules live in L1):** Only when L1 triggers a clarifying turn, ask at most 2 missing dimensions from: focal subject & mood, and format/aspect ratio (never re-ask details already stated or in composer options).
2. **Compose with focal discipline:**
   - Commit to **one hero focal subject + one crisp headline** (+ at most one concise subtitle). Keep edges and store badge safe zones clear of critical text or faces.
   - Keep text rendered inside generated images concise (brand/game title only) and inspect every glyph visually—never ship corrupted or clipped CJK/Latin characters.
   - For product photo compositing (e.g., transparent bottle onto dark plinth banner), pass the exact original product image as reference and lock product geometry, labels, and packaging text faithfully.
   - **Real-world & stock photography sourcing (editable HTML/SVG posters & reference plates):** Reuse suitable user uploads or project assets first without overwriting originals; if the user forbids web/network search, make **zero** web or stock image search/import calls and note the offline limit. When the session provides built-in image search and project image import tools, use `scene="specific"` for named landmarks, real products/brands, or real people (**never** fake specific real subjects with AI generation or unrelated stock) and `scene="general"` for generic photography (`<=10` slots/call), inspecting `#1..#N` preview thumbnails and license status (`verified_free`/`verified_attribution` or confirmed official public source; never blind-pick `#1`) before importing. Reference **only** returned relative `assets/stock/...` paths (never external hotlinks), preserve `assets/stock/credits.json` without cluttering poster artwork with footer credits, cite source page + author in your reply when `attribution_required` is true, and cap per-slot retries at **2** before recording exhausted slots and disclosing gaps honestly. Reserve multimodal generation for original key visuals and fictional subjects.
3. **Visual quality check before delivery:**
   - Verify exact dimensions/aspect ratio, unclipped edges, clean figure-ground contrast, accurate brand/title spelling, zero broken images, and zero stray UI chrome or watermarks.
   - Save the final image cleanly as a real file under the active project/output path and report only verified results.

## 3. Conditional style catalog lookup

- When the user requests a specific platform card layout or named visual style (e.g., Xiaohongshu cover card, Twitter/X card, Swiss poster, editorial ad creative, retro-print visual), query the read-only **design style catalog** by keyword first and load **only the single best-matching style recipe**.
- For editable HTML/SVG posters using a catalog design system, pass its ID on creation or install `design-system:<id>` server-side directly onto an existing poster project so `DESIGN.md`, `tokens.css`, and the stylesheet link are written in place without copy-pasting raw CSS.

## 4. Hard pre-read triggers for Tier-3 references (20% specialized branches)

Read the matching reference **before authoring** whenever a condition below applies:

| Trigger condition | Mandatory reference to read first |
| --- | --- |
| Campaign posters, product banners, social promo cards, or print/event posters | [Marketing & Campaign Poster Profile](references/marketing-profile.md) |
| Promotional posters, social cards, raster-vs-HTML format choice, or safe margins | [Poster & Social Composition](references/poster-composition.md) |
| Game box art, vertical/landscape store covers, app icons, or catalog badge clearance | [Commercial Store Covers](references/store-covers.md) |
| Complex typography hierarchy, custom color harmony, or avoiding generic AI visual clichés | [Editorial Typography](references/typography-editorial.md), [Color Craft](references/color.md), [Anti-AI-Slop](references/anti-ai-slop.md) |
