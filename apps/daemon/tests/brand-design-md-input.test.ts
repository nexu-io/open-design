import { assert, describe, expect, it } from 'vitest';

import { brandFromDesignMd } from '../src/brands/design-md-input.js';

function palette(markdown: string) {
  const brand = brandFromDesignMd({ markdown, sourceUrl: 'designmd://demo' });
  assert.isNotNull(brand);
  return Object.fromEntries(brand.colors.map(({ role, hex }) => [role, hex]));
}

describe('DESIGN.md brand colors', () => {
  it.each([
    'name: Space',
    'name: Ace',
    'description: A calm interface',
    'typography:\n  body:\n    fontWeight: "400"',
    'colors:\n  accent: "Deep Space"',
  ])('keeps the default palette when there is no hex color (%s)', (metadata) => {
    expect(palette(`---\n${metadata}\n---\n# Demo`)).toEqual(palette('# Demo'));
  });

  it('preserves bare hex values in color aliases and dotted palette keys', () => {
    expect(palette('---\nbg: F0F0F0\nink: 112233\ncolors.ocean: 3466EE\n---\n# Demo')).toMatchObject({
      background: '#f0f0f0',
      foreground: '#112233',
      accent: '#3466ee',
    });
  });

  it('reads bare color tokens, embedded hex literals and Markdown swatches together', () => {
    expect(palette(`---
colors:
  background: EEE
  foreground: "1A1C1E"
  accent: "Brand blue (#2675EB)"
---
# Demo
- Border: #DDEEFF`)).toMatchObject({
      background: '#eeeeee',
      foreground: '#1a1c1e',
      accent: '#2675eb',
      border: '#ddeeff',
    });
  });
});
