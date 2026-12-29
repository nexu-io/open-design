/**
 * CrazyGames packaging, compliance checks, and SDK v3 static verification.
 *
 * Consumes `/motion-api/games/:id/export` (via `gamePackage.ts`) to produce a clean
 * root-`index.html` ZIP archive with zero Studio URLs, zero absolute `/` paths, file count
 * <= 1,500, size checks reconciling CrazyGames' 50 MB Basic / 250 MB Full Launch platform
 * ceilings with Studio's 64 MiB `/export` cap, and automatic detection of Basic Launch vs
 * Full Launch (CrazyGames SDK v3).
 */
import { parse, type Literal, type Node, type TemplateLiteral } from 'acorn';
import {
  findUnresolvedStudioUrls,
  formatBytes,
  readVfsPackedEntries,
  zipDeflate,
  type GamePackageCheck,
  type GamePackageResult,
  type LoadedGameDirectory,
  type LoadedGameHtml,
} from './gamePackage';

export const CRAZYGAMES_SDK_V3_URL = 'https://sdk.crazygames.com/crazygames-sdk-v3.js';
export const CRAZYGAMES_INITIAL_LIMIT_MB = 50;
export const CRAZYGAMES_STUDIO_EXPORT_LIMIT_MB = 64;
export const CRAZYGAMES_TOTAL_LIMIT_MB = 250;
export const CRAZYGAMES_MAX_FILES = 1500;

export interface CrazyGamesSdkStatus {
  mode: 'basic' | 'full' | 'partial';
  hasSdkScript: boolean;
  hasSdkCalls: boolean;
  hasInit: boolean;
  hasLoadingStart: boolean;
  hasLoadingStop: boolean;
  hasGameplayStart: boolean;
  hasGameplayStop: boolean;
  hasRequestAd: boolean;
  hasAdStarted: boolean;
  hasAdFinished: boolean;
  hasAdError: boolean;
  hasMuteAudioHandling: boolean;
  hasAdblockFallback: boolean;
  missingHooks: string[];
}

const JS_FILE_RE = /\.(?:m?js|cjs)$/i;
const CSS_FILE_RE = /\.css$/i;
const TEXT_SCAN_RE = /\.(?:html?|css|m?js|cjs|json|svg)$/i;
const STUDIO_API_PATH_RE = /^\/(?:motion-api|api)(?:\/|$)/;
const CSS_URL_RE = /(?<![A-Za-z0-9_-])url\s*\(\s*(?:"((?:\\.|[^"\\])*)"\s*|'((?:\\.|[^'\\])*)'\s*|([^"'()\s][^()]*))\)/gi;
const CSS_IMPORT_STRING_RE = /@import\s+(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)')/gi;
const ROOT_RELATIVE_FILE_PATH_RE = /^\/(?:[A-Za-z0-9._~@+-]+\/)*[A-Za-z0-9._~@+-]+\.[A-Za-z][A-Za-z0-9]{0,11}(?:[?#][^\s"'`]*)?$/;
const ROOT_RELATIVE_DIR_PREFIX_RE = /^\/[A-Za-z][A-Za-z0-9._~@+-]*(?:\/[A-Za-z0-9._~@+-]+)*\/$/;
const ROOT_RELATIVE_TEMPLATE_HEAD_RE = /^\/[A-Za-z0-9._~@+-]*(?:\/[A-Za-z0-9._~@+-]*)*$/;
const TEMPLATE_FILE_EXT_RE = /\.[A-Za-z][A-Za-z0-9]{0,11}(?:[?#][^\s"'`]*)?$/;

function parseJsAst(source: string): { program: Node; comments: Array<[number, number]> } | null {
  const comments: Array<[number, number]> = [];
  for (const sourceType of ['module', 'script'] as const) {
    comments.length = 0;
    try {
      const program = parse(source, {
        ecmaVersion: 'latest',
        sourceType,
        onComment: (_isBlock, _text, start, end) => {
          comments.push([start, end]);
        },
      });
      return { program, comments };
    } catch {
      // Try next parse mode.
    }
  }
  return null;
}

function stripJsComments(source: string): string {
  const parsed = parseJsAst(source);
  if (!parsed) {
    return source
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1 ');
  }
  if (!parsed.comments.length) return source;
  const sorted = [...parsed.comments].sort((a, b) => a[0] - b[0]);
  let out = '';
  let cursor = 0;
  for (const [start, end] of sorted) {
    if (start > cursor) out += source.slice(cursor, start);
    out += ' ';
    cursor = Math.max(cursor, end);
  }
  if (cursor < source.length) out += source.slice(cursor);
  return out;
}

function extractHtmlScripts(html: string): { srcs: string[]; inlineBodies: string[] } {
  const noHtmlComments = html.replace(/<!--[\s\S]*?-->/g, ' ');
  const srcs: string[] = [];
  const inlineBodies: string[] = [];
  for (const match of noHtmlComments.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = match[1] ?? '';
    const body = match[2] ?? '';
    const srcMatch = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs);
    if (srcMatch) {
      srcs.push(srcMatch[1]);
      continue;
    }
    const typeMatch = /\btype\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const scriptType = typeMatch?.[1]?.toLowerCase();
    if (!scriptType || /^(?:module|(?:text|application)\/javascript)$/.test(scriptType)) {
      inlineBodies.push(body);
    }
  }
  return { srcs, inlineBodies };
}

function extractHtmlStyles(html: string): string[] {
  const noHtmlComments = html.replace(/<!--[\s\S]*?-->/g, ' ');
  const styles: string[] = [];
  for (const match of noHtmlComments.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    const body = match[1];
    if (body) styles.push(body);
  }
  return styles;
}

function stripCssComments(css: string): string {
  // Preserve quoted strings so `/*` inside `data:` URIs or `content:` strings is not treated as a comment.
  return css.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\//g, match => (
    match.startsWith('/*') ? ' ' : match
  ));
}

function isCrazyGamesRootRelativeCssUrl(raw: string): boolean {
  const value = raw.trim();
  if (!value.startsWith('/') || value.startsWith('//') || STUDIO_API_PATH_RE.test(value)) {
    return false;
  }
  return value.length > 1 && !/[\r\n]/.test(value);
}

function extractLeadingSlashCssPaths(source: string): string[] {
  const cleanCss = stripCssComments(source);
  const found: string[] = [];
  for (const match of cleanCss.matchAll(CSS_URL_RE)) {
    const raw = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (isCrazyGamesRootRelativeCssUrl(raw)) found.push(raw);
  }
  for (const match of cleanCss.matchAll(CSS_IMPORT_STRING_RE)) {
    const raw = (match[1] ?? match[2] ?? '').trim();
    if (isCrazyGamesRootRelativeCssUrl(raw)) found.push(raw);
  }
  return found;
}

function isRootRelativeStaticPath(value: string): boolean {
  if (!value.startsWith('/') || value.startsWith('//') || STUDIO_API_PATH_RE.test(value) || /\s/.test(value)) {
    return false;
  }
  return ROOT_RELATIVE_FILE_PATH_RE.test(value) || ROOT_RELATIVE_DIR_PREFIX_RE.test(value);
}

function extractTemplateRootRelativePath(node: TemplateLiteral, source: string): string | null {
  const quasis = node.quasis.map(q => q.value.cooked ?? q.value.raw);
  const head = quasis[0] ?? '';
  if (!head.startsWith('/') || head.startsWith('//') || STUDIO_API_PATH_RE.test(head)) return null;
  if (node.expressions.length === 0) {
    return isRootRelativeStaticPath(head) ? head : null;
  }
  if (quasis.some(part => /\s/.test(part))) return null;

  const tailQuasis = quasis.slice(1);
  const hasFileExtInTail = tailQuasis.some(part => TEMPLATE_FILE_EXT_RE.test(part));
  const hasSlashInTail = tailQuasis.some(part => part.includes('/'));
  const matches = ROOT_RELATIVE_DIR_PREFIX_RE.test(head)
    || ROOT_RELATIVE_FILE_PATH_RE.test(head)
    || (ROOT_RELATIVE_TEMPLATE_HEAD_RE.test(head) && hasFileExtInTail && (head.length > 1 || hasSlashInTail));
  if (!matches) return null;

  const rawInner = source.slice(node.start + 1, node.end - 1);
  if (rawInner.startsWith('/') && rawInner.length <= 160 && !/\s/.test(rawInner)) {
    return rawInner;
  }
  return head;
}

function extractLeadingSlashJsPaths(source: string): string[] {
  const parsed = parseJsAst(source);
  if (!parsed) return [];
  const found: string[] = [];
  const visit = (node: Node, isConcatSuffix = false) => {
    if (node.type === 'Literal' && typeof (node as Literal).value === 'string') {
      if (!isConcatSuffix) {
        const literal = (node as Literal).value as string;
        if (isRootRelativeStaticPath(literal)) found.push(literal);
      }
      return;
    }
    if (node.type === 'TemplateLiteral') {
      if (!isConcatSuffix) {
        const templatePath = extractTemplateRootRelativePath(node as TemplateLiteral, source);
        if (templatePath) found.push(templatePath);
      }
      // Still inspect expressions inside the template literal in case they hold standalone root paths.
      for (const expr of (node as TemplateLiteral).expressions) {
        visit(expr, false);
      }
      return;
    }
    if (node.type === 'BinaryExpression') {
      const bin = node as Node & { operator?: string; left?: Node; right?: Node };
      if (bin.operator === '+') {
        if (bin.left) visit(bin.left, isConcatSuffix);
        // The RHS of string concatenation (e.g. `"skins/" + skin + "/assets/" + name`)
        // is a path suffix rather than a root-relative path start.
        if (bin.right) visit(bin.right, true);
        return;
      }
    }
    for (const value of Object.values(node)) {
      const children = Array.isArray(value) ? value : [value];
      for (const child of children) {
        if (child && typeof child === 'object' && typeof child.type === 'string') {
          visit(child as Node, false);
        }
      }
    }
  };
  visit(parsed.program, false);
  return found;
}

/**
 * Inspects HTML and JS sources (including inline `<script>` blocks) for CrazyGames SDK v3 integration.
 * Returns `basic` when no CrazyGames SDK usage exists, `full` when required lifecycle (including
 * `loadingStart`/`loadingStop`), ad, mute, and AdBlock callbacks are present, and `partial` with
 * `missingHooks` when SDK integration is incomplete.
 */
export function inspectCrazyGamesSdk(
  entries: Iterable<{ name: string; data: Uint8Array | string }>,
): CrazyGamesSdkStatus {
  const decoder = new TextDecoder('utf-8');
  const scriptSrcs: string[] = [];
  const codeChunks: string[] = [];

  for (const entry of entries) {
    const text = typeof entry.data === 'string' ? entry.data : decoder.decode(entry.data);
    if (/\.html?$/i.test(entry.name)) {
      const { srcs, inlineBodies } = extractHtmlScripts(text);
      scriptSrcs.push(...srcs);
      for (const body of inlineBodies) {
        codeChunks.push(stripJsComments(body));
      }
      continue;
    }
    if (JS_FILE_RE.test(entry.name)) {
      codeChunks.push(stripJsComments(text));
    }
  }

  const srcCorpus = scriptSrcs.join('\n');
  const jsCorpus = codeChunks.join('\n');
  const hasSdkScript = /crazygames-sdk-v3\.js/i.test(srcCorpus) || /crazygames-sdk-v3\.js/i.test(jsCorpus);
  const hasSdkCalls = /\bCrazyGames\s*\??\.\s*SDK\b/.test(jsCorpus);

  if (!hasSdkScript && !hasSdkCalls) {
    return {
      mode: 'basic',
      hasSdkScript: false,
      hasSdkCalls: false,
      hasInit: false,
      hasLoadingStart: false,
      hasLoadingStop: false,
      hasGameplayStart: false,
      hasGameplayStop: false,
      hasRequestAd: false,
      hasAdStarted: false,
      hasAdFinished: false,
      hasAdError: false,
      hasMuteAudioHandling: false,
      hasAdblockFallback: false,
      missingHooks: [],
    };
  }

  const hasInit = /\.\s*init\s*\(/.test(jsCorpus);
  const hasLoadingStart = /\bloadingStart\s*\(/.test(jsCorpus);
  const hasLoadingStop = /\bloadingStop\s*\(/.test(jsCorpus);
  const hasGameplayStart = /\bgameplayStart\s*\(/.test(jsCorpus);
  const hasGameplayStop = /\bgameplayStop\s*\(/.test(jsCorpus);
  const hasRequestAd = /\brequestAd\s*\(/.test(jsCorpus);
  const hasAdStarted = /\badStarted\b/.test(jsCorpus);
  const hasAdFinished = /\badFinished\b/.test(jsCorpus);
  const hasAdError = /\badError\b/.test(jsCorpus);
  const hasMuteAudioHandling = /\bmuteAudio\b|\baddSettingsChangeListener\b/.test(jsCorpus);
  const hasAdblockFallback = /\badError\b|\bhasAdblock\b/.test(jsCorpus);

  const missingHooks: string[] = [];
  if (!hasSdkScript) missingHooks.push('crazygames-sdk-v3.js');
  if (!hasInit) missingHooks.push('init()');
  if (!hasLoadingStart) missingHooks.push('loadingStart()');
  if (!hasLoadingStop) missingHooks.push('loadingStop()');
  if (!hasGameplayStart) missingHooks.push('gameplayStart()');
  if (!hasGameplayStop) missingHooks.push('gameplayStop()');
  if (!hasRequestAd) missingHooks.push('requestAd()');
  if (hasRequestAd && !hasAdStarted) missingHooks.push('adStarted');
  if (hasRequestAd && !hasAdFinished) missingHooks.push('adFinished');
  if (!hasMuteAudioHandling) missingHooks.push('settings.muteAudio');
  if (!hasAdblockFallback) missingHooks.push('adError / AdBlock fallback');

  return {
    mode: missingHooks.length === 0 ? 'full' : 'partial',
    hasSdkScript,
    hasSdkCalls,
    hasInit,
    hasLoadingStart,
    hasLoadingStop,
    hasGameplayStart,
    hasGameplayStop,
    hasRequestAd,
    hasAdStarted,
    hasAdFinished,
    hasAdError,
    hasMuteAudioHandling,
    hasAdblockFallback,
    missingHooks,
  };
}

/**
 * Finds non-Studio leading-slash root paths (`/assets/...`, `/data/levels.json`, `` `/assets/${id}.png` ``)
 * in HTML attributes, inline `<style>` / `style="..."` blocks, inline `<script>` bodies, JS modules,
 * and CSS stylesheets (`url(...)` / `@import`) that break under CrazyGames sub-path hosting.
 */
export function findCrazyGamesLeadingSlashPaths(
  html: string,
  assetEntries: Iterable<{ name: string; text: string }> = [],
): string[] {
  const found = new Set<string>();
  const cleanHtml = html.replace(/<!--[\s\S]*?-->/g, ' ');
  for (const match of cleanHtml.matchAll(/\b(?:src|href|poster)\s*=\s*["']([^"']+)["']/gi)) {
    const value = match[1].trim();
    if (!value.startsWith('/') || value.startsWith('//') || STUDIO_API_PATH_RE.test(value)) continue;
    found.add(value);
  }
  for (const styleBody of extractHtmlStyles(html)) {
    for (const candidate of extractLeadingSlashCssPaths(styleBody)) {
      found.add(candidate);
    }
  }
  const htmlWithoutScriptOrStyle = cleanHtml
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, ' ');
  for (const match of htmlWithoutScriptOrStyle.matchAll(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const styleAttr = match[1] ?? match[2] ?? '';
    for (const candidate of extractLeadingSlashCssPaths(styleAttr)) {
      found.add(candidate);
    }
  }
  const { inlineBodies } = extractHtmlScripts(html);
  for (const body of inlineBodies) {
    for (const candidate of extractLeadingSlashJsPaths(body)) {
      found.add(candidate);
    }
  }
  for (const entry of assetEntries) {
    if (JS_FILE_RE.test(entry.name)) {
      for (const candidate of extractLeadingSlashJsPaths(entry.text)) {
        found.add(candidate);
      }
      continue;
    }
    if (CSS_FILE_RE.test(entry.name)) {
      for (const candidate of extractLeadingSlashCssPaths(entry.text)) {
        found.add(candidate);
      }
    }
  }
  return [...found];
}

function findCrazyGamesExternalHosts(html: string): string[] {
  const cleanHtml = html.replace(/<!--[\s\S]*?-->/g, ' ');
  const hosts = new Set<string>();
  for (const match of cleanHtml.matchAll(/\b(?:src|href)\s*=\s*["'](https?:\/\/[^"']+)["']/gi)) {
    const url = match[1].trim();
    if (url === CRAZYGAMES_SDK_V3_URL) continue;
    try {
      const parsed = new URL(url);
      if (parsed.hostname === 'sdk.crazygames.com') continue;
      hosts.add(parsed.host);
    } catch {
      hosts.add(url);
    }
  }
  return [...hosts].sort();
}

export interface CrazyGamesCheckInput {
  bytes: number;
  fileCount: number;
  html: string;
  missingFiles: string[];
  entries: Array<{ name: string; data: Uint8Array | string }>;
  packedTexts?: Array<{ name: string; text: string }>;
}

/** Produces CrazyGames structural, size, file count, path, and SDK v3 compliance checks. */
export function evaluateCrazyGamesChecks(input: CrazyGamesCheckInput): {
  checks: GamePackageCheck[];
  limitBytes: number;
  sdk: CrazyGamesSdkStatus;
} {
  const decoder = new TextDecoder('utf-8');
  const packedEntries = (input.packedTexts ?? []).map(item => ({ name: item.name, data: item.text }));
  const sdk = inspectCrazyGamesSdk([...input.entries, ...packedEntries]);
  const initialLimitBytes = CRAZYGAMES_INITIAL_LIMIT_MB * 1024 * 1024;
  const studioExportLimitBytes = CRAZYGAMES_STUDIO_EXPORT_LIMIT_MB * 1024 * 1024;
  const totalLimitBytes = CRAZYGAMES_TOTAL_LIMIT_MB * 1024 * 1024;
  const modeLimitMb = sdk.mode === 'basic' ? CRAZYGAMES_INITIAL_LIMIT_MB : CRAZYGAMES_STUDIO_EXPORT_LIMIT_MB;

  const checks: GamePackageCheck[] = [];

  if (input.bytes > totalLimitBytes) {
    checks.push({
      label: 'Package size',
      value: '{size} of {limit} MB',
      vars: { size: formatBytes(input.bytes), limit: CRAZYGAMES_TOTAL_LIMIT_MB },
      fix: 'Compress or remove large images, audio, or assets so the package stays under {limit} MB.',
      fixVars: { limit: CRAZYGAMES_TOTAL_LIMIT_MB },
      tone: 'fail',
    });
  } else if (input.bytes > studioExportLimitBytes) {
    checks.push({
      label: 'Package size',
      value: '{size} exceeds Studio’s {exportLimit} MB export cap (CrazyGames Full Launch allows {platformLimit} MB total)',
      vars: {
        size: formatBytes(input.bytes),
        exportLimit: CRAZYGAMES_STUDIO_EXPORT_LIMIT_MB,
        platformLimit: CRAZYGAMES_TOTAL_LIMIT_MB,
      },
      fix: 'Compress large images, audio, or 3D models to stay under Studio’s {exportLimit} MB export cap, or package externally for CrazyGames’ {platformLimit} MB Full Launch ceiling.',
      fixVars: {
        exportLimit: CRAZYGAMES_STUDIO_EXPORT_LIMIT_MB,
        platformLimit: CRAZYGAMES_TOTAL_LIMIT_MB,
      },
      tone: 'fail',
    });
  } else if (input.bytes > initialLimitBytes) {
    if (sdk.mode === 'basic') {
      checks.push({
        label: 'Package size',
        value: '{size} exceeds Basic Launch 50 MB cap (Studio exports up to 64 MB; CrazyGames Full Launch with SDK v3 allows 250 MB total, 50 MB initial)',
        vars: { size: formatBytes(input.bytes) },
        fix: 'Compress or remove large images, audio, or assets so the package stays under {limit} MB.',
        fixVars: { limit: CRAZYGAMES_INITIAL_LIMIT_MB },
        tone: 'fail',
      });
    } else {
      checks.push({
        label: 'Package size',
        value: '{size} exceeds 50 MB initial download target (Studio exports up to 64 MB; CrazyGames allows 250 MB total with SDK v3)',
        vars: { size: formatBytes(input.bytes) },
        tone: 'warn',
        notice: true,
      });
    }
  } else {
    checks.push({
      label: 'Package size',
      value: '{size} of {limit} MB',
      vars: { size: formatBytes(input.bytes), limit: modeLimitMb },
      tone: 'ok',
    });
  }

  checks.push({
    label: 'Entry',
    value: 'index.html at the root of the zip',
    tone: 'ok',
  });

  checks.push(input.fileCount > CRAZYGAMES_MAX_FILES
    ? {
      label: 'File count',
      value: '{count} of {limit} files',
      vars: { count: input.fileCount, limit: CRAZYGAMES_MAX_FILES },
      fix: 'Reduce file count to {limit} or fewer before uploading to CrazyGames.',
      fixVars: { limit: CRAZYGAMES_MAX_FILES },
      tone: 'fail',
    }
    : {
      label: 'File count',
      value: '{count} of {limit} files',
      vars: { count: input.fileCount, limit: CRAZYGAMES_MAX_FILES },
      tone: 'ok',
    });

  const textAssetEntries: Array<{ name: string; text: string }> = [
    ...input.entries
      .filter(entry => JS_FILE_RE.test(entry.name) || CSS_FILE_RE.test(entry.name))
      .map(entry => ({
        name: entry.name,
        text: typeof entry.data === 'string' ? entry.data : decoder.decode(entry.data),
      })),
    ...(input.packedTexts ?? []).filter(item => JS_FILE_RE.test(item.name) || CSS_FILE_RE.test(item.name)),
  ];

  const leadingSlashPaths = findCrazyGamesLeadingSlashPaths(input.html, textAssetEntries);
  checks.push(leadingSlashPaths.length
    ? {
      label: 'Relative paths',
      value: 'Found root-relative path(s): {paths}',
      vars: { paths: leadingSlashPaths.slice(0, 3).join(', ') },
      fix: 'Change leading-slash paths such as /assets/... to relative ./assets/... paths so CrazyGames sub-path hosting can load them.',
      tone: 'fail',
    }
    : {
      label: 'Relative paths',
      value: 'All asset and script paths are relative',
      tone: 'ok',
    });

  const unresolvedUrls = findUnresolvedStudioUrls(input.entries);
  const allMissing = [...new Set([...input.missingFiles, ...unresolvedUrls])];
  checks.push(allMissing.length
    ? {
      label: 'Local files',
      value: '{count} file(s) could not be read: {files}',
      vars: { count: allMissing.length, files: allMissing.slice(0, 3).join(', ') },
      fix: 'Restore the missing file(s) or fix broken relative paths in index.html, then rebuild.',
      tone: 'fail',
    }
    : {
      label: 'Local files',
      value: 'Inlined {count} file(s) into the package',
      vars: { count: input.fileCount },
      tone: 'ok',
    });

  const external = findCrazyGamesExternalHosts(input.html);
  checks.push(external.length
    ? {
      label: 'External resources',
      value: 'Still loads from {hosts}',
      vars: { hosts: external.join(', ') },
      tone: 'warn',
      notice: true,
    }
    : {
      label: 'External resources',
      value: sdk.hasSdkScript ? 'None besides CrazyGames SDK v3' : 'None',
      tone: 'ok',
    });

  if (sdk.mode === 'basic') {
    checks.push({
      label: 'CrazyGames SDK v3',
      value: 'Ready for Basic Launch (no-SDK test); ask Agent to integrate SDK v3 for Full Launch ads',
      tone: 'ok',
      notice: true,
    });
  } else if (sdk.mode === 'full') {
    checks.push({
      label: 'CrazyGames SDK v3',
      value: 'Full Launch SDK v3 integrated (init, loading, gameplay, ads, muteAudio, AdBlock fallback)',
      tone: 'ok',
      notice: true,
    });
  } else {
    checks.push({
      label: 'CrazyGames SDK v3',
      value: 'Partial SDK v3 detected; missing {hooks}',
      vars: { hooks: sdk.missingHooks.join(', ') },
      tone: 'warn',
      notice: true,
    });
  }

  return {
    checks,
    limitBytes: modeLimitMb * 1024 * 1024,
    sdk,
  };
}

function isLoadedDirectory(loaded: LoadedGameDirectory | LoadedGameHtml): loaded is LoadedGameDirectory {
  return 'files' in loaded;
}

/** Builds `<slug>-crazygames.zip` and runs CrazyGames package & SDK v3 verification. */
export async function buildCrazyGamesPackageFromLoaded(
  slug: string,
  loaded: LoadedGameDirectory | LoadedGameHtml,
): Promise<GamePackageResult> {
  const entries: Array<{ name: string; data: Uint8Array | string }> = [{ name: 'index.html', data: loaded.html }];
  let packedTexts: Array<{ name: string; text: string }> = [];

  if (isLoadedDirectory(loaded)) {
    for (const [rel, bytes] of loaded.files) {
      if (rel === 'index.html') continue;
      entries.push({ name: rel, data: bytes });
    }
    if (loaded.files.has('_om_packs/vfs.js')) {
      const decoder = new TextDecoder('utf-8');
      const vfsEntries = await readVfsPackedEntries(loaded.files, relPath => TEXT_SCAN_RE.test(relPath));
      packedTexts = vfsEntries.map(item => ({ name: item.name, text: decoder.decode(item.data) }));
    }
  }

  const data = await zipDeflate(entries);
  const { checks, limitBytes } = evaluateCrazyGamesChecks({
    bytes: data.length,
    fileCount: entries.length,
    html: loaded.html,
    missingFiles: loaded.missing,
    entries,
    packedTexts,
  });

  return {
    fileName: `${slug}-crazygames.zip`,
    bytes: data.length,
    limitBytes,
    checks,
    blob: new Blob([data], { type: 'application/zip' }),
  };
}
