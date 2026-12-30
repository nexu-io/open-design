import {
  dirnamePosix,
  DYNAMIC_ASSET_SUFFIX_RE,
  isRemoteOrSpecialUri,
  STRING_WITH_EXTENSION_RE,
  stripQueryAndHash,
} from './paths.ts';
import type { BundleResolver, ImportMapData } from './resolver.ts';

const JS_PREFIX_KEYWORDS = new Set([
  'return', 'throw', 'typeof', 'void', 'delete', 'await', 'yield',
  'case', 'default', 'else', 'in', 'of', 'instanceof', 'new', 'export',
]);

const JS_PRE_REGEX_OPERATORS = new Set([
  '(', '[', '{', ',', ';', ':', '?', '=', '!', '~', '&', '|', '^', '+', '-', '*', '%', '<', '>', '/', '=>',
]);

type JsToken =
  | { kind: 'id'; text: string; start: number; end: number }
  | { kind: 'str'; value: string; start: number; end: number }
  | { kind: 'tpl'; quasis: string[]; hasExpr: boolean; start: number; end: number }
  | { kind: 'op'; text: string; start: number; end: number };

function scanJsTokens(code: string): JsToken[] {
  const tokens: JsToken[] = [];
  const len = code.length;
  let i = 0;

  const regexAllowedBefore = (): boolean => {
    const prev = tokens[tokens.length - 1];
    if (!prev) return true;
    if (prev.kind === 'op') return JS_PRE_REGEX_OPERATORS.has(prev.text);
    if (prev.kind === 'id') return JS_PREFIX_KEYWORDS.has(prev.text);
    return false;
  };

  const readEscapeChar = (): string => {
    i += 1;
    if (i >= len) return '';
    const ch = code[i]!;
    i += 1;
    if (ch === 'n') return '\n';
    if (ch === 'r') return '\r';
    if (ch === 't') return '\t';
    if (ch === 'x' && i + 2 <= len) {
      const hex = code.slice(i, i + 2);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        i += 2;
        return String.fromCharCode(parseInt(hex, 16));
      }
    }
    if (ch === 'u' && i < len) {
      if (code[i] === '{') {
        const close = code.indexOf('}', i + 1);
        if (close > i + 1 && close - i <= 8) {
          const hex = code.slice(i + 1, close);
          if (/^[0-9a-fA-F]+$/.test(hex)) {
            i = close + 1;
            return String.fromCodePoint(parseInt(hex, 16));
          }
        }
      } else if (i + 4 <= len) {
        const hex = code.slice(i, i + 4);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          i += 4;
          return String.fromCharCode(parseInt(hex, 16));
        }
      }
    }
    return ch;
  };

  const readTemplate = () => {
    const start = i;
    i += 1;
    const quasis: string[] = [];
    let current = '';
    let hasExpr = false;

    while (i < len) {
      const ch = code[i]!;
      if (ch === '`') {
        i += 1;
        quasis.push(current);
        tokens.push({ kind: 'tpl', quasis, hasExpr, start, end: i });
        return;
      }
      if (ch === '\\') {
        current += readEscapeChar();
        continue;
      }
      if (ch === '$' && code[i + 1] === '{') {
        hasExpr = true;
        quasis.push(current);
        current = '';
        i += 2;
        let braceDepth = 1;
        while (i < len && braceDepth > 0) {
          const inner = code[i]!;
          if (inner === '{') { braceDepth += 1; i += 1; }
          else if (inner === '}') { braceDepth -= 1; i += 1; }
          else if (inner === "'" || inner === '"') {
            const quote = inner;
            i += 1;
            while (i < len && code[i] !== quote) i += code[i] === '\\' ? 2 : 1;
            if (i < len) i += 1;
          } else if (inner === '`') {
            readTemplate();
          } else if (inner === '/' && code[i + 1] === '/') {
            const nl = code.indexOf('\n', i + 2);
            i = nl < 0 ? len : nl + 1;
          } else if (inner === '/' && code[i + 1] === '*') {
            const close = code.indexOf('*/', i + 2);
            i = close < 0 ? len : close + 2;
          } else {
            i += 1;
          }
        }
        continue;
      }
      current += ch;
      i += 1;
    }

    quasis.push(current);
    tokens.push({ kind: 'tpl', quasis, hasExpr, start, end: i });
  };

  while (i < len) {
    const ch = code[i]!;
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i += 1; continue; }

    if (ch === '/') {
      const next = code[i + 1];
      if (next === '/') {
        const nl = code.indexOf('\n', i + 2);
        i = nl < 0 ? len : nl + 1;
        continue;
      }
      if (next === '*') {
        const close = code.indexOf('*/', i + 2);
        i = close < 0 ? len : close + 2;
        continue;
      }
      if (regexAllowedBefore()) {
        i += 1;
        let inClass = false;
        while (i < len) {
          const rc = code[i]!;
          if (rc === '\\') { i += 2; continue; }
          if (rc === '[') inClass = true;
          else if (rc === ']') inClass = false;
          else if (rc === '/' && !inClass) {
            i += 1;
            while (i < len && /[a-zA-Z]/.test(code[i]!)) i += 1;
            break;
          } else if (rc === '\n' || rc === '\r') break;
          i += 1;
        }
        tokens.push({ kind: 'id', text: '<regex>', start: i, end: i });
        continue;
      }
    }

    if (ch === "'" || ch === '"') {
      const quote = ch;
      const start = i;
      i += 1;
      let val = '';
      while (i < len) {
        const sc = code[i]!;
        if (sc === quote) { i += 1; break; }
        if (sc === '\\') { val += readEscapeChar(); continue; }
        if (sc === '\n' || sc === '\r') break;
        val += sc;
        i += 1;
      }
      tokens.push({ kind: 'str', value: val, start, end: i });
      continue;
    }

    if (ch === '`') { readTemplate(); continue; }

    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < len && /[A-Za-z0-9_$]/.test(code[i]!)) i += 1;
      tokens.push({ kind: 'id', text: code.slice(start, i), start, end: i });
      continue;
    }

    if (/[0-9]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < len && /[0-9a-fA-FxXoObBn._]/.test(code[i]!)) i += 1;
      tokens.push({ kind: 'id', text: '<num>', start, end: i });
      continue;
    }

    if (ch === '=' && code[i + 1] === '>') {
      tokens.push({ kind: 'op', text: '=>', start: i, end: i + 2 });
      i += 2;
      continue;
    }

    tokens.push({ kind: 'op', text: ch, start: i, end: i + 1 });
    i += 1;
  }
  return tokens;
}

function isModuleSpecPosition(tokens: readonly JsToken[], idx: number): boolean {
  const prev = idx > 0 ? tokens[idx - 1] : undefined;
  const prev2 = idx > 1 ? tokens[idx - 2] : undefined;
  const prev3 = idx > 2 ? tokens[idx - 3] : undefined;
  const prev4 = idx > 3 ? tokens[idx - 4] : undefined;

  if (prev?.kind === 'id' && (prev.text === 'from' || prev.text === 'import')) return true;
  if (
    prev?.kind === 'op' && prev.text === '('
    && prev2?.kind === 'id'
    && (prev2.text === 'import' || prev2.text === 'require' || prev2.text === 'Worker' || prev2.text === 'SharedWorker' || prev2.text === 'importScripts' || prev2.text === 'URL')
  ) {
    return true;
  }
  if (
    prev?.kind === 'op' && prev.text === '('
    && prev2?.kind === 'id' && prev2.text === 'register'
    && prev3?.kind === 'op' && prev3.text === '.'
    && prev4?.kind === 'id' && prev4.text === 'serviceWorker'
  ) {
    return true;
  }
  return false;
}

export function looksLikeExplicitAssetString(val: string): boolean {
  if (!val || val.length > 260 || /[\r\n]/.test(val)) return false;
  if (isRemoteOrSpecialUri(val)) return false;
  return val.startsWith('./') || val.startsWith('../') || val.startsWith('/') || STRING_WITH_EXTENSION_RE.test(val);
}

export function extractJsReferences(
  code: string,
  fromJsPath: string,
  entryPath: string,
  importMaps: readonly ImportMapData[],
  resolver: BundleResolver,
): string[] {
  const jsDir = dirnamePosix(fromJsPath);
  const entryDir = dirnamePosix(entryPath);
  const tokens = scanJsTokens(code);
  const found = new Set<string>();
  const extraDirs = entryDir ? [entryDir] : [];

  const addSpec = (spec: string) => {
    const modHit = resolver.resolveModule(jsDir, spec, fromJsPath, importMaps);
    if (modHit) found.add(modHit);
    const assetHit = resolver.resolveExact(jsDir, spec, extraDirs);
    if (assetHit) found.add(assetHit);
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok.kind === 'str') {
      const val = tok.value;
      if (isModuleSpecPosition(tokens, i)) addSpec(val);
      else if (looksLikeExplicitAssetString(val)) {
        const hit = resolver.resolveExact(jsDir, val, extraDirs);
        if (hit) found.add(hit);
      }
      const nextOp = tokens[i + 1];
      if (nextOp?.kind === 'op' && nextOp.text === '+') {
        for (let j = i + 2; j < Math.min(tokens.length, i + 10); j += 1) {
          const tail = tokens[j]!;
          if (tail.kind === 'op' && (tail.text === ';' || tail.text === ',' || tail.text === ')' || tail.text === '}')) break;
          const prevBeforeTail = tokens[j - 1];
          if (
            tail.kind === 'str'
            && prevBeforeTail?.kind === 'op' && prevBeforeTail.text === '+'
            && DYNAMIC_ASSET_SUFFIX_RE.test(stripQueryAndHash(tail.value))
          ) {
            for (const matched of resolver.resolvePattern(jsDir, val, tail.value, extraDirs)) found.add(matched);
          }
        }
      }
      continue;
    }

    if (tok.kind === 'tpl') {
      if (!tok.hasExpr && tok.quasis.length === 1) {
        const single = tok.quasis[0]!;
        if (isModuleSpecPosition(tokens, i)) addSpec(single);
        else if (looksLikeExplicitAssetString(single)) {
          const hit = resolver.resolveExact(jsDir, single, extraDirs);
          if (hit) found.add(hit);
        }
      } else if (tok.hasExpr && tok.quasis.length >= 2) {
        const prefix = tok.quasis[0] ?? '';
        const suffix = tok.quasis[tok.quasis.length - 1] ?? '';
        for (const matched of resolver.resolvePattern(jsDir, prefix, suffix, extraDirs)) found.add(matched);
      }
    }
  }
  return [...found];
}
