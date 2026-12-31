/**
 * Shared read-only Design Studio catalogue HTTP handler and preview header/guard helpers.
 * Used by both the desktop service (`design-projects.ts`) and the Cloud API (`src/entrypoints/api.ts`)
 * so bundled starter templates, design systems, and skills serve identically without auth or disk writes.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { DESIGN_MEDIA_TYPES } from './design-asset-import.ts';
import { designCatalog } from './design-catalog.ts';
import { designSkillCoverSvg } from './design-skill-cover.ts';

export const DESIGN_MIME_BY_EXT: Readonly<Record<string, string>> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  cjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
  md: 'text/markdown; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  wasm: 'application/wasm',
  pdf: 'application/pdf',
  ...DESIGN_MEDIA_TYPES,
};

export function designMimeFor(filePath: string): string {
  return DESIGN_MIME_BY_EXT[path.extname(filePath).slice(1).toLowerCase()] ?? 'application/octet-stream';
}

const SANDBOXED_XML_PREVIEW_MIMES = new Set([
  'image/svg+xml',
  'application/xml',
  'text/xml',
  'application/xhtml+xml',
]);

export const DESIGN_XML_PREVIEW_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'";

function normalizeMediaType(mime: string): string {
  return mime.split(';', 1)[0].trim().toLowerCase();
}

export function isSandboxedXmlPreviewMime(mime: string): boolean {
  return SANDBOXED_XML_PREVIEW_MIMES.has(normalizeMediaType(mime));
}

export function designIsolatedSnapshotCsp(mime: string, origin: string, allowLocalFrames?: boolean): string | undefined {
  const mediaType = normalizeMediaType(mime);
  if (mediaType === 'text/html') {
    return [
      'sandbox allow-scripts',
      "default-src 'none'",
      ...(allowLocalFrames ? [`frame-src ${origin}`] : []),
      `script-src ${origin} 'unsafe-inline'`,
      `style-src ${origin} 'unsafe-inline'`,
      `img-src ${origin} data: blob:`,
      `font-src ${origin} data:`,
      `media-src ${origin} data: blob:`,
      `connect-src ${origin}`,
      "form-action 'none'",
      "base-uri 'none'",
    ].join('; ');
  }
  return SANDBOXED_XML_PREVIEW_MIMES.has(mediaType) ? DESIGN_XML_PREVIEW_CSP : undefined;
}

/** Response headers of a project or template file served for preview: HTML and SVG/XML run sandboxed with an opaque origin. */
export function designPreviewHeaders(mime: string, cacheControl: string): Record<string, string> {
  const mediaType = normalizeMediaType(mime);
  const csp = mediaType === 'text/html'
    ? 'sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads'
    : SANDBOXED_XML_PREVIEW_MIMES.has(mediaType)
      ? DESIGN_XML_PREVIEW_CSP
      : undefined;
  return {
    // Sandboxed preview frames run without allow-same-origin (origin 'null'), so relative fetches need ACAO.
    'Access-Control-Allow-Origin': '*',
    'Content-Type': mime,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    ...(csp ? { 'Content-Security-Policy': csp } : {}),
  };
}

const THUMB_PERF_SCRIPT = `<style data-om-thumb-style>html,body{overflow:hidden!important;scrollbar-width:none!important;}html::-webkit-scrollbar,body::-webkit-scrollbar{display:none!important;}html:not([data-om-thumb-play="1"]) *,html:not([data-om-thumb-play="1"]) *::before,html:not([data-om-thumb-play="1"]) *::after{animation-play-state:paused!important;animation-delay:-9999.37s!important;transition:none!important;}</style><script data-om-thumb-guard>(function(){function tryShimStorage(name){try{void window[name];}catch(e){var map=Object.create(null);var store={getItem:function(k){return Object.prototype.hasOwnProperty.call(map,k)?map[k]:null;},setItem:function(k,v){map[String(k)]=String(v);},removeItem:function(k){delete map[String(k)];},clear:function(){map=Object.create(null);},key:function(i){return Object.keys(map)[i]||null;},get length(){return Object.keys(map).length;}};try{Object.defineProperty(window,name,{configurable:true,value:store});}catch(err){}}}tryShimStorage('localStorage');tryShimStorage('sessionStorage');try{Object.defineProperty(window,'devicePixelRatio',{get:function(){return 1;},configurable:true});}catch(e){}var nRaf=window.requestAnimationFrame.bind(window),nCaf=window.cancelAnimationFrame.bind(window),nSetInt=window.setInterval.bind(window),nClearInt=window.clearInterval.bind(window);var playing=false,budget=3,q=[],nextId=1,intervals=[],glContexts=[];var origSrcDesc=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'src');var origAutoplayDesc=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'autoplay');var origPlay=HTMLMediaElement.prototype.play;var origSetAttr=Element.prototype.setAttribute;try{if(origSrcDesc&&origSrcDesc.set){Object.defineProperty(HTMLMediaElement.prototype,'src',{configurable:true,enumerable:origSrcDesc.enumerable,get:function(){var pending=this.getAttribute&&this.getAttribute('data-om-thumb-src');return pending!==null?pending:origSrcDesc.get.call(this);},set:function(val){if(!playing&&this.tagName==='VIDEO'&&val){origSetAttr.call(this,'data-om-thumb-src',String(val));try{this.preload='none';}catch(e){}return;}origSrcDesc.set.call(this,val);}});}if(origAutoplayDesc&&origAutoplayDesc.set){Object.defineProperty(HTMLMediaElement.prototype,'autoplay',{configurable:true,enumerable:origAutoplayDesc.enumerable,get:function(){return origAutoplayDesc.get.call(this);},set:function(val){if(!playing&&this.tagName==='VIDEO'&&val){origSetAttr.call(this,'data-om-thumb-autoplay','1');origAutoplayDesc.set.call(this,false);return;}origAutoplayDesc.set.call(this,val);}});}Element.prototype.setAttribute=function(name,val){if(!playing&&this.tagName==='VIDEO'){var lower=String(name).toLowerCase();if(lower==='src'&&val){origSetAttr.call(this,'data-om-thumb-src',String(val));origSetAttr.call(this,'preload','none');return;}if(lower==='autoplay'){origSetAttr.call(this,'data-om-thumb-autoplay','1');return;}}return origSetAttr.call(this,name,val);};HTMLMediaElement.prototype.play=function(){if(!playing&&this.tagName==='VIDEO'){origSetAttr.call(this,'data-om-thumb-autoplay','1');return Promise.resolve();}return origPlay.apply(this,arguments);};}catch(e){}function hydrateVideos(){var list=document.querySelectorAll('video');for(var i=0;i<list.length;i++){var v=list[i];var src=v.getAttribute('data-om-thumb-src');if(src&&origSrcDesc&&origSrcDesc.set){v.removeAttribute('data-om-thumb-src');try{v.preload='metadata';}catch(e){}origSrcDesc.set.call(v,src);}if(v.getAttribute('data-om-thumb-autoplay')==='1'){try{var p=origPlay.call(v);if(p&&p.catch)p.catch(function(){});}catch(e){}}}}function pauseVideos(){var list=document.querySelectorAll('video');for(var i=0;i<list.length;i++){try{list[i].pause();}catch(e){}}}function disposeVideos(){var list=document.querySelectorAll('video');for(var i=0;i<list.length;i++){var v=list[i];try{v.pause();v.removeAttribute('src');v.load();}catch(e){}}}try{var origGetContext=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(type){var ctx=origGetContext.apply(this,arguments);if(ctx&&(type==='webgl'||type==='webgl2'||type==='experimental-webgl')){if(glContexts.indexOf(ctx)===-1)glContexts.push(ctx);}return ctx;};}catch(e){}window.requestAnimationFrame=function(cb){if(playing||budget>0){if(!playing)budget--;return nRaf(cb);}var id=nextId++;if(q.length<64)q.push({id:id,cb:cb});return id;};window.cancelAnimationFrame=function(id){nCaf(id);q=q.filter(function(x){return x.id!==id;});};window.setInterval=function(fn,delay){if(typeof fn!=='function'){var rawId=nSetInt.apply(window,arguments);intervals.push(rawId);return rawId;}var args=Array.prototype.slice.call(arguments,2);var id=nSetInt(function(){if(playing)fn.apply(window,args);},delay);intervals.push(id);return id;};window.clearInterval=function(id){nClearInt(id);var idx=intervals.indexOf(id);if(idx!==-1)intervals.splice(idx,1);};function dispose(){playing=false;q.length=0;disposeVideos();while(intervals.length){try{nClearInt(intervals.pop());}catch(e){}}while(glContexts.length){var ctx=glContexts.pop();try{var ext=ctx&&ctx.getExtension&&ctx.getExtension('WEBGL_lose_context');if(ext&&ext.loseContext)ext.loseContext();}catch(e){}}}window.addEventListener('pagehide',dispose,{once:true});window.addEventListener('message',function(e){var d=e.data;if(!d)return;if(d.type==='om:thumb-dispose'){dispose();return;}if(d.type!=='om:thumb-play')return;playing=Boolean(d.play);document.documentElement.setAttribute('data-om-thumb-play',playing?'1':'0');if(playing){hydrateVideos();if(q.length){var batch=q.splice(0,q.length);for(var i=0;i<batch.length;i++)nRaf(batch[i].cb);}}else{pauseVideos();}});})();</script>`;

/**
 * Rewrites static `<video ...>` tags in `?thumb=1` preview HTML so thumbnails never fetch
 * multi-megabyte remote MP4 streams before hover (`om:thumb-play`). Full previews are untouched.
 */
function deferStaticThumbVideos(html: string): string {
  return html.replace(/<video\b([^>]*)>/gi, (full, attrs: string) => {
    let next = attrs;
    const hasAutoplay = /\bautoplay(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/i.test(next);
    next = next.replace(/\s+\bautoplay(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, '');
    next = next.replace(/\s+\bpreload(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, '');
    next = next.replace(/(\s)src\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i, '$1data-om-thumb-src=$2');
    if (hasAutoplay && !/\bdata-om-thumb-autoplay=/i.test(next)) {
      next += ' data-om-thumb-autoplay="1"';
    }
    return `<video${next} preload="none">`;
  });
}

const THUMB_READY_SCRIPT = `<script data-om-thumb-ready>(function(){var sent=false;function send(){if(sent)return;sent=true;window.parent.postMessage({type:'om:thumb-ready'},'*');}window.addEventListener('load',send,{once:true});document.addEventListener('DOMContentLoaded',function(){setTimeout(send,1500);},{once:true});})();</script>`;

/** Scrolls a thumbnail page to where a comment was made once it has laid out, before its frame reports the load. */
const thumbScrollScript = (y: number) =>
  `<script data-om-thumb-scroll>window.addEventListener('load',function(){window.scrollTo({top:${y},left:0,behavior:'instant'});},{once:true});</script>`;

/** The vertical scroll a thumbnail asks for with `scrollY`; undefined when absent or not a whole number of pixels. */
export function thumbScrollY(params: URLSearchParams): number | undefined {
  const raw = params.get('scrollY');
  if (raw === null || !/^\d{1,7}$/.test(raw)) return undefined;
  return Number(raw);
}

export function injectThumbPerfGuard(buf: Buffer, notifyReady = false, scrollY?: number): Buffer {
  const html = deferStaticThumbVideos(buf.toString('utf8'));
  const scripts = THUMB_PERF_SCRIPT + (notifyReady ? THUMB_READY_SCRIPT : '') + (scrollY ? thumbScrollScript(scrollY) : '');
  const injected = /<head\b[^>]*>/i.test(html)
    ? html.replace(/<head\b[^>]*>/i, m => `${m}\n${scripts}`)
    : `${scripts}\n${html}`;
  return Buffer.from(injected, 'utf8');
}

export type DesignCatalogHttpResult = {
  status: number;
  headers: Record<string, string>;
  body?: Buffer;
};

export type ServeDesignCatalogOptions = {
  previewCacheControl?: string;
  root?: string;
};

const JSON_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
};

const jsonResponse = (status: number, body: unknown): DesignCatalogHttpResult => ({
  status,
  headers: { ...JSON_HEADERS },
  body: Buffer.from(JSON.stringify(body)),
});

function decodeCatalogSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new URIError('Invalid URL encoding');
  }
}

/**
 * Serves read-only Design Studio catalog endpoints and static template preview assets.
 * `sub` is the path suffix after `/api/design/` or `/motion-api/design/`. Returns `null` when
 * `sub` does not match a catalog route.
 */
export async function serveDesignCatalog(
  method: string,
  sub: string,
  searchParams: URLSearchParams,
  options: ServeDesignCatalogOptions = {},
): Promise<DesignCatalogHttpResult | null> {
  const catalog = designCatalog(options.root);
  const previewCacheControl = options.previewCacheControl ?? 'private, max-age=300';

  try {
    if (sub === 'catalog/scenarios' && method === 'GET') {
      return jsonResponse(200, { scenarios: catalog.scenarios() });
    }
    if (sub === 'catalog/templates' && method === 'GET') {
      return jsonResponse(200, catalog.templates({
        scenario: searchParams.get('scenario') ?? undefined,
        q: searchParams.get('q') ?? undefined,
        limit: searchParams.has('limit') ? Number(searchParams.get('limit')) : undefined,
        cursor: searchParams.get('cursor') ?? undefined,
      }));
    }
    const tplPreview = /^catalog\/templates\/([^/]+)\/preview\/(.*)$/.exec(sub);
    if (tplPreview) {
      if (method === 'OPTIONS') {
        return {
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Range',
            'Cache-Control': 'no-store',
          },
        };
      }
      if (method === 'GET' || method === 'HEAD') {
        const id = decodeCatalogSegment(tplPreview[1]);
        const rel = decodeCatalogSegment(tplPreview[2]);
        const file = catalog.templateFile(id, rel);
        if (!file) return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'Template preview file not found' } });
        const mime = designMimeFor(file);
        let data: Buffer = await readFile(file);
        if (searchParams.get('thumb') === '1' && mime.startsWith('text/html')) {
          data = injectThumbPerfGuard(data, searchParams.get('thumbReady') === '1');
        }
        return {
          status: 200,
          headers: designPreviewHeaders(mime, previewCacheControl),
          ...(method === 'HEAD' ? {} : { body: data }),
        };
      }
    }
    const tplDetail = /^catalog\/templates\/([^/]+)$/.exec(sub);
    if (tplDetail && method === 'GET') {
      const detail = catalog.template(decodeCatalogSegment(tplDetail[1]));
      return detail
        ? jsonResponse(200, { template: detail })
        : jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'Template not found' } });
    }
    if (sub === 'catalog/systems' && method === 'GET') {
      return jsonResponse(200, {
        systems: catalog.systems({
          q: searchParams.get('q') ?? undefined,
          category: searchParams.get('category') ?? undefined,
        }),
      });
    }
    const sysDetail = /^catalog\/systems\/([^/]+)$/.exec(sub);
    if (sysDetail && method === 'GET') {
      const detail = catalog.system(decodeCatalogSegment(sysDetail[1]));
      return detail
        ? jsonResponse(200, { system: detail })
        : jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'Design system not found' } });
    }
    if (sub === 'catalog/skills' && method === 'GET') {
      return jsonResponse(200, {
        skills: catalog.skills({
          scenario: searchParams.get('scenario') ?? undefined,
          q: searchParams.get('q') ?? undefined,
        }),
      });
    }
    const skillCover = /^catalog\/skills\/([^/]+)\/cover\.svg$/.exec(sub);
    if (skillCover && (method === 'GET' || method === 'HEAD')) {
      let id = '';
      try {
        id = decodeCatalogSegment(skillCover[1]);
      } catch {
        return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'Design skill not found' } });
      }
      const skill = catalog.skills({}).find(entry => entry.id === id);
      if (!skill) {
        return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'Design skill not found' } });
      }
      const svg = designSkillCoverSvg(skill);
      return {
        status: 200,
        headers: {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'public, max-age=86400',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "sandbox; default-src 'none'",
        },
        ...(method === 'HEAD' ? {} : { body: Buffer.from(svg, 'utf8') }),
      };
    }
    return null;
  } catch (error) {
    if (error instanceof URIError) {
      return jsonResponse(400, { error: { code: 'INVALID_ARGUMENT', message: error.message } });
    }
    throw error;
  }
}
