export function isCommentLine(line: string): boolean {
  const trimmed = line.trim();
  return (
    trimmed.startsWith('//') ||
    trimmed.startsWith('/*') ||
    trimmed.startsWith('*') ||
    trimmed.startsWith('#')
  );
}

/**
 * Compute starting character offset of each line in `content`.
 */
export function buildLineOffsets(lines: readonly string[]): number[] {
  const offsets: number[] = [];
  let pos = 0;
  for (let i = 0; i < lines.length; i++) {
    offsets.push(pos);
    pos += lines[i].length + 1; // +1 for '\n'
  }
  return offsets;
}

/**
 * Advance `i` past a single/double/template string literal starting at `src[i]`.
 * Handles `${ ... }` interpolation inside template literals recursively.
 */
function skipStringLiteral(src: string, start: number): number {
  const quote = src[start];
  let i = start + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (quote === '`' && ch === '$' && src[i + 1] === '{') {
      i += 2;
      let braceDepth = 1;
      while (i < src.length && braceDepth > 0) {
        const c = src[i];
        const next = src[i + 1];
        if (c === '/' && next === '/') {
          i += 2;
          while (i < src.length && src[i] !== '\n') i++;
          continue;
        }
        if (c === '/' && next === '*') {
          i += 2;
          while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
          i += 2;
          continue;
        }
        if (c === '\'' || c === '"' || c === '`') {
          i = skipStringLiteral(src, i);
          continue;
        }
        if (c === '{') braceDepth++;
        else if (c === '}') braceDepth--;
        i++;
      }
      continue;
    }
    if (ch === quote) return i + 1;
    i++;
  }
  return i;
}

/**
 * Extract the balanced call argument text inside `(...)` starting at `openParenIdx`,
 * skipping JS/TS comments and string/template literals.
 */
export function extractBalancedParenContent(content: string, openParenIdx: number): string | null {
  if (content[openParenIdx] !== '(') return null;
  let depth = 0;
  let i = openParenIdx;
  while (i < content.length) {
    const ch = content[i];
    const next = content[i + 1];
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < content.length && content[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < content.length && !(content[i] === '*' && content[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      i = skipStringLiteral(content, i);
      continue;
    }
    if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0) return content.slice(openParenIdx + 1, i);
    }
    i++;
  }
  return null;
}

/**
 * Strip JS/TS single-line and block comments while preserving string literals.
 */
export function stripJsComments(source: string): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      const end = skipStringLiteral(source, i);
      out += source.slice(i, end);
      i = end;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Split a balanced argument list by top-level commas (outside nested parens/braces/brackets/strings).
 */
export function splitTopLevelArgs(argList: string): string[] {
  const args: string[] = [];
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let start = 0;
  let i = 0;
  while (i < argList.length) {
    const ch = argList[i];
    const next = argList[i + 1];
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < argList.length && argList[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < argList.length && !(argList[i] === '*' && argList[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      i = skipStringLiteral(argList, i);
      continue;
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '{') braceDepth++;
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === '[') bracketDepth++;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === ',' && parenDepth === 0 && braceDepth === 0 && bracketDepth === 0) {
      args.push(argList.slice(start, i));
      start = i + 1;
    }
    i++;
  }
  const tail = argList.slice(start);
  if (tail.trim().length > 0) args.push(tail);
  return args;
}

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'in',
  'of',
  'typeof',
  'void',
  'delete',
  'await',
  'yield',
  'else',
  'do',
]);

const CONTROL_FLOW_KEYWORDS = new Set(['if', 'while', 'for', 'switch', 'with']);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isRegexStartContext(prevNonWs: string, prevWord: string): boolean {
  if (!prevNonWs) return true;
  if ('(,=:[!&|?{};~^+-*%<>'.includes(prevNonWs)) return true;
  if (REGEX_PRECEDING_KEYWORDS.has(prevWord)) return true;
  return false;
}

function skipRegexLiteral(src: string, start: number, limit: number): number | null {
  let i = start + 1;
  let inClass = false;
  while (i < limit) {
    const ch = src[i];
    if (ch === '\n' || ch === '\r') return null;
    if (ch === '\\') {
      if (i + 1 >= limit || src[i + 1] === '\n' || src[i + 1] === '\r') return null;
      i += 2;
      continue;
    }
    if (ch === '[') inClass = true;
    else if (ch === ']' && inClass) inClass = false;
    else if (ch === '/' && !inClass) {
      i++;
      while (i < limit && /[a-zA-Z]/.test(src[i])) i++;
      return i;
    }
    i++;
  }
  return null;
}

/**
 * Replace string/template literal contents with spaces of equal length so
 * identifier/operator regexes ignore string text while keeping exact indices.
 */
function maskStringLiteralsSameLength(source: string): string {
  const parts: string[] = [];
  let segStart = 0;
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\'' || ch === '"' || ch === '`') {
      if (i > segStart) parts.push(source.slice(segStart, i));
      const end = skipStringLiteral(source, i);
      parts.push(' '.repeat(end - i));
      i = end;
      segStart = i;
      continue;
    }
    i++;
  }
  if (segStart < source.length) parts.push(source.slice(segStart));
  return parts.join('');
}

function hasBareReassignment(maskedCode: string, varName: string): boolean {
  const escaped = escapeRegExp(varName);
  const assignRe = new RegExp(
    `(?:^|[^\\w$.])${escaped}\\s*(?:=(?![=>])|[+\\-*/%&|^]=|\\?\\?=|\\|\\|=|&&=)`,
  );
  return assignRe.test(maskedCode);
}

function headerBindsIdentifier(rawHeader: string, varName: string): boolean {
  const masked = maskStringLiteralsSameLength(rawHeader).trim();
  if (!masked) return false;
  const escaped = escapeRegExp(varName);

  const forMatch = masked.match(/\bfor\s*(?:await\s*)?\(([^)]*)\)\s*$/);
  if (forMatch) {
    return new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\b`).test(forMatch[1]);
  }

  const catchMatch = masked.match(/\bcatch\s*\(([^)]*)\)\s*$/);
  if (catchMatch) {
    return new RegExp(`(?:^|[^\\w$.])${escaped}\\b`).test(catchMatch[1]);
  }

  if (new RegExp(`(?:^|[^\\w$.])${escaped}\\s*=>$`).test(masked)) {
    return true;
  }

  const withoutArrow = masked.replace(/\s*=>\s*$/, '');
  const closeIdx = withoutArrow.lastIndexOf(')');
  if (closeIdx === -1) return false;

  let depth = 0;
  let openIdx = -1;
  for (let i = closeIdx; i >= 0; i--) {
    const ch = withoutArrow[i];
    if (ch === ')') depth++;
    else if (ch === '(') {
      depth--;
      if (depth === 0) {
        openIdx = i;
        break;
      }
    }
  }
  if (openIdx === -1) return false;

  const beforeParen = withoutArrow.slice(0, openIdx).trimEnd();
  const prevWordMatch = beforeParen.match(/([A-Za-z_$][A-Za-z0-9_$]*)$/);
  if (prevWordMatch && CONTROL_FLOW_KEYWORDS.has(prevWordMatch[1])) {
    return false;
  }

  const paramList = withoutArrow.slice(openIdx + 1, closeIdx);
  const identRe = new RegExp(`(?:^|[^\\w$.])${escaped}\\b`);
  for (const param of splitTopLevelArgs(paramList)) {
    // Strip default value and TS type annotation (keeping binding pattern / destructuring).
    let bindingEnd = param.length;
    let pDepth = 0;
    let bDepth = 0;
    let brDepth = 0;
    for (let i = 0; i < param.length; i++) {
      const ch = param[i];
      if (ch === '(') pDepth++;
      else if (ch === ')') pDepth = Math.max(0, pDepth - 1);
      else if (ch === '[') bDepth++;
      else if (ch === ']') bDepth = Math.max(0, bDepth - 1);
      else if (ch === '{') brDepth++;
      else if (ch === '}') brDepth = Math.max(0, brDepth - 1);
      else if ((ch === ':' || ch === '=') && pDepth === 0 && bDepth === 0 && brDepth === 0) {
        bindingEnd = i;
        break;
      }
    }
    const binding = param.slice(0, bindingEnd);
    if (identRe.test(binding)) return true;
  }
  return false;
}

function findEqualsAfterDecl(masked: string, start: number): number {
  let angle = 0;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  for (let i = start; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === '<') angle++;
    else if (ch === '>' && angle > 0) angle--;
    else if (ch === '(') paren++;
    else if (ch === ')' && paren > 0) paren--;
    else if (ch === '[') bracket++;
    else if (ch === ']' && bracket > 0) bracket--;
    else if (ch === '{') brace++;
    else if (ch === '}' && brace > 0) brace--;
    else if (angle === 0 && paren === 0 && bracket === 0 && brace === 0) {
      if (ch === '=' && masked[i + 1] !== '=' && masked[i + 1] !== '>') return i;
      if (ch === ';' || ch === ',' || ch === '\n') return -1;
    }
  }
  return -1;
}

function findInitializerEnd(masked: string, start: number): number {
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let seenToken = false;
  for (let i = start; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === '(') {
      paren++;
      seenToken = true;
    } else if (ch === ')') {
      paren = Math.max(0, paren - 1);
    } else if (ch === '[') {
      bracket++;
      seenToken = true;
    } else if (ch === ']') {
      bracket = Math.max(0, bracket - 1);
    } else if (ch === '{') {
      brace++;
      seenToken = true;
    } else if (ch === '}') {
      brace = Math.max(0, brace - 1);
    } else if (paren === 0 && bracket === 0 && brace === 0) {
      if (ch === ';' || ch === ',') return i;
      if (ch === '\n' && seenToken) {
        let j = i + 1;
        while (j < masked.length && (masked[j] === ' ' || masked[j] === '\t' || masked[j] === '\r')) {
          j++;
        }
        const nextCh = masked[j] ?? '';
        if (!'.?+-:&|[('.includes(nextCh)) return i;
      } else if (!/\s/.test(ch)) {
        seenToken = true;
      }
    }
  }
  return masked.length;
}

interface ScopeFrame {
  parts: string[];
  header: string;
}

/**
 * Check whether the nearest preceding declaration of `varName` in the active
 * lexical scope enclosing `callOffset` initializes it with `token`, and verify
 * that `varName` is neither shadowed by an enclosing parameter nor reassigned
 * before `callOffset`. Closed sibling blocks (e.g. earlier functions or `if`
 * blocks) never leak declarations into the current scope.
 */
export function hasScopedVarInitializerToken(
  content: string,
  callOffset: number,
  varName: string,
  token: string,
): boolean {
  const limit = Math.min(callOffset, content.length);
  const stack: ScopeFrame[] = [{ parts: [], header: '' }];
  const escaped = escapeRegExp(varName);
  const declRe = new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\b`, 'g');

  let prevNonWs = '';
  let prevWord = '';
  let i = 0;

  while (i < limit) {
    const ch = content[i];
    const next = content[i + 1];
    const top = stack[stack.length - 1];

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < limit && content[i] !== '\n') i++;
      top.parts.push(' ');
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < limit && !(content[i] === '*' && content[i + 1] === '/')) i++;
      i = Math.min(limit, i + 2);
      top.parts.push(' ');
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      const end = Math.min(limit, skipStringLiteral(content, i));
      top.parts.push(content.slice(i, end));
      i = end;
      prevNonWs = ch;
      prevWord = '';
      continue;
    }
    if (ch === '/' && isRegexStartContext(prevNonWs, prevWord)) {
      const end = skipRegexLiteral(content, i, limit);
      if (end !== null) {
        top.parts.push(content.slice(i, end));
        i = end;
        prevNonWs = '/';
        prevWord = '';
        continue;
      }
    }
    if (ch === '{') {
      const parentCode = top.parts.join('');
      const lastBoundary = Math.max(
        parentCode.lastIndexOf(';'),
        parentCode.lastIndexOf('}'),
        parentCode.lastIndexOf('{'),
      );
      const header = parentCode.slice(Math.max(lastBoundary + 1, parentCode.length - 300));
      stack.push({ parts: [], header });
      prevNonWs = '{';
      prevWord = '';
      i++;
      continue;
    }
    if (ch === '}') {
      if (stack.length > 1) {
        const closed = stack.pop();
        if (closed) {
          const closedCode = closed.parts.join('');
          const closedMasked = maskStringLiteralsSameLength(closedCode);
          declRe.lastIndex = 0;
          const shadowedInChild =
            declRe.test(closedMasked) || headerBindsIdentifier(closed.header, varName);
          if (!shadowedInChild && hasBareReassignment(closedMasked, varName)) {
            stack[stack.length - 1].parts.push(`{ ${varName} = 0; }`);
          } else {
            stack[stack.length - 1].parts.push('{}');
          }
        }
      }
      prevNonWs = '}';
      prevWord = '';
      i++;
      continue;
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < limit && /[A-Za-z0-9_$]/.test(content[j])) j++;
      const word = content.slice(i, j);
      top.parts.push(word);
      prevNonWs = word[word.length - 1];
      prevWord = word;
      i = j;
      continue;
    }

    top.parts.push(ch);
    if (!/\s/.test(ch)) {
      prevNonWs = ch;
      prevWord = '';
    }
    i++;
  }

  // Walk open lexical frames from innermost to outermost.
  const innerMaskedFrames: string[] = [];
  for (let frameIdx = stack.length - 1; frameIdx >= 0; frameIdx--) {
    const frame = stack[frameIdx];
    const frameCode = frame.parts.join('');
    const frameMasked = maskStringLiteralsSameLength(frameCode);

    declRe.lastIndex = 0;
    let lastDeclMatch: RegExpExecArray | null = null;
    for (let m = declRe.exec(frameMasked); m !== null; m = declRe.exec(frameMasked)) {
      lastDeclMatch = m;
    }

    if (lastDeclMatch) {
      const afterNameIdx = lastDeclMatch.index + lastDeclMatch[0].length;
      const eqIdx = findEqualsAfterDecl(frameMasked, afterNameIdx);
      if (eqIdx === -1) return false;
      const initEnd = findInitializerEnd(frameMasked, eqIdx + 1);
      const initializer = frameCode.slice(eqIdx + 1, initEnd);
      if (!initializer.includes(token)) return false;

      // Reject if reassigned anywhere after this declaration before callOffset.
      if (hasBareReassignment(frameMasked.slice(initEnd), varName)) return false;
      for (const innerMasked of innerMaskedFrames) {
        if (hasBareReassignment(innerMasked, varName)) return false;
      }
      return true;
    }

    // Stop if this frame's header binds `varName` (e.g. function parameter, catch, for-of).
    if (frameIdx > 0 && headerBindsIdentifier(frame.header, varName)) {
      return false;
    }

    innerMaskedFrames.push(frameMasked);
  }

  return false;
}
