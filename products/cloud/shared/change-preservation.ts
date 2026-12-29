/**
 * Cross-studio write-time semantic preservation guard (pure, browser-safe, zero Node imports).
 *
 * Compares existing project source files against incoming post-write files in memory BEFORE writing,
 * measuring project-wide net loss of top-level semantic anchors (HTML landmarks/IDs/slides, JS
 * exported/named functions and `window.__omGame` hooks, CSS custom property `--*` declarations).
 *
 * Project-wide aggregation prevents false positives when refactoring or extracting inline CSS/JS
 * across separate files. Results are strictly non-blocking warnings (`preservationWarnings`).
 */

export const PRESERVATION_SOURCE_FILE_RE = /\.(?:html?|css|m?js|cjs)$/i;

export type PreservationStudio = 'game' | 'design';

export type PreservationFileSnapshot = {
  path: string;
  content: string;
};

export type PreservationWarningCode =
  | 'HTML_LANDMARKS_REDUCED'
  | 'HTML_IDS_DROPPED'
  | 'HTML_SLIDES_REDUCED'
  | 'JS_FUNCTIONS_DROPPED'
  | 'GAME_HOOKS_DROPPED'
  | 'CSS_TOKENS_DROPPED';

export type PreservationWarning = {
  code: PreservationWarningCode;
  category: 'html' | 'js' | 'css';
  severity: 'warning';
  message: string;
  beforeCount: number;
  afterCount: number;
  droppedCount: number;
  droppedAnchors?: string[];
  hint: string;
};

export type HtmlLandmarkCounts = {
  section: number;
  main: number;
  header: number;
  footer: number;
};

export type ProjectSemanticAnchors = {
  landmarks: HtmlLandmarkCounts;
  slideCount: number;
  htmlIds: Set<string>;
  jsFunctions: Set<string>;
  gameHooks: Set<string>;
  cssCustomProperties: Set<string>;
};

export type PreservationCheckInput = {
  studio: PreservationStudio;
  beforeFiles: ReadonlyArray<PreservationFileSnapshot>;
  afterFiles: ReadonlyArray<PreservationFileSnapshot>;
  replaceAll?: boolean;
};

export type PreservationAnalysisResult = {
  warnings: PreservationWarning[];
  skipped: boolean;
  before: ProjectSemanticAnchors;
  after: ProjectSemanticAnchors;
};

const MAX_DROPPED_SAMPLE = 8;
const NON_JS_SCRIPT_TYPES = new Set([
  'application/json',
  'application/ld+json',
  'importmap',
  'speculationrules',
  'text/plain',
  'text/template',
  'text/html',
]);

function normalizePath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
}

function isHtmlPath(filePath: string): boolean {
  return /\.html?$/i.test(filePath);
}

function isCssPath(filePath: string): boolean {
  return /\.css$/i.test(filePath);
}

function isJsPath(filePath: string): boolean {
  return /\.(?:m?js|cjs)$/i.test(filePath);
}

const REGEX_PREFIX_KEYWORDS = new Set([
  'return', 'throw', 'case', 'delete', 'void', 'typeof', 'in',
  'instanceof', 'new', 'of', 'yield', 'await', 'else', 'do',
]);
const REGEX_PREFIX_PUNCT = new Set([
  '', '(', '[', '{', ',', ';', ':', '?', '!', '=', '+', '-', '*', '%', '&', '|', '^', '~', '<', '>', '/',
]);

function isIdentChar(ch: string): boolean {
  return /[A-Za-z0-9_$]/.test(ch);
}

/**
 * Locate the end index (exclusive) of a JS regex literal starting at `startSlash`,
 * respecting backslash escapes and `[...]` character classes. Returns -1 if an unescaped
 * newline or EOF is reached before closing `/`.
 */
function findRegexLiteralEnd(source: string, startSlash: number): number {
  let i = startSlash + 1;
  const len = source.length;
  let inCharClass = false;
  while (i < len) {
    const ch = source[i];
    if (ch === '\n' || ch === '\r') return -1;
    if (ch === '\\') {
      if (i + 1 >= len || source[i + 1] === '\n' || source[i + 1] === '\r') return -1;
      i += 2;
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      i += 1;
      continue;
    }
    if (ch === ']' && inCharClass) {
      inCharClass = false;
      i += 1;
      continue;
    }
    if (ch === '/' && !inCharClass) {
      i += 1;
      while (i < len && /[a-z]/i.test(source[i])) i += 1;
      return i;
    }
    i += 1;
  }
  return -1;
}

/**
 * Single-pass lexical scan producing two 1:1 index-aligned views of JS source plus brace depths:
 * - `clean`: comments replaced by spaces, strings and regex literals preserved verbatim.
 * - `masked`: comments, string interiors, and regex interiors replaced by spaces so quotes,
 *   slashes, and braces inside literals never corrupt brace depth or declaration scans.
 * - `depths`: code-level `{}` nesting depth at each character index.
 */
function scanJsLexicalStructure(source: string): { clean: string; masked: string; depths: Int32Array } {
  const len = source.length;
  const cleanChars = new Array<string>(len);
  const maskedChars = new Array<string>(len);
  const depths = new Int32Array(len);

  let depth = 0;
  let i = 0;
  let lastSigChar = '';
  let prevAdjacentChar = '';
  let lastWord = '';
  // Stack of brace depths where active template literal `${...}` interpolations opened.
  const templateExprDepths: number[] = [];

  const recordCodeChar = (ch: string) => {
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v') {
      prevAdjacentChar = '';
      return;
    }
    if (isIdentChar(ch)) {
      lastWord = isIdentChar(prevAdjacentChar) ? lastWord + ch : ch;
    } else {
      lastWord = '';
    }
    prevAdjacentChar = ch;
    lastSigChar = ch;
  };

  const canStartRegex = (): boolean => {
    if (lastWord) return REGEX_PREFIX_KEYWORDS.has(lastWord);
    return REGEX_PREFIX_PUNCT.has(lastSigChar);
  };

  // Track exact adjacent double operators (`++`, `--`) separately from single `+`, `-`.
  let lastWasIncDec = false;

  const scanTemplateChunk = () => {
    while (i < len) {
      const c = source[i];
      depths[i] = depth;
      if (c === '\\' && i + 1 < len) {
        cleanChars[i] = c;
        maskedChars[i] = ' ';
        depths[i + 1] = depth;
        cleanChars[i + 1] = source[i + 1];
        maskedChars[i + 1] = source[i + 1] === '\n' ? '\n' : ' ';
        i += 2;
        continue;
      }
      if (c === '$' && source[i + 1] === '{') {
        cleanChars[i] = '$';
        maskedChars[i] = ' ';
        depths[i + 1] = depth;
        cleanChars[i + 1] = '{';
        maskedChars[i + 1] = '{';
        templateExprDepths.push(depth);
        depth += 1;
        lastSigChar = '{';
        prevAdjacentChar = '{';
        lastWord = '';
        lastWasIncDec = false;
        i += 2;
        return;
      }
      if (c === '`') {
        cleanChars[i] = '`';
        maskedChars[i] = '`';
        lastSigChar = '`';
        prevAdjacentChar = '`';
        lastWord = '';
        lastWasIncDec = false;
        i += 1;
        return;
      }
      cleanChars[i] = c;
      maskedChars[i] = c === '\n' ? '\n' : ' ';
      i += 1;
    }
  };

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    // Single-line comment
    if (ch === '/' && next === '/') {
      while (i < len && source[i] !== '\n') {
        depths[i] = depth;
        cleanChars[i] = ' ';
        maskedChars[i] = ' ';
        i += 1;
      }
      prevAdjacentChar = '';
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      depths[i] = depth;
      cleanChars[i] = ' ';
      maskedChars[i] = ' ';
      depths[i + 1] = depth;
      cleanChars[i + 1] = ' ';
      maskedChars[i + 1] = ' ';
      i += 2;
      while (i < len) {
        if (source[i] === '*' && source[i + 1] === '/') {
          depths[i] = depth;
          cleanChars[i] = ' ';
          maskedChars[i] = ' ';
          depths[i + 1] = depth;
          cleanChars[i + 1] = ' ';
          maskedChars[i + 1] = ' ';
          i += 2;
          break;
        }
        const nl = source[i] === '\n' ? '\n' : ' ';
        depths[i] = depth;
        cleanChars[i] = nl;
        maskedChars[i] = nl;
        i += 1;
      }
      prevAdjacentChar = '';
      continue;
    }

    // Regex literal
    if (ch === '/' && !lastWasIncDec && canStartRegex()) {
      const regexEnd = findRegexLiteralEnd(source, i);
      if (regexEnd > i) {
        for (let k = i; k < regexEnd; k += 1) {
          depths[k] = depth;
          cleanChars[k] = source[k];
          maskedChars[k] = k === i || k === regexEnd - 1 ? source[k] : ' ';
        }
        i = regexEnd;
        lastSigChar = 'R';
        prevAdjacentChar = 'R';
        lastWord = '';
        lastWasIncDec = false;
        continue;
      }
    }

    // Single or double quoted string literal
    if (ch === "'" || ch === '"') {
      const quote = ch;
      depths[i] = depth;
      cleanChars[i] = quote;
      maskedChars[i] = quote;
      i += 1;
      while (i < len) {
        const c = source[i];
        depths[i] = depth;
        if (c === '\\' && i + 1 < len) {
          cleanChars[i] = c;
          maskedChars[i] = ' ';
          depths[i + 1] = depth;
          cleanChars[i + 1] = source[i + 1];
          maskedChars[i + 1] = source[i + 1] === '\n' ? '\n' : ' ';
          i += 2;
          continue;
        }
        if (c === quote) {
          cleanChars[i] = quote;
          maskedChars[i] = quote;
          i += 1;
          break;
        }
        cleanChars[i] = c;
        maskedChars[i] = c === '\n' ? '\n' : ' ';
        i += 1;
      }
      lastSigChar = quote;
      prevAdjacentChar = quote;
      lastWord = '';
      lastWasIncDec = false;
      continue;
    }

    // Template literal
    if (ch === '`') {
      depths[i] = depth;
      cleanChars[i] = '`';
      maskedChars[i] = '`';
      i += 1;
      scanTemplateChunk();
      continue;
    }

    // Braces
    if (ch === '{') {
      depths[i] = depth;
      cleanChars[i] = ch;
      maskedChars[i] = ch;
      depth += 1;
      lastWasIncDec = false;
      recordCodeChar(ch);
      i += 1;
      continue;
    }
    if (ch === '}') {
      depth = Math.max(0, depth - 1);
      depths[i] = depth;
      cleanChars[i] = ch;
      maskedChars[i] = ch;
      i += 1;
      if (templateExprDepths.length > 0 && templateExprDepths[templateExprDepths.length - 1] === depth) {
        templateExprDepths.pop();
        scanTemplateChunk();
      } else {
        lastWasIncDec = false;
        recordCodeChar(ch);
      }
      continue;
    }

    // Ordinary code character
    depths[i] = depth;
    cleanChars[i] = ch;
    maskedChars[i] = ch;
    if ((ch === '+' && prevAdjacentChar === '+') || (ch === '-' && prevAdjacentChar === '-')) {
      lastWasIncDec = true;
    } else if (!(ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v')) {
      lastWasIncDec = false;
    }
    recordCodeChar(ch);
    i += 1;
  }

  return {
    clean: cleanChars.join(''),
    masked: maskedChars.join(''),
    depths,
  };
}

function startsWithTopLevelIife(maskedJs: string): boolean {
  const trimmed = maskedJs.replace(/^\s*(?:['"]\s*['"]\s*;?\s*)*/, '').trimStart();
  return /^(?:[!+~;-]\s*)?\(\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*=>)/.test(trimmed);
}

function extractObjectLiteralKeys(cleanJs: string, maskedJs: string, openBraceIndex: number): string[] {
  const keys: string[] = [];
  let depth = 0;
  let bodyStart = -1;
  let bodyEnd = -1;

  for (let i = openBraceIndex; i < maskedJs.length; i += 1) {
    const ch = maskedJs[i];
    if (ch === '{') {
      if (depth === 0) bodyStart = i + 1;
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        bodyEnd = i;
        break;
      }
    }
  }
  if (bodyStart < 0 || bodyEnd < bodyStart) return keys;

  // Walk direct top-level entries inside `{ ... }` using `maskedJs` for delimiters and `cleanJs` for keys.
  let nested = 0;
  let paren = 0;
  let bracket = 0;
  let segmentStart = bodyStart;
  const segments: string[] = [];

  for (let j = bodyStart; j < bodyEnd; j += 1) {
    const ch = maskedJs[j];
    if (ch === '{') nested += 1;
    else if (ch === '}') nested = Math.max(0, nested - 1);
    else if (ch === '(') paren += 1;
    else if (ch === ')') paren = Math.max(0, paren - 1);
    else if (ch === '[') bracket += 1;
    else if (ch === ']') bracket = Math.max(0, bracket - 1);
    else if (ch === ',' && nested === 0 && paren === 0 && bracket === 0) {
      segments.push(cleanJs.slice(segmentStart, j));
      segmentStart = j + 1;
    }
  }
  segments.push(cleanJs.slice(segmentStart, bodyEnd));

  for (const rawSeg of segments) {
    const seg = rawSeg.trim();
    if (!seg || seg.startsWith('...')) continue;
    const methodOrProp =
      /^(?:async\s+|get\s+|set\s+)?(?:['"]([A-Za-z_$][\w$]*)['"]|([A-Za-z_$][\w$]*))\s*(?::|\(|$)/.exec(seg);
    const key = methodOrProp?.[1] ?? methodOrProp?.[2];
    if (key) keys.push(key);
  }
  return keys;
}

function extractJsAnchors(source: string, jsFunctions: Set<string>, gameHooks: Set<string>): void {
  if (!source.trim()) return;
  const { clean, masked, depths } = scanJsLexicalStructure(source);
  const maxTopDepth = startsWithTopLevelIife(masked) ? 1 : 0;

  // 1. Named / exported function declarations
  const fnDeclRe = /(?:^|[;\n}{])\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s*\*?\s+([A-Za-z_$][\w$]*)\s*\(/gm;
  for (const match of masked.matchAll(fnDeclRe)) {
    const idx = (match.index ?? 0) + match[0].indexOf('function');
    if (depths[idx] <= maxTopDepth && match[1]) {
      jsFunctions.add(match[1]);
    }
  }

  // 2. Top-level / exported function expressions & arrow functions (`const foo = (...) =>`, `export const foo = function`)
  const varFnRe =
    /(?:^|[;\n}{])\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:function\b|\([^;\n]{0,200}\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/gm;
  for (const match of masked.matchAll(varFnRe)) {
    const nameOffset = match[0].indexOf(match[1]);
    const idx = (match.index ?? 0) + Math.max(0, nameOffset);
    if (depths[idx] <= maxTopDepth && match[1]) {
      jsFunctions.add(match[1]);
    }
  }

  // 3. Top-level / exported class declarations
  const classRe = /(?:^|[;\n}{])\s*(?:export\s+(?:default\s+)?)?class\s+([A-Za-z_$][\w$]*)\b/gm;
  for (const match of masked.matchAll(classRe)) {
    const idx = (match.index ?? 0) + match[0].indexOf('class');
    if (depths[idx] <= maxTopDepth && match[1]) {
      jsFunctions.add(match[1]);
    }
  }

  // 4. window.__omGame hooks (object literal assignment, Object.assign, property assignment, defineProperty)
  const assignObjRe = /(?:window|globalThis|self)\.__omGame\s*=\s*\{/g;
  for (const match of masked.matchAll(assignObjRe)) {
    gameHooks.add('__omGame');
    const braceIndex = (match.index ?? 0) + match[0].length - 1;
    for (const key of extractObjectLiteralKeys(clean, masked, braceIndex)) {
      gameHooks.add(`__omGame.${key}`);
    }
  }

  const objectAssignRe = /Object\.assign\s*\(\s*(?:window|globalThis|self)\.__omGame\s*,\s*\{/g;
  for (const match of masked.matchAll(objectAssignRe)) {
    gameHooks.add('__omGame');
    const braceIndex = (match.index ?? 0) + match[0].length - 1;
    for (const key of extractObjectLiteralKeys(clean, masked, braceIndex)) {
      gameHooks.add(`__omGame.${key}`);
    }
  }

  const directAssignRe = /(?:window|globalThis|self)\.__omGame\s*=(?!=)/g;
  if (directAssignRe.test(masked)) {
    gameHooks.add('__omGame');
  }

  const definePropRe = /Object\.defineProperty\s*\(\s*(?:window|globalThis|self)\s*,\s*['"]__omGame['"]/g;
  if (definePropRe.test(clean)) {
    gameHooks.add('__omGame');
  }

  const propAssignRe =
    /(?:window|globalThis|self)\.__omGame(?:\.([A-Za-z_$][\w$]*)|\[['"]([A-Za-z_$][\w$]*)['"]\])\s*=(?!=)/g;
  for (const match of clean.matchAll(propAssignRe)) {
    const idx = match.index ?? 0;
    // Ignore matches inside masked string/regex literals by checking `masked` has `.__omGame` at the same offset.
    if (!masked.slice(idx, idx + 32).includes('__omGame')) continue;
    gameHooks.add('__omGame');
    const key = match[1] ?? match[2];
    if (key) gameHooks.add(`__omGame.${key}`);
  }
}

function extractCssCustomProperties(css: string, target: Set<string>): void {
  if (!css.trim()) return;
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, ' ');
  for (const match of clean.matchAll(/(?:^|[;{\s])(--[A-Za-z0-9_-]+)\s*:/gm)) {
    if (match[1]) target.add(match[1]);
  }
}

function readHtmlAttr(attrs: string, name: string): string | null {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = re.exec(attrs);
  return match ? (match[1] ?? match[2] ?? match[3] ?? '') : null;
}

function extractHtmlAnchors(
  html: string,
  landmarks: HtmlLandmarkCounts,
  htmlIds: Set<string>,
  jsFunctions: Set<string>,
  gameHooks: Set<string>,
  cssCustomProperties: Set<string>,
): number {
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, '');

  // Extract inline <style> CSS custom properties
  for (const match of withoutComments.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    if (match[1]) extractCssCustomProperties(match[1], cssCustomProperties);
  }

  // Extract inline <script> JS functions and window.__omGame hooks
  for (const match of withoutComments.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = match[1] ?? '';
    const body = match[2] ?? '';
    if (!body.trim()) continue;
    const type = (readHtmlAttr(attrs, 'type') ?? '').trim().toLowerCase();
    if (type && NON_JS_SCRIPT_TYPES.has(type)) continue;
    extractJsAnchors(body, jsFunctions, gameHooks);
  }

  // Strip script and style bodies before scanning HTML markup
  const markup = withoutComments
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, '');

  let slideCount = 0;

  for (const tagMatch of markup.matchAll(/<([a-z][a-z0-9-]*)\b([^>]*)>/gi)) {
    const tag = tagMatch[1].toLowerCase();
    const attrs = tagMatch[2] ?? '';

    if (tag === 'section') landmarks.section += 1;
    else if (tag === 'main') landmarks.main += 1;
    else if (tag === 'header') landmarks.header += 1;
    else if (tag === 'footer') landmarks.footer += 1;

    const idAttr = readHtmlAttr(attrs, 'id')?.trim();
    if (idAttr) htmlIds.add(idAttr);

    const classAttr = readHtmlAttr(attrs, 'class') ?? '';
    const hasSlideClass = /(?:^|\s)(?:slide|deck-slide|ppt-slide|slide-frame)(?:\s|$)/i.test(classAttr);
    const hasSlideDataAttr = /(?:^|\s)(?:data-screen-label|data-slide)\s*=/i.test(attrs);
    if (hasSlideClass || hasSlideDataAttr) {
      slideCount += 1;
    }
  }

  return slideCount;
}

/** Extract aggregated project-wide semantic anchors across all HTML, CSS, and JS files. */
export function extractProjectSemanticAnchors(
  files: ReadonlyArray<PreservationFileSnapshot>,
): ProjectSemanticAnchors {
  const landmarks: HtmlLandmarkCounts = { section: 0, main: 0, header: 0, footer: 0 };
  let slideCount = 0;
  const htmlIds = new Set<string>();
  const jsFunctions = new Set<string>();
  const gameHooks = new Set<string>();
  const cssCustomProperties = new Set<string>();

  for (const file of files) {
    const normalized = normalizePath(file.path);
    if (isHtmlPath(normalized)) {
      slideCount += extractHtmlAnchors(
        file.content,
        landmarks,
        htmlIds,
        jsFunctions,
        gameHooks,
        cssCustomProperties,
      );
    } else if (isCssPath(normalized)) {
      extractCssCustomProperties(file.content, cssCustomProperties);
    } else if (isJsPath(normalized)) {
      extractJsAnchors(file.content, jsFunctions, gameHooks);
    }
  }

  return {
    landmarks,
    slideCount,
    htmlIds,
    jsFunctions,
    gameHooks,
    cssCustomProperties,
  };
}

function landmarkTotal(counts: HtmlLandmarkCounts): number {
  return counts.section + counts.main + counts.header + counts.footer;
}

function summarizeLandmarkDrops(before: HtmlLandmarkCounts, after: HtmlLandmarkCounts): string[] {
  const drops: string[] = [];
  for (const tag of ['section', 'main', 'header', 'footer'] as const) {
    if (before[tag] > after[tag]) {
      drops.push(`<${tag}>: ${before[tag]} -> ${after[tag]}`);
    }
  }
  return drops;
}

/**
 * Measure project-wide net loss of semantic anchors between `beforeFiles` and `afterFiles`.
 * Never blocks writes; returns structured non-blocking `warnings`.
 */
export function analyzeChangePreservation(input: PreservationCheckInput): PreservationAnalysisResult {
  const before = extractProjectSemanticAnchors(input.beforeFiles);
  const after = extractProjectSemanticAnchors(input.afterFiles);

  if (input.replaceAll === true || input.beforeFiles.length === 0) {
    return { warnings: [], skipped: true, before, after };
  }

  // Compute the baseline of files actually modified or deleted in this write so unchanged
  // auxiliary/boilerplate modules (e.g. starter kits/ or sibling HTML pages) cannot dilute
  // a real wipe, while the numerator remains strictly project-wide net loss (0 on refactors).
  const afterByPath = new Map<string, string>();
  for (const file of input.afterFiles) {
    afterByPath.set(normalizePath(file.path), file.content);
  }
  const touchedBeforeFiles = input.beforeFiles.filter(file => {
    const next = afterByPath.get(normalizePath(file.path));
    return next === undefined || next !== file.content;
  });
  if (touchedBeforeFiles.length === 0) {
    return { warnings: [], skipped: false, before, after };
  }
  const touchedBefore = extractProjectSemanticAnchors(touchedBeforeFiles);

  const effectiveBaseline = (projectBeforeCount: number, touchedBeforeCount: number, netDropped: number): number =>
    touchedBeforeCount > 0
      ? Math.min(projectBeforeCount, Math.max(touchedBeforeCount, netDropped))
      : projectBeforeCount;

  const isSignificantLoss = (projectBeforeCount: number, touchedBeforeCount: number, netDropped: number): boolean => {
    if (netDropped <= 0) return false;
    const baseline = effectiveBaseline(projectBeforeCount, touchedBeforeCount, netDropped);
    if (baseline >= 2 && netDropped >= baseline) return true;
    return baseline >= 3 && netDropped >= 2 && netDropped / baseline >= 0.4;
  };

  const warnings: PreservationWarning[] = [];

  // 1. HTML structural landmarks (<section>, <main>, <header>, <footer>)
  const beforeLandmarks = landmarkTotal(before.landmarks);
  const afterLandmarks = landmarkTotal(after.landmarks);
  const touchedLandmarks = landmarkTotal(touchedBefore.landmarks);
  const droppedLandmarks = Math.max(0, beforeLandmarks - afterLandmarks);
  const droppedSections = Math.max(0, before.landmarks.section - after.landmarks.section);
  const landmarksWiped =
    isSignificantLoss(beforeLandmarks, touchedLandmarks, droppedLandmarks)
    || isSignificantLoss(before.landmarks.section, touchedBefore.landmarks.section, droppedSections);
  if (landmarksWiped) {
    const details = summarizeLandmarkDrops(before.landmarks, after.landmarks);
    warnings.push({
      code: 'HTML_LANDMARKS_REDUCED',
      category: 'html',
      severity: 'warning',
      message: `Write reduced top-level HTML landmarks across the project from ${beforeLandmarks} to ${afterLandmarks} (${details.join(', ')}).`,
      beforeCount: beforeLandmarks,
      afterCount: afterLandmarks,
      droppedCount: droppedLandmarks,
      droppedAnchors: details,
      hint: 'Non-blocking warning: verify no existing page sections or layout landmarks were accidentally omitted and restore them if needed, or ignore if the user explicitly requested their removal.',
    });
  }

  // 2. Deck slides
  const droppedSlides = Math.max(0, before.slideCount - after.slideCount);
  const slideBaseline = effectiveBaseline(before.slideCount, touchedBefore.slideCount, droppedSlides);
  const slidesReduced =
    slideBaseline >= 2
    && droppedSlides > 0
    && (droppedSlides >= slideBaseline || (droppedSlides >= 2 && droppedSlides / slideBaseline >= 0.34));
  if (slidesReduced) {
    warnings.push({
      code: 'HTML_SLIDES_REDUCED',
      category: 'html',
      severity: 'warning',
      message: `Write reduced project slide count from ${before.slideCount} to ${after.slideCount}.`,
      beforeCount: before.slideCount,
      afterCount: after.slideCount,
      droppedCount: droppedSlides,
      hint: 'Non-blocking warning: verify existing slides were not unintentionally truncated and restore them if needed, or ignore if the user explicitly requested removing slides.',
    });
  }

  // 3. Unique HTML IDs
  const droppedIds = [...before.htmlIds].filter(id => !after.htmlIds.has(id)).sort();
  if (isSignificantLoss(before.htmlIds.size, touchedBefore.htmlIds.size, droppedIds.length)) {
    warnings.push({
      code: 'HTML_IDS_DROPPED',
      category: 'html',
      severity: 'warning',
      message: `Write dropped ${droppedIds.length} of ${before.htmlIds.size} unique HTML element ID(s) across the project.`,
      beforeCount: before.htmlIds.size,
      afterCount: after.htmlIds.size,
      droppedCount: droppedIds.length,
      droppedAnchors: droppedIds.slice(0, MAX_DROPPED_SAMPLE),
      hint: 'Non-blocking warning: verify DOM anchors referenced by scripts, HUD, or navigation were not accidentally removed, or ignore if the user explicitly requested their removal.',
    });
  }

  // 4. Top-level / exported JS functions and classes
  const droppedFuncs = [...before.jsFunctions].filter(fn => !after.jsFunctions.has(fn)).sort();
  if (isSignificantLoss(before.jsFunctions.size, touchedBefore.jsFunctions.size, droppedFuncs.length)) {
    warnings.push({
      code: 'JS_FUNCTIONS_DROPPED',
      category: 'js',
      severity: 'warning',
      message: `Write dropped ${droppedFuncs.length} of ${before.jsFunctions.size} top-level JS function/class anchor(s) across the project.`,
      beforeCount: before.jsFunctions.size,
      afterCount: after.jsFunctions.size,
      droppedCount: droppedFuncs.length,
      droppedAnchors: droppedFuncs.slice(0, MAX_DROPPED_SAMPLE),
      hint: 'Non-blocking warning: verify existing gameplay/interaction logic was not truncated by a partial file rewrite and restore dropped functions if needed, or ignore if the user explicitly requested their removal.',
    });
  }

  // 5. Game Studio window.__omGame hooks
  const droppedHooks = [...before.gameHooks].filter(hook => !after.gameHooks.has(hook)).sort();
  if (before.gameHooks.size > 0 && droppedHooks.length > 0) {
    warnings.push({
      code: 'GAME_HOOKS_DROPPED',
      category: 'js',
      severity: 'warning',
      message: `Write removed ${droppedHooks.length} window.__omGame hook(s) across the project (${droppedHooks.slice(0, MAX_DROPPED_SAMPLE).join(', ')}).`,
      beforeCount: before.gameHooks.size,
      afterCount: after.gameHooks.size,
      droppedCount: droppedHooks.length,
      droppedAnchors: droppedHooks.slice(0, MAX_DROPPED_SAMPLE),
      hint: 'Non-blocking warning: restore window.__omGame hooks (especially runSelfTests) so automated playtest verification remains intact, unless the user explicitly requested removing them.',
    });
  }

  // 6. CSS custom properties (--*)
  const droppedCss = [...before.cssCustomProperties].filter(key => !after.cssCustomProperties.has(key)).sort();
  if (isSignificantLoss(before.cssCustomProperties.size, touchedBefore.cssCustomProperties.size, droppedCss.length)) {
    warnings.push({
      code: 'CSS_TOKENS_DROPPED',
      category: 'css',
      severity: 'warning',
      message: `Write dropped ${droppedCss.length} of ${before.cssCustomProperties.size} CSS custom property token(s) across the project.`,
      beforeCount: before.cssCustomProperties.size,
      afterCount: after.cssCustomProperties.size,
      droppedCount: droppedCss.length,
      droppedAnchors: droppedCss.slice(0, MAX_DROPPED_SAMPLE),
      hint: 'Non-blocking warning: restore or migrate existing CSS custom properties (--*) across stylesheets if they were accidentally omitted, or ignore if the user explicitly requested their removal.',
    });
  }

  return { warnings, skipped: false, before, after };
}
