# Provider artwork

Provider marks identify their respective services. They do not indicate an
active connection, paid entitlement, endorsement or affiliation. Custom
connections retain their own initials and never inherit a logo from their name.

Most SVGs are unmodified assets from [Lobe Icons](https://github.com/lobehub/lobe-icons),
commit `55746b0b082258211121c70bd26e6878fd3bd292`, under the
[MIT license](lobe-icons-LICENSE.txt).

The `cherry-*.svg` files are rendered SVG artwork from the independently
MIT-licensed [Cherry Studio UI package](https://github.com/CherryHQ/cherry-studio/tree/d7e53eaf196dc86343c20779f86a0f90f6f8d498/packages/ui),
commit `d7e53eaf196dc86343c20779f86a0f90f6f8d498`. Its complete
[MIT license](cherry-ui-LICENSE.txt) accompanies these files. The React wrappers
were converted to static SVG; generated element IDs are scoped within each file.
Their original paths, embedded images and colors are preserved.

[sources.json](sources.json) records each upstream source path and revision.
`codex-mark.svg` reuses the color glyph from `codex-color.svg` with its white tile removed.
`xiaomi-mark.svg` uses the orange MI mark from the [Xiaomi Global](https://www.mi.com/global/)
header to identify MiMo in compact model pickers. It preserves the original paths and
colors, omits the animated home glyph and fits the mark in the shared avatar inset.
`opendesign.svg` extracts the existing editor mark from `../opendesign-dark.svg`
without altering its geometry; see the existing [logo provenance](../opendesign-logo-SOURCE.md).
The TokenHub preset uses a generic cloud symbol because this asset collection
has no verified mark for that service. All artwork is served locally; the UI
never fetches provider logos from third-party hosts.

Brand colors belong to the artwork. The surrounding icon tile, its spacing and
the application shell use the shared design-system tokens in both themes.

The ByteDance, Alibaba, Google, Nano Banana, FLUX, Suno and ElevenLabs marks
reuse the glyphs in the repository's model badges. The original paths and
colors come from Lobe Icons static SVG package 1.102.0 under the included MIT
license. The corresponding badge for each glyph is listed in `sources.json`.

Local Agent artwork additions (Kimi, Cursor, Kiro, Kilo, Hermes, Devin, Antigravity, Amp, CodeBuddy, Qoder, Trae, Cline and Pi) come from the MIT-licensed [Lobe Icons static SVG collection](https://github.com/lobehub/lobe-icons/tree/master/packages/static-svg/icons), retrieved 2026-11-15. The existing Lobe Icons license applies. Agents without published artwork use a neutral letter mark rather than a different brand.

Model mark added 2026-12-07: the Sand AI mark (`models/sandai.svg`, used for MAGI-2) is the unmodified site icon published at https://sand.ai/migrated/assets/svg/favicon.svg; it identifies the model vendor and implies no endorsement.

Model mark added 2026-12-10: the HappyWan mark (`models/happywan.svg`, used for Happywan / Happywan Lite) is the unmodified site icon published at https://www.happywan.com/icon.svg; it identifies the model brand and implies no endorsement.

`claude-color.svg` is the Claude mark from the MIT-licensed Lobe Icons static
SVG package 1.102.0. It identifies Claude models and Claude Desktop separately from Claude Code.

The ChatGLM, Hunyuan and Muse model marks in `models/` are unmodified SVGs from
[Lobe Icons](https://github.com/lobehub/lobe-icons) static SVG package 1.107.0
under the included [MIT license](lobe-icons-LICENSE.txt).
