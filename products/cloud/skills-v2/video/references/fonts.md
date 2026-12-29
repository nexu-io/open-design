# Font selection and `@font-face` rules

Use this guide when selecting a face for a motion project and existing brand, template, or reference resources leave the choice open. Preserve accepted identity and actual reference lettering. Editorial pairing or mood suggestions are starting points, not a claim of improved design quality.

## Choose by script, role, and actual availability

1. Filter candidate families by the actual languages, scripts, and reading roles in the brief—Simplified/Traditional Chinese, Japanese, Korean, Arabic/Persian, Devanagari, or Latin—before looking at style. Start with fonts already bundled in the selected template or project, verified webfonts supported by the cloud motion runtime, or deliberate OS/system stacks.
2. Evaluate every candidate on brand fit (construction traits, suitable conditions, mismatch risks), readability (reading role, phone-size risks, tracking/weight adjustments), weight/style coverage (real weights vs. synthesized bold/italic), and licensing. One well-chosen family may cover every role in a short film; pairings are neither required combinations, automatic fallback chains, nor permission to replace a prescribed brand face. Editorial suitability is not a measured legibility score or a substitute for the [phone-size review](typography.md#compose-with-the-real-words).
3. **Script-sensitive checks:** Always set explicit `lang` (for example `ja`, `zh-Hans`, `zh-Hant`, `ar`, or `hi`) and `direction` (`ltr`, `rtl`, or `auto`) on affected containers. Use `rtl` for Arabic/Persian and inspect cursive joining, punctuation placement, and mixed-script order. Japanese or Traditional Han coverage does not establish Simplified Chinese regional glyph fidelity—pick a language-specific CJK face deliberately when rendering Simplified Chinese copy on a Latin template.

## Compare candidate faces with actual copy

For a consequential open choice or a complaint about font character, test a small shortlist on a representative actual phrase from the affected role—including real numerals, punctuation, and mixed-script runs—inside a project preview or diagnostic render.

- Keep authored `fontSize`, weight, container width, `lineHeight`, and `letterSpacing` identical across candidates, scaled to the intended display width (for example 360 CSS px wide for phone-led video).
- List `font-family` in the intended fallback order, placing the Latin face before its CJK partner when tuning mixed Latin/CJK lockups so weight, baseline, and density can be evaluated together.
- Verify that the declared faces actually load and cover the target codepoints before judging aesthetic character; font loading status alone does not prove shaping, absence of silent fallback, or reading comfort. Retain uncertainty about glyph substitution when rendered-font inspection is unavailable, record the visible distinction that resolved the choice in working notes, and validate the final treatment inside the actual frame and playback window per [Typography](typography.md).

## Use the normal project write boundary

Cloud motion projects live in the cloud workspace and are updated through the host's revision-protected motion file-write capability (`projectId`, `requestId`, `expectedRevision`, `expectedVersionId`)—never bypass project revision locks or assume unuploaded local font paths will resolve during cloud rendering.

Every family named in a composition's `font-family` needs an `@font-face` declaration unless the motion font check resolves it automatically; otherwise preview and export stop with `font_family_without_font_face`. OS-bundled faces with no downloadable file—such as `PingFang SC`, `Hiragino Sans GB`, or `Microsoft YaHei` in Brand Kit `tokens.css` stacks—must be declared explicitly with `@font-face { font-family: 'PingFang SC'; src: local('PingFang SC'); }` (using the exact family name referenced in CSS); fix any generator that omits this at the source rather than hand-patching only one copy.

Read the project's latest `revision` and `currentVersionId`, then save the required `@font-face` declarations and text styling through revision-protected motion file writes. Keep relative font URLs aligned with the stylesheet's folder depth (for example adjusting paths when authoring a CSS file inside a nested directory), and run the host's motion `lint` verification before previewing or exporting to catch missing `@font-face` rules early.

If the brief requires a custom or proprietary font binary that cannot be provided or loaded through the active host's supported project boundary, choose a suitable available alternative or report the missing font dependency honestly—never fabricate local paths or claim an unavailable face was applied. Prefer full script coverage rather than single-sentence subsets whenever subsequent copy editing is expected, retain applicable font license notices for bundled fonts, and follow [Typography](typography.md) for real-copy, mixed-language, and rendered-face checks. Technical readiness does not establish aesthetic acceptance.
