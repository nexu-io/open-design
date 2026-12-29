# OpenMotion Design — Poster Scenario

Use for editable HTML/SVG promotional posters, campaign key visuals, editorial print layouts, and social visual cards (`3:4`, `9:16`, `1:1`, `16:9`) that require crisp editable typography and reliable PNG or PDF export.

## Composition and typography rules

- Commit to one clear focal subject, one primary display headline, and a disciplined hierarchy of supporting details (subtitle, date/venue or key highlights, and footer metadata).
- Maintain generous outer safe margins so headlines, badges, and imagery never clip against canvas edges or social platform UI overlays.
- Use self-contained HTML, CSS, and local relative assets (`./assets/...`) with explicit aspect-ratio framing and high figure-ground contrast across both display and print rendering.
- Include `@media print` and `@page` sizing rules so PDF and PNG exports preserve exact proportions without unintended scrolling or reflow.
- When a Brand Kit or Design System is attached (`tokens.css` / `DESIGN.md`), honor its color tokens, typography scale, and spacing rhythm faithfully.

## OpenMotion MCP delivery workflow

1. Discover templates, style skills, design systems, and craft references via the read-only design catalog (`opendesign_catalog` or `openmotion_design_catalog`).
2. Create the design project with `scenario="poster"` (or read the existing project when revising).
3. Author complete self-contained HTML/CSS/JS and local assets in the project, preserving revision locks on edits.
4. Visually verify composition, typography legibility, aspect ratio, and zero horizontal overflow before presenting the finished poster to the user.
