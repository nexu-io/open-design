import { describe, expect, it } from 'vitest';
import { buildInlineScriptTag } from '../../src/lib/inline-script-tag';

const DATA_URL = /^<script src="data:text\/javascript;charset=utf-8;base64,([^"]*)"([^>]*)><\/script>$/;

function decodeDataUrlScript(tag: string): { js: string; attrs: string } | null {
  const match = tag.match(DATA_URL);
  if (!match) return null;
  const bytes = Uint8Array.from(atob(match[1] ?? ''), (char) => char.charCodeAt(0));
  return { js: new TextDecoder().decode(bytes), attrs: match[2] ?? '' };
}

describe('buildInlineScriptTag', () => {
  it.each([
    'defer',
    'defer=""',
    'DEFER type="text/javascript"',
    'defer type=application/javascript',
    'defer type="text/javascript; charset=utf-8"',
    'defer data-note=" type=module"',
    'defer data-note=" async "',
  ])('keeps a classic script deferred: %s', (attrs) => {
    const js = 'document.title = "é ✓ </script>";';
    const tag = buildInlineScriptTag(`<script src="app.js" ${attrs}></script>`, js);
    expect(decodeDataUrlScript(tag)).toEqual({ js, attrs: ` ${attrs}` });
  });

  it.each([
    '',
    ' async',
    ' defer async',
    ' defer type="module"',
    ' defer type="text/babel"',
    ' data-note=" defer "',
  ])('inlines the script text otherwise:%s', (attrs) => {
    expect(buildInlineScriptTag(`<script src="app.js"${attrs}></script>`, 'run("</script>");'))
      .toBe(`<script${attrs}>\nrun("<\\/script>");\n</script>`);
  });

  it('adds extra attributes to both forms', () => {
    const extra = ' data-od-inline-asset="app.js"';
    expect(buildInlineScriptTag('<script src="app.js"></script>', 'a()', extra))
      .toBe(`<script${extra}>\na()\n</script>`);
    expect(decodeDataUrlScript(buildInlineScriptTag('<script defer src="app.js"></script>', 'a()', extra)))
      .toEqual({ js: 'a()', attrs: ` defer${extra}` });
  });
});
