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
    'motion:\n  duration:\n    base: 200',
    'zIndex:\n  base: 100',
    'spacing:\n  base: 160',
    'typography:\n  text: "400"',
    'motion.duration.base: 200',
    'text-primary: 112233',
    'primary-foreground: "112233"',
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

  it('reads nested palette aliases and hyphenated custom palette keys', () => {
    expect(palette(`---
colors:
  text-primary: 112233
  base: F0F0F0
  accent: 2675EB
---
# Demo`)).toMatchObject({
      background: '#f0f0f0',
      foreground: '#112233',
      accent: '#2675eb',
    });
  });

  it('preserves explicit color fields and prefixed custom colors outside palettes', () => {
    expect(palette(`---
components:
  button:
    backgroundColor: F0F0F0
text-primary: "#112233"
custom-accent: "#2675EB"
---
# Demo`)).toMatchObject({
      background: '#f0f0f0',
      foreground: '#112233',
      accent: '#2675eb',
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
