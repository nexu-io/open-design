import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

// Run the extension's classic background script, without a DOM or module loader.
const background = readFileSync(new URL('../background.js', import.meta.url), 'utf8');
const listener = { addListener() {} };
const chrome = {
  runtime: { onMessage: listener, onInstalled: listener },
  contextMenus: { onClicked: listener },
};
const inlineHtml: (html: string, resources: Map<string, string>) => string =
  runInNewContext(`${background}\ninlineHtml`, { chrome });

const logo = 'https://cdn.test/logo.png';
const variant = `${logo}?v=2`;
const query = `${variant}&width=640`;
const escaped = `${variant}&amp;width=640`;
const small = 'data:image/png;base64,QQ==';
const large = 'data:image/png;base64,QkI=';
const resources = new Map([[logo, small], [query, large]]);

test('inlines each complete URL independently of byte-budget order', () => {
  const html = `<img src="${logo}"><img src="${variant}">`;
  for (const map of [new Map([[logo, small], [variant, large]]), new Map([[variant, large], [logo, small]])]) {
    assert.equal(inlineHtml(html, map), `<img src="${small}"><img src="${large}">`);
  }
  assert.equal(inlineHtml(html, new Map([[logo, small]])), `<img src="${small}"><img src="${variant}">`);
  assert.equal(inlineHtml(html, new Map()), html);
});

test('decodes attributes once, keeping escaped and literal ampersands distinct', () => {
  const map = new Map([[query, large], [escaped, small]]);
  const html = `<img src="${escaped}"><img src="${variant}&amp;amp;width=640"><video poster="${query}"></video>`;
  assert.equal(inlineHtml(html, map), `<img src="${large}"><img src="${small}"><video poster="${large}"></video>`);
});

test('keeps srcset descriptors, commas in URLs and over-budget candidates intact', () => {
  const render = (first: string, last: string) =>
    `<source srcset="${first} 1x, ${variant} 2x, ${logo},crop 3x, ${last} 4x"><img srcset="${first}, ${last}">`;
  assert.equal(inlineHtml(render(logo, escaped), resources), render(small, large));
});

test('handles raw stylesheet URLs and HTML-escaped inline styles', () => {
  const render = (font: string, background: string, mask: string) =>
    `<style>@font-face{src:url('${font}')} .hero{background:url(${background}), url(${variant})}</style>` +
    `<div style="mask:url(&quot;${mask}&quot;)"></div>`;
  assert.equal(inlineHtml(render(query, logo, escaped), resources), render(large, small, large));
});

test('inlines backgrounds on text elements without interpreting the text as markup', () => {
  const render = (image: string) =>
    `<textarea title="a > b" style="background:url(&quot;${image}&quot;)">` +
    `<img src="${logo}"> url(${query})</textarea>` +
    `<title style="background:url(${image})">${logo}</title>` +
    `<script src="${logo}" data-label=">">const text = '<img src="${logo}">'</script>`;
  assert.equal(inlineHtml(render(escaped), resources), render(large));
});

test('keeps quoted > inside style attributes separate from stylesheet text', () => {
  const render = (background: string, mask: string) =>
    `<style title='x > y' style="background:url(${background})">.icon{mask:url(${mask})}</style>`;
  assert.equal(inlineHtml(render(escaped, logo), resources), render(large, small));
});

test('leaves text, unrelated markup, data URIs and nested URLs alone', () => {
  const html = `<p title="${logo}">${logo}</p><!-- <img src="${logo}"> -->` +
    `<a href="${logo}">download</a><img alt="${logo}" src="data:text/plain,${logo}">` +
    `<img src="https://proxy.test/?ref=${logo}"><img src="${logo}#foo">` +
    `<script>const text = '<img src="${logo}">'</script>` +
    `<div style="--sample:&quot;url(${logo})&quot;"></div>` +
    `<style>.demo::before{content:"url(${logo})"}</style>`;
  assert.equal(inlineHtml(html, resources), html);
});

test('retains brand-capture thumbnails, nested templates and gallery image sources', () => {
  const render = (thumb: string, template: string, sample: string) =>
    `<button data-src="${thumb}"><img src="${thumb}"></button>` +
    `<iframe srcdoc="<img src=&quot;${template}&quot;>"></iframe>` +
    `<script type="application/json" id="od-design-system-data">{"assets":{"images":[{"src":"${sample}","label":"${logo}"}]}}</script>`;
  assert.equal(inlineHtml(render(escaped, query, `${variant}\\u0026width=640`), resources), render(large, large, large));
});

test('round-trips the page capture srcset without splitting data or comma-bearing URLs', () => {
  const runtime = readFileSync(new URL('../capture.js', import.meta.url), 'utf8');
  // Only the cloned image participates in this capture. The normal serializer
  // still resolves relative URLs before the worker gets the HTML.
  const attrs = new Map([
    ['src', '/logo.png'],
    ['srcset', `${small} 1x,/logo.png,crop 2x, /logo.png 3x, /logo.png?v=2 4x`],
  ]);
  const image = { getAttribute: attrs.get.bind(attrs), setAttribute: attrs.set.bind(attrs), tagName: 'IMG' };
  const clone = {
    querySelectorAll: (selector: string) => selector === '*' ? [image] : [],
    querySelector: () => null,
    insertBefore() {},
    get outerHTML() { return `<img src="${attrs.get('src')}" srcset="${attrs.get('srcset')}">`; },
  };
  const document = {
    baseURI: 'https://cdn.test/',
    querySelectorAll: () => [],
    documentElement: { cloneNode: () => clone },
    createElement: () => ({ setAttribute() {} }),
  };
  const capture = runInNewContext(`${runtime}\nwindow.__odCapture()`, { document, window: {}, location: {}, URL });
  assert.equal(capture.resources[0], logo);
  assert.equal(inlineHtml(capture.html, resources),
    `<!DOCTYPE html>\n<img src="${small}" srcset="${small} 1x, ${logo},crop 2x, ${small} 3x, ${variant} 4x">`);
});
