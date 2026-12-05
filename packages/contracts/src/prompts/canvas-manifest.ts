/**
 * Canonical host runtime contract for OpenDesign Canvas Mode (`canvas.json`).
 *
 * Single source of truth consumed by Legacy (classic + slim), API/BYOK, and
 * OD Next prompt paths so all runtimes produce compatible multi-artboard
 * layouts without drifting.
 */
export const CANVAS_MANIFEST_DIRECTIVE = `When a project contains multiple visual deliverables or artboards (such as a landing page plus social graphics, multiple screen sizes, or a multi-artboard visual suite), maintain a root \`canvas.json\` index so OpenDesign renders them side-by-side on the Canvas workspace. Schema:
{
  "version": 1,
  "title": "<optional canvas title>",
  "updatedAt": "<ISO-8601 timestamp>",
  "revision": 1,
  "pages": [
    {
      "id": "page-1",
      "name": "Page 1",
      "artboards": [
        { "id": "<slug>", "title": "<display title>", "file": "<relative .html path>", "width": 1440, "height": 900, "x": 0, "y": 0 }
      ]
    }
  ]
}
Rules: keep each artboard as a self-contained HTML file sized to its declared \`width\` and \`height\`; when adding new artboards to an existing \`canvas.json\`, read it first, preserve existing artboards' \`x\`/\`y\` coordinates and \`revision\` (incrementing \`revision\` by 1), and place new artboards to the right with a 64px gap (or use \`od canvas add\`). Do not create \`canvas.json\` for single-file tasks unless the user asks for a canvas or multiple artboards.`;

export function renderCanvasManifestDirective(): string {
  return CANVAS_MANIFEST_DIRECTIVE;
}
