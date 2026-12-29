# Export and Scoped Iteration

## Exporting deck deliverables (`.pptx`, `.pdf`, `.png`)

Generate export files only when the user explicitly asks for them. Never claim an exported file exists unless it has actually been written and verified.

- Write requested export deliverables under `/workspace/exports/` using clear, path-safe filenames (preserving valid Unicode characters such as Chinese, Japanese, or Korean titles while stripping path-unsafe characters).
- If an export format cannot be generated cleanly in the current sandbox (for example, when a required converter library is unavailable), explain the exact limitation honestly and present the verified HTML deck as partial source delivery rather than claiming the export succeeded.

| Format | Output | Notes |
| --- | --- | --- |
| `pptx` | PowerPoint `.pptx` in `/workspace/exports/` | Built at 16:9 (`1920×1080` aspect) from the deck slides with speaker notes attached |
| `pdf` | Multi-page `1920×1080` PDF in `/workspace/exports/` | Rendered via headless Chromium with one slide per page and zero clipping |
| `png` | Rendered `1920×1080` slide PNG(s) in `/workspace/exports/` | Captured via headless Chromium at full slide resolution |
| `html` | Standalone single `.html` file in `/workspace/exports/` | Optional portable snapshot with local styles, scripts, and images inlined when requested |

## Verifying exported deliverables

Before sharing an exported file:

- **`.pptx` verification:** Confirm exact 16:9 slide dimensions, exact slide count matching the HTML deck's `.slide` elements, non-empty rendered slides without clipped or overlapping text, and speaker-notes coverage matching the deck's `#speaker-notes` JSON array or `<aside class="notes">` elements.
- **`.pdf` / `.png` verification:** Confirm expected page/image count, non-zero file size, 16:9 framing, crisp typography, and loaded imagery with no broken elements.

## In-place iteration and preview annotations

- For follow-up edits (theme swaps, slide additions or removals, copy revisions, or turn-attached preview comments), edit the existing mounted deck project (`/workspace/projects/<projectId>/`) in place — never create a duplicate project.
- Scope edits strictly to the requested or annotated slides; preserve untouched slides, shared palette/typography tokens, relative `./assets/` paths, and the `od:slide` / `od:deck-ready` deck protocol handlers.
- After editing, serve the mounted deck over local HTTP and re-verify affected slides at `1920×1080` in headless Chromium (checking overflow, broken images, contrast, console errors, and speaker notes).
- If the user also requested an updated `.pptx`, `.pdf`, or `.png`, regenerate and re-verify the file in `/workspace/exports/` before presenting the updated artifact and summarizing which feedback points were addressed.
