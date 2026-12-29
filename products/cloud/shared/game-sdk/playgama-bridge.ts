/**
 * Playgama Bridge SDK v2 integration helpers shared between Studio browser packaging
 * and Node backend channel exports.
 *
 * Pure ES/TypeScript module with zero Node-only dependencies, consuming the unmodified
 * Playgama Bridge v2 CDN script (LGPL-3.0-or-later) loaded at runtime in Playgama exports.
 * Mounts `window.OpenDesignGameSDK` plus compatibility aliases (`OpenGameSDK`, `GameBridge`,
 * `OpenGamePlaygama`) driven by `GAME_SDK_CONFIG`.
 */
import {
  buildInstallSdkGlobalsSnippet,
  buildReadOrInitSdkGlobalSnippet,
  buildStandaloneAudioGuardSnippet,
  buildStandardSdkModulesSnippet,
  escapeHtmlAttr,
  extractExecutableScriptTags,
  findFirstExecutableHtmlAnchor,
  maskHtmlRawBodiesAndQuotedAttrs,
  maskNonExecutableHtml,
  safeJson,
} from '../../packages/opengame-sdk/src/bridges/common.ts';
import { GAME_SDK_ALL_GLOBAL_NAMES, GAME_SDK_CONFIG } from './config.ts';

export const PLAYGAMA_BRIDGE_CDN_URL = 'https://bridge.playgama.com/v2/stable/playgama-bridge.js';
export const PLAYGAMA_BRIDGE_CONFIG_FILE = 'playgama-bridge-config.json';
export const PLAYGAMA_ADAPTER_SCRIPT_FILE = 'playgama-opengame-bridge.js';
export const PLAYGAMA_MAX_ARCHIVE_MB = 300;
export const PLAYGAMA_CONSOLE_URL = 'https://developer.playgama.com/';
export const PLAYGAMA_DOCS_URL = 'https://wiki.playgama.com/playgama/bridge-sdk/getting-started';

export interface PlaygamaBridgeConfigOptions {
  adaptToSafeArea?: boolean;
  minimumDelayBetweenInterstitial?: number;
  debug?: boolean;
  sendAnalyticsEvents?: boolean;
}

export interface PlaygamaBridgeScriptOptions {
  initTimeoutMs?: number;
  showTimeoutMs?: number;
  /** Optional game identifier used to isolate per-game localStorage fallback & pending journal keys. */
  gameId?: string;
  /** Optional explicit storage prefix override (defaults to `og_pg:<safeGameId>:` or `og_pg:`). */
  storageNamespace?: string;
  /** Optional declared ad placements (`game.json`, `{ placements }`, or array) used to enforce per-placement interstitial `minIntervalSec` cooldowns. */
  placements?: unknown;
}

function extractPlaygamaPlacements(manifestOrGame: unknown): readonly unknown[] | null {
  if (!manifestOrGame || typeof manifestOrGame !== 'object') return null;
  if (Array.isArray(manifestOrGame)) return manifestOrGame;
  const record = manifestOrGame as Record<string, unknown>;
  const sdk = record.sdk && typeof record.sdk === 'object' && !Array.isArray(record.sdk)
    ? (record.sdk as Record<string, unknown>)
    : null;
  const ads = record.ads && typeof record.ads === 'object' && !Array.isArray(record.ads)
    ? (record.ads as Record<string, unknown>)
    : null;
  const sdkAds = sdk?.ads && typeof sdk.ads === 'object' && !Array.isArray(sdk.ads)
    ? (sdk.ads as Record<string, unknown>)
    : null;
  const placements = Array.isArray(record.placements)
    ? record.placements
    : Array.isArray(sdkAds?.placements)
      ? sdkAds.placements
      : ads?.placements;
  return Array.isArray(placements) ? placements : null;
}

function collectInterstitialMinIntervals(manifestOrGame: unknown): Record<string, number> {
  const placements = extractPlaygamaPlacements(manifestOrGame);
  const map: Record<string, number> = Object.create(null);
  if (!placements) return map;
  for (const item of placements) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    if (entry.kind !== 'interstitial') continue;
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!id) continue;
    if (typeof entry.minIntervalSec !== 'number' || !Number.isFinite(entry.minIntervalSec) || entry.minIntervalSec < 0) {
      continue;
    }
    const rounded = Math.round(entry.minIntervalSec);
    if (map[id] === undefined || rounded > map[id]) {
      map[id] = rounded;
    }
  }
  return map;
}

function resolvePlaygamaStorageKeys(options: PlaygamaBridgeScriptOptions): { localPrefix: string; pendingJournalKey: string } {
  const customNs = typeof options.storageNamespace === 'string' ? options.storageNamespace.trim() : '';
  if (customNs) {
    const localPrefix = customNs.endsWith(':') ? customNs : `${customNs}:`;
    const journalScope = customNs.replace(/:+$/, '');
    return {
      localPrefix,
      pendingJournalKey: journalScope ? `__om_pg_pending__:${journalScope}` : '__om_pg_pending__',
    };
  }
  if (typeof options.gameId === 'string' && options.gameId.trim().length > 0) {
    const safe = options.gameId
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64);
    if (safe) {
      return {
        localPrefix: `og_pg:${safe}:`,
        pendingJournalKey: `__om_pg_pending__:${safe}`,
      };
    }
  }
  return {
    localPrefix: 'og_pg:',
    pendingJournalKey: '__om_pg_pending__',
  };
}

/**
 * Extracts the minimum declared non-negative `minIntervalSec` across interstitial placements
 * for Playgama's global `minimumDelayBetweenInterstitial` config floor so shorter placements
 * are not over-throttled, while `buildPlaygamaOpenGameBridgeScript({ placements })` enforces
 * each placement's exact `minIntervalSec` and returns `status: 'cooldown'`.
 * Returns `undefined` when no interstitial interval is declared so callers fall back to `60`.
 */
export function resolvePlaygamaInterstitialDelay(manifestOrGame: unknown): number | undefined {
  const placements = extractPlaygamaPlacements(manifestOrGame);
  if (!placements) return undefined;
  let minDelay: number | undefined;
  for (const item of placements) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    if (entry.kind !== 'interstitial') continue;
    if (typeof entry.minIntervalSec !== 'number' || !Number.isFinite(entry.minIntervalSec) || entry.minIntervalSec < 0) {
      continue;
    }
    const rounded = Math.round(entry.minIntervalSec);
    if (minDelay === undefined || rounded < minDelay) {
      minDelay = rounded;
    }
  }
  return minDelay;
}

const EXTERNAL_SOCIAL_IMAGE_META_KEYS = new Set([
  'og:image',
  'og:image:url',
  'og:image:secure_url',
  'twitter:image',
  'twitter:image:src',
]);

/**
 * Removes active `<meta>` tags for `og:image*` and `twitter:image*` whose `content` points to
 * an external URL (`http://`, `https://`, or `//`) so cloud-share social cards do not leak into
 * self-contained Playgama zip archives.
 */
export function stripPlaygamaExternalSocialMeta(html: string): string {
  const masked = maskHtmlRawBodiesAndQuotedAttrs(html);
  const ranges: Array<{ start: number; end: number }> = [];
  for (const match of masked.matchAll(/<meta\b[^>]*>/gi)) {
    const start = match.index;
    if (typeof start !== 'number') continue;
    const rawTag = html.slice(start, start + match[0].length);
    const attrSlice = rawTag.replace(/^<meta\b/i, '').replace(/\/?>$/, '');
    let key = '';
    let content = '';
    const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g;
    for (const attr of attrSlice.matchAll(attrRe)) {
      const attrName = (attr[1] ?? '').toLowerCase();
      const attrVal = (attr[2] ?? attr[3] ?? attr[4] ?? '').trim();
      if ((attrName === 'property' || attrName === 'name') && !key) {
        key = attrVal.toLowerCase();
      } else if (attrName === 'content' && !content) {
        content = attrVal;
      }
    }
    if (!EXTERNAL_SOCIAL_IMAGE_META_KEYS.has(key)) continue;
    if (!/^(?:https?:)?\/\//i.test(content)) continue;
    let end = start + match[0].length;
    if (html[end] === '\r' && html[end + 1] === '\n') end += 2;
    else if (html[end] === '\n') end += 1;
    ranges.push({ start, end });
  }
  if (ranges.length === 0) return html;
  let out = html;
  for (let i = ranges.length - 1; i >= 0; i -= 1) {
    out = `${out.slice(0, ranges[i].start)}${out.slice(ranges[i].end)}`;
  }
  return out;
}

/**
 * Generates the default `playgama-bridge-config.json` placed alongside `index.html`.
 */
export function buildPlaygamaBridgeConfig(options: PlaygamaBridgeConfigOptions = {}): string {
  const minDelay = typeof options.minimumDelayBetweenInterstitial === 'number'
    && Number.isFinite(options.minimumDelayBetweenInterstitial)
    ? Math.max(0, Math.round(options.minimumDelayBetweenInterstitial))
    : 60;
  const config: Record<string, unknown> = {
    game: {
      adaptToSafeArea: options.adaptToSafeArea ?? true,
    },
    advertisement: {
      minimumDelayBetweenInterstitial: minDelay,
    },
    payments: [],
    leaderboards: [],
  };
  if (typeof options.debug === 'boolean') config.debug = options.debug;
  config.sendAnalyticsEvents = typeof options.sendAnalyticsEvents === 'boolean' ? options.sendAnalyticsEvents : true;
  return `${JSON.stringify(config, null, 2)}\n`;
}

interface ParsedPlaygamaScriptTag {
  start: number;
  end: number;
  isCdn: boolean;
  isAdapter: boolean;
  isClassicSync: boolean;
}

/** Returns true only when `attrs` describes an executable JavaScript `<script>` tag. */
function isExecutableScriptType(attrs: string): boolean {
  const typeMatch = /(?:^|[\s/])type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
  const type = (typeMatch?.[1] ?? typeMatch?.[2] ?? typeMatch?.[3] ?? '').trim().toLowerCase();
  // JSON / importmap and other data blocks are not executable; empty type and `module` are.
  return !type || type === 'module' || /^(?:text|application)\/(?:x-)?(?:java|ecma)script(?:\s*;|$)/.test(type);
}

function parsePlaygamaScriptTags(html: string): ParsedPlaygamaScriptTag[] {
  const escapedCdn = escapeHtmlAttr(PLAYGAMA_BRIDGE_CDN_URL);
  const escapedAdapterDot = escapeHtmlAttr(`./${PLAYGAMA_ADAPTER_SCRIPT_FILE}`);
  const escapedAdapterPlain = escapeHtmlAttr(PLAYGAMA_ADAPTER_SCRIPT_FILE);
  const out: ParsedPlaygamaScriptTag[] = [];

  for (const tag of extractExecutableScriptTags(html)) {
    const attrs = tag.attrs;
    const typeMatch = /(?:^|[\s/])type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const type = (typeMatch?.[1] ?? typeMatch?.[2] ?? typeMatch?.[3] ?? '').trim().toLowerCase();
    if (!isExecutableScriptType(attrs)) {
      continue;
    }

    const srcMatch = /(?:^|[\s/])src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/i.exec(attrs);
    const rawSrc = (srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? '').trim();
    const isCdn = rawSrc === PLAYGAMA_BRIDGE_CDN_URL || rawSrc === escapedCdn;
    const isAdapter = (
      rawSrc === `./${PLAYGAMA_ADAPTER_SCRIPT_FILE}`
      || rawSrc === PLAYGAMA_ADAPTER_SCRIPT_FILE
      || rawSrc === escapedAdapterDot
      || rawSrc === escapedAdapterPlain
    );
    if (!isCdn && !isAdapter) continue;

    const hasAsync = /(?:^|[\s/])async(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?(?=[\s/>]|$)/i.test(attrs);
    const hasDefer = /(?:^|[\s/])defer(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?(?=[\s/>]|$)/i.test(attrs);
    out.push({
      start: tag.start,
      end: tag.end,
      isCdn,
      isAdapter,
      isClassicSync: type !== 'module' && !hasAsync && !hasDefer,
    });
  }

  return out;
}

/** Returns true only when active classic synchronous HTML loads the unmodified official Playgama Bridge CDN script. */
export function hasPlaygamaBridgeScript(html: string): boolean {
  const cdnTags = parsePlaygamaScriptTags(html).filter(t => t.isCdn);
  return cdnTags.length > 0 && cdnTags.every(t => t.isClassicSync);
}

/** Returns true only when active classic synchronous HTML loads the bundled OpenGame Playgama adapter script. */
export function hasPlaygamaAdapterScript(html: string): boolean {
  const adapterTags = parsePlaygamaScriptTags(html).filter(t => t.isAdapter);
  return adapterTags.length > 0 && adapterTags.every(t => t.isClassicSync);
}

/**
 * Returns true when the Playgama bridge loads correctly and early enough:
 * - the classic synchronous CDN script precedes the classic synchronous adapter script,
 * - no other executable JavaScript `<script>` runs before the adapter (e.g. a game bundle in `<body>`),
 * - the adapter stays before an active `</head>` anchor when the document has one.
 */
export function hasOrderedPlaygamaBridgeScripts(html: string): boolean {
  const tags = parsePlaygamaScriptTags(html);
  const cdnTags = tags.filter(t => t.isCdn);
  const adapterTags = tags.filter(t => t.isAdapter);
  if (cdnTags.length === 0 || adapterTags.length === 0) return false;
  if (!cdnTags.every(t => t.isClassicSync) || !adapterTags.every(t => t.isClassicSync)) return false;
  if (cdnTags[0].start >= adapterTags[0].start) return false;

  const adapterEnd = adapterTags[0].end;
  const bridgeStarts = new Set(tags.map(t => t.start));
  for (const tag of extractExecutableScriptTags(html)) {
    if (bridgeStarts.has(tag.start)) continue;
    if (!isExecutableScriptType(tag.attrs)) continue;
    if (tag.start < adapterEnd) return false;
  }

  const headCloseAnchor = findFirstExecutableHtmlAnchor(html, /<\/head\s*>/i);
  if (headCloseAnchor && adapterEnd > headCloseAnchor.index) return false;
  return true;
}

const BENIGN_XML_NS_PREFIXES = [
  'http://www.w3.org/',
  'https://www.w3.org/',
  'http://purl.org/',
  'http://schemas.openxmlformats.org/',
  'http://schemas.microsoft.com/',
];

function extractJsStringLiterals(source: string): string[] {
  const out: string[] = [];
  const n = source.length;

  const scanJs = (start: number, stopOnBrace: boolean): number => {
    let i = start;
    let braceDepth = 0;
    while (i < n) {
      const ch = source[i];
      if (ch === '/' && source[i + 1] === '/') {
        while (i < n && source[i] !== '\n') i += 1;
        continue;
      }
      if (ch === '/' && source[i + 1] === '*') {
        i += 2;
        while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
        i += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const quote = ch;
        let val = '';
        i += 1;
        while (i < n) {
          const c = source[i];
          if (c === '\\') {
            if (i + 1 < n) val += source[i + 1];
            i += 2;
            continue;
          }
          if (c === quote) {
            i += 1;
            break;
          }
          val += c;
          i += 1;
        }
        if (val) out.push(val);
        continue;
      }
      if (ch === '`') {
        let chunk = '';
        i += 1;
        while (i < n) {
          const c = source[i];
          if (c === '\\') {
            if (i + 1 < n) chunk += source[i + 1];
            i += 2;
            continue;
          }
          if (c === '$' && source[i + 1] === '{') {
            if (chunk) {
              out.push(chunk);
              chunk = '';
            }
            i = scanJs(i + 2, true);
            continue;
          }
          if (c === '`') {
            i += 1;
            break;
          }
          chunk += c;
          i += 1;
        }
        if (chunk) out.push(chunk);
        continue;
      }
      if (stopOnBrace) {
        if (ch === '{') {
          braceDepth += 1;
        } else if (ch === '}') {
          if (braceDepth === 0) return i + 1;
          braceDepth -= 1;
        }
      }
      i += 1;
    }
    return i;
  };

  scanJs(0, false);
  return out;
}

/**
 * Records an external host for a discovered URL.
 * `allowXmlNamespace` is only enabled for JavaScript string literals, where `http://www.w3.org/...`
 * and Office schema namespaces are inert identifiers rather than fetched resources. HTML resource
 * attributes, CSS and inline styles never resolve XML namespaces, so they must report those hosts.
 */
function recordExternalHost(
  urlStr: string,
  allowedExact: readonly string[],
  hosts: Set<string>,
  allowXmlNamespace = false,
): void {
  const clean = urlStr.trim();
  const normalized = clean.startsWith('//')
    ? (/^\/\/(?:[a-z0-9.-]+|\[[0-9a-f:.]+\])(?::\d+)?(?:[/?#]|$)/i.test(clean) ? `https:${clean}` : '')
    : (/^https?:\/\//i.test(clean) ? clean : '');
  if (!normalized) return;
  if (allowedExact.includes(clean) || allowedExact.includes(normalized)) return;
  if (allowXmlNamespace) {
    const lower = normalized.toLowerCase();
    if (BENIGN_XML_NS_PREFIXES.some((prefix) => lower.startsWith(prefix))) return;
  }
  try {
    hosts.add(new URL(normalized).host);
  } catch {
    hosts.add(clean);
  }
}

const JS_EXTERNAL_URL_RE = /^(?:https?:\/\/|\/\/(?:(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})|(?:\d{1,3}\.){3}\d{1,3}|\[[0-9a-f:.]+\]|localhost)(?::\d+)?(?:[/?#]|$))/i;

/**
 * Scans all staged Playgama text archive entries (HTML, CSS, JS modules) for external
 * `http(s)://` and protocol-relative `//host/...` resource URLs outside `PLAYGAMA_BRIDGE_CDN_URL`.
 */
export function findPlaygamaExternalHosts(entries: ReadonlyArray<{ name: string; content: string }>): string[] {
  const hosts = new Set<string>();
  const allowedExact = [PLAYGAMA_BRIDGE_CDN_URL];
  const cssUrlRe = /url\(\s*['"]?((?:https?:)?\/\/[^'")\s]+)['"]?\s*\)|@import\s+(?:url\(\s*)?['"]((?:https?:)?\/\/[^'"]+)['"]/gi;

  for (const entry of entries) {
    const name = entry.name;
    if (name === PLAYGAMA_ADAPTER_SCRIPT_FILE || name === PLAYGAMA_BRIDGE_CONFIG_FILE) continue;
    if (!/\.(?:html?|css|m?js|cjs)$/i.test(name)) continue;

    if (/\.html?$/i.test(name)) {
      const masked = maskNonExecutableHtml(entry.content);
      for (const match of masked.matchAll(/(?:^|[\s/])(?:src|href|poster|action|data)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>"']+))/gi)) {
        const raw = (match[1] ?? match[2] ?? match[3] ?? '').trim();
        if (/^(?:https?:)?\/\//i.test(raw)) recordExternalHost(raw, allowedExact, hosts);
      }
      for (const match of masked.matchAll(/(?:^|[\s/])srcset\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>"']+))/gi)) {
        const srcsetVal = match[1] ?? match[2] ?? match[3] ?? '';
        for (const candidate of srcsetVal.matchAll(/(?:^|,)\s*((?:https?:)?\/\/[^\s,]+)/gi)) {
          recordExternalHost(candidate[1] ?? '', allowedExact, hosts);
        }
      }
      for (const match of masked.matchAll(/(?:^|[\s/])style\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi)) {
        const styleVal = (match[1] ?? match[2] ?? match[3] ?? '').replace(/\/\*[\s\S]*?\*\//g, ' ');
        for (const u of styleVal.matchAll(cssUrlRe)) {
          recordExternalHost(u[1] ?? u[2] ?? '', allowedExact, hosts);
        }
      }
      for (const match of masked.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
        const css = (match[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, ' ');
        for (const u of css.matchAll(cssUrlRe)) {
          recordExternalHost(u[1] ?? u[2] ?? '', allowedExact, hosts);
        }
      }
      for (const match of masked.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
        const attrs = match[1] ?? '';
        if (/(?:^|[\s/])src\s*=/i.test(attrs)) continue;
        for (const lit of extractJsStringLiterals(match[2] ?? '')) {
          if (JS_EXTERNAL_URL_RE.test(lit)) {
            // JS string literals may legitimately hold inert XML namespace identifiers.
            recordExternalHost(lit, allowedExact, hosts, true);
          }
        }
      }
      continue;
    }

    if (/\.css$/i.test(name)) {
      const css = entry.content.replace(/\/\*[\s\S]*?\*\//g, ' ');
      for (const match of css.matchAll(cssUrlRe)) {
        recordExternalHost(match[1] ?? match[2] ?? '', allowedExact, hosts);
      }
      continue;
    }

    for (const lit of extractJsStringLiterals(entry.content)) {
      if (JS_EXTERNAL_URL_RE.test(lit)) {
        recordExternalHost(lit, allowedExact, hosts, true);
      }
    }
  }

  return [...hosts].sort();
}

/**
 * Injects Playgama Bridge CDN script before `./playgama-opengame-bridge.js` inside `<head>`
 * (or directly relative to an existing CDN / adapter tag so CDN always loads first).
 *
 * - Already correctly ordered and isolated documents are returned unchanged.
 * - Host-authored `async` / `defer` / `module` loads are never rewritten so preflight can report them.
 * - Classic synchronous tags that are misplaced (for example in `<body>` after the game bundle) are
 *   relocated into `<head>` ahead of every executable script.
 */
export function injectPlaygamaBridgeHtml(html: string): string {
  const cdnTag = `<script src="${PLAYGAMA_BRIDGE_CDN_URL}"></script>`;
  const adapterTag = `<script src="./${PLAYGAMA_ADAPTER_SCRIPT_FILE}"></script>`;
  const block = `${cdnTag}\n${adapterTag}`;
  const parsed = parsePlaygamaScriptTags(html);
  const cdnTags = parsed.filter(t => t.isCdn);
  const adapterTags = parsed.filter(t => t.isAdapter);

  if (hasOrderedPlaygamaBridgeScripts(html)) {
    return html;
  }

  if (parsed.some(t => !t.isClassicSync)) {
    // Keep host-authored async/defer/module loads untouched; preflight reports them separately.
    if (cdnTags.length > 0 && adapterTags.length > 0) {
      return html;
    }
    if (cdnTags.length > 0 && adapterTags.length === 0) {
      const insertAt = cdnTags[0].end;
      return `${html.slice(0, insertAt)}\n${adapterTag}${html.slice(insertAt)}`;
    }
    if (cdnTags.length === 0 && adapterTags.length > 0) {
      const insertAt = adapterTags[0].start;
      return `${html.slice(0, insertAt)}${cdnTag}\n${html.slice(insertAt)}`;
    }
    return injectPlaygamaBridgeBlock(html, block);
  }

  if (parsed.length > 0) {
    // Classic synchronous tags exist but run too late: drop them, then inject ahead of game scripts.
    let stripped = html;
    for (const tag of [...parsed].sort((a, b) => b.start - a.start)) {
      stripped = `${stripped.slice(0, tag.start)}${stripped.slice(tag.end)}`;
    }
    return injectPlaygamaBridgeBlock(stripped, block);
  }

  return injectPlaygamaBridgeBlock(html, block);
}

/**
 * Inserts the bridge block at the first active `<head>` anchor, else after `<html>`/`<!doctype>`.
 */
function injectPlaygamaBridgeBlock(html: string, block: string): string {
  // Anchor on active tags only, so tag-looking text inside comments or inline script strings
  // can never receive the bridge block.
  const headAnchor = findFirstExecutableHtmlAnchor(html, /<head\b[^>]*>/i);
  if (headAnchor) {
    const cut = headAnchor.index + headAnchor.length;
    return `${html.slice(0, cut)}\n${block}${html.slice(cut)}`;
  }
  const wrapAnchor = findFirstExecutableHtmlAnchor(html, /<html\b[^>]*>/i)
    ?? findFirstExecutableHtmlAnchor(html, /<!doctype\b[^>]*>/i);
  if (wrapAnchor) {
    const cut = wrapAnchor.index + wrapAnchor.length;
    return `${html.slice(0, cut)}\n<head>\n${block}\n</head>${html.slice(cut)}`;
  }
  return `<head>\n${block}\n</head>\n${html}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const SDK_ADS_HOOK_NAMES = GAME_SDK_ALL_GLOBAL_NAMES.map(escapeRegExp).join('|');
const PLAYGAMA_AD_HOOKS_RE = new RegExp(
  `\\bshowInterstitial\\s*\\(|\\bshowRewarded\\s*\\(|\\bbridge\\.advertisement\\b|\\b(?:${SDK_ADS_HOOK_NAMES})\\.ads\\b`,
);

/** Checks whether game source files call interstitial or rewarded ad APIs. */
export function hasPlaygamaAdHooks(sources: readonly string[]): boolean {
  for (const source of sources) {
    if (PLAYGAMA_AD_HOOKS_RE.test(source)) return true;
  }
  return false;
}

/** Filters zip entry paths containing non-ASCII characters disallowed by Playgama archives. */
export function findNonAsciiPlaygamaPaths(paths: readonly string[]): string[] {
  return paths.filter(entry => !/^[\x20-\x7e]+$/.test(entry));
}

/** Validates that a JSON string decodes to a non-null plain object. */
export function isValidJsonObject(raw: string): boolean {
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

/**
 * Generates `playgama-opengame-bridge.js`, the OpenDesign Game SDK adapter layer
 * on top of Playgama Bridge v2 (`window.bridge`).
 */
export function buildPlaygamaOpenGameBridgeScript(options: PlaygamaBridgeScriptOptions = {}): string {
  const initTimeoutMs = typeof options.initTimeoutMs === 'number' && Number.isFinite(options.initTimeoutMs) && options.initTimeoutMs > 0
    ? Math.round(options.initTimeoutMs)
    : 15000;
  const showTimeoutMs = typeof options.showTimeoutMs === 'number' && Number.isFinite(options.showTimeoutMs) && options.showTimeoutMs > 0
    ? Math.round(options.showTimeoutMs)
    : 90000;

  const { localPrefix, pendingJournalKey } = resolvePlaygamaStorageKeys(options);
  const localPrefixJson = safeJson(localPrefix);
  const pendingJournalKeyJson = safeJson(pendingJournalKey);
  const interstitialCooldownsJson = safeJson(collectInterstitialMinIntervals(options.placements));

  const standaloneAudioGuardSnippet = buildStandaloneAudioGuardSnippet();
  const readExistingSnippet = buildReadOrInitSdkGlobalSnippet('root', 'existing');
  const installGlobalsSnippet = buildInstallSdkGlobalsSnippet('root', 'existing');
  const standardModulesSnippet = buildStandardSdkModulesSnippet('playgama', {
    namespace: localPrefix,
    preserveExisting: true,
    analytics: {
      transport: 'playgama',
      gameId: options.gameId,
      channel: 'playgama',
    },
  });
  const primaryNameJson = safeJson(GAME_SDK_CONFIG.globalName);

  return `/* @opengame/sdk — Playgama Bridge v2 Adapter (${GAME_SDK_CONFIG.globalName}) */
(function () {
  var root = typeof globalThis !== 'undefined' ? globalThis : window;
  if (root.__omPlaygamaBridgeInstalled) return;
  root.__omPlaygamaBridgeInstalled = true;

  var AD_LOG_LIMIT = 100;
  var INIT_TIMEOUT_MS = ${initTimeoutMs};
  var SHOW_TIMEOUT_MS = ${showTimeoutMs};
  var INTERSTITIAL_COOLDOWNS = ${interstitialCooldownsJson};
  var lastInterstitialAt = Object.create(null);
  var logBuffer = Array.isArray(root.__PLAYGAMA_AD_LOG__) ? root.__PLAYGAMA_AD_LOG__ : [];
  root.__PLAYGAMA_AD_LOG__ = logBuffer;

  function pushLog(event, detail) {
    try {
      logBuffer.push({ ts: Date.now(), event: event, detail: detail || null });
      if (logBuffer.length > AD_LOG_LIMIT) logBuffer.splice(0, logBuffer.length - AD_LOG_LIMIT);
    } catch (_) {}
  }

  // Reuse Studio's host __OM_AUDIO_GUARD_CTRL__ when active to avoid double AudioContext/Audio
  // wrapping; otherwise install the shared standalone guard (covering AudioContext, DOM media,
  // and detached new Audio() instances) and mirror it to __OM_PLAYGAMA_AUDIO_GUARD__.
${standaloneAudioGuardSnippet}
  var audioGuard = (function resolveAudioGuard() {
    var ctrl = root.__OM_AUDIO_GUARD_CTRL__;
    if (
      ctrl
      && typeof ctrl.acquireMute === 'function'
      && typeof ctrl.releaseMute === 'function'
    ) {
      root.__OM_PLAYGAMA_AUDIO_GUARD__ = ctrl;
      return {
        isMuted: function () {
          return typeof ctrl.isMuted === 'function' ? Boolean(ctrl.isMuted()) : false;
        },
        acquireMute: function (reason) {
          ctrl.acquireMute(reason || 'ads');
        },
        releaseMute: function (reason) {
          ctrl.releaseMute(reason || 'ads');
        }
      };
    }
    var noop = {
      isMuted: function () { return false; },
      acquireMute: function () {},
      releaseMute: function () {}
    };
    root.__OM_PLAYGAMA_AUDIO_GUARD__ = noop;
    return noop;
  })();

  function getRawBridge() {
    return root.bridge || root.playgamaBridge || null;
  }

  var initPromise = null;
  var initSucceeded = false;
  var readyPromise = null;
  var listenersBound = false;
  var firstFrameSent = false;
  var readySent = false;
  var lastProgress = -1;
  var inFlight = false;
  var nextFlightToken = 0;
  var activeStaleToken = 0;
  var adOverlayActive = false;
  var platformAudioEnabled = true;
  var platformPaused = false;
  var visibilityHidden = false;
  var globalPauseHandler = null;
  var adEventListeners = new Set();
  var audioListeners = new Set();
  var pauseListeners = new Set();

  function emitAdEvent(type, placement, kind, extra) {
    var payload = {
      type: type,
      placement: placement || kind,
      kind: kind,
      provider: 'playgama',
      timestamp: Date.now()
    };
    if (extra) {
      if (extra.code) payload.code = extra.code;
      if (typeof extra.rewarded === 'boolean') payload.rewarded = extra.rewarded;
    }
    pushLog('ad:' + type, payload);
    adEventListeners.forEach(function (fn) { try { fn(payload); } catch (_) {} });
  }

  function notifyAudio(enabled) {
    audioListeners.forEach(function (fn) { try { fn(Boolean(enabled)); } catch (_) {} });
  }

  function notifyPause(paused) {
    pauseListeners.forEach(function (fn) { try { fn(Boolean(paused)); } catch (_) {} });
  }

  function enterAdOverlay(capturedGlobal) {
    if (adOverlayActive) return;
    adOverlayActive = true;
    audioGuard.acquireMute('ads');
    notifyAudio(false);
    notifyPause(true);
    if (capturedGlobal && typeof capturedGlobal.onPause === 'function') {
      try { capturedGlobal.onPause(); } catch (_) {}
    }
  }

  function leaveAdOverlay(capturedGlobal) {
    if (!adOverlayActive) return;
    adOverlayActive = false;
    if (capturedGlobal && typeof capturedGlobal.onResume === 'function') {
      try { capturedGlobal.onResume(); } catch (_) {}
    }
    audioGuard.releaseMute('ads');
    var effectivePaused = platformPaused || visibilityHidden;
    var effectiveAudio = platformAudioEnabled && !effectivePaused && !audioGuard.isMuted();
    notifyAudio(effectiveAudio);
    notifyPause(effectivePaused);
  }

  function errorText(err) {
    return err && err.message ? err.message : String(err);
  }

  function bindBridgeEvents(b) {
    if (listenersBound || !b) return;
    var platform;
    try {
      platform = b.platform;
    } catch (err) {
      pushLog('platform:bind_failed', { error: errorText(err) });
      return;
    }
    if (!platform || typeof platform.on !== 'function') return;
    listenersBound = true;

    function readPlatform(field, fallback) {
      try {
        return platform[field];
      } catch (err) {
        pushLog('platform:read_failed', { field: field, error: errorText(err) });
        return fallback;
      }
    }

    function subscribe(eventName, handler) {
      try {
        platform.on(eventName, handler);
      } catch (err) {
        pushLog('platform:subscribe_failed', { event: eventName, error: errorText(err) });
      }
    }

    platformAudioEnabled = readPlatform('isAudioEnabled', true) !== false;
    platformPaused = Boolean(readPlatform('isPaused', false));
    if (!platformAudioEnabled) {
      audioGuard.acquireMute('platform_audio');
      notifyAudio(false);
    }

    subscribe('audio_state_changed', function (enabled) {
      var prev = platformAudioEnabled;
      platformAudioEnabled = Boolean(enabled);
      pushLog('platform:audio_state_changed', { enabled: platformAudioEnabled });
      if (prev && !platformAudioEnabled) audioGuard.acquireMute('platform_audio');
      else if (!prev && platformAudioEnabled) audioGuard.releaseMute('platform_audio');
      notifyAudio(platformAudioEnabled && !adOverlayActive && !platformPaused && !visibilityHidden);
    });

    subscribe('pause_state_changed', function (paused) {
      var prev = platformPaused;
      platformPaused = Boolean(paused);
      pushLog('platform:pause_state_changed', { paused: platformPaused });
      if (!prev && platformPaused) audioGuard.acquireMute('platform_pause');
      else if (prev && !platformPaused) audioGuard.releaseMute('platform_pause');
      notifyPause(platformPaused || visibilityHidden || adOverlayActive);
      notifyAudio(platformAudioEnabled && !adOverlayActive && !platformPaused && !visibilityHidden);
    });

    subscribe('visibility_state_changed', function (state) {
      var prevHidden = visibilityHidden;
      visibilityHidden = state === 'hidden';
      pushLog('platform:visibility_state_changed', { state: state });
      if (!prevHidden && visibilityHidden) audioGuard.acquireMute('platform_visibility');
      else if (prevHidden && !visibilityHidden) audioGuard.releaseMute('platform_visibility');
      notifyPause(visibilityHidden || platformPaused || adOverlayActive);
      notifyAudio(platformAudioEnabled && !adOverlayActive && !platformPaused && !visibilityHidden);
    });
  }

  function readPlatformInitSnapshot(b) {
    var platform = null;
    try {
      platform = b && b.platform ? b.platform : null;
    } catch (_) {
      platform = null;
    }
    var platformId = 'standalone';
    var language = 'en';
    var isAudioEnabled = true;
    var isPaused = false;
    if (!platform) {
      return {
        platformId: platformId,
        language: language,
        isAudioEnabled: isAudioEnabled,
        isPaused: isPaused
      };
    }
    try {
      if (platform.id) platformId = platform.id;
    } catch (_) {}
    try {
      if (platform.language) language = platform.language;
    } catch (_) {}
    try {
      isAudioEnabled = platform.isAudioEnabled !== false;
    } catch (_) {}
    try {
      isPaused = Boolean(platform.isPaused);
    } catch (_) {}
    return {
      platformId: platformId,
      language: language,
      isAudioEnabled: isAudioEnabled,
      isPaused: isPaused
    };
  }

  function ensureInit(skipSyncKeys) {
    var b = getRawBridge();
    if (!b || typeof b.initialize !== 'function') {
      return Promise.resolve({
        ok: true,
        provider: 'mock',
        platformId: 'mock',
        language: (root.navigator && root.navigator.language ? String(root.navigator.language).slice(0, 2) : 'en'),
        isAudioEnabled: true,
        isPaused: false
      });
    }
    if (b.isInitialized) {
      initSucceeded = true;
      bindBridgeEvents(b);
      syncPendingLocalToHost(b, skipSyncKeys);
      var initSnapshot = readPlatformInitSnapshot(b);
      return Promise.resolve({
        ok: true,
        provider: 'playgama',
        platformId: initSnapshot.platformId,
        language: initSnapshot.language,
        isAudioEnabled: initSnapshot.isAudioEnabled,
        isPaused: initSnapshot.isPaused
      });
    }
    if (!initPromise) {
      pushLog('bridge:initialize_started');
      initPromise = new Promise(function (resolve) {
        var settled = false;
        var timer = setTimeout(function () {
          if (settled) return;
          settled = true;
          initPromise = null;
          pushLog('bridge:initialize_failed', { error: 'PLAYGAMA_INIT_TIMEOUT' });
          resolve({
            ok: false,
            provider: 'playgama',
            code: 'PLAYGAMA_INIT_TIMEOUT',
            platformId: 'standalone',
            language: 'en',
            isAudioEnabled: true,
            isPaused: false
          });
        }, INIT_TIMEOUT_MS);

        Promise.resolve().then(function () {
          return b.initialize();
        }).then(function () {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          initSucceeded = true;
          bindBridgeEvents(b);
          var doneSnapshot = readPlatformInitSnapshot(b);
          pushLog('bridge:initialize_completed', {
            platformId: doneSnapshot.platformId,
            language: doneSnapshot.language
          });
          syncPendingLocalToHost(b);
          resolve({
            ok: true,
            provider: 'playgama',
            platformId: doneSnapshot.platformId,
            language: doneSnapshot.language,
            isAudioEnabled: doneSnapshot.isAudioEnabled,
            isPaused: doneSnapshot.isPaused
          });
        }, function (err) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          initPromise = null;
          pushLog('bridge:initialize_failed', { error: err && err.message ? err.message : String(err) });
          resolve({
            ok: false,
            provider: 'playgama',
            code: 'PLAYGAMA_INIT_FAILED',
            platformId: 'standalone',
            language: 'en',
            isAudioEnabled: true,
            isPaused: false
          });
        });
      });
    }
    return initPromise;
  }

  function hasReadyHostBridge() {
    var b = getRawBridge();
    return Boolean(b && (initSucceeded || b.isInitialized));
  }

  function sendPlatformMessage(message, options) {
    return ensureInit().then(function (initInfo) {
      if (!initInfo.ok) return;
      var b = getRawBridge();
      if (!b || !b.platform || typeof b.platform.sendMessage !== 'function') return;
      pushLog('platform:sendMessage', { message: message, options: options || null });
      return b.platform.sendMessage(message, options);
    });
  }

  var lifecycleApi = {
    firstFrameReady: function () {
      if (firstFrameSent) return Promise.resolve();
      firstFrameSent = true;
      pushLog('lifecycle:first_frame_ready');
      return ensureInit().then(function () {});
    },
    setLoadingProgress: function (percent) {
      var n = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
      if (n <= lastProgress) return Promise.resolve();
      return ensureInit().then(function (initInfo) {
        if (!initInfo.ok) return;
        if (n <= lastProgress) return;
        lastProgress = n;
        var b = getRawBridge();
        if (b && typeof b.setGameLoadingProgress === 'function') {
          try { b.setGameLoadingProgress(n); } catch (_) {}
        }
        pushLog('lifecycle:loading_progress', { percent: n });
      });
    },
    isReadySent: function () { return readySent; },
    ready: function () {
      if (!firstFrameSent) {
        firstFrameSent = true;
        pushLog('lifecycle:first_frame_ready');
      }
      if (readySent) return Promise.resolve();
      if (readyPromise) return readyPromise;
      readyPromise = ensureInit().then(function (initInfo) {
        if (!initInfo.ok) {
          readyPromise = null;
          return;
        }
        if (readySent) {
          readyPromise = null;
          return;
        }
        var b = getRawBridge();
        if (lastProgress < 100) {
          lastProgress = 100;
          if (b && typeof b.setGameLoadingProgress === 'function') {
            try { b.setGameLoadingProgress(100); } catch (_) {}
          }
          pushLog('lifecycle:loading_progress', { percent: 100 });
        }
        if (!b || !b.platform || typeof b.platform.sendMessage !== 'function') {
          readyPromise = null;
          return;
        }
        pushLog('platform:sendMessage', { message: 'game_ready', options: null });
        return Promise.resolve().then(function () {
          return b.platform.sendMessage('game_ready');
        }).then(
          function () {
            readySent = true;
            readyPromise = null;
          },
          function (err) {
            readyPromise = null;
            pushLog('platform:sendMessage_failed', {
              message: 'game_ready',
              error: err && err.message ? err.message : String(err)
            });
          }
        );
      });
      return readyPromise;
    },
    gameplayStart: function () { return sendPlatformMessage('gameplay_started'); },
    gameplayStop: function () { return sendPlatformMessage('gameplay_stopped'); },
    levelStart: function (opts) { return sendPlatformMessage('level_started', opts); },
    levelComplete: function (opts) { return sendPlatformMessage('level_completed', opts); },
    levelFail: function (opts) { return sendPlatformMessage('level_failed', opts); },
    levelPause: function (opts) { return sendPlatformMessage('level_paused', opts); },
    levelResume: function (opts) { return sendPlatformMessage('level_resumed', opts); }
  };

  function isHostFullscreenBusy(ad) {
    if (!ad) return false;
    return ad.interstitialState === 'loading'
      || ad.interstitialState === 'opened'
      || ad.rewardedState === 'loading'
      || ad.rewardedState === 'opened'
      || ad.rewardedState === 'rewarded';
  }

  function isInterstitialInCooldown(place) {
    if (!Object.prototype.hasOwnProperty.call(INTERSTITIAL_COOLDOWNS, place)) return false;
    var minSec = INTERSTITIAL_COOLDOWNS[place];
    if (!(typeof minSec === 'number' && minSec > 0)) return false;
    var lastShown = lastInterstitialAt[place];
    return typeof lastShown === 'number' && (Date.now() - lastShown) < minSec * 1000;
  }

  function runFullscreenAd(kind, placement, hooks) {
    var place = typeof placement === 'string' && placement.trim() ? placement.trim() : kind;
    if (inFlight) {
      emitAdEvent('busy', place, kind, { code: 'AD_IN_FLIGHT', rewarded: false });
      return Promise.resolve({
        ok: false,
        rewarded: false,
        status: 'busy',
        provider: 'playgama',
        code: 'AD_IN_FLIGHT'
      });
    }
    if (activeStaleToken !== 0) {
      emitAdEvent('busy', place, kind, { code: 'AWAITING_CLOSE', rewarded: false });
      return Promise.resolve({
        ok: false,
        rewarded: false,
        status: 'busy',
        provider: 'playgama',
        code: 'AWAITING_CLOSE'
      });
    }
    if (kind === 'interstitial' && isInterstitialInCooldown(place)) {
      emitAdEvent('cooldown', place, kind, { code: 'AD_COOLDOWN', rewarded: false });
      return Promise.resolve({
        ok: false,
        rewarded: false,
        status: 'cooldown',
        provider: 'playgama',
        code: 'AD_COOLDOWN'
      });
    }

    return ensureInit().then(function (initInfo) {
      if (!initInfo.ok) {
        var initCode = initInfo.code || 'PLAYGAMA_INIT_FAILED';
        emitAdEvent('unavailable', place, kind, { code: initCode, rewarded: false });
        return { ok: false, rewarded: false, status: 'unavailable', provider: 'playgama', code: initCode };
      }
      if (kind === 'interstitial' && isInterstitialInCooldown(place)) {
        emitAdEvent('cooldown', place, kind, { code: 'AD_COOLDOWN', rewarded: false });
        return { ok: false, rewarded: false, status: 'cooldown', provider: 'playgama', code: 'AD_COOLDOWN' };
      }
      var b = getRawBridge();
      var ad = b && b.advertisement;
      var supported = ad && (kind === 'rewarded' ? ad.isRewardedSupported !== false : ad.isInterstitialSupported !== false);
      if (!ad || !supported) {
        emitAdEvent('unavailable', place, kind, { code: 'AD_PROVIDER_UNAVAILABLE', rewarded: false });
        return { ok: false, rewarded: false, status: 'unavailable', provider: 'playgama', code: 'AD_PROVIDER_UNAVAILABLE' };
      }
      if (inFlight) {
        emitAdEvent('busy', place, kind, { code: 'AD_IN_FLIGHT', rewarded: false });
        return { ok: false, rewarded: false, status: 'busy', provider: 'playgama', code: 'AD_IN_FLIGHT' };
      }
      if (activeStaleToken !== 0) {
        emitAdEvent('busy', place, kind, { code: 'AWAITING_CLOSE', rewarded: false });
        return { ok: false, rewarded: false, status: 'busy', provider: 'playgama', code: 'AWAITING_CLOSE' };
      }
      if (isHostFullscreenBusy(ad)) {
        emitAdEvent('busy', place, kind, { code: 'AD_IN_FLIGHT', rewarded: false });
        return { ok: false, rewarded: false, status: 'busy', provider: 'playgama', code: 'AD_IN_FLIGHT' };
      }

      inFlight = true;
      var flightToken = ++nextFlightToken;
      var capturedGlobal = globalPauseHandler
        ? { onPause: globalPauseHandler.onPause, onResume: globalPauseHandler.onResume }
        : null;
      emitAdEvent('request', place, kind);

      return new Promise(function (resolve) {
        var settled = false;
        var rewarded = false;
        var opened = false;
        var showInvoked = false;
        var eventName = kind === 'rewarded' ? 'rewarded_state_changed' : 'interstitial_state_changed';
        var timer = null;
        var cleanupActiveDrain = null;

        function pauseHooks() {
          if (opened) return;
          opened = true;
          emitAdEvent('pause', place, kind);
          enterAdOverlay(capturedGlobal);
          if (hooks && typeof hooks.onPause === 'function') {
            try { hooks.onPause(); } catch (_) {}
          }
        }

        function resumeHooks() {
          if (opened) {
            emitAdEvent('resume', place, kind);
            if (hooks && typeof hooks.onResume === 'function') {
              try { hooks.onResume(); } catch (_) {}
            }
          }
          leaveAdOverlay(capturedGlobal);
        }

        function finish(result) {
          if (settled) return;
          settled = true;
          if (timer !== null) clearTimeout(timer);
          if (ad && typeof ad.off === 'function') {
            try { ad.off(eventName, onStateChange); } catch (_) {}
          }
          inFlight = false;
          resumeHooks();
          resolve(result);
        }

        function onStateChange(state) {
          pushLog('advertisement:' + eventName, { state: state, placement: place });
          if (state === 'opened') {
            pauseHooks();
            emitAdEvent('impression', place, kind);
          } else if (kind === 'rewarded' && state === 'rewarded') {
            rewarded = true;
          } else if (state === 'closed') {
            if (kind === 'interstitial') {
              lastInterstitialAt[place] = Date.now();
              emitAdEvent('completed', place, kind, { rewarded: false });
              finish({ ok: true, rewarded: false, status: 'completed', provider: 'playgama' });
            } else if (rewarded) {
              emitAdEvent('rewarded', place, kind, { rewarded: true });
              finish({ ok: true, rewarded: true, status: 'rewarded', provider: 'playgama' });
            } else {
              emitAdEvent('dismissed', place, kind, { rewarded: false });
              finish({ ok: false, rewarded: false, status: 'dismissed', provider: 'playgama' });
            }
          } else if (state === 'failed') {
            emitAdEvent('error', place, kind, { code: 'PLAYGAMA_AD_FAILED', rewarded: false });
            finish({
              ok: false,
              rewarded: false,
              status: 'error',
              provider: 'playgama',
              code: 'PLAYGAMA_AD_FAILED'
            });
          }
        }

        timer = setTimeout(function () {
          if (showInvoked && !settled) {
            activeStaleToken = flightToken;
            var cleanupDrain = function () {
              cleanupActiveDrain = null;
              if (ad && typeof ad.off === 'function') {
                try { ad.off('rewarded_state_changed', onDrain); } catch (_) {}
                try { ad.off('interstitial_state_changed', onDrain); } catch (_) {}
              }
            };
            var onDrain = function (state) {
              if (state === 'closed' || state === 'failed') {
                if (activeStaleToken === flightToken) activeStaleToken = 0;
                cleanupDrain();
              }
            };
            if (typeof ad.on === 'function') {
              try {
                ad.on('rewarded_state_changed', onDrain);
                ad.on('interstitial_state_changed', onDrain);
                cleanupActiveDrain = cleanupDrain;
              } catch (_) {
                cleanupDrain();
                if (activeStaleToken === flightToken) activeStaleToken = 0;
              }
            } else {
              if (activeStaleToken === flightToken) activeStaleToken = 0;
            }
          }
          emitAdEvent('error', place, kind, { code: 'PLAYGAMA_AD_TIMEOUT', rewarded: false });
          finish({ ok: false, rewarded: false, status: 'error', provider: 'playgama', code: 'PLAYGAMA_AD_TIMEOUT' });
        }, SHOW_TIMEOUT_MS);

        function invokeHostShow() {
          if (settled) return;
          if (activeStaleToken !== 0) {
            emitAdEvent('busy', place, kind, { code: 'AWAITING_CLOSE', rewarded: false });
            finish({ ok: false, rewarded: false, status: 'busy', provider: 'playgama', code: 'AWAITING_CLOSE' });
            return;
          }
          if (isHostFullscreenBusy(ad)) {
            emitAdEvent('busy', place, kind, { code: 'AD_IN_FLIGHT', rewarded: false });
            finish({ ok: false, rewarded: false, status: 'busy', provider: 'playgama', code: 'AD_IN_FLIGHT' });
            return;
          }

          try {
            // A host that throws from ad.on must fail this flight immediately instead of leaving it
            // pending until the show timeout.
            if (typeof ad.on === 'function') {
              ad.on(eventName, onStateChange);
            }
            var call = kind === 'rewarded' ? ad.showRewarded(place) : ad.showInterstitial(place);
            showInvoked = !settled;
            if (call && typeof call.catch === 'function') {
              call.catch(function (err) {
                if (cleanupActiveDrain) cleanupActiveDrain();
                if (activeStaleToken === flightToken) activeStaleToken = 0;
                if (settled) return;
                var code = err && err.message ? err.message : 'PLAYGAMA_SHOW_THREW';
                emitAdEvent('error', place, kind, { code: code, rewarded: false });
                finish({ ok: false, rewarded: false, status: 'error', provider: 'playgama', code: code });
              });
            }
          } catch (err) {
            var errCode = err && err.message ? err.message : 'PLAYGAMA_SHOW_THREW';
            emitAdEvent('error', place, kind, { code: errCode, rewarded: false });
            finish({ ok: false, rewarded: false, status: 'error', provider: 'playgama', code: errCode });
          }
        }

        if (readySent) {
          invokeHostShow();
        } else {
          Promise.resolve(lifecycleApi.ready()).then(invokeHostShow, invokeHostShow);
        }
      });
    });
  }

  var adsApi = {
    get provider() { return 'playgama'; },
    isAvailable: function (_placement, kind) {
      var b = getRawBridge();
      var ad = b && b.advertisement;
      if (!ad) return false;
      if (kind === 'banner') return Boolean(ad.isBannerSupported);
      if (kind === 'interstitial') return ad.isInterstitialSupported !== false;
      return ad.isRewardedSupported !== false;
    },
    isInterstitialSupported: function () { return adsApi.isAvailable(null, 'interstitial'); },
    isRewardedSupported: function () { return adsApi.isAvailable(null, 'rewarded'); },
    showInterstitial: function (placement, hooks) { return runFullscreenAd('interstitial', placement, hooks); },
    showRewarded: function (placement, hooks) { return runFullscreenAd('rewarded', placement, hooks); },
    showBanner: function (placementOrPos, optionsOrPlacement) {
      var position = 'bottom';
      var placement = null;
      if (
        (placementOrPos === 'top' || placementOrPos === 'bottom')
        && typeof optionsOrPlacement === 'string'
        && optionsOrPlacement.trim().length > 0
      ) {
        position = placementOrPos;
        placement = optionsOrPlacement.trim();
      } else {
        placement = typeof placementOrPos === 'string' && placementOrPos.trim() ? placementOrPos.trim() : null;
        if (optionsOrPlacement && typeof optionsOrPlacement === 'object' && (optionsOrPlacement.position === 'top' || optionsOrPlacement.position === 'bottom')) {
          position = optionsOrPlacement.position;
        }
      }
      var placeLabel = placement || 'banner';
      emitAdEvent('request', placeLabel, 'banner');
      return ensureInit().then(function (initInfo) {
        if (!initInfo.ok) {
          var initCode = initInfo.code || 'PLAYGAMA_INIT_FAILED';
          emitAdEvent('unavailable', placeLabel, 'banner', { code: initCode });
          return { ok: false, rewarded: false, status: 'unavailable', provider: 'playgama', code: initCode };
        }
        var b = getRawBridge();
        if (!b || !b.advertisement || !b.advertisement.isBannerSupported || typeof b.advertisement.showBanner !== 'function') {
          emitAdEvent('unavailable', placeLabel, 'banner', { code: 'PLAYGAMA_BANNER_UNAVAILABLE' });
          return { ok: false, rewarded: false, status: 'unavailable', provider: 'playgama', code: 'PLAYGAMA_BANNER_UNAVAILABLE' };
        }
        var bannerAd = b.advertisement;
        return Promise.resolve().then(function () {
          return bannerAd.showBanner(position, placement);
        }).then(function () {
          emitAdEvent('impression', placeLabel, 'banner');
          emitAdEvent('completed', placeLabel, 'banner');
          return { ok: true, rewarded: false, status: 'completed', provider: 'playgama' };
        }, function (err) {
          var code = err && err.message ? err.message : 'PLAYGAMA_SHOW_THREW';
          emitAdEvent('error', placeLabel, 'banner', { code: code, rewarded: false });
          return { ok: false, rewarded: false, status: 'error', provider: 'playgama', code: code };
        });
      });
    },
    hideBanner: function () {
      if (!hasReadyHostBridge()) return;
      var b = getRawBridge();
      if (!b || !b.advertisement || typeof b.advertisement.hideBanner !== 'function') return;
      try {
        var call = b.advertisement.hideBanner();
        if (call && typeof call.catch === 'function') call.catch(function () {});
      } catch (_) {}
    },
    setPauseHandler: function (handler) {
      globalPauseHandler = handler && typeof handler === 'object'
        ? {
            onPause: typeof handler.onPause === 'function' ? handler.onPause : undefined,
            onResume: typeof handler.onResume === 'function' ? handler.onResume : undefined
          }
        : null;
    },
    trackButtonShown: function (placement, kind) {
      emitAdEvent('button_shown', placement, kind || 'rewarded');
    },
    onEvent: function (listener) {
      if (typeof listener !== 'function') return function () {};
      adEventListeners.add(listener);
      return function () { adEventListeners.delete(listener); };
    }
  };

  var trackedKeys = Object.create(null);
  var memoryFallback = Object.create(null);
  var pendingLocalWrites = Object.create(null);
  var pendingLocalDeletes = Object.create(null);
  var pendingKeySyncs = Object.create(null);
  var keyEpochs = Object.create(null);
  var LOCAL_PREFIX = ${localPrefixJson};
  var PENDING_JOURNAL_KEY = ${pendingJournalKeyJson};

  function loadPendingJournal() {
    try {
      var raw = root.localStorage ? root.localStorage.getItem(PENDING_JOURNAL_KEY) : null;
      if (!raw) return;
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (parsed.w && typeof parsed.w === 'object') {
          Object.keys(parsed.w).forEach(function (k) {
            if (Object.prototype.hasOwnProperty.call(parsed.w, k)) {
              pendingLocalWrites[k] = String(parsed.w[k]);
              memoryFallback[k] = String(parsed.w[k]);
              trackedKeys[k] = true;
            }
          });
        }
        if (parsed.d && typeof parsed.d === 'object') {
          Object.keys(parsed.d).forEach(function (dk) {
            if (Object.prototype.hasOwnProperty.call(parsed.d, dk) && parsed.d[dk]) {
              pendingLocalDeletes[dk] = true;
            }
          });
        }
      }
    } catch (_) {}
  }

  function savePendingJournal() {
    try {
      if (!root.localStorage) return;
      var hasWrites = Object.keys(pendingLocalWrites).length > 0;
      var hasDeletes = Object.keys(pendingLocalDeletes).length > 0;
      if (!hasWrites && !hasDeletes) {
        root.localStorage.removeItem(PENDING_JOURNAL_KEY);
      } else {
        root.localStorage.setItem(PENDING_JOURNAL_KEY, JSON.stringify({ w: pendingLocalWrites, d: pendingLocalDeletes }));
      }
    } catch (_) {}
  }

  loadPendingJournal();

  function trackKey(key) {
    if (typeof key === 'string' && key) trackedKeys[key] = true;
  }

  function encodeHostString(value) {
    return JSON.stringify({ __om_v: 1, s: String(value) });
  }

  function decodeHostValue(val) {
    if (val === null || val === undefined) return null;
    if (typeof val === 'object' && val.__om_v === 1 && typeof val.s === 'string') {
      return val.s;
    }
    if (typeof val === 'string') {
      if (val.indexOf('"__om_v":1') !== -1) {
        try {
          var parsed = JSON.parse(val);
          if (parsed && typeof parsed === 'object' && parsed.__om_v === 1 && typeof parsed.s === 'string') {
            return parsed.s;
          }
        } catch (_) {}
      }
      return val;
    }
    try { return JSON.stringify(val); } catch (_) { return String(val); }
  }

  function readLocalFallback(cleanKey) {
    try {
      var raw = root.localStorage ? root.localStorage.getItem(LOCAL_PREFIX + cleanKey) : null;
      if (raw !== null) return String(raw);
    } catch (_) {}
    return Object.prototype.hasOwnProperty.call(memoryFallback, cleanKey) ? String(memoryFallback[cleanKey]) : null;
  }

  function writeLocalFallback(cleanKey, strVal) {
    memoryFallback[cleanKey] = strVal;
    try {
      if (root.localStorage) {
        root.localStorage.setItem(LOCAL_PREFIX + cleanKey, strVal);
      }
    } catch (_) {}
  }

  function removeLocalFallback(cleanKey) {
    delete memoryFallback[cleanKey];
    try {
      if (root.localStorage) {
        root.localStorage.removeItem(LOCAL_PREFIX + cleanKey);
      }
    } catch (_) {}
  }

  function bumpKeyEpoch(key) {
    keyEpochs[key] = (keyEpochs[key] || 0) + 1;
    return keyEpochs[key];
  }

  function syncKeyToHost(b, key) {
    if (!b || !b.storage) return Promise.resolve();
    if (pendingKeySyncs[key]) return pendingKeySyncs[key];

    var startEpoch = keyEpochs[key] || 0;
    var p = null;

    if (Object.prototype.hasOwnProperty.call(pendingLocalWrites, key) && typeof b.storage.set === 'function') {
      var val = pendingLocalWrites[key];
      var setRes;
      try {
        setRes = b.storage.set(key, encodeHostString(val));
      } catch (err) {
        setRes = Promise.reject(err);
      }
      p = Promise.resolve(setRes).then(function () {
        if ((keyEpochs[key] || 0) === startEpoch && pendingLocalWrites[key] === val) {
          delete pendingLocalWrites[key];
          removeLocalFallback(key);
          savePendingJournal();
        }
      }, function () {});
    } else if (pendingLocalDeletes[key] && typeof b.storage.delete === 'function') {
      var delRes;
      try {
        delRes = b.storage.delete(key);
      } catch (err) {
        delRes = Promise.reject(err);
      }
      p = Promise.resolve(delRes).then(function () {
        if ((keyEpochs[key] || 0) === startEpoch && pendingLocalDeletes[key]) {
          delete pendingLocalDeletes[key];
          savePendingJournal();
        }
      }, function () {});
    }

    if (!p) return Promise.resolve();

    var tracked = p.then(
      function () {
        if (pendingKeySyncs[key] === tracked) delete pendingKeySyncs[key];
      },
      function () {
        if (pendingKeySyncs[key] === tracked) delete pendingKeySyncs[key];
      }
    );
    pendingKeySyncs[key] = tracked;
    return tracked;
  }

  function syncPendingLocalToHost(b, skipKeys) {
    if (!b || !b.storage) return Promise.resolve();
    var seen = Object.create(null);
    var ops = [];
    Object.keys(pendingLocalWrites).forEach(function (k) { seen[k] = true; });
    Object.keys(pendingLocalDeletes).forEach(function (k) { seen[k] = true; });
    Object.keys(pendingKeySyncs).forEach(function (k) { seen[k] = true; });
    Object.keys(seen).forEach(function (k) {
      if (skipKeys && skipKeys[k]) return;
      ops.push(syncKeyToHost(b, k));
    });
    return ops.length > 0 ? Promise.all(ops).then(function () {}) : Promise.resolve();
  }

  function makeKeyMap(keys) {
    var map = Object.create(null);
    for (var i = 0; i < keys.length; i++) {
      map[String(keys[i])] = true;
    }
    return map;
  }

  function waitForPendingSyncs(keys, fn) {
    var wait = [];
    for (var i = 0; i < keys.length; i++) {
      var k = String(keys[i]);
      if (pendingKeySyncs[k]) wait.push(pendingKeySyncs[k]);
    }
    return wait.length > 0 ? Promise.all(wait).then(fn) : fn();
  }

  function areAllKeyEpochsSuperseded(keys, epochs) {
    if (keys.length === 0) return false;
    for (var i = 0; i < keys.length; i++) {
      var k = String(keys[i]);
      if ((keyEpochs[k] || 0) === epochs[k]) return false;
    }
    return true;
  }

  function collectAllKnownKeys() {
    var set = Object.create(null);
    for (var k in trackedKeys) set[k] = true;
    for (var mk in memoryFallback) set[mk] = true;
    for (var pw in pendingLocalWrites) set[pw] = true;
    try {
      if (root.localStorage && typeof root.localStorage.length === 'number' && typeof root.localStorage.key === 'function') {
        for (var i = 0; i < root.localStorage.length; i++) {
          var full = root.localStorage.key(i);
          if (typeof full === 'string' && full.indexOf(LOCAL_PREFIX) === 0 && full !== PENDING_JOURNAL_KEY) {
            set[full.slice(LOCAL_PREFIX.length)] = true;
          }
        }
      }
    } catch (_) {}
    return Object.keys(set);
  }

  var storageApi = {
    get: function (keyOrKeys) {
      return ensureInit().then(function (initInfo) {
        var b = getRawBridge();
        var useHost = initInfo.ok && b && b.storage && typeof b.storage.get === 'function';
        if (Array.isArray(keyOrKeys)) {
          for (var ai = 0; ai < keyOrKeys.length; ai++) trackKey(String(keyOrKeys[ai]));
          if (!useHost) {
            return keyOrKeys.map(function (k) {
              var clean = String(k);
              if (pendingLocalDeletes[clean]) return null;
              if (Object.prototype.hasOwnProperty.call(pendingLocalWrites, clean)) {
                return String(pendingLocalWrites[clean]);
              }
              return readLocalFallback(clean);
            });
          }
          var hostIndices = [];
          var hostKeys = [];
          var preResolved = Object.create(null);
          for (var gi = 0; gi < keyOrKeys.length; gi++) {
            var cleanItem = String(keyOrKeys[gi]);
            if (pendingLocalDeletes[cleanItem]) {
              preResolved[gi] = null;
            } else if (Object.prototype.hasOwnProperty.call(pendingLocalWrites, cleanItem)) {
              preResolved[gi] = String(pendingLocalWrites[cleanItem]);
            } else {
              hostIndices.push(gi);
              hostKeys.push(cleanItem);
            }
          }
          if (hostKeys.length === 0) {
            return keyOrKeys.map(function (_, idx) { return preResolved[idx]; });
          }
          var waitSelected = [];
          for (var wi = 0; wi < hostKeys.length; wi++) {
            if (pendingKeySyncs[hostKeys[wi]]) {
              waitSelected.push(pendingKeySyncs[hostKeys[wi]]);
            }
          }
          var readyForKeys = waitSelected.length > 0 ? Promise.all(waitSelected) : Promise.resolve();
          return readyForKeys.then(function () {
            function buildArrayResult(arr) {
              var out = new Array(keyOrKeys.length);
              for (var pIdx = 0; pIdx < keyOrKeys.length; pIdx++) {
                if (Object.prototype.hasOwnProperty.call(preResolved, pIdx)) {
                  out[pIdx] = preResolved[pIdx];
                }
              }
              for (var hi = 0; hi < hostIndices.length; hi++) {
                var targetIdx = hostIndices[hi];
                var hKey = hostKeys[hi];
                if (pendingLocalDeletes[hKey]) {
                  out[targetIdx] = null;
                } else if (Object.prototype.hasOwnProperty.call(pendingLocalWrites, hKey)) {
                  out[targetIdx] = String(pendingLocalWrites[hKey]);
                } else {
                  var decoded = Array.isArray(arr) ? decodeHostValue(arr[hi]) : null;
                  out[targetIdx] = decoded !== null ? decoded : readLocalFallback(hKey);
                }
              }
              return out;
            }
            var hostGetCall;
            try {
              hostGetCall = b.storage.get(hostKeys);
            } catch (err) {
              hostGetCall = Promise.reject(err);
            }
            return Promise.resolve(hostGetCall).then(buildArrayResult, function (err) {
              pushLog('storage:get_fallback', { keys: hostKeys, error: errorText(err) });
              return buildArrayResult(null);
            });
          });
        }
        var cleanKey = String(keyOrKeys);
        trackKey(cleanKey);
        if (pendingLocalDeletes[cleanKey]) return null;
        if (Object.prototype.hasOwnProperty.call(pendingLocalWrites, cleanKey)) {
          return String(pendingLocalWrites[cleanKey]);
        }
        if (useHost) {
          var waitKey = pendingKeySyncs[cleanKey] ? pendingKeySyncs[cleanKey] : Promise.resolve();
          return waitKey.then(function () {
            if (pendingLocalDeletes[cleanKey]) return null;
            if (Object.prototype.hasOwnProperty.call(pendingLocalWrites, cleanKey)) {
              return String(pendingLocalWrites[cleanKey]);
            }
            var singleGetCall;
            try {
              singleGetCall = b.storage.get(cleanKey);
            } catch (err) {
              singleGetCall = Promise.reject(err);
            }
            return Promise.resolve(singleGetCall).then(function (rawHost) {
              if (pendingLocalDeletes[cleanKey]) return null;
              if (Object.prototype.hasOwnProperty.call(pendingLocalWrites, cleanKey)) {
                return String(pendingLocalWrites[cleanKey]);
              }
              var decoded = decodeHostValue(rawHost);
              if (decoded !== null) return decoded;
              return readLocalFallback(cleanKey);
            }, function (err) {
              pushLog('storage:get_fallback', { key: cleanKey, error: errorText(err) });
              if (pendingLocalDeletes[cleanKey]) return null;
              if (Object.prototype.hasOwnProperty.call(pendingLocalWrites, cleanKey)) {
                return String(pendingLocalWrites[cleanKey]);
              }
              return readLocalFallback(cleanKey);
            });
          });
        }
        return readLocalFallback(cleanKey);
      });
    },
    set: function (key, value) {
      var reqKeys = Array.isArray(key) ? key : [key];
      return ensureInit(makeKeyMap(reqKeys)).then(function (initInfo) {
        var b = getRawBridge();
        var useHost = initInfo.ok && b && b.storage && typeof b.storage.set === 'function';
        var keys = reqKeys;
        var vals = Array.isArray(key) ? (Array.isArray(value) ? value : [value]) : [value];
        for (var ti = 0; ti < keys.length; ti++) trackKey(String(keys[ti]));
        if (useHost) {
          var setEpochs = Object.create(null);
          for (var ei = 0; ei < keys.length; ei++) {
            var ek = String(keys[ei]);
            setEpochs[ek] = bumpKeyEpoch(ek);
          }
          var encodedArg = Array.isArray(key)
            ? vals.map(encodeHostString)
            : encodeHostString(value);
          return waitForPendingSyncs(keys, function () {
            if (areAllKeyEpochsSuperseded(keys, setEpochs)) {
              return { ok: true, provider: 'playgama' };
            }
            var hostSetCall;
            try {
              hostSetCall = b.storage.set(key, encodedArg);
            } catch (err) {
              hostSetCall = Promise.reject(err);
            }
            return Promise.resolve(hostSetCall).then(function () {
              for (var ui = 0; ui < keys.length; ui++) {
                var targetKey = String(keys[ui]);
                if ((keyEpochs[targetKey] || 0) === setEpochs[targetKey]) {
                  delete pendingLocalWrites[targetKey];
                  delete pendingLocalDeletes[targetKey];
                  removeLocalFallback(targetKey);
                }
              }
              savePendingJournal();
              return { ok: true, provider: 'playgama' };
            }, function (err) {
              pushLog('storage:set_fallback', { keys: keys.map(String), error: errorText(err) });
              for (var fi = 0; fi < keys.length; fi++) {
                var fallbackKey = String(keys[fi]);
                if ((keyEpochs[fallbackKey] || 0) === setEpochs[fallbackKey]) {
                  var fallbackVal = String(vals[fi]);
                  pendingLocalWrites[fallbackKey] = fallbackVal;
                  delete pendingLocalDeletes[fallbackKey];
                  writeLocalFallback(fallbackKey, fallbackVal);
                }
              }
              savePendingJournal();
              return { ok: true, provider: 'local' };
            });
          });
        }
        for (var i = 0; i < keys.length; i++) {
          var cleanKey = String(keys[i]);
          var strVal = String(vals[i]);
          bumpKeyEpoch(cleanKey);
          pendingLocalWrites[cleanKey] = strVal;
          delete pendingLocalDeletes[cleanKey];
          writeLocalFallback(cleanKey, strVal);
        }
        savePendingJournal();
        return { ok: true, provider: 'local' };
      });
    },
    remove: function (key) {
      var reqKeys = Array.isArray(key) ? key : [key];
      return ensureInit(makeKeyMap(reqKeys)).then(function (initInfo) {
        var b = getRawBridge();
        var useHost = initInfo.ok && b && b.storage && typeof b.storage.delete === 'function';
        var keys = reqKeys;
        if (useHost) {
          var delEpochs = Object.create(null);
          for (var ei = 0; ei < keys.length; ei++) {
            var ek = String(keys[ei]);
            delEpochs[ek] = bumpKeyEpoch(ek);
          }
          return waitForPendingSyncs(keys, function () {
            if (areAllKeyEpochsSuperseded(keys, delEpochs)) {
              return { ok: true, provider: 'playgama' };
            }
            var hostDelCall;
            try {
              hostDelCall = b.storage.delete(key);
            } catch (err) {
              hostDelCall = Promise.reject(err);
            }
            return Promise.resolve(hostDelCall).then(function () {
              for (var ri = 0; ri < keys.length; ri++) {
                var rk = String(keys[ri]);
                if ((keyEpochs[rk] || 0) === delEpochs[rk]) {
                  delete trackedKeys[rk];
                  delete pendingLocalWrites[rk];
                  delete pendingLocalDeletes[rk];
                  removeLocalFallback(rk);
                }
              }
              savePendingJournal();
              return { ok: true, provider: 'playgama' };
            }, function (err) {
              pushLog('storage:remove_fallback', { keys: keys.map(String), error: errorText(err) });
              for (var fri = 0; fri < keys.length; fri++) {
                var frk = String(keys[fri]);
                if ((keyEpochs[frk] || 0) === delEpochs[frk]) {
                  delete trackedKeys[frk];
                  delete pendingLocalWrites[frk];
                  removeLocalFallback(frk);
                  pendingLocalDeletes[frk] = true;
                }
              }
              savePendingJournal();
              return { ok: true, provider: 'local' };
            });
          });
        }
        for (var oi = 0; oi < keys.length; oi++) {
          var ork = String(keys[oi]);
          bumpKeyEpoch(ork);
          delete trackedKeys[ork];
          delete pendingLocalWrites[ork];
          removeLocalFallback(ork);
          pendingLocalDeletes[ork] = true;
        }
        savePendingJournal();
        return { ok: true, provider: 'local' };
      });
    },
    delete: function (key) {
      return storageApi.remove(key);
    },
    clear: function () {
      var preClearSkip = makeKeyMap(collectAllKnownKeys());
      Object.keys(pendingLocalDeletes).forEach(function (dk) { preClearSkip[dk] = true; });
      return ensureInit(preClearSkip).then(function (initInfo) {
        var b = getRawBridge();
        var useHost = initInfo.ok && b && b.storage && typeof b.storage.delete === 'function';
        var keys = collectAllKnownKeys();
        if (useHost && keys.length > 0) {
          var clrEpochs = Object.create(null);
          for (var ei = 0; ei < keys.length; ei++) {
            var ckKey = keys[ei];
            clrEpochs[ckKey] = bumpKeyEpoch(ckKey);
          }
          return waitForPendingSyncs(keys, function () {
            if (areAllKeyEpochsSuperseded(keys, clrEpochs)) {
              return { ok: true, provider: 'playgama' };
            }
            var hostClrCall;
            try {
              hostClrCall = b.storage.delete(keys);
            } catch (err) {
              hostClrCall = Promise.reject(err);
            }
            return Promise.resolve(hostClrCall).then(function () {
              for (var ci = 0; ci < keys.length; ci++) {
                var ck = keys[ci];
                if ((keyEpochs[ck] || 0) === clrEpochs[ck]) {
                  delete trackedKeys[ck];
                  delete pendingLocalWrites[ck];
                  delete pendingLocalDeletes[ck];
                  removeLocalFallback(ck);
                }
              }
              savePendingJournal();
              return { ok: true, provider: 'playgama' };
            }, function (err) {
              pushLog('storage:clear_fallback', { keys: keys, error: errorText(err) });
              for (var fci = 0; fci < keys.length; fci++) {
                var fck = keys[fci];
                if ((keyEpochs[fck] || 0) === clrEpochs[fck]) {
                  delete trackedKeys[fck];
                  delete pendingLocalWrites[fck];
                  removeLocalFallback(fck);
                  pendingLocalDeletes[fck] = true;
                }
              }
              savePendingJournal();
              return { ok: true, provider: 'local' };
            });
          });
        }
        if (useHost) {
          return { ok: true, provider: 'playgama' };
        }
        for (var i = 0; i < keys.length; i++) {
          var k = keys[i];
          bumpKeyEpoch(k);
          delete trackedKeys[k];
          delete pendingLocalWrites[k];
          removeLocalFallback(k);
          pendingLocalDeletes[k] = true;
        }
        savePendingJournal();
        return { ok: true, provider: 'local' };
      });
    },
    getJson: function (key, fallback) {
      return storageApi.get(String(key)).then(function (val) {
        if (val === null || val === undefined) return fallback === undefined ? null : fallback;
        try { return JSON.parse(String(val)); } catch (_) { return fallback === undefined ? null : fallback; }
      });
    },
    setJson: function (key, value) {
      var cleanKey = String(key);
      if (value === undefined) return storageApi.remove(cleanKey);
      var serialized;
      try {
        serialized = JSON.stringify(value);
      } catch (_) {
        return Promise.resolve({ ok: false, provider: storageApi.provider, code: 'SERIALIZE_FAILED' });
      }
      if (typeof serialized !== 'string') {
        return Promise.resolve({ ok: false, provider: storageApi.provider, code: 'SERIALIZE_FAILED' });
      }
      return storageApi.set(cleanKey, serialized);
    },
    flush: function () {
      if (!hasReadyHostBridge()) return Promise.resolve();
      var b = getRawBridge();
      if (b && b.storage && typeof b.storage.flush === 'function') {
        return syncPendingLocalToHost(b).then(function () {
          var flushCall;
          try {
            flushCall = b.storage.flush();
          } catch (err) {
            pushLog('storage:flush_failed', { error: errorText(err) });
            return;
          }
          return Promise.resolve(flushCall).then(function () {}, function (err) {
            pushLog('storage:flush_failed', { error: errorText(err) });
          });
        }, function () {});
      }
      return syncPendingLocalToHost(b).then(function () {}, function () {});
    }
  };
  Object.defineProperty(storageApi, 'provider', {
    enumerable: true,
    get: function () { return hasReadyHostBridge() ? 'playgama' : 'local'; }
  });

  var platformApi = {
    id: function () {
      var b = getRawBridge();
      return (b && b.platform && b.platform.id) || 'standalone';
    },
    language: function () {
      var b = getRawBridge();
      return (b && b.platform && b.platform.language) || (root.navigator && root.navigator.language ? String(root.navigator.language).slice(0, 2) : 'en');
    },
    isAudioEnabled: function () {
      return platformAudioEnabled && !adOverlayActive && !platformPaused && !visibilityHidden;
    },
    isPaused: function () {
      return platformPaused || visibilityHidden || adOverlayActive;
    },
    isExternalCallsSupported: function () {
      var b = getRawBridge();
      return Boolean(b && b.platform && b.platform.isExternalCallsSupported === true);
    },
    isExternalLinksAllowed: function () {
      var b = getRawBridge();
      return Boolean(b && b.platform && b.platform.isExternalLinksAllowed === true);
    },
    onAudioChange: function (listener) {
      if (typeof listener !== 'function') return function () {};
      audioListeners.add(listener);
      return function () { audioListeners.delete(listener); };
    },
    onPauseChange: function (listener) {
      if (typeof listener !== 'function') return function () {};
      pauseListeners.add(listener);
      return function () { pauseListeners.delete(listener); };
    }
  };

  ${readExistingSnippet}
  existing.primaryGlobal = ${primaryNameJson};
  existing.provider = 'playgama';
  existing.init = ensureInit;
  existing.lifecycle = lifecycleApi;
  existing.ads = adsApi;
  existing.storage = storageApi;
  existing.platform = platformApi;
  existing.getRawBridge = getRawBridge;
  existing.getLogs = function () { return logBuffer.slice(); };
  ${installGlobalsSnippet}
${standardModulesSnippet}

  // Start SDK initialization immediately; send game_ready after load+frames if game did not call it explicitly.
  ensureInit();
  if (typeof root.addEventListener === 'function' && typeof root.requestAnimationFrame === 'function') {
    root.addEventListener('load', function () {
      root.requestAnimationFrame(function () {
        root.requestAnimationFrame(function () {
          setTimeout(function () {
            if (!readySent) lifecycleApi.ready();
          }, 250);
        });
      });
    }, { once: true });
  }
})();
`;
}
