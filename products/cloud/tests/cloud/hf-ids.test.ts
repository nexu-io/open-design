import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { parseHTMLContent } from '@hyperframes/core/compiler/html-document';
import * as reference from '@hyperframes/parsers/hf-ids';
import { createHfIdAllocator, ensureHfIds, stampHfIdsInPlace } from '../../packages/edit-core/hf-ids.ts';

function compare(html: string) {
  assert.equal(ensureHfIds(html), reference.ensureHfIds(html));
  assert.equal(stampHfIdsInPlace(html), reference.stampHfIdsInPlace(html));
}

it('keeps preview and source bytes identical to the pinned parser on existing projects', () => {
  for (const path of ['index.html', 'compositions/first.html', 'compositions/second.html']) {
    compare(readFileSync(new URL('../../templates/' + path, import.meta.url), 'utf8'));
  }
});

it('reserves later pins, skips inert templates and preserves raw text and empty attributes', () => {
  const pin = reference.ensureHfIds('<div></div>').match(/data-hf-id="([^"]+)"/)![1];
  compare(`<div></div><template><div></div></template><div DATA-HF-ID="${pin}"></div>`);
  compare(`<template data-composition-id="a"><div></div><div></div></template><div></div>`);
  compare(`<div title="> data-hf-id='' " data-hf-id = ''></div><div data-hf-id></div>`);
  compare(`<!-- ignored <b> --><script>if (a<b) c()</script><textarea><i></textarea><div></div>`);
  compare('<!doctype html><html><body><table><tr><td>one</td></tr></table></body></html>');
  compare('<p><div>parser repair</div></p><div><i></i></div>');
});

it('keeps document order across different content keys with the same short ID', () => {
  const first = '<div>item5448</div>';
  const second = '<div>item11942</div>';
  for (const source of [first, second]) assert.match(reference.ensureHfIds(source), /data-hf-id="hf-fqbm"/);
  compare((first + second).repeat(20));
  compare((second + first).repeat(20));
});

it('matches the pinned parser on deterministic random documents', () => {
  let state = 0x31415926;
  function pick(values: string[]) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return values[state % values.length];
  }
  for (let i = 0; i < 100; i++) {
    const nodes = Array.from({ length: 24 }, () => {
      const tag = pick(['div', 'span', 'p', 'aside', 'b']);
      const attrs = pick(['', ' data-hf-id=""', ' data-hf-id="pin"', ' a="1" b="2"', ' b=2 a=1', ' data-hf-x="x"']);
      const text = pick(['', 'x', ' &amp; ', '<div></div>', '<!-- note -->']);
      return `<${tag}${attrs}>${text}</${tag}>`;
    });
    const html = nodes.join('');
    compare(i % 2 ? html : `<!doctype html><html><body>${html}</body></html>`);
  }
});

it('bounds candidate probes for identical elements and keeps document state separate', () => {
  const element = parseHTMLContent('<div></div>').body.firstElementChild!;
  let probes = 0;
  const assigned = new class extends Set<string> {
    override has(id: string) {
      probes++;
      return super.has(id);
    }
  }();
  const mint = createHfIdAllocator(assigned);
  const first = mint(element);
  for (let i = 1; i < 10_000; i++) mint(element);
  assert.ok(probes <= 10_001, `tested ${probes} candidates`);
  assert.equal(createHfIdAllocator(new Set())(element), first);
});

it('uses the same fallback as the pinned parser after exhausting short candidates', () => {
  const element = parseHTMLContent('<div></div>').body.firstElementChild!;
  class Full extends Set<string> {
    override has() { return true; }
  }
  const mint = createHfIdAllocator(new Full());
  const expected = reference.mintHfId(element, new Full());
  assert.equal(mint(element), expected);
  assert.equal(mint(element), expected);
});
