import { MOTION_ICON_GLYPHS } from './motionIconPaths.generated';
import { renderGlyphNodes } from './renderGlyphNodes';
import { REMIX_ICON_PATHS, RI_QUESTION_LINE } from './remixIconPaths.generated';

export { renderGlyphNodes } from './renderGlyphNodes';

/**
 * Renders a precompiled design-system vector glyph inline without runtime XML parsing
 * or external `<use>` fetches, preserving visibility in offline and native-dialog contexts.
 */
export function IconGlyph({ id }: { id: string }) {
  if (id.startsWith('ri-')) {
    return renderGlyphNodes(REMIX_ICON_PATHS[id.slice(3)] ?? RI_QUESTION_LINE);
  }
  const name = id.startsWith('icon-') ? id.slice(5) : id;
  if (Object.hasOwn(MOTION_ICON_GLYPHS, name)) return renderGlyphNodes(MOTION_ICON_GLYPHS[name]);
  return <path d={RI_QUESTION_LINE} />;
}
