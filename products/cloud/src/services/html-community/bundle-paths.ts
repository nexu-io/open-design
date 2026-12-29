import { relativePosixPath } from '../../../gateway/publish-asset-refs.ts';
import { tokenizer, type Token } from '../../../shared/vendor/acorn.mjs';
import { stripQueryAndHash } from '../../../shared/html-treeshake/paths.ts';
import { HtmlCommunityError } from './policy.ts';

type Resolve = (url: string) => string;

function rewriteStaticModulePaths(code: string, resolve: Resolve) {
  if (!code.includes('/') || !/\b(?:import|from)\b/.test(code)) return code;
  const parts: string[] = [];
  let offset = 0;
  let importCall = false;
  let before: Token | undefined;
  let previous: Token | undefined;
  try {
    const tokens = tokenizer(code, { ecmaVersion: 'latest', sourceType: 'module' });
    for (;;) {
      const token = tokens.getToken();
      if (previous?.type.label === 'string' && before) {
        const raw = code.slice(previous.start + 1, previous.end - 1);
        const literal = code.slice(before.start, before.end);
        if (raw.startsWith('/') && (literal === 'import' || literal === 'from'
          || (literal === '(' && importCall && [')', ','].includes(token.type.label)))) {
          const updated = resolve(raw);
          if (updated !== raw) {
            parts.push(code.slice(offset, previous.start + 1), updated);
            offset = previous.end - 1;
          }
        }
      }
      if (token.type.label === 'eof') break;
      if (token.type.label === '(') importCall = previous?.type.label === 'import';
      before = previous;
      previous = token;
    }
  } catch (err) {
    // Keep malformed scripts intact for the mandatory preflight review.
    if (err instanceof SyntaxError) return code;
    throw err;
  }
  return offset ? parts.join('') + code.slice(offset) : code;
}

function rewriteCss(css: string, resolve: Resolve) {
  return css.replace(/(\burl\(\s*|@import\s+)(["']?)(\/[^"'\s)]+)\2/gi,
    (_, prefix, quote, url) => prefix + quote + resolve(url) + quote);
}

function rewriteMarkup(html: string, resolve: Resolve) {
  const attributes = (tag: string) => tag.replace(
    /(\s(?:src|href|poster|xlink:href|data|srcset|imagesrcset|style)\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)/gi,
    (_, prefix: string, value: string) => {
      const quote = /^["']/.test(value) ? value[0]! : '';
      const raw = quote ? value.slice(1, -1) : value;
      const updated = /style\s*=/i.test(prefix) ? rewriteCss(raw, resolve)
        : /srcset\s*=/i.test(prefix) ? raw.replace(/(^|,\s*)(\/[^,\s]+)/g, (_, sep, url) => sep + resolve(url))
          : resolve(raw);
      return prefix + quote + updated + quote;
    },
  );
  return html.replace(/<!--[\s\S]*?-->|(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2\s*>)|<[a-z][^<>]*>/gi,
    (tag, start, kind, body, end) => {
      if (tag.startsWith('<!--')) return tag;
      if (!start) return attributes(tag);
      const content = kind.toLowerCase() === 'style' ? rewriteCss(body, resolve) : rewriteStaticModulePaths(body, resolve);
      return attributes(start) + content + end;
    });
}

/** Resolve against the retained file set before scanning and fingerprinting the published bytes. */
export function localizeBundlePaths(files: Map<string, Uint8Array>, maxBytes: number): number {
  let total = 0;
  let growthBudget = maxBytes;
  for (const [name, bytes] of files) {
    if (/\.(?:html?|css|m?js|cjs|svg)$/i.test(name) && bytes.includes(47)) {
      const text = new TextDecoder().decode(bytes);
      const resolve = (url: string) => {
        if (!url.startsWith('/') || url.startsWith('//')) return url;
        const target = stripQueryAndHash(url).slice(1);
        if (!files.has(target)) return url;
        const path = relativePosixPath(name, target);
        growthBudget -= Math.max(0, path.length - target.length - 1);
        if (growthBudget < 0) throw new HtmlCommunityError(413, 'BUNDLE_TOO_LARGE', 'Reduce the size of the HTML bundle.');
        return path + url.slice(target.length + 1);
      };
      const rewritten = /\.css$/i.test(name) ? rewriteCss(text, resolve)
        : /\.[cm]?js$/i.test(name) ? rewriteStaticModulePaths(text, resolve)
          : rewriteMarkup(text, resolve);
      if (rewritten !== text) files.set(name, new TextEncoder().encode(rewritten));
    }
    total += files.get(name)!.byteLength;
  }
  return total;
}
