# Poster & Social Card Composition Craft

Apply this guide when authoring promotional posters, campaign key visuals, social media cards (Xiaohongshu, X/Twitter, WeChat Moments), or event banners.

## 1. Output format decision: Raster PNG vs Editable HTML/SVG

Choose the deliverable format strictly from the user's requested output:

| User asks for | Deliverable format | Rules |
| --- | --- | --- |
| Independent poster image, campaign KV, store cover, PNG/JPG visual, or explicitly forbids HTML boxes | **Standalone generated raster image (PNG)** | Use multimodal image generation (and image-edit passes if needed). Never fake a requested image file with an HTML screenshot or CSS card unless the user explicitly asks for an HTML poster. |
| Editable poster layout, multi-card social carousel with dense Chinese/English copy, printable layout, or iterative text tweaks | **Editable HTML/SVG design project** | Author crisp semantic HTML/CSS/SVG at exact target canvas dimensions, verify zero clipping in a headless browser, and verify any requested export with available tools. Disclose unavailable formats. |

## 2. Aspect ratios and safe margins

- **1:1 Square** (`1080×1080` / `1024×1024`): Brand launch posters, social feed squares, app icons. Keep title and focal subject inside the center 82% safe zone.
- **3:4 Vertical Card** (`1080×1440` / `900×1200`): Xiaohongshu covers, vertical campaign posters, portrait store art. Reserve top 12% and bottom 16% free of critical text so feed overlays and badges never clip copy.
- **9:16 Full Portrait** (`1080×1920`): Mobile splash posters, Stories, Reels cover frames. Keep all text inside the central 70% vertical band.
- **16:9 Wide Banner** (`1920×1080` / `1600×900`): Website hero banners, pitch covers, store feature headers. Use asymmetric left/right split (focal subject on one third, headline + CTA on the opposite clean negative space).

## 3. Focal hierarchy & visual restraint

1. **One hero subject, one primary headline, at most one supporting line.** Never cram 4 competing visual blocks onto a single poster.
2. **Enforce real visual contrast (figure vs. ground):**
   - Place typography only over calm negative space, an intentional dark/light scrim, or a dedicated typographic band—never floating raw text directly over busy textured illustrations.
   - Maintain clear scale separation: hero title ≥ 2.5× subtitle size; limit to 2 font families and 3 palette roles (dominant ground, secondary surface, 1 high-contrast accent).
3. **Typography accuracy on generated raster images:**
   - Keep generated in-image text ultra-short (brand name or 2–6 words max).
   - If the poster requires long Chinese paragraphs, bulleted specs, pricing tables, or pixel-exact CJK legibility, either generate clean art-only imagery and composite crisp typography via HTML/SVG export, or verify every single glyph visually before delivery—never ship garbled or hallucinated characters.

## 4. Visual verification checklist

Before delivering any poster:
- Confirm exact requested aspect ratio and orientation.
- Inspect every edge for awkward subject cropping or clipped text.
- Verify brand colors, logo/name spelling, and visual tone match any referenced game, website, or brand brief.
- Reject generic stock-collage aesthetics, neon-purple-on-black defaults, and unreadable low-contrast text.
