/**
 * Pure deterministic Design System stylesheet injection and verification audit
 * for OpenMotion Design Studio projects.
 *
 * Zero filesystem or network side effects: operates strictly on in-memory file
 * maps and HTML/CSS strings so both fast `verifier="check"` and full
 * `verifier="verify"` share identical, deterministic diagnostics.
 */
import path from 'node:path';

export type DesignSystemHardDiagnosticCode =
  | 'TOKENS_FILE_MISSING'
  | 'TOKENS_LINK_MISSING'
  | 'TOKENS_EMPTY'
  | 'CORE_TOKENS_WIPED';

export type DesignSystemHardDiagnostic = {
  code: DesignSystemHardDiagnosticCode;
  message: string;
  file?: string;
  missingTokens?: string[];
};

export type DesignSystemSoftWarningItem = {
  file: string;
  line: number;
  kind: 'color' | 'font-family';
  property: string;
  literal: string;
};

export type DesignSystemSoftWarning = {
  code: 'HARDCODED_DESIGN_LITERALS';
  message: string;
  hardcodedCount: number;
  tokenReferenceCount: number;
  hardcodedRatio: number;
  occurrences: DesignSystemSoftWarningItem[];
  totalOccurrences: number;
  truncated: boolean;
};

export type DesignSystemAuditResult = {
  applicable: boolean;
  ok: boolean;
  designSystemId: string | null;
  tokensFile: string | null;
  tokensLinked: boolean;
  definedTokenCount: number;
  hardDiagnostics: DesignSystemHardDiagnostic[];
  softWarnings: DesignSystemSoftWarning[];
  issues: string[];
  warnings: string[];
};

export type DesignSystemAuditInput = {
  entry: string;
  files: ReadonlyMap<string, string | Buffer> | Readonly<Record<string, string | Buffer>>;
  designSystemId?: string | null;
  expectedTokensCss?: string | null;
};

/**
 * Core semantic custom properties shared across catalog Design Systems.
 * When a catalog baseline defines these tokens, removing or emptying them is a
 * hard failure; adding extra custom properties or refining values is always allowed.
 */
export const CORE_DESIGN_TOKENS = [
  '--bg',
  '--surface',
  '--fg',
  '--accent',
  '--border',
  '--font-display',
  '--font-body',
] as const;

const MIN_HARDCODED_WARNING_COUNT = 5;
const MIN_HARDCODED_WARNING_RATIO = 0.3;
const MAX_SOFT_WARNING_OCCURRENCES = 25;
const MAX_IMPORT_DEPTH = 6;
const CSS_GLOBAL_KEYWORDS = new Set(['inherit', 'initial', 'unset', 'revert', 'revert-layer']);
const SKIP_AT_RULE_BLOCKS = /^@(?:font-face|property|counter-style|font-palette-values)\b/i;
const GROUP_AT_RULE_BLOCKS = /^@(?:media|supports|layer|container|document|scope|starting-style|(?:-webkit-)?keyframes)\b/i;

const COLOR_PROPERTIES = new Set([
  'color',
  'background',
  'background-color',
  'background-image',
  'border',
  'border-top',
  'border-right',
  'border-bottom',
  'border-left',
  'border-block',
  'border-block-start',
  'border-block-end',
  'border-inline',
  'border-inline-start',
  'border-inline-end',
  'border-color',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'outline',
  'outline-color',
  'box-shadow',
  'text-shadow',
  'fill',
  'stroke',
  'stop-color',
  'flood-color',
  'lighting-color',
  'accent-color',
  'caret-color',
  'text-decoration',
  'text-decoration-color',
  'column-rule',
  'column-rule-color',
  'scrollbar-color',
]);

function normalizePosixPath(raw: string): string {
  return path.posix.normalize(raw.replace(/\\/g, '/').replace(/^\/+/, ''));
}

function isAuditedTextPath(filePath: string, entry: string): boolean {
  if (filePath === entry) return true;
  const ext = path.posix.extname(filePath).toLowerCase();
  return ext === '.html' || ext === '.htm' || ext === '.css';
}

function toFileMap(
  input: ReadonlyMap<string, string | Buffer> | Readonly<Record<string, string | Buffer>>,
  entry: string,
): Map<string, string> {
  const out = new Map<string, string>();
  if (input instanceof Map) {
    for (const [k, v] of input.entries()) {
      const norm = normalizePosixPath(k);
      if (!isAuditedTextPath(norm, entry)) continue;
      out.set(norm, Buffer.isBuffer(v) ? v.toString('utf8') : String(v));
    }
  } else {
    for (const [k, v] of Object.entries(input)) {
      const norm = normalizePosixPath(k);
      if (!isAuditedTextPath(norm, entry)) continue;
      out.set(norm, Buffer.isBuffer(v) ? v.toString('utf8') : String(v));
    }
  }
  return out;
}

/**
 * Compute the relative stylesheet `href` from an entry HTML file to `tokens.css`.
 * Examples: `index.html` -> `./tokens.css`, `assets/template.html` -> `../tokens.css`.
 */
export function tokensCssHrefForEntry(entry: string, tokensPath = 'tokens.css'): string {
  const normalizedEntry = normalizePosixPath(entry || 'index.html');
  const normalizedTokens = normalizePosixPath(tokensPath || 'tokens.css');
  const entryDir = path.posix.dirname(normalizedEntry);
  const rel = path.posix.relative(entryDir === '.' ? '' : entryDir, normalizedTokens);
  if (!rel) return './tokens.css';
  return rel.startsWith('.') || rel.startsWith('/') ? rel : `./${rel}`;
}

function maskSpanPreservingNewlines(source: string): string {
  let out = '';
  for (let i = 0; i < source.length; i++) {
    out += source[i] === '\n' ? '\n' : ' ';
  }
  return out;
}

function buildLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function offsetToLine(lineStarts: number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  return Math.max(1, hi + 1);
}

/** Mask CSS block comments while preserving line numbers and ignoring comments inside strings. */
function maskCssComments(css: string): string {
  let out = '';
  let i = 0;
  let quote: string | null = null;
  while (i < css.length) {
    const ch = css[i];
    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < css.length) {
        out += css[i + 1];
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i++;
      continue;
    }
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      const stop = end === -1 ? css.length : end + 2;
      out += maskSpanPreservingNewlines(css.slice(i, stop));
      i = stop;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function findTagEnd(html: string, start: number): number {
  let quote: string | null = null;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '>') return i;
  }
  return -1;
}

/**
 * Mask HTML comments, `<script>...</script>`, and nested `<svg>...</svg>` blocks
 * with spaces while preserving every newline so 1-based line numbers remain exact.
 */
function maskHtmlExcludedBlocks(html: string): string {
  const chunks: string[] = [];
  let i = 0;
  while (i < html.length) {
    const nextLt = html.indexOf('<', i);
    if (nextLt === -1) {
      chunks.push(html.slice(i));
      break;
    }
    if (nextLt > i) {
      chunks.push(html.slice(i, nextLt));
    }
    // HTML comment
    if (html.startsWith('<!--', nextLt)) {
      const end = html.indexOf('-->', nextLt + 4);
      const stop = end === -1 ? html.length : end + 3;
      chunks.push(maskSpanPreservingNewlines(html.slice(nextLt, stop)));
      i = stop;
      continue;
    }
    // <script ...>...</script>
    if (/^<script(?=[\s/>])/i.test(html.slice(nextLt, nextLt + 10))) {
      const openEnd = findTagEnd(html, nextLt + 7);
      if (openEnd === -1) {
        chunks.push(maskSpanPreservingNewlines(html.slice(nextLt)));
        break;
      }
      const rest = html.slice(openEnd + 1);
      const closeMatch = /<\/script\s*>/i.exec(rest);
      const stop = closeMatch ? openEnd + 1 + closeMatch.index + closeMatch[0].length : html.length;
      chunks.push(maskSpanPreservingNewlines(html.slice(nextLt, stop)));
      i = stop;
      continue;
    }
    // <svg ...>...</svg> (supports nested <svg>)
    if (/^<svg(?=[\s/>])/i.test(html.slice(nextLt, nextLt + 6))) {
      const openEnd = findTagEnd(html, nextLt + 4);
      if (openEnd === -1) {
        chunks.push(maskSpanPreservingNewlines(html.slice(nextLt)));
        break;
      }
      const selfClosing = /\/\s*>$/.test(html.slice(nextLt, openEnd + 1));
      if (selfClosing) {
        chunks.push(maskSpanPreservingNewlines(html.slice(nextLt, openEnd + 1)));
        i = openEnd + 1;
        continue;
      }
      let depth = 1;
      let cursor = openEnd + 1;
      while (cursor < html.length && depth > 0) {
        const tagPos = html.indexOf('<', cursor);
        if (tagPos === -1) {
          cursor = html.length;
          break;
        }
        if (html.startsWith('<!--', tagPos)) {
          const cEnd = html.indexOf('-->', tagPos + 4);
          cursor = cEnd === -1 ? html.length : cEnd + 3;
          continue;
        }
        if (/^<\/svg\s*>/i.test(html.slice(tagPos, tagPos + 12))) {
          const closeMatch = /^<\/svg\s*>/i.exec(html.slice(tagPos))!;
          depth--;
          cursor = tagPos + closeMatch[0].length;
          continue;
        }
        if (/^<svg(?=[\s/>])/i.test(html.slice(tagPos, tagPos + 6))) {
          const nestedEnd = findTagEnd(html, tagPos + 4);
          if (nestedEnd === -1) {
            cursor = html.length;
            break;
          }
          if (!/\/\s*>$/.test(html.slice(tagPos, nestedEnd + 1))) depth++;
          cursor = nestedEnd + 1;
          continue;
        }
        cursor = tagPos + 1;
      }
      chunks.push(maskSpanPreservingNewlines(html.slice(nextLt, cursor)));
      i = cursor;
      continue;
    }
    chunks.push('<');
    i = nextLt + 1;
  }
  return chunks.join('');
}

function parseHtmlAttributes(tagSource: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  // Skip opening "<tagname"
  const spaceIdx = tagSource.search(/\s/);
  if (spaceIdx === -1) return attrs;
  const body = tagSource.slice(spaceIdx, tagSource.endsWith('/>') ? -2 : -1);
  for (const match of body.matchAll(re)) {
    const name = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[name] = val;
  }
  return attrs;
}

function resolveLocalAssetRef(baseFile: string, rawRef: string): string | null {
  const trimmed = rawRef.trim();
  if (!trimmed || /^(?:https?:|data:|blob:|mailto:|javascript:|\/\/|#)/i.test(trimmed)) return null;
  const withoutQuery = trimmed.split(/[?#]/, 1)[0].trim();
  if (!withoutQuery) return null;
  let decoded = withoutQuery;
  try {
    decoded = decodeURIComponent(withoutQuery);
  } catch {
    // Keep raw path if percent-encoding is malformed.
  }
  // Root-absolute paths (e.g. "/tokens.css") break under /api/design/raw/<id>/ preview routes and exported ZIPs.
  if (decoded.startsWith('/')) {
    return null;
  }
  const baseDir = path.posix.dirname(normalizePosixPath(baseFile));
  const joined = path.posix.normalize(path.posix.join(baseDir === '.' ? '' : baseDir, decoded));
  if (joined.startsWith('..')) return null;
  return normalizePosixPath(joined);
}

function extractCssImports(css: string): string[] {
  const clean = maskCssComments(css);
  const refs: string[] = [];
  const importRe = /@import\s+(?:url\(\s*(?:"([^"]+)"|'([^']+)'|([^)'"\s]+))\s*\)|"([^"]+)"|'([^']+)')/gi;
  for (const match of clean.matchAll(importRe)) {
    const target = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5];
    if (target) refs.push(target.trim());
  }
  return refs;
}

function extractEntryStylesheetRefs(html: string, entryPath: string): string[] {
  // Mask comments, <script>, and <svg> blocks so string literals inside scripts
  // or SVG subtrees cannot spoof active document stylesheet links.
  const masked = maskHtmlExcludedBlocks(html);
  const refs: string[] = [];

  for (const match of masked.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = parseHtmlAttributes(match[0]);
    const relTokens = (attrs.rel ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!relTokens.includes('stylesheet') || relTokens.includes('alternate')) continue;
    if (!attrs.href) continue;
    const resolved = resolveLocalAssetRef(entryPath, attrs.href);
    if (resolved) refs.push(resolved);
  }

  for (const match of masked.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    for (const imp of extractCssImports(match[1])) {
      const resolved = resolveLocalAssetRef(entryPath, imp);
      if (resolved) refs.push(resolved);
    }
  }

  return refs;
}

function htmlLinksTokensDirectly(html: string, entryPath: string, tokensPath: string): boolean {
  const normalizedTokens = normalizePosixPath(tokensPath);
  return extractEntryStylesheetRefs(html, entryPath).includes(normalizedTokens);
}

function entryLinksTokensTransitively(
  html: string,
  entryPath: string,
  tokensPath: string,
  files: Map<string, string>,
): boolean {
  const normalizedTokens = normalizePosixPath(tokensPath);
  const directRefs = extractEntryStylesheetRefs(html, entryPath);
  if (directRefs.includes(normalizedTokens)) return true;

  const visited = new Set<string>();
  const queue: Array<{ file: string; depth: number }> = directRefs
    .filter(ref => ref.toLowerCase().endsWith('.css') && files.has(ref))
    .map(file => ({ file, depth: 1 }));

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current.file) || current.depth > MAX_IMPORT_DEPTH) continue;
    visited.add(current.file);
    const content = files.get(current.file);
    if (!content) continue;
    for (const imp of extractCssImports(content)) {
      const resolved = resolveLocalAssetRef(current.file, imp);
      if (!resolved) continue;
      if (resolved === normalizedTokens) return true;
      if (resolved.toLowerCase().endsWith('.css') && files.has(resolved) && !visited.has(resolved)) {
        queue.push({ file: resolved, depth: current.depth + 1 });
      }
    }
  }
  return false;
}

/**
 * Idempotently inject `<link rel="stylesheet" href="..." />` into an entry HTML
 * document's `<head>`. Never duplicates if the HTML already links or imports
 * `tokens.css` directly (or transitively through linked CSS files when `files`
 * is provided), while ignoring HTML/CSS comments, `<script>`, and `<svg>` blocks.
 */
export function injectTokensStylesheetLink(
  html: string,
  href = './tokens.css',
  entryPath = 'index.html',
  tokensPath = 'tokens.css',
  files?: ReadonlyMap<string, string | Buffer> | Readonly<Record<string, string | Buffer>>,
): string {
  const normalizedEntry = normalizePosixPath(entryPath || 'index.html');
  const normalizedTokens = normalizePosixPath(tokensPath);
  const resolvedHref = resolveLocalAssetRef(entryPath, href) ?? normalizedTokens;
  const fileMap = files ? toFileMap(files, normalizedEntry) : undefined;
  const alreadyLinked = fileMap
    ? (
      entryLinksTokensTransitively(html, entryPath, normalizedTokens, fileMap)
      || entryLinksTokensTransitively(html, entryPath, resolvedHref, fileMap)
    )
    : (
      htmlLinksTokensDirectly(html, entryPath, normalizedTokens)
      || htmlLinksTokensDirectly(html, entryPath, resolvedHref)
    );
  if (alreadyLinked) {
    return html;
  }

  const linkTag = `<link rel="stylesheet" href="${href}" />`;
  // Mask comments, <script>, <svg>, and raw-text <style> bodies so string literals
  // or CSS comments like `</head>` never hijack head-tag insertion indices.
  const maskedForHeadPlacement = maskHtmlExcludedBlocks(html).replace(
    /<style\b[^>]*>[\s\S]*?(?:<\/style\s*>|$)/gi,
    match => maskSpanPreservingNewlines(match),
  );

  const headCloseMatch = /<\/head\s*>/i.exec(maskedForHeadPlacement);
  if (headCloseMatch) {
    const idx = headCloseMatch.index;
    const prevNewline = html.lastIndexOf('\n', idx - 1);
    const linePrefix = prevNewline === -1 ? html.slice(0, idx) : html.slice(prevNewline + 1, idx);
    if (/^[ \t]*$/.test(linePrefix)) {
      const insertion = `${linePrefix}  ${linkTag}\n`;
      const insertAt = prevNewline === -1 ? 0 : prevNewline + 1;
      return `${html.slice(0, insertAt)}${insertion}${html.slice(insertAt)}`;
    }
    return `${html.slice(0, idx)}${linkTag}${html.slice(idx)}`;
  }

  const headOpenMatch = /<head\b[^>]*>/i.exec(maskedForHeadPlacement);
  if (headOpenMatch) {
    const after = headOpenMatch.index + headOpenMatch[0].length;
    return `${html.slice(0, after)}\n  ${linkTag}${html.slice(after)}`;
  }

  const htmlOpenMatch = /<html\b[^>]*>/i.exec(maskedForHeadPlacement);
  if (htmlOpenMatch) {
    const after = htmlOpenMatch.index + htmlOpenMatch[0].length;
    return `${html.slice(0, after)}\n<head>\n  ${linkTag}\n</head>${html.slice(after)}`;
  }

  return `${linkTag}\n${html}`;
}

/**
 * Extract all CSS custom property (`--*`) declarations from a stylesheet,
 * separating non-empty definitions from explicitly emptied declarations (`--bg: ;`).
 */
export function extractCssCustomProperties(css: string): {
  nonEmpty: Map<string, string>;
  emptied: Set<string>;
} {
  const clean = maskCssComments(css);
  const nonEmpty = new Map<string, string>();
  const emptied = new Set<string>();

  let quote: string | null = null;
  let parenDepth = 0;
  let braceDepth = 0;
  let stmtStart = 0;

  const recordDecl = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('--')) return;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) return;
    const prop = trimmed.slice(0, colonIdx).trim();
    if (!/^--[a-zA-Z0-9_-]+$/.test(prop)) return;
    const val = trimmed.slice(colonIdx + 1).replace(/\s*!important\s*$/i, '').trim();
    if (val.length > 0) {
      nonEmpty.set(prop, val);
      emptied.delete(prop);
    } else if (!nonEmpty.has(prop)) {
      emptied.add(prop);
    }
  };

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quote) {
      if (ch === '\\' && i + 1 < clean.length) {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '(') {
      parenDepth++;
      continue;
    }
    if (ch === ')') {
      if (parenDepth > 0) parenDepth--;
      continue;
    }
    if (parenDepth > 0) continue;

    if (ch === '{') {
      braceDepth++;
      stmtStart = i + 1;
    } else if (ch === ';') {
      if (braceDepth > 0) recordDecl(clean.slice(stmtStart, i));
      stmtStart = i + 1;
    } else if (ch === '}') {
      if (braceDepth > 0) {
        recordDecl(clean.slice(stmtStart, i));
        braceDepth--;
      }
      stmtStart = i + 1;
    }
  }

  return { nonEmpty, emptied };
}

/**
 * Replace `var(--...)` calls (including nested fallback parentheses) with a
 * same-length placeholder (`$VAR$` + whitespace preserving newlines) and return
 * how many `var(--...)` references were found.
 */
function maskVarCalls(value: string): { masked: string; varCount: number } {
  let out = '';
  let i = 0;
  let varCount = 0;
  const re = /\bvar\s*\(/gi;

  while (i < value.length) {
    re.lastIndex = i;
    const match = re.exec(value);
    if (!match) {
      out += value.slice(i);
      break;
    }
    const start = match.index;
    const openParen = start + match[0].length - 1;
    // Find matching closing paren respecting quotes and nested parens.
    let depth = 1;
    let cursor = openParen + 1;
    let quote: string | null = null;
    while (cursor < value.length && depth > 0) {
      const ch = value[cursor];
      if (quote) {
        if (ch === '\\' && cursor + 1 < value.length) {
          cursor += 2;
          continue;
        }
        if (ch === quote) quote = null;
        cursor++;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '(') {
        depth++;
      } else if (ch === ')') {
        depth--;
      }
      cursor++;
    }
    const callText = value.slice(start, cursor);
    out += value.slice(i, start);
    if (/^var\s*\(\s*--/i.test(callText)) {
      varCount++;
      const placeholder = '$VAR$';
      const rest = callText.slice(placeholder.length);
      out += placeholder + maskSpanPreservingNewlines(rest);
    } else {
      out += callText;
    }
    i = cursor;
  }

  return { masked: out, varCount };
}

/**
 * Mask quoted strings, `url(...)`, and token-backed `color-mix(...)` calls so
 * literals inside `content: "#123"`, SVG data URIs, filter IDs (`url(#glow)`),
 * or token derivations (`color-mix(in srgb, var(--accent) 80%, #000)`) are not
 * flagged as hardcoded color literals.
 */
function maskNonColorLiteralContexts(value: string): string {
  // 1. Mask quoted strings preserving exact length and newlines.
  let out = '';
  let i = 0;
  while (i < value.length) {
    const ch = value[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let cursor = i + 1;
      while (cursor < value.length) {
        if (value[cursor] === '\\' && cursor + 1 < value.length) {
          cursor += 2;
          continue;
        }
        if (value[cursor] === quote) {
          cursor++;
          break;
        }
        cursor++;
      }
      out += maskSpanPreservingNewlines(value.slice(i, cursor));
      i = cursor;
      continue;
    }
    out += ch;
    i++;
  }

  // 2. Mask url(...) and token-backed color-mix(...) preserving exact length and newlines.
  const fnRe = /\b(url|color-mix)\s*\(/gi;
  let result = '';
  let pos = 0;
  while (pos < out.length) {
    fnRe.lastIndex = pos;
    const match = fnRe.exec(out);
    if (!match) {
      result += out.slice(pos);
      break;
    }
    const start = match.index;
    const fnName = match[1].toLowerCase();
    let depth = 1;
    let cursor = start + match[0].length;
    while (cursor < out.length && depth > 0) {
      if (out[cursor] === '(') depth++;
      else if (out[cursor] === ')') depth--;
      cursor++;
    }
    const span = out.slice(start, cursor);
    result += out.slice(pos, start);
    if (fnName === 'url' || span.includes('$VAR$')) {
      result += maskSpanPreservingNewlines(span);
    } else {
      result += span;
    }
    pos = cursor;
  }
  return result;
}

type ScanAccumulator = {
  hardcodedCount: number;
  tokenReferenceCount: number;
  occurrences: DesignSystemSoftWarningItem[];
};

function scanCssDeclarationValue(
  prop: string,
  rawValue: string,
  valueStartAbsOffset: number,
  filePath: string,
  lineStarts: number[],
  acc: ScanAccumulator,
): void {
  const cleanValue = rawValue.replace(/\s*!important\s*$/i, '');
  const trimmed = cleanValue.trim();
  if (!trimmed) return;

  const { masked: varMasked, varCount } = maskVarCalls(cleanValue);

  if (prop === 'font-family' || prop === 'font') {
    if (varCount > 0) {
      acc.tokenReferenceCount += varCount;
      return;
    }
    const lower = trimmed.toLowerCase();
    if (CSS_GLOBAL_KEYWORDS.has(lower)) return;
    // Skip CSS system font keywords for shorthand `font:` (e.g. `font: menu`).
    if (prop === 'font' && /^(?:caption|icon|menu|message-box|small-caption|status-bar)$/.test(lower)) return;
    const firstNonSpace = cleanValue.search(/\S/);
    const line = offsetToLine(lineStarts, valueStartAbsOffset + Math.max(0, firstNonSpace));
    acc.hardcodedCount++;
    acc.occurrences.push({
      file: filePath,
      line,
      kind: 'font-family',
      property: prop,
      literal: trimmed.replace(/\s+/g, ' ').slice(0, 80),
    });
    return;
  }

  const sanitized = maskNonColorLiteralContexts(varMasked);
  const hasColorFunctionOrGradient = /\b(?:rgba?|hsla?|color-mix|(?:repeating-)?(?:linear|radial|conic)-gradient)\s*\(/i.test(cleanValue);
  if (varCount > 0 && (COLOR_PROPERTIES.has(prop) || hasColorFunctionOrGradient)) {
    acc.tokenReferenceCount += varCount;
  }

  const hexRe = /(?<![\w-])#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![\w-])/g;
  for (const match of sanitized.matchAll(hexRe)) {
    const absOffset = valueStartAbsOffset + (match.index ?? 0);
    acc.hardcodedCount++;
    acc.occurrences.push({
      file: filePath,
      line: offsetToLine(lineStarts, absOffset),
      kind: 'color',
      property: prop,
      literal: match[0],
    });
  }

  const funcColorRe = /\b(?:rgba?|hsla?)\s*\([^()]*\)/gi;
  for (const match of sanitized.matchAll(funcColorRe)) {
    if (match[0].includes('$VAR$')) continue;
    const absOffset = valueStartAbsOffset + (match.index ?? 0);
    acc.hardcodedCount++;
    acc.occurrences.push({
      file: filePath,
      line: offsetToLine(lineStarts, absOffset),
      kind: 'color',
      property: prop,
      literal: match[0].replace(/\s+/g, ' ').slice(0, 60),
    });
  }
}

function scanCssSlice(
  css: string,
  baseOffset: number,
  filePath: string,
  lineStarts: number[],
  isInlineStyle: boolean,
  acc: ScanAccumulator,
): void {
  const clean = maskCssComments(css);
  const blockStack: Array<'decls' | 'group' | 'skip'> = isInlineStyle ? ['decls'] : [];

  let quote: string | null = null;
  let parenDepth = 0;
  let stmtStart = 0;

  const inspectStatement = (start: number, end: number) => {
    if (blockStack.at(-1) !== 'decls' || blockStack.includes('skip')) return;
    const segment = clean.slice(start, end);
    const colonIdx = segment.indexOf(':');
    if (colonIdx === -1) return;
    const rawProp = segment.slice(0, colonIdx).trim();
    if (!rawProp || rawProp.startsWith('--') || !/^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(rawProp)) return;
    const prop = rawProp.toLowerCase();
    const rawValue = segment.slice(colonIdx + 1);
    scanCssDeclarationValue(prop, rawValue, baseOffset + start + colonIdx + 1, filePath, lineStarts, acc);
  };

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quote) {
      if (ch === '\\' && i + 1 < clean.length) {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '(') {
      parenDepth++;
      continue;
    }
    if (ch === ')') {
      if (parenDepth > 0) parenDepth--;
      continue;
    }
    if (parenDepth > 0) continue;

    if (!isInlineStyle && ch === '{') {
      const header = clean.slice(stmtStart, i).trim();
      if (SKIP_AT_RULE_BLOCKS.test(header)) blockStack.push('skip');
      else if (GROUP_AT_RULE_BLOCKS.test(header)) blockStack.push('group');
      else blockStack.push('decls');
      stmtStart = i + 1;
    } else if (ch === ';') {
      inspectStatement(stmtStart, i);
      stmtStart = i + 1;
    } else if (!isInlineStyle && ch === '}') {
      inspectStatement(stmtStart, i);
      blockStack.pop();
      stmtStart = i + 1;
    }
  }

  if (isInlineStyle && stmtStart < clean.length) {
    inspectStatement(stmtStart, clean.length);
  }
}

function isChartElementTag(tagName: string, attrsSource: string): boolean {
  if (tagName === 'canvas') return true;
  if (/\bdata-(?:chart(?:-[\w-]*)?|series|viz|echarts|plotly|highcharts|bar|point)\b/i.test(attrsSource)) {
    return true;
  }
  const classMatch = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrsSource);
  const classValue = classMatch?.[1] ?? classMatch?.[2] ?? '';
  return /\b(?:chart-data|inline-chart-data)\b/i.test(classValue);
}

const VOID_HTML_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

function scanHtmlForHardcodedLiterals(html: string, filePath: string, acc: ScanAccumulator): void {
  const lineStarts = buildLineStarts(html);
  const masked = maskHtmlExcludedBlocks(html);

  // 1. Scan <style>...</style> blocks outside <svg> and <script>.
  const styleBlockRe = /<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi;
  let withoutStyleBlocks = '';
  let lastIndex = 0;

  for (const match of masked.matchAll(styleBlockRe)) {
    const matchStart = match.index ?? 0;
    const matchEnd = matchStart + match[0].length;
    withoutStyleBlocks += masked.slice(lastIndex, matchStart);
    withoutStyleBlocks += maskSpanPreservingNewlines(match[0]);
    lastIndex = matchEnd;

    const openAttrs = match[1] ?? '';
    if (/\bdata-(?:chart|viz|series|echarts|plotly)\b/i.test(openAttrs)) continue;
    const contentOffset = matchStart + match[0].indexOf('>') + 1;
    scanCssSlice(match[2] ?? '', contentOffset, filePath, lineStarts, false, acc);
  }
  withoutStyleBlocks += masked.slice(lastIndex);

  // 2. Scan inline style="..." attributes on non-SVG, non-chart HTML elements.
  const openStack: Array<{ tagName: string; isChart: boolean }> = [];
  let chartDepth = 0;
  let i = 0;
  while (i < withoutStyleBlocks.length) {
    const lt = withoutStyleBlocks.indexOf('<', i);
    if (lt === -1) break;
    const nextChar = withoutStyleBlocks[lt + 1];
    if (!nextChar) break;
    // Closing tag </tag>
    if (nextChar === '/') {
      const gt = findTagEnd(withoutStyleBlocks, lt + 2);
      if (gt === -1) break;
      const closeMatch = /^<\/([a-zA-Z][\w:-]*)/.exec(withoutStyleBlocks.slice(lt, gt + 1));
      if (closeMatch) {
        const closingName = closeMatch[1].toLowerCase();
        for (let s = openStack.length - 1; s >= 0; s--) {
          if (openStack[s].tagName === closingName) {
            for (let k = openStack.length - 1; k >= s; k--) {
              if (openStack[k].isChart) chartDepth--;
            }
            openStack.length = s;
            break;
          }
        }
      }
      i = gt + 1;
      continue;
    }
    if (!/[a-zA-Z]/.test(nextChar)) {
      i = lt + 1;
      continue;
    }
    const gt = findTagEnd(withoutStyleBlocks, lt + 1);
    if (gt === -1) break;
    const tagSource = withoutStyleBlocks.slice(lt, gt + 1);
    const nameMatch = /^<([a-zA-Z][\w:-]*)/.exec(tagSource);
    if (nameMatch) {
      const tagName = nameMatch[1].toLowerCase();
      const attrsPart = tagSource.slice(nameMatch[0].length);
      const selfClosing = /\/\s*>$/.test(tagSource) || VOID_HTML_TAGS.has(tagName);
      const elementIsChart = isChartElementTag(tagName, attrsPart);
      if (!elementIsChart && chartDepth === 0) {
        const styleAttrRe = /(?:^|\s)style\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
        for (const attrMatch of attrsPart.matchAll(styleAttrRe)) {
          const val = attrMatch[1] ?? attrMatch[2] ?? '';
          const rawMatch = attrMatch[0];
          const quoteIdx = rawMatch.search(/["']/);
          if (quoteIdx === -1) continue;
          const valOffset = lt + nameMatch[0].length + (attrMatch.index ?? 0) + quoteIdx + 1;
          scanCssSlice(val, valOffset, filePath, lineStarts, true, acc);
        }
      }
      if (!selfClosing) {
        openStack.push({ tagName, isChart: elementIsChart });
        if (elementIsChart) chartDepth++;
      }
    }
    i = gt + 1;
  }
}

function scanCssFileForHardcodedLiterals(css: string, filePath: string, acc: ScanAccumulator): void {
  const lineStarts = buildLineStarts(css);
  scanCssSlice(css, 0, filePath, lineStarts, false, acc);
}

function extractCssCustomPropertiesTransitively(
  tokensFile: string,
  files: Map<string, string>,
): {
  nonEmpty: Map<string, string>;
  emptied: Set<string>;
  tokenFiles: Set<string>;
} {
  const nonEmpty = new Map<string, string>();
  const emptied = new Set<string>();
  const visited = new Set<string>();

  const visit = (file: string, depth: number) => {
    if (visited.has(file) || depth > MAX_IMPORT_DEPTH) return;
    visited.add(file);
    const content = files.get(file);
    if (!content) return;
    // Follow local CSS @import edges first so cascade order matches CSS semantics
    // (imported base tokens load before declarations in the importing file).
    for (const imp of extractCssImports(content)) {
      const resolved = resolveLocalAssetRef(file, imp);
      if (resolved && resolved.toLowerCase().endsWith('.css') && files.has(resolved) && !visited.has(resolved)) {
        visit(resolved, depth + 1);
      }
    }
    const extracted = extractCssCustomProperties(content);
    for (const [prop, val] of extracted.nonEmpty) {
      nonEmpty.set(prop, val);
      emptied.delete(prop);
    }
    for (const prop of extracted.emptied) {
      nonEmpty.delete(prop);
      emptied.add(prop);
    }
  };

  visit(tokensFile, 0);
  return { nonEmpty, emptied, tokenFiles: visited };
}

function findTokensFile(files: Map<string, string>): string | null {
  if (files.has('tokens.css')) return 'tokens.css';
  const sorted = [...files.keys()].sort((a, b) => a.localeCompare(b));
  return sorted.find(p => /(?:^|\/)tokens\.css$/i.test(p)) ?? null;
}

/**
 * Pure deterministic Design System audit for Design Studio projects.
 *
 * Activates whenever `designSystemId` is set OR the project contains `tokens.css`.
 * - Hard diagnostics fail check/verify:
 *   1. Entry HTML fails to link/import `tokens.css`.
 *   2. `tokens.css` was deleted while `designSystemId` is bound, or `tokens.css`
 *      defines zero non-empty `--*` custom properties, or core/baseline `--*`
 *      tokens were wiped/emptied. Adding new tokens or modifying values passes.
 * - Soft warnings are strictly non-blocking and flag high ratios (>30% and >=5)
 *   of hardcoded hex/rgb/hsl color or raw font-family literals outside
 *   `tokens.css`, `<svg>`, and inline `<script>` / chart data blocks.
 */
export function auditDesignSystem(input: DesignSystemAuditInput): DesignSystemAuditResult {
  const entry = normalizePosixPath(input.entry || 'index.html');
  const files = toFileMap(input.files, entry);
  const designSystemId = input.designSystemId?.trim() || null;
  const tokensFile = findTokensFile(files);

  if (!tokensFile && (!designSystemId || input.expectedTokensCss === '')) {
    return {
      applicable: false,
      ok: true,
      designSystemId: designSystemId,
      tokensFile: null,
      tokensLinked: false,
      definedTokenCount: 0,
      hardDiagnostics: [],
      softWarnings: [],
      issues: [],
      warnings: [],
    };
  }

  const hardDiagnostics: DesignSystemHardDiagnostic[] = [];
  const softWarnings: DesignSystemSoftWarning[] = [];
  const expectedTokensPath = tokensFile ?? 'tokens.css';
  const entryHtml = files.get(entry);
  let tokensLinked = false;
  let definedTokenCount = 0;
  let tokenFiles = new Set<string>();

  // 1. Check tokens.css presence & core custom property integrity.
  if (!tokensFile) {
    // Only fail missing tokens.css when a DS is bound (and expected to have tokens.css).
    if (designSystemId && input.expectedTokensCss !== '') {
      hardDiagnostics.push({
        code: 'TOKENS_FILE_MISSING',
        file: 'tokens.css',
        message: `Design system "${designSystemId}" is bound to this project, but tokens.css is missing. Restore tokens.css from the design system.`,
      });
    }
  } else {
    const current = extractCssCustomPropertiesTransitively(tokensFile, files);
    tokenFiles = current.tokenFiles;
    definedTokenCount = current.nonEmpty.size;

    if (current.nonEmpty.size === 0) {
      hardDiagnostics.push({
        code: 'TOKENS_EMPTY',
        file: tokensFile,
        message: `${tokensFile} defines no non-empty CSS custom properties (--*). Restore the design tokens.`,
      });
    } else if (input.expectedTokensCss) {
      const baseline = extractCssCustomProperties(input.expectedTokensCss);
      if (baseline.nonEmpty.size > 0) {
        const expectedCore = CORE_DESIGN_TOKENS.filter(token => baseline.nonEmpty.has(token));
        const missingCore = expectedCore.filter(token => !current.nonEmpty.has(token));
        const missingBaseline = [...baseline.nonEmpty.keys()].filter(token => !current.nonEmpty.has(token));
        const missingRatio = missingBaseline.length / baseline.nonEmpty.size;

        if (missingCore.length > 0) {
          hardDiagnostics.push({
            code: 'CORE_TOKENS_WIPED',
            file: tokensFile,
            missingTokens: missingCore,
            message: `${tokensFile} is missing or emptied core design system token(s): ${missingCore.join(', ')}. Preserve core --* custom properties (adding new tokens or adjusting values is allowed).`,
          });
        } else if (missingRatio > 0.5) {
          const sample = missingBaseline.slice(0, 8).join(', ');
          hardDiagnostics.push({
            code: 'CORE_TOKENS_WIPED',
            file: tokensFile,
            missingTokens: missingBaseline.slice(0, 12),
            message: `${tokensFile} removed or emptied ${missingBaseline.length} of ${baseline.nonEmpty.size} design system tokens (${sample}${missingBaseline.length > 8 ? ', ...' : ''}). Restore the design system tokens.`,
          });
        }
      }
    } else {
      const emptiedCore = CORE_DESIGN_TOKENS.filter(token => current.emptied.has(token));
      if (emptiedCore.length > 0) {
        hardDiagnostics.push({
          code: 'CORE_TOKENS_WIPED',
          file: tokensFile,
          missingTokens: emptiedCore,
          message: `${tokensFile} emptied core CSS custom property value(s): ${emptiedCore.join(', ')}.`,
        });
      }
    }
  }

  // 2. Check entry HTML links or imports tokens.css (directly or via linked CSS @import).
  if (entryHtml !== undefined) {
    tokensLinked = entryLinksTokensTransitively(entryHtml, entry, expectedTokensPath, files);
    if (!tokensLinked) {
      const recommendedHref = tokensCssHrefForEntry(entry, expectedTokensPath);
      hardDiagnostics.push({
        code: 'TOKENS_LINK_MISSING',
        file: entry,
        message: `Entry HTML "${entry}" does not link or @import "${expectedTokensPath}". Add <link rel="stylesheet" href="${recommendedHref}" /> inside <head>.`,
      });
    }
  }

  // 3. Soft warning scan: hardcoded color & font-family literals outside tokens.css, <svg>, and chart/script blocks.
  const acc: ScanAccumulator = { hardcodedCount: 0, tokenReferenceCount: 0, occurrences: [] };
  const sortedPaths = [...files.keys()].sort((a, b) => a.localeCompare(b));
  for (const filePath of sortedPaths) {
    if (filePath === tokensFile || tokenFiles.has(filePath) || /(?:^|\/)tokens\.css$/i.test(filePath)) continue;
    if (/(?:^|\/)(?:vendor|node_modules)\//i.test(filePath) || /\.min\.css$/i.test(filePath)) continue;
    const ext = path.posix.extname(filePath).toLowerCase();
    const content = files.get(filePath) ?? '';
    if (ext === '.html' || ext === '.htm') {
      scanHtmlForHardcodedLiterals(content, filePath, acc);
    } else if (ext === '.css') {
      scanCssFileForHardcodedLiterals(content, filePath, acc);
    }
  }

  const denominator = acc.hardcodedCount + acc.tokenReferenceCount;
  const hardcodedRatio = denominator > 0 ? Number((acc.hardcodedCount / denominator).toFixed(3)) : 0;
  if (acc.hardcodedCount >= MIN_HARDCODED_WARNING_COUNT && hardcodedRatio > MIN_HARDCODED_WARNING_RATIO) {
    const truncated = acc.occurrences.length > MAX_SOFT_WARNING_OCCURRENCES;
    const limited = acc.occurrences.slice(0, MAX_SOFT_WARNING_OCCURRENCES);
    const pct = Math.round(hardcodedRatio * 100);
    const sampleRefs = limited
      .slice(0, 5)
      .map(item => `${item.file}:${item.line} (${item.property}: ${item.literal})`)
      .join(', ');
    softWarnings.push({
      code: 'HARDCODED_DESIGN_LITERALS',
      message: `Design system token adherence warning (non-blocking): found ${acc.hardcodedCount} hardcoded color/font literal(s) (${pct}% of color/font styling) outside ${expectedTokensPath}, e.g. ${sampleRefs}. Prefer consuming var(--...) tokens from ${expectedTokensPath}.`,
      hardcodedCount: acc.hardcodedCount,
      tokenReferenceCount: acc.tokenReferenceCount,
      hardcodedRatio,
      occurrences: limited,
      totalOccurrences: acc.occurrences.length,
      truncated,
    });
  }

  const issues = hardDiagnostics.map(d => d.message);
  const warnings = softWarnings.map(w => w.message);

  return {
    applicable: true,
    ok: hardDiagnostics.length === 0,
    designSystemId,
    tokensFile,
    tokensLinked,
    definedTokenCount,
    hardDiagnostics,
    softWarnings,
    issues,
    warnings,
  };
}
