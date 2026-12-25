// Pencil `.pen` decoder + import-snapshot tests (#9865).
//
// `.pen` is plain JSON (schema: https://docs.pen.dev/for-developers/the-pen-format).
// The fixtures below are hand-written documents in that schema, so every
// mapping rule (pages, parent-relative positions, variables and themes,
// component refs and overrides, unknown node types) runs deterministically.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FigmaApiNode } from '../src/plugins/atoms/figma-extract.js';
import { decodePenFile, isPenDocument } from '../src/figma/pen-decode.js';
import { importPenFromBytes } from '../src/figma/figma-import.js';

const encode = (doc: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(doc));

function find(node: FigmaApiNode | null | undefined, id: string): FigmaApiNode | undefined {
  if (!node) return undefined;
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const hit = find(child, id);
    if (hit) return hit;
  }
  return undefined;
}

const SAMPLE_DOC = {
  version: '2.28',
  themes: { mode: ['light', 'dark'] },
  variables: {
    'color.primary': { type: 'color', value: '#3366FF' },
    'color.surface': {
      type: 'color',
      value: [
        { value: '#FFFFFF' },
        { value: '#101010', theme: { mode: 'dark' } },
      ],
    },
    'radius.card': { type: 'number', value: 12 },
    'copy.cta': { type: 'string', value: 'Pay now' },
  },
  children: [
    {
      type: 'page',
      id: 'page1',
      name: 'Checkout',
      children: [
        {
          type: 'frame',
          id: 'screen',
          name: 'Checkout screen',
          x: 100,
          y: 50,
          width: 375,
          height: 812,
          layout: 'none',
          fill: '$color.surface',
          children: [
            {
              type: 'rectangle',
              id: 'card',
              name: 'Card',
              x: 16,
              y: 24,
              width: 343,
              height: 'fit_content(200)',
              cornerRadius: '$radius.card',
              fill: { type: 'color', color: '#FFFFFF80' },
              stroke: '#E5E7EB',
            },
            {
              type: 'text',
              id: 'title',
              name: 'Title',
              x: 16,
              y: 240,
              content: 'يراجع الطلب',
              fontFamily: 'Noto Sans Arabic',
              fontWeight: '700',
              fill: '$color.primary',
            },
            { type: 'ellipse', id: 'hidden-dot', x: 0, y: 0, width: 8, height: 8, enabled: false },
          ],
        },
        {
          type: 'frame',
          id: 'dark-screen',
          name: 'Dark screen',
          x: 600,
          y: 50,
          width: 375,
          height: 812,
          theme: { mode: 'dark' },
          fill: '$color.surface',
        },
      ],
    },
  ],
};

let cwd = '';
beforeEach(async () => {
  cwd = await mkdtemp(path.join(os.tmpdir(), 'od-pen-import-'));
});
afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

describe('isPenDocument', () => {
  it('recognises .pen by name or by a JSON body, and never claims a .fig', () => {
    expect(isPenDocument(encode({ children: [] }), 'design.fig')).toBe(true);
    expect(isPenDocument(new TextEncoder().encode('  \n{"children":[]}'), 'upload')).toBe(true);
    expect(isPenDocument(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), 'kit.pen')).toBe(true);
    expect(isPenDocument(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), 'kit.fig')).toBe(false);
    expect(isPenDocument(new TextEncoder().encode('fig-kiwi\u0000'), 'kit.fig')).toBe(false);
  });
});

describe('decodePenFile — scene tree', () => {
  it('maps pages to canvases and composes parent-relative positions into absolute boxes', () => {
    const result = decodePenFile(encode(SAMPLE_DOC));

    expect(result.decoded).toBe(true);
    expect(result.document?.type).toBe('DOCUMENT');
    const page = result.document?.children?.[0];
    expect(page).toMatchObject({ id: 'page1', type: 'CANVAS', name: 'Checkout' });

    expect(find(result.document, 'screen')?.absoluteBoundingBox).toEqual({ x: 100, y: 50, width: 375, height: 812 });
    // card sits at (16,24) inside the screen at (100,50), and fit_content(200) uses its fallback.
    expect(find(result.document, 'card')?.absoluteBoundingBox).toEqual({ x: 116, y: 74, width: 343, height: 200 });
    expect(find(result.document, 'card')?.type).toBe('RECTANGLE');
  });

  it('wraps a pre-2.28 document whose children are nodes rather than pages in one canvas', () => {
    const result = decodePenFile(encode({
      version: '2.25',
      children: [{ type: 'frame', id: 'f', name: 'Home', x: 0, y: 0, width: 10, height: 10 }],
    }));
    const canvas = result.document?.children?.[0];
    expect(result.document?.children).toHaveLength(1);
    expect(canvas?.type).toBe('CANVAS');
    expect(canvas?.children?.[0]).toMatchObject({ id: 'f', type: 'FRAME' });
  });

  it('turns text into TEXT nodes and records fonts', () => {
    const result = decodePenFile(encode(SAMPLE_DOC));
    expect(find(result.document, 'title')).toMatchObject({ type: 'TEXT', characters: 'يراجع الطلب' });
    expect(result.fonts).toEqual([{ family: 'Noto Sans Arabic', styles: ['700'] }]);
  });

  it('keeps disabled nodes but marks them invisible', () => {
    const result = decodePenFile(encode(SAMPLE_DOC));
    expect(find(result.document, 'hidden-dot')?.visible).toBe(false);
  });

  it('keeps unknown node types instead of failing the import, and reports them', () => {
    const result = decodePenFile(encode({
      children: [{ type: 'hologram', id: 'h1', name: 'Future node', x: 1, y: 2, width: 3, height: 4 }],
    }));
    expect(find(result.document, 'h1')).toMatchObject({ type: 'HOLOGRAM', name: 'Future node' });
    expect(result.unsupportedNodes).toContainEqual({ id: 'h1', type: 'hologram', reason: 'unknown .pen node type' });
  });

  it('leaves the box off children placed by flex layout, whose x/y the format ignores', () => {
    const result = decodePenFile(encode({
      children: [{
        type: 'frame', id: 'row', x: 0, y: 0, width: 200, height: 40, layout: 'horizontal',
        children: [{ type: 'rectangle', id: 'chip', x: 99, y: 99, width: 20, height: 20 }],
      }],
    }));
    expect(find(result.document, 'chip')?.absoluteBoundingBox).toBeUndefined();
  });
});

describe('decodePenFile — variables', () => {
  it('resolves $variables against the default theme and a subtree theme', () => {
    const result = decodePenFile(encode(SAMPLE_DOC));
    const solid = (id: string) => find(result.document, id)?.fills?.[0];

    expect(solid('screen')).toMatchObject({ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 } });
    expect(solid('dark-screen')?.color).toMatchObject({ r: 16 / 255, g: 16 / 255, b: 16 / 255 });
    expect(solid('title')?.color).toMatchObject({ r: 0x33 / 255, g: 0x66 / 255, b: 1 });
    expect(find(result.document, 'card')?.cornerRadius).toBe(12);
    // #RRGGBBAA keeps its alpha.
    expect(solid('card')?.color?.a).toBeCloseTo(0x80 / 255);
  });

  it('lists every variable with its default-theme value and per-theme values', () => {
    const result = decodePenFile(encode(SAMPLE_DOC));
    expect(result.variables).toEqual([
      { name: 'color.primary', type: 'color', value: '#3366FF' },
      {
        name: 'color.surface',
        type: 'color',
        value: '#FFFFFF',
        themed: [{ value: '#FFFFFF' }, { value: '#101010', theme: { mode: 'dark' } }],
      },
      { name: 'copy.cta', type: 'string', value: 'Pay now' },
      { name: 'radius.card', type: 'number', value: 12 },
    ]);
  });

  it('reports a reference to an undefined variable instead of throwing', () => {
    const result = decodePenFile(encode({
      children: [{ type: 'rectangle', id: 'r', width: 1, height: 1, fill: '$color.missing' }],
    }));
    expect(find(result.document, 'r')?.fills ?? []).toEqual([]);
    expect(result.warnings).toContain('undefined variable $color.missing');
  });
});

describe('decodePenFile — components', () => {
  const COMPONENT_DOC = {
    children: [{
      type: 'page',
      id: 'p',
      children: [
        {
          type: 'frame', id: 'btn', name: 'Button', reusable: true, x: 0, y: 0, width: 120, height: 40, layout: 'none',
          fill: '#3366FF',
          children: [
            { type: 'text', id: 'label', name: 'Label', x: 10, y: 10, width: 70, height: 20, textGrowth: 'fixed-width-height', content: 'Buy' },
            { type: 'icon', id: 'glyph', name: 'Glyph', library: 'lucide', icon: 'cart', x: 90, y: 10, width: 16, height: 16 },
          ],
        },
        {
          type: 'ref', id: 'buy2', ref: 'btn', x: 0, y: 100, fill: '#00AA00',
          descendants: {
            label: { content: 'Checkout' },
            glyph: { type: 'text', id: 'glyph', content: '→' },
          },
        },
      ],
    }],
  };

  it('marks reusable nodes as components and inlines refs as instances with overrides', () => {
    const result = decodePenFile(encode(COMPONENT_DOC));

    expect(find(result.document, 'btn')?.type).toBe('COMPONENT');
    const instance = find(result.document, 'buy2');
    expect(instance).toMatchObject({ type: 'INSTANCE', componentId: 'btn', name: 'Button' });
    expect(instance?.absoluteBoundingBox).toEqual({ x: 0, y: 100, width: 120, height: 40 });
    expect(instance?.fills?.[0]?.color).toMatchObject({ r: 0, g: 0xaa / 255, b: 0 });

    // Children of the inlined definition get instance-scoped ids.
    expect(find(result.document, 'buy2/label')).toMatchObject({ type: 'TEXT', characters: 'Checkout' });
    expect(find(result.document, 'buy2/label')?.absoluteBoundingBox).toEqual({ x: 10, y: 110, width: 70, height: 20 });
    // A descendant override with a `type` replaces the node outright.
    expect(find(result.document, 'buy2/glyph')).toMatchObject({ type: 'TEXT', characters: '→' });
    // The definition itself is untouched.
    expect(find(result.document, 'label')?.characters).toBe('Buy');
    expect(find(result.document, 'glyph')).toMatchObject({ type: 'VECTOR', name: 'Glyph' });
  });

  it('resolves a ref to a variants node by its variant selection', () => {
    const result = decodePenFile(encode({
      children: [
        {
          type: 'variants', id: 'chip', reusable: { state: ['default', 'active'] },
          children: [
            { type: 'frame', id: 'chip-default', reusable: { state: 'default' }, width: 40, height: 20, fill: '#EEEEEE' },
            { type: 'frame', id: 'chip-active', reusable: { state: 'active' }, width: 40, height: 20, fill: '#3366FF' },
          ],
        },
        { type: 'ref', id: 'c1', ref: 'chip', variant: { state: 'active' } },
        { type: 'ref', id: 'c2', ref: 'chip' },
      ],
    }));
    expect(find(result.document, 'c1')).toMatchObject({ type: 'INSTANCE', componentId: 'chip-active' });
    expect(find(result.document, 'c2')).toMatchObject({ type: 'INSTANCE', componentId: 'chip-default' });
  });

  it('survives refs to missing and self-referencing components with warnings', () => {
    const result = decodePenFile(encode({
      children: [
        { type: 'ref', id: 'ghost', ref: 'nope' },
        { type: 'frame', id: 'loop', reusable: true, children: [{ type: 'ref', id: 'inner', ref: 'loop' }] },
      ],
    }));
    expect(find(result.document, 'ghost')).toMatchObject({ type: 'INSTANCE', componentId: 'nope' });
    expect(result.warnings).toContain('ref ghost points to missing component nope');
    expect(result.warnings.some((w) => w.startsWith('ref inner forms a cycle'))).toBe(true);
  });

  it('inlines the subtree of a component that is itself a ref, with overrides from every level', () => {
    const result = decodePenFile(encode({
      children: [
        {
          type: 'frame', id: 'base', reusable: true, width: 100, height: 40, layout: 'none',
          children: [
            { type: 'text', id: 'label', content: 'Base' },
            { type: 'text', id: 'hint', content: 'Hint' },
          ],
        },
        { type: 'ref', id: 'special', ref: 'base', reusable: true, name: 'Special', descendants: { label: { content: 'Special' } } },
        { type: 'ref', id: 'use', ref: 'special', descendants: { hint: { content: 'Used' } } },
      ],
    }));

    expect(find(result.document, 'use')).toMatchObject({ type: 'INSTANCE', componentId: 'special', name: 'Special' });
    expect(find(result.document, 'use/label')).toMatchObject({ type: 'TEXT', characters: 'Special' });
    expect(find(result.document, 'use/hint')).toMatchObject({ type: 'TEXT', characters: 'Used' });
  });

  it('composes descendant overrides for the same node across ref layers and enclosing instances', () => {
    const result = decodePenFile(encode({
      children: [
        {
          type: 'frame', id: 'base', reusable: true, layout: 'none',
          children: [{ type: 'text', id: 'label', content: 'Base', fill: '#000000' }],
        },
        { type: 'ref', id: 'special', ref: 'base', reusable: true, descendants: { label: { content: 'Special' } } },
        { type: 'ref', id: 'use', ref: 'special', descendants: { label: { fill: '#FF0000' } } },
        {
          type: 'frame', id: 'card', reusable: true, layout: 'none',
          children: [{ type: 'ref', id: 'b', ref: 'special', descendants: { label: { fill: '#00FF00' } } }],
        },
        { type: 'ref', id: 'outer', ref: 'card', descendants: { 'b/label': { content: 'Outer' } } },
        { type: 'ref', id: 'swap', ref: 'special', descendants: { label: { type: 'rectangle', width: 2, height: 2 } } },
      ],
    }));

    const red = { r: 1, g: 0, b: 0, a: 1 };
    expect(find(result.document, 'use/label')).toMatchObject({ type: 'TEXT', characters: 'Special' });
    expect(find(result.document, 'use/label')?.fills?.[0]?.color).toEqual(red);
    expect(find(result.document, 'outer/b/label')).toMatchObject({ type: 'TEXT', characters: 'Outer' });
    expect(find(result.document, 'outer/b/label')?.fills?.[0]?.color).toEqual({ r: 0, g: 1, b: 0, a: 1 });
    // An override with a `type` still replaces the node outright.
    expect(find(result.document, 'swap/label')).toMatchObject({ type: 'RECTANGLE' });
    expect(find(result.document, 'swap/label')?.characters).toBeUndefined();
  });

  it('ends a cycle between reusable refs with a placeholder and a warning', () => {
    const result = decodePenFile(encode({
      children: [
        { type: 'ref', id: 'a', ref: 'b', reusable: true },
        { type: 'ref', id: 'b', ref: 'a', reusable: true },
        { type: 'ref', id: 'use', ref: 'a' },
      ],
    }));

    expect(find(result.document, 'use')).toMatchObject({ type: 'INSTANCE', componentId: 'a' });
    expect(result.warnings.some((w) => w.startsWith('ref use forms a cycle'))).toBe(true);
  });

  it('gives instance children the theme the component sets on itself', () => {
    const result = decodePenFile(encode({
      themes: { mode: ['light', 'dark'] },
      variables: {
        ink: { type: 'color', value: [{ value: '#000000' }, { value: '#FFFFFF', theme: { mode: 'dark' } }] },
      },
      children: [
        {
          type: 'frame', id: 'card', reusable: true, theme: { mode: 'dark' }, layout: 'none', fill: '$ink',
          children: [{ type: 'rectangle', id: 'dot', width: 4, height: 4, fill: '$ink' }],
        },
        { type: 'ref', id: 'inst', ref: 'card' },
      ],
    }));

    const white = { r: 1, g: 1, b: 1, a: 1 };
    expect(find(result.document, 'inst')?.fills?.[0]?.color).toEqual(white);
    expect(find(result.document, 'inst/dot')?.fills?.[0]?.color).toEqual(white);
  });
});

describe('decodePenFile — variable-controlled visibility', () => {
  it('hides nodes and fills whose enabled flag is a false variable', () => {
    const result = decodePenFile(encode({
      variables: {
        show: { type: 'boolean', value: false },
        on: { type: 'boolean', value: true },
      },
      children: [
        { type: 'rectangle', id: 'hidden', width: 1, height: 1, enabled: '$show' },
        { type: 'rectangle', id: 'shown', width: 1, height: 1, enabled: '$on' },
        {
          type: 'rectangle', id: 'painted', width: 1, height: 1,
          fill: [
            { type: 'color', color: '#FF0000', enabled: '$show' },
            { type: 'color', color: '#00FF00', enabled: '$on' },
          ],
        },
      ],
    }));

    expect(find(result.document, 'hidden')?.visible).toBe(false);
    expect(find(result.document, 'shown')?.visible).toBeUndefined();
    expect(find(result.document, 'painted')?.fills?.map((fill) => fill.visible)).toEqual([false, true]);
  });
});

describe('decodePenFile — invalid input', () => {
  it('rejects bytes that are not a .pen JSON document', () => {
    expect(() => decodePenFile(new TextEncoder().encode('not json'))).toThrow(/not a valid \.pen document/);
    expect(() => decodePenFile(encode({ version: '2.28' }))).toThrow(/not a valid \.pen document/);
    expect(() => decodePenFile(encode([1, 2]))).toThrow(/not a valid \.pen document/);
  });

  it('accepts the JSON comments the format allows, and still rejects malformed input', () => {
    const commented = [
      '// exported by Pencil',
      '{',
      '  /* document version */ "version": "2.28",',
      '  "children": [ // top-level nodes',
      '    { "type": "text", "id": "t", "content": "a // b /* c */" }',
      '  ]',
      '}',
    ].join('\n');
    const bytes = new TextEncoder().encode(commented);

    expect(isPenDocument(bytes)).toBe(true);
    const result = decodePenFile(bytes);
    expect(result.version).toBe('2.28');
    expect(find(result.document, 't')?.characters).toBe('a // b /* c */');
    expect(() => decodePenFile(new TextEncoder().encode('{ "children": [] /* unterminated'))).toThrow(/not a valid \.pen document/);
    expect(() => decodePenFile(new TextEncoder().encode('{ "children": [ // ]\n }'))).toThrow(/not a valid \.pen document/);
  });

  it('accepts a UTF-8 byte order mark', () => {
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...encode({ children: [] })]);
    expect(decodePenFile(bom).decoded).toBe(true);
  });
});

describe('importPenFromBytes — snapshot', () => {
  it('writes the same figma/ snapshot as a .fig import, plus the source and variables', async () => {
    const result = await importPenFromBytes(encode(SAMPLE_DOC), { cwd, label: 'Checkout.pen', notes: 'mini-program' });

    expect(result.snapshotDir).toBe('figma');
    expect(result.label).toBe('Checkout.pen');
    expect(result.inventory).toMatchObject({
      decoded: true,
      source: 'pen-file',
      pageCount: 1,
      frameCount: 2,
      hasThumbnail: false,
    });
    expect(result.inventory.colors).toEqual(expect.arrayContaining(['#3366ff', '#ffffff']));
    expect(result.files).toEqual(expect.arrayContaining([
      'figma/tree.json',
      'figma/tokens.json',
      'figma/variables.json',
      'figma/source.pen',
      'figma/meta.json',
      'figma/DESIGN-context.md',
    ]));

    const tokens = JSON.parse(await readFile(path.join(cwd, 'figma', 'tokens.json'), 'utf8'));
    expect(tokens.colors).toContainEqual(expect.objectContaining({ name: 'color.primary', value: '#3366ff' }));

    const source = await readFile(path.join(cwd, 'figma', 'source.pen'), 'utf8');
    expect(JSON.parse(source)).toEqual(SAMPLE_DOC);

    const meta = JSON.parse(await readFile(path.join(cwd, 'figma', 'meta.json'), 'utf8'));
    expect(meta).toMatchObject({ source: 'offline-pen', penVersion: '2.28' });

    const context = await readFile(path.join(cwd, 'figma', 'DESIGN-context.md'), 'utf8');
    expect(context).toMatch(/^# Pencil import: Checkout\.pen/);
    expect(context).toMatch(/figma\/source\.pen/);
    expect(context).toMatch(/color\.surface/);
    expect(result.suggestedPrompt).toMatch(/Pencil file "Checkout\.pen"/);
    expect(result.suggestedPrompt).toMatch(/mini-program/);
  });

  it('keeps a named color token for each variable when two share a value', async () => {
    await importPenFromBytes(encode({
      variables: {
        'color.bg': { type: 'color', value: '#FFFFFF' },
        'color.surface': { type: 'color', value: '#FFFFFF' },
      },
      children: [{ type: 'rectangle', id: 'r', width: 1, height: 1, fill: '$color.bg' }],
    }), { cwd, label: 'Shared.pen' });

    const tokens = JSON.parse(await readFile(path.join(cwd, 'figma', 'tokens.json'), 'utf8'));
    const white = tokens.colors.filter((token: { value: string }) => token.value === '#ffffff');
    expect(white).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'color.bg', sources: expect.arrayContaining(['variable:color.bg']) }),
      expect.objectContaining({ name: 'color.surface', sources: ['variable:color.surface'] }),
    ]));
    expect(white).toHaveLength(2);
  });
});
