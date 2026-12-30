---
name: ai-anime-comic-drama
description: "Anime motion drama and knowledge comic creator pairing character-locked multi-panel layouts and cel-shaded styles with optional 2.5D animated video scenes."
---

# AI Anime Drama & Knowledge Comic Strip

For advice, storyboards, panel outlines, or prompt rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings, and quantity (via `dryRun: true` where supported), show the itemized total, and wait for explicit user approval. If a quote is unavailable, stop before spending. Requote and confirm any changes to the approved scope.

## 1. User Input Slots (1–3 Items)

- **Source material (required)**: A topic/article to explain, story beat, or existing comic/OC reference art.
- **Format & aspect (optional)**: Static **Knowledge / Narrative Comic** (`3:4` portrait, `4:3` landscape, `webtoon` scroll, or `four-panel` 起承转合) OR **2.5D Anime Motion Drama** (`9:16` vertical or `16:9` widescreen).
- **Art style & tone (optional)**: Auto-selected from content signals below when omitted.

## 2. Style, Tone & Layout Selection Matrix

| Content Signal | Art Style | Tone | Layout & Visual Hook |
| --- | --- | --- | --- |
| Tutorial, AI/tech, science | `manga` | `neutral` | `webtoon` or `dense`; visual metaphors & gadget reveals, no talking heads |
| Biography, history, mentor | `ligne-claire` | `warm` | `standard` (3–5 panels/page); crisp outlines, flat editorial color |
| Wuxia, xianxia, guofeng | `ink-brush` | `action` | `splash` + diagonals; ink wash, qi trails, crimson/gold accents |
| Romance, school, drama | `manga` | `romantic` | `standard`; expressive eyes, atmospheric depth, emotional pauses |
| Insight, fable, joke | `minimalist` | `neutral` | `four-panel` (起-承-转-合); high-contrast ink + one spot color |
| Coaching, personal story | `chalk` or `manga` | `warm` | `mixed`; recurring symbolic motif + balanced dialogue and action |

### Panel Craft & 2.5D Motion Rules

1. **Character Sheet First**: Lock a recurring character reference sheet (silhouette, hair, eyes, wardrobe, palette swatches) before rendering pages or episode shots.
2. **Visual Metaphors**: Turn abstract ideas into physical imagery (data as luminous conduits, breakthroughs as shattering barriers) instead of static lecturing panels.
3. **Text Hierarchy**: Separate oval speech bubbles (dialogue), rectangular narrator boxes (brief context), and edge caption bars (time/place); keep every bubble concise.
4. **No Bitmap Text Patching**: Never paint over garbled raster text with pixel hacks. Regenerate from a corrected prompt, or render textless art and layer editable text in Design/Motion Studio.
5. **Anti-Photorealism 2.5D Motion Lock**: Upscale detailed hero close-ups before video generation so ink edges stay sharp; anchor every motion prompt to preserve crisp 2D cel-shaded anime linework with **zero photorealistic 3D morphing**. Drive motion via hair/cloak wind, ember/petal parallax, and one clean camera move (dolly-in or orbit).

## 3. OpenDesign Kernel v2 Workflow

1. **Discover & Analyze**: Call `opendesign_project_read` and `opendesign_discover(target="models")` to select live `available: true` image, upscale, video, and voice models. Import user references via `opendesign_asset_write` (marking identity, style, or palette role).
2. **Storyboard & Cast Bible (Zero Spend)**: Deliver style/tone/layout choice, character sheet specs, and page/panel breakdown (`Cover + Page/Shot # | Layout | Composition | Visual Metaphor | Bubble Copy | Hook`). Save prompt specs in the workspace project and wait for sign-off.
3. **Stage & Live Quote (Zero Spend)**:
   - **Static Comic Track**: Prepare the character-sheet and page-generation parameters (`opendesign_discover` for live models) and obtain a live `dryRun: true` quote via `opendesign_capability_run` (or current model rates) covering the sheet plus planned pages, without triggering paid generation yet.
   - **2.5D Motion Track**: Author the idle TV canvas DAG via `opendesign_studio_action(studio="tv", action="canvas_author")`: script -> character sheet -> hero panels -> optional upscale + 2.5D motion video -> voiceover/SFX/BGM -> editor. Validate with `opendesign_verify`, then obtain the live TV `quoteId` via `opendesign_studio_action(studio="tv", action="stage_produce", params={ dryRun: true, ... })`.
   - Show the itemized total and wait for explicit user approval before spending.
4. **Render, Inspect & Present (After Approval)**: Only after explicit approval, run `opendesign_capability_run` for the character sheet first and then reference-locked pages (Static Track), or execute `opendesign_studio_action(studio="tv", action="stage_produce")` using the approved TV `quoteId` (2.5D Motion Track). Track jobs via `opendesign_job_read`, inspect identity/linework/text via `opendesign_asset_read`, surgically requote and regenerate only flawed panels/shots, and deliver via `opendesign_present`.

## 4. Guardrails & QA Checklist

- [ ] Recurring cast preserves exact hair, eyes, wardrobe, and palette across all panels.
- [ ] Panels alternate shot scale cleanly; zero repetitive talking-head grids.
- [ ] Bubble text is crisp and concise (or cleanly layered as editable text over textless art).
- [ ] 2.5D animated cuts hold crisp 2D cel-shaded ink lines with zero photorealistic drift.
- [ ] Live quote explicitly approved before generating character sheets, pages, or motion clips.
