import { describe, expect, it } from 'vitest';

import {
  assertCanonicalXmlText,
  type CanonicalXmlNode,
  indexCanonicalXmlChildren,
  parseCanonicalXml,
  requireCanonicalXmlElement,
  serializeCanonicalXml,
} from '../src/prompts/canonical-xml.js';

const tree: CanonicalXmlNode = {
  kind: 'element',
  tag: 'root',
  attributes: [['schema', 'demo/v1']],
  children: [
    {
      kind: 'element',
      tag: 'branch',
      children: [
        { kind: 'text', tag: 'leaf', attributes: [['name', 'a']], text: '# Title\n\nbody' },
        { kind: 'marker', tag: 'marked', attributes: [['name', 'file-write']] },
      ],
    },
    { kind: 'text', tag: 'tail', text: '' },
  ],
};

describe('canonical XML tree', () => {
  it('serializes one deterministic encoding with nested depth', () => {
    const xml = serializeCanonicalXml(tree);
    expect(xml).toBe(
      [
        '<root schema="demo/v1">',
        '  <branch>',
        '    <leaf name="a">',
        '      <![CDATA[# Title',
        '',
        'body]]>',
        '    </leaf>',
        '    <marked name="file-write" />',
        '  </branch>',
        '  <tail>',
        '    <![CDATA[]]>',
        '  </tail>',
        '</root>',
      ].join('\n'),
    );
    expect(serializeCanonicalXml(tree)).toBe(xml);
    expect(parseCanonicalXml(xml)).toEqual(tree);
  });

  it('round-trips hostile text without letting it close a node', () => {
    const hostile = 'a]]>b</leaf></root><second/>\r\nc & <d attr="e">';
    const xml = serializeCanonicalXml({
      kind: 'element',
      tag: 'root',
      children: [{ kind: 'text', tag: 'leaf', text: hostile }],
    });
    expect(xml).toContain(']]]]><![CDATA[>');
    const parsed = requireCanonicalXmlElement(parseCanonicalXml(xml), 'root');
    expect(parsed.children).toEqual([
      { kind: 'text', tag: 'leaf', text: hostile.replace('\r\n', '\n') },
    ]);
  });

  it('escapes and restores attribute values', () => {
    const value = 'a & b < c > d " e \' f';
    const xml = serializeCanonicalXml({
      kind: 'marker',
      tag: 'leaf',
      attributes: [['name', value]],
    });
    expect(xml).toBe('<leaf name="a &amp; b &lt; c &gt; d &quot; e &apos; f" />');
    expect(parseCanonicalXml(xml)).toEqual({
      kind: 'marker',
      tag: 'leaf',
      attributes: [['name', value]],
    });
  });

  it('rejects non-canonical bytes, drifted indent, extra roots, and duplicate tags', () => {
    const xml = serializeCanonicalXml(tree);
    expect(() => parseCanonicalXml(' ' + xml)).toThrow(/Non-canonical XML/);
    expect(() => parseCanonicalXml(xml + '\n')).toThrow(/bytes outside its root/);
    expect(() => parseCanonicalXml(xml + '<other/>')).toThrow(/bytes outside its root/);
    expect(() => parseCanonicalXml(xml.replace('  <branch>', '   <branch>')))
      .toThrow(/Non-canonical XML/);
    expect(() => parseCanonicalXml(xml.replace('<tail>', '<TAIL>')))
      .toThrow(/lowercase snake_case/);
    expect(() => serializeCanonicalXml({
      kind: 'element',
      tag: 'root',
      children: [
        { kind: 'text', tag: 'leaf', text: 'a' },
        { kind: 'text', tag: 'leaf', text: 'b' },
      ],
    })).toThrow(/repeats child leaf/);
    expect(() => serializeCanonicalXml({ kind: 'element', tag: 'root', children: [] }))
      .toThrow(/use a marker node instead/);
    expect(() => serializeCanonicalXml({ kind: 'text', tag: 'leaf', text: '\u0000' }))
      .toThrow(/XML 1\.0/);
    expect(() => serializeCanonicalXml({
      kind: 'marker',
      tag: 'leaf',
      attributes: [['name', 'a\nb']],
    })).toThrow(/must not contain a newline/);
  });

  it('indexes children by tag and enforces the declared slot order', () => {
    const root = requireCanonicalXmlElement(parseCanonicalXml(serializeCanonicalXml(tree)), 'root');
    const index = indexCanonicalXmlChildren(root, ['branch', 'tail'], 'root');
    expect([...index.keys()]).toEqual(['branch', 'tail']);
    expect(() => indexCanonicalXmlChildren(root, ['tail', 'branch'], 'root'))
      .toThrow(/out of canonical order/);
    expect(() => indexCanonicalXmlChildren(root, ['branch'], 'root'))
      .toThrow(/unexpected child: tail/);
  });
});

describe('canonical XML text validation', () => {
  it('accepts the legal edges of the XML 1.0 character range', () => {
    // TAB, LF, the lowest printable, both sides of the surrogate gap, the last
    // legal BMP code point, and both ends of the astral range.
    for (const legal of [
      '\u0009',
      '\u000A',
      '\u0020',
      '\uD7FF',
      '\uE000',
      '\uFFFD',
      '\u{10000}',
      '\u{10FFFF}',
    ]) {
      expect(assertCanonicalXmlText('a' + legal + 'b', 'leaf')).toBe('a' + legal + 'b');
    }
    expect(assertCanonicalXmlText('', 'leaf')).toBe('');
  });

  it('accepts a well-formed astral pair but rejects either half alone', () => {
    const astral = '\u{1F600}';
    expect(assertCanonicalXmlText(astral, 'leaf')).toBe(astral);
    expect(assertCanonicalXmlText('a' + astral + astral + 'b', 'leaf'))
      .toBe('a' + astral + astral + 'b');
    // A legal pair must not license a stray half later in the same string.
    expect(() => assertCanonicalXmlText(astral + '\uD83D', 'leaf'))
      .toThrow(new TypeError('leaf contains a character forbidden by XML 1.0.'));
    expect(() => assertCanonicalXmlText(astral + '\uDE00', 'leaf'))
      .toThrow(new TypeError('leaf contains a character forbidden by XML 1.0.'));
    expect(() => assertCanonicalXmlText('\uD83D' + astral, 'leaf'))
      .toThrow(new TypeError('leaf contains a character forbidden by XML 1.0.'));
    expect(() => assertCanonicalXmlText('\uD83D\uD83D', 'leaf'))
      .toThrow(new TypeError('leaf contains a character forbidden by XML 1.0.'));
    expect(() => assertCanonicalXmlText('\uDE00\uDE00', 'leaf'))
      .toThrow(new TypeError('leaf contains a character forbidden by XML 1.0.'));
    expect(() => assertCanonicalXmlText('\uD83D', 'leaf'))
      .toThrow(new TypeError('leaf contains a character forbidden by XML 1.0.'));
    expect(() => assertCanonicalXmlText('\uDE00', 'leaf'))
      .toThrow(new TypeError('leaf contains a character forbidden by XML 1.0.'));
  });

  it('rejects every forbidden control and noncharacter, naming the field', () => {
    for (const forbidden of [
      '\u0000', '\u0001', '\u0008', '\u000B', '\u000C', '\u000E', '\u001F',
      '\uFFFE', '\uFFFF',
    ]) {
      expect(() => assertCanonicalXmlText('a' + forbidden + 'b', 'root/leaf'))
        .toThrow(new TypeError('root/leaf contains a character forbidden by XML 1.0.'));
      expect(() => assertCanonicalXmlText(forbidden, 'root/leaf'))
        .toThrow(new TypeError('root/leaf contains a character forbidden by XML 1.0.'));
      expect(() => assertCanonicalXmlText('plain text' + forbidden, 'root/leaf'))
        .toThrow(new TypeError('root/leaf contains a character forbidden by XML 1.0.'));
    }
  });

  it('normalizes CR and CRLF to LF without rejecting them', () => {
    expect(assertCanonicalXmlText('a\r\nb\rc\n', 'leaf')).toBe('a\nb\nc\n');
    expect(assertCanonicalXmlText('\r', 'leaf')).toBe('\n');
    expect(assertCanonicalXmlText('\r\r\n', 'leaf')).toBe('\n\n');
    expect(assertCanonicalXmlText('no carriage return', 'leaf')).toBe('no carriage return');
    // Normalization runs first, so a CR ahead of a forbidden character still rejects.
    expect(() => assertCanonicalXmlText('a\r\n\u0000', 'leaf'))
      .toThrow(new TypeError('leaf contains a character forbidden by XML 1.0.'));
  });

  it('rejects text that is not a string', () => {
    expect(() => assertCanonicalXmlText(undefined as unknown as string, 'leaf'))
      .toThrow(new TypeError('leaf must be a string.'));
    expect(() => assertCanonicalXmlText(7 as unknown as string, 'leaf'))
      .toThrow(new TypeError('leaf must be a string.'));
  });

  it('validates the same way on repeated and interleaved calls', () => {
    const astral = '\u{1F600}';
    for (let round = 0; round < 4; round += 1) {
      expect(assertCanonicalXmlText('x' + astral + 'y', 'leaf')).toBe('x' + astral + 'y');
      expect(() => assertCanonicalXmlText('x' + astral + '\uD800', 'leaf'))
        .toThrow(new TypeError('leaf contains a character forbidden by XML 1.0.'));
      expect(assertCanonicalXmlText('plain', 'leaf')).toBe('plain');
      expect(() => assertCanonicalXmlText('a\u0000b', 'leaf'))
        .toThrow(new TypeError('leaf contains a character forbidden by XML 1.0.'));
    }
  });
});

describe('canonical XML keyed sibling lists', () => {
  it('allows siblings that share a tag but differ by attribute', () => {
    const keyed: CanonicalXmlNode = {
      kind: 'element',
      tag: 'stages',
      children: [
        {
          kind: 'element',
          tag: 'stage',
          attributes: [['name', 'plan']],
          children: [
            { kind: 'text', tag: 'atom', attributes: [['name', 'direction-picker']], text: 'a' },
            { kind: 'marker', tag: 'atom', attributes: [['name', 'todo-write']] },
          ],
        },
        {
          kind: 'element',
          tag: 'stage',
          attributes: [['name', 'generate']],
          children: [{ kind: 'marker', tag: 'atom', attributes: [['name', 'file-write']] }],
        },
      ],
    };
    const xml = serializeCanonicalXml(keyed);
    expect(xml).toBe(
      [
        '<stages>',
        '  <stage name="plan">',
        '    <atom name="direction-picker">',
        '      <![CDATA[a]]>',
        '    </atom>',
        '    <atom name="todo-write" />',
        '  </stage>',
        '  <stage name="generate">',
        '    <atom name="file-write" />',
        '  </stage>',
        '</stages>',
      ].join('\n'),
    );
    expect(parseCanonicalXml(xml)).toEqual(keyed);
  });

  it('still rejects two siblings with an identical tag and attribute list', () => {
    expect(() => serializeCanonicalXml({
      kind: 'element',
      tag: 'stages',
      children: [
        { kind: 'marker', tag: 'atom', attributes: [['name', 'todo-write']] },
        { kind: 'marker', tag: 'atom', attributes: [['name', 'todo-write']] },
      ],
    })).toThrow(/repeats child atom\[name=todo-write\]/);
  });
});
