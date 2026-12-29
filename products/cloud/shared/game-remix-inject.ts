import type { GameCustomization, GameRemixAssetOverride, GameRemixFileOverride, GameRemixSpec, GameRemixState } from './game-contract.ts';

const SAFE_SKIN_OR_THEME_ID = /^[a-zA-Z0-9_-]{1,80}$/;
const SAFE_BUILT_IN_SKIN_ID = SAFE_SKIN_OR_THEME_ID;
const SAFE_KEY_ID = /^(?!(?:constructor|prototype|__proto__)$)[a-zA-Z0-9_-]{1,80}$/;
const SAFE_REL_PATH = /^[A-Za-z0-9][A-Za-z0-9_./-]*$/;
const MAX_REMIX_PARAMS = 64;
const MAX_REMIX_ASSETS = 40;

export const REMIX_HOST_QUERY_PARAM = 'omRemixHost';

function isSafeRelPath(value: unknown): value is string {
  return typeof value === 'string' && SAFE_REL_PATH.test(value) && !value.includes('..') && value.length <= 240;
}

/**
 * The saved selection as the customization that saves it again unchanged: a drawn theme (`ai-…`) is layered over
 * the first skin, and its pictures and the hero keep their stored paths. Edit only what changes and save the rest.
 */
export function remixStateCustomization(state: GameRemixState | undefined, spec: Pick<GameRemixSpec, 'skins'> | undefined): GameCustomization {
  const themeId = state?.skinId.startsWith('ai-') ? state.skinId : undefined;
  const images = Object.fromEntries(Object.entries(state?.assets ?? {}).map(([name, asset]) => [name, asset.src]));
  return {
    skinId: themeId || !state ? spec?.skins[0]?.id : state.skinId,
    ...(themeId ? { themeId } : {}),
    params: { ...state?.params },
    ...(Object.keys(images).length ? { images } : {}),
    ...(state?.hero ? { hero: state.hero } : {}),
    ...(state?.agentHero ? { agentHero: true } : {}),
  };
}

/**
 * Validates and normalizes a persisted `GameRemixState` stored in `game.json`.
 * Returns `null` when the state is missing, invalid, or identical to the untouched original template.
 */
export function normalizePersistedRemixState(raw: unknown): GameRemixState | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const skinId = typeof obj.skinId === 'string' && SAFE_SKIN_OR_THEME_ID.test(obj.skinId.trim())
    ? obj.skinId.trim()
    : 'original';

  const params: Record<string, number> = {};
  if (obj.params && typeof obj.params === 'object' && !Array.isArray(obj.params)) {
    let count = 0;
    for (const [key, value] of Object.entries(obj.params as Record<string, unknown>)) {
      if (count >= MAX_REMIX_PARAMS) break;
      if (!SAFE_KEY_ID.test(key)) continue;
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      params[key] = value;
      count += 1;
    }
  }

  const heroAsset = typeof obj.heroAsset === 'string' && SAFE_KEY_ID.test(obj.heroAsset) ? obj.heroAsset : undefined;
  const hero = heroAsset && isSafeRelPath(obj.hero) ? obj.hero : undefined;
  const agentHero = obj.agentHero === true ? true : undefined;

  let assets: Record<string, GameRemixAssetOverride> | undefined;
  if (obj.assets && typeof obj.assets === 'object' && !Array.isArray(obj.assets)) {
    const cleaned: Record<string, GameRemixAssetOverride> = {};
    let count = 0;
    for (const [name, entry] of Object.entries(obj.assets as Record<string, unknown>)) {
      if (count >= MAX_REMIX_ASSETS) break;
      if (!SAFE_KEY_ID.test(name)) continue;
      if (typeof entry === 'string') {
        if (!isSafeRelPath(entry)) continue;
        cleaned[name] = { src: entry };
        count += 1;
      } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const rec = entry as Record<string, unknown>;
        if (!isSafeRelPath(rec.src)) continue;
        const fit = rec.fit === 'cover' || rec.fit === 'contain' ? rec.fit : undefined;
        cleaned[name] = fit ? { src: rec.src, fit } : { src: rec.src };
        count += 1;
      }
    }
    if (count > 0) assets = cleaned;
  }

  const fileOverrides: Record<string, GameRemixFileOverride> = {};
  if (obj.fileOverrides && typeof obj.fileOverrides === 'object' && !Array.isArray(obj.fileOverrides)) {
    for (const [file, value] of Object.entries(obj.fileOverrides).slice(0, MAX_REMIX_ASSETS + 1)) {
      if (!isSafeRelPath(file) || !value || typeof value !== 'object') continue;
      const { slot, applied, original } = value as Record<string, unknown>;
      if (typeof slot !== 'string' || !SAFE_KEY_ID.test(slot) || typeof applied !== 'string' || !/^[a-f0-9]{64}$/.test(applied)) continue;
      if (original !== undefined && (typeof original !== 'string' || !/^remix-assets\/base-[a-f0-9]{64}\.(?:png|webp|jpe?g)$/.test(original))) continue;
      fileOverrides[file] = { slot, applied, ...(typeof original === 'string' ? { original } : {}) };
    }
  }
  const hasNonOriginalSkin = skinId !== 'original';
  const hasParams = Object.keys(params).length > 0;
  const hasHero = Boolean(hero && heroAsset);
  const hasAssets = Boolean(assets && Object.keys(assets).length > 0);
  if (!hasNonOriginalSkin && !hasParams && !hasHero && !hasAssets) return null;

  return {
    skinId,
    params,
    ...(hero && heroAsset ? { hero, heroAsset } : heroAsset && hasAssets ? { heroAsset } : {}),
    ...(assets ? { assets } : {}),
    ...(agentHero ? { agentHero: true } : {}),
    ...(Object.keys(fileOverrides).length ? { fileOverrides } : {}),
  };
}

export type RemixRuntimeAsset = {
  name: string;
  src: string;
  fit?: 'cover' | 'contain';
};

export type RemixRuntimeOverrides = {
  query: Record<string, string>;
  assets: RemixRuntimeAsset[];
};

export type GameRemixPreload = {
  /** Fit of the template's hero slot when replaying an explicit hero selection. */
  heroFit?: RemixRuntimeAsset['fit'];
  /** Game-relative path of the active skin JSON (e.g. `skins/candy/skin.json`). */
  skinJsonPath?: string;
  /** Compact serialized JSON string of the active skin JSON, served immediately to `fetch()`. */
  skinJsonText?: string;
  /** CSS custom property map from `skin.json.css`, applied synchronously on `:root` before first paint. */
  skinCss?: Record<string, string>;
  /** Extra template-declared source file paths keyed by asset name (e.g. from `remix.themeAi.parts[].file`). */
  assetSourcePaths?: Record<string, string[]>;
};

const SAFE_CSS_VAR_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const SAFE_CSS_VAR_VALUE = /^[^\r\n\u0000-\u001f;{}<>]{1,160}$/;

function sanitizeSkinCss(raw: Record<string, string> | undefined): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, string> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (count >= 64) break;
    if (!SAFE_CSS_VAR_NAME.test(key)) continue;
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (!SAFE_CSS_VAR_VALUE.test(trimmed)) continue;
    out[key] = trimmed;
    count += 1;
  }
  return count > 0 ? out : undefined;
}

function buildImageRewriteMap(
  overrides: RemixRuntimeOverrides,
  assetSourcePaths?: Record<string, string[]>,
): Record<string, { name: string; src: string }> | undefined {
  if (!overrides.assets.length) return undefined;
  const map: Record<string, { name: string; src: string }> = {};
  let count = 0;
  const skinId = overrides.query.skin;
  for (const asset of overrides.assets) {
    const candidates = new Set<string>([`assets/${asset.name}.png`]);
    if (skinId) candidates.add(`skins/${skinId}/assets/${asset.name}.png`);
    for (const extra of assetSourcePaths?.[asset.name] ?? []) {
      if (isSafeRelPath(extra)) candidates.add(extra);
    }
    for (const candidate of candidates) {
      if (candidate === asset.src) continue;
      map[candidate] = { name: asset.name, src: asset.src };
      count += 1;
    }
  }
  return count > 0 ? map : undefined;
}

/** Computes the runtime query defaults and `og-asset` overrides for a persisted remix state. */
export function resolveRemixRuntimeOverrides(
  raw: GameRemixState | null | undefined,
  heroFit?: RemixRuntimeAsset['fit'],
): RemixRuntimeOverrides | null {
  const state = normalizePersistedRemixState(raw);
  if (!state) return null;

  const query: Record<string, string> = {};
  if (
    state.skinId !== 'original'
    && !state.skinId.startsWith('ai-')
    && SAFE_BUILT_IN_SKIN_ID.test(state.skinId)
  ) {
    query.skin = state.skinId;
  }
  for (const [key, value] of Object.entries(state.params)) {
    query[key] = String(value);
  }

  const assets: RemixRuntimeAsset[] = [];
  if (state.assets) {
    for (const [name, entry] of Object.entries(state.assets)) {
      if (name === state.heroAsset && (state.hero || state.agentHero)) continue;
      assets.push({ name, src: entry.src, ...(entry.fit ? { fit: entry.fit } : {}) });
    }
  }
  if (state.hero && state.heroAsset) {
    assets.push({ name: state.heroAsset, src: state.hero, ...(heroFit ? { fit: heroFit } : {}) });
  }

  if (Object.keys(query).length === 0 && assets.length === 0) return null;
  return { query, assets };
}

function escapeInlineScriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Injects a lightweight bootstrap script into a game's entry HTML so persisted quick-remix
 * skin, parameter, hero, and AI-theme selections take effect when opened standalone (cloud share,
 * exported packages, or direct play URL) without a Studio `GameRemixFrame` host.
 *
 * When Studio's `GameRemixFrame` drives the iframe directly, it passes `?omRemixHost=1` and this
 * bootstrap yields immediately so live comparison and slider previews stay under Studio control.
 */
export function injectGameRemixStateHtml(
  html: string,
  state: GameRemixState | null | undefined,
  preload?: GameRemixPreload,
): string {
  if (!html || /<script\b[^>]*\bdata-om-remix-defaults\b/i.test(html)) return html;
  const overrides = resolveRemixRuntimeOverrides(state, preload?.heroFit);
  if (!overrides) return html;

  const skinCss = sanitizeSkinCss(preload?.skinCss);
  const skinJsonPath = preload?.skinJsonPath && isSafeRelPath(preload.skinJsonPath) ? preload.skinJsonPath : undefined;
  const skinJsonText = skinJsonPath && typeof preload?.skinJsonText === 'string' ? preload.skinJsonText : undefined;
  const imageMap = buildImageRewriteMap(overrides, preload?.assetSourcePaths);

  const payload = {
    query: overrides.query,
    assets: overrides.assets,
    ...(skinCss ? { skinCss } : {}),
    ...(skinJsonPath && skinJsonText ? { skinJsonPath, skinJsonText } : {}),
    ...(imageMap ? { imageMap } : {}),
  };

  const payloadJson = escapeInlineScriptJson(payload);
  const script = `<script data-om-remix-defaults>(function(){
var cfg=${payloadJson};
var loc=window.location;
var rawSearch=(loc&&typeof loc.search==="string")?loc.search:"";
var OrigUSP=window.URLSearchParams;
if(OrigUSP&&rawSearch){
  try{if(new OrigUSP(rawSearch).get("${REMIX_HOST_QUERY_PARAM}")==="1")return;}catch(_){}
}
var skinCss=cfg.skinCss;
if(skinCss&&document&&document.documentElement&&document.documentElement.style){
  var cssKeys=Object.keys(skinCss);
  for(var c=0;c<cssKeys.length;c++){
    try{document.documentElement.style.setProperty("--"+cssKeys[c],skinCss[cssKeys[c]]);}catch(_){}
  }
}
if(cfg.skinJsonPath&&typeof cfg.skinJsonText==="string"&&typeof window.fetch==="function"&&typeof Response==="function"){
  var origFetch=window.fetch.bind(window);
  var targetJson=cfg.skinJsonPath;
  window.fetch=function(input,init){
    var method=String((init&&init.method)||(input&&typeof input==="object"&&input.method)||"GET").toUpperCase();
    if(method==="GET"||method==="HEAD"){
      var rawUrl=typeof input==="string"?input:(input&&typeof input==="object"&&typeof input.url==="string"?input.url:"");
      var clean=rawUrl.split(/[?#]/)[0].replace(/^\\.\\//,"");
      if(clean===targetJson||clean.slice(-(targetJson.length+1))==="/"+targetJson){
        return Promise.resolve(new Response(method==="HEAD"?null:cfg.skinJsonText,{
          status:200,
          headers:{"Content-Type":"application/json; charset=utf-8"}
        }));
      }
    }
    return origFetch.apply(this,arguments);
  };
}
var q=cfg.query||{};
var qKeys=Object.keys(q);
if(qKeys.length&&OrigUSP){
  var urlUpdated=false;
  try{
    var cur=new OrigUSP(rawSearch);
    var changed=false;
    for(var i=0;i<qKeys.length;i++){
      var key=qKeys[i];
      if(!cur.has(key)){cur.set(key,q[key]);changed=true;}
    }
    window.OG_REMIX_SEARCH=cur.size?"?"+cur.toString():"";
    if(!changed){
      urlUpdated=true;
    }else if(window.history&&typeof window.history.replaceState==="function"){
      var nextSearch="?"+cur.toString();
      var nextUrl=(loc.pathname||"")+nextSearch+(loc.hash||"");
      window.history.replaceState(window.history.state,"",nextUrl);
      urlUpdated=(window.location.search===nextSearch);
    }
  }catch(_){urlUpdated=false;}
  if(!urlUpdated){
    var baseSearch=rawSearch;
    var WrappedUSP=function URLSearchParams(init){
      var inst=arguments.length===0?new OrigUSP():new OrigUSP(init);
      if(typeof init==="string"&&(init===baseSearch||(baseSearch&&init===baseSearch.slice(1)))){
        for(var j=0;j<qKeys.length;j++){
          var dk=qKeys[j];
          if(!inst.has(dk))inst.set(dk,q[dk]);
        }
      }
      return inst;
    };
    WrappedUSP.prototype=OrigUSP.prototype;
    try{Object.setPrototypeOf(WrappedUSP,OrigUSP);}catch(_){}
    window.URLSearchParams=WrappedUSP;
  }
}
var assets=cfg.assets||[];
var externalAsset=Object.create(null);
if(assets.length){
  window.addEventListener("message",function(ev){
    var d=ev&&ev.data;
    if(d&&d.type==="og-asset"&&!d.__omDefault&&typeof d.name==="string"){externalAsset[d.name]=true;}
  },true);
  var imgMap=cfg.imageMap;
  if(imgMap&&typeof HTMLImageElement!=="undefined"){
    var imgProto=HTMLImageElement.prototype;
    var prevSrcDesc=Object.getOwnPropertyDescriptor(imgProto,"src");
    if(prevSrcDesc&&prevSrcDesc.set&&prevSrcDesc.get){
      var baseDir="";
      try{
        var bu=String((document&&document.baseURI)||(loc&&loc.href)||"").split(/[?#]/)[0];
        baseDir=bu.slice(0,bu.lastIndexOf("/")+1);
      }catch(_){}
      var mapImageSrc=function(raw){
        if(typeof raw!=="string"||!raw||/^(?:data:|blob:|mailto:|javascript:)/i.test(raw))return null;
        var clean=raw.split(/[?#]/)[0];
        if(baseDir&&clean.indexOf(baseDir)===0)clean=clean.slice(baseDir.length);
        clean=clean.replace(/^\\.\\//,"");
        var hit=Object.prototype.hasOwnProperty.call(imgMap,clean)?imgMap[clean]:null;
        return hit&&!externalAsset[hit.name]?hit.src:null;
      };
      Object.defineProperty(imgProto,"src",{
        configurable:true,enumerable:true,
        get:function(){return prevSrcDesc.get.call(this);},
        set:function(v){
          if(!this.__omRemixRewritten){
            var mapped=mapImageSrc(v);
            if(mapped){
              this.__omRemixRewritten=true;
              return prevSrcDesc.set.call(this,mapped);
            }
          }
          return prevSrcDesc.set.call(this,v);
        }
      });
    }
  }
  var dispatchAssets=function(){
    for(var a=0;a<assets.length;a++){
      var item=assets[a];
      if(externalAsset[item.name])continue;
      var msg={type:"og-asset",name:item.name,src:item.src,__omDefault:1};
      if(item.fit)msg.fit=item.fit;
      try{window.postMessage(msg,"*");}catch(_){}
    }
  };
  if(document.readyState==="loading"){
    document.addEventListener("DOMContentLoaded",dispatchAssets,{once:true});
  }else{
    dispatchAssets();
  }
  window.addEventListener("load",dispatchAssets,{once:true});
}
})();</script>`;

  if (/<head\b[^>]*>/i.test(html)) {
    return html.replace(/<head\b[^>]*>/i, match => `${match}\n${script}`);
  }
  if (/<html\b[^>]*>/i.test(html)) {
    return html.replace(/<html\b[^>]*>/i, match => `${match}\n<head>\n${script}\n</head>`);
  }
  if (/<!doctype[^>]*>/i.test(html)) {
    return html.replace(/<!doctype[^>]*>/i, match => `${match}\n${script}`);
  }
  return `${script}\n${html}`;
}
