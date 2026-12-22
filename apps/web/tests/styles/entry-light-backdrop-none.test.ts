// Regression spec: the light-theme Home content card must keep the unprefixed
// `backdrop-filter: none` declaration in source, and it must come AFTER the
// `-webkit-backdrop-filter: none` one.
//
// The production CSS minifier collapses duplicate declarations by keeping the
// last one. With the reverse order it dropped `backdrop-filter: none` and left
// only `-webkit-backdrop-filter: none`, which Chromium ignores — so
// entry-layout.css's `backdrop-filter: var(--material-thin-backdrop)` stayed
// active on the opaque #fcfaf9 card. Any continuous animation on or above the
// card then forced a full-pane backdrop blur re-composite every frame.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const entryShellCss = readFileSync(
  new URL('../../src/components/EntryShell.module.css', import.meta.url),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

/** Declaration bodies of every `.memberFrame :global(.entry-main--scroll)`
 *  rule (the explicit light-theme override and its prefers-color-scheme twin). */
function lightContentCardBlocks(css: string): string[] {
  const blocks: string[] = [];
  const rulePattern = /([^{}]+)\{([^}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = rulePattern.exec(css)) !== null) {
    const prelude = (match[1] ?? '').trim();
    if (!/\.memberFrame\s+:global\(\.entry-main--scroll\)$/.test(prelude)) continue;
    blocks.push(match[2] ?? '');
  }
  return blocks;
}

describe('light-theme Home content card backdrop-filter (EntryShell.module.css)', () => {
  it('keeps both declarations with unprefixed backdrop-filter last', () => {
    const blocks = lightContentCardBlocks(entryShellCss);
    expect(blocks.length).toBeGreaterThanOrEqual(2);

    for (const block of blocks) {
      const prefixedMatch = /-webkit-backdrop-filter:\s*none/.exec(block);
      const unprefixedMatch = /(?<!-webkit-)backdrop-filter:\s*none/.exec(block);
      expect(prefixedMatch, 'missing -webkit-backdrop-filter: none').not.toBeNull();
      expect(unprefixedMatch, 'missing unprefixed backdrop-filter: none').not.toBeNull();
      expect(
        unprefixedMatch!.index,
        'unprefixed backdrop-filter: none must come after the -webkit- declaration so minification preserves it',
      ).toBeGreaterThan(prefixedMatch!.index);
    }
  });
});
