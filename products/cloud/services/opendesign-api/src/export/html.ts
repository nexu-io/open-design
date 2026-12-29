import { posix } from 'node:path';
import type { ManifestFileEntry } from '../db/types.js';

const mimeTypes: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', ico: 'image/x-icon',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', ogg: 'audio/ogg',
  wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac',
};

async function replaceAsync(text: string, pattern: RegExp, replace: (m: RegExpExecArray) => Promise<string>) {
  let output = '';
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    output += text.slice(start, match.index) + await replace(match);
    start = match.index + match[0].length;
  }
  return output + text.slice(start);
}

function attribute(tag: string, key: string) {
  for (const m of tag.matchAll(/\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    if (m[1]!.toLowerCase() !== key) continue;
    const value = m[2] ?? m[3] ?? m[4]!;
    const change = (replacement: string) =>
      tag.slice(0, m.index) + replacement + tag.slice(m.index + m[0].length);
    return { value, change };
  }
}

function hasAttribute(tag: string, key: string): boolean {
  const rest = tag.replace(/^<[^\s/>]+/, '').replace(/\/?>$/, '');
  for (const m of rest.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/g)) {
    if (m[1]!.toLowerCase() === key) return true;
  }
  return false;
}

function insertBeforeLastBodyClose(html: string, insertion: string): string {
  let lastMatch: RegExpExecArray | null = null;
  const re = /<\/body\s*>/gi;
  for (let m; (m = re.exec(html)); ) lastMatch = m;
  if (lastMatch && lastMatch.index !== undefined) {
    return `${html.slice(0, lastMatch.index)}${insertion}${html.slice(lastMatch.index)}`;
  }
  return `${html}${insertion}`;
}

export async function inlineHtml(
  entry: string,
  files: ReadonlyMap<string, ManifestFileEntry>,
  read: (path: string) => Promise<Buffer>,
) {
  function resolve(base: string, url: string) {
    const raw = url.trim().split(/[?#]/, 1)[0];
    if (!raw || /^(?:\/|[a-z][a-z0-9+.-]*:)/i.test(raw)) return;
    let relative: string;
    try { relative = decodeURIComponent(raw); } catch { return; }
    if (/^\/|\\/.test(relative)) return;
    const path = posix.join(posix.dirname(base), relative);
    if (!path.startsWith('../')) return files.get(path);
  }

  function resolveModule(base: string, url: string) {
    const raw = url.trim().split(/[?#]/, 1)[0];
    if (!raw || !/\.(?:m?js)$/i.test(raw)) return;
    if (raw.startsWith('/')) {
      const stripped = raw.replace(/^\/+/, '');
      if (!stripped || stripped.split('/').some(seg => !seg || seg === '.' || seg === '..')) return;
      return files.get(stripped);
    }
    return resolve(base, raw);
  }

  const LOCAL_MODULE_PREFIX = '@od-local/';
  const moduleImportRe =
    /\/\/[^\n]*|\/\*[\s\S]*?\*\/|(\bfrom\s*)(['"])((?:\.\.?\/|\/)[^'"\r\n]+\.m?js(?:[?#][^'"\r\n]*)?)\2|(\bimport\s*\(\s*)(['"])((?:\.\.?\/|\/)[^'"\r\n]+\.m?js(?:[?#][^'"\r\n]*)?)\5|(\bimport\s*)(['"])((?:\.\.?\/|\/)[^'"\r\n]+\.m?js(?:[?#][^'"\r\n]*)?)\8/g;
  const neededModules = new Set<string>();
  const importAliases: Record<string, string> = {};
  const externalImports: Record<string, string> = {};
  let hasRewrittenImportMap = false;

  function rewriteModuleSpecifiers(code: string, owner: string): string {
    if (!/\b(?:import|from)\b/.test(code)) return code;
    moduleImportRe.lastIndex = 0;
    return code.replace(
      moduleImportRe,
      (full, fromPfx, fromQ, fromSpec, dynPfx, dynQ, dynSpec, barePfx, bareQ, bareSpec) => {
        const pfx = fromPfx ?? dynPfx ?? barePfx;
        const q = fromQ ?? dynQ ?? bareQ;
        const spec = fromSpec ?? dynSpec ?? bareSpec;
        if (!spec) return full;
        const target = resolveModule(owner, spec);
        if (!target) return full;
        neededModules.add(target.path);
        return `${pfx}${q}${LOCAL_MODULE_PREFIX}${target.path}${q}`;
      },
    );
  }

  const assets = new Map<string, string>();
  async function dataUri(base: string, url: string) {
    const file = resolve(base, url);
    if (!file) return;
    let uri = assets.get(file.path);
    if (!uri) {
      const type = file.contentType?.split(';')[0];
      const mime = type && /^[\w.+-]+\/[\w.+-]+$/.test(type) && type !== 'application/octet-stream'
        ? type : mimeTypes[posix.extname(file.path).slice(1).toLowerCase()] ?? 'application/octet-stream';
      uri = 'data:' + mime + ';base64,' + (await read(file.path)).toString('base64');
      assets.set(file.path, uri);
    }
    const fragment = url.match(/#[\w.-]+$/)?.[0] ?? '';
    return uri + fragment;
  }

  const styles = new Map<string, string>();
  const active = new Set<string>();
  async function stylesheet(path: string): Promise<string> {
    if (active.has(path)) return ''; // Ignore cyclic @imports as browsers do.
    const cached = styles.get(path);
    if (cached !== undefined) return cached;
    active.add(path);
    const style = await css((await read(path)).toString('utf8'), path);
    active.delete(path);
    styles.set(path, style);
    return style;
  }

  async function css(text: string, base: string): Promise<string> {
    // Keep quoted CSS content and comments opaque. Imported stylesheets have
    // their own URL base, including when an import carries a media condition.
    const tokens = /\/\*[\s\S]*?\*\/|(@import\s+)(?:"([^"]*)"|'([^']*)')|(@import\s+)?\burl\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gi;
    return replaceAsync(text, tokens, async m => {
      const url = m[2] ?? m[3] ?? m[5] ?? m[6] ?? m[7];
      if (url === undefined) return m[0];
      if (m[1] || m[4]) {
        const file = resolve(base, url);
        if (!file) return m[0];
        const nested = await stylesheet(file.path);
        return '@import url("data:text/css;base64,' + Buffer.from(nested).toString('base64') + '")';
      }
      const uri = await dataUri(base, url);
      return uri ? 'url("' + uri + '")' : m[0];
    });
  }

  // Consume raw-text elements as units so markup in a script or comment stays inert.
  const tags = /<!--[\s\S]*?-->|(<([a-z][\w:-]*)\b(?:[^"'<>]|"[^"]*"|'[^']*')*>)/gi;
  const html = (await read(entry)).toString('utf8');
  const scriptBodies: string[] = [];
  const deferredScripts: string[] = [];
  let output = '';
  let start = 0;
  for (let match; (match = tags.exec(html)); ) {
    output += html.slice(start, match.index);
    start = tags.lastIndex;
    const tag = match[0];
    const name = match[2]?.toLowerCase();
    if (name === 'script' || name === 'style' || name === 'textarea' || name === 'title') {
      const closing = new RegExp('</' + name + '\\s*>', 'gi');
      closing.lastIndex = start;
      const end = closing.exec(html);
      if (!end) return output + html.slice(match.index);
      const body = html.slice(start, end.index);
      start = tags.lastIndex = closing.lastIndex;
      const src = name === 'script' && attribute(tag, 'src');
      const scriptType = name === 'script' ? attribute(tag, 'type')?.value.trim().toLowerCase() : undefined;
      const file = src && resolve(entry, src.value);
      if (src && file) {
        const rawJs = (await read(file.path)).toString('utf8');
        scriptBodies.push(rawJs);
        const rewrittenJs = scriptType === 'module' ? rewriteModuleSpecifiers(rawJs, file.path) : rawJs;
        const js = rewrittenJs.replace(/<\/script/gi, s => '<\\/' + s.slice(2));
        const isDeferredClassic = scriptType !== 'module' && hasAttribute(tag, 'defer');
        if (isDeferredClassic) {
          deferredScripts.push(
            src.change(' data-inlined="' + src.value.replaceAll('"', '&quot;') + '" data-od-deferred="1"') + js + end[0],
          );
        } else {
          output += src.change(' data-inlined="' + src.value.replaceAll('"', '&quot;') + '"') + js + end[0];
        }
      } else if (name === 'script' && !src && scriptType === 'importmap') {
        let stripped = false;
        try {
          const parsed = JSON.parse(body) as { imports?: Record<string, unknown> };
          if (parsed && typeof parsed.imports === 'object' && parsed.imports) {
            let matchedLocal = false;
            for (const [spec, targetUrl] of Object.entries(parsed.imports)) {
              if (typeof targetUrl !== 'string') continue;
              const target = resolveModule(entry, targetUrl);
              if (target) {
                matchedLocal = true;
                neededModules.add(target.path);
                importAliases[spec] = `${LOCAL_MODULE_PREFIX}${target.path}`;
              } else {
                externalImports[spec] = targetUrl;
              }
            }
            if (matchedLocal) {
              hasRewrittenImportMap = true;
              stripped = true;
            }
          }
        } catch {
          // Preserve malformed author importmap verbatim.
        }
        if (!stripped) output += tag + body + end[0];
      } else if (name === 'script' && !src && scriptType === 'module') {
        scriptBodies.push(body);
        const rewrittenJs = rewriteModuleSpecifiers(body, entry).replace(/<\/script/gi, s => '<\\/' + s.slice(2));
        output += tag + rewrittenJs + end[0];
      } else {
        if (name === 'script' && body) scriptBodies.push(body);
        output += tag + (name === 'style' ? await css(body, entry) : body) + end[0];
      }
      continue;
    }

    const rel = name === 'link' ? attribute(tag, 'rel')?.value.toLowerCase().split(/\s+/) : undefined;
    if (rel?.includes('stylesheet')) {
      const href = attribute(tag, 'href');
      const file = href && resolve(entry, href.value);
      if (file && href) {
        const style = await stylesheet(file.path);
        output += '<style data-inlined="' + href.value.replaceAll('"', '&quot;') + '">' +
          style.replace(/<\/style/gi, '<\\/style') + '</style>';
        continue;
      }
    }
    if (rel?.some(token => token === 'preload' || token === 'prefetch' || token === 'modulepreload')) {
      const href = attribute(tag, 'href');
      if (href && resolve(entry, href.value)) {
        // Local project assets are already inlined into the standalone HTML; drop local preload hints
        // so strict offline CSP (`img-src data: blob:`) never fires violations or duplicates base64 bytes.
        continue;
      }
    }
    let nextTag = tag;
    const urlKeys: string[] = [];
    if (name === 'img' || name === 'source' || name === 'audio') {
      urlKeys.push('src');
    } else if (name === 'video') {
      urlKeys.push('src', 'poster');
    } else if (name === 'image') {
      if (attribute(nextTag, 'href')) urlKeys.push('href');
      if (attribute(nextTag, 'xlink:href')) urlKeys.push('xlink:href');
    } else if (rel?.some(token => token === 'icon' || token.endsWith('-icon'))) {
      urlKeys.push('href');
    }
    for (const key of urlKeys) {
      const attr = attribute(nextTag, key);
      const uri = attr && await dataUri(entry, attr.value);
      if (attr && uri) {
        nextTag = attr.change(' ' + key + '="' + uri + '"');
      }
    }
    if (name === 'img' || name === 'source') {
      const srcset = attribute(nextTag, 'srcset');
      if (srcset && srcset.value.trim()) {
        const parts = srcset.value.split(',');
        let changed = false;
        const rewritten: string[] = [];
        for (const candidate of parts) {
          const trimmed = candidate.trim();
          if (!trimmed) {
            rewritten.push(candidate);
            continue;
          }
          const [rawUrl = '', ...descriptors] = trimmed.split(/\s+/);
          const resolvedUri = await dataUri(entry, rawUrl);
          if (resolvedUri) {
            changed = true;
            rewritten.push([resolvedUri, ...descriptors].join(' '));
          } else {
            rewritten.push(candidate);
          }
        }
        if (changed) {
          nextTag = srcset.change(' srcset="' + rewritten.join(', ').replaceAll('"', '&quot;') + '"');
        }
      }
    }
    const inlineStyle = attribute(nextTag, 'style');
    if (inlineStyle && /\burl\s*\(/i.test(inlineStyle.value)) {
      const rewrittenStyle = await css(inlineStyle.value, entry);
      if (rewrittenStyle !== inlineStyle.value) {
        nextTag = inlineStyle.change(' style="' + rewrittenStyle.replaceAll('"', '&quot;') + '"');
      }
    }
    output += nextTag;
  }
  let finalOutput = output + html.slice(start);
  if (deferredScripts.length > 0) {
    // Inline <script> ignores the `defer` attribute per HTML5, so hoist inlined classic deferred
    // scripts in document order to right before </body> so the DOM is parsed before they execute.
    finalOutput = insertBeforeLastBodyClose(finalOutput, deferredScripts.join('\n'));
  }
  let headInjections = '';

  // Bundle any project-local ES modules referenced via relative imports or author importmap.
  if (neededModules.size > 0 || hasRewrittenImportMap) {
    const queue = [...neededModules];
    const bundledModules: Record<string, string> = {};
    const visited = new Set<string>();
    while (queue.length) {
      const modPath = queue.shift()!;
      if (visited.has(modPath)) continue;
      visited.add(modPath);
      const entryFile = files.get(modPath);
      if (!entryFile) continue;
      const buf = await read(modPath);
      if (buf.byteLength > 8 * 1024 * 1024) continue;
      const beforeSize = neededModules.size;
      const rewritten = rewriteModuleSpecifiers(buf.toString('utf8'), modPath);
      scriptBodies.push(rewritten);
      bundledModules[`${LOCAL_MODULE_PREFIX}${modPath}`] = rewritten;
      if (neededModules.size > beforeSize) {
        for (const dep of neededModules) {
          if (!visited.has(dep)) queue.push(dep);
        }
      }
    }
    if (Object.keys(bundledModules).length > 0 || hasRewrittenImportMap) {
      const safeModPayload = JSON.stringify({
        modules: bundledModules,
        aliases: importAliases,
        passthrough: externalImports,
      })
        .replace(/</g, '\\u003c')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
      headInjections += `<script data-od-inlined-module-map="1">(function(){var cfg=${safeModPayload};var imp={};for(var p in cfg.passthrough){if(Object.prototype.hasOwnProperty.call(cfg.passthrough,p))imp[p]=cfg.passthrough[p];}for(var k in cfg.modules){if(Object.prototype.hasOwnProperty.call(cfg.modules,k)){imp[k]=URL.createObjectURL(new Blob([cfg.modules[k]],{type:'text/javascript'}));}}for(var a in cfg.aliases){if(Object.prototype.hasOwnProperty.call(cfg.aliases,a)&&imp[cfg.aliases[a]]){imp[a]=imp[cfg.aliases[a]];}}var s=document.createElement('script');s.type='importmap';s.textContent=JSON.stringify({imports:imp});(document.head||document.documentElement).appendChild(s);})();</script>`;
    }
  }

  if (/<script\b/i.test(finalOutput)) {
    const dataMimeTypes: Record<string, string> = {
      json: 'application/json; charset=utf-8',
      csv: 'text/csv; charset=utf-8',
      tsv: 'text/tab-separated-values; charset=utf-8',
    };
    const inlinedData: Record<string, { t: string; c: string }> = {};
    for (const file of files.values()) {
      const ext = posix.extname(file.path).slice(1).toLowerCase();
      const mime = dataMimeTypes[ext];
      if (!mime) continue;
      const baseName = posix.basename(file.path);
      if (!finalOutput.includes(baseName) && !finalOutput.includes(file.path)) continue;
      const buf = await read(file.path);
      if (buf.byteLength > 4 * 1024 * 1024) continue;
      inlinedData[file.path.replace(/^\/+/, '')] = { t: buf.toString('utf8'), c: mime };
    }
    if (Object.keys(inlinedData).length) {
      const baseDir = entry.includes('/') ? entry.slice(0, entry.lastIndexOf('/') + 1) : '';
      const safePayload = JSON.stringify({ baseDir, entries: inlinedData })
        .replace(/</g, '\\u003c')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
      headInjections += `<script data-od-inlined-data="1">(function(){var cfg=${safePayload};var map=Object.create(null);for(var k in cfg.entries){if(Object.prototype.hasOwnProperty.call(cfg.entries,k))map[k]=cfg.entries[k];}function norm(raw){if(typeof raw!=='string')return null;var s=raw.trim();if(!s)return null;if(/^(?:data:|blob:|javascript:|mailto:|#)/i.test(s))return null;if(/^[a-z][a-z0-9+.-]*:/i.test(s)){try{var u=new URL(s);if(u.protocol==='http:'||u.protocol==='https:')return null;s=u.pathname;}catch(e){return null;}}var p=s.split(/[?#]/,1)[0];try{p=decodeURIComponent(p);}catch(e){}p=p.replace(/\\\\/g,'/');var rooted=p.charAt(0)==='/';var parts=(rooted?p.slice(1):(cfg.baseDir+p)).split('/');var out=[];for(var i=0;i<parts.length;i++){var seg=parts[i];if(!seg||seg==='.')continue;if(seg==='..'){if(!out.length)return null;out.pop();}else out.push(seg);}var key=out.join('/');return map[key]?key:null;}var origFetch=typeof window.fetch==='function'?window.fetch.bind(window):null;if(origFetch){window.fetch=function(input,init){var url=typeof input==='string'?input:(input&&typeof input.url==='string'?input.url:(input&&typeof input.href==='string'?input.href:''));var hit=norm(url);if(hit){var rec=map[hit];return Promise.resolve(new Response(rec.t,{status:200,statusText:'OK',headers:{'Content-Type':rec.c}}));}return origFetch(input,init);};}if(typeof XMLHttpRequest==='function'){var X=XMLHttpRequest.prototype;var oOpen=X.open;var oSend=X.send;X.open=function(m,u){this.__odHit=norm(typeof u==='string'?u:String(u||''));return oOpen.apply(this,arguments);};X.send=function(){if(this.__odHit){var rec=map[this.__odHit];var self=this;var deliver=function(){try{Object.defineProperty(self,'readyState',{configurable:true,value:4});Object.defineProperty(self,'status',{configurable:true,value:200});Object.defineProperty(self,'statusText',{configurable:true,value:'OK'});Object.defineProperty(self,'responseText',{configurable:true,value:rec.t});Object.defineProperty(self,'response',{configurable:true,value:self.responseType==='json'?JSON.parse(rec.t):rec.t});}catch(e){}if(typeof self.onreadystatechange==='function')self.onreadystatechange();if(typeof self.onload==='function')self.onload();self.dispatchEvent(new Event('load'));self.dispatchEvent(new Event('loadend'));};Promise.resolve().then(deliver);return;}return oSend.apply(this,arguments);};}})();</script>`;
    }

    // Inline project image/SVG/media assets referenced dynamically from JavaScript (e.g. img.src or innerHTML).
    const allScriptText = scriptBodies.join('\n');
    if (allScriptText) {
      const jsAssetExts = new Set(['svg', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'ico', 'jfif', 'mp3', 'wav', 'ogg', 'mp4', 'webm']);
      const inlinedAssets: Record<string, string> = {};
      let totalAssetBytes = 0;
      const MAX_SINGLE_JS_ASSET_BYTES = 4 * 1024 * 1024;
      const MAX_TOTAL_JS_ASSET_BYTES = 16 * 1024 * 1024;
      for (const file of files.values()) {
        const ext = posix.extname(file.path).slice(1).toLowerCase();
        if (!jsAssetExts.has(ext)) continue;
        if (typeof file.sizeBytes === 'number' && file.sizeBytes > MAX_SINGLE_JS_ASSET_BYTES) continue;
        const baseName = posix.basename(file.path);
        if (!allScriptText.includes(baseName) && !allScriptText.includes(file.path)) continue;
        const estBytes = typeof file.sizeBytes === 'number' ? file.sizeBytes : 0;
        if (totalAssetBytes + estBytes > MAX_TOTAL_JS_ASSET_BYTES) continue;
        const uri = await dataUri(entry, file.path);
        if (!uri) continue;
        totalAssetBytes += estBytes || Math.ceil(uri.length * 0.75);
        inlinedAssets[file.path.replace(/^\/+/, '')] = uri;
      }
      if (Object.keys(inlinedAssets).length) {
        const baseDir = entry.includes('/') ? entry.slice(0, entry.lastIndexOf('/') + 1) : '';
        const safeAssetPayload = JSON.stringify({ baseDir, entries: inlinedAssets })
          .replace(/</g, '\\u003c')
          .replace(/\u2028/g, '\\u2028')
          .replace(/\u2029/g, '\\u2029');
        headInjections += buildExportRuntimeAssetMapScript(safeAssetPayload);
      }
    }
  }

  if (!headInjections && !looksLikeFixedDimensionDeck(finalOutput)) return finalOutput;
  let resultHtml = finalOutput;
  if (headInjections) {
    const headOpen = resultHtml.match(/<head\b[^>]*>/i);
    if (headOpen && headOpen.index !== undefined) {
      const idx = headOpen.index + headOpen[0].length;
      resultHtml = resultHtml.slice(0, idx) + headInjections + resultHtml.slice(idx);
    } else {
      const firstScript = resultHtml.match(/<script\b/i);
      if (firstScript && firstScript.index !== undefined) {
        resultHtml = resultHtml.slice(0, firstScript.index) + headInjections + resultHtml.slice(firstScript.index);
      } else {
        resultHtml = headInjections + resultHtml;
      }
    }
  }
  if (looksLikeFixedDimensionDeck(resultHtml)) {
    resultHtml = insertBeforeLastBodyClose(resultHtml, EXPORT_FIXED_DECK_STAGE_FIT_SCRIPT);
  }
  return resultHtml;
}

const EXPORT_FIXED_DECK_STAGE_FIT_SCRIPT = `<script data-od-export-stage-fit="1">(function(){function fit(){var vw=window.innerWidth||0,vh=window.innerHeight||0;if(vw<=0||vh<=0)return;var cands=document.querySelectorAll('#stage,.stage,.deck-stage,.slide-stage,#deck,.deck,#poster,.poster,.poster-stage,#artboard,.artboard,.canvas-stage');var bOv=document.body?getComputedStyle(document.body).overflowY:'';var hOv=document.documentElement?getComputedStyle(document.documentElement).overflowY:'';var nonScroll=(bOv==='hidden'||hOv==='hidden');for(var i=0;i<cands.length;i++){var el=cands[i];var sw=el.offsetWidth||0,sh=el.offsetHeight||0;if(sw<600||sh<500)continue;var ratio=sw/sh;var isDeck=sw>=1000&&sh>=500&&ratio>=1.3&&ratio<=2.2&&el.querySelectorAll('.slide,[data-slide],section').length>=2;var isPoster=!isDeck&&nonScroll&&sw>=600&&sh>=600&&ratio>=0.35&&ratio<=2.5;if(!isDeck&&!isPoster)continue;if(sw<=vw*1.02&&sh<=vh*1.02)continue;var r=el.getBoundingClientRect();var cx=(r.left+r.right)/2;var cy=(r.top+r.bottom)/2;var bad=r.left<-8||r.right>vw+8||r.top<-8||r.bottom>vh+8||Math.abs(cx-vw/2)>24||Math.abs(cy-vh/2)>24;if(bad){var pad=isDeck?1:0.96;var sc=Math.min((vw*pad)/sw,(vh*pad)/sh);el.style.position='fixed';el.style.left='50%';el.style.top='50%';el.style.margin='0';el.style.transformOrigin='center center';el.style.transform='translate(-50%,-50%) scale('+sc+')';}}}function schedule(){fit();requestAnimationFrame(fit);setTimeout(fit,80);}if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',schedule);}else{schedule();}window.addEventListener('load',schedule);window.addEventListener('resize',schedule);})();</script>`;

function buildExportRuntimeAssetMapScript(safeAssetPayload: string): string {
  return `<script data-od-inlined-asset-map="1">(function(){var cfg=${safeAssetPayload};var map=Object.create(null);for(var k in cfg.entries){if(Object.prototype.hasOwnProperty.call(cfg.entries,k))map[k]=cfg.entries[k];}function resolve(raw){if(typeof raw!=='string')return null;var s=raw.trim();if(!s||/^(?:data:|blob:|javascript:|mailto:|#)/i.test(s))return null;if(/^[a-z][a-z0-9+.-]*:/i.test(s)){try{var u=new URL(s);if(u.protocol==='http:'||u.protocol==='https:')return null;s=u.pathname;}catch(e){return null;}}var p=s.split(/[?#]/,1)[0];try{p=decodeURIComponent(p);}catch(e){}p=p.replace(/\\\\/g,'/');var rooted=p.charAt(0)==='/';var parts=(rooted?p.slice(1):(cfg.baseDir+p)).split('/');var out=[];for(var i=0;i<parts.length;i++){var seg=parts[i];if(!seg||seg==='.')continue;if(seg==='..'){if(!out.length)return null;out.pop();}else out.push(seg);}var key=out.join('/');return map[key]||null;}function rewriteHtml(html){if(typeof html!=='string'||html.indexOf('=')===-1)return html;return html.replace(/(\\b(?:src|poster|href|xlink:href)\\s*=\\s*)(["'])([^"']+)\\2/gi,function(all,pre,q,val){var hit=resolve(val);return hit?pre+q+hit+q:all;});}function rewriteCssUrl(val){if(typeof val!=='string'||val.indexOf('url(')===-1)return val;return val.replace(/url\\(\\s*(["']?)([^"')]+)\\1\\s*\\)/gi,function(all,q,raw){var hit=resolve(raw);return hit?'url("'+hit+'")':all;});}function patchProp(proto,prop,fn){if(!proto)return;var d=Object.getOwnPropertyDescriptor(proto,prop);if(!d||typeof d.set!=='function'||!d.configurable)return;Object.defineProperty(proto,prop,{configurable:true,enumerable:d.enumerable,get:d.get,set:function(v){return d.set.call(this,fn(v));}});}function patchUrlProp(proto,prop){patchProp(proto,prop,function(v){var hit=resolve(v);return hit!==null?hit:v;});}if(typeof HTMLImageElement==='function')patchUrlProp(HTMLImageElement.prototype,'src');if(typeof HTMLSourceElement==='function')patchUrlProp(HTMLSourceElement.prototype,'src');if(typeof HTMLMediaElement==='function')patchUrlProp(HTMLMediaElement.prototype,'src');if(typeof HTMLVideoElement==='function')patchUrlProp(HTMLVideoElement.prototype,'poster');if(typeof Element==='function'){var origSetAttr=Element.prototype.setAttribute;if(typeof origSetAttr==='function'){Element.prototype.setAttribute=function(name,value){var n=typeof name==='string'?name.toLowerCase():'';if(n==='src'||n==='poster'||n==='href'||n==='xlink:href'){var hit=resolve(String(value));if(hit!==null)return origSetAttr.call(this,name,hit);}return origSetAttr.call(this,name,value);};}patchProp(Element.prototype,'innerHTML',rewriteHtml);patchProp(Element.prototype,'outerHTML',rewriteHtml);var origAdj=Element.prototype.insertAdjacentHTML;if(typeof origAdj==='function'){Element.prototype.insertAdjacentHTML=function(pos,html){return origAdj.call(this,pos,rewriteHtml(html));};}}if(typeof CSSStyleDeclaration==='function'){var origSetProp=CSSStyleDeclaration.prototype.setProperty;if(typeof origSetProp==='function'){CSSStyleDeclaration.prototype.setProperty=function(prop,value,prio){if(typeof value==='string'&&value.indexOf('url(')!==-1){return origSetProp.call(this,prop,rewriteCssUrl(value),prio);}return origSetProp.call(this,prop,value,prio);};}patchProp(CSSStyleDeclaration.prototype,'backgroundImage',rewriteCssUrl);patchProp(CSSStyleDeclaration.prototype,'background',rewriteCssUrl);}})();</script>`;
}

function looksLikeFixedDimensionDeck(html: string): boolean {
  const isDeck = /(?:id|class)\s*=\s*["'][^"']*\b(?:stage|deck-stage|slide-stage|deck)\b/i.test(html)
    && /\b(?:1920|1280)\s*px\b/i.test(html);
  if (isDeck) return true;
  return /(?:id|class)\s*=\s*["'][^"']*\b(?:stage|poster|poster-stage|artboard|canvas-stage)\b/i.test(html)
    && /overflow\s*:\s*hidden/i.test(html)
    && /\bwidth\s*:\s*(?:7\d{2}|8\d{2}|9\d{2}|1\d{3}|2\d{3})\s*px\b/i.test(html)
    && /\bheight\s*:\s*(?:7\d{2}|8\d{2}|9\d{2}|1\d{3}|2\d{3})\s*px\b/i.test(html);
}
