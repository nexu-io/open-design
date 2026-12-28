import { createHash, randomBytes } from 'node:crypto';
import { addScenePartsManifest, injectTagsAtHeadStart, parseHTMLContent } from '@hyperframes/core/compiler';
import { repairCodeExtrudeMaterial } from '../../../shared/registry-material-compat.ts';
import { MAX_PREVIEW_SCRIPT_PARSE_BYTES } from './preview-html-sources.ts';
import { previewInlineBudget } from './preview-sources.ts';
import { withRootPathsRelative } from './preview-root-paths.ts';

// Use only letters already present in the script tag so the marker adds no
// characters to the font subset. Keep the first occurrence of each code point.
function scriptAlphabet(source: string) {
  const seen = new Set<number>();
  const ascii = new Uint8Array(128);
  for (let i = 0; i < source.length && seen.size <= 1700; i++) {
    const code = source.codePointAt(i)!;
    if (code > 0xffff) i++;
    if (code < 128) {
      if (ascii[code]) continue;
      ascii[code] = 1;
    }
    // The opening tag already contributes '<'. Keep the placeholder in raw text.
    if (code !== 60) seen.add(code);
  }
  return String.fromCodePoint(...seen);
}

// Match Hyperframes' scenePartsManifest serialization, feeding the original
// script bytes into each hash without rebuilding the full HTML or scene DOM.
function withSceneHashes(html: string, ignore: string, hash: (text: string) => string) {
  const doc = parseHTMLContent(html);
  const parts = [...doc.querySelectorAll('[data-hf-scene]')];
  if (!parts.length) return html;
  const byScene = new Map<string, string[]>();
  for (const part of parts) {
    const scene = part.getAttribute('data-hf-scene')!;
    const entries = byScene.get(scene) ?? [];
    entries.push(part.outerHTML);
    byScene.set(scene, entries);
  }
  for (const part of parts) part.replaceWith(doc.createComment(`hf-scene:${part.getAttribute('data-hf-scene')}`));
  for (const el of doc.querySelectorAll(`${ignore},style[data-hf-scene-fonts]`)) el.remove();
  const shared = hash(doc.toString());
  const scenes = Object.fromEntries([...byScene].map(([scene, values]) => [scene, hash(values.join('\n'))]));
  const content = JSON.stringify({ shared, scenes }).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  return injectTagsAtHeadStart(html, `<meta name="hf-scene-parts" content="${content}">`);
}

export function compactScriptBodies(document: Document, baseHref: string, apiPrefix = '') {
  const scripts = [...document.querySelectorAll('script:not([src])')];
  const size = scripts.reduce((total, el) => total + Buffer.byteLength(el.textContent ?? ''), 0);
  const bodies = new Map<string, string>();
  const nonce = size > MAX_PREVIEW_SCRIPT_PARSE_BYTES
    ? Array.from(randomBytes(64), byte => 'script'[byte % 6]).join('') : '';
  let headChanged = false;
  if (nonce) {
    for (const el of scripts) {
      const source = el.textContent ?? '';
      // The base URL pass still needs to merge the authored import map.
      if (source.length < 4096 || el.getAttribute('type')?.trim().toLowerCase() === 'importmap') continue;
      if (document.head.contains(el)) headChanged = true;
      const body = repairCodeExtrudeMaterial(withRootPathsRelative(source, baseHref, apiPrefix));
      const key = bodies.size.toString(2).replaceAll('0', 's').replaceAll('1', 'c');
      bodies.set(key, body);
      el.textContent = nonce + key + 'r' + scriptAlphabet(body) + nonce;
    }
  }

  const marker = new RegExp(nonce + '([sc]+)r[^<]*?' + nonce, 'g');
  function* segments(text: string) {
    let cursor = 0;
    for (const match of text.matchAll(marker)) {
      const source = bodies.get(match[1]);
      if (source === undefined) continue;
      yield text.slice(cursor, match.index);
      yield source;
      cursor = match.index + match[0].length;
    }
    yield text.slice(cursor);
  }

  function hash(text: string) {
    const digest = createHash('sha1');
    for (const part of segments(text)) digest.update(part);
    return digest.digest('hex').slice(0, 16);
  }

  return {
    headChanged,
    some: (test: (source: string) => boolean) => [...bodies.values()].some(test),
    manifest: (html: string, ignore: string) => bodies.size
      ? withSceneHashes(html, ignore, hash) : addScenePartsManifest(html, [ignore]),
    restore(html: string) {
      const account = previewInlineBudget();
      if (!bodies.size) {
        account(html);
        return html;
      }
      // Count the actual merged output, including each occurrence of a body,
      // before allocating the expanded document. Markers consume no budget.
      const parts = [...segments(html)];
      for (const part of parts) account(part);
      return parts.join('');
    },
  };
}
