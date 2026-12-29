# External product marks

The inline vector marks in `react/ExternalProductMarks.tsx` are adapted from the official first-party OpenDesign satellite product brand assets:

- **Nano Banana 3** (`NanoBananaMark`): path geometry from `https://banana3.live/brand/nano-banana-3.svg`, retrieved December 9, 2026. The original `64×64` view box, banana silhouette, and `3` numeral are preserved; hard-coded `color(srgb ...)` fills are replaced with paired light/dark `--motion-nav-banana-mark-*` design-system tokens and a subtle hairline border for light/dark header legibility.
- **HappyWan** (`HappyWanMark`): path geometry from `https://happywan4.live/brand/happywan.svg`, retrieved December 9, 2026. The original `160×160` view box and folded monogram paths are preserved; redundant stacked duplicate paths are removed, and fills/border strokes consume paired `--motion-nav-happywan-mark-*` design-system tokens.

These marks belong to OpenDesign's sister product sites (`banana3.live` and `happywan4.live`). Studio uses the full-color marks for external navigation links. The workspace sidebar uses the same silhouettes in `currentColor` without background tiles or borders to identify the two featured models.
