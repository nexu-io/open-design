---
name: social-og-share-cards
description: "Design 1200x630 Open Graph link-preview cards and expressive title lettering lockups with strict text legibility, safe margins, and brand-safe artwork."
---

# Social OG Preview & Expressive Title Cards

For advice, copy edits, visual audits, or prompt specs, return text only (zero spend). Editable HTML/SVG Open Graph cards built in OpenDesign Studio require zero paid media spend. Paid raster generation requires an explicit production request: first discover models, obtain a live Studio / `dryRun: true` quote for the chosen model, resolution, and quantity, show the total, and wait for explicit approval before spending. Requote and confirm any scope change or retry.

## 1. User Inputs (1–3 Slots)

Collect only missing details; match the user's language while preserving exact requested titles, brand names, and subtitles verbatim:

1. **Exact Copy (Required)**: Brand/project name + one crisp headline (3–7 words; optional subtitle). Strip unnecessary trailing punctuation on display lockups while keeping internal punctuation, numbers, units, and URLs intact.
2. **Card Mode & Ratio**:
   - **Open Graph Link Preview (`1200x630` / `40:21`, ~`1.91:1`)**: social share cards for X, LinkedIn, Discord, Slack, GitHub, and article headers (avoid cropping from `16:9` `1200x675`).
   - **Expressive Title Lettering (`16:9` or `3:4`)**: stylized display typography cards for launches, games, stories, or video slates.
3. **Optional Visual Anchors**: Brand colors, authorized logo/reference assets (`opendesign_asset_read`), or genre mood.

## 2. Visual Systems & Lettering Craft

Never clone a third-party brand, logo, mascot, proprietary UI, or recognizable person from inspiration references. Extract only observable grammar (layout, contrast, lighting, negative space) and create original artwork for the user's subject.

### A. Open Graph Card Archetypes (`1200x630` / `40:21`)

| Archetype | Visual Grammar | Best For |
| --- | --- | --- |
| **Neon Constellation** | Black/charcoal field, soft geometric accent symbols, one luminous circular focal medallion | Developer tools, launches, OSS releases |
| **Command Statement** | Moody radial glow framing a translucent UI plane, heavy display type + one italic accent word | Productivity apps, SaaS announcements |
| **Editorial Print Grid** | Crisp light or dark ink-on-paper grid, sharp hierarchy, clean geometric SVG icons (no emoji/dingbats) | Essays, research notes, newsletters |

### B. Expressive Title Lettering (`16:9` / `3:4`)

Use **three distinct depth layers** so effects never obscure letterforms:
- **Foreground**: centered main title with crisp glyph geometry and sparse particles kept clear of stroke intersections.
- **Midground**: optional secondary subtitle (wide tracking or clean ribbon) + one genre-faithful accent motif.
- **Background**: uncluttered dark or brand-tinted field with clean vignette and outer **6–8% safe margin**.

| Genre Mood | Letterform & Material | Accent & Lighting |
| --- | --- | --- |
| **Ink / Brush** | Bold calligraphy, flying-white brush strokes, monochrome-to-crimson gradient | Subtle ink mist, small vermilion seal, clean rim separation |
| **Metallic / Relief** | Beveled serif or gothic display, brushed steel or oxidized bronze-gold patina | Top-side backlight, subtle sparks, deep dark contrast |
| **Crystal / Ethereal** | Faceted translucent prism or slender display serif, luminous rim glow | Soft starlight bokeh on clean dark backdrop for compositing |

## 3. OpenDesign Kernel v2 Workflow

1. **Inspect Context**: Read existing brand tokens or uploaded logos via `opendesign_project_read`, `opendesign_catalog`, and `opendesign_asset_read`.
2. **Lock Copy & Layout**: Distill to one focal idea legible at ~240 px preview width. Never invent claims, logos, awards, prices, or metrics.
3. **Select Delivery Track**:
   - **Editable Studio Card (Default for crisp OG text)**: Create or open the Design project via `opendesign_project_write` / `opendesign_project_read` and edit semantic `1200x630` HTML/CSS/SVG files directly inside the mounted workspace project directory (using `opendesign_file_write` only in Motion Studio or local MCP sessions where it is registered for Design), using inline SVG icons only. Check exact `1200x630` dimensions, contrast, and safe margins in sandbox/browser preview before presenting.
   - **Raster Image Generation (Explicit Request)**: Import authorized logos/references (`opendesign_asset_write`), discover models (`opendesign_discover`), present a live `dryRun: true` quote, and wait for approval. Generate via `opendesign_capability_run`, monitor via `opendesign_job_read`, and inspect pixels via `opendesign_asset_read`.
4. **Surgical Revision**: Never auto-retry a paid task silently. Identify one visible flaw, propose one targeted fix, and confirm before spending again.
5. **Deliver**: Present verified assets and a brief visual QA note via `opendesign_present`.

## 4. Guardrails & QA Checklist

- [ ] Headline and brand name checked character-by-character: zero typos, warped strokes, or extra gibberish text.
- [ ] Text and focal subject remain crisp at ~240 px preview width inside a >= 6% safe margin.
- [ ] Zero third-party trademarks, watermarks, cloned interfaces, emoji icons, or invented claims.
- [ ] Live quote shown and approved before any paid `opendesign_capability_run` call.

## Cost & Approval Gate

- Distinguish advisory planning from an explicit production request: deliver structured plans, specs, or audits first when the user asks for review.
- Before any paid media generation (`opendesign_capability_run`), inspect configured models via `opendesign_discover`, present the current quote (model, count, and estimated units) for explicit user approval, and never hardcode fixed dollar unit prices.
