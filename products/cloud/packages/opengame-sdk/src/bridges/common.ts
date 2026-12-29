/**
 * Shared safe serialization, HTML `<script>` injection, standalone AudioGuard, and
 * standard runtime helper snippets for `@opengame/sdk` export bridges.
 * Zero Node or DOM build dependencies.
 */
import { OPENGAME_SDK_VERSION } from '../core/bridge.ts';
import { GAME_SDK_ALL_GLOBAL_NAMES, GAME_SDK_CONFIG } from '../core/config.ts';

/** Emits ES5 code that locates an existing SDK global object across configured primary + alias names. */
export function buildReadOrInitSdkGlobalSnippet(rootVar = 'root', outVar = 'existing'): string {
  const namesJson = safeJson(GAME_SDK_ALL_GLOBAL_NAMES);
  return `var ${outVar} = (function (scope) {
    var names = ${namesJson};
    var merged = {};
    var found = null;
    for (var i = 0; i < names.length; i++) {
      var candidate = scope[names[i]];
      if (candidate && typeof candidate === 'object') {
        if (!found) found = candidate;
        var keys = Object.keys(candidate);
        for (var k = 0; k < keys.length; k++) {
          if (!(keys[k] in merged)) merged[keys[k]] = candidate[keys[k]];
        }
      }
    }
    if (!found) return merged;
    var mergedKeys = Object.keys(merged);
    for (var m = 0; m < mergedKeys.length; m++) {
      var mk = mergedKeys[m];
      if (!(mk in found)) found[mk] = merged[mk];
    }
    return found;
  })(${rootVar});`;
}

/** Emits ES5 code that binds a bridge object to `GAME_SDK_CONFIG.globalName` and all aliases. */
export function buildInstallSdkGlobalsSnippet(rootVar = 'root', bridgeVar = 'bridge'): string {
  const namesJson = safeJson([GAME_SDK_CONFIG.globalName, ...GAME_SDK_CONFIG.legacyGlobalAliases]);
  return `(function (scope, sdkObj) {
    var names = ${namesJson};
    for (var i = 0; i < names.length; i++) {
      scope[names[i]] = sdkObj;
    }
  })(${rootVar}, ${bridgeVar});`;
}

export function safeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function assertSafeScriptSrc(src: string, allowHttps = false): string {
  const trimmed = typeof src === 'string' ? src.trim() : '';
  if (!trimmed || /[\r\n\0]/.test(trimmed) || /^(?:javascript|data|vbscript):/i.test(trimmed)) {
    throw new Error(`Invalid bridge script src: "${src}"`);
  }
  if (!allowHttps && /^(?:https?:)?\/\//i.test(trimmed)) {
    throw new Error(`Remote bridge script src is not allowed here: "${src}"`);
  }
  if (allowHttps && /^(?:[a-z][a-z0-9+.-]*:)/i.test(trimmed) && !/^https:\/\//i.test(trimmed)) {
    throw new Error(`Only https:// or relative script src is allowed: "${src}"`);
  }
  return trimmed;
}

const RCDATA_CONTAINER_RE = /^(?:textarea|title|xmp|iframe|noembed|noframes)$/;

export interface ExecutableScriptTag {
  /** Start offset of the `<script` opening tag in the source HTML. */
  start: number;
  /** Offset immediately after the opening `<script ...>` tag's closing `>`. */
  openEnd: number;
  /** Offset immediately after `</script>` (or `openEnd` when self-closing, or `html.length` when unclosed). */
  end: number;
  /** Raw attribute substring between `<script` and `>`. */
  attrs: string;
}

/** Single-pass HTML tokenizer masking non-executable regions and collecting top-level executable `<script>` tags. */
function scanExecutableHtml(html: string, maskRawTextBodies = false): { masked: string; scripts: ExecutableScriptTag[] } {
  const blank = (segment: string) => segment.replace(/[^\n]/g, ' ');
  const closeTagRe = /<\/([a-zA-Z][a-zA-Z0-9:-]*)\s*>/y;
  const openTagStartRe = /<([a-zA-Z][a-zA-Z0-9:-]*)(?=[\s/>]|$)/y;
  const parts: string[] = [];
  const scripts: ExecutableScriptTag[] = [];
  const n = html.length;
  let i = 0;
  let templateDepth = 0;
  let noscriptDepth = 0;
  const inHidden = () => templateDepth > 0 || noscriptDepth > 0;

  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      const rest = html.slice(i);
      parts.push(inHidden() ? blank(rest) : rest);
      break;
    }
    if (lt > i) {
      const text = html.slice(i, lt);
      parts.push(inHidden() ? blank(text) : text);
      i = lt;
    }

    if (html.startsWith('<!--', i)) {
      const closeIdx = html.indexOf('-->', i + 4);
      const end = closeIdx === -1 ? n : closeIdx + 3;
      parts.push(blank(html.slice(i, end)));
      i = end;
      continue;
    }

    closeTagRe.lastIndex = i;
    const closeMatch = closeTagRe.exec(html);
    if (closeMatch) {
      const closeTag = closeMatch[1].toLowerCase();
      const rawClose = closeMatch[0];
      if (closeTag === 'template' && templateDepth > 0) templateDepth -= 1;
      else if (closeTag === 'noscript' && noscriptDepth > 0) noscriptDepth -= 1;
      parts.push(inHidden() ? blank(rawClose) : rawClose);
      i += rawClose.length;
      continue;
    }

    openTagStartRe.lastIndex = i;
    const openMatch = openTagStartRe.exec(html);
    if (!openMatch) {
      parts.push(inHidden() ? ' ' : '<');
      i += 1;
      continue;
    }

    const tag = openMatch[1].toLowerCase();
    let j = i + openMatch[0].length;
    let quote = '';
    let closedBracket = false;
    while (j < n) {
      const ch = html[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        j += 1;
        closedBracket = true;
        break;
      }
      j += 1;
    }
    const tagEnd = j;
    const openTag = html.slice(i, tagEnd);
    const maskQuotedAttrs = (rawTag: string): string => {
      let out = '';
      let attrQuote = '';
      for (let k = 0; k < rawTag.length; k += 1) {
        const ch = rawTag[k];
        if (attrQuote) {
          if (ch === attrQuote) {
            attrQuote = '';
            out += ch;
          } else {
            out += ch === '\n' || ch === '\r' ? ch : ' ';
          }
        } else if (ch === '"' || ch === "'") {
          attrQuote = ch;
          out += ch;
        } else {
          out += ch;
        }
      }
      return out;
    };
    const visibleOpenTag = maskRawTextBodies ? maskQuotedAttrs(openTag) : openTag;
    const selfClosing = closedBracket && tagEnd - 2 >= i && html[tagEnd - 2] === '/';

    if (!selfClosing && (tag === 'script' || tag === 'style')) {
      const rawEndRe = tag === 'script' ? /<\/script\s*>/gi : /<\/style\s*>/gi;
      rawEndRe.lastIndex = tagEnd;
      const rawClose = rawEndRe.exec(html);
      const closeStart = rawClose ? rawClose.index : n;
      const blockEnd = rawClose ? rawClose.index + rawClose[0].length : n;
      if (tag === 'script' && !inHidden()) {
        const attrs = html.slice(i + openMatch[0].length, closedBracket ? tagEnd - 1 : tagEnd);
        scripts.push({ start: i, openEnd: tagEnd, end: blockEnd, attrs });
      }
      if (inHidden()) {
        parts.push(blank(html.slice(i, blockEnd)));
      } else if (maskRawTextBodies) {
        // Anchor scanning must not match tag-looking text inside quoted attributes or raw script/style
        // bodies, so blank both while preserving exact open/close tag offsets.
        parts.push(visibleOpenTag, blank(html.slice(tagEnd, closeStart)), html.slice(closeStart, blockEnd));
      } else {
        parts.push(html.slice(i, blockEnd));
      }
      i = blockEnd;
      continue;
    }

    if (tag === 'script' && !inHidden()) {
      const attrs = html.slice(i + openMatch[0].length, closedBracket ? tagEnd - 1 : tagEnd);
      scripts.push({ start: i, openEnd: tagEnd, end: tagEnd, attrs });
    }

    if (!selfClosing && RCDATA_CONTAINER_RE.test(tag)) {
      const containerEndRe = new RegExp(`</${tag}\\s*>`, 'gi');
      containerEndRe.lastIndex = tagEnd;
      const containerClose = containerEndRe.exec(html);
      const closeStart = containerClose ? containerClose.index : n;
      const blockEnd = containerClose ? containerClose.index + containerClose[0].length : n;
      if (inHidden()) {
        parts.push(blank(html.slice(i, blockEnd)));
      } else {
        parts.push(visibleOpenTag, blank(html.slice(tagEnd, closeStart)), html.slice(closeStart, blockEnd));
      }
      i = blockEnd;
      continue;
    }

    if (tag === 'plaintext') {
      if (inHidden()) {
        parts.push(blank(html.slice(i)));
      } else {
        parts.push(visibleOpenTag, blank(html.slice(tagEnd)));
      }
      i = n;
      break;
    }

    if (tag === 'template') {
      parts.push(inHidden() ? blank(openTag) : visibleOpenTag);
      if (!selfClosing) templateDepth += 1;
      i = tagEnd;
      continue;
    }

    if (tag === 'noscript') {
      parts.push(inHidden() ? blank(openTag) : visibleOpenTag);
      if (!selfClosing) noscriptDepth += 1;
      i = tagEnd;
      continue;
    }

    parts.push(inHidden() ? blank(openTag) : visibleOpenTag);
    i = tagEnd;
  }

  return { masked: parts.join(''), scripts };
}

/** Single-pass HTML tokenizer masking comments and nested/non-executable containers while preserving exact offsets. */
export function maskNonExecutableHtml(html: string): string {
  return scanExecutableHtml(html).masked;
}

/**
 * Single-pass HTML tokenizer masking comments, nested/non-executable containers, raw `<script>`/`<style>`
 * bodies (including unclosed ones), and quoted HTML attribute values while preserving exact tag offsets.
 */
export function maskHtmlRawBodiesAndQuotedAttrs(html: string): string {
  return scanExecutableHtml(html, true).masked;
}

/** Extracts top-level active `<script>` elements from HTML without scanning inside script bodies, RCDATA containers, or comments. */
export function extractExecutableScriptTags(html: string): ExecutableScriptTag[] {
  return scanExecutableHtml(html).scripts;
}

/**
 * Checks whether an active, executable `<script src="...">` pointing to `expectedSrc` exists in `html`
 * (ignoring HTML comments, `<template>`, `<noscript>`, and non-JS `<script type="...">` blocks).
 */
export function hasExecutableBridgeScript(html: string, expectedSrc: string): boolean {
  const cleanSrc = expectedSrc.trim();
  if (!cleanSrc) return false;
  const escaped = escapeHtmlAttr(cleanSrc);
  for (const tag of extractExecutableScriptTags(html)) {
    const typeMatch = /(?:^|[\s/])type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag.attrs);
    const type = (typeMatch?.[1] ?? typeMatch?.[2] ?? typeMatch?.[3] ?? '').trim().toLowerCase();
    if (type && type !== 'module' && !/^(?:text|application)\/(?:x-)?(?:java|ecma)script(?:\s*;|$)/.test(type)) {
      continue;
    }
    const srcMatch = /(?:^|[\s/])src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/i.exec(tag.attrs);
    const rawSrc = (srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? '').trim();
    if (rawSrc === cleanSrc || rawSrc === escaped) return true;
  }
  return false;
}

export interface ScriptTagInjection {
  markerAttr: string;
  src: string;
  allowHttps?: boolean;
}

function findFirstExecutableMatch(html: string, re: RegExp, maskRawTextBodies = false): { index: number; length: number } | null {
  const masked = maskRawTextBodies ? scanExecutableHtml(html, true).masked : maskNonExecutableHtml(html);
  const match = re.exec(masked);
  if (!match || typeof match.index !== 'number') return null;
  return { index: match.index, length: match[0].length };
}

/**
 * Finds the first active tag matching `re` outside comments, `<template>`/`<noscript>` regions,
 * RCDATA containers and raw `<script>`/`<style>` bodies, so tag-looking text inside inline
 * script strings can never be used as an injection anchor.
 */
export function findFirstExecutableHtmlAnchor(html: string, re: RegExp): { index: number; length: number } | null {
  return findFirstExecutableMatch(html, re, true);
}

/**
 * Idempotently injects one or more executable `<script>` tags in order right after the first active
 * `<head>` / `<body>` / `<html>` / `<!doctype>` tag, ignoring commented-out tags and unrelated markers.
 */
export function injectScriptTagsHtml(html: string, tags: readonly ScriptTagInjection[]): string {
  const rendered: string[] = [];
  for (const item of tags) {
    const cleanSrc = assertSafeScriptSrc(item.src, Boolean(item.allowHttps));
    if (hasExecutableBridgeScript(html, cleanSrc)) continue;
    const escapedAttr = escapeHtmlAttr(cleanSrc);
    rendered.push(`<script ${item.markerAttr}="1" src="${escapedAttr}"></script>`);
  }
  if (rendered.length === 0) return html;
  const block = rendered.join('\n');
  const anchors = [
    /<head\b[^>]*>/i,
    /<body\b[^>]*>/i,
    /<html\b[^>]*>/i,
    /^\s*<!doctype[^>]*>/i,
  ];
  for (const anchor of anchors) {
    const pos = findFirstExecutableHtmlAnchor(html, anchor);
    if (pos) {
      const cut = pos.index + pos.length;
      return `${html.slice(0, cut)}\n${block}${html.slice(cut)}`;
    }
  }
  return `${block}\n${html}`;
}

/**
 * Compact standalone AudioGuard fallback for exported browser bundles (Playgama, Web)
 * so Web Audio (`AudioContext`) and `HTMLMediaElement` (`<audio>` / `<video>` / `new Audio()`)
 * are reliably muted during fullscreen ads even when Studio's preview bridge is absent.
 */
export function buildStandaloneAudioGuardSnippet(): string {
  return `
  (function installStandaloneAudioGuard(targetHost) {
    if (
      targetHost.__OM_AUDIO_GUARD_CTRL__
      && typeof targetHost.__OM_AUDIO_GUARD_CTRL__.acquireMute === 'function'
      && typeof targetHost.__OM_AUDIO_GUARD_CTRL__.releaseMute === 'function'
    ) return;
    var extMutes = Object.create(null);
    var masterGains = new Set();
    var mediaRefs = typeof WeakRef === 'function' ? new Set() : null;
    var mediaState = typeof WeakMap === 'function' ? new WeakMap() : null;

    function isMutedNow() {
      var keys = Object.keys(extMutes);
      for (var i = 0; i < keys.length; i++) {
        if (extMutes[keys[i]] > 0) return true;
      }
      return false;
    }

    function clamp01(v) {
      var n = Number(v);
      return isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
    }

    function suspendCtxEntry(entry) {
      var ctx = entry && entry.ctx;
      if (!ctx || typeof ctx.suspend !== 'function' || ctx.state !== 'running') return;
      var tok = ++entry.suspendToken;
      try {
        var pending = ctx.suspend();
        entry.suspendedByGuard = true;
        Promise.resolve(pending).then(function () {
          if (entry.suspendToken !== tok) return;
          if (!isMutedNow() && entry.suspendedByGuard && typeof ctx.resume === 'function' && ctx.state === 'suspended') {
            entry.suspendedByGuard = false;
            try { Promise.resolve(ctx.resume()).catch(function () {}); } catch (_) {}
          }
        }, function () {
          if (entry.suspendToken === tok) entry.suspendedByGuard = false;
        });
      } catch (_) {
        if (entry.suspendToken === tok) entry.suspendedByGuard = false;
      }
    }

    // 1. Web Audio API (AudioContext / webkitAudioContext)
    ['AudioContext', 'webkitAudioContext'].forEach(function (name) {
      var NativeCtx = targetHost[name];
      if (typeof NativeCtx !== 'function' || NativeCtx.__omGuarded) return;
      var WrappedCtx = function () {
        var ctx = arguments.length ? new (Function.prototype.bind.apply(NativeCtx, [null].concat(Array.prototype.slice.call(arguments))))() : new NativeCtx();
        var gain = null;
        try {
          if (typeof ctx.createGain === 'function') {
            gain = ctx.createGain();
            var nativeDest = ctx.destination;
            gain.gain.value = isMutedNow() ? 0 : 1;
            gain.connect(nativeDest);
            Object.defineProperty(ctx, 'destination', { configurable: true, get: function () { return gain; } });
          }
        } catch (_) { gain = null; }
        var entry = { ctx: ctx, gain: gain, suspendedByGuard: false, suspendToken: 0 };
        masterGains.add(entry);
        if (isMutedNow()) suspendCtxEntry(entry);
        return ctx;
      };
      WrappedCtx.prototype = NativeCtx.prototype;
      WrappedCtx.__omGuarded = true;
      try { Object.setPrototypeOf(WrappedCtx, NativeCtx); } catch (_) {}
      try { targetHost[name] = WrappedCtx; } catch (_) {}
    });

    // 2. HTMLMediaElement (<audio>, <video>, new Audio())
    var MediaProto = typeof targetHost.HTMLMediaElement !== 'undefined' ? targetHost.HTMLMediaElement.prototype : null;
    var origVolDesc = MediaProto ? Object.getOwnPropertyDescriptor(MediaProto, 'volume') : null;
    var origMutedDesc = MediaProto ? Object.getOwnPropertyDescriptor(MediaProto, 'muted') : null;
    var origPlay = MediaProto ? MediaProto.play : null;

    function ensureTracked(el) {
      if (!el || typeof el !== 'object' || !mediaState) return null;
      var st = mediaState.get(el);
      if (!st) {
        var vol = 1;
        var muted = false;
        try {
          if (origVolDesc && origVolDesc.get) vol = clamp01(origVolDesc.get.call(el));
          else if (typeof el.volume === 'number') vol = clamp01(el.volume);
          if (origMutedDesc && origMutedDesc.get) muted = !!origMutedDesc.get.call(el);
          else if (typeof el.muted === 'boolean') muted = el.muted;
        } catch (_) {}
        st = { volume: vol, muted: muted, appliedMute: false };
        mediaState.set(el, st);
        if (mediaRefs) mediaRefs.add(new WeakRef(el));
      }
      return st;
    }

    function applyMedia(el) {
      var st = ensureTracked(el);
      if (!st) return;
      var eff = isMutedNow();
      try {
        if (origMutedDesc && origMutedDesc.set) {
          origMutedDesc.set.call(el, eff || st.muted);
        } else if ('muted' in el) {
          if (!st.appliedMute && typeof el.muted === 'boolean') st.muted = el.muted;
          el.muted = eff || st.muted;
        }
        if (origVolDesc && origVolDesc.set) {
          origVolDesc.set.call(el, eff ? 0 : st.volume);
        } else if ('volume' in el) {
          if (!st.appliedMute && typeof el.volume === 'number') st.volume = clamp01(el.volume);
          el.volume = eff ? 0 : st.volume;
        }
        st.appliedMute = eff;
      } catch (_) {}
    }

    if (MediaProto && origVolDesc && origVolDesc.configurable && !(origVolDesc.get && origVolDesc.get.__omGuarded)) {
      try {
        var volGetter = function () { var st = ensureTracked(this); return st ? st.volume : 1; };
        volGetter.__omGuarded = true;
        Object.defineProperty(MediaProto, 'volume', {
          configurable: true,
          enumerable: origVolDesc.enumerable,
          get: volGetter,
          set: function (v) { var st = ensureTracked(this); if (st) st.volume = clamp01(v); applyMedia(this); }
        });
      } catch (_) {}
    }
    if (MediaProto && origMutedDesc && origMutedDesc.configurable && !(origMutedDesc.get && origMutedDesc.get.__omGuarded)) {
      try {
        var mutedGetter = function () { var st = ensureTracked(this); return st ? st.muted : false; };
        mutedGetter.__omGuarded = true;
        Object.defineProperty(MediaProto, 'muted', {
          configurable: true,
          enumerable: origMutedDesc.enumerable,
          get: mutedGetter,
          set: function (v) { var st = ensureTracked(this); if (st) st.muted = !!v; applyMedia(this); }
        });
      } catch (_) {}
    }
    if (MediaProto && origPlay && !origPlay.__omGuarded) {
      try {
        var wrappedPlay = function () { applyMedia(this); return origPlay.apply(this, arguments); };
        wrappedPlay.__omGuarded = true;
        MediaProto.play = wrappedPlay;
      } catch (_) {}
    }
    if (typeof targetHost.Audio === 'function' && !targetHost.Audio.__omGuarded) {
      var NativeAudio = targetHost.Audio;
      var WrappedAudio = function (src) {
        var el = arguments.length > 0 ? new NativeAudio(src) : new NativeAudio();
        applyMedia(el);
        return el;
      };
      WrappedAudio.prototype = NativeAudio.prototype;
      WrappedAudio.__omGuarded = true;
      try { Object.setPrototypeOf(WrappedAudio, NativeAudio); } catch (_) {}
      try { targetHost.Audio = WrappedAudio; } catch (_) {}
    }

    function applyAll() {
      var eff = isMutedNow();
      var g = eff ? 0 : 1;
      masterGains.forEach(function (entry) {
        try {
          if (entry.ctx.state === 'closed') { masterGains.delete(entry); return; }
          if (entry.gain && entry.gain.gain) entry.gain.gain.value = g;
          if (eff) {
            suspendCtxEntry(entry);
          } else if (entry.suspendedByGuard && typeof entry.ctx.resume === 'function' && entry.ctx.state === 'suspended') {
            entry.suspendToken += 1;
            entry.suspendedByGuard = false;
            Promise.resolve(entry.ctx.resume()).catch(function () {});
          }
        } catch (_) {}
      });
      if (targetHost.document && typeof targetHost.document.querySelectorAll === 'function') {
        var nodes = targetHost.document.querySelectorAll('audio, video');
        for (var i = 0; i < nodes.length; i++) applyMedia(nodes[i]);
      }
      if (mediaRefs) {
        mediaRefs.forEach(function (ref) {
          var el = ref.deref();
          if (!el) { mediaRefs.delete(ref); return; }
          applyMedia(el);
        });
      }
      if (eff && targetHost.speechSynthesis && typeof targetHost.speechSynthesis.cancel === 'function') {
        try { targetHost.speechSynthesis.cancel(); } catch (_) {}
      }
    }

    targetHost.__OM_AUDIO_GUARD_CTRL__ = {
      acquireMute: function (source) {
        var key = String(source || 'default');
        extMutes[key] = (extMutes[key] || 0) + 1;
        applyAll();
      },
      releaseMute: function (source) {
        var key = String(source || 'default');
        if (extMutes[key] > 1) extMutes[key] -= 1;
        else delete extMutes[key];
        applyAll();
      },
      isMuted: isMutedNow
    };
  })(root);
`;
}

export interface StandardSdkAnalyticsOptions {
  transport?: 'noop' | 'tracert' | 'playgama' | 'minigame' | 'mock';
  enabled?: boolean;
  gameId?: string;
  scopeId?: string;
  publicationId?: string;
  publishVersion?: string;
  channel?: string;
  endpoint?: string;
  spmA?: number;
  environment?: 'prod' | 'test';
  captureRuntimeErrors?: boolean;
  exposeTestHook?: boolean;
}

export interface StandardSdkModulesOptions {
  /** Custom storage key prefix (defaults to `'og:'`). */
  namespace?: string;
  /** When true, keep pre-installed module objects on the SDK global instead of overwriting them. */
  preserveExisting?: boolean;
  /** Optional channel-scoped analytics transport and attribution settings. */
  analytics?: StandardSdkAnalyticsOptions;
}

/**
 * Generates an ES5-compatible IIFE helper that attaches `@opendesignai/game-sdk` standard modules
 * (`env`, `sdkVersion`, `capabilities`, `has`, `onEvent`, `lifecycle`, `storage`, `device`,
 * `share`, `ui`, `engagement`, `analytics`) onto `root.OpenDesignGameSDK` without overwriting an existing `ads` module.
 */
export function buildStandardSdkModulesSnippet(
  hostPlatform: 'openpaas' | 'playgama' | 'wechat' | 'douyin' | 'web',
  options: StandardSdkModulesOptions = {},
): string {
  const hostJson = safeJson(hostPlatform);
  const rawNamespace = typeof options.namespace === 'string' ? options.namespace.trim() : '';
  const storagePrefixJson = safeJson(rawNamespace || 'og:');
  const preserveExisting = options.preserveExisting === true;
  const analyticsCfg = options.analytics && typeof options.analytics === 'object' ? options.analytics : {};
  const cleanGameId = typeof analyticsCfg.gameId === 'string' && analyticsCfg.gameId.trim() ? analyticsCfg.gameId.trim().slice(0, 128) : '';
  const rawScopeId = typeof analyticsCfg.scopeId === 'string' ? analyticsCfg.scopeId : cleanGameId;
  const cleanScopeId = rawScopeId.replace(/[\u0000-\u001f\u007f]+/g, '').trim().slice(0, 128);
  const analyticsConfigJson = safeJson({
    transport: analyticsCfg.transport || 'noop',
    enabled: analyticsCfg.enabled !== false,
    gameId: cleanGameId,
    scopeId: cleanScopeId,
    publicationId: typeof analyticsCfg.publicationId === 'string' && analyticsCfg.publicationId.trim() ? analyticsCfg.publicationId.trim().slice(0, 128) : '',
    publishVersion: typeof analyticsCfg.publishVersion === 'string' && analyticsCfg.publishVersion.trim() ? analyticsCfg.publishVersion.trim().slice(0, 64) : '',
    channel: typeof analyticsCfg.channel === 'string' && analyticsCfg.channel.trim() ? analyticsCfg.channel.trim().slice(0, 32) : hostPlatform,
    endpoint: typeof analyticsCfg.endpoint === 'string' ? analyticsCfg.endpoint.trim() : '',
    spmA: typeof analyticsCfg.spmA === 'number' && Number.isFinite(analyticsCfg.spmA) && analyticsCfg.spmA > 0 ? Math.floor(analyticsCfg.spmA) : 0,
    environment: analyticsCfg.environment === 'test' ? 'test' : 'prod',
    captureRuntimeErrors: analyticsCfg.captureRuntimeErrors === true,
    exposeTestHook: analyticsCfg.exposeTestHook === true,
  });
  return `
  (function installStandardSdk(targetHost) {
    var hostPlatform = ${hostJson};
    var hasDom = !!(targetHost.document && typeof targetHost.document.createElement === 'function');
    var sdkEventListeners = new Set();
    var suspendListeners = new Set();
    var resumeListeners = new Set();
    var sdkPauseHandler = null;
    var firstFrameSent = false;
    var readySent = false;
    var gameplayActive = false;
    var storagePrefix = ${storagePrefixJson};
    var preserveExisting = ${preserveExisting ? 'true' : 'false'};
    var memStore = Object.create(null);

    function emitSdk(mod, type, payload) {
      var ev = { module: mod, type: type, timestamp: Date.now(), payload: payload || {} };
      sdkEventListeners.forEach(function (fn) { try { fn(ev); } catch (_) {} });
    }

    function audioCtrl() {
      var c = targetHost.__OM_AUDIO_GUARD_CTRL__;
      return c && typeof c.acquireMute === 'function' && typeof c.releaseMute === 'function' ? c : null;
    }

    function miniHost() {
      if (hostPlatform === 'openpaas' && targetHost.sud && typeof targetHost.sud === 'object') return targetHost.sud;
      // Douyin global (tt) is checked before WeChat global (wx) because some Douyin hosts alias wx.
      if (targetHost.tt && typeof targetHost.tt === 'object') return targetHost.tt;
      if (targetHost.wx && typeof targetHost.wx === 'object') return targetHost.wx;
      return null;
    }

    function triggerSuspend(reason) {
      emitSdk('core', reason, {});
      suspendListeners.forEach(function (fn) { try { fn(); } catch (_) {} });
      if (sdkPauseHandler && typeof sdkPauseHandler.onPause === 'function') {
        try { sdkPauseHandler.onPause(); } catch (_) {}
      }
    }

    function triggerResume(reason) {
      emitSdk('core', reason, {});
      resumeListeners.forEach(function (fn) { try { fn(); } catch (_) {} });
      if (sdkPauseHandler && typeof sdkPauseHandler.onResume === 'function') {
        try { sdkPauseHandler.onResume(); } catch (_) {}
      }
    }

    var hostMini = miniHost();
    if (hostPlatform === 'openpaas' && hostMini) {
      if (typeof hostMini.onHide === 'function') hostMini.onHide(function () { triggerSuspend('hostHide'); });
      if (typeof hostMini.onShow === 'function') hostMini.onShow(function () { triggerResume('hostShow'); });
      if (typeof hostMini.onAudioInterruptionBegin === 'function') {
        hostMini.onAudioInterruptionBegin(function () {
          var ac = audioCtrl();
          if (ac) { try { ac.acquireMute('host_interrupt'); } catch (_) {} }
          triggerSuspend('audioInterruptBegin');
        });
      }
      if (typeof hostMini.onAudioInterruptionEnd === 'function') {
        hostMini.onAudioInterruptionEnd(function () {
          var ac = audioCtrl();
          if (ac) { try { ac.releaseMute('host_interrupt'); } catch (_) {} }
          triggerResume('audioInterruptEnd');
        });
      }
    }

    var lifecycleApi = {
      firstFrameReady: function () {
        if (firstFrameSent) return;
        firstFrameSent = true;
        emitSdk('core', 'firstFrameReady', {});
      },
      ready: function () {
        if (readySent) return;
        if (!firstFrameSent) {
          firstFrameSent = true;
          emitSdk('core', 'firstFrameReady', {});
        }
        readySent = true;
        emitSdk('core', 'ready', {});
      },
      gameplayStart: function () {
        if (gameplayActive) return;
        gameplayActive = true;
        emitSdk('core', 'gameplayStart', {});
      },
      gameplayStop: function () {
        if (!gameplayActive) return;
        gameplayActive = false;
        emitSdk('core', 'gameplayStop', {});
      },
      levelStart: function (opts) {
        emitSdk('core', 'levelStart', opts && opts.level !== undefined ? { level: opts.level } : {});
      },
      levelComplete: function (opts) {
        emitSdk('core', 'levelComplete', opts && opts.level !== undefined ? { level: opts.level } : {});
      },
      levelFail: function (opts) {
        emitSdk('core', 'levelFail', opts && opts.level !== undefined ? { level: opts.level } : {});
      },
      levelPause: function (opts) {
        emitSdk('core', 'levelPause', opts && opts.level !== undefined ? { level: opts.level } : {});
      },
      levelResume: function (opts) {
        emitSdk('core', 'levelResume', opts && opts.level !== undefined ? { level: opts.level } : {});
      },
      onSuspend: function (fn) {
        if (typeof fn !== 'function') return function () {};
        suspendListeners.add(fn);
        return function () { suspendListeners.delete(fn); };
      },
      onResume: function (fn) {
        if (typeof fn !== 'function') return function () {};
        resumeListeners.add(fn);
        return function () { resumeListeners.delete(fn); };
      }
    };

    // ---- storage ----
    var webStorage = null;
    try {
      if (targetHost.localStorage) {
        targetHost.localStorage.setItem(storagePrefix + '__p__', '1');
        targetHost.localStorage.removeItem(storagePrefix + '__p__');
        webStorage = targetHost.localStorage;
      }
    } catch (_) { webStorage = null; }

    var storageProvider = (hostMini && typeof hostMini.getStorageSync === 'function' && typeof hostMini.setStorageSync === 'function')
      ? hostPlatform : (webStorage ? 'web' : 'memory');

    var storageApi = {
      get provider() { return storageProvider; },
      get: function (key) {
        var k = typeof key === 'string' ? key.trim() : '';
        if (!k) return Promise.resolve(null);
        if (storageProvider === hostPlatform && hostMini) {
          try {
            var v = hostMini.getStorageSync(storagePrefix + k);
            if (typeof v === 'string' && v.length > 0) return Promise.resolve(v);
            if (v === '' && Object.prototype.hasOwnProperty.call(memStore, k)) return Promise.resolve('');
            return Promise.resolve(null);
          } catch (_) { return Promise.resolve(Object.prototype.hasOwnProperty.call(memStore, k) ? memStore[k] : null); }
        }
        if (webStorage) {
          try { return Promise.resolve(webStorage.getItem(storagePrefix + k)); } catch (_) {}
        }
        return Promise.resolve(Object.prototype.hasOwnProperty.call(memStore, k) ? memStore[k] : null);
      },
      set: function (key, value) {
        var k = typeof key === 'string' ? key.trim() : '';
        if (!k || typeof value !== 'string') return Promise.resolve({ ok: false, provider: storageProvider, code: 'INVALID_ARGUMENT' });
        memStore[k] = value;
        if (storageProvider === hostPlatform && hostMini) {
          try { hostMini.setStorageSync(storagePrefix + k, value); emitSdk('storage', 'set', { key: k, provider: storageProvider }); return Promise.resolve({ ok: true, provider: storageProvider }); }
          catch (e) { return Promise.resolve({ ok: false, provider: storageProvider, code: 'STORAGE_WRITE_FAILED', message: String(e) }); }
        }
        if (webStorage) {
          try { webStorage.setItem(storagePrefix + k, value); emitSdk('storage', 'set', { key: k, provider: storageProvider }); return Promise.resolve({ ok: true, provider: storageProvider }); }
          catch (e) { return Promise.resolve({ ok: false, provider: storageProvider, code: 'QUOTA_EXCEEDED', message: String(e) }); }
        }
        emitSdk('storage', 'set', { key: k, provider: storageProvider });
        return Promise.resolve({ ok: true, provider: storageProvider });
      },
      remove: function (key) {
        var k = typeof key === 'string' ? key.trim() : '';
        if (!k) return Promise.resolve({ ok: false, provider: storageProvider, code: 'INVALID_ARGUMENT' });
        delete memStore[k];
        if (storageProvider === hostPlatform && hostMini && typeof hostMini.removeStorageSync === 'function') {
          try { hostMini.removeStorageSync(storagePrefix + k); return Promise.resolve({ ok: true, provider: storageProvider }); }
          catch (e) { return Promise.resolve({ ok: false, provider: storageProvider, code: 'STORAGE_WRITE_FAILED', message: String(e) }); }
        }
        if (webStorage) { try { webStorage.removeItem(storagePrefix + k); } catch (_) {} }
        return Promise.resolve({ ok: true, provider: storageProvider });
      },
      clear: function () {
        memStore = Object.create(null);
        if (storageProvider === hostPlatform && hostMini && typeof hostMini.getStorageInfoSync === 'function' && typeof hostMini.removeStorageSync === 'function') {
          try {
            var info = hostMini.getStorageInfoSync();
            var ks = info && Array.isArray(info.keys) ? info.keys : [];
            for (var i = 0; i < ks.length; i++) {
              if (typeof ks[i] === 'string' && ks[i].indexOf(storagePrefix) === 0) hostMini.removeStorageSync(ks[i]);
            }
          } catch (_) {}
        } else if (webStorage) {
          try {
            var rm = [];
            for (var j = 0; j < webStorage.length; j++) {
              var wk = webStorage.key(j);
              if (wk && wk.indexOf(storagePrefix) === 0) rm.push(wk);
            }
            for (var r = 0; r < rm.length; r++) webStorage.removeItem(rm[r]);
          } catch (_) {}
        }
        return Promise.resolve({ ok: true, provider: storageProvider });
      },
      getJson: function (key, fallback) {
        return storageApi.get(key).then(function (raw) {
          if (raw === null) return fallback;
          try { return JSON.parse(raw); } catch (_) { return fallback; }
        });
      },
      setJson: function (key, value) {
        var s;
        try { s = JSON.stringify(value); } catch (_) { return Promise.resolve({ ok: false, provider: storageProvider, code: 'SERIALIZE_FAILED' }); }
        if (typeof s !== 'string') return Promise.resolve({ ok: false, provider: storageProvider, code: 'SERIALIZE_FAILED' });
        return storageApi.set(key, s);
      }
    };

    // ---- device ----
    var deviceApi = {
      get provider() { return hostPlatform; },
      vibrate: function (style) {
        var s = style || 'light';
        if (hostMini) {
          try {
            if (s === 'heavy' && typeof hostMini.vibrateLong === 'function') { hostMini.vibrateLong(); emitSdk('device', 'vibrate', { style: s, provider: hostPlatform }); return { ok: true, provider: hostPlatform }; }
            if (typeof hostMini.vibrateShort === 'function') { hostMini.vibrateShort({ type: s }); emitSdk('device', 'vibrate', { style: s, provider: hostPlatform }); return { ok: true, provider: hostPlatform }; }
          } catch (e) { return { ok: false, provider: hostPlatform, code: 'VIBRATE_FAILED', message: String(e) }; }
        }
        if (targetHost.navigator && typeof targetHost.navigator.vibrate === 'function') {
          try {
            var ms = s === 'heavy' ? 80 : (s === 'medium' ? 35 : 15);
            var ok = !!targetHost.navigator.vibrate(ms);
            emitSdk('device', 'vibrate', { style: s, provider: hostPlatform });
            return { ok: ok, provider: hostPlatform };
          } catch (_) {}
        }
        return { ok: false, provider: hostPlatform, code: 'VIBRATE_UNAVAILABLE' };
      },
      getViewport: function () {
        var w = (targetHost.innerWidth > 0 ? targetHost.innerWidth : 390);
        var h = (targetHost.innerHeight > 0 ? targetHost.innerHeight : 844);
        var pr = (targetHost.devicePixelRatio > 0 ? targetHost.devicePixelRatio : 1);
        var safeArea = { top: 0, right: 0, bottom: 0, left: 0 };
        var menuButton = null;
        if (hostMini) {
          var hasContainerSize = false;
          var hasPixelRatio = false;
          var winW = 0;
          var winH = 0;
          var sysW = 0;
          var sysH = 0;
          var rawSafe = null;
          var rawSafeW = 0;
          var rawSafeH = 0;
          try {
            if (typeof hostMini.getContainerInfo === 'function') {
              var ci = hostMini.getContainerInfo();
              var cw = ci && (typeof ci.containerWidth === 'number' ? ci.containerWidth : ci.width);
              var ch = ci && (typeof ci.containerHeight === 'number' ? ci.containerHeight : ci.height);
              if (cw > 0 && ch > 0) {
                w = cw;
                h = ch;
                hasContainerSize = true;
              }
              if (ci && ci.pixelRatio > 0) {
                pr = ci.pixelRatio;
                hasPixelRatio = true;
              }
            }
            if (typeof hostMini.getWindowInfo === 'function') {
              var wi = hostMini.getWindowInfo();
              if (wi) {
                winW = wi.windowWidth > 0 ? wi.windowWidth : (wi.screenWidth > 0 ? wi.screenWidth : 0);
                winH = wi.windowHeight > 0 ? wi.windowHeight : (wi.screenHeight > 0 ? wi.screenHeight : 0);
                if (!hasContainerSize && winW > 0 && winH > 0) {
                  w = winW;
                  h = winH;
                }
                if (wi.pixelRatio > 0 && (!hasPixelRatio || pr <= 1)) {
                  pr = wi.pixelRatio;
                  hasPixelRatio = true;
                }
                if (wi.safeArea && typeof wi.safeArea === 'object') {
                  rawSafe = wi.safeArea;
                  rawSafeW = winW > 0 ? winW : w;
                  rawSafeH = winH > 0 ? winH : h;
                }
              }
            }
            if (typeof hostMini.getSystemInfoSync === 'function') {
              var si = hostMini.getSystemInfoSync();
              if (si) {
                sysW = si.windowWidth > 0 ? si.windowWidth : (si.screenWidth > 0 ? si.screenWidth : 0);
                sysH = si.windowHeight > 0 ? si.windowHeight : (si.screenHeight > 0 ? si.screenHeight : 0);
                if (!hasContainerSize && winW <= 0 && sysW > 0 && sysH > 0) {
                  w = sysW;
                  h = sysH;
                }
                if (si.pixelRatio > 0 && (!hasPixelRatio || pr <= 1)) {
                  pr = si.pixelRatio;
                  hasPixelRatio = true;
                }
                if (!rawSafe && si.safeArea && typeof si.safeArea === 'object') {
                  rawSafe = si.safeArea;
                  rawSafeW = sysW > 0 ? sysW : w;
                  rawSafeH = sysH > 0 ? sysH : h;
                }
              }
            }
            if (typeof hostMini.getMenuButtonBoundingClientRect === 'function') {
              var mb = hostMini.getMenuButtonBoundingClientRect();
              if (mb && mb.width > 0 && mb.height > 0) {
                menuButton = {
                  top: Number(mb.top) || 0,
                  left: Number(mb.left) || 0,
                  width: Number(mb.width),
                  height: Number(mb.height),
                  right: typeof mb.right === 'number' ? mb.right : (Number(mb.left) || 0) + Number(mb.width),
                  bottom: typeof mb.bottom === 'number' ? mb.bottom : (Number(mb.top) || 0) + Number(mb.height)
                };
              }
            }
            var screenPx = targetHost.__OM_OPENPAAS_SCREEN_PX__;
            var screenPxW = screenPx && screenPx.width > 0 ? Number(screenPx.width) : 0;
            var displayScale = pr > 1.25 ? pr : 1;
            if (displayScale <= 1.25 && menuButton && menuButton.height >= 52) {
              displayScale = Math.min(4, Math.max(2, Math.round(menuButton.height / 32)));
            }
            var isMenuPhysical = !!(
              menuButton &&
              displayScale >= 1.5 &&
              menuButton.height >= 48 &&
              (menuButton.height / displayScale) >= 20 &&
              (menuButton.height / displayScale) <= 52
            );
            var matchesScreenPx = !!(
              screenPxW > 0 &&
              displayScale >= 1.5 &&
              Math.abs(w - screenPxW) <= Math.max(4, screenPxW * 0.02) &&
              (w / displayScale) >= 260
            );
            var isViewportPhysical = !!(
              matchesScreenPx ||
              (isMenuPhysical && displayScale >= 1.5 && w >= 640 && (w / displayScale) >= 260)
            );
            if (isViewportPhysical) {
              w = Math.max(1, Math.round(w / displayScale));
              h = Math.max(1, Math.round(h / displayScale));
              if (pr <= 1.25) pr = displayScale;
            }
            if (rawSafe) {
              var saTop = Math.max(0, Number(rawSafe.top) || 0);
              var saLeft = Math.max(0, Number(rawSafe.left) || 0);
              var saRight = Math.max(0, rawSafeW - (typeof rawSafe.right === 'number' ? rawSafe.right : rawSafeW));
              var saBottom = Math.max(0, rawSafeH - (typeof rawSafe.bottom === 'number' ? rawSafe.bottom : rawSafeH));
              var safeIsPhysical = !!(
                displayScale >= 1.5 &&
                rawSafeW > 0 &&
                Math.abs((rawSafeW / w) - displayScale) <= 0.15
              );
              if (safeIsPhysical) {
                saTop = Math.round(saTop / displayScale);
                saLeft = Math.round(saLeft / displayScale);
                saRight = Math.round(saRight / displayScale);
                saBottom = Math.round(saBottom / displayScale);
              }
              safeArea = { top: saTop, right: saRight, bottom: saBottom, left: saLeft };
            }
            if (menuButton) {
              if (isMenuPhysical || (displayScale >= 1.5 && menuButton.right > w * 1.25)) {
                menuButton = {
                  top: Math.round(menuButton.top / displayScale),
                  left: Math.round(menuButton.left / displayScale),
                  width: Math.round(menuButton.width / displayScale),
                  height: Math.round(menuButton.height / displayScale),
                  right: Math.round(menuButton.right / displayScale),
                  bottom: Math.round(menuButton.bottom / displayScale)
                };
              }
              if (safeArea.top < menuButton.bottom) safeArea.top = menuButton.bottom;
            }
          } catch (_) {}
        }
        return { width: w, height: h, pixelRatio: pr, safeArea: safeArea, menuButton: menuButton };
      }
    };

    // ---- share ----
    var shareApi = {
      get provider() { return hostPlatform; },
      canShare: function () {
        if (hostMini && typeof hostMini.shareAppMessage === 'function') return true;
        var nav = targetHost.navigator;
        if (nav && typeof nav === 'object') {
          if (typeof nav.share === 'function') return true;
          if (nav.clipboard && typeof nav.clipboard.writeText === 'function') return true;
        }
        return false;
      },
      share: function (opts) {
        var o = opts || {};
        if (hostMini && typeof hostMini.shareAppMessage === 'function') {
          try {
            hostMini.shareAppMessage({ title: o.title || '', imageUrl: o.imageUrl, query: o.query });
            emitSdk('share', 'shared', { provider: hostPlatform });
            return Promise.resolve({ ok: true, provider: hostPlatform });
          } catch (e) {
            return Promise.resolve({ ok: false, provider: hostPlatform, code: 'SHARE_FAILED', message: String(e) });
          }
        }
        if (targetHost.navigator && typeof targetHost.navigator.share === 'function') {
          return Promise.resolve().then(function () {
            return targetHost.navigator.share({ title: o.title, text: o.text, url: o.url });
          }).then(function () {
            emitSdk('share', 'shared', { provider: hostPlatform });
            return { ok: true, provider: hostPlatform };
          }, function (e) {
            return { ok: false, provider: hostPlatform, code: (e && e.name === 'AbortError') ? 'SHARE_CANCELLED' : 'SHARE_FAILED' };
          });
        }
        if (targetHost.navigator && targetHost.navigator.clipboard && typeof targetHost.navigator.clipboard.writeText === 'function') {
          var payload = [o.title, o.text, o.url].filter(Boolean).join(' ').trim();
          if (payload) {
            return Promise.resolve(targetHost.navigator.clipboard.writeText(payload)).then(function () {
              emitSdk('share', 'copied', { provider: hostPlatform });
              return { ok: true, provider: hostPlatform, code: 'COPIED_TO_CLIPBOARD' };
            }, function () {
              return { ok: false, provider: hostPlatform, code: 'SHARE_UNAVAILABLE' };
            });
          }
        }
        return Promise.resolve({ ok: false, provider: hostPlatform, code: 'SHARE_UNAVAILABLE' });
      }
    };

    // ---- ui ----
    var activeToastEl = null;
    var activeToastTimer = null;
    var uiApi = {
      get provider() { return hostPlatform; },
      showToast: function (opts) {
        var title = (opts && typeof opts.title === 'string') ? opts.title.trim() : '';
        if (!title) return Promise.resolve({ ok: false, provider: hostPlatform, code: 'INVALID_ARGUMENT' });
        var duration = Math.max(400, Math.min(8000, Number(opts.durationMs) || 1800));
        if (hostMini && typeof hostMini.showToast === 'function') {
          try {
            hostMini.showToast({ title: title, icon: opts.icon || 'none', duration: duration });
            emitSdk('ui', 'toast', { title: title, provider: hostPlatform });
            return Promise.resolve({ ok: true, provider: hostPlatform });
          } catch (e) { return Promise.resolve({ ok: false, provider: hostPlatform, code: 'TOAST_FAILED', message: String(e) }); }
        }
        if (hasDom && targetHost.document.body) {
          try {
            if (activeToastTimer) clearTimeout(activeToastTimer);
            if (activeToastEl && activeToastEl.parentNode) activeToastEl.parentNode.removeChild(activeToastEl);
            var el = targetHost.document.createElement('div');
            el.setAttribute('role', 'status');
            el.setAttribute('data-om-sdk-toast', '1');
            el.textContent = title;
            el.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483646;padding:10px 16px;border-radius:10px;background:#18181b;color:#fafafa;font:500 13px/1.4 system-ui,-apple-system,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,0.32);pointer-events:none;max-width:min(88vw,360px);text-align:center;';
            targetHost.document.body.appendChild(el);
            activeToastEl = el;
            activeToastTimer = setTimeout(function () {
              if (activeToastEl === el && el.parentNode) el.parentNode.removeChild(el);
              if (activeToastEl === el) activeToastEl = null;
              activeToastTimer = null;
            }, duration);
            emitSdk('ui', 'toast', { title: title, provider: hostPlatform });
            return Promise.resolve({ ok: true, provider: hostPlatform });
          } catch (_) {}
        }
        emitSdk('ui', 'toast', { title: title, provider: hostPlatform });
        return Promise.resolve({ ok: true, provider: hostPlatform });
      },
      showModal: function (opts) {
        var o = opts || {};
        if (hostMini && typeof hostMini.showModal === 'function') {
          return new Promise(function (resolve) {
            var done = false;
            function fin(r) { if (!done) { done = true; resolve(r); } }
            try {
              hostMini.showModal({
                title: o.title || '',
                content: o.content || '',
                confirmText: o.confirmText || 'OK',
                cancelText: o.cancelText || 'Cancel',
                showCancel: o.showCancel !== false,
                success: function (res) { fin({ ok: true, provider: hostPlatform, data: { confirmed: !!(res && res.confirm) } }); },
                fail: function (err) { fin({ ok: false, provider: hostPlatform, code: 'MODAL_FAILED', message: err && err.errMsg }); }
              });
            } catch (e) { fin({ ok: false, provider: hostPlatform, code: 'MODAL_FAILED', message: String(e) }); }
          });
        }
        if (hasDom && targetHost.document.body) {
          return new Promise(function (resolve) {
            var doc = targetHost.document;
            var scrim = doc.createElement('div');
            scrim.setAttribute('data-om-sdk-modal', '1');
            scrim.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,0.56);display:flex;align-items:center;justify-content:center;padding:16px;';
            var box = doc.createElement('div');
            box.setAttribute('role', 'dialog');
            box.setAttribute('aria-modal', 'true');
            box.style.cssText = 'width:min(90vw,340px);border-radius:14px;background:#18181b;color:#fafafa;padding:20px;font-family:system-ui,-apple-system,sans-serif;box-shadow:0 16px 40px rgba(0,0,0,0.45);';
            var h = doc.createElement('div');
            h.textContent = o.title || '';
            h.style.cssText = 'font-size:16px;font-weight:600;margin-bottom:8px;';
            var p = doc.createElement('div');
            p.textContent = o.content || '';
            p.style.cssText = 'font-size:14px;line-height:1.5;color:#d4d4d8;margin-bottom:18px;white-space:pre-wrap;';
            var row = doc.createElement('div');
            row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;';
            var done = false;
            function close(confirmed) {
              if (done) return;
              done = true;
              if (scrim.parentNode) scrim.parentNode.removeChild(scrim);
              resolve({ ok: true, provider: hostPlatform, data: { confirmed: confirmed } });
            }
            if (o.showCancel !== false) {
              var cb = doc.createElement('button');
              cb.type = 'button';
              cb.textContent = o.cancelText || 'Cancel';
              cb.style.cssText = 'height:32px;padding:0 14px;border:0;border-radius:8px;background:#27272a;color:#fafafa;font-size:13px;cursor:pointer;';
              cb.onclick = function () { close(false); };
              row.appendChild(cb);
            }
            var okb = doc.createElement('button');
            okb.type = 'button';
            okb.textContent = o.confirmText || 'OK';
            okb.style.cssText = 'height:32px;padding:0 14px;border:0;border-radius:8px;background:#fafafa;color:#18181b;font-size:13px;font-weight:600;cursor:pointer;';
            okb.onclick = function () { close(true); };
            row.appendChild(okb);
            box.appendChild(h);
            box.appendChild(p);
            box.appendChild(row);
            scrim.appendChild(box);
            doc.body.appendChild(scrim);
          });
        }
        return Promise.resolve({ ok: false, provider: hostPlatform, code: 'MODAL_UNAVAILABLE' });
      }
    };

    // ---- engagement ----
    var engagementApi = {
      get provider() { return hostPlatform; },
      submitScore: function (rawScore) {
        if (typeof rawScore !== 'number' || !Number.isFinite(rawScore) || rawScore < 0) {
          return Promise.resolve({ ok: false, provider: hostPlatform, code: 'INVALID_SCORE' });
        }
        var score = Math.floor(rawScore);
        if (hostPlatform === 'wechat' && hostMini && typeof hostMini.setUserCloudStorage === 'function') {
          return new Promise(function (resolve) {
            var settled = false;
            var finish = function (res) { if (!settled) { settled = true; resolve(res); } };
            try {
              hostMini.setUserCloudStorage({
                KVDataList: [{ key: 'score', value: String(score) }],
                success: function () {
                  emitSdk('engagement', 'score_submitted', { score: score, provider: hostPlatform });
                  finish({ ok: true, provider: hostPlatform, data: { score: score } });
                },
                fail: function (err) {
                  finish({ ok: false, provider: hostPlatform, code: 'SCORE_SUBMIT_FAILED', message: err && err.errMsg });
                }
              });
            } catch (err) {
              finish({ ok: false, provider: hostPlatform, code: 'SCORE_SUBMIT_FAILED', message: err && err.message ? err.message : String(err) });
            }
          });
        }
        emitSdk('engagement', 'score_submitted', { score: score, provider: hostPlatform });
        return Promise.resolve({ ok: true, provider: hostPlatform, data: { score: score } });
      },
      celebrate: function () {
        emitSdk('engagement', 'celebrate', { provider: hostPlatform });
      }
    };

    ${buildReadOrInitSdkGlobalSnippet('targetHost', 'bridge')}
    // ---- analytics (ES5 lightweight 3-layer collector, zero hardcoded URLs) ----
    var aCfg = ${analyticsConfigJson};
    var aMode = aCfg.transport || 'noop';
    if (aMode === 'tracert' && (!aCfg.endpoint || !(aCfg.spmA > 0))) aMode = 'noop';
    var aEnabled = aCfg.enabled !== false;
    try {
      var dntNav = targetHost.navigator;
      var dntVal = (dntNav && (dntNav.doNotTrack || dntNav.msDoNotTrack)) || targetHost.doNotTrack;
      if (dntVal === '1' || dntVal === 'yes' || dntVal === 1) aEnabled = false;
    } catch (_) {}
    var aCircuitTripped = false;
    var aQueue = [];
    var aMockEvents = [];
    var aTimer = null;
    var aPreparingUrgent = false;
    var aBootAt = Date.now();
    var aActiveSince = aEnabled ? aBootAt : null;
    var aPendingPlayMs = 0;
    var aSessionSeq = 0;
    var aSummarySeq = 0;
    var aRoundIndex = 0;
    var aRoundStartAt = 0;
    var aRuntimeErrors = 0;
    var aDeltaUsage = Object.create(null);
    var aCumUsage = Object.create(null);
    var aDeltaTotal = 0;
    var aDeltaErrors = 0;
    var aDeltaUnavailable = 0;
    var aCumTotal = 0;
    var aCumErrors = 0;
    var aDegradedStorage = storageProvider === 'memory';
    var A_EVENT_RE = /^[a-z][a-z0-9_]{0,47}$/;
    var A_FORBIDDEN = {
      value: 1, savevalue: 1, save_value: 1, savedata: 1, save_data: 1,
      title: 1, text: 1, content: 1, message: 1, url: 1, query: 1,
      adunitid: 1, ad_unit_id: 1, blockid: 1, block_id: 1, zoneid: 1, zone_id: 1,
      appid: 1, app_id: 1, stack: 1, email: 1, phone: 1, token: 1, cookie: 1,
      password: 1, secret: 1, ownermemberid: 1, owner_member_id: 1, workspaceid: 1, workspace_id: 1, filepath: 1, file_path: 1,
      product: 1, game_id: 1, publication_id: 1, publish_version: 1, channel: 1, sdk_version: 1, viewport_bucket: 1, locale: 1,
      scope_id: 1, scopeid: 1,
      funnel_name: 1, step_index: 1, step_name: 1
    };
    var A_PG_SKIP = {
      game_first_frame: 1, game_ready: 1, game_round_start: 1, game_round_end: 1,
      level_start: 1, level_complete: 1, level_fail: 1, level_pause: 1, level_resume: 1
    };
    function aUuid() {
      try {
        if (targetHost.crypto && typeof targetHost.crypto.randomUUID === 'function') return targetHost.crypto.randomUUID();
      } catch (_) {}
      return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
        var r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 3) | 8).toString(16);
      });
    }
    function aUtf8Len(str) {
      var b = 0;
      for (var i = 0; i < str.length; i += 1) {
        var c = str.charCodeAt(i);
        if (c < 128) b += 1;
        else if (c < 2048) b += 2;
        else if (c >= 55296 && c <= 56319 && i + 1 < str.length) { b += 4; i += 1; }
        else b += 3;
      }
      return b;
    }
    function aResolveAid() {
      var safeId = (aCfg.gameId || 'default').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 64) || 'default';
      var k = 'og:aid:' + safeId;
      try {
        if (webStorage) {
          var ex = webStorage.getItem(k);
          if (ex && ex.length >= 16 && ex.length <= 64) return ex;
          var gen = aUuid();
          webStorage.setItem(k, gen);
          return gen;
        }
      } catch (_) {}
      return aUuid();
    }
    var aAid = null;
    function aGetAid() {
      if (aAid === null) {
        aAid = (aEnabled && aMode !== 'noop') ? aResolveAid() : aUuid();
      }
      return aAid;
    }
    var aSid = aUuid();
    function aViewportBucket() {
      var vw = targetHost.innerWidth > 0 ? targetHost.innerWidth : 0;
      var vh = targetHost.innerHeight > 0 ? targetHost.innerHeight : 0;
      if (vw > 0 && vh > 0 && Math.min(vw, vh) <= 820) return vh >= vw ? 'mobile_portrait' : 'mobile_landscape';
      return 'desktop';
    }
    function aLocale() {
      try {
        var lang = targetHost.navigator && targetHost.navigator.language ? String(targetHost.navigator.language).slice(0, 2).toLowerCase() : 'en';
        return /^[a-z]{2}$/.test(lang) ? lang : 'en';
      } catch (_) { return 'en'; }
    }
    var aBaseProps = {
      product: 'opengame_runtime',
      channel: aCfg.channel || hostPlatform,
      sdk_version: '${OPENGAME_SDK_VERSION}',
      viewport_bucket: aViewportBucket(),
      locale: aLocale()
    };
    if (aCfg.gameId) aBaseProps.game_id = aCfg.gameId;
    if (aCfg.publicationId) aBaseProps.publication_id = aCfg.publicationId;
    if (aCfg.publishVersion) aBaseProps.publish_version = aCfg.publishVersion;

    function aSanitizeProps(raw, maxKeys) {
      var out = {};
      if (!raw || typeof raw !== 'object') return out;
      var limit = typeof maxKeys === 'number' && maxKeys > 0 ? maxKeys : 16;
      var ks = Object.keys(raw);
      var cnt = 0;
      for (var i = 0; i < ks.length && cnt < limit; i += 1) {
        var k = String(ks[i]).trim();
        if (!k || k.length > 64 || A_FORBIDDEN[k.toLowerCase()]) continue;
        var v = raw[ks[i]];
        if (typeof v === 'string') { out[k] = v.length > 128 ? v.slice(0, 128) : v; cnt += 1; }
        else if (typeof v === 'number' && Number.isFinite(v)) { out[k] = v; cnt += 1; }
        else if (typeof v === 'boolean') { out[k] = v; cnt += 1; }
      }
      return out;
    }
    function aCanCallExternal() {
      if (aCircuitTripped) return false;
      if (bridge.platform && typeof bridge.platform.isExternalCallsSupported === 'function') {
        try { if (!bridge.platform.isExternalCallsSupported()) return false; } catch (_) { return false; }
      }
      if (targetHost.bridge && targetHost.bridge.platform && targetHost.bridge.platform.isExternalCallsSupported === false) {
        return false;
      }
      return true;
    }
    function aRecordUsage(mod, method, outcome, details) {
      if (!aEnabled) return;
      var key = String(mod || 'unknown').slice(0, 24) + '.' + String(method || 'unknown').slice(0, 32);
      var out = outcome || 'success';
      function bump(map) {
        var b = map[key];
        if (!b) { b = { count: 0, okCount: 0, failCount: 0, unavailableCount: 0 }; map[key] = b; }
        b.count += 1;
        if (out === 'success') b.okCount += 1;
        else if (out === 'unavailable') b.unavailableCount += 1;
        else if (out === 'failure') b.failCount += 1;
      }
      bump(aDeltaUsage);
      bump(aCumUsage);
      aDeltaTotal += 1;
      aCumTotal += 1;
      if (out === 'failure') { aDeltaErrors += 1; aCumErrors += 1; }
      else if (out === 'unavailable') { aDeltaUnavailable += 1; }
      if (details && details.degradedToMemory) aDegradedStorage = true;
      if (mod !== 'ads' && (out === 'failure' || out === 'unavailable')) {
        var ep = { sdk_module: String(mod).slice(0, 24), sdk_method: String(method).slice(0, 32), outcome: out };
        if (details && details.provider) ep.provider = String(details.provider).slice(0, 24);
        if (details && details.errorCode) ep.error_code = String(details.errorCode).slice(0, 48);
        if (details && typeof details.durationMs === 'number' && Number.isFinite(details.durationMs)) ep.duration_ms = Math.max(0, Math.round(details.durationMs));
        if (details && details.degradedToMemory) ep.degraded_to_memory = true;
        aEnqueue('sdk_api_error', 'sdk_error', ep);
      }
    }
    function aBuildTracertPayload(envs) {
      var req = { schema_version: 1, spmA: aCfg.spmA, batch: envs };
      if (aCfg.scopeId) req.scope_id = aCfg.scopeId;
      return req;
    }
    function aPostTracertChunk(envs, urgent, allowSplit) {
      if (!aCanCallExternal() || !envs.length) return Promise.resolve();
      var body = JSON.stringify(aBuildTracertPayload(envs));
      if (urgent && targetHost.navigator && typeof targetHost.navigator.sendBeacon === 'function') {
        try {
          var blobPayload = typeof targetHost.Blob === 'function'
            ? new targetHost.Blob([body], { type: 'text/plain;charset=UTF-8' })
            : body;
          if (targetHost.navigator.sendBeacon(aCfg.endpoint, blobPayload)) return Promise.resolve();
        } catch (_) {}
      }
      if (typeof targetHost.fetch !== 'function') return Promise.resolve();
      var init = { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: body, credentials: 'omit' };
      if (urgent) init.keepalive = true;
      return Promise.resolve().then(function () { return targetHost.fetch(aCfg.endpoint, init); }).then(function (res) {
        if (!res) return;
        if (res.status === 401 || res.status === 403 || res.status === 404 || res.status === 405) {
          aCircuitTripped = true;
          return;
        }
        if (res.status === 413 && allowSplit && envs.length > 1) {
          var mid = Math.floor(envs.length / 2);
          return aPostTracertChunk(envs.slice(0, mid), urgent, true).then(function () {
            return aPostTracertChunk(envs.slice(mid), urgent, true);
          });
        }
      }, function () {});
    }
    function aSendBatch(batch, urgent) {
      if (!batch.length || aMode === 'noop') return Promise.resolve();
      if (aMode === 'mock') {
        for (var mi = 0; mi < batch.length; mi += 1) {
          if (aMockEvents.length >= 200) aMockEvents.shift();
          aMockEvents.push(batch[mi]);
        }
        return Promise.resolve();
      }
      if (aMode === 'playgama') {
        var pgb = targetHost.bridge;
        var pga = pgb && pgb.analytics;
        if (pga && typeof pga.send === 'function') {
          for (var pi = 0; pi < batch.length; pi += 1) {
            if (A_PG_SKIP[batch[pi].event]) continue;
            try { pga.send(batch[pi].event, Object.assign({}, batch[pi].properties)); } catch (_) {}
          }
        }
        return Promise.resolve();
      }
      if (aMode === 'minigame') {
        if (hostMini) {
          var fn = typeof hostMini.reportAnalytics === 'function' ? hostMini.reportAnalytics : (typeof hostMini.reportEvent === 'function' ? hostMini.reportEvent : null);
          if (fn) {
            for (var gi = 0; gi < batch.length; gi += 1) {
              try { fn.call(hostMini, batch[gi].event, Object.assign({}, batch[gi].properties)); } catch (_) {}
            }
          }
        }
        return Promise.resolve();
      }
      if (aMode === 'tracert') {
        if (!aCanCallExternal()) return Promise.resolve();
        var wrapperBytes = aUtf8Len(JSON.stringify(aBuildTracertPayload([])));
        var chunks = [];
        var cur = [];
        var curBytes = wrapperBytes;
        for (var ti = 0; ti < batch.length; ti += 1) {
          var it = batch[ti];
          var env = {
            schema_version: 1,
            type: 'capture',
            id: it.id,
            occurred_at: it.occurredAt,
            identity: { anonymous_id: aGetAid(), user_id: null, session_id: aSid },
            context: { environment: aCfg.environment || 'prod', sdk: { name: 'opengame-sdk', version: '${OPENGAME_SDK_VERSION}', behavior_version: '1' } },
            event: it.event,
            event_version: 1,
            properties: it.properties
          };
          var itemBytes = aUtf8Len(JSON.stringify(env));
          if (itemBytes > 16384) continue;
          var sep = cur.length > 0 ? 1 : 0;
          if (cur.length > 0 && (cur.length >= 100 || curBytes + sep + itemBytes > 49152)) {
            chunks.push(cur);
            cur = [];
            curBytes = wrapperBytes;
          }
          if (curBytes + itemBytes <= 49152) {
            cur.push(env);
            curBytes += (cur.length > 1 ? 1 : 0) + itemBytes;
          }
        }
        if (cur.length > 0) chunks.push(cur);
        var p = Promise.resolve();
        for (var ci = 0; ci < chunks.length; ci += 1) {
          (function (chunk) {
            p = p.then(function () { return aPostTracertChunk(chunk, urgent, true); });
          })(chunks[ci]);
        }
        return p;
      }
      return Promise.resolve();
    }
    function aEnqueueDeltaSummaries() {
      if (aActiveSince !== null) {
        var nowTs = Date.now();
        if (nowTs > aActiveSince) aPendingPlayMs += (nowTs - aActiveSince);
        aActiveSince = null;
      }
      if (aPendingPlayMs > 0) {
        aSessionSeq += 1;
        var dur = Math.max(0, Math.round(aPendingPlayMs));
        aPendingPlayMs = 0;
        aEnqueue('game_session_end', 'funnel', { session_seq: aSessionSeq, play_duration_ms: dur });
      }
      if (aDeltaTotal > 0) {
        aSummarySeq += 1;
        var mks = Object.keys(aDeltaUsage).sort(function (a, b) { return aDeltaUsage[b].count - aDeltaUsage[a].count; });
        var parts = [];
        var len = 0;
        for (var i = 0; i < mks.length; i += 1) {
          var tok = mks[i] + ':' + aDeltaUsage[mks[i]].count;
          if (len + (parts.length ? 1 : 0) + tok.length > 120) break;
          parts.push(tok);
          len += (parts.length > 1 ? 1 : 0) + tok.length;
        }
        var sp = {
          summary_seq: aSummarySeq,
          total_calls: aDeltaTotal,
          error_calls: aDeltaErrors,
          unavailable_calls: aDeltaUnavailable,
          unique_methods: mks.length,
          degraded_storage: aDegradedStorage
        };
        if (parts.length) sp.top_methods = parts.join(',');
        aDeltaUsage = Object.create(null);
        aDeltaTotal = 0;
        aDeltaErrors = 0;
        aDeltaUnavailable = 0;
        aEnqueue('sdk_usage_summary', 'sdk_summary', sp);
      }
    }
    function aFlush(opts) {
      var urgent = Boolean(opts && opts.urgent);
      if (aTimer !== null) { clearTimeout(aTimer); aTimer = null; }
      if (!aEnabled) { aQueue.length = 0; return Promise.resolve(); }
      if (urgent) {
        aPreparingUrgent = true;
        try { aEnqueueDeltaSummaries(); } finally { aPreparingUrgent = false; }
      }
      if (!aQueue.length) return Promise.resolve();
      var batch = aQueue.splice(0, aQueue.length);
      return aSendBatch(batch, urgent);
    }
    function aEnqueue(name, source, extra) {
      if (!aEnabled) return;
      var props = Object.assign({}, extra || {}, aBaseProps);
      var rec = { id: aUuid(), occurredAt: new Date().toISOString(), event: name, source: source, properties: props };
      if (aQueue.length >= 80) aQueue.shift();
      aQueue.push(rec);
      if (aPreparingUrgent) return;
      if (aMode === 'mock' || aMode === 'playgama' || aMode === 'minigame') {
        void aFlush({ urgent: false });
      } else if (aQueue.length >= 10) {
        void aFlush({ urgent: false });
      } else if (aTimer === null) {
        aTimer = setTimeout(function () { aTimer = null; void aFlush({ urgent: false }); }, 12000);
      }
    }
    function aOnHide() { void aFlush({ urgent: true }); }
    function aOnShow() { if (aEnabled && aActiveSince === null) aActiveSince = Date.now(); }

    sdkEventListeners.add(function (ev) {
      if (!ev || typeof ev !== 'object') return;
      var pl = ev.payload || {};
      if (ev.module === 'core') {
        if (ev.type === 'firstFrameReady') { aRecordUsage('lifecycle', 'firstFrameReady', 'success'); aEnqueue('game_first_frame', 'funnel', { load_ms: Math.max(0, Date.now() - aBootAt) }); }
        else if (ev.type === 'ready') { aRecordUsage('lifecycle', 'ready', 'success'); aEnqueue('game_ready', 'funnel', { ready_ms: Math.max(0, Date.now() - aBootAt) }); }
        else if (ev.type === 'gameplayStart') { aRecordUsage('lifecycle', 'gameplayStart', 'success'); aRoundIndex += 1; aRoundStartAt = Date.now(); aEnqueue('game_round_start', 'funnel', { round_index: aRoundIndex }); }
        else if (ev.type === 'gameplayStop') { aRecordUsage('lifecycle', 'gameplayStop', 'success'); var rd = aRoundStartAt ? Math.max(0, Date.now() - aRoundStartAt) : 0; aRoundStartAt = 0; aEnqueue('game_round_end', 'funnel', { round_index: aRoundIndex, round_duration_ms: rd }); }
        else if (ev.type === 'levelStart' || ev.type === 'levelComplete' || ev.type === 'levelFail' || ev.type === 'levelPause' || ev.type === 'levelResume') {
          var lm = { levelStart: 'level_start', levelComplete: 'level_complete', levelFail: 'level_fail', levelPause: 'level_pause', levelResume: 'level_resume' };
          aRecordUsage('lifecycle', ev.type, 'success');
          aEnqueue(lm[ev.type], 'funnel', pl.level !== undefined ? aSanitizeProps({ level: pl.level }) : {});
        }
        else if (ev.type === 'hostHide') { aOnHide(); }
        else if (ev.type === 'hostShow') { aOnShow(); }
      } else if (ev.module === 'storage') {
        aRecordUsage('storage', ev.type, 'success', { provider: pl.provider, degradedToMemory: pl.provider === 'memory' });
      } else if (ev.module === 'device' || ev.module === 'share' || ev.module === 'ui' || ev.module === 'engagement') {
        aRecordUsage(ev.module, ev.type, 'success', { provider: pl.provider });
      }
    });
    if (bridge.ads && typeof bridge.ads.onEvent === 'function') {
      try {
        bridge.ads.onEvent(function (ae) {
          if (!ae || typeof ae !== 'object') return;
          var place = typeof ae.placement === 'string' && ae.placement.trim() ? ae.placement.trim().slice(0, 64) : 'default';
          var kind = typeof ae.kind === 'string' && ae.kind.trim() ? ae.kind.trim().slice(0, 24) : 'rewarded';
          if (ae.type === 'button_shown') {
            aRecordUsage('ads', 'trackButtonShown', 'success');
            aEnqueue('ad_button_shown', 'funnel', { placement: place, ad_kind: kind });
          } else if (ae.type === 'rewarded' || ae.type === 'completed' || ae.type === 'dismissed' || ae.type === 'unavailable' || ae.type === 'cooldown' || ae.type === 'busy' || ae.type === 'error') {
            var mth = kind === 'interstitial' ? 'showInterstitial' : (kind === 'banner' ? 'showBanner' : 'showRewarded');
            var oc = (ae.type === 'rewarded' || ae.type === 'completed') ? 'success' : (ae.type === 'error' ? 'failure' : ae.type);
            aRecordUsage('ads', mth, oc);
            var rp = { placement: place, ad_kind: kind, status: ae.type, rewarded: ae.type === 'rewarded' || ae.rewarded === true };
            if (typeof ae.code === 'string' && ae.code) rp.error_code = ae.code.slice(0, 48);
            if (bridge.ads && bridge.ads.provider) rp.provider = String(bridge.ads.provider).slice(0, 24);
            aEnqueue('ad_result', 'funnel', rp);
          }
        });
      } catch (_) {}
    }
    if (hasDom && targetHost.document && typeof targetHost.document.addEventListener === 'function') {
      targetHost.document.addEventListener('visibilitychange', function () {
        if (targetHost.document.hidden === true || targetHost.document.visibilityState === 'hidden') aOnHide();
        else aOnShow();
      });
    }
    if (typeof targetHost.addEventListener === 'function') {
      targetHost.addEventListener('pagehide', aOnHide);
      if (aCfg.captureRuntimeErrors) {
        targetHost.addEventListener('error', function (e) {
          if (aRuntimeErrors >= 5) return;
          aRuntimeErrors += 1;
          var t = (e && e.error && e.error.name && /^[A-Za-z0-9_]{1,40}$/.test(String(e.error.name))) ? String(e.error.name) : 'RuntimeError';
          aEnqueue('game_runtime_error', 'sdk_error', { error_type: t, source: 'window_error' });
        });
        targetHost.addEventListener('unhandledrejection', function (e) {
          if (aRuntimeErrors >= 5) return;
          aRuntimeErrors += 1;
          var t = (e && e.reason && e.reason.name && /^[A-Za-z0-9_]{1,40}$/.test(String(e.reason.name))) ? String(e.reason.name) : 'RuntimeError';
          aEnqueue('game_runtime_error', 'sdk_error', { error_type: t, source: 'unhandled_rejection' });
        });
      }
    }
    aEnqueue('game_boot', 'funnel', {});
    aEnqueue('game_session_start', 'funnel', {});

    var analyticsApi = {
      get provider() { return aMode; },
      track: function (eventName, properties) {
        try {
          if (!aEnabled || typeof eventName !== 'string') return;
          var clean = eventName.trim();
          if (!A_EVENT_RE.test(clean) || clean.indexOf('sdk_') === 0 || clean.indexOf('__') === 0) return;
          aEnqueue(clean, 'custom', aSanitizeProps(properties));
        } catch (_) {}
      },
      trackFunnel: function (funnelName, stepIndex, stepNameOrProps, maybeProps) {
        try {
          if (!aEnabled || typeof funnelName !== 'string') return;
          var cleanFunnel = funnelName.trim();
          if (!A_EVENT_RE.test(cleanFunnel) || cleanFunnel.indexOf('sdk_') === 0 || cleanFunnel.indexOf('__') === 0) return;
          if (typeof stepIndex !== 'number' || !Number.isFinite(stepIndex) || Math.floor(stepIndex) !== stepIndex || stepIndex < 1 || stepIndex > 100) return;
          var cleanStepName = '';
          var rawProps = maybeProps;
          if (typeof stepNameOrProps === 'string') {
            cleanStepName = stepNameOrProps.replace(/[\\u0000-\\u001f\\u007f]+/g, '').trim().slice(0, 48);
          } else if (stepNameOrProps && typeof stepNameOrProps === 'object' && !Array.isArray(stepNameOrProps) && rawProps === undefined) {
            rawProps = stepNameOrProps;
          }
          var fp = aSanitizeProps(rawProps, 12);
          fp.funnel_name = cleanFunnel;
          fp.step_index = stepIndex;
          if (cleanStepName) fp.step_name = cleanStepName;
          aEnqueue('funnel_step', 'funnel', fp);
        } catch (_) {}
      },
      flush: function (opts) { return aFlush(opts); },
      setEnabled: function (next) {
        var nextEnabled = Boolean(next);
        if (nextEnabled === aEnabled) return;
        aEnabled = nextEnabled;
        if (!aEnabled) {
          if (aTimer !== null) { clearTimeout(aTimer); aTimer = null; }
          aQueue.length = 0;
          aDeltaUsage = Object.create(null);
          aDeltaTotal = 0;
          aDeltaErrors = 0;
          aDeltaUnavailable = 0;
          aPendingPlayMs = 0;
          aActiveSince = null;
        } else {
          aActiveSince = Date.now();
        }
      },
      isEnabled: function () { return aEnabled; },
      recordApiUsage: aRecordUsage
    };
    if (aMode === 'mock' && aCfg.exposeTestHook) {
      targetHost.__OM_ANALYTICS_TEST__ = {
        getEvents: function () {
          return aMockEvents.concat(aQueue).map(function (item) {
            return Object.assign({}, item, { properties: Object.assign({}, item.properties) });
          });
        },
        getSdkSummary: function () {
          var methods = {};
          var ks = Object.keys(aCumUsage);
          for (var i = 0; i < ks.length; i += 1) methods[ks[i]] = Object.assign({}, aCumUsage[ks[i]]);
          return { methods: methods, totalCalls: aCumTotal, errorCalls: aCumErrors, degradedStorage: aDegradedStorage };
        },
        reset: function () {
          aMockEvents.length = 0;
          aQueue.length = 0;
          aDeltaUsage = Object.create(null);
          aCumUsage = Object.create(null);
          aDeltaTotal = 0; aDeltaErrors = 0; aDeltaUnavailable = 0;
          aCumTotal = 0; aCumErrors = 0;
          aPendingPlayMs = 0; aActiveSince = Date.now();
          aSummarySeq = 0; aSessionSeq = 0; aRoundIndex = 0; aRoundStartAt = 0; aRuntimeErrors = 0;
        }
      };
    }

    var KNOWN_MODULES = ['ads', 'storage', 'device', 'share', 'ui', 'engagement', 'analytics'];
    function hasInstalledModule(name) {
      return typeof name === 'string'
        && KNOWN_MODULES.indexOf(name) !== -1
        && Boolean(bridge[name] && typeof bridge[name] === 'object');
    }
    if (!preserveExisting || !bridge.sdkVersion) bridge.sdkVersion = '0.1.0';
    if (!preserveExisting || !bridge.env) bridge.env = Object.freeze({ mode: 'production', host: hostPlatform, hasDom: hasDom });
    if (!preserveExisting || !Object.getOwnPropertyDescriptor(bridge, 'capabilities')) {
      Object.defineProperty(bridge, 'capabilities', {
        configurable: true,
        enumerable: true,
        get: function () {
          var installed = [];
          for (var ci = 0; ci < KNOWN_MODULES.length; ci += 1) {
            if (hasInstalledModule(KNOWN_MODULES[ci])) installed.push(KNOWN_MODULES[ci]);
          }
          return Object.freeze(installed);
        }
      });
    }
    if (!preserveExisting || typeof bridge.has !== 'function') bridge.has = hasInstalledModule;
    if (!preserveExisting || typeof bridge.onEvent !== 'function') {
      bridge.onEvent = function (fn) {
        if (typeof fn !== 'function') return function () {};
        sdkEventListeners.add(fn);
        return function () { sdkEventListeners.delete(fn); };
      };
    }
    if (!preserveExisting || typeof bridge.setPauseHandler !== 'function') {
      bridge.setPauseHandler = function (handler) {
        sdkPauseHandler = handler && typeof handler === 'object'
          ? {
              onPause: typeof handler.onPause === 'function' ? handler.onPause : undefined,
              onResume: typeof handler.onResume === 'function' ? handler.onResume : undefined
            }
          : null;
        if (bridge.ads && typeof bridge.ads.setPauseHandler === 'function') {
          bridge.ads.setPauseHandler(sdkPauseHandler);
        }
      };
    }
    if (!preserveExisting || !(bridge.lifecycle && typeof bridge.lifecycle === 'object')) bridge.lifecycle = lifecycleApi;
    if (!preserveExisting || !(bridge.storage && typeof bridge.storage === 'object')) bridge.storage = storageApi;
    if (!preserveExisting || !(bridge.device && typeof bridge.device === 'object')) bridge.device = deviceApi;
    if (!preserveExisting || !(bridge.share && typeof bridge.share === 'object')) bridge.share = shareApi;
    if (!preserveExisting || !(bridge.ui && typeof bridge.ui === 'object')) bridge.ui = uiApi;
    if (!preserveExisting || !(bridge.engagement && typeof bridge.engagement === 'object')) bridge.engagement = engagementApi;
    if (!preserveExisting || !(bridge.analytics && typeof bridge.analytics === 'object')) bridge.analytics = analyticsApi;
    ${buildInstallSdkGlobalsSnippet('targetHost', 'bridge')}
  })(root);
`;
}
