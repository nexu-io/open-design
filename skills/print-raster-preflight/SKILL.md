---
name: print-raster-preflight
en_name: Print Raster Preflight
zh_name: 印刷位图预检
description: |
  Check the effective resolution of raster artwork at its final physical print size, calculate minimum pixel dimensions with printer-specified bleed, and flag scale, aspect-ratio, and missing-specification problems before requesting a production proof.
triggers:
  - 'print preflight'
  - 'effective print PPI'
  - 'print bleed and pixel dimensions'
  - 'large-format artwork resolution'
od:
  mode: utility
  surface: web
  category: documents
  example_prompt: 'Check whether a 4000 × 6000 px image is sufficient for a 2 × 3 m banner at the printer-specified 50 PPI.'
---

# Print Raster Preflight

Use this workflow before exporting a raster-based flyer, poster, banner or sign. It is a measurement audit, not a certified PDF/X preflight or a replacement for the print supplier's proof. Do not alter the supplied artwork unless requested.

## 1. Establish production dimensions

- Ask for final trim width and height with units, the intended image placement dimensions, and the required minimum effective PPI from the printer. For scaled artwork, ask for the scale (for example, 1:10 means one unit in the working file equals ten at final size).
- Ask whether bleed is required and on which edges. Do not silently assume 3 mm or 300 PPI: large-format print requirements vary by supplier, substrate and viewing distance.
- Ask for the actual source image pixel width and height. Read it from the original asset when possible; do not infer it from a preview, screenshot or PPI metadata. For cropped artwork, use the source pixels that remain visible and their corresponding final printed size. If unknown, mark effective PPI as unverified.
- Distinguish trim, bleed, and finishing allowance (such as a folded edge or overlap). Do not treat finishing allowance as bleed unless the supplier specifies it.

## 2. Compute at final output size

Convert all lengths to millimetres first (1 cm = 10 mm; 1 m = 1000 mm; 1 inch = 25.4 mm). Reject zero, negative or non-finite dimensions and PPI; do not guess missing units. Apply the enlargement factor to working-file physical dimensions, not to image pixel counts. Bleed values must also be confirmed in final-output units.

- Full-bleed width = trim width + left bleed + right bleed; height = trim height + top bleed + bottom bleed.
- Required pixel dimensions = ceil(final covered width in mm × target PPI / 25.4), and the same calculation for height. Use full-bleed dimensions only for images intended to fill that area. Round up to whole pixels, not down.
- Effective horizontal PPI = actual visible source width in pixels × 25.4 / final placed width in mm. Effective vertical PPI uses the corresponding heights. Report both and compare the lower value with the printer's target using unrounded values.
- Compare source and placement aspect ratios. If they differ and no crop/fit policy has been chosen, flag it; never silently stretch or assume the source's full pixel dimensions survive cropping.

A resolution metadata change alone cannot create image detail. Upsampling may increase pixel dimensions but does not recover original detail; label any resampling clearly. Vector artwork is not inherently PPI-limited, but its embedded raster effects and images still need individual checks.

## 3. Return an actionable preflight report

Give a compact table with trim and full-bleed sizes, image placement size, pixel dimensions, required pixels, effective horizontal/vertical PPI, and the supplied target. Mark each measurable check as meets target, below target, or not verified, and state which production specs came from the user or printer. Report unknowns separately; a missing spec is never a pass.

For a below-target result, show the largest physical placement that would meet the target at native resolution (pixels × 25.4 / target PPI on each axis), and suggest a higher-resolution original or a printer-approved lower target if appropriate. Do not automatically change the user's dimensions or asset.

Before calling any file print-ready, ask the supplier to confirm its colour profile, bleed and finishing rules, proof, and required output standard. Do not claim CMYK/ICC conversion, embedded fonts, correct PDF trim/bleed boxes, PDF/X compliance, or spot-colour separation without actually inspecting a suitable file with tools that verify those properties. An HTML preview is not evidence of press readiness.

## Numerical acceptance examples

- 100 × 150 mm trim, 3 mm bleed on all edges, 300 PPI target: full-bleed dimensions are 106 × 156 mm; an image covering them requires at least 1252 × 1843 pixels.
- A 4000 × 6000 px image placed at final size 2000 × 3000 mm has 50.8 PPI on both axes. It meets a supplied 50 PPI target, not a 100 PPI target. At 1:10 working scale, a 200 × 300 mm placement shows 508 PPI in the working file; the final output still has 50.8 PPI.
- A 3000 × 2000 px source placed in a 100 × 100 mm square with an unspecified crop must be flagged for aspect-ratio review; do not report a definitive pass before the visible source size and placement are known.
- If the source pixel count or the printer's target is missing, report the relevant check as not verified instead of inventing values.
