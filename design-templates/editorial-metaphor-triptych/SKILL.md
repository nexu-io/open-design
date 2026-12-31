---
name: editorial-metaphor-triptych
en_name: Editorial Metaphor Triptych
zh_name: 同稿三案 · 概念封面选稿板
description: |
  Build an offline editorial contact sheet for one nonfiction thesis. The
  author can compare three original vector covers, select one, export each
  as an SVG, and read a separate production prompt for each direction.
triggers:
  - "three editorial cover concepts for the same article"
  - "compare visual metaphors and export each cover"
  - "同一篇文章三种概念配图"
od:
  mode: prototype
  platform: desktop
  surface: web
  scenario: editorial
  preview:
    type: html
    entry: example.html
  design_system:
    requires: false
  example_prompt: |
    Make an editorial contact sheet for a research note with this thesis:
    one counterexample is enough to overturn a proposed universal bound.
    Explore a misprinted edition, a tile escaping a grid, and a cutout
    exceeding a gauge. Render three separate landscape SVG covers, let
    me mark a favorite and save each one, and include each art prompt.
    The art should not pretend to diagram or prove the mathematics.
---

# Editorial Metaphor Triptych

Produce one portable HTML selection board for an editor choosing a cover.
The output is a working, standalone artifact, not a moodboard of links.
[Article to Art](https://github.com/stlin256/article-to-art) informs the
meaning-first editorial method; no external skill installation or image
provider is required.

1. Read the supplied article or abstract. Write the single claim the three
   pictures must communicate, including any limiting condition. If the source
   cannot be read, ask for an excerpt instead of inventing one.
2. Choose three visibly distinct **relationships**, not three styles for
   drawing the same object. For each, specify the subject, what it does,
   its placement, and why that action conveys the claim. In research work,
   never pass an invented schematic off as evidence. The print, tile and gauge
   in the baked example are options for its thesis only.
3. Draw **three new compositions** as independent inline SVGs (one labelled
   viewBox per image; no remote images, scripts, or fonts). Use the same
   canvas ratio so the editor compares ideas rather than crops. Keep type and
   controls outside the exported art. Apply an explicitly selected design
   system to the surrounding board where relevant.
4. Put title, visual rationale, a complete and selectable production prompt,
   and a **Save SVG** control next to each option. Provide a keyboard-accessible
   shortlist control showing the selected cover, and allow the others to be
   chosen instead. Three columns can stack on narrow screens without hiding
   any option. Ensure every export is self-contained; SVG internal IDs and
   references (e.g. pattern fills) must remain valid in the downloaded file.
5. Check [the release gates](references/checklist.md). In a filesystem
   project save the HTML artifact and identify it; in a text-artifact profile
   return the single standalone HTML artifact. Use the baked `example.html`
   as a structural reference, not as a substitute for the user's article.
   If the user later wants raster artwork, the prompts are suitable for a
   separate image generation workflow. Opening this board must never start
   a provider job or imply three provider-rendered images already exist.
